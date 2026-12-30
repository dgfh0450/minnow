// 표시 언어. 다른 스크립트보다 먼저 부른다. 번역(LOCALE)은 앱이 locales/en.json을 읽어 넣어 준다.
// 코드에는 한국어를 적는다: tr('닫기'), tr`${n}개 선택됨`. 규칙은 src/lang.rs와 같다.
// 한국어는 같은데 다른 언어에서 갈리는 말은 뒤에 문맥을 붙인다: tr('알림@@설정'). 문맥은 보이지 않는다.

const LANG: string = sessionStorage.lang || window.LOCALE?.lang || 'ko';
const LANG_PICK: string = sessionStorage.langPick || window.LOCALE?.picked || 'system';
const LOCALE_EN = window.LOCALE?.en || {};

function tr(text: string | TemplateStringsArray, ...args: unknown[]): string {
  const key = typeof text === 'string' ? text : text.reduce((all, s, i) => `${all}{${i - 1}}${s}`);
  return (LANG === 'en' && LOCALE_EN[key] !== undefined ? LOCALE_EN[key]! : key.replace(/@@.*$/, '')).replace(/\{(\d+)(?::([^|}]*)\|([^}]*))?\}/g, (all: string, n: number, one: string | undefined, many: string) =>
    n >= args.length ? all : one === undefined ? String(args[n]) : String(args[n]) === '1' ? one : many);
}
/** 열쇠의 형식을 잃지 않는 Object.entries. */
const entries = <K extends string, V>(o: Partial<Record<K, V>>) => Object.entries(o) as [K, V][];
/** 데몬이 보낸 글이 이 문구로 시작하는지. 데몬의 언어가 창과 다를 수 있어 둘 다 본다. */
const says = (e: unknown, ko: string) => [ko, LOCALE_EN[ko]].some(t => t && String(e).startsWith(t));

document.documentElement.lang = LANG;
addEventListener('DOMContentLoaded', () => {
  for (const el of document.querySelectorAll('[placeholder], [aria-label]')) for (const a of ['placeholder', 'aria-label']) if (el.hasAttribute(a)) el.setAttribute(a, tr(el.getAttribute(a)!));
});
