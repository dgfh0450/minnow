// 에이전트 프로그램(Claude, Codex, Antigravity) 고르기. 무엇이 깔려 있는지는 데몬이 찾는다.

const CLIS: Record<Cli, { name: string; site: string }> = {
  claude: { name: 'Claude', site: 'https://claude.com/claude-code' },
  codex: { name: 'Codex', site: 'https://developers.openai.com/codex' },
  antigravity: { name: 'Antigravity', site: 'https://antigravity.google' },
};
const AG: { list: Installed[] | null; config: Config | null } = { list: null, config: null };
const cliOf = (a: {cli?: Cli} | null | undefined) => (a?.cli && CLIS[a.cli] ? a.cli : 'claude');
const cliName = (a: {cli?: Cli}) => CLIS[cliOf(a)].name;
const cliConf = (id: Cli): AgentConf => ({ off: false, model: '', models: [], args: '', command: '', ...AG.config?.agents?.[id] });
/** 쓸 수 있는 것. 옛 데몬이거나 아직 찾는 중이면 Claude만 있다고 본다. */
const usable = (): Cli[] => { const on = (AG.list || []).filter(x => x.path && !cliConf(x.cli).off).map(x => x.cli); return on.length ? on : ['claude']; };
const mainCli = (): Cli => { const own = AG.config?.default_agent; return own && usable().includes(own) ? own : usable()[0]!; };
const modelsOf = (id: Cli) => AG.list?.find(x => x.cli === id)?.models || [];

async function loadAgents(ask = false) {
  try { [AG.list, AG.config] = await Promise.all([slow('agents'), slow('config', { set: null })]); } catch { return; } // 0.9.0 이전의 데몬
  refresh();
  if (st.board === 'settings') drawSettings();
  if (ask && AG.config.agents_chosen === false && !document.querySelector('dialog')) chooseAgents();
}
async function setAgent(k: string, v: string): Promise<false | void> {
  const c = await act('config', { set: [k, String(v)] });
  if (!c) return false;
  AG.config = c;
  if (P.config) P.config = c;
  refresh();
}

const modelName = (id: Cli, m: string) => modelsOf(id).find(x => x.id === m)?.name || m;
/** 고르는 자리에 보여 줄 모델. 설정에서 고른 것이 없으면 모두 보여 준다. */
const pickable = (id: Cli) => { const own = cliConf(id).models || []; return own.length ? own.map(m => ({ id: m, name: modelName(id, m) })) : modelsOf(id); };
const autoName = (id: Cli) => tr`자동 (${CLIS[id].name}가 정함)`;

/** 모델 고르기. 목록에 없는 이름도 이미 정해 두었으면 보여 준다. */
function modelPick(id: Cli, now: string, pick: (v: string) => unknown, list = pickable(id)) {
  const known = !now || list.some(m => m.id === now);
  return h('select', { 'aria-label': tr`${CLIS[id].name} 모델`, onchange: e => pick(e.target.value) },
    h('option', { value: '', selected: !now }, autoName(id)), !known && h('option', { value: now, selected: true }, modelName(id, now)),
    list.map(m => h('option', { value: m.id, selected: m.id === now }, m.name)));
}
/** 쓸 모델을 여러 개 고르는 단추들. */
function modelChips(id: Cli, on: string[], pick: (v: string[]) => unknown) {
  const list = [...modelsOf(id), ...on.filter(m => !modelsOf(id).some(x => x.id === m)).map(m => ({ id: m, name: m }))];
  return h('div.model-chips', { role: 'group', 'aria-label': tr`${CLIS[id].name}에서 쓸 모델` }, list.map(m => h(`button.model-chip${on.includes(m.id) ? '.on' : ''}`, { type: 'button', 'data-model': m.id, 'aria-pressed': String(on.includes(m.id)),
    onclick: () => pick(on.includes(m.id) ? on.filter(x => x !== m.id) : list.map(x => x.id).filter(x => x === m.id || on.includes(x))) }, m.name)));
}

/** 새 작업 창의 에이전트와 모델 칸. */
function agentPick() {
  let id = mainCli(), model = cliConf(id).model;
  const box = h('div.agent-pick', {});
  const draw = () => box.replaceChildren(
    h('div.choice', { role: 'group' }, usable().map(k => h(`button${k === id ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(k === id), 'data-cli': k, onclick: () => { id = k; model = cliConf(k).model; draw(); } }, icon(k), CLIS[k].name))),
    modelPick(id, model, v => { model = v; }));
  draw();
  return { box, value: () => ({ agent: id, model: AG.list ? model : model || null }) };
}
const agentSettings = () => openSettings('agents');
/** 에이전트를 고르는 메뉴. 고른 모델은 바로 아래에 나오고, 나머지는 ›로 고른다. `open(에이전트, 모델)`에서 모델이 null이면 기본 모델이다. */
function agentItems(e: MouseEvent, open: (cli: Cli, model: string | null) => unknown, key = keyName('T')): MenuItem[] {
  const shut = (go: () => unknown) => () => { $('menu').hidden = true; go(); };
  return usable().sort((a, b) => Number(b === mainCli()) - Number(a === mainCli())).flatMap((k, i): MenuItem[] => {
    const c = cliConf(k), more = (ev: MouseEvent) => { ev.stopPropagation(); menu(e, [
      [c.model ? tr`기본 · ${modelName(k, c.model)}` : autoName(k), () => open(k, null)], '-', ...modelsOf(k).map((m): MenuItem => [m.name, () => open(k, m.id)]), '-', [tr('에이전트 설정...'), agentSettings]]); };
    return [h('div.menu-agent', { 'data-cli': k }, h('button', { onclick: shut(() => open(k, null)) }, h(`span.kind.${k}`, {}, icon(k)), h('span.fill', {}, CLIS[k].name, c.model && h('small', {}, ` · ${modelName(k, c.model)}`)), h('kbd', {}, i ? '' : key)),
      modelsOf(k).length > 0 && h('button.more', { title: tr`${CLIS[k].name} 모델 고르기`, 'aria-label': tr`${CLIS[k].name} 모델 고르기`, onclick: more }, icon('right'))),
      ...(c.models || []).filter(m => m !== c.model).map(m => h('button.menu-model', { 'data-model': m, onclick: shut(() => open(k, m)) }, modelName(k, m)))];
  });
}
/** 이 worktree에서 열 에이전트나 터미널을 고르는 메뉴. */
const startMenu = (e: MouseEvent, id: string) => menu(e, [...agentItems(e, (k, m) => { selectSpace(id); openTab('claude', '', k, m); }, ''), '-', [tr('터미널'), () => { selectSpace(id); openTab('shell'); }], '-', [tr('에이전트 설정...'), agentSettings]]);

/** 처음 켰을 때 쓸 에이전트와 기본을 고른다. */
function chooseAgents() {
  const found = AG.list || [], have = found.filter(x => x.path).map(x => x.cli), on = new Set(have.filter(k => !cliConf(k).off)), models: Partial<Record<Cli, string>> = Object.fromEntries(have.map(k => [k, cliConf(k).model])), picks: Partial<Record<Cli, string[]>> = Object.fromEntries(have.map(k => [k, cliConf(k).models || []]));
  const own = AG.config?.default_agent;
  let base = own && on.has(own) ? own : [...on][0];
  const box = h('div.agent-list', {});
  const draw = () => box.replaceChildren(...found.map(({ cli: k, path }) => h(`div.agent-row${path ? '' : '.none'}`, { 'data-cli': k },
    h('label.check', {}, h('input', { type: 'checkbox', checked: on.has(k), disabled: !path, onchange: e => { on[e.target.checked ? 'add' : 'delete'](k); if (!base || !on.has(base)) base = [...on][0]; draw(); } }), icon(k), h('b', {}, CLIS[k].name)),
    h('span.fill.dim', { title: path || '' }, path ? '' : tr('설치되지 않음')),
    path ? [modelPick(k, models[k] ?? '', v => { models[k] = v; }, modelsOf(k)), h('label.check', {}, h('input', { type: 'radio', name: 'base', checked: base === k, disabled: !on.has(k), onchange: () => { base = k; } }), tr('기본'))]
      : h('button.btn', { type: 'button', onclick: () => invoke('open_outside', { target: CLIS[k].site, reveal: false }).catch(fail) }, tr('설치 안내')),
    path && on.has(k) && modelsOf(k).length > 0 && h('div.agent-models', {}, h('small', {}, tr('메뉴에 둘 모델')), modelChips(k, picks[k] || [], v => { picks[k] = v; draw(); })))));
  draw();
  const again: HTMLButtonElement = h('button.btn', { type: 'button', onclick: async () => { again.disabled = true; d.close(); await loadAgents(true); } }, tr('다시 찾기'));
  const d = dialog(tr('사용할 에이전트'), [h('p.dim', {}, tr('이 PC에서 찾은 에이전트입니다. 쓸 것과 기본을 고르고, 자주 쓸 모델은 여러 개 눌러 두세요. 설정의 "에이전트"에서 언제든 바꿀 수 있습니다.')), box], { ok: tr('시작하기'), cancel: tr('나중에'), wide: true, extra: [again], submit: async (): Promise<boolean> => {
    if (!on.size) { toast(tr('하나 이상 고르세요'), true); return false; }
    for (const k of have) {
      if (await setAgent(k, on.has(k) ? 'on' : 'off') === false || await setAgent(`${k}-model`, models[k] ?? '') === false || await setAgent(`${k}-models`, (picks[k] || []).join(',')) === false) return false;
    }
    return await setAgent('default-agent', base || 'claude') !== false && await setAgent('agents-chosen', 'on') !== false;
  } });
}

/** 설정의 "에이전트" 쪽에 들어가는 묶음. */
function agentGroups(): SettingGroup[] {
  if (!AG.list || !AG.config) return [['', [{ id: 'agents-old', label: tr('사용할 에이전트'), desc: tr('데몬을 새 버전으로 다시 켜면 쓸 수 있습니다.'), words: 'codex gpt antigravity gemini', make: () => h('span.dim', {}, tr('사용 불가')) }]]];
  const main = [{ id: 'default-agent', label: tr('기본 에이전트'), desc: tr('새 탭과 새 작업에서 먼저 골라져 있습니다.'), words: 'claude codex gpt antigravity gemini agent', make: () => seg(mainCli(), Object.fromEntries(usable().map(k => [k, CLIS[k].name])), k => setAgent('default-agent', k).then(() => drawSettings())) },
    { id: 'agents-find', label: tr('설치된 에이전트 찾기'), desc: tr('방금 설치했다면 다시 찾아 보세요.'), words: tr('설치 추가'), make: () => h('button.btn', { onclick: async e => { e.currentTarget.disabled = true; await loadAgents(); drawSettings(); } }, tr('다시 찾기')) }];
  return [['', main], ...AG.list.map(({ cli: k, path }): SettingGroup => {
    const c = cliConf(k), words = { claude: 'claude anthropic opus sonnet haiku', codex: 'codex gpt openai chatgpt', antigravity: 'antigravity agy gemini google' }[k], name = CLIS[k].name;
    if (!path) return [name, [{ id: `${k}-none`, label: tr`${name} 사용`, desc: tr('이 PC에서 찾지 못했습니다. 설치한 뒤 다시 찾아 보세요.'), words, make: () => h('button.btn', { onclick: () => invoke('open_outside', { target: CLIS[k].site, reveal: false }).catch(fail) }, tr('설치 안내')) }]];
    const only = usable().length === 1 && !c.off;
    return [name, [
      { id: k, label: tr`${name} 사용`, desc: k !== 'claude' ? tr`${path} · 오른쪽의 대화 기록 검색과 MCP·플러그인 고르기는 아직 Claude에서만 됩니다.` : path, words, make: () => sw(!c.off, v => setAgent(k, v ? 'on' : 'off').then(() => drawSettings()), { disabled: only }) },
      { id: `${k}-models`, label: tr`${name}에서 쓸 모델`, desc: tr('여러 개 고를 수 있습니다. 고른 것이 새 탭 메뉴에 바로 나옵니다. 하나도 고르지 않으면 새 작업에서 모두 보여 줍니다.'), words: `${words} model ${tr('모델')}`, make: () => modelChips(k, c.models || [], v => setAgent(`${k}-models`, v.join(',')).then(() => drawSettings())) },
      { id: `${k}-model`, label: tr`${name} 기본 모델`, desc: tr('새로 여는 탭부터 적용됩니다. 새 작업에서 따로 고를 수도 있습니다.'), words: `${words} model ${tr('모델')}`, make: () => modelPick(k, c.model, v => setAgent(`${k}-model`, v)) },
      { id: `${k}-command`, label: tr`${name} 실행 명령`, desc: MAC ? tr('앞으로 여는 탭은 이 명령으로 시작합니다. 비우면 찾은 프로그램을 씁니다. 터미널에서 쓰는 별칭과 함수도 됩니다. 함수나 스크립트는 받은 인자를 그대로 넘겨야 합니다.') : tr('앞으로 여는 탭은 이 명령으로 시작합니다. 비우면 찾은 프로그램을 씁니다. 프로그램이나 스크립트의 이름 또는 전체 경로를 적으세요.'), words: `${words} command alias ccc ${tr('실행 명령 별칭')}`, make: () => line(c.command, v => setAgent(`${k}-command`, v).then(async r => { if (r !== false) { await loadAgents(); drawSettings(); } return r; }), { hint: { claude: 'claude', codex: 'codex', antigravity: 'agy' }[k], wide: true }) },
      { id: `${k}-args`, label: tr`${name} 추가 인자`, desc: tr('실행할 때 뒤에 붙입니다. 띄어쓰기로 나누고, 띄어쓰기가 든 값은 따옴표로 묶으세요.'), words: `${words} args option ${tr('옵션 권한')}`, make: () => line(c.args, v => setAgent(`${k}-args`, v), { hint: { claude: '--permission-mode plan', codex: '-s workspace-write', antigravity: '--mode plan' }[k], wide: true }) },
    ]];
  })];
}
