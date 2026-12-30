monaco-editor 0.55.1 (MIT). npm 패키지의 `min/vs`를 가져왔다.

- 받은 파일: https://registry.npmjs.org/monaco-editor/-/monaco-editor-0.55.1.tgz (npm이 밝힌 sha512와 같음을 확인)
- 뺀 것: TypeScript·CSS·HTML·JSON 분석 worker, 한국어가 아닌 메뉴 글
- 바꾼 것: `nls.messages.ko.js.js`의 이름과 모듈 id를 `nls.messages.ko`로 고침
- 같은 패키지의 형식 선언 `monaco.d.ts`는 `app/web/vendor/`에 있다. 타입 검사에만 쓰고 앱에는 들어가지 않는다
