// 설정 페이지. 왼쪽은 분류와 검색, 오른쪽은 내용이다. 바꾸면 바로 저장한다.

type Save = (value: string) => unknown;
interface SettingRow { id: string; label: string; desc: string; words?: string; make: () => HTMLElement }
type SettingGroup = [title: string, rows: SettingRow[], note?: string];
interface SettingsPage { id: string; title: string; desc: string; groups: SettingGroup[]; icon?: IconName; group?: string; project?: boolean }
interface SettingHit { page: string; row?: string; title: string; where: string }
const P: { page: string; q: string; config: Partial<Config> | null; projects: string[] | null; project: { root: string; v?: ProjectInfo; error?: string } | null; focus: string | null; from: Page | false; own?: string | null; at?: number; found?: SettingHit[] } = { page: 'general', q: '', config: null, projects: null, project: null, focus: null, from: false };

// ── 입력 ───────────────────────────────────────────────

const sw = (now: boolean, pick: (on: boolean) => unknown, { disabled = false } = {}) => h('input.switch', { type: 'checkbox', role: 'switch', checked: now, disabled, onchange: e => pick(e.target.checked) });
const seg = (now: string | boolean, items: Record<string, string>, pick: (k: string) => unknown) => h('div.choice', {}, entries(items).map(([k, t]) => h(`button${k === String(now) ? '.on' : ''}`, { 'aria-pressed': String(k === String(now)), onclick: () => { pick(k); drawSettings(); } }, t)));
/** 칸을 떠나거나 Enter를 누를 때 저장한다. 거절되면 원래 값으로 돌린다. */
function line(now: string | number | null | undefined, save: Save, { hint = '', unit = '', number = false, wide = false } = {}) {
  let old = String(now ?? '');
  const i = h(`input${wide ? '.wide' : number ? '.num' : ''}`, { value: old, placeholder: hint, spellcheck: false, inputMode: number ? 'numeric' : 'text', onkeydown: e => {
    if (e.key === 'Enter' && !e.isComposing) i.blur();
    if (e.key === 'Escape') { e.stopPropagation(); i.value = old; i.blur(); }
  }, onblur: async () => {
    const v = i.value.trim();
    if (v === old) return;
    if (number && !/^\d+$/.test(v)) { i.value = old; return toast(tr('0 이상의 숫자로 적어 주세요'), true); }
    const ok = await save(v);
    if (ok === false) i.value = old; else { old = v; i.value = v; }
  } });
  return unit ? h('span.unit', {}, i, unit) : i;
}
/** 여러 줄. 칸을 떠나거나 Ctrl+Enter를 누를 때 저장한다. */
function area(now: string, save: Save, hint: string) {
  let old = now;
  const t = h('textarea', { value: old, placeholder: hint, spellcheck: false, rows: Math.min(14, Math.max(4, old.split('\n').length + 1)), onkeydown: e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) t.blur();
    if (e.key === 'Escape') { e.stopPropagation(); t.value = old; t.blur(); }
  }, onblur: async () => {
    const v = t.value.trimEnd();
    if (v === old) return;
    if (await save(v) === false) t.value = old; else old = v;
  } });
  return t;
}
/** 0.7.0 이전의 데몬은 모르는 설정이다. */
const later = (v: Project, make: () => HTMLElement) => (v.setup_when ? make() : h('span.dim', {}, tr('데몬을 다시 켜면 쓸 수 있습니다')));
async function setConfig(k: string, v: string | boolean): Promise<false | void> {
  const c = await act('config', { set: [k, String(v)] });
  if (!c) return false;
  P.config = c;
}
const flag = (k: string, v: boolean) => setConfig(k, v ? 'on' : 'off').then(ok => { if (ok === false) drawSettings(); });

async function pickLang(k: string) {
  if (k === LANG_PICK) return;
  const lost = unsavedFiles();
  if (lost.length && !await ask(tr('저장하지 않은 파일이 있습니다'), tr`${lost.join(', ')}\n\n고친 내용을 버릴까요?`, tr('버리기'), true)) return;
  try { sessionStorage.lang = await invoke('set_lang', { lang: k }); } catch (e) { return fail(e); }
  sessionStorage.langPick = k;
  sessionStorage.settings = '1';
  location.reload();
}

// ── 내용 ───────────────────────────────────────────────

/** 옛 데몬이 모르는 설정이면 왜 못 바꾸는지 보여 준다. */
function conf(k: string, label: string, desc: string, make: (now: never) => HTMLElement, words = '') {
  const key = k.replaceAll('-', '_'), now: Record<string, unknown> | null = P.config && { ...P.config }, has = !!now && key in now;
  return { id: k, label, desc: has || !P.config ? desc : tr`${desc} 데몬을 새 버전으로 다시 켜면 쓸 수 있습니다.`, words, make: () => (has ? make(now![key] as never) : h('span.dim', {}, tr('사용 불가'))) };
}
const local = (k: string, base: boolean, label: string, desc: string, words = '', after: (v: boolean) => void = () => {}) => ({ id: k, label, desc, words, make: () => sw(load(k, base), v => { store(k, v); after(v); }) });
const number = (k: string, label: string, desc: string, unit: string, words: string) => conf(k, label, desc, v => line(v, v => setConfig(k, v), { number: true, unit }), words);
const pickOr = (k: string, label: string, desc: string, items: Record<string, string>, other: string, hint: string, words: string) => conf(k, label, desc, now => {
  const own = !(now in items) || P.own === k;
  return h('div.stack', {}, seg(own ? '*' : now, { ...items, '*': other }, v => { P.own = v === '*' ? k : null; if (v !== '*') setConfig(k, v).then(() => drawSettings()); }),
    own && line(now in items ? '' : now, v => (v ? setConfig(k, v) : false), { hint, wide: true }));
}, words);

const SKIPS: Record<string, [label: string, desc: string]> = { tab: [tr('실행 중인 에이전트나 터미널 닫기'), tr('아직 실행 중인 탭을 닫기 전에 확인합니다.')], worktree: [tr('worktree 삭제'), tr('끄더라도 커밋하지 않은 변경처럼 잃는 것이 있으면 항상 묻습니다.')], file: [tr('파일을 휴지통으로 보내기'), tr('저장하지 않은 내용이 있거나 영구 삭제일 때는 항상 묻습니다.')] };

function settingsPages() {
  const c = P.config, side = (k: 'projects' | 'card' | 'agents' | 'sort' | 'group', label: string, items: Record<string, string>, desc = '') => ({ id: `side-${k}`, label, desc, words: tr('왼쪽 목록 사이드바 카드'), make: () => seg(opts[k], items, v => { if (k === 'sort' && v === 'manual' && !opts.spaceOrder.length) opts.spaceOrder = [...lastOrder]; setOpt(k, v as never); }) });
  const lid = MAC ? tr('덮개를 닫으면 잠들 수 있으니 열어 두세요.') : tr('덮개를 닫을 때의 동작은 전원 설정을 따르고, 배터리로 쓰는 일부 노트북은 Windows가 먼저 재울 수 있습니다.');
  const pages: SettingsPage[] = [
    { id: 'general', icon: 'gear', title: tr('일반'), desc: tr('언어, 절전 방지, 확인 창, 버전'), groups: [
      ['', [{ id: 'lang', label: tr('언어'), desc: tr('시스템은 OS의 언어를 따르고, 한국어가 아니면 영어로 보여 줍니다. 바꾸면 화면을 다시 그리며 에이전트는 계속 실행됩니다.'), words: 'language 언어 한국어 korean english 영어', make: () => seg(LANG_PICK, { system: tr('시스템'), ko: '한국어', en: 'English' }, pickLang) }]],
      ['', [conf('keep-awake', tr('컴퓨터 절전 방지'), tr`에이전트가 작업하는 동안 PC가 잠들지 않게 합니다. 창을 닫아도 동작하며 화면은 꺼질 수 있습니다. ${lid}`, v => sw(v, v => flag('keep-awake', v)), tr('잠자기 sleep awake caffeinate'))]],
      [tr('시작할 때'), [conf('restore-sessions', tr('세션 자동 복구'), tr('데몬이 다시 켜지면 지난번에 열려 있던 에이전트를 모두 이어서 엽니다. 하던 일을 스스로 계속하지는 않고 입력을 기다립니다. 꺼 두면 왼쪽 목록에서 묻습니다.'), v => sw(v, v => flag('restore-sessions', v)), tr('재부팅 이어서 열기 resume restore'))]],
      [tr('확인@@제목'), entries(SKIPS).map(([k, [label, desc]]) => ({ id: `ask-${k}`, label, desc, words: tr('다시 묻지 않기 확인 창'), make: () => sw(!load<Record<string, boolean>>('skip', {})[k], v => store('skip', { ...load<Record<string, boolean>>('skip', {}), [k]: !v })) }))],
      [tr('정보'), [{ id: 'version', label: tr('버전'), desc: st.old ? tr('데몬이 이전 버전입니다. 다시 켜면 새 기능을 모두 쓸 수 있습니다.') : tr('창과 데몬이 같은 버전입니다.'), words: tr('데몬 업데이트'), make: () => h('span.row', {}, h('span.dim', {}, `minnow ${myVersion || ''}`), st.old && h('button.btn', { onclick: restartDaemon }, tr('데몬 다시 켜기'))) },
        { id: 'updates', label: tr('새 버전 확인'), desc: tr('창을 켤 때와 하루에 한 번 GitHub에서 확인하고, 있으면 아래쪽에 알립니다. 누르기 전에는 설치하지 않습니다.'), words: tr('업데이트 update 자동'), make: () => h('span.row', {}, h('button.btn', { disabled: Up.busy, onclick: () => (Up.found ? updateDialog() : checkUpdate(true)) }, Up.found ? tr`${Up.found.version} 보기` : tr('지금 확인')), sw(updatesOn(), v => store('updates', v))) }]]] },
    { id: 'agents', group: tr('에이전트'), icon: 'claude', title: tr('에이전트'), desc: tr('쓸 에이전트와 모델, 동시 실행'), groups: [
      ...agentGroups(),
      [tr('Claude가 불러올 것'), [pickOr('mcp', tr('MCP 서버'), tr('적게 띄울수록 에이전트마다 메모리가 줄어듭니다.'), { all: tr('모두'), none: tr('없음') }, tr('파일'), tr('MCP 설정 파일의 전체 경로'), tr('메모리 mcp')),
        pickOr('plugins', tr('플러그인'), tr('쉼표로 나눠 쓸 것만 적을 수 있습니다.'), { all: tr('모두'), none: tr('없음') }, tr('고르기'), 'name@marketplace, …', 'plugin')]],
      [tr('동시 실행'), [number('max-running', tr('동시에 띄울 에이전트'), tr('넘으면 자리가 날 때까지 기다립니다. 0이면 제한하지 않습니다.'), tr('개'), tr('제한')), number('max-builds', tr('동시에 돌릴 빌드와 테스트'), tr('minnow run에 적용됩니다. 0이면 제한하지 않습니다.'), tr('개'), tr('제한 build test')),
        number('sleep-minutes', tr('쉬는 에이전트 재우기'), tr('이만큼 쉬면 프로세스를 끝내 메모리를 돌려받고, 메시지가 오면 이어서 엽니다. 0이면 재우지 않습니다.'), tr('분'), tr('절전 메모리'))]]] },
    { id: 'terminal', group: tr('워크스페이스'), icon: 'shell', title: tr('터미널'), desc: tr('새로 여는 탭부터 적용됩니다.'), groups: [['', [
      conf('shell', tr('셸'), tr('터미널 탭과 보조 터미널에서 띄웁니다. 비우면 OS 기본값을 씁니다.'), v => h('div.stack', {}, line(v, v => setConfig('shell', v), { hint: tr('OS 기본값'), wide: true }), !MAC && h('small.dim', {}, tr('Windows PowerShell은 약 80MB, cmd는 약 8MB를 씁니다.'))), 'powershell cmd bash zsh'),
      number('scrollback-mb', tr('지난 출력 보관'), tr('터미널마다 이만큼까지 보관합니다. 1에서 100 사이.'), 'MB', tr('scrollback 스크롤 메모리')), number('image-mb', tr('이미지 보관'), tr('터미널에 표시하는 이미지를 탭마다 이만큼까지 보관합니다. 0이면 이미지를 끕니다.'), 'MB', tr('kitty 그림 메모리'))]]] },
    { id: 'editor', group: tr('워크스페이스'), icon: 'pen', title: tr('편집기'), desc: tr('파일 보기와 저장'), groups: [['', [
      local('tidy', false, tr('저장할 때 자동 정리'), tr('프로젝트에 설치된 Prettier를, Rust는 rustfmt를 씁니다. 실패하면 알리고 그대로 저장합니다.'), 'format prettier rustfmt'),
      local('wrap', false, tr('자동 줄 바꿈'), tr('긴 줄을 편집기 너비에 맞춰 접어 보여 줍니다.'), 'word wrap', () => Editor.fontSize()),
      { id: 'mdview', label: tr('Markdown 기본 보기'), desc: tr('미리보기가 있는 파일(Markdown, SVG, Mermaid)을 처음 열 때의 모습입니다.'), words: tr('md preview 미리보기 소스'), make: () => seg(load('source', false) ? 'source' : 'preview', { preview: tr('미리보기'), source: tr('소스') }, v => store('source', v === 'source')) }]]] },
    { id: 'git', group: tr('워크스페이스'), icon: 'branch', title: tr('Git 및 리뷰'), desc: tr('PR 자동 확인과 그래프'), groups: [
      [tr('PR 자동 확인'), [['check-merged', tr('병합됨'), tr('worktree로 전환할 때도 한 번 확인합니다.')], ['check-ci', tr('CI 실패'), ''], ['check-review', tr('리뷰 댓글'), ''], ['check-conflict', tr('충돌'), '']].map(([k = '', label = '', desc = '']) => conf(k, label, desc, v => sw(v, v => flag(k, v)), 'github gh pull request')), tr('5분마다 확인하고 새 소식은 활동에 알립니다. 모두 끄면 gh를 스스로 부르지 않습니다.')],
      [tr('그래프'), [{ id: 'graphall', label: tr('처음 보여 줄 브랜치'), desc: tr('worktree마다 따로 고른 것이 있으면 그것을 따릅니다.'), words: tr('graph 그래프'), make: () => seg(load('graphAll', false) ? 'all' : 'head', { head: tr('현재 브랜치'), all: tr('모든 브랜치') }, v => store('graphAll', v === 'all')) }]]] },
    { id: 'appearance', group: tr('앱'), icon: 'sliders', title: tr('모양'), desc: tr('테마, 글자 크기, 왼쪽 목록, 파일 목록, 상태 줄'), groups: [
      [tr('테마'), [{ id: 'theme', label: tr('테마'), desc: tr('시스템은 OS의 밝기 설정을 따릅니다. Claude의 테마가 auto면 터미널 안의 색도 함께 바뀝니다.'), words: tr('theme 다크 화이트 라이트 어둡게 밝게 dark light white 색'), make: () => seg(pickedTheme(), THEMES, v => { store('theme', v); applyTheme(); }) }]],
      [tr('글자'), [{ id: 'font', label: tr('터미널과 편집기 글자 크기'), desc: tr`터미널이나 편집기에서 ${zoomName}로도 바꿀 수 있습니다.`, words: tr('font size 확대'), make: () => h('span.row', {}, iconButton('minus', tr('작게'), () => { fontSize(-1); drawSettings(); }), h('span.now', {}, String(main.size)), iconButton('plus', tr('크게'), () => { fontSize(1); drawSettings(); }), h('button.seg', { onclick: () => { fontSize(0); drawSettings(); } }, tr('기본값'))) },
        { id: 'uizoom', label: tr('화면 크기'), desc: tr`메뉴와 목록까지 모두 키웁니다. 터미널이나 편집기 밖에서 ${zoomName}로도 바꿀 수 있습니다.`, words: tr('ui zoom 확대 축소 배율'), make: () => h('span.row', {}, iconButton('minus', tr('작게'), () => { zoomUi(-1); drawSettings(); }), h('span.now', {}, `${uiPercent()}%`), iconButton('plus', tr('크게'), () => { zoomUi(1); drawSettings(); }), h('button.seg', { onclick: () => { zoomUi(0); drawSettings(); } }, tr('기본값'))) }]],
      [tr('왼쪽 목록'), [side('group', tr('그룹화 기준'), { none: tr('없음'), project: tr('프로젝트'), pr: 'PR', status: tr('상태') }), side('sort', tr('정렬 기준'), { name: tr('이름'), smart: tr('에이전트 활동'), recent: tr('최근'), manual: tr('수동') }, SORT_NOTE[opts.sort]),
        side('projects', tr('프로젝트 순서'), { manual: tr('수동'), recent: tr('최근') }), side('card', tr('카드 레이아웃'), { detail: tr('상세'), compact: tr('컴팩트') }), side('agents', tr('에이전트 활동 레이아웃'), { full: tr('전체 목록'), compact: tr('컴팩트') }),
        ...entries(PROPS).map(([k, t]) => ({ id: `show-${k}`, label: tr`카드에 ${t} 표시`, desc: '', words: tr('속성'), make: () => sw(opts.show[k], v => setOpt('show', { ...opts.show, [k]: v })) }))]],
      [tr('파일 목록'), ([['ignored', 'showIgnored', tr('Git이 무시한 파일 표시')], ['dots', 'showDots', tr('도트 파일 표시')]] as ['ignored' | 'dots', string, string][]).map(([k, key, label]) => ({ id: key, label, desc: '', words: tr('탐색기 숨김 파일'), make: () => sw(tree[k], v => { tree[k] = v; store(key, v); drawPanel(); }) }))],
      [tr('상태 줄'), [local('memory', true, tr('메모리 표시'), tr('상태 줄과 카드에 표시합니다. 창이 보일 때만 10초마다 재고, 끄면 재지 않습니다.'), 'memory ram', v => { if (v) measure(); else { U.data = null; drawSide(); drawStatus(); } })]]] },
    { id: 'notifications', group: tr('앱'), icon: 'bell', title: tr('알림@@설정'), desc: tr('보고 있는 워크스페이스의 일은 알리지 않습니다. 창을 닫으면 알림도 오지 않습니다.'), groups: [['', notifyRows()], [tr('활동'), [local('activityAutoClear', true, tr('확인한 활동은 목록에서 빼기'), tr('종을 눌러 여는 목록에서 한 번 확인한 것은 다른 것을 열거나 목록을 닫을 때 사라집니다. 끄면 다시 보입니다.'), tr('알림 종 읽음 자동 삭제 지우기'), () => refresh())]]] },
    { id: 'shortcuts', group: tr('앱'), icon: 'help', title: tr('키보드 단축키'), desc: '', groups: [['', shortcuts().map(([k, label], i) => ({ id: `key-${i}`, label, desc: '', words: k, make: () => h('kbd', {}, k) }))]] },
  ];
  for (const root of P.projects || []) pages.push({ id: `project:${root}`, group: tr('프로젝트@@목록'), project: true, title: folderName(root), desc: root, groups: [['', projectRows(root)]] });
  return c === undefined ? [] : pages;
}
function notifyRows(): SettingRow[] {
  const now = { ...NOTIFY, ...load<Partial<NotifySettings>>('notify', {}) }, set = (k: keyof NotifySettings, v: boolean) => { store('notify', { ...now, ...load<Partial<NotifySettings>>('notify', {}), [k]: v }); setNotify(); if (k === 'on') drawSettings(); };
  const rows = ([['on', tr('데스크톱 알림'), MAC ? tr('macOS 알림 센터를 씁니다.') : tr('Windows 알림을 씁니다. 누르면 그 탭이 열립니다.')], ['ask', tr('확인이나 답이 필요할 때'), tr('승인 요청, 질문, 새 메시지')], ['done', tr('작업을 마치거나 실패했을 때'), ''], ['sound', tr('알림음'), '']] as [keyof NotifySettings, string, string][])
    .map(([k, label, desc]) => ({ id: `notify-${k}`, label, desc, words: tr('알림 notification'), make: () => sw(now[k], v => set(k, v), { disabled: k !== 'on' && !now.on }) }));
  return [...rows, { id: 'notify-test', label: tr('시험 알림'), desc: tr('보이지 않으면 OS의 방해 금지 설정을 확인하세요.'), words: tr('알림'), make: () => {
    const out = h('span.dim', { role: 'status' });
    return h('span.row', {}, out, h('button.btn', { onclick: async () => {
      out.textContent = MAC ? tr('권한을 묻는 창이 뜨면 허용해 주세요…') : '';
      try { await invoke('notify_test', { sound: { ...NOTIFY, ...load<Partial<NotifySettings>>('notify', {}) }.sound }); out.textContent = tr('시험 알림을 보냈습니다.'); } catch (e) { out.textContent = String(e); }
    } }, tr('시험 알림 보내기')));
  } }];
}
function projectRows(root: string): SettingRow[] {
  const p = P.project?.root === root ? P.project.v : null, set = (change: ProjectSet) => act('project', { cwd: root, set: { worktrees: null, setup: null, copy: null, ...change } }).then(v => {
    if (v === undefined) return false;
    if (P.project?.root === root) P.project.v = v;
    return true;
  });
  const row = (id: string, label: string, desc: string, words: string, make: (p: Project) => HTMLElement) => ({ id: `project-${id}`, label, desc, words, make: () => (p ? make(p.project) : h('span.dim', {}, P.project?.error || tr('읽는 중…'))) });
  const drop = { id: 'project-drop', label: tr('프로젝트 제거'), desc: tr('파일은 디스크에 남으므로 나중에 다시 추가할 수 있습니다.'), words: tr('삭제'), make: () => h('button.btn', { onclick: () => removeProject(root) }, tr('제거…')) };
  const folder = st.projects.find(x => x.root === root)?.folder;
  return [...(folder ? [] : [
    row('worktrees', tr('worktree 위치'), tr('바꿔도 이미 만든 worktree는 옮기지 않습니다.'), tr('폴더 경로'), v => h('span.row', {}, line(v.worktrees, t => (t ? set({ worktrees: t }) : false), { wide: true }), h('button.btn', { onclick: async () => { const [f] = await pickFolders(v.worktrees || null, false); if (f && await set({ worktrees: f }) !== false) drawSettings(); } }, tr('고르기')))),
    row('copy', tr('새 worktree로 복사할 파일'), tr('.env처럼 Git에 없는 파일을 쉼표로 나눠 적습니다.'), 'env', v => line(v.copy.join(', '), t => set({ copy: t.split(',').map(s => s.trim()).filter(Boolean) }), { hint: '.env, .env.local', wide: true })),
    row('setup', tr('셋업 스크립트'), tr`새 worktree를 만들 때 그 폴더에서 실행합니다. 한 줄이라도 실패하면 멈춥니다. ${MAC ? 'sh' : 'cmd'} 문법이며, 첫 줄을 #!/usr/bin/env bash로 시작하면 ${MAC ? 'bash' : 'Git Bash'}로 실행합니다.\n쓸 수 있는 변수: MINNOW_ROOT(원래 저장소 폴더), MINNOW_WORKTREE(새 worktree 폴더), MINNOW_WORKSPACE_NAME(폴더 이름)`, tr('setup script 준비 명령 설정 스크립트'), v => area(v.setup || '', t => set({ setup: t }).then(ok => { if (ok !== false) drawSettings(); return ok; }), MAC ? 'cp "$MINNOW_ROOT/.env" .\npnpm install' : 'copy "%MINNOW_ROOT%\\.env" .\npnpm install')),
    row('setup-when', tr('셋업 스크립트 실행 시기'), tr('새 worktree를 만들 때의 기본 동작입니다. 만드는 창에서 바꿀 수 있습니다.'), 'setup ask skip', v => later(v, () => seg(v.setup_when, { run: tr('항상 실행'), ask: tr('매번 묻기'), skip: tr('건너뛰기') }, k => { v.setup_when = k as When; set({ setup_when: k as When }); }))),
    row('setup-wait', tr('셋업 스크립트가 끝난 뒤 에이전트 시작'), tr('끄면 바로 시작하고, 스크립트는 옆 탭에서 함께 돕니다.'), 'setup wait', v => later(v, () => sw(v.setup_wait, on => set({ setup_wait: on })))),
  ]),
    { id: 'project-shown', label: tr('왼쪽 목록에 표시'), desc: tr('숨겨도 터미널과 에이전트는 계속 실행됩니다.'), words: tr('숨기기'), make: () => sw(!opts.hidden.includes(root), v => (v ? showProject(root) : setOpt('hidden', [...opts.hidden, root]))) }, drop,
  ];
}

// ── 페이지 ─────────────────────────────────────────────

async function openSettings(page = P.page, row: string | null = null) {
  if (st.board !== 'settings') P.from = st.board;
  Object.assign(P, { page, q: '', focus: row, own: null });
  st.board = 'settings';
  refresh();
  drawSettings();
  const [c, list] = await Promise.all([act('config', { set: null }), act('projects')]);
  if (st.board !== 'settings') return;
  P.config = c || {};
  P.projects = [...new Set([...st.spaces.filter(x => x.root).map(projectKey), ...Object.keys(list || {})])].sort((a, b) => folderName(a).localeCompare(folderName(b), LANG));
  showSettings(P.page, row);
  if (!row) $('settings').querySelector<HTMLInputElement>('.find')?.focus();
}
const settings = () => openSettings();
const projectSettings = (root: string) => openSettings(`project:${root}`);
function closeSettings() { st.board = P.from === 'settings' ? false : P.from; refresh(); if (!st.board && !showsDoc()) main.focus(); }

function showSettings(page: string, row: string | null = null) {
  Object.assign(P, { page, focus: row, own: null });
  drawSettings(true);
  if (!page.startsWith('project:')) return;
  const root = page.slice(8);
  if (P.project?.root === root && P.project.v) return;
  P.project = { root };
  send('project', { cwd: root, set: null }).then(v => { P.project = { root, v }; }, e => { P.project = { root, error: String(e) }; }).then(() => { if (st.board === 'settings' && P.page === page) drawSettings(); });
}

function drawSettings(top = false) {
  const box = $('settings');
  if (st.board !== 'settings') return;
  const pages = settingsPages(), page = pages.find(p => p.id === P.page) || pages[0]!;
  if (!box.firstChild) {
    const find = h('input.find', { placeholder: tr('설정 검색'), 'aria-label': tr('설정 검색'), spellcheck: false, oninput: e => { P.q = e.target.value; P.at = 0; drawNav(); }, onkeydown: e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); if (!P.q) return closeSettings(); e.target.value = P.q = ''; return drawNav(); }
      const found = P.found || [];
      if (!P.q || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || !found.length) return;
      e.preventDefault();
      if (e.key === 'Enter') { const to = found[P.at || 0]; if (to) showSettings(to.page, to.row); return; }
      P.at = ((P.at || 0) + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
      drawNav();
    } });
    box.append(h('aside', { 'aria-label': tr('설정') }, h('div.set-drag', { 'data-tauri-drag-region': '' }), h('button.set-back', { onclick: closeSettings }, icon('left'), tr('앱으로 돌아가기')), find, h('nav')),
      h('section', {}, h('div.set-drag', { 'data-tauri-drag-region': '' }), h('div.set-scroll')));
  }
  const find = box.querySelector<HTMLInputElement>('.find')!;
  if (find.value !== P.q) find.value = P.q;
  drawNav();
  const view = box.querySelector<HTMLElement>('.set-scroll')!, at = view.scrollTop, held = view.contains(document.activeElement) ? document.activeElement?.closest<HTMLElement>('[data-row]')?.dataset.row : null;
  const nth = !held ? -1 : [...view.querySelectorAll<HTMLInputElement>(`[data-row="${CSS.escape(held)}"] :is(button, input)`)].indexOf(document.activeElement as HTMLInputElement);
  view.replaceChildren(h('div.set-page', {}, h('h2', {}, page.title), page.desc && h('p.dim', {}, page.desc),
    page.groups.map(([title, rows, note]) => h('div.set-group', {}, title && h('h3', {}, title), note && h('p.dim', {}, note), h('div.set-rows', {}, rows.map(settingRow))))));
  view.scrollTop = top ? 0 : at;
  if (held) view.querySelectorAll<HTMLInputElement>(`[data-row="${CSS.escape(held)}"] :is(button, input)`)[nth]?.focus();
  if (P.focus) {
    const el = view.querySelector<HTMLElement>(`[data-row="${CSS.escape(P.focus)}"]`);
    P.focus = null;
    el?.scrollIntoView({ block: 'center' });
    el?.classList.add('found');
  }
}
function settingRow(r: SettingRow) {
  const make = r.make(), input = make.matches('input') ? make : make.querySelector('input');
  if (input) input.setAttribute('aria-label', r.label);
  return h('div.set-row', { 'data-row': r.id }, h('div.fill', {}, h('div', {}, r.label), r.desc && h('p.dim', {}, r.desc)), make);
}
function drawNav() {
  const nav = $('settings').querySelector('nav')!, pages = settingsPages();
  const words = P.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const has = (...t: (string | undefined)[]) => words.every(w => t.join(' ').toLowerCase().includes(w));
    // 프로젝트 이름으로 찾은 것이 아니면 프로젝트마다 같은 항목을 되풀이하지 않는다.
    P.found = pages.flatMap(p => [...(has(p.title) ? [{ page: p.id, title: p.title, where: p.group || '' }] : []),
      ...(p.project ? [] : p.groups.flatMap(([g, rows]) => rows.filter(r => has(r.label, r.desc, r.words, g)).map(r => ({ page: p.id, row: r.id, title: r.label, where: [p.title, g].filter(Boolean).join(' › ') }))))]).slice(0, 40);
    P.at = Math.min(P.at || 0, Math.max(0, P.found.length - 1));
    nav.replaceChildren(...(P.found.length ? P.found.map((f, i): HTMLElement => h(`button.set-hit${i === P.at ? '.on' : ''}`, { onclick: () => { P.at = i; showSettings(f.page, f.row); } }, h('span', {}, f.title), h('small', {}, f.where))) : [h('p.dim', {}, tr('일치하는 설정이 없습니다'))] as HTMLElement[]));
    return nav.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'nearest' });
  }
  let group: string | undefined;
  nav.replaceChildren(...solid(pages.flatMap((p): Kid[] => {
    const head = p.group !== group && p.group && h('h5', {}, p.group);
    group = p.group;
    return [head, h(`button.set-nav${p.id === P.page ? '.on' : ''}`, { title: p.project ? p.desc : '', 'aria-current': p.id === P.page ? 'page' : undefined, onclick: () => showSettings(p.id) }, p.project ? badge(p.title) : icon(p.icon ?? 'gear'), h('span', {}, p.title))];
  })));
}
