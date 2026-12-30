// 오른쪽 패널의 에이전트 세션 기록. Claude Code가 남긴 대화 파일을 읽는다.

interface HistoryView { scope: 'space' | 'project' | 'all'; sort: 'updated' | 'created'; group: 'project' | 'folder' | 'none'; hideEmpty: boolean }
const H: HistoryView & { limit: number; data: Listing | null; loading: boolean; error: string | null; at: number; query: string; hits: Map<string, SessionHit> | null; searching: boolean; open: Set<string>; folded: Set<string> } = {
  scope: 'project', sort: 'updated', group: 'project', hideEmpty: false,
  limit: 250, data: null, loading: false, error: null, at: 0,
  query: '', hits: null, searching: false, open: new Set(), folded: new Set(),
};
const HISTORY_DEFAULT: Omit<HistoryView, 'scope'> = { sort: 'updated', group: 'project', hideEmpty: false };
const SCOPES: Record<HistoryView['scope'], string> = { space: tr('워크스페이스'), project: tr('프로젝트'), all: tr('전체') };

const samePath = (p: string | null | undefined) => { const s = (p || '').replaceAll('\\', '/').replace(/\/$/, ''); return MAC ? s : s.toLowerCase(); };
const inside = (p: string, dir: string | null | undefined) => !!dir && (samePath(p) === samePath(dir) || samePath(p).startsWith(`${samePath(dir)}/`));
const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
/** 대화가 일어난 worktree. 겹치면 더 안쪽 것. */
const spaceOf = (s: Session) => st.spaces.filter(x => x.path && inside(s.cwd, x.path)).sort((a, b) => b.path.length - a.path.length)[0];
const projectOf = (s: Session) => { const x = spaceOf(s); return x ? project(x) : folderName(s.cwd) || tr('알 수 없음'); };
const agentOf = (s: Session) => st.agents.find(a => a.session_id === s.id && live(a)) || st.agents.find(a => a.session_id === s.id);
const longAgo = (t: number) => { const s = ago(t); return s === tr('지금') ? tr('방금 전') : tr`${s} 전`; };
const when = (s: Session, k: 'updated' | 'created') => (s[k] && Date.parse(s[k])) || s.mtime;

async function loadSessions(force?: boolean) {
  if (H.loading || (!force && Date.now() - H.at < 5000)) return;
  H.loading = true;
  drawPanel();
  try { H.data = await invoke('sessions', { limit: H.limit }); H.error = null; } catch (e) { H.error = String(e); }
  H.loading = false;
  H.at = Date.now();
  drawPanel();
}

let searchTimer: number | undefined, searchNo = 0;
function searchSessions(q: string) {
  H.query = q;
  H.hits = null;
  const n = ++searchNo;
  clearTimeout(searchTimer);
  H.searching = q.trim().length > 1;
  drawPanel();
  if (H.searching) searchTimer = setTimeout(async () => {
    let hits: SessionHit[] = [];
    try { hits = await invoke('search_sessions', { query: q, limit: H.limit }); } catch (e) { fail(e); }
    if (n !== searchNo) return;
    H.hits = new Map(hits.map(x => [x.id, x]));
    H.searching = false;
    drawPanel();
  }, 300);
}

function shownSessions() {
  const x = space(), words = H.query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (s: Session) => !words.length || H.hits?.has(s.id)
    || words.every(w => [s.title, s.first_prompt, s.last_text, s.last_prompt, s.cwd, s.branch, s.id, s.model].some(t => t?.toLowerCase().includes(w)));
  const near = (s: Session) => H.scope === 'all' || (x && (H.scope === 'space' ? inside(s.cwd, x.path)
    : inside(s.cwd, projectKey(x)) || st.spaces.some(o => projectKey(o) === projectKey(x) && inside(s.cwd, o.path)) || inside(s.cwd, `${projectKey(x)}-worktrees`)));
  return (H.data?.sessions || []).filter(s => near(s) && found(s) && !(H.hideEmpty && !s.turns)).sort((a, b) => when(b, H.sort) - when(a, H.sort));
}

function historyHead() {
  const set = <K extends keyof HistoryView>(k: K, v: HistoryView[K]) => { (H as HistoryView)[k] = v; store('history', { scope: H.scope, sort: H.sort, group: H.group, hideEmpty: H.hideEmpty }); drawPanel(); };
  const input: HTMLInputElement = h('input.find', { value: H.query, placeholder: tr('세션 검색'), spellcheck: false, 'aria-label': tr('세션 검색'), oninput: e => { if (!e.isComposing) searchSessions(input.value); },
    oncompositionend: () => searchSessions(input.value), onkeydown: e => { if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; searchSessions(''); } } });
  const options = (e: MouseEvent) => popover(e, () => [
    choices(tr('정렬 기준'), H.sort, { updated: tr('마지막 업데이트'), created: tr('생성됨') }, v => set('sort', v)),
    choices(tr('그룹화 기준'), H.group, { project: tr('프로젝트'), folder: tr('폴더'), none: tr('없음') }, v => set('group', v)),
    toggle(tr('빈 세션 숨기기'), H.hideEmpty, v => set('hideEmpty', v)),
    h('button.reset', { onclick: () => { Object.assign(H, HISTORY_DEFAULT); set('scope', H.scope); } }, tr('보기 재설정')),
  ]);
  return [
    h('div.bar.line', {}, h('span.fill', {}, tr('에이전트 세션 기록')), iconButton('sliders', tr('보기 옵션'), options, '.small'),
      iconButton('refresh', tr('세션 기록 새로고침'), () => loadSessions(true), '.small')),
    h('div.choice', {}, entries(SCOPES).map(([k, t]) => h(`button${H.scope === k ? '.on' : ''}`, { onclick: () => set('scope', k) }, t))),
    h('div.find-box', {}, input, iconButton('x', tr('검색 지우기'), () => { input.value = ''; searchSessions(''); input.focus(); }, '.small')),
  ];
}

function historyBody() {
  if (!H.data) return [h('div.empty', {}, H.error || tr('세션 스캔 중'))];
  const list = shownSessions(), out = [];
  if (H.error) out.push(h('div.empty', {}, H.error));
  if (H.searching) out.push(h('div.empty', {}, tr('대화 내용에서 찾는 중…')));
  else if (!list.length) out.push(h('div.empty', {}, !H.data.sessions.length ? tr('에이전트 세션을 찾을 수 없습니다') : H.scope !== 'all' && !space() ? tr('워크스페이스를 고르거나 "전체"를 누르세요') : tr('현재 필터와 일치하는 세션이 없습니다')));
  const groups = new Map();
  for (const s of list) {
    const k = H.group === 'project' ? projectOf(s) : H.group === 'folder' ? s.cwd || tr('알 수 없음') : '';
    (groups.get(k) || groups.set(k, []).get(k)).push(s);
  }
  for (const [name, items] of groups) {
    const shut = H.folded.has(name);
    if (name) out.push(h('button.group', { title: name, onclick: () => { if (!H.folded.delete(name)) H.folded.add(name); drawPanel(); } },
      icon(shut ? 'right' : 'down'), h('span', {}, H.group === 'folder' ? folderName(name) : name), h('small', {}, String(items.length))));
    if (!shut) out.push(...items.map(sessionRow));
  }
  if (H.data.more) out.push(h('button.seg.wide', { onclick: () => { H.limit += 250; loadSessions(true); } }, tr('세션 더 보기')));
  return out;
}

function marked_(text: string) {
  const words = H.query.split(/\s+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return [text];
  const re = new RegExp(`(${words.join('|')})`, 'gi');
  return text.split(re).map((t, i) => (i % 2 ? h('mark', {}, t) : t));
}
function sessionRow(s: Session) {
  const a = agentOf(s), x = spaceOf(s), hit = H.hits?.get(s.id), open = H.open.has(s.id);
  const [role, text] = hit ? [hit.role, hit.snippet] : [s.last_role, s.last_text];
  const quote = (label: string, t: string) => t && h('div.quote', {}, h('div.row', {}, h('b', {}, label), iconButton('copy', tr('복사'), () => copyText(t), '.small')), h('p.text', {}, marked_(t)));
  return h(`div.session${open ? '.open' : ''}${a && live(a) ? '.live' : ''}`, { oncontextmenu: e => sessionMenu(e, s) },
    h('button.head', { 'aria-expanded': String(open), onclick: () => { if (!H.open.delete(s.id)) H.open.add(s.id); drawPanel(); } },
      h('span.title', { title: s.title }, marked_(s.title || (s.turns ? tr('제목 없음') : tr('빈 세션')))),
      h('span.said', {}, text ? [role === 'user' ? h('b', {}, tr('나: ')) : '', ...marked_(text)] : s.turns ? tr('대화 미리보기를 사용할 수 없습니다') : tr('대화가 저장되지 않음')),
      h('span.meta', {}, h('span.kind', { title: a && live(a) ? `Claude · ${LABEL[a.status]}` : 'Claude' }, icon('claude'), a && live(a) && h(`span.dot.${a.status}`)),
        s.model && h('span.model', { title: s.model }, shortModel(s.model)),
        (x || s.cwd) && h('span.place', { title: s.cwd }, icon(x ? 'layers' : 'folder'), h('span', {}, x ? x.title : folderName(s.cwd))), s.branch && h('span.place.at', { title: s.branch }, icon('branch'), h('span', {}, s.branch)), h('span.gap'),
        s.turns > 0 && h('span.num', { title: tr`메시지 ${s.turns}개` }, icon('chat'), String(s.turns)), h('span.num', { title: new Date(when(s, H.sort)).toLocaleString(LANG) }, icon('history'), longAgo(when(s, H.sort))))),
    h('span.more', {}, iconButton('more', tr('더 보기'), e => sessionMenu(e, s), '.small')),
    open && h('div.detail', {}, quote(tr('첫 프롬프트'), s.first_prompt), s.last_prompt !== s.first_prompt && quote(tr('최근 프롬프트'), s.last_prompt),
      h('small.dim', { title: s.cwd }, s.cwd), h('div.row', {}, h('button.btn.go', { onclick: () => resumeSession(s) }, a ? tr('원래 창으로 이동') : tr('새 탭에서 재개')))));
}
const copyText = (t: string) => navigator.clipboard.writeText(t).then(() => toast(tr('복사했습니다')), fail);

function sessionMenu(e: MouseEvent, s: Session) {
  const a = agentOf(s);
  menu(e, [
    [a ? tr('원래 창으로 이동') : tr('새 탭에서 재개'), () => resumeSession(s)], '-',
    [tr('재개 명령 복사'), () => copyText(`cd "${s.cwd}"; claude --resume ${s.id}`)], [tr('세션 ID 복사'), () => copyText(s.id)], [tr('로그 경로 복사'), () => copyText(s.path)], '-',
    [tr('로그 열기'), () => openFile(s.path)], [tr('로그 위치 열기'), () => invoke('open_outside', { target: s.path, reveal: true }).catch(fail)],
    [tr('작업 디렉터리 열기'), () => invoke('open_outside', { target: s.cwd, reveal: false }).catch(fail)], '-',
    [tr('세션 삭제'), () => deleteSession(s), '', true],
  ]);
}
async function resumeSession(s: Session) {
  const a = agentOf(s);
  if (a) {
    selectSpace(a.space, a.id);
    if (!live(a) || a.status === 'sleeping') act('resume', { agent: a.id });
    return;
  }
  // 다른 터미널에서 열려 있는지는 알 수 없다.
  if (Date.now() - s.mtime < 120000 && !await ask(tr('방금까지 쓰인 대화입니다'), tr('다른 터미널에서 아직 열려 있다면 두 곳의 대화가 섞일 수 있습니다.'), tr('그래도 재개'))) return;
  const v = await act('new', { ...NEW, cwd: s.cwd, resume: s.id });
  if (v) st.want = v.id;
}
async function deleteSession(s: Session) {
  if (agentOf(s)) return toast(tr('탭에 열려 있거나 이어서 열 수 있는 대화입니다. 탭을 먼저 지우세요.'), true);
  if (!await ask(tr('세션을 삭제할까요?'), tr`${s.title || tr('제목 없음')}\n${s.path}\n\n이 대화 기록을 지웁니다. 다시 이어서 열 수 없고, 되돌릴 수 없습니다.`, tr('삭제'), true)) return;
  try { await invoke('delete_session', { path: s.path }); } catch (e) { return fail(e); }
  if (H.data) H.data.sessions = H.data.sessions.filter(o => o.id !== s.id);
  drawPanel();
}
