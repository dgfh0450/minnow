// 파일 편집기(Monaco). 처음 파일을 열 때 불러오고, 파일을 모두 닫으면 편집기를 없앤다.
// 자동 완성, 오류 표시 같은 언어 기능은 끄고 문법 색칠만 쓴다.

let monacoReady: Promise<void> | null = null;
function loadMonaco() {
  return monacoReady ||= new Promise<void>((done, bad) => {
    const base = new URL('vendor/monaco/', location.href).href;
    const script = document.createElement('script');
    script.src = `${base}vs/loader.js`;
    script.onerror = () => { monacoReady = null; bad(tr('편집기를 불러오지 못함')); };
    script.onload = () => {
      window.define.amd = null; // 나중에 불러오는 미리보기 라이브러리가 AMD 모듈로 등록되어 사라지지 않게 한다.
      window.require.config({ paths: { vs: `${base}vs` }, ...(LANG === 'ko' && { 'vs/nls': { availableLanguages: { '*': 'ko' } } }) });
      window.require(['vs/editor/editor.main'], () => { setupMonaco(base); done(); }, e => { monacoReady = null; bad(tr`편집기를 불러오지 못함: ${e}`); });
    };
    document.head.append(script);
  });
}

function setupMonaco(base: string) {
  // Monaco가 불러와지면서 blob: worker를 쓰도록 바꿔 놓는데, 앱의 보안 정책(CSP)이 막으므로 파일을 직접 쓴다.
  window.MonacoEnvironment = { getWorker: () => new Worker(`${base}vs/assets/editor.worker-Be8ye1pW.js`, { type: 'module' }) };
  const off = Object.fromEntries(['completionItems', 'hovers', 'documentSymbols', 'definitions', 'references', 'documentHighlights', 'rename',
    'diagnostics', 'documentRangeFormattingEdits', 'documentFormattingEdits', 'signatureHelp', 'onTypeFormattingEdits', 'codeActions', 'inlayHints',
    'links', 'colors', 'foldingRanges', 'selectionRanges'].map(k => [k, false]));
  const { typescript: t, css: c, html: m, json: j } = monaco;
  for (const d of [t.typescriptDefaults, t.javascriptDefaults, c.cssDefaults, c.scssDefaults, c.lessDefaults, m.htmlDefaults, m.handlebarDefaults, m.razorDefaults])
    d.setModeConfiguration(off);
  j.jsonDefaults.setModeConfiguration({ ...off, tokens: true }); // JSON은 색칠도 여기에 들어 있다.
  monaco.languages.register({ id: 'ini', extensions: ['.toml', '.env', '.editorconfig'], filenames: ['Cargo.lock', '.gitconfig', '.npmrc'] });
  monaco.languages.register({ id: 'html', extensions: ['.vue', '.svelte'] });
  monaco.editor.defineTheme('minnow', { base: 'vs-dark', inherit: true, rules: [], colors: {
    'editor.background': '#111111', 'editorGutter.background': '#111111', 'editor.lineHighlightBackground': '#1b1b1b', 'editor.lineHighlightBorder': '#00000000',
    'editorWidget.background': '#222222', 'editorStickyScroll.background': '#161616', 'diffEditor.insertedLineBackground': '#2c3a2499', 'diffEditor.removedLineBackground': '#4b1c1c99',
  } });
  monaco.editor.defineTheme('minnow-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.lineHighlightBackground': '#f5f5f5', 'editor.lineHighlightBorder': '#00000000' } });
}

const editorOptions = (): monaco.editor.IStandaloneEditorConstructionOptions & { theme: string } => ({
  theme: isLight() ? 'minnow-light' : 'minnow', fontFamily: FONT, fontSize: main.size, wordWrap: load('wrap', false) ? 'on' : 'off', automaticLayout: true, scrollBeyondLastLine: false, minimap: { enabled: false },
  smoothScrolling: true, renderLineHighlight: 'all', padding: { top: 8, bottom: 8 }, fixedOverflowWidgets: true, unicodeHighlight: { ambiguousCharacters: false },
  quickSuggestions: false, suggestOnTriggerCharacters: false, wordBasedSuggestions: 'off', parameterHints: { enabled: false }, hover: { enabled: false },
  codeLens: false, inlayHints: { enabled: 'off' }, lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.Off }, occurrencesHighlight: 'off', links: false,
});

/** 화면에 하나만 두고 파일마다 내용(model)만 바꾼다. */
const Editor = {
  box: Object.assign(document.createElement('div'), { className: 'editor' }),
  plain: null as monaco.editor.IStandaloneCodeEditor | null, compare: null as monaco.editor.IStandaloneDiffEditor | null, doc: null as FileDoc | null,
  /** 불러오는 동안 보여 주려는 문서와, 지금 비교하는 모습인지. */
  want: null as FileDoc | null, mode: false,

  /** d: {path, text, readonly, comparing, original, onedit} */
  async show(d: FileDoc, focus: boolean) {
    this.want = d;
    await loadMonaco();
    if (this.want !== d || d.closed) return; // 불러오는 사이 다른 탭으로 옮겼다.
    if (!d.model) {
      // 같은 파일을 닫았다 다시 열 때 남은 것이 있으면 이름이 겹친다.
      const uri = monaco.Uri.file(d.path);
      monaco.editor.getModel(uri)?.dispose();
      d.model = monaco.editor.createModel(d.text ?? '', undefined, uri);
      d.text = null;
      d.saved = d.model!.getAlternativeVersionId();
      d.model!.onDidChangeContent(() => d.onedit());
    }
    if (this.doc === d && this.mode === !!d.comparing) { if (focus) this.active()?.focus(); return this.jump(d); }
    this.leave();
    this.doc = d;
    this.mode = !!d.comparing;
    if (d.comparing) {
      d.base ||= monaco.editor.createModel(d.original ?? '', d.model!.getLanguageId());
      this.compare = monaco.editor.createDiffEditor(this.box, { ...editorOptions(), readOnly: d.readonly, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true });
      this.compare.setModel({ original: d.base, modified: d.model });
    } else {
      this.plain = monaco.editor.create(this.box, { ...editorOptions(), model: d.model, readOnly: d.readonly });
      if (d.view) this.plain!.restoreViewState(d.view);
    }
    if (focus) this.active()?.focus();
    this.jump(d);
  },
  /** 검색 결과나 터미널에서 고른 줄로 간다. d.at: [줄, 열, 글자 수] */
  jump(d: FileDoc) {
    const ed = this.active(), at = d.at;
    if (!at || !ed || this.doc !== d) return;
    d.at = null;
    const line = Math.min(at[0], d.model!.getLineCount());
    ed.setSelection({ startLineNumber: line, startColumn: at[1], endLineNumber: line, endColumn: at[1] + at[2] });
    ed.revealLineInCenter(line);
  },
  active() { return this.plain || this.compare?.getModifiedEditor(); },
  /** 보던 자리를 기억하고 편집기를 치운다. 내용은 남는다. */
  leave() {
    if (this.plain && this.doc && !this.doc.closed) this.doc.view = this.plain.saveViewState();
    this.plain?.dispose();
    this.compare?.dispose();
    this.plain = this.compare = this.doc = null;
  },
  close(d: FileDoc) {
    d.closed = true;
    if (this.doc === d) this.leave();
    d.urls?.splice(0).forEach(u => URL.revokeObjectURL(u));
    d.model?.dispose();
    d.base?.dispose();
    d.model = d.base = null;
  },
  dirty: (d: FileDoc) => !!d.model && d.model!.getAlternativeVersionId() !== d.saved,
  // BOM과 줄바꿈 방식을 그대로 지킨다.
  text: (d: Pick<FileDoc, 'model'>) => d.model!.getValue(monaco.editor.EndOfLinePreference.TextDefined, true),
  /** 디스크의 새 내용으로 바꾼다. 되돌리기로 이전 내용을 볼 수 있다. */
  replace(d: FileDoc, text: string) {
    const view = this.doc === d ? this.plain?.saveViewState() : null;
    const body = text.replace(/^\ufeff/, '');
    d.model!.pushEditOperations([], [{ range: d.model!.getFullModelRange(), text: body }], () => null);
    d.model!.pushEOL(/\r\n/.test(body) ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    d.saved = d.model!.getAlternativeVersionId();
    if (view) this.plain!.restoreViewState(view);
  },
  /** 정리한 글로 바꾼다. 달라진 줄만 고쳐 커서와 되돌리기를 지킨다. */
  tidy(d: FileDoc, text: string) {
    const old = d.model!.getValue(monaco.editor.EndOfLinePreference.LF).split('\n'), now = text.split('\n');
    let a = 0, b = 0;
    while (a < old.length && a < now.length && old[a] === now[a]) a++;
    if (a === old.length && a === now.length) return;
    while (b < old.length - a && b < now.length - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
    // 줄을 통째로 넣거나 뺄 때는 옆 줄 하나를 함께 바꾼다.
    if (a + b === old.length || a + b === now.length) { if (a) a--; else if (b) b--; }
    const end = old.length - b;
    d.model!.pushStackElement();
    d.model!.pushEditOperations([], [{ range: { startLineNumber: a + 1, startColumn: 1, endLineNumber: end, endColumn: d.model!.getLineMaxColumn(end) }, text: now.slice(a, now.length - b).join('\n') }], () => null);
    d.model!.pushStackElement();
  },
  /** 열려 있는 편집기의 색을 바꾼다. 아직 불러오지 않았으면 열 때 맞춰진다. */
  theme() { window.monaco?.editor.setTheme(editorOptions().theme); },
  fontSize() { this.active()?.updateOptions({ fontSize: main.size, wordWrap: load('wrap', false) ? 'on' : 'off' }); },
};
