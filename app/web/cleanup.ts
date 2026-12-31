// worktree 정리: 병합됐거나 오래 안 쓴 worktree를 용량과 함께 모아 보고 골라 지운다.

interface CleanupView { show: 'all' | 'merged' | 'old'; days: number; sort: 'size' | 'used' | 'name' }
interface CleanupRow { id: string; title: string; where: string; path: string; merged: boolean; pr: number | undefined; idle: number; used: number; warnings: string[]; lost: boolean; block: string | null; tabs: number; size: number | undefined }
const C: CleanupView & { list: Candidate[] | null; error: string | null; busy: boolean; sizes: Record<string, number>; run: number; picked: Set<string>; deleting: string | null } = { list: null, error: null, busy: false, sizes: {}, run: 0, picked: new Set(), deleting: null, show: 'all', days: 14, sort: 'size', ...load<Partial<CleanupView>>('cleanup', {}) };
const DAYS = [7, 14, 30, 90];
const DAY = 86400000;
const setCleanup = (change: Partial<CleanupView>) => { Object.assign(C, change); store('cleanup', { show: C.show, days: C.days, sort: C.sort }); drawCleanup(); };
/** 1000MB가 넘으면 GB로. 폴더는 메모리보다 훨씬 클 수 있다. */
const disk = (b: number | null | undefined) => (b == null ? '' : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))}KB` : size(b));

function openCleanup() {
  if (st.board !== 'cleanup') showPage('cleanup');
  scanCleanup();
}
async function scanCleanup() {
  const run = ++C.run;
  C.busy = true;
  drawCleanup();
  try { C.list = await invoke('cleanup_list'); C.error = null; } catch (e) { C.error = String(e); }
  if (run !== C.run) return;
  C.picked = new Set([...C.picked].filter(id => C.list?.some(c => c.id === id)));
  drawCleanup();
  if (C.list?.length && st.board === 'cleanup') {
    const out = new Channel<[string, number]>();
    out.onmessage = ([id, bytes]) => { if (run === C.run) { C.sizes[id] = bytes; drawCleanup(); } };
    const todo = C.list.map(c => c.id).sort((a, b) => (C.sizes[b] || 0) - (C.sizes[a] || 0));
    await invoke('cleanup_sizes', { dirs: todo.flatMap((id): [string, string][] => { const path = st.spaces.find(x => x.id === id)?.path; return path ? [[id, path]] : []; }), out }).catch(fail);
  }
  if (run === C.run) { C.busy = false; drawCleanup(); }
}
/** 화면을 떠나면 용량을 재던 것도 멈춘다. */
function leaveCleanup() {
  if (!C.busy || C.deleting) return;
  C.run++;
  C.busy = false;
  invoke('stop_cleanup').catch(() => {});
}

function cleanupRows(): CleanupRow[] {
  const now = Date.now();
  return (C.list || []).flatMap(c => {
    const x = st.spaces.find(x => x.id === c.id);
    if (!x) return [];
    const tabs = st.agents.filter(a => a.space === c.id && live(a)), idle = Math.floor((now - c.used) / DAY), lost = lostIn(c.id);
    const warnings = [...c.warnings, ...tabs.filter(a => a.status === 'working' || a.status === 'needs_approval').map(a => `${nameOf(a)}: ${LABEL[a.status]}`), ...(lost.length ? [tr`저장하지 않은 파일: ${lost.join(', ')}`] : [])];
    return [{ id: c.id, title: x.title, where: [project(x), x.branch].filter(Boolean).join(' · '), path: x.path, merged: c.merged, pr: x.pr?.number, idle, used: c.used, warnings, lost: lost.length > 0,
      block: c.locked ? tr('잠긴 worktree') : c.error, tabs: tabs.length, size: C.sizes[c.id] }];
  });
}
const CLEANUP_SHOW: Record<CleanupView['show'], (r: CleanupRow) => boolean> = { all: () => true, merged: r => r.merged, old: r => r.idle >= C.days };
const CLEANUP_SORT: Record<CleanupView['sort'], (a: CleanupRow, b: CleanupRow) => number> = { size: (a, b) => (b.size ?? -1) - (a.size ?? -1), used: (a, b) => a.used - b.used, name: (a, b) => a.title.localeCompare(b.title, LANG, { numeric: true }) };

function drawCleanup() {
  if (st.board !== 'cleanup') return;
  const all = cleanupRows(), rows = all.filter(CLEANUP_SHOW[C.show]).sort(CLEANUP_SORT[C.sort]);
  for (const id of C.picked) if (!rows.some(r => r.id === id && !r.block)) C.picked.delete(id);
  const picked = rows.filter(r => C.picked.has(r.id)), sum = (l: CleanupRow[]) => l.reduce((n, r) => n + (r.size || 0), 0);
  const count = (k: CleanupView['show']) => all.filter(CLEANUP_SHOW[k]).length;
  const el = $('doc'), at = el.querySelector<HTMLElement>('.clean-list')?.scrollTop || 0;
  part(el, ['cleanup', rows, all.length, [...C.picked], C.show, C.days, C.sort, C.busy, C.error, C.deleting, !!C.list], () => {
    const can = rows.filter(r => !r.block), safe = can.filter(r => !r.warnings.length);
    const every = h('input', { type: 'checkbox', disabled: !can.length || !!C.deleting, checked: picked.length > 0 && picked.length === can.length, indeterminate: picked.length > 0 && picked.length < can.length, title: tr('보이는 것 모두 선택'), 'aria-label': tr('보이는 것 모두 선택'),
      onchange: () => { C.picked = new Set(picked.length < can.length ? can.map(r => r.id) : []); drawCleanup(); } });
    const sorter = (k: CleanupView['sort'], t: string, cls = '') => h(`button.sorter${cls}${C.sort === k ? '.on' : ''}`, { onclick: () => setCleanup({ sort: k }) }, t, C.sort === k && icon('down'));
    return [h('div.clean', {}, h('div.clean-head', {}, h('h2', {}, tr('worktree 정리')), h('span.dim', {}, C.busy ? (C.list ? tr('크기를 재는 중…') : tr('워크스페이스 스캔 중…')) : all.length ? tr`${all.length}개 · ${disk(sum(all))}` : ''), h('span.fill'), iconButton('refresh', tr('다시 살펴보기'), scanCleanup)),
      h('p.dim', {}, tr('병합됐거나 오래 안 쓴 worktree를 골라 폴더째 지웁니다. 브랜치는 남습니다. PR 상태는 마지막으로 확인한 값입니다.')),
      h('div.clean-bar', {}, h('div.choice', {}, ([['all', tr('모두')], ['merged', tr('병합됨')], ['old', tr`${C.days}일 넘게 안 씀`]] as [CleanupView['show'], string][]).map(([k, t]) => h(`button${C.show === k ? '.on' : ''}`, { 'aria-pressed': String(C.show === k), onclick: () => setCleanup({ show: k }) }, `${t} ${C.list ? count(k) : ''}`))),
        h('button.seg', { title: tr('오래 안 씀의 기준'), onclick: e => menu(e, DAYS.map(d => [tr`${d}일`, () => setCleanup({ days: d, show: 'old' }), d === C.days ? '✓' : ''])) }, tr`기준 ${C.days}일`, icon('down')), h('span.fill'),
        h('button.seg', { disabled: !safe.length || !!C.deleting, title: tr('잃는 것이 없는 worktree만 고릅니다'), onclick: () => { C.picked = new Set(safe.map(r => r.id)); drawCleanup(); } }, tr`잃는 것 없는 것만 선택 (${safe.length})`)),
      h('div.clean-row.head', {}, every, sorter('name', tr('워크스페이스'), '.fill'), h('span.c-state', {}, tr('상태')), sorter('used', tr('마지막 사용'), '.c-used'), sorter('size', tr('크기'), '.c-size')),
      h('div.clean-list', {}, C.error ? h('div.empty', {}, tr`살펴보지 못했습니다: ${C.error}`) : !C.list ? h('div.empty', {}, tr('워크스페이스 스캔 중…')) : !rows.length ? h('div.empty', {}, all.length ? tr('일치하는 워크스페이스가 없습니다.') : tr('정리할 worktree가 없습니다.')) : rows.map(cleanupRow)),
      h('div.clean-foot', {}, h('span.fill', {}, C.deleting || (picked.length ? tr`${picked.length}개 선택됨 · ${disk(sum(picked)) || '0KB'} 확보 가능` : tr('지울 worktree를 고르세요'))),
        h('button.btn.danger', { disabled: !picked.length || !!C.deleting, onclick: () => deletePicked(picked) }, tr('선택 항목 삭제'))))];
  });
  const list = el.querySelector<HTMLElement>('.clean-list');
  if (list) list.scrollTop = at;
}
function cleanupRow(r: CleanupRow) {
  const flip = () => { if (r.block || C.deleting) return; if (!C.picked.delete(r.id)) C.picked.add(r.id); drawCleanup(); };
  return h(`div.clean-row${C.picked.has(r.id) ? '.on' : ''}${r.block ? '.off' : ''}`, { onclick: flip, oncontextmenu: e => menu(e, [[tr('워크스페이스로 이동'), () => selectSpace(r.id)], [tr('폴더 열기'), () => invoke('open_outside', { target: r.path, reveal: false }).catch(fail)]]) },
    h('input', { type: 'checkbox', checked: C.picked.has(r.id), disabled: !!r.block || !!C.deleting, 'aria-label': tr`${r.title} 선택`, onclick: e => { e.stopPropagation(); flip(); } }),
    h('span.fill', { title: r.path }, h('b', {}, r.title), h('small', {}, r.where)),
    h('span.c-state', {}, r.merged && h('span.tag.merged', {}, icon('branch'), r.pr ? tr`병합됨 #${r.pr}` : tr('병합됨')), r.tabs > 0 && h('span.tag', {}, tr`실행 중 ${r.tabs}`), r.block && h('span.tag.warn', { title: r.block }, icon('warn'), r.block),
      ...r.warnings.map(w => h('span.tag.warn', { title: w }, icon('warn'), w.split(':')[0]))),
    h('span.c-used', { title: r.used ? new Date(r.used).toLocaleString(LANG) : '' }, r.used ? longAgo(r.used) : tr('알 수 없음')), h('span.c-size', {}, r.size == null ? '…' : disk(r.size)));
}

async function deletePicked(list: CleanupRow[]) {
  const running = list.filter(r => r.tabs).length, line = (r: CleanupRow) => `${r.title}  (${disk(r.size) || tr('크기 모름')})\n${r.path}${st.spaces.find(x => x.id === r.id)?.adopted ? `\n${tr('minnow 밖에서 만든 worktree입니다. 다른 프로그램에서 쓰고 있어도 폴더가 사라집니다.')}` : ''}`;
  if (!await ask(tr`worktree ${list.length}개를 지울까요?`, tr`${list.map(line).join('\n\n')}\n\n폴더 전체를 지우고 브랜치는 남깁니다.${running ? tr`\n그중 ${running}개에서 열려 있는 탭은 먼저 끝냅니다.` : ''}\n잃는 것이 있는 worktree는 지우기 전에 따로 묻습니다.`, tr('지우기'), true)) return;
  const kept: (CleanupRow & { why: string })[] = [], failed: string[] = [];
  let n = 0, freed = 0;
  // 하나씩 지운다. 지우기 직전에 데몬이 잃는 것을 다시 확인한다.
  const remove = async (r: CleanupRow, force: boolean) => {
    C.deleting = tr`지우는 중… ${r.title}`;
    drawCleanup();
    try { await slow('remove_worktree', { cwd: '', target: r.id, force }); n++; freed += r.size || 0; C.picked.delete(r.id); } catch (e) {
      if (!force && says(e, '지우면 잃는 것이 있어')) kept.push({ ...r, why: String(e).split('\n').slice(1).join('\n') });
      else failed.push(`${r.title}: ${e}`);
    }
  };
  for (const r of list) if (r.lost) kept.push({ ...r, why: r.warnings.map(w => `- ${w}`).join('\n') }); else await remove(r, false);
  if (kept.length) {
    C.deleting = tr('확인을 기다리는 중…');
    drawCleanup();
    const boxes = kept.map(r => [r, h('input', { type: 'checkbox' })] as const);
    const ok = await whenClosed(dialog(tr('지우면 잃는 것이 있습니다'), [h('p.text', {}, tr('되돌릴 수 없습니다. 그래도 지울 것만 고르세요. 고르지 않은 것은 그대로 둡니다.')), h('div.found-repos', {}, boxes.map(([r, box]) => h('label.check', {}, box, h('span', {}, h('b', {}, r.title), h('p.text.dim', {}, r.why)))))],
      { ok: tr('고른 것 버리고 지우기'), danger: true, cancel: tr('남겨 두기'), submit: (): unknown => { if (boxes.some(([, b]) => b.checked)) return; toast(tr('지울 것을 고르거나 "남겨 두기"를 누르세요'), true); return false; } }));
    if (ok) for (const [r, b] of boxes) if (b.checked) await remove(r, true);
  }
  C.deleting = null;
  toast([n && tr`worktree ${n}개를 지웠습니다 (${disk(freed) || '0KB'})`, ...failed].filter(Boolean).join('\n') || tr('지운 것이 없습니다'), failed.length > 0);
  scanCleanup();
}
