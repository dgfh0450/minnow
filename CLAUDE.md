# minnow 작업 지시서

사용자와는 한국어로 대화한다.

## 목표

Orca(Electron 기반 ADE)가 무거워서, 자주 쓰는 기능만 Rust와 Tauri GUI로 새로 만든다 (2026-12-29에 TUI에서 변경). 화면 배치와 색은 Orca를 따른다.
TypeScript 코드의 포팅이 아니라 재구현이다.
이름 `minnow`는 임시 제안이며 바꿀 수 있다.

## 최우선 목표: 메모리 절감

사용자는 MacBook에서 에이전트를 6~7개씩 돌리며, 메모리 사용을 최대한 줄이길 원한다.

- 2026-12-29 Windows 측정(세션 4개, 1회): Orca 앱 약 1.1GB, 세션과 하위 프로세스 약 1.6GB. Mac에서는 재지 않았다
- 6~7개가 **동시에 일하는 경우가 많다.** 따라서 쉬는 에이전트 재우기는 우선순위가 낮다 (나중 기능)
- 데몬과 GUI 자체를 가볍게 유지한다 (터미널 scrollback 크기 제한 등)
- 에이전트별 MCP 서버·플러그인을 골라서 띄우는 설정
- 동시에 실행되는 빌드·테스트 제한
- 1단계에서 에이전트 1개의 메모리(하위 프로세스 포함)를 함께 확인한다
- MacBook에서 작업 중 측정값(`orca diagnostics memory`, `ps -axo rss,command`)을 받으면 우선순위를 다시 정한다

## 정해진 것

- Rust + Tauri 2 GUI. 화면은 번들러와 프레임워크 없이 HTML/CSS와 TypeScript로 만든다. 코드는 `app/web/*.ts`, 결과는 `app/ui/js`(커밋하지 않음)다 (0.11.0)
- Node는 26 LTS를 쓰고 nvm으로 관리한다(`.nvmrc`). 받은 뒤 `npm ci`를 한 번 돌린다. 설치해서 쓰는 사람에게는 필요 없어야 한다 (0.11.0)
- 사용자는 코드를 보지 않으므로 검사를 엄격하게 둔다. `any`, `@ts-ignore`를 쓰지 않고 `tsconfig.json`의 검사를 끄지 않는다. `!`는 구조상 항상 있는 값에만 쓴다 (0.11.0)
- 데몬과 창이 주고받는 형식은 Rust에서 만든다. 고치면 `UPDATE_API=1 cargo test -p minnow-app api`로 `app/web/api.d.ts`를 다시 만든다 (0.11.0)
- 릴리즈 전 필수 검사: 타입 검사(`npm run check`), `cargo test --workspace`, clippy, `scripts/check-locales.py`, 창 시험. 하나라도 실패하면 릴리즈하지 않는다. 앞의 넷은 GitHub Actions(`.github/workflows/check.yml`)가 올릴 때마다 돌린다 (0.11.0)
- Claude Code를 기본 에이전트로 지원. 0.10.0부터 Codex와 Antigravity CLI도 지원한다
- Windows와 Mac 크로스 플랫폼. Windows에서 먼저 개발하고 OS별 코드는 한 모듈에 모은다
- 기존 `orca` CLI와 호환하지 않는다. 독립 데몬과 자체 CLI를 만든다
- 사용자가 많이 쓰는 것: worktree, 여러 에이전트 동시 실행, orchestration
- 저장소는 공개된 `dgfh0450/minnow`다. 이메일, PC 경로, 실제 세션 ID 같은 개인정보를 커밋하지 않는다 (2026-12-30)
- 버전을 낼 때 태그와 함께 GitHub 릴리즈에 설치 파일과 두 언어의 릴리즈 노트를 올린다. 빌드는 `scripts/build-release.py`로 한다

## 구조 (제안)

```
GUI ──┐
      ├── 로컬 통신(named pipe / Unix socket) ── 데몬 ── PTY ── Claude Code × N
CLI ──┘                                        └── git worktree, 메시지함
```

- GUI를 닫아도 에이전트는 데몬에서 계속 실행된다
- 크레이트 후보: `portable-pty`, `interprocess`
- 터미널 해석부: `libghostty-vt` (아래 "터미널 라이브러리" 참고)
- git은 `git` 명령을 호출한다
- hook 명령은 셸 스크립트 대신 minnow 실행 파일을 직접 호출한다
- hooks 설정은 전역 설정을 건드리지 않고, 실행할 때만 넘긴다 (`claude --settings <file>`)
- 단축키는 Windows는 Ctrl+Shift, Mac은 Cmd. Ctrl만 쓰는 키는 터미널에 넘긴다. 예외는 크기를 바꾸는 `Ctrl` + `+ - 0`이다. 터미널이나 편집기를 쓰는 중이면 글자, 아니면 화면 전체를 바꾼다 (0.11.0)

## 터미널 라이브러리 (확정)

- `libghostty-vt`를 쓴다. 터미널 안에서 이미지를 표시하고 싶기 때문이다
- 빌드가 막히면 `alacritty_terminal`로 바꾸고 이미지는 나중으로 미룬다. 바꾸기 전에 사용자에게 알린다
- 해석부는 한 모듈로 분리해 교체할 수 있게 한다
- Rust 바인딩 후보: `libghostty-vt-sys`, `ghostty-vt-sys` (crates.io). 크레이트마다 요구하는 Zig 버전과 이미지 API 노출 여부가 다르므로 확인한다
- Windows MSVC 빌드는 Windows SDK가 필요하다. C API는 1.0 전이다
- 이미지 규격은 Kitty. 저장 한도를 정해 메모리를 제한한다 (기본 10MB, 0이면 끔). 가이드: https://lib.ghostty.org/vt/guide-images.html
- 데몬이 해석한 화면을 GUI가 canvas에 그린다. 이미지도 픽셀로 받아 직접 그리므로 바깥 터미널이나 Sixel 변환이 필요 없다

## worktree 삭제 (확정)

- 삭제할 때 worktree 폴더 전체를 지워 디스크를 관리한다 (`node_modules`, 빌드 결과물 포함)
- 미커밋 변경, 추적되지 않는 파일, 병합 안 된 커밋이 있으면 막고 사용자에게 확인받는다
- `.gitignore`에 걸린 파일(`.env` 등)은 Git이 경고하지 않고 함께 지워진다. setup에서 복사한 뒤 worktree에서 고친 경우 알려준다
- 그 worktree의 에이전트와 dev 서버를 먼저 종료한다 (Windows에서는 사용 중인 파일이 안 지워질 수 있음)
- 심볼릭 링크·junction은 링크만 지우고 대상은 따라가지 않는다
- 설치 명령을 알아서 돌리지 않는다. 필요하면 프로젝트의 셋업 스크립트에 적는다 (0.14.1)

## PR 상태 확인 (확정)

- `gh`를 주기적으로 호출하는 일은 최대한 없앤다
- CI 실패, 리뷰 댓글, 충돌, 병합됨 등 자동 확인·알림은 항목별 on/off로 제공하고 **기본값은 모두 off**
- 모두 off이면 타이머에 의한 `gh` 호출이 하나도 없어야 한다
- 수동 새로고침은 항상 제공한다
- 병합됨 확인(기본 off): 확인 단위는 **worktree**다. 켜면 5분 주기. 그 worktree의 아무 터미널로 전환할 때도 한 번 조회한다
  - 터미널이 여러 개여도 PR 상태, 마지막 확인 시각, 쿨다운은 worktree당 하나다
  - 30초 안에 확인했으면 전환 시 조회를 건너뛴다 (제안)
  - off이면 전환 시 조회도 하지 않는다
  - 병합 전인 PR만 조회하고, 저장소 단위로 묶어 호출한다
- 참고: Orca는 `PR Updates` 설정(Automatic / Less often / Manual)이 있고 기본이 Automatic이다. `src/shared/source-control/hosted-review/review-refresh-policy.ts`

## 화면 기능 (확정)

- 대시보드: worktree별 상태 목록과 정보
- worktree별 메모 한 줄
- 보조 터미널 (같은 worktree에서 테스트, dev 서버 실행)
  - 구조: worktree 하나에 탭 여러 개(에이전트, 터미널)와 보조 터미널 하나
  - 같은 worktree에서 탭을 바꿔도 보조 터미널은 그대로다. worktree를 바꾸면 그 worktree의 것으로 바뀐다
  - 화면은 위(선택한 탭) / 아래(보조 터미널) 고정 배치. 높이 조절과 접기
  - 다른 worktree를 보는 동안에도 데몬에서 계속 실행된다
- 파일 편집기: Monaco (Orca와 같은 버전). 자동 완성, 오류 표시 같은 언어 기능은 끄고, 파일을 처음 열 때만 불러온다. Markdown은 미리보기로 먼저 연다 (0.2.0)
- 작업 화면: 여러 프로젝트의 GitHub 이슈와 PR을 프로젝트 단위로 보고 바로 worktree를 만든다. Orca의 표와 필터를 따르고 Linear, Jira는 넣지 않는다. `gh`는 사용자가 화면을 열거나 조작할 때만 부른다 (0.3.0)
- Git 그래프: 보기 전용. 병합, 되돌리기처럼 저장소를 바꾸는 기능은 넣지 않는다 (0.4.0)
- 저장할 때 자동 정리(Prettier, rustfmt)는 기본 off (0.4.0)
- 데스크톱 알림: Windows와 Mac 모두 OS 기본 알림을 쓴다. 확인 필요, 작업 완료·실패, 새 메시지를 알리고, 보고 있는 worktree의 일은 알리지 않는다 (0.5.0)
- 설정은 대화 상자가 아니라 별도 페이지다. Orca처럼 왼쪽에 분류와 검색을 둔다 (0.6.0)
- 알림(활동)은 대화 상자가 아니라 왼쪽 패널 안에 보여 준다. 대시보드 단추는 목록 바로 아래 두 번째다 (0.6.0)
- 프로젝트 추가는 폴더 찾아보기와 URL에서 복제 두 가지다. 새 프로젝트 만들기는 넣지 않는다 (0.6.0)
- 폴더는 OS 창이 아니라 앱 안의 창에서 고른다 (0.14.0)
- 기존 worktree 가져오기: Orca 등이 만든 것을 `git worktree list`로 찾아 고른 것만 목록에 넣는다. 폴더는 옮기지 않고, 목록에서만 뺄 수 있다. 지울 때는 밖에서 만든 것이라고 항상 알린다 (0.14.0)
- 에이전트별 실행 명령(예: `ccc`): 정하면 앞으로 그 에이전트는 항상 그 명령으로 띄운다. Mac에서는 사용자 셸을 거쳐 별칭과 함수도 된다. 이름 짓기(`claude -p`)는 원래 프로그램을 쓴다 (0.14.0)
- 프로젝트를 추가하면 Orca처럼 원래 폴더를 기본 작업 공간으로 띄우고 연다. 새 worktree나 에이전트를 스스로 만들지 않고, 마지막 탭을 닫아도 남긴다 (0.14.2)
- 밖에서 지운 worktree는 목록에서도 자동으로 뺀다. 도는 탭이 있으면 끊지 않고 표시만 한다. 드라이브가 빠진 것과 구별하려고 저장소와 상위 폴더가 있을 때만 지워진 것으로 본다 (0.14.2)
- 프로젝트 그룹: 이름을 붙여 프로젝트를 모은다. 한 단계만 두고, 프로젝트 하나는 한 그룹에만 든다. 창에만 저장하며 지워도 프로젝트는 남는다 (0.14.2)
- 확인 창에는 "다시 묻지 않기"를 두고 설정에서 되돌린다. 잃는 것이 있을 때의 경고는 항상 묻는다 (0.6.0)
- 메모리는 창이 보일 때만 10초마다 재고, 포트는 목록을 연 동안에만 조회한다 (0.6.0)
- 컴퓨터 절전 방지는 기본 off, Claude가 일하는 동안에만. 화면 꺼짐은 막지 않는다 (0.6.0)
- 테마: 시스템 / 다크 / 라이트. 색은 `style.css` 맨 위의 이름으로만 쓰고 규칙에 직접 적지 않는다. 터미널의 배경과 글자색은 `term.js`와 `src/term.rs`가 같아야 한다 (0.7.0)
- 세션 복구: 데몬이 꺼질 때 열려 있던 Claude를 한 번에 이어서 연다. 기본은 묻기, 자동은 설정(기본 off). 하던 일을 스스로 다시 시키지 않는다 (0.7.0)
- worktree 정리: 병합됐거나 오래 안 쓴 worktree를 용량과 함께 보고 골라 지운다. 자동 삭제는 없고, 잃는 것이 있으면 따로 묻는다. `gh`를 부르지 않는다 (0.7.0)
- 셋업 스크립트: 프로젝트마다 여러 줄, 이 컴퓨터에만 저장한다. 실행 시기는 항상 / 매번 묻기 / 건너뛰기, 기본은 에이전트를 바로 시작하고 옆 탭에서 함께 돌리기(0.14.1). 탭에서 돌리고 실패하면 남긴다. 다른 저장소에서 온 PR에서는 돌리지 않는다 (0.8.0)
- 활동 목록에서 확인한 것은 자동으로 빠진다. 기본 on, 설정에서 끈다 (0.14.1)
- 에이전트는 프로젝트 설정을 제안만 한다. 셋업 스크립트는 묻지 않고 돌기 때문에 사용자가 창에서 비교해 보고 승인해야 적용된다 (0.14.1)
- 대시보드는 에이전트와 터미널마다 카드 하나를 보인다 (0.11.0). 프로젝트별·worktree별·상태별로 묶고 상태와 프로젝트로 거른다. 왼쪽 목록에는 모두 접기·펼치기 단추를 둔다 (0.8.0)
- 표 뷰어: CSV와 엑셀, ods를 보기 전용으로 연다. 고치는 기능은 넣지 않았다 (0.8.0)
- 위쪽 탭의 너비와 우클릭 메뉴, worktree 우클릭 메뉴는 Orca를 따른다. 탭의 색과 고정은 창에만 저장한다 (0.8.0)
- 고정은 두 가지다. "모든 곳에 고정"(파일, 터미널, Claude)은 위쪽 탭 줄 맨 왼쪽에 색 칸과 지구본으로, "이 worktree에만 고정"은 회색 핀으로 구분한다 (0.8.0)
- 배포: 서명하지 않는다. Windows는 설치 파일(NSIS, 사용자 폴더)과 zip, Mac은 dmg. 덮어 설치할 때 실행 중인 에이전트를 끝내지 않는다 (0.8.2)
- 자동 업데이트: 창을 켤 때와 하루에 한 번 GitHub 릴리즈의 `update.json`을 확인하고(설정에서 끔), 누를 때만 받아 설치한다. 서버와 `gh`는 쓰지 않는다. `app/update.pub`의 키로 서명을 확인한다. 릴리즈할 때 `scripts/sign-update.py`로 `dist/update.json`을 만들어 함께 올린다. 서명 키(`~/.minnow-release/update.key`)는 커밋하지 않는다. Mac은 DMG를 받아 .app을 교체하고, 권한이 없으면 OS가 암호를 묻는다. zip으로 쓰는 경우에는 내려받는 페이지를 연다 (0.13.0)
- 다국어: 한국어와 영어. 처음은 PC 언어를 따르고(한국어가 아니면 영어) 설치 창과 설정에서 바꾼다. 번역은 코드가 아니라 `locales/*.json`에 모은다. 화면·데몬·CLI의 문구를 더하거나 고치면 영어도 넣고 `scripts/check-locales.py`를 돌린다 (0.9.0)
- 문서는 항상 두 벌로 쓴다. 한국어는 `이름.md`, 영어는 `이름.en.md`이고 함께 고친다. 이 작업 지시서만 한국어 한 벌이다 (0.9.0)
- 루트 README만 영어가 기본이다: 영어는 `README.md`, 한국어는 `README.ko.md` (0.10.2)
- README는 짧게 둔다(소개, 이름의 뜻, 지원 에이전트, 설치, 빌드, 단축키, 출처). 자세한 내용은 `docs/guide.md`와 `docs/guide.en.md`에 적는다 (0.10.2)
- 커밋 메시지와 태그 설명은 영어로 쓴다 (0.10.2부터)
- README에 "Rust로 만든 가벼운 Orca"라는 소개와 Orca 출처, `licenses/LICENSE-orca`, "모든 코드는 Claude가 작성, 아이콘은 Nano Banana 3" 표시를 유지한다. 라이선스는 MIT다
- 대화에 나온 파일 이름은 그냥 클릭해도 위쪽 탭으로 연다. Claude Code에 넘기지 않는다 (0.9.0)
- 왼쪽 카드에는 Claude뿐 아니라 터미널과 보조 터미널도 한 줄씩 모두 보인다 (0.9.0)
- 찾기 칸은 항상 보고 있는 파일 영역 안에 둔다. 브라우저의 찾기 막대는 막는다 (0.9.0)
- 사용량 표시, 빠른 명령, git blame은 넣지 않는다
- 변경 버리기는 넣는다. 커밋하지 않은 것만, 항상 묻고, 버린 내용은 휴지통에 남긴다. 변경 목록은 목록과 폴더 계층으로 보고 충돌, 커밋 전, 커밋함으로 나눈다. 충돌 해결은 에이전트에게 맡긴다 (0.14.3)
- 오른쪽 패널에 비교할 브랜치 바꾸기는 보류, PR 검사와 리뷰 댓글은 따로 정한다 (0.14.3)
- 프로젝트 없이도 파일을 연다: 앱 안의 고르기 창, 전체 경로 빨리 열기, 탭 줄에 끌어다 놓기 (0.14.3)
- 커밋, 스테이지, 푸시 화면은 넣지 않는다. Claude에게 시킨다
- 대기 중인 에이전트로 점프하는 기능은 넣지 않는다

## 여러 에이전트 지원 (0.10.0)

- Claude Code에 더해 Codex(GPT)와 Antigravity CLI(`agy`, Gemini)를 지원한다. Orca를 참고한다
- 처음 켤 때 PC에 깔린 것을 찾아 쓸 에이전트와 기본을 고르게 하고, 설정에서 바꾼다. 새 작업과 `+` 메뉴에서 에이전트와 모델을 고른다
- 에이전트마다 쓸 모델을 여러 개 골라 두고, 위쪽 `+`와 왼쪽 카드의 `+` 메뉴에서 에이전트와 모델을 골라 연다 (0.10.1)
- 업데이트 뒤 데몬 교체: 실행 중인 탭이 없으면 자동, 있으면 묻는다. 바꾼 뒤 이어서 연다. 말없이 에이전트를 끊지 않는다 (0.10.1)
- Codex와 Antigravity는 명령을 샌드박스에서 돌려 데몬에 접속하지 못한다. 접속을 풀지 않고, `ask`와 `worker-done`만 임시 폴더의 파일로 받는다(`src/outbox.rs`) (0.11.0)
- 실행 인자, 모델 목록, 세션 찾기는 `src/agents.rs`에 모은다. 두 프로그램의 전역 설정(`~/.codex`, `~/.gemini`)은 읽기만 한다
- 상태는 hook이 아니라 OSC 7501(Program Status Protocol)로 안다. Antigravity는 `7501;?`에 답해야 보낸다. Claude에게는 답하지 않는다 (제목의 상태 표시를 없앤다)
- 프로그램이 대기 중이라고 알리기 전에는 아무것도 붙여 넣지 않는다. 신뢰 확인 창을 대신 수락하게 되기 때문이다
- 확인한 버전: Codex 0.180.0, Antigravity CLI 1.6.6. 지시 전달과 상태는 실제 프로그램으로 확인했다. 승인과 이어서 열기는 시험용 프로그램으로만 확인했다

## worktree 이름 (확정)

- worktree를 **만들기 전에** 지시 내용을 `claude -p`(haiku)에 보내 표시 이름과 브랜치 이름을 한 번에 받는다
- 표시 이름: 지시와 같은 언어의 줄글(한국어로 지시하면 한글). 좌측 worktree 목록과 대시보드에 표시하며 minnow만 저장한다
- 브랜치 이름: 영문 (`minnow/fix-login-error`). Git에 들어간다. push한 뒤에는 자동으로 바꾸지 않는다
- 폴더 이름: 브랜치 이름에서 `minnow/`를 뺀 부분과 같게 한다. 겹치면 `-2`를 붙인다
- 사용자가 이름이나 이슈 번호를 직접 주면 호출하지 않는다
- 지시 없이 만들거나 호출이 실패하면 임시 이름을 쓴다. 나중에 브랜치 이름을 바꿔도 폴더는 옮기지 않는다

2026-12-29에 Windows, Claude Code 2.1.358에서 동작 확인 (2.7초, API 환산 약 $0.0004):

```
claude -p --model haiku --safe-mode --tools "" --strict-mcp-config --no-session-persistence \
  --system-prompt "You name a coding task. The user message is the task text; do not perform it, only name it." \
  --output-format json --json-schema '<title, branch 필드 스키마>' "<지시 내용>"
```

결과는 `structured_output.title`, `structured_output.branch`에 온다. `--bare`는 로그인 인증을 쓰지 못할 수 있어 사용하지 않는다. 지시 내용은 셸을 거치지 말고 인자로 직접 넘긴다. 받은 브랜치 이름은 형식을 검사한 뒤 쓴다.

## 프로젝트와 worktree 위치 (확정)

- 프로젝트를 등록할 때 worktree 위치를 입력받는다. 모든 프로젝트를 한곳에 모으지 않고 프로젝트별로 격리한다
- 기본값은 저장소 옆 `<저장소 경로>-worktrees` (제안). 수정 가능
- 저장소 안쪽 경로는 막거나 경고한다
- 위치를 나중에 바꿔도 이미 만든 worktree는 옮기지 않는다

## 순서

1. **검증** (여기서부터 시작)
2. 데몬, worktree 생성·삭제, 여러 에이전트 전환, setup 스크립트
3. orchestration
4. GitHub 이슈 번호로 worktree 생성(`gh`), 입력 대기 알림
5. diff 줄 메모를 에이전트에 전달, CI 실패 전달

### 1단계: 검증

Windows에서 PTY로 Claude Code 하나를 띄워 다음을 확인한다. 실패하면 설계를 바꾼다.

- `libghostty-vt`가 빌드되는가 (Zig 설치 필요. Mac 빌드는 Mac에서 확인)
- PTY(ConPTY)를 거친 Kitty 이미지 데이터가 해석부까지 오고 화면에 표시되는가
- hooks로 상태가 감지되는가
  - `SessionStart`: 세션 ID 저장 (`--resume` 복구용)
  - `UserPromptSubmit`: 작업 중
  - `Stop`: 대기 중, 밀린 메시지 전달
  - `PermissionRequest`: 승인 필요
- PTY 입력으로 여러 줄(한글 포함) 메시지를 보내고 제출할 수 있는가
- Orca가 전역에 넣어 둔 hook이 함께 실행돼 문제가 되는가

주의할 점:

- 자식 프로세스에는 `ORCA_*`, `CLAUDE_CODE_*`, `CLAUDECODE`, `CLAUDE_PID` 환경 변수를 넘기지 않는다
- ConPTY는 시작할 때 커서 위치 질의(`ESC[6n`)에 응답해야 할 수 있다
- 처음 여는 폴더에서는 신뢰 확인 창이 뜰 수 있다. 자동으로 수락하지 말고 사용자에게 맡긴다

확인한 버전: cargo 1.101.0, Claude Code 2.1.358

### orchestration 범위

- 만들 것: `worker-start`(현재 또는 새 worktree), `send`, `ask`, `reply`, `worker_done` 보고와 coordinator 깨우기, `worker-list`, `worker-read`, `worker-stop`
- 나중: Task 의존 관계(DAG), decision gate, 원격 서버·SSH, bot, 종료된 worker 재개

## 그 밖의 기능

- 나중: 예약 실행, 화면 분할, 원격 실행
- 제외: Bots, 모바일 앱, 플러그인, 내장 브라우저, Design Mode, Computer Use, 에뮬레이터, 음성 입력
- GitHub 이슈 본문은 외부 입력이므로 지시가 아닌 참고 자료로 에이전트에 전달한다

## 참고 자료

이 PC에 받아 둔 Orca clone (읽기 전용으로 참고)

- `src/main/claude/hooks/claude-managed-hook-events.ts` : Claude hook 목록
- `src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts` : worker에게 주는 지시문

라이선스는 MIT(© 2026 Lovecast Inc.). 코드나 지시문을 상당 부분 가져오면 저작권 표시와 라이선스 문구를 포함한다.
