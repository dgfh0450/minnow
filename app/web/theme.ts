// 테마. 첫 화면이 다른 색으로 번쩍이지 않게 다른 스크립트보다 먼저, 문서 맨 앞에서 부른다.

const THEMES: Record<string, string> = { system: tr('시스템'), dark: tr('다크'), light: tr('라이트') };
const osLight = matchMedia('(prefers-color-scheme: light)');
function pickedTheme(): string {
  try { const t = JSON.parse(localStorage.theme); return t in THEMES ? t : 'dark'; } catch { return 'dark'; }
}
const isLight = () => { const t = pickedTheme(); return t === 'system' ? osLight.matches : t === 'light'; };
const paintTheme = () => { document.documentElement.dataset.theme = isLight() ? 'light' : 'dark'; };
paintTheme();
