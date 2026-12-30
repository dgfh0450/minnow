// 편집기가 아닌 뷰어: Markdown 미리보기, 그림, 열 수 없는 파일 안내.

const isMarkdown = (p: string) => /\.(md|markdown|mdown|mkd|mdx)$/i.test(p);
const isMermaid = (p: string) => /\.(mmd|mermaid)$/i.test(p);
const isSvg = (p: string) => /\.svg$/i.test(p);
/** 소스와 미리보기를 오갈 수 있는 파일. */
const hasPreview = (d: FileDoc) => d.show === 'text' && (isMarkdown(d.path) || isSvg(d.path) || isMermaid(d.path) || isCsv(d.path));
const bytes = (n: number) => (n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(1)}MB`);
const docText = (d: Pick<FileDoc, 'model' | 'text'>) => (d.model ? Editor.text(d) : d.text) || '';

const loads: Record<string, Promise<unknown>> = {};
const script = (src: string) => loads[src] ||= new Promise((done, bad) => document.head.append(Object.assign(document.createElement('script'), { src, onload: done, onerror: () => { delete loads[src]; bad(tr('미리보기를 불러오지 못함')); } })));
let markdownReady: Promise<unknown> | null = null;
function loadMarkdown() {
  return markdownReady ||= Promise.all([script('vendor/markdown/marked.js'), script('vendor/markdown/purify.js')]).catch(e => { markdownReady = null; throw e; });
}

/** 문서가 있는 폴더 기준의 경로. worktree 밖이나 다른 컴퓨터를 가리키면 null. */
function nearby(doc: {path: string}, href: string) {
  let rel;
  try { rel = decodeURIComponent(href.split(/[?#]/)[0]!); } catch { return null; }
  const root = space()?.path.replaceAll('\\', '/').replace(/\/$/, ''), file = doc.path.replaceAll('\\', '/');
  if (!rel || !root || /^[a-z][a-z0-9+.-]*:/i.test(rel) || /^[\\/]{2}/.test(rel) || rel.includes('\0')) return null;
  rel = rel.replaceAll('\\', '/');
  const base = rel.startsWith('/') ? root : file.slice(0, file.lastIndexOf('/'));
  const out = [];
  for (const p of `${base}/${rel}`.split('/')) if (p === '..') out.pop(); else if (p !== '.' && (p || !out.length)) out.push(p);
  const path = out.join('/');
  if (!path.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return null;
  return doc.path.includes('\\') ? path.replaceAll('/', '\\') : path;
}

const slugOf = (t: string) => t.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** 미리보기로 그릴 글. 열어 둔 파일이 아닐 수도 있다. */
type MarkdownSource = Pick<FileDoc, 'path' | 'text' | 'model' | 'urls' | 'closed'>;
/** 남이 쓴 문서일 수 있으므로 소독한 뒤, 그림과 링크는 여기서 직접 다룬다. */
function renderMarkdown(d: MarkdownSource) {
  let text = docText(d).replace(/^\ufeff/, ''), front = null;
  const head = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  if (head) { front = head[1]; text = text.slice(head[0].length); }
  const body = DOMPurify.sanitize(marked.parse(text, { gfm: true, async: false }), {
    USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true, FORBID_ATTR: ['style', 'id', 'name', 'srcset', 'background', 'tabindex'],
    FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'dialog', 'video', 'audio', 'source', 'track', 'map', 'picture'],
  });
  for (const el of body.querySelectorAll<HTMLElement>('[class]')) if (!/^language-[\w+#-]+$/.test(el.className)) el.removeAttribute('class');
  for (const el of body.querySelectorAll('input')) if (el.type === 'checkbox') { el.disabled = true; el.closest('li')?.classList.add('check'); } else el.remove();
  for (const el of body.querySelectorAll('table')) { const box = h('div.table'); el.replaceWith(box); box.append(el); }
  for (const img of body.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '', path = nearby(d, src);
    img.removeAttribute('src');
    const words = (why: string) => img.replaceWith(h('span.no-image', { title: src }, `${img.alt || tr('이미지')} (${why})`));
    if (!path) { words(/^https?:/i.test(src) ? tr('외부 이미지는 불러오지 않습니다') : tr('표시할 수 없음')); continue; }
    blobUrl(path).then(url => { (d.urls ||= []).push(url); if (d.closed) URL.revokeObjectURL(url); img.src = url; }, () => words(tr('파일 미리보기를 로드하지 못했습니다')));
  }
  const used = new Map<string, number>(), heads = [...body.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].map(el => {
    const slug = slugOf(el.textContent), n = used.get(slug) || 0;
    used.set(slug, n + 1);
    return { el, slug: n ? `${slug}-${n}` : slug, level: +el.tagName[1]!, text: el.textContent };
  });
  const page = h('article.md', { onclick: e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) {
      let to = href.slice(1);
      try { to = decodeURIComponent(to); } catch { /* 그대로 찾는다 */ }
      return heads.find(x => x.slug === to.toLowerCase())?.el.scrollIntoView();
    }
    if (/^https?:/i.test(href)) return openWeb(href);
    const path = nearby(d, href);
    if (path) openFile(path); else toast(tr('이 링크는 열 수 없습니다'), true);
  }, onauxclick: e => e.preventDefault() }, front && h('details', {}, h('summary', {}, tr('머리말')), h('pre', {}, front)), body);
  for (const a of page.querySelectorAll('a')) a.title = a.getAttribute('href') || '';
  return { page, heads };
}

/** Mermaid 그림을 그려 그림 파일처럼 돌려준다. <img>로 보여 주므로 안의 스크립트와 링크는 움직이지 않는다. */
let drawings = 0, drawing: Promise<unknown> = Promise.resolve();
function mermaidUrl(code: string) {
  const run = async () => {
    await script('vendor/markdown/mermaid.js');
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: isLight() ? 'default' : 'dark', darkMode: !isLight(), fontFamily: '"Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif' });
    const { svg } = await mermaid.render(`mermaid-${++drawings}`, code);
    const el = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg')!, size = el.viewBox.baseVal;
    el.setAttribute('width', String(Math.ceil(size.width)));
    el.setAttribute('height', String(Math.ceil(size.height)));
    el.style.maxWidth = '';
    return URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' }));
  };
  // 한 번에 하나씩 그린다.
  const r = drawing.then(run);
  drawing = r.catch(() => {});
  return r;
}
const mermaidError = (e: unknown, code?: string) => h('div.mermaid-error', {}, h('b', {}, icon('warn'), tr('Mermaid 그림을 그리지 못했습니다')), h('pre', {}, e instanceof Error ? e.message : String(e)), code && h('pre', {}, code));
/** 코드 블록에 색을 입히고 Mermaid 블록을 그림으로 바꾼다. */
async function decorate(page: HTMLElement, d: Pick<FileDoc, 'urls' | 'closed'> = {}) {
  const keep = (u: string) => { (d.urls ||= []).push(u); if (d.closed) URL.revokeObjectURL(u); return u; };
  const blocks = [...page.querySelectorAll<HTMLElement>('pre > code[class^=language-]')].map(el => ({ el, lang: el.className.slice(9).toLowerCase() }));
  const code = blocks.filter(b => b.lang !== 'mermaid' && b.el.textContent.length < 100000);
  if (code.length) {
    await script('vendor/markdown/highlight.js');
    for (const { el, lang } of code) if (hljs.getLanguage(lang)) el.innerHTML = hljs.highlight(el.textContent, { language: lang, ignoreIllegals: true }).value;
  }
  for (const { el } of blocks.filter(b => b.lang === 'mermaid')) {
    const text = el.textContent;
    try {
      const url = keep(await mermaidUrl(text));
      el.parentElement!.replaceWith(h('button.mermaid', { title: tr('눌러서 크게 보기'), onclick: () => dialog('Mermaid', imageView({ title: 'Mermaid' }, async () => url), { ok: null, cancel: tr('닫기') }).classList.add('huge') }, h('img', { src: url, alt: tr('Mermaid 그림') })));
    } catch (e) { el.parentElement!.replaceWith(mermaidError(e, text)); }
  }
}
function mermaidView(d: FileDoc) {
  const box = h('div.md-shell', {}, notice(tr('미리보기 로드 중...')));
  mermaidUrl(docText(d)).then(url => box.replaceChildren(imageView(d, async () => url)), e => box.replaceChildren(h('div.scroll.md', {}, mermaidError(e, docText(d)))));
  return box;
}
const openWeb = (url: string) => invoke('open_outside', { target: url, reveal: false }).catch(fail);

async function blobUrl(path: string) {
  const data = await invoke('read_image', { path });
  const type: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', apng: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon' };
  return URL.createObjectURL(new Blob([data], { type: type[path.split('.').pop()!.toLowerCase()] || 'image/jpeg' }));
}

/** 미리보기, 그림, 안내 가운데 이 문서에 맞는 것. */
function viewerBody(d: FileDoc) {
  if (d.show === 'text') return isSvg(d.path) ? svgView(d) : isMermaid(d.path) ? mermaidView(d) : isCsv(d.path) ? csvView(d) : markdownView(d);
  if (d.show === 'sheet') return sheetView(d);
  if (d.show === 'image') return imageView(d, () => blobUrl(d.path));
  if (d.show === 'binary') return notice(tr('바이너리 파일 - 표시할 수 없음'), bytes(d.size ?? 0), outsideButton(d));
  if (d.show === 'large') return notice(tr`이 파일은 너무 커서 열 수 없습니다 (${bytes(d.size ?? 0)})`, tr`${bytes(d.limit ?? 0)}까지 열 수 있습니다.`, outsideButton(d));
  if (d.show === 'error') return h('div.viewer', {}, h('div.failed', { role: 'alert' }, icon('warn'), h('div', {}, h('b', {}, tr('파일을 로드할 수 없습니다.')), h('p.text', {}, d.error)),
    h('button.btn', { onclick: () => reloadDoc(d) }, tr('다시 시도'))));
  return notice(tr('로드 중...'));
}
const notice = (title: string, text?: string | null, button?: HTMLElement) => h('div.viewer', {}, h('p', {}, title), text && h('small', {}, text), button);
const outsideButton = (d: { path?: string }) => { const path = d.path; return path ? h('button.btn', { onclick: () => openOutside(path) }, tr('기본 앱으로 열기')) : undefined; };
async function openOutside(path: string) {
  if (/\.(exe|com|bat|cmd|ps1|msi|msix|scr|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|jar|pif|cpl|app|command|sh|desktop|appref-ms|chm|msc)$/i.test(path)
    && !await ask(tr('실행되는 파일입니다'), tr`${path}\n\n기본 앱으로 열면 이 컴퓨터에서 프로그램이 실행될 수 있습니다.`, tr('그래도 열기'), true)) return;
  invoke('open_outside', { target: path, reveal: false }).catch(fail);
}

function markdownView(d: FileDoc) {
  const box = h('div.md-shell', {}, h('div.viewer', {}, h('p', {}, tr('미리보기 로드 중...'))));
  loadMarkdown().then(() => {
    const { page, heads } = renderMarkdown(d), top = Math.min(...heads.map(x => x.level));
    const scroll = h('div.scroll.md-scroll', { onscroll: () => { d.top = scroll.scrollTop; } }, page);
    box.replaceChildren(scroll, ...(d.toc ? [h('nav.toc', { 'aria-label': tr('목차') }, h('b', {}, tr('목차')),
      heads.length ? heads.map(x => h('button', { title: x.text, style: `padding-left:${8 + (x.level - top) * 12}px`, onclick: () => x.el.scrollIntoView() }, x.text)) : h('small', {}, tr('제목이 없습니다')))] : []));
    const want = d.top || 0;
    scroll.scrollTop = want;
    const got = scroll.scrollTop;
    // 그림이 들어와 길어진 뒤에 보던 자리를 다시 맞춘다. 그사이 스크롤했으면 두어 둔다.
    decorate(page, d).then(() => { if (want > got && scroll.scrollTop === got) scroll.scrollTop = want; }, fail);
  }).catch(e => box.replaceChildren(notice(tr('파일 미리보기를 로드하지 못했습니다.'), String(e))));
  return box;
}
const svgView = (d: FileDoc) => imageView(d, async () => URL.createObjectURL(new Blob([docText(d)], { type: 'image/svg+xml' })));

function imageView(d: Pick<FileDoc, 'title' | 'zoom' | 'urls' | 'closed'> & { path?: string }, load: () => Promise<string>) {
  const img = h('img', { alt: d.title, draggable: false }), size = h('span.dim');
  const stage = h('div.stage', { onwheel: e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); set((d.zoom || fit()) * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); } }, img);
  const fit = () => Math.min(1, (stage.clientWidth - 32) / img.naturalWidth, (stage.clientHeight - 32) / img.naturalHeight) || 1;
  /** zoom이 null이면 창에 맞춘다. */
  const set = (zoom: number | null) => {
    d.zoom = zoom && Math.min(16, Math.max(0.05, zoom));
    const z = d.zoom || fit();
    img.style.width = `${Math.max(1, img.naturalWidth * z)}px`;
    size.textContent = `${img.naturalWidth} × ${img.naturalHeight} · ${Math.round(z * 100)}%`;
  };
  const box = h('div.image-view', {}, stage, h('div.image-bar', {}, size, iconButton('minus', tr('축소'), () => set((d.zoom || fit()) / 1.25)),
    iconButton('plus', tr('확대'), () => set((d.zoom || fit()) * 1.25)), h('button.seg', { onclick: () => set(null) }, tr('화면에 맞추기')), h('button.seg', { onclick: () => set(1) }, tr('실제 크기'))));
  const bad = () => box.replaceChildren(notice(tr('파일 미리보기를 로드하지 못했습니다.'), null, outsideButton(d)));
  img.onload = () => { set(d.zoom || null); new ResizeObserver(() => { if (!d.zoom) set(null); }).observe(stage); };
  img.onerror = bad;
  load().then(url => { (d.urls ||= []).push(url); if (d.closed) URL.revokeObjectURL(url); img.src = url; }, bad);
  return box;
}
