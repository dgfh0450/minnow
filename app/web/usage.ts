// 아래 상태 줄의 메모리와 포트. 창이 보일 때만 잰다.

const MEMORY_EVERY = 10000;
const U: { data: Usage | null; busy: boolean; error: string | null; ports: Port[] | null; portError: string | null; redraw?: () => void } = { data: null, busy: false, error: null, ports: null, portError: null };
const memoryOn = () => load('memory', true);
const size = (b: number) => { const m = b / 1048576; return m < 1000 ? `${Math.round(m)}MB` : `${(m / 1024).toFixed(1)}GB`; };
const memoryOf = (id: string) => (memoryOn() ? U.data?.tabs.find(t => t.id === id)?.memory : undefined);

async function measure(force = false) {
  if (U.busy || (!force && (!memoryOn() || document.hidden || await win.isMinimized().catch(() => false)))) return;
  U.busy = true;
  try { U.data = await invoke('memory'); U.error = null; } catch (e) { U.data = null; U.error = String(e); }
  U.busy = false;
  drawSide();
  drawStatus();
  U.redraw?.();
}
setInterval(() => measure(), MEMORY_EVERY);
document.addEventListener('visibilitychange', () => { if (!document.hidden) measure(); });

const spaceName = (id: string) => st.spaces.find(x => x.id === id)?.title || tr('알 수 없음');
const tabName = (a: AgentInfo | undefined) => (!a ? tr('끝난 탭') : nameOf(a));
/** 보고 있는 worktree를 맨 위에 둔다. */
const bySpace = <T extends { space: string }>(list: T[], order: (a: T[], b: T[]) => number) => {
  const m = new Map<string, T[]>();
  for (const i of list) (m.get(i.space) || m.set(i.space, []).get(i.space)!).push(i);
  return [...m].sort((a, b) => Number(b[0] === st.space) - Number(a[0] === st.space) || order(a[1], b[1]));
};

const tabIcon = (id: string) => { const a = agent(id); return a && kind({ ...a, name: nameOf(a) }); };
function memoryMenu(e: MouseEvent) {
  const sum = (l: TabUse[]) => l.reduce((n, t) => n + t.memory, 0);
  popover(e, (redraw: () => void) => {
    U.redraw = () => { if (!$('menu').hidden && $('menu').dataset.of === 'memory') redraw(); };
    const u = U.data;
    if (!u) return [h('h4', {}, tr('메모리')), h('small.hint', {}, U.error || tr('재는 중…'))];
    return [h('h4', {}, h('span.fill', {}, tr('메모리')), size(u.total)),
      ...bySpace(u.tabs, (a, b) => sum(b) - sum(a)).map(([id, tabs]) => h('div.use', {}, h('button.use-head', { onclick: () => { $('menu').hidden = true; selectSpace(id); } }, h('span.fill', {}, spaceName(id)), size(sum(tabs))),
        tabs.sort((a, b) => b.memory - a.memory).map(t => h('button.use-row', { title: tr`프로세스 ${t.processes}개`, onclick: () => { $('menu').hidden = true; if (agent(t.id)?.tab !== 'aux') selectSpace(id, t.id); else selectSpace(id); } },
          tabIcon(t.id), h('span.fill', {}, tabName(agent(t.id))), size(t.memory))))),
      h('h5', {}, h('span.fill', {}, tr('데몬')), size(u.daemon)), h('div.use-row.dim', {}, h('span.fill', {}, tr('이 창 (합계에 넣지 않음)')), size(u.caller)),
      h('small.hint', {}, tr('하위 프로세스를 포함합니다. 여러 프로세스가 함께 쓰는 메모리는 겹쳐 세어질 수 있습니다.'))];
  }, 'memory');
  measure(true);
}

function portMenu(e: MouseEvent) {
  U.ports = U.portError = null;
  let timer: number | undefined;
  const open = () => !$('menu').hidden && $('menu').dataset.of === 'ports';
  popover(e, (redraw: () => void) => {
    const read = async () => {
      try { U.ports = await invoke('ports'); U.portError = null; } catch (e) { U.portError = String(e); }
      if (!open()) return;
      redraw();
      clearTimeout(timer);
      // 목록을 닫으면 더 묻지 않는다.
      timer = setTimeout(() => open() && !document.hidden && read(), 3000);
    };
    if (!timer) { timer = -1; read(); }
    const list = U.ports;
    return [h('h4', {}, h('span.fill', {}, tr('포트')), list?.length ? String(list.length) : ''),
      U.portError ? h('small.hint', {}, tr`포트를 읽지 못했습니다: ${U.portError}`) : !list ? h('small.hint', {}, tr('워크스페이스 포트를 검색하는 중…'))
        : !list.length ? h('small.hint', {}, tr('워크스페이스 포트가 감지되지 않았습니다. 탭이나 보조 터미널에서 띄운 서버가 여기에 나옵니다.')) : null,
      ...(U.portError || !list ? [] : bySpace(list, () => 0)).map(([id, ports]) => h('div.use', {}, h('button.use-head', { onclick: () => { $('menu').hidden = true; selectSpace(id); } }, h('span.fill', {}, spaceName(id))),
        ports.map(p => h('div.use-row', {}, h('button.port', { title: tr`${portUrl(p)} 열기`, onclick: () => { $('menu').hidden = true; openWeb(portUrl(p)); } }, `:${p.port}`),
          h('span.fill', { title: `${p.process} · PID ${p.pid} · ${p.address}` }, `${p.process.replace(/\.exe$/i, '')} · ${tabName(agent(p.agent))}`),
          iconButton('out', tr('브라우저에서 열기'), () => { $('menu').hidden = true; openWeb(portUrl(p)); }, '.small'),
          iconButton('copy', tr('주소 복사'), () => copyText(portUrl(p)), '.small'),
          p.can_stop && iconButton('stop', tr('프로세스 중지'), () => stopPort(p), '.small')))))];
  }, 'ports');
}
/** 이 PC 어디서나 받는 주소면 localhost로 연다. */
const portUrl = (p: Port) => {
  const host = /^(0\.0\.0\.0|127\.0\.0\.1|::1?)$/.test(p.address) ? 'localhost' : p.address.includes(':') ? `[${p.address}]` : p.address;
  return `http://${host}:${p.port}`;
};
async function stopPort(p: Port) {
  $('menu').hidden = true;
  if (!await ask(tr`:${p.port}의 프로세스를 중지할까요?`, tr`${p.process} (PID ${p.pid})\n${spaceName(p.space)} · ${tabName(agent(p.agent))}\n\n저장하지 않은 작업이 있으면 사라집니다. 탭은 그대로 둡니다.`, tr('중지'), true)) return;
  try { await invoke('stop_port', { agent: p.agent, pid: p.pid, port: p.port }); toast(tr`:${p.port}의 프로세스를 중지했습니다`); } catch (e) { fail(e); }
}
