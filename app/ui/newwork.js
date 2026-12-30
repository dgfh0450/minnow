// 새 작업 창. 이름 칸 하나로 이름 짓기, GitHub 이슈·PR, 브랜치를 찾는다.

const MODES = { smart: ['spark', '스마트'], github: ['github', 'GitHub'], branch: ['branch', '브랜치'], name: ['pen', '이름'] };
const HINT = { smart: '이름, #1234, 브랜치, GitHub URL 입력', github: 'GitHub PR 및 이슈 검색', branch: '브랜치 검색', name: '워크스페이스 이름 입력' };
const STATE = { OPEN: '열림', CLOSED: '닫힘', MERGED: '병합됨' };

/** 이름 칸. source: {issue|pr|branch, base, label, url} 또는 null */
function sourceField({ root, onpick, onchange }) {
  let mode = 'smart', open = false, at = 0, rows = [], source = null, timer, no = 0;
  let git = { items: [], loading: false, error: null, query: null }, all = null, down = null;
  const seen = new Map();
  const input = h('input', { spellcheck: false, role: 'combobox', 'aria-label': '이름', 'aria-expanded': 'false' });
  const tabs = h('div.modes'), list = h('div.results', { role: 'listbox' }), pop = h('div.source-pop', { hidden: true }, tabs, list);
  const chip = h('div.chip', { hidden: true });
  const box = h('div.source', {}, input, chip, pop);
  const query = () => input.value.trim();
  const useful = q => mode === 'github' || (mode === 'smart' && q.length > 1) || /^#?\d+$/.test(q);

  const show = v => { open = v; pop.hidden = !v; input.setAttribute('aria-expanded', String(v)); if (v) draw(); };
  function pickMode(m) { mode = m; at = 0; input.focus(); show(true); look(0); }
  function clear() { source = null; chip.hidden = true; input.hidden = false; onchange(); }
  function choose(s, wait) {
    source = s;
    chip.replaceChildren(icon(s.icon), h('span.fill', { title: s.label }, s.label), ...(s.url ? [iconButton('out', '브라우저에서 열기', () => openWeb(s.url), '.small')] : []),
      iconButton('x', '선택한 소스 지우기', () => { clear(); input.focus(); }, '.small'));
    chip.hidden = false;
    input.hidden = true;
    show(false);
    onchange();
    onpick(wait);
  }

  /** 입력한 것이 번호나 주소면 {n, repo}. */
  function exact(q) {
    const url = /^https?:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/i.exec(q), num = /^#?(\d+)$/.exec(q);
    return url ? { n: url[2], repo: url[1].toLowerCase() } : num ? { n: num[1] } : null;
  }
  function look(delay = 350) {
    const q = query(), mine = ++no, dir = root();
    clearTimeout(timer);
    draw();
    if (mode === 'name' || !dir) return;
    if (!all || all.dir !== dir) {
      all = { dir, items: [] };
      invoke('branches', { cwd: dir }).then(v => { if (all.dir === dir) { all.items = v; draw(); } }, () => {});
    }
    if (mode === 'branch' || !(exact(q) || useful(q))) return;
    const want = exact(q)?.n ?? q, key = `${dir}\n${want}`, old = seen.get(key);
    if (old && Date.now() - old.at < 60000) { git = { items: old.items, query: q }; return draw(); }
    if (down === dir) { git = { items: [], error: git.error, query: q }; return draw(); }
    git = { items: git.items, loading: true, query: q };
    draw();
    timer = setTimeout(async () => {
      let next;
      try {
        const items = await invoke('search_github', { cwd: dir, query: want });
        seen.set(key, { items, at: Date.now() });
        next = { items, query: q };
      } catch (e) {
        down = dir; // 글자를 칠 때마다 실패를 되풀이하지 않는다.
        next = { items: [], error: String(e), query: q };
      }
      if (mine === no) { git = next; draw(); }
    }, delay);
  }

  function build() {
    const q = query(), out = [], ex = exact(q);
    const say = (t, cls = '') => out.push({ note: t, cls });
    if (mode === 'branch' && !q) say('입력을 시작해 브랜치를 검색하거나 새로 만드세요.');
    if (!q && mode === 'smart') say('입력을 시작해 이름을 만들거나 소스를 찾으세요.');
    if (!q && mode === 'name') say('비워 두면 지시 내용을 보고 자동으로 짓습니다.');
    if (q && !ex && (mode === 'smart' || mode === 'name')) out.push({ icon: 'pen', text: `"${q}"을(를) 워크스페이스 이름으로 사용`, go: () => { show(false); input.focus(); } });
    const branches = mode === 'github' || mode === 'name' || ex ? [] : (all?.items || []).filter(b => b.name.toLowerCase().includes(q.toLowerCase()) && (q || mode === 'branch')).slice(0, mode === 'branch' ? 50 : 6);
    if (mode === 'branch' && q && !all?.items.some(b => b.name === q)) out.push({ icon: 'plus', text: `새 브랜치 ${q} 만들기`, go: w => choose({ icon: 'branch', branch: q, label: `새 브랜치 ${q}` }, w) });
    if (mode !== 'branch' && mode !== 'name' && (ex || useful(q))) {
      if (git.loading) say('GitHub 검색 중…', 'busy');
      if (git.error) out.push({ note: 'GitHub을(를) 검색하지 못했습니다.', detail: git.error, retry: () => { down = null; look(0); } });
      const items = git.query === q || git.loading ? git.items : [];
      const other = ex?.repo && items[0] && !items[0].url.toLowerCase().includes(`/${ex.repo}/`);
      if (other) say(`이 프로젝트가 아닌 ${ex.repo} 저장소의 주소입니다.`);
      else for (const i of items) out.push({ icon: i.pr ? 'pull' : 'issue', state: i.state, text: `#${i.number} ${i.title}`, side: `${i.pr ? 'PR' : '이슈'} · ${STATE[i.state] || i.state} · ${ago(Date.parse(i.updated))}`,
        go: w => choose({ icon: i.pr ? 'pull' : 'issue', [i.pr ? 'pr' : 'issue']: i.number, label: `#${i.number} ${i.title}`, url: i.url }, w) });
      if (!git.loading && !git.error && !items.length && git.query === q) say(ex ? `#${ex.n}을(를) 찾을 수 없습니다.` : q ? '일치하는 GitHub 항목이 없습니다.' : '열린 PR과 이슈가 없습니다.');
    }
    for (const b of branches) out.push({ icon: 'branch', text: b.name, side: `${b.remote ? '원격' : '로컬'} · ${ago(b.at * 1000)}`, go: w => choose({ icon: 'branch', branch: b.name, base: b.remote, label: b.name }, w) });
    if (mode === 'branch' && q && !branches.length) say('일치하는 브랜치가 없습니다.');
    return out;
  }
  function draw() {
    if (!open) return;
    input.placeholder = HINT[mode];
    tabs.replaceChildren(...Object.entries(MODES).map(([k, [i, t]]) => h(`button.seg${k === mode ? '.on' : ''}`, { title: t, onmousedown: e => e.preventDefault(), onclick: () => pickMode(k) }, icon(i), t)),
      h('small.fill', {}, '누르면 바로 만들기 · Shift+클릭은 고르기만'));
    rows = build();
    const picks = rows.filter(r => r.go);
    at = Math.min(at, Math.max(0, picks.length - 1));
    list.replaceChildren(...rows.map(r => {
      if (!r.go) return h(`div.note-row${r.cls ? `.${r.cls}` : ''}`, {}, h('span.fill', { title: r.detail || '' }, r.note, r.detail && h('small', {}, r.detail.split('\n')[0])), r.retry && h('button.seg', { onclick: r.retry }, '다시 시도'));
      const on = picks[at] === r;
      return h(`button.result${on ? '.on' : ''}`, { role: 'option', 'aria-selected': String(on), title: r.text, onmousedown: e => e.preventDefault(), onclick: e => r.go(e.shiftKey) },
        h(`span.${r.state || 'plain'}`, {}, icon(r.icon)), h('span.fill', {}, r.text), r.side && h('small', {}, r.side));
    }));
    list.querySelector('.result.on')?.scrollIntoView({ block: 'nearest' });
  }

  input.placeholder = HINT.smart;
  input.addEventListener('focus', () => { show(true); look(); });
  input.addEventListener('click', () => { if (!open) show(true); });
  input.addEventListener('input', () => { at = 0; if (!open) show(true); look(); onchange(); });
  box.addEventListener('focusout', e => { if (!box.contains(e.relatedTarget)) show(false); });
  input.addEventListener('keydown', e => {
    if (e.isComposing || !open) return;
    const picks = rows.filter(r => r.go);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + picks.length) % (picks.length || 1); draw(); }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && picks[at]) picks[at].go(e.shiftKey);
    else if (e.key === 'Escape') show(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return { box, input, source: () => source, name: () => (source ? null : query() || null), mode: () => mode,
    reset() { input.value = ''; clear(); show(false); }, moved() { all = null; git = { items: [], query: null }; if (source) clear(); if (open) look(); } };
}

async function newWork(from) {
  const known = await act('projects') || {};
  const roots = [...new Set([...st.spaces.filter(x => x.path).map(projectKey), ...Object.keys(known)])].filter(r => r && (r === from || !opts.hidden.includes(r)));
  const first = from || (space()?.path ? projectKey(space()) : roots[0] || '');
  let cwd = first, info = null, checking = 0, busy = false;
  const pick = h('select', { 'aria-label': '프로젝트', onchange: async () => { if (pick.value === '+') { pick.value = cwd; await add(); } else { cwd = pick.value; await check(); } } });
  const fill = () => {
    pick.replaceChildren(...(cwd ? [] : [h('option', { value: '' }, '프로젝트 선택')]), ...[...new Set([...roots, cwd])].filter(Boolean).map(r => h('option', { value: r, title: r }, `${folderName(r)}   —   ${r}`)), h('option', { value: '+' }, '프로젝트 추가...'));
    pick.value = cwd;
  };
  const add = async () => { const p = await addProject(); if (p) { cwd = p; await check(); name.input.focus(); } };
  const name = sourceField({ root: () => (info ? cwd : null), onchange: () => draw(), onpick: wait => {
    // 고르면 바로 만든다. 처음 쓰는 프로젝트는 worktree 위치를 먼저 확인받는다.
    if (!wait && info?.registered && !busy) form.requestSubmit(); else task.focus();
  } });
  const task = h('textarea', { placeholder: 'Claude에게 시킬 일. 이름을 비우면 이 내용을 보고 짓습니다.' });
  const where = h('input', { spellcheck: false }), whereRow = field('worktree를 둘 폴더 (이 프로젝트에서 처음이라 한 번만 묻습니다)', where);
  const memo = h('input', { placeholder: '메모 작성' }), branch = h('input', { placeholder: '자동', spellcheck: false });
  const base = h('input', { placeholder: '지금 커밋 (HEAD)', spellcheck: false }), here = h('input', { type: 'checkbox', onchange: () => draw() });
  const hereRow = h('label.check', {}, here, 'worktree를 만들지 않고 이 폴더에서 열기'), more = h('input', { type: 'checkbox' });
  const tree = [field('브랜치', branch), field('다음에서 만들기', base)], two = h('div.two', {}, tree), setupRow = h('div.field', {}); let setup = null;
  const nameRow = h('div.field', {}, h('div', {}, '이름 ', h('small', {}, '[선택 사항]')), name.box);
  const draw = () => {
    const only = here.checked || !info, s = name.source();
    whereRow.hidden = only || info.registered;
    nameRow.hidden = two.hidden = setupRow.hidden = only;
    hereRow.hidden = !info;
    setupRow.hidden ||= !setup;
    memo.parentElement.hidden = only;
    tree[0].hidden = !!s;
    tree[1].hidden = !!(s && (s.pr || s.base));
    const go = form.querySelector('.go');
    if (go) go.textContent = only ? '열기' : '워크트리 만들기';
  };
  const check = async () => {
    const n = ++checking;
    let v = null;
    try { if (cwd) v = await send('project', { cwd, set: null }); } catch { /* Git 저장소가 아니다 */ }
    if (n !== checking) return;
    if (v) { cwd = v.root; where.value = v.project.worktrees; }
    info = v;
    setup = v?.project.setup || v?.project.install ? setupPick(v.project) : null;
    setupRow.replaceChildren(...(setup ? [setup.box] : []));
    fill();
    name.moved();
    draw();
  };
  const reset = () => { name.reset(); for (const el of [task, memo, branch]) el.value = ''; name.input.focus(); };
  const d = dialog('새 작업', [
    field('프로젝트', pick), whereRow, nameRow, field('지시', task), setupRow,
    h('details', {}, h('summary', {}, '고급'), h('div.body', {}, two, field('메모', memo), hereRow)),
  ], { ok: '워크트리 만들기', extra: h('label.check.left', {}, more, '더 만들기'), submit: async () => {
    if (busy) return false;
    const text = el => el.value.trim() || null, wt = !!info && !here.checked, s = wt ? name.source() : null;
    if (!cwd) { toast('프로젝트를 고르세요', true); return false; }
    if (wt && setup && setup.skip() === null) { toast('셋업 스크립트를 실행할지 고르세요', true); return false; }
    busy = true;
    try {
      if (wt && !info.registered) {
        if (await act('project', { cwd, set: { worktrees: text(where), setup: null, install: null, copy: null } }) === undefined) return false;
        info.registered = true;
        draw();
      }
      const v = await act('new', { ...NEW, cwd, worktree: wt, task: text(task), name: wt ? name.name() : null, issue: s?.issue ?? null, pr: s?.pr ?? null,
        branch: wt ? s?.branch ?? (s ? null : text(branch)) : null, base: wt ? s?.base ?? text(base) : null, memo: wt ? text(memo) : null, skip_setup: setup?.skip() ?? false });
      if (!v) return false;
      if (more.checked) { toast('만드는 중입니다'); reset(); return false; }
      st.want = v.id;
    } finally { busy = false; }
  } });
  const form = d.querySelector('form');
  // 저장소를 확인하는 동안 친 글이 다른 칸으로 가지 않게 먼저 옮긴다.
  name.input.focus();
  await check();
  if (!info && name.input === document.activeElement) pick.focus();
}

/** 새 worktree에서 설정을 돌릴지 고르는 칸. "매번 묻기"면 고르기 전까지 skip()이 null이다. */
function setupPick(p) {
  let skip = !p.setup ? false : p.setup_when === 'ask' ? null : p.setup_when === 'skip';
  const lines = (p.setup || '').split('\n').filter(l => l.trim()), box = h('div.setup-pick', {});
  const draw = () => box.replaceChildren(h('div.row', {}, h('span.fill', {}, p.setup ? '셋업 스크립트' : '자동 설치'),
    h('div.choice', { role: 'group' }, [[false, '실행'], [true, '건너뛰기']].map(([v, t]) => h(`button${skip === v ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(skip === v), onclick: () => { skip = v; draw(); } }, t)))),
  p.setup && h('pre.dim', { title: p.setup }, lines.slice(0, 3).join('\n') + (lines.length > 3 ? `\n… ${lines.length - 3}줄 더` : '')));
  draw();
  return { box, skip: () => skip };
}
/** 프로젝트 설정대로 건너뛸지 정한다. "매번 묻기"면 묻고, 취소하면 null이다. */
async function skipSetup(root) {
  const p = (await act('project', { cwd: root, set: null }))?.project;
  if (!p) return null;
  const pick = setupPick(p);
  if (pick.skip() !== null) return pick.skip();
  const ok = await closed(dialog(`${folderName(root)}: 셋업 스크립트를 실행할까요?`, [pick.box], { ok: '워크트리 만들기', submit: () => { if (pick.skip() === null) { toast('실행이나 건너뛰기를 고르세요', true); return false; } } }));
  return ok ? pick.skip() : null;
}
