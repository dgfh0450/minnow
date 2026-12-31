// 왼쪽 패널의 활동: 확인이 필요하거나 끝난 에이전트와 받은 메시지. Orca의 활동 목록을 따른다.

interface ActivityView { unread: boolean; status: 'all' | 'attention' | 'done' | 'failed' }
const ACT_FILTER: Record<ActivityView['status'], string> = { all: tr('모든 상태'), attention: tr('확인 필요'), done: tr('완료'), failed: tr('실패') };
const FROM: Partial<Record<Kind, string>> = { question: tr('질문'), done: tr('완료 보고'), notice: tr('알림') };
/** 활동 한 줄. 에이전트의 일이거나 받은 메시지(mail)다. */
interface Activity {
  key: string; at: number; todo: boolean; read: boolean; kind: ActivityView['status'];
  title: string; badge: string; line: string; where: string;
  agent?: string; status?: Status; proposal?: number; mail?: Message; from?: string; space?: string;
}
interface ActivityRow extends Activity { when: string; on: boolean; picked: boolean; open: boolean }
interface ReadMark { at: number; read?: boolean; gone?: boolean }
const A: ActivityView & { mail: Message[]; loading: boolean; again: boolean; rev: number; open: number | null; sel: string | null; drafts: Map<number, string>; picked: Set<string>; last: string | null; finding: boolean; q: string } = {
  mail: [], loading: false, again: false, rev: -1,
  open: null, sel: null,             // 펼친 메시지, 마지막으로 연 줄
  drafts: new Map(), picked: new Set(), last: null,
  finding: false, q: '',
  unread: false, status: 'all', ...load<Partial<ActivityView>>('activityView', {}),
};
/** 에이전트별 읽음 표시: {id: {at, read, gone}}. at이 지금 상태의 시각과 다르면 지난 일이다. */
let marks = load<Record<string, ReadMark>>('activity', {});
const showing = () => st.side === 'activity';
/** 확인한 활동을 목록에서 뺄지. 지우지는 않으므로 끄면 다시 보인다. */
const autoClear = () => load('activityAutoClear', true);

function mark(id: string, change: Partial<ReadMark>) {
  const a = agent(id);
  if (!a) return;
  const old = marks[id]?.at === a.since ? marks[id] : null;
  marks[id] = { ...old, at: a.since, ...change };
  marks = Object.fromEntries(entries(marks).filter(([k]) => agent(k)));
  store('activity', marks);
}

function activities() {
  const out: Activity[] = [];
  const where = (x: Space | undefined) => (x ? [project(x), x.title !== project(x) && x.title].filter(Boolean).join(' · ') : '');
  for (const a of st.agents) {
    const ask = a.status === 'needs_approval', bad = a.status === 'failed';
    // 다른 에이전트가 맡긴 worker는 사용자가 나서야 할 때만 보인다. 결과는 맡긴 쪽으로 간다.
    if (a.tab !== 'claude' || !(ask || bad || (a.status === 'idle' && a.last_message)) || (!ask && a.coordinator)) continue;
    const m = marks[a.id]?.at === a.since ? marks[a.id] : null;
    if (m?.gone && !ask) continue;
    const x = st.spaces.find(x => x.id === a.space);
    out.push({ key: `agent:${a.id}`, agent: a.id, at: a.since, todo: ask, read: !ask && (m ? !!m.read : !a.attention), kind: ask ? 'attention' : bad ? 'failed' : 'done',
      title: nameOf(a), badge: ask ? tr('확인 필요') : bad ? tr('실패') : '', line: ask ? tr('승인이나 답을 기다리고 있습니다.') : bad ? a.note || tr('실패했습니다.') : a.note || oneLine(a.last_message), where: where(x), status: a.status });
  }
  for (const p of st.proposals) out.push({ key: `proposal:${p.id}`, proposal: p.id, at: p.at, todo: true, read: false, kind: 'attention', title: proposer(p), badge: tr('승인 필요'), line: tr('프로젝트 설정을 바꾸자고 제안했습니다.'), where: folderName(p.root), from: p.agent });
  for (const m of A.mail) {
    const a = agent(m.from), todo = m.kind === 'question' && !m.answered && !!a && live(a), x = st.spaces.find(x => x.id === (a?.space ?? m.from));
    out.push({ key: `mail:${m.id}`, mail: m, at: m.at, todo, read: !todo && m.delivery === 'delivered', kind: todo ? 'attention' : m.kind === 'done' ? 'done' : 'all',
      title: a ? nameOf(a) : x?.title || (m.from === 'user' ? tr('나') : m.from), badge: todo ? tr('답 필요') : FROM[m.kind] || tr('메시지'), line: oneLine(m.body), where: where(x) || tr('받은 메시지'), from: a?.id, space: x?.id });
  }
  // 방금 연 것은 읽는 동안 남겨 둔다.
  return out.filter(e => !e.read || e.key === A.sel || !autoClear()).sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
}
function shownActivities(all = activities()) {
  const q = A.q.trim().toLowerCase();
  return all.filter(e => (!A.unread || !e.read || e.key === A.sel) && (A.status === 'all' || e.kind === A.status)
    && (!q || [e.title, e.where, e.badge, e.mail?.body ?? e.line].some(s => s?.toLowerCase().includes(q))));
}
/** 종에 점을 찍을지. 메시지는 데몬이 센 수를 쓴다. */
const unreadCount = () => st.inbox + activities().filter(e => (e.agent || e.proposal) && !e.read).length;

async function loadMail() {
  if (A.loading) { A.again = true; return; }
  A.loading = true;
  try { A.mail = await send('inbox', { mark_read: false }); } catch { /* 끊겼으면 다시 연결된 뒤 읽는다 */ }
  A.loading = false;
  if (A.again) { A.again = false; return loadMail(); }
  if (showing()) drawSide();
}
/** 새 스냅샷마다 부른다. 보고 있을 때만 메시지를 다시 읽는다. */
function activityChanged(rev: number) {
  if (!showing() || rev === A.rev) return;
  A.rev = rev;
  loadMail();
}

function showSide(which: State['side']) {
  // 이미 보고 있는 것을 다시 누르면 Orca처럼 왼쪽 패널을 접는다.
  if (st.side === which && st.sideOpen && !st.board) return toggleSide();
  st.side = which;
  A.sel = null;
  store('side', which);
  if (!st.sideOpen) { st.sideOpen = true; store('sideOpen', true); }
  if (which === 'spaces') st.board = false;
  else { A.rev = -1; loadMail(); }
  refresh();
}
function openActivity() {
  if (st.board === 'settings') st.board = false;
  if (!showing() || !st.sideOpen) showSide('activity');
  setTimeout(() => $('activity').querySelector<HTMLElement>('.act-row')?.focus());
}
function toggleActivity() { if (showing() && st.sideOpen) { showSide('spaces'); main.focus(); } else openActivity(); }

const setAct = (change: Partial<ActivityView>) => {
  Object.assign(A, change);
  store('activityView', { unread: A.unread, status: A.status });
  drawActivity(true);
};
/** set: read, unread, clear */
async function markActs(list: Activity[], set: Mark) {
  for (const e of list) if (e.agent && !(e.todo && set !== 'read')) mark(e.agent, set === 'clear' ? { gone: true, read: true } : { read: set === 'read' });
  const ids = list.flatMap(e => (e.mail && !(e.todo && set === 'clear') ? [e.mail.id] : []));
  if (ids.length && await act('mail', { ids, set }) === undefined) return;
  if (set === 'clear') list.forEach(e => A.picked.delete(e.key));
  if (ids.length) await loadMail();
  refresh();
}

function openAct(e: Activity) {
  A.sel = e.key;
  if (e.proposal) { showProposal(e.proposal); return; }
  if (e.agent) {
    if (!e.todo) mark(e.agent, { read: true });
    const a = agent(e.agent);
    if (a && st.spaces.some(x => x.id === a.space)) selectSpace(a.space, e.agent);
    return;
  }
  if (!e.mail) return;
  A.open = A.open === e.mail.id ? null : e.mail.id;
  if (A.open && e.mail.delivery !== 'delivered') markActs([e], 'read');
  drawActivity(true);
  if (A.open && e.todo) $('activity').querySelector('textarea')?.focus();
}
async function answerMail(m: Message) {
  const body = A.drafts.get(m.id)?.trim();
  if (!body || await act('reply', { id: m.id, body }) === undefined) return;
  A.drafts.delete(m.id);
  A.open = null;
  toast(tr('답을 보냈습니다'));
  await loadMail();
  drawActivity(true);
}

function pickAct(e: Activity, range: boolean) {
  const keys = shownActivities().filter(x => !x.todo).map(x => x.key), on = !A.picked.has(e.key);
  const [from, to] = [keys.indexOf(range && A.last ? A.last : e.key), keys.indexOf(e.key)].sort((a, b) => a - b) as [number, number];
  for (const k of keys.slice(Math.max(0, from), to + 1)) if (on) A.picked.add(k); else A.picked.delete(k);
  A.last = e.key;
  drawActivity(true);
}

function drawActivity(force = false) {
  const box = $('activity');
  if (!showing()) return;
  // 답을 쓰는 중에 새 소식이 와도 입력칸을 새로 만들지 않는다.
  if (!force && document.activeElement?.tagName === 'TEXTAREA' && box.contains(document.activeElement)) return;
  const all = activities(), list = shownActivities(all), can = list.filter(e => !e.todo);
  for (const k of A.picked) if (!can.some(e => e.key === k)) A.picked.delete(k);
  const picked = can.filter(e => A.picked.has(e.key)), unread = all.some(e => !e.read && !e.todo);
  if (!box.firstChild) box.append(h('div.act-head'), h('div.act-bar'), h('div.act-find'), h('div.act-list', { tabIndex: -1, onkeydown: moveAct }));
  const [head, bar, find, rows] = box.children as unknown as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
  part(head, [all.length, unread], () => [h('b', {}, tr('활동')), h('small', {}, all.length ? tr`항목 ${all.length}개` : ''), h('span.fill'),
    h('button.seg', { disabled: !unread, title: tr('모두 읽음으로 표시'), onclick: () => markActs(activities().filter(e => !e.read && !e.todo), 'read') }, tr('모두 읽음'))]);
  part(bar, [can.length, picked.length, picked.some(e => e.read), picked.some(e => !e.read), A.unread, A.status, A.finding], () => {
    const box = h('input', { type: 'checkbox', disabled: !can.length, checked: picked.length > 0 && picked.length === can.length, indeterminate: picked.length > 0 && picked.length < can.length, title: tr('모두 선택'), 'aria-label': tr('모두 선택'),
      onchange: () => { const on = picked.length < can.length; A.picked = new Set(on ? can.map(e => e.key) : []); drawActivity(true); } });
    const by = (test: (e: Activity) => boolean) => () => { A.picked = new Set(can.filter(test).map(e => e.key)); drawActivity(true); };
    const start = [box, h('button.icon.small.thin', { title: tr('선택 기준'), 'aria-label': tr('선택 기준'), disabled: !can.length, onclick: e => menu(e, [[tr('모두'), by(() => true)], [tr('없음'), by(() => false)], [tr('읽음'), by(x => x.read)], [tr('읽지 않음'), by(x => !x.read)]]) }, icon('down'))];
    if (picked.length) return [...start, h('span.fill', {}, tr`${picked.length}개 선택됨`), picked.some(e => !e.read) && iconButton('check', tr('읽음으로 표시'), () => markActs(picked, 'read'), '.small'),
      picked.some(e => e.read) && iconButton('unread', tr('읽지 않음으로 표시'), () => markActs(picked, 'unread'), '.small'), iconButton('x', tr('지우기'), () => markActs(picked, 'clear'), '.small')];
    return [...start, h(`button.chip${A.unread ? '.on' : ''}`, { 'aria-pressed': String(A.unread), title: tr('읽지 않은 것만 보기'), onclick: () => setAct({ unread: !A.unread }) }, icon('unread'), A.status === 'all' && tr('읽지 않음')),
      h(`button.chip${A.status === 'all' ? '' : '.on'}`, { title: tr('상태별 필터'), onclick: e => menu(e, entries(ACT_FILTER).map(([k, t]) => [t, () => setAct({ status: k }), k === A.status ? '✓' : ''])) }, icon('filter'), A.status !== 'all' && ACT_FILTER[A.status], icon('down')),
      h('span.fill'), iconButton('search', A.finding ? tr('검색 지우기') : tr('활동 검색'), () => { A.finding = !A.finding; A.q = ''; drawActivity(true); find.querySelector('input')?.focus(); }, `.small${A.finding ? '.on' : ''}`)];
  });
  part(find, A.finding, () => [A.finding && h('input', { placeholder: tr('활동 필터링…'), 'aria-label': tr('활동 검색'), spellcheck: false, oninput: e => { A.q = e.target.value; drawActivity(true); },
    onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); A.finding = false; A.q = ''; drawActivity(true); } } })]);
  const now = currentTab()?.id;
  const data = list.map(e => ({ ...e, when: ago(e.at), on: e.mail ? A.sel === e.key : !st.board && !showsDoc() && e.agent === now, picked: A.picked.has(e.key), open: !!e.mail && A.open === e.mail.id }));
  part(rows, [data, picked.length > 0, !!all.length], () => {
    if (list.length) return data.map(e => actRow(e, picked.length > 0));
    const filtered = all.length > 0;
    return [h('div.act-empty', {}, icon('check'), h('b', {}, filtered ? tr('일치하는 활동 없음') : tr('모두 확인했습니다')),
      filtered ? h('button.seg', { onclick: () => { A.finding = false; A.q = ''; setAct({ unread: false, status: 'all' }); } }, A.status === 'all' && !A.q ? tr('읽은 활동 표시') : tr('필터 지우기')) : h('small', {}, tr('에이전트 알림이 여기에 표시됩니다.')))];
  });
}

function actRow(e: ActivityRow, picking: boolean) {
  const m = e.mail, a = agent(e.agent || e.from);
  const tools = !e.todo && h('span.act-tools', {}, iconButton(e.read ? 'unread' : 'check', e.read ? tr('읽지 않음으로 표시') : tr('읽음으로 표시'), () => markActs([e], e.read ? 'unread' : 'read'), '.small'),
    iconButton('x', tr('지우기'), () => markActs([e], 'clear'), '.small'));
  const more = (ev: MouseEvent) => menu(ev, [
    e.agent ? [tr('열기'), () => openAct(e)] : [e.open ? tr('접기') : tr('열기'), () => openAct(e)], m && a && [tr('보낸 탭으로 이동'), () => selectSpace(a.space, a.id)], m && [tr('내용 복사'), () => copyText(m.body)],
    !e.todo && '-', !e.todo && (e.read ? [tr('읽지 않음으로 표시'), () => markActs([e], 'unread')] : [tr('읽음으로 표시'), () => markActs([e], 'read')]), !e.todo && [tr('목록에서 지우기'), () => markActs([e], 'clear')]]);
  const el = h(`div.act${e.read ? '.read' : ''}${e.on ? '.on' : ''}${e.picked ? '.picked' : ''}${picking ? '.picking' : ''}`, { oncontextmenu: more },
    h('button.act-row', { onclick: () => openAct(e), 'aria-expanded': m ? String(e.open) : undefined, 'aria-label': `${e.read ? tr('읽음') : tr('읽지 않음')}, ${e.title}, ${e.badge} ${e.line}` },
      h('span.act-face', {}, a ? kind({ ...a, name: nameOf(a) }) : icon('bell')),
      h('span.act-main', {}, h('span.act-top', {}, h('b', {}, e.title), e.badge && h(`span.act-badge.${e.kind}`, {}, e.badge), h('small', {}, e.when)),
        !e.open && h('span.act-line', {}, e.line), h('span.act-where', {}, icon(m ? 'bell' : 'branch'), h('span', {}, e.where)))),
    !e.todo && h('input.act-pick', { type: 'checkbox', checked: e.picked, 'aria-label': tr('선택'), onclick: ev => { ev.preventDefault(); const range = ev.shiftKey; setTimeout(() => pickAct(e, range)); } }), tools);
  if (e.open && m) {
    const area = e.todo && h('textarea', { value: A.drafts.get(m.id) || '', placeholder: tr('답 (Ctrl+Enter로 보내기)'), oninput: ev => { A.drafts.set(m.id, ev.target.value); },
      onkeydown: ev => {
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); answerMail(m); }
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ev.target.blur(); drawActivity(true); }
      } });
    el.append(h('div.act-open', {}, h('div.text', {}, m.body), area, h('div.row', {}, h('span.fill'), a && h('button.btn', { onclick: () => selectSpace(a.space, a.id) }, tr('탭 열기')), area && h('button.btn.go', { onclick: () => answerMail(m) }, tr('답하기')))));
  }
  return el;
}
/** 위아래 화살표로 줄을 옮겨 다닌다. */
function moveAct(e: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp'].includes(e.key) || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
  const rows = [...$('activity').querySelectorAll<HTMLElement>('.act-row')], at = rows.indexOf(document.activeElement as HTMLElement);
  e.preventDefault();
  rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
}
