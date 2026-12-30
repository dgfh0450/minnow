// 에이전트 프로그램(Claude, Codex, Antigravity) 고르기. 무엇이 깔려 있는지는 데몬이 찾는다.

const CLIS = {
  claude: { name: 'Claude', site: 'https://claude.com/claude-code' },
  codex: { name: 'Codex', site: 'https://developers.openai.com/codex', trial: true },
  antigravity: { name: 'Antigravity', site: 'https://antigravity.google', trial: true },
};
const AG = { list: null, config: null };
const cliOf = a => (CLIS[a?.cli] ? a.cli : 'claude');
const cliName = a => CLIS[cliOf(a)].name;
const cliConf = id => ({ off: false, model: '', args: '', ...AG.config?.agents?.[id] });
/** 쓸 수 있는 것. 옛 데몬이거나 아직 찾는 중이면 Claude만 있다고 본다. */
const usable = () => { const on = (AG.list || []).filter(x => x.path && !cliConf(x.cli).off).map(x => x.cli); return on.length ? on : ['claude']; };
const mainCli = () => (usable().includes(AG.config?.default_agent) ? AG.config.default_agent : usable()[0]);
const modelsOf = id => AG.list?.find(x => x.cli === id)?.models || [];

async function loadAgents(ask = false) {
  try { [AG.list, AG.config] = await Promise.all([slow('agents'), slow('config', { set: null })]); } catch { return; } // 0.9.0 이전의 데몬
  refresh();
  if (st.board === 'settings') drawSettings();
  if (ask && AG.config.agents_chosen === false) chooseAgents();
}
async function setAgent(k, v) {
  const c = await act('config', { set: [k, String(v)] });
  if (!c) return false;
  AG.config = c;
  if (P.config) P.config = c;
  refresh();
}

/** 모델 고르기. 목록에 없는 이름도 이미 정해 두었으면 보여 준다. */
function modelPick(id, now, pick) {
  const list = modelsOf(id), known = !now || list.some(m => m.id === now);
  return h('select', { 'aria-label': tr`${CLIS[id].name} 모델`, onchange: e => pick(e.target.value) },
    h('option', { value: '', selected: !now }, tr('기본 모델')), !known && h('option', { value: now, selected: true }, now),
    list.map(m => h('option', { value: m.id, selected: m.id === now }, m.name)));
}
const trial = id => CLIS[id].trial && h('span.trial', { title: tr('붙인 지 얼마 되지 않아 일부 기능이 다르게 동작할 수 있습니다') }, tr('시험 중'));

/** 새 작업 창의 에이전트와 모델 칸. */
function agentPick() {
  let id = mainCli(), model = cliConf(id).model;
  const box = h('div.agent-pick', {});
  const draw = () => box.replaceChildren(
    ...(usable().length > 1 ? [h('div.choice', { role: 'group' }, usable().map(k => h(`button${k === id ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(k === id), 'data-cli': k, onclick: () => { id = k; model = cliConf(k).model; draw(); } }, icon(k), CLIS[k].name)))] : []),
    modelPick(id, model, v => { model = v; }));
  draw();
  return { box, value: () => ({ agent: id, model: model || null }) };
}
const agentItems = open => usable().sort((a, b) => (b === mainCli()) - (a === mainCli())).map((k, i) => [CLIS[k].name, () => open(k), i ? '' : keyName('T')]);

/** 처음 켰을 때 쓸 에이전트와 기본을 고른다. */
function chooseAgents() {
  const have = AG.list.filter(x => x.path).map(x => x.cli), on = new Set(have.filter(k => !cliConf(k).off)), models = Object.fromEntries(have.map(k => [k, cliConf(k).model]));
  let base = on.has(AG.config.default_agent) ? AG.config.default_agent : [...on][0];
  const box = h('div.agent-list', {});
  const draw = () => box.replaceChildren(...AG.list.map(({ cli: k, path }) => h(`div.agent-row${path ? '' : '.none'}`, { 'data-cli': k },
    h('label.check', {}, h('input', { type: 'checkbox', checked: on.has(k), disabled: !path, onchange: e => { on[e.target.checked ? 'add' : 'delete'](k); if (!on.has(base)) base = [...on][0]; draw(); } }), icon(k), h('b', {}, CLIS[k].name), trial(k)),
    h('span.fill.dim', { title: path || '' }, path ? '' : tr('설치되지 않음')),
    path ? [modelPick(k, models[k], v => { models[k] = v; }), h('label.check', {}, h('input', { type: 'radio', name: 'base', checked: base === k, disabled: !on.has(k), onchange: () => { base = k; } }), tr('기본'))]
      : h('button.btn', { type: 'button', onclick: () => invoke('open_outside', { target: CLIS[k].site, reveal: false }).catch(fail) }, tr('설치 안내')))));
  draw();
  const again = h('button.btn', { type: 'button', onclick: async () => { again.disabled = true; d.close(); await loadAgents(true); } }, tr('다시 찾기'));
  const d = dialog(tr('사용할 에이전트'), [h('p.dim', {}, tr('이 PC에서 찾은 에이전트입니다. 쓸 것과 기본을 고르세요. 설정의 "에이전트"에서 언제든 바꿀 수 있습니다.')), box], { ok: tr('시작하기'), cancel: tr('나중에'), wide: true, extra: [again], submit: async () => {
    if (!on.size) { toast(tr('하나 이상 고르세요'), true); return false; }
    for (const k of have) {
      if (await setAgent(k, on.has(k) ? 'on' : 'off') === false || await setAgent(`${k}-model`, models[k]) === false) return false;
    }
    return await setAgent('default-agent', base) !== false && await setAgent('agents-chosen', 'on') !== false;
  } });
}

/** 설정의 "에이전트" 쪽에 들어가는 묶음. */
function agentGroups() {
  if (!AG.list || !AG.config) return [['', [{ id: 'agents-old', label: tr('사용할 에이전트'), desc: tr('데몬을 새 버전으로 다시 켜면 쓸 수 있습니다.'), words: 'codex gpt antigravity gemini', make: () => h('span.dim', {}, tr('사용 불가')) }]]];
  const main = [{ id: 'default-agent', label: tr('기본 에이전트'), desc: tr('새 탭과 새 작업에서 먼저 골라져 있습니다.'), words: 'claude codex gpt antigravity gemini agent', make: () => seg(mainCli(), Object.fromEntries(usable().map(k => [k, CLIS[k].name])), k => setAgent('default-agent', k).then(() => drawSettings())) },
    { id: 'agents-find', label: tr('설치된 에이전트 찾기'), desc: tr('방금 설치했다면 다시 찾아 보세요.'), words: tr('설치 추가'), make: () => h('button.btn', { onclick: async e => { e.target.disabled = true; await loadAgents(); drawSettings(); } }, tr('다시 찾기')) }];
  return [['', main], ...AG.list.map(({ cli: k, path }) => {
    const c = cliConf(k), words = { claude: 'claude anthropic opus sonnet haiku', codex: 'codex gpt openai chatgpt', antigravity: 'antigravity agy gemini google' }[k], name = CLIS[k].name;
    if (!path) return [name, [{ id: `${k}-none`, label: tr`${name} 사용`, desc: tr('이 PC에서 찾지 못했습니다. 설치한 뒤 다시 찾아 보세요.'), words, make: () => h('button.btn', { onclick: () => invoke('open_outside', { target: CLIS[k].site, reveal: false }).catch(fail) }, tr('설치 안내')) }]];
    const only = usable().length === 1 && !c.off;
    return [name, [
      { id: k, label: tr`${name} 사용`, desc: CLIS[k].trial ? tr`${path} · 시험 중. 오른쪽의 대화 기록 검색과 MCP·플러그인 고르기는 아직 Claude에서만 됩니다.` : path, words, make: () => sw(!c.off, v => setAgent(k, v ? 'on' : 'off').then(() => drawSettings()), { disabled: only }) },
      { id: `${k}-model`, label: tr`${name} 기본 모델`, desc: tr('새로 여는 탭부터 적용됩니다. 새 작업에서 따로 고를 수도 있습니다.'), words: `${words} model ${tr('모델')}`, make: () => modelPick(k, c.model, v => setAgent(`${k}-model`, v)) },
      { id: `${k}-args`, label: tr`${name} 추가 인자`, desc: tr('실행할 때 뒤에 붙입니다. 띄어쓰기로 나누고, 띄어쓰기가 든 값은 따옴표로 묶으세요.'), words: `${words} args option ${tr('옵션 권한')}`, make: () => line(c.args, v => setAgent(`${k}-args`, v), { hint: { claude: '--permission-mode plan', codex: '-s workspace-write', antigravity: '--mode plan' }[k], wide: true }) },
    ]];
  })];
}
