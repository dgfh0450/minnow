// 새 버전 확인과 설치. 말없이 설치하지 않고, 사용자가 누를 때만 받는다.
const Up: { found: Update | null; busy: boolean } = { found: null, busy: false };
const UPDATE_EVERY = 24 * 60 * 60 * 1000;
const updatesOn = () => load('updates', true);

/** 직접 눌렀을 때만 최신이라는 말과 오류를 보여 준다. */
async function checkUpdate(asked = false) {
  if (Up.busy) return;
  Up.busy = true;
  store('updateAt', Date.now());
  try {
    Up.found = await invoke('update_check');
    if (asked) { if (Up.found) updateDialog(); else toast(tr('최신 버전입니다')); }
  } catch (e) { if (asked) fail(e); }
  Up.busy = false;
  drawStatus();
  if (st.board === 'settings') drawSettings();
}

/** 릴리즈 노트의 목록과 `코드`만 그린다. */
const noteLines = (text: string) => h('ul.notes', {}, text.split('\n').map(l => l.replace(/^\s*[-*] /, '').trim()).filter(l => l && !l.startsWith('#')).map(l => h('li', {}, l.split('`').map((t, i) => (i % 2 ? h('code', {}, t) : t)))));

function updateDialog() {
  const u = Up.found;
  if (!u || document.querySelector('dialog')) return;
  const note = u.notes[LANG] || u.notes.en || '';
  let going = false;
  const bar = h('progress', { max: 100, value: 0, hidden: true }), say = h('p.dim', {}, u.installable
    ? tr('받아서 설치한 뒤 창을 다시 엽니다. 에이전트는 계속 실행되고, 데몬은 창이 다시 열린 다음에 바꿉니다.')
    : tr('내려받는 페이지를 엽니다. 직접 받아 설치하세요.'));
  const d = dialog(tr`새 버전: minnow ${u.version}`, [h('p.dim', {}, tr`지금 버전은 ${myVersion || ''}입니다.`), note && noteLines(note), say, bar], {
    ok: u.installable ? tr('업데이트') : tr('페이지 열기'), cancel: tr('나중에'), submit: async () => {
      if (!u.installable) { invoke('open_outside', { target: u.page, reveal: false }).catch(fail); return true; }
      const lost = unsavedFiles();
      if (lost.length) { say.textContent = tr`저장하지 않은 파일이 있습니다: ${lost.join(', ')}. 저장하거나 닫은 뒤 다시 누르세요.`; return false; }
      const out = new Channel<number>();
      out.onmessage = n => { bar.value = n; say.textContent = n < 100 ? tr`받는 중 ${n}%` : tr('설치하는 중입니다. 곧 창이 다시 열립니다.'); };
      going = true;
      bar.hidden = false;
      try { await invoke('update_install', { out }); } catch (e) { say.textContent = String(e); }
      going = false;
      bar.hidden = true;
      return false;
    } });
  d.addEventListener('close', () => { if (going) invoke('update_stop').catch(fail); });
}

function startUpdates() {
  const due = () => { if (updatesOn() && Date.now() - load('updateAt', 0) > UPDATE_EVERY) checkUpdate(); };
  if (updatesOn()) setTimeout(() => checkUpdate(), 4000);
  setInterval(due, UPDATE_EVERY / 24);
}
