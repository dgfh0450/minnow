# minnow 안내서

한국어 | [English](guide.en.md)

[README](../README.ko.md)에서 줄인 자세한 설명이다.

## 설치

**Windows** (64비트 10 이상): [릴리즈](https://github.com/dgfh0450/minnow/releases)에서 `minnow-<버전>-setup.exe`를 받아 실행한다. 관리자 권한 없이 `%LOCALAPPDATA%\Programs\minnow`에 깔리고 시작 메뉴에 등록된다. 새 버전은 그대로 덮어 설치하면 되고, 실행 중인 Claude는 끝나지 않는다. 설치한 뒤 창을 다시 열면 데몬도 새 버전으로 바꾼다. 실행 중인 탭이 없으면 바로 바꾸고, 있으면 "지금 바꾸기"와 "일이 끝나면 바꾸기" 중에 고르게 한다. 에이전트는 바꾼 뒤 이어서 연다. 제거는 Windows 설정의 앱 목록에서 하며, 설정과 기록(`~/.minnow`)은 남는다. 설치하지 않고 쓰려면 zip을 푼다.

**Mac**: `scripts/bundle-mac.sh`가 만든 dmg를 열어 `minnow.app`을 응용 프로그램 폴더로 옮긴다.

새 버전이 나오면 창 아래쪽에 표시되고, 누르면 바뀐 내용을 본 뒤 업데이트할 수 있다. Windows에서 설치 파일로 깐 경우에는 바로 설치하고, 그 밖에는 내려받는 페이지를 연다. 확인은 설정의 "일반"에서 끈다.

서명하지 않은 앱이라 처음 켤 때 경고가 나온다. Windows는 "추가 정보 → 실행", Mac은 시스템 설정의 "개인정보 보호 및 보안"에서 "그래도 열기"를 누른다. 그래도 안 열리면 터미널에서 `xattr -dr com.apple.quarantine /Applications/minnow.app`을 실행한다. Git과 쓸 에이전트(Claude Code, Codex, Antigravity CLI 중 하나 이상)가 설치되고 로그인되어 있어야 하고, GitHub 기능에는 `gh`가 필요하다.

## 언어

한국어와 영어로 쓸 수 있다. PC의 언어를 따르고, 한국어가 아니면 영어로 나온다. Windows 설치 파일의 언어 창, 설정의 "일반", `minnow lang ko|en|system`에서 바꾼다.

## 빌드해서 시작

```
npm ci                              # 처음 한 번. Node 26 LTS
cargo build --release --workspace   # target/release/minnow, minnow-app
minnow                              # 창을 연다. 데몬은 필요할 때 자동으로 뜬다
```

Node 26 LTS가 필요하고 Zig는 필요 없다. Node는 창 코드(`app/web/*.ts`)를 검사하고 JavaScript로 바꾸는 데만 쓰며, 설치해서 쓰는 사람에게는 필요 없다. 버전은 `.nvmrc`에 적혀 있다. nvm이 있으면 `nvm install 26`, `nvm use 26`으로 맞춘다. 형식이 맞지 않으면 `cargo build`가 멈춘다. 빌드할 때 libghostty-vt 공식 사전 빌드를 내려받는다. Windows는 WebView2가 있어야 한다 (Windows 11에는 들어 있다).
옮길 때는 `minnow`와 `minnow-app`을 같은 폴더에 둔다. Windows는 `conpty.dll`, `OpenConsole.exe`도 함께 옮긴다.
뒤의 두 파일이 없으면 터미널 안의 이미지만 보이지 않는다.

배포 파일은 Windows에서 `python scripts/build-release.py`로 빌드한 뒤 `python scripts/package-windows.py`(NSIS 필요), Mac에서 `scripts/bundle-mac.sh`로 만든다. `dist`에 생긴다. 앱이 새 버전을 찾으려면 `python scripts/sign-update.py`가 만든 `update.json`도 릴리즈에 함께 올려야 한다 (서명 키 필요).

Mac은 `scripts/bundle-mac.sh`로 `target/release/minnow.app`을 만들어 연다. macOS 알림은 이렇게 묶고 서명한 앱에서만 나온다 (개발자 인증서가 없어도 된다).

실행 파일을 다시 빌드하기 전에는 `minnow shutdown`으로 데몬을 끈다 (Windows는 실행 중인 파일을 덮어쓸 수 없다).

## 화면

왼쪽은 프로젝트별 worktree, 가운데는 탭(Claude, 터미널, 연 파일)과 그 worktree의 보조 터미널, 오른쪽은 파일과 변경 목록이다.
경계를 끌어 폭과 높이를 바꾼다. worktree와 탭은 오른쪽 클릭에 나머지 기능이 있다. 창을 닫아도 에이전트는 계속 실행된다.

단축키는 Windows에서 `Ctrl+Shift`, Mac에서 `Cmd`와 함께 누른다. 왼쪽 아래 `?`에 전체 목록이 있다.

| 키 | 하는 일 | 키 | 하는 일 |
|---|---|---|---|
| N | 새 작업 | B / L | 왼쪽 목록 / 오른쪽 패널 |
| T / E | Claude 탭 / 터미널 탭 | D | diff. 줄을 눌러 메모를 달아 보낸다 |
| W | 탭 닫기 | O / I | 대시보드 / 활동 |
| J / U | 보조 터미널 열기·접기 / 이동 | ↑ ↓ / 1-9 | worktree 전환 |
| H | 에이전트 세션 기록 | K | 워크스페이스 검색 |
| P | 파일 빨리 열기 | F | 파일 내용 검색 |
| G | 작업 (GitHub 이슈와 PR) | R / M | PR 확인 / 메모 |
| Y | Git 그래프 | S | 터미널에서 찾기 (파일을 보고 있으면 파일에서. Mac은 파일 저장이 먼저) |

`Ctrl` + `+` `-` `0`(Mac은 `⌘`)은 크기를 바꾼다. 터미널이나 편집기에서는 글자, 그 밖에서는 화면 전체다. 터미널 밖에서는 `Ctrl+P`로도 파일 빨리 열기가 뜬다. `Ctrl+,`(Mac은 `⌘,`)는 설정, `Ctrl+Tab`은 탭 전환, `Shift+Enter`는 줄바꿈이다. 파일을 끌어다 놓으면 경로가 들어간다.

새 작업 창의 이름 칸에 이름, 이슈·PR 번호, 검색어, GitHub 주소, 브랜치를 넣으면 후보가 나오고, 고르면 바로 만들어진다 (`Shift`+클릭은 고르기만).
`gh`는 이 칸에 입력했을 때와 GitHub 탭을 눌렀을 때, 그리고 작업 화면에서만 부른다. 다른 저장소(fork)에서 온 PR은 파일 복사와 셋업 스크립트를 건너뛴다.

작업 화면(`G`)은 여러 프로젝트의 이슈와 PR을 모아 보여 준다. 맨 위에서 프로젝트를 고르고, 필터에서 상태, 사전 설정, 라벨을 고른다. "시작"을 누르면 바로 worktree와 Claude가 만들어지고, 이미 만든 것은 "열기"로 바뀐다. 여러 개를 골라 한꺼번에 만들 수도 있다.
`gh`는 화면을 열 때, 조건을 바꾸거나 본문을 열 때, 새로 고칠 때만 부른다. 5분 안에는 받은 목록을 다시 쓴다.

Claude가 확인이나 답을 기다리거나, 일을 마치거나, 실패하면 데스크톱 알림이 뜬다 (Windows 알림, macOS 알림 센터). 누르면 그 탭이 열린다. 보고 있는 worktree의 일과 다른 에이전트가 맡긴 worker의 완료는 알리지 않는다. 설정에서 종류와 소리를 고르고 시험할 수 있다. 창을 최소화해도 오지만 닫으면 오지 않는다.

종을 누르면 왼쪽 패널에 활동이 나온다. 확인이 필요하거나 끝난 에이전트와 받은 메시지를 보고, 질문에는 그 자리에서 답한다. 확인한 것은 목록에서 사라지고, 설정의 "알림"에서 끌 수 있다.

프로젝트는 왼쪽 목록 위의 단추로 추가한다. 내 PC의 폴더를 고르거나 Git 주소로 복제한다. 추가하면 원래 폴더가 기본 작업 공간으로 뜨고, 지금 열린 브랜치에서 바로 에이전트나 터미널을 열 수 있다. 저장소가 아닌 폴더도 열 수 있지만 worktree 같은 Git 기능은 쓸 수 없다. 저장소에 Orca 등에서 만든 worktree가 이미 있으면 가져올 것을 고를 수 있다. 이미 추가한 프로젝트는 우클릭 메뉴의 "기존 worktree 가져오기"를 쓴다.

아래 상태 줄의 메모리와 포트를 누르면 worktree별로 나온다. 메모리는 창이 보일 때만 10초마다, 포트는 목록을 연 동안에만 조회한다.

왼쪽 목록 위의 옵션 단추에서 묶기, 정렬, 카드 모양, 필터를 고른다. 프로젝트는 끌어서 순서를 바꾸고, 메뉴에서 숨긴다. 프로젝트가 많으면 그룹으로 모은다. 프로젝트 추가 단추의 "새 그룹"에서 만들고, 프로젝트를 그룹 이름으로 끌거나 메뉴의 "그룹으로 이동"으로 넣고 뺀다. 그룹은 프로젝트별로 묶을 때만 보인다.
오른쪽 패널의 "기록"은 Claude Code가 남긴 대화(`~/.claude/projects`)를 찾고 이어서 여는 곳이다.

Git 그래프(`Y`, worktree 카드의 그래프 버튼, 또는 "변경" 패널의 "그래프")는 브랜치가 갈라지고 합쳐진 모습을 보여 준다. 필터에서 현재 브랜치, 모든 브랜치, 고른 브랜치를 정한다. 커밋을 누르면 바뀐 파일이, 파일을 누르면 diff가 열린다. worktree에 열린 브랜치에는 에이전트 상태가 보이고, 누르면 그 worktree로 간다. 보기만 하며 저장소를 고치지 않는다.

"변경" 패널은 목록이나 폴더 계층으로 보고, 충돌, 커밋 전, 커밋함으로 나뉜다. 충돌은 "에이전트에게 맡기기"로 그 worktree의 에이전트에게 해결을 시킨다. 파일이 여섯 개 이상이면 이름으로 거를 수 있다. 파일이나 폴더에 마우스를 올리면 나오는 단추로 커밋하지 않은 변경을 버린다. 고친 파일은 마지막 커밋의 내용으로 돌아가고 새 파일은 없어지며, 버린 내용은 휴지통에 남는다. 이미 커밋한 것, 충돌 중인 파일, 다른 Git 저장소가 든 폴더는 건드리지 않는다.

프로젝트 밖의 파일은 위쪽 `+`의 "파일 열기…"로 연다. 빨리 열기에 전체 경로를 넣거나, 파일을 탭 줄에 끌어다 놓아도 된다.

파일 목록을 오른쪽 클릭하면 새 파일, 새 폴더, 이름 바꾸기, 복제, 삭제(휴지통), 경로 복사, 터미널에서 열기, 폴더에서 찾기가 있다.
터미널에 나온 `src/a.ts:42`나 웹 주소는 누르면 열린다. 파일은 위쪽 탭으로 열린다. Claude Code처럼 마우스를 직접 쓰는 화면에서 웹 주소는 `Ctrl`(Mac은 `⌘`)+클릭이다.

파일을 누르면 편집기로 열린다. `Ctrl+S`(Mac은 `⌘S`)로 저장하고, 찾기 같은 단축키는 VS Code와 같다. `Ctrl+F`는 미리보기와 diff에서도 된다. Markdown, SVG, Mermaid(`.mmd`)는 미리보기로 열리고 "소스"를 눌러 고친다. 그림은 그대로 보인다. 10MB가 넘거나 글이 아닌 파일은 뷰어에 안내가 나오고, UTF-8이 아닌 파일은 읽기만 한다.

CSV, TSV와 엑셀(`xlsx`, `xlsm`, `xlsb`, `xls`), `ods`는 표로 열린다. 보기 전용이며 값만 나온다(셀 색, 병합, 표시 형식, 차트는 빠진다). 2만 행, 256열까지 읽는다.

위쪽 탭을 우클릭해 "모든 곳에 고정"을 고르면 파일이든 터미널이든 어느 worktree에서나 탭 줄 맨 왼쪽(지구본 표시)에 보인다. 같은 메뉴에서 이 worktree에만 고정(핀 표시), 색상, 탭 ID 복사, 다른 탭 모두 닫기를, 왼쪽 worktree를 우클릭하면 위에 고정, 읽음 표시, 알림 끄기, 이름·브랜치·경로 복사를 할 수 있다.
설정의 "편집기"에서 "저장할 때 자동 정리"를 켜면(기본 꺼짐) 저장하기 전에 `.rs`는 `rustfmt`, 나머지는 그 프로젝트의 `node_modules`에 설치된 Prettier로 정리한다(`node` 필요). 도구가 없으면 그대로 저장하고, 실패하면 알린 뒤 그대로 저장한다.
연 파일이 디스크에서 바뀌면 새 내용으로 바꾸고, 저장하지 않은 내용이 있으면 바꾸지 않고 알린다.

테마는 설정의 "모양"에서 시스템, 다크, 라이트 중에 고른다. 터미널 안의 프로그램에도 알리므로 Claude Code의 테마가 `auto`면 함께 바뀐다.

"worktree 정리"는 대시보드와 워크스페이스 옵션에서 연다. 병합됐거나 오래 안 쓴 worktree를 용량과 함께 보고 골라서 지운다. 잃는 것이 있으면 따로 묻고, `gh`는 부르지 않는다.

## 에이전트

처음 켜면 PC에 깔린 에이전트를 찾아 쓸 것과 기본을 고르게 한다. 나중에는 설정의 "에이전트"에서 켜고 끄고, 기본 모델과 추가 인자를 정한다. 에이전트마다 쓸 모델을 여러 개 골라 둘 수 있다.

위쪽 탭의 `+`, 왼쪽 카드의 `+`, 카드의 우클릭 메뉴에서 에이전트를 골라 연다. 골라 둔 모델은 메뉴에 바로 나오고, `›`를 누르면 모든 모델이 나온다. 새 작업 창에서도 에이전트와 모델을 고른다.

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| 상태 표시, 알림, 지시와 메시지 전달, 이어서 열기 | 됨 | 됨 | 됨 |
| 모델 고르기 | 됨 | 됨 | 됨 |
| 에이전트끼리 일을 나누는 명령 안내 | 됨 | 됨 | 직접 `minnow guide`를 읽으라고 시켜야 함 |
| 대화 기록 검색, MCP·플러그인 고르기 | 됨 | 안 됨 | 안 됨 |

Codex와 Antigravity는 터미널로 보내는 상태 신호(OSC 7501)를 읽으므로, 이 신호를 보내는 버전이어야 한다. 처음 여는 폴더의 신뢰 확인은 직접 답해야 하고, 그 전에는 지시를 보내지 않는다. 같은 폴더에 같은 에이전트를 여러 개 열면 어느 대화인지 확실할 때만 "이어서 열기"가 나온다. 각 프로그램의 전역 설정은 고치지 않는다.

이름 짓기는 Claude가 하므로, Claude를 쓰지 않으면 새 worktree에 임시 이름이 붙는다.

## 명령

| 명령 | 하는 일 |
|---|---|
| `minnow new ["지시"]` | 현재 폴더에서 에이전트 시작 |
| `minnow new -w ["지시"]` | 새 worktree에서 시작. 이름과 브랜치는 지시를 보고 정한다 |
| `minnow new --branch b` / `--issue 12` | 브랜치를 직접 정해서 / GitHub 이슈로 새 worktree |
| `minnow new --agent codex --model <모델>` | 에이전트와 모델을 골라서. `worker-start`에도 쓴다 |
| `minnow agents` | 깔린 에이전트와 고를 수 있는 모델 |
| `minnow ls` / `worker-read <id>` | 목록 / 상태와 화면 |
| `minnow send <id> "..."` | 메시지. 대기 중이 되면 전달 |
| `minnow worker-start [-w] "작업"` | 작업을 맡기고 완료 보고를 받음 |
| `minnow ask` / `reply <번호>` / `worker-done` | worker의 질문 / 답 / 보고 |
| `minnow inbox` | 나에게 온 질문, 보고, 알림 |
| `minnow recover` | 데몬이 꺼질 때 열려 있던 Claude를 모두 이어서 연다 |
| `minnow resume` / `worker-stop` / `rm` / `sleep` | 이어 열기 / 중지 / 목록에서 삭제 / 재우기 |
| `minnow worktree ls` / `memo` / `rename` / `rm` | worktree 목록 / 메모 / 표시 이름 / 삭제 |
| `minnow project [--worktrees 폴더] [--setup 스크립트] [--setup-when run\|ask\|skip] [--setup-wait on\|off] [--copy .env]` | 저장소별 설정 |
| `minnow pr [worktree] [--send-ci <id>]` | PR 확인 / 실패한 CI를 에이전트에 전달 |
| `minnow run -- <빌드 명령>` | 동시에 도는 수를 제한해서 실행 |
| `minnow ports` | 탭에서 띄운 서버가 연 포트 |
| `minnow lang [system\|ko\|en]` | 표시 언어 |
| `minnow config [키 값]` / `mem` / `shutdown [--force]` | 설정 / 메모리 / 데몬 종료 |

Codex처럼 명령을 샌드박스에서 돌리는 에이전트는 데몬에 접속하지 못한다. `ask`와 `worker-done`은 파일로 남기고, 턴이 끝나면 데몬이 읽어 전달한다. 다른 명령은 샌드박스 밖에서만 된다.

에이전트에게 "worker로 나눠서 해 줘"라고 하면 스스로 `minnow guide`를 읽고 위 명령을 쓴다.

## worktree

- 위치는 저장소마다 처음 만들 때 묻는다. 기본값은 저장소 옆 `<저장소>-worktrees`이고, 저장소 안쪽은 막는다.
- 만들 때: 파일 복사(`--copy`) → 셋업 스크립트 순서로 실행한다. `npm ci` 같은 설치 명령도 셋업 스크립트에 적는다. 알아서 설치하지 않는다.
- 셋업 스크립트는 프로젝트 설정에 적는다. 여러 줄을 적을 수 있고, 한 줄이라도 실패하면 거기서 멈춘다. "셋업" 탭에서 돌며 성공하면 탭이 닫히고, 실패하면 출력이 남아 고쳐서 다시 실행할 수 있다.
  - Windows는 cmd, Mac은 sh 문법이다. 첫 줄을 `#!/usr/bin/env bash`로 시작하면 bash(Windows는 Git Bash)로 돌린다.
  - 쓸 수 있는 변수: `MINNOW_ROOT`(원래 저장소 폴더), `MINNOW_WORKTREE`(새 worktree 폴더), `MINNOW_WORKSPACE_NAME`(폴더 이름)
  - Claude에게 만들어 달라고 해도 된다. 에이전트는 `minnow project`로 제안만 하고, 왼쪽 목록이나 활동에서 "확인하기"를 눌러 적용해야 바뀐다. 샌드박스에서 도는 Codex와 Antigravity는 제안하지 못할 수 있다.
  - 실행 시기는 항상 실행(기본), 매번 묻기, 건너뛰기 중에 고른다. 새 작업 창에서 바꿀 수 있고, 명령에서는 `--setup`, `--skip-setup`을 쓴다.
  - 기본은 에이전트를 바로 시작하고 스크립트는 옆 탭에서 함께 돈다. "셋업 스크립트가 끝난 뒤 에이전트 시작"을 켜면 끝날 때까지 기다린다.
- 지울 때 폴더 전체를 지우고 브랜치는 남긴다. 미커밋 변경, 추적되지 않는 파일, 병합 안 된 커밋, 복사한 뒤 고친 파일,
  일하는 중인 에이전트가 있으면 멈추고 확인받는다. 링크는 링크만 지운다.
- 그 밖에 `.gitignore`에 걸린 파일은 경고 없이 함께 지워진다.

## 설정

창의 설정 페이지나 `minnow config`로 바꾼다. 아래는 명령에서 쓰는 이름이다.

| 키 | 기본값 | 뜻 |
|---|---|---|
| `default-agent` | claude | 새 탭과 새 작업에서 먼저 쓸 에이전트. `claude`, `codex`, `antigravity` |
| `claude` `codex` `antigravity` | on | 쓸지 여부. 뒤에 `-model`(기본 모델), `-models`(메뉴에 둘 모델, 쉼표로 나눔), `-args`(추가 인자), `-command`(프로그램 대신 실행할 명령, 예: `ccc`)를 붙여 정한다 |
| `max-builds` | 2 | `minnow run`이 동시에 도는 수. 0이면 제한 없음 |
| `image-mb` | 10 | 에이전트마다 보관할 이미지. 0이면 끔 |
| `scrollback-mb` | 2 | 터미널마다 보관할 지난 출력(1~100). 새로 여는 탭부터 |
| `keep-awake` | off | Claude가 일하는 동안 PC가 잠들지 않게 한다. 화면은 꺼질 수 있다 |
| `restore-sessions` | off | 데몬이 켜질 때 지난번에 열려 있던 Claude를 이어서 연다. 꺼 두면 왼쪽 목록에서 묻는다 |
| `mcp` | all | `none` 또는 MCP 설정 파일 경로. `new --mcp`로 에이전트마다 지정 |
| `plugins` | all | `none` 또는 쉼표로 나눈 이름. `new --plugins`로 에이전트마다 지정 |
| `shell` | OS 기본값 | 터미널 탭의 셸. Windows PowerShell은 하나에 약 80MB, `cmd`는 약 8MB |
| `max-running` | 0 | 동시에 띄울 에이전트 수. 0이면 제한 없음 |
| `sleep-minutes` | 0 | 이만큼 쉬면 프로세스를 끝내고, 메시지가 오면 이어서 연다. 0이면 재우지 않음 |
| `check-merged` `check-ci` `check-review` `check-conflict` | off | PR 자동 확인(5분). 모두 off면 `gh`를 스스로 부르지 않는다 |

빌드 제한은 에이전트에게 `minnow run`을 쓰라고 알려 주는 방식이라, 에이전트가 직접 돌린 빌드는 세지 않는다.

## 구조

- `daemon.rs` PTY, 탭, 메시지함, 대기열
- `status.rs` 상태 감지, `term.rs` 터미널 해석(libghostty-vt를 쓰는 유일한 곳)
- `proto.rs` 통신 형식, `panel.rs` 파일 트리, 변경 목록, 파일 열기와 저장
- `app/src/main.rs` 창과 데몬을 잇는 코드, `app/web/term.ts` 터미널 그리기와 입력, `app/web/editor.ts` 파일 편집기(`app/ui/vendor/monaco`), `app/web/sheet.ts`와 `src/sheet.rs` 표 뷰어, `app/web/side.ts` 왼쪽 목록, `app/web/newwork.ts` 새 작업 창, `app/web/viewer.ts` 미리보기와 안내(`app/ui/vendor/markdown`), `app/web/history.ts` 세션 기록, `app/web/files.ts` 파일 메뉴·빨리 열기·내용 검색·아이콘(`app/ui/vendor/material-icons`), `app/web/tasks.ts` 작업 화면, `app/web/app.ts` 나머지 화면
- `git.rs` worktree와 diff, `workspace.rs` 이름 짓기·준비·삭제 확인, `github.rs` PR과 이슈
- `files.rs` 파일 목록, 내용 검색(`git grep`), 만들기·이름 바꾸기·지우기
- `usage.rs` 탭별 메모리와 포트, `project.rs` 고른 폴더 살피기와 복제
- `app/web/settings.ts` 설정 페이지, `activity.ts` 활동 패널, `project.ts` 프로젝트 추가, `usage.ts` 메모리와 포트 목록
- `outbox.rs` 샌드박스 안의 에이전트가 남긴 질문과 보고
- `agents.rs`와 `app/web/agents.ts` 에이전트 찾기, 모델 목록, 실행 인자, 고르는 화면
- `sessions.rs` Claude 대화 기록 읽기와 검색, 탭 제목
- `lang.rs`와 `app/web/lang.ts` 표시 언어, `locales/` 번역
- `app/web/api.d.ts` Rust 형식에서 자동으로 만든 선언. `UPDATE_API=1 cargo test -p minnow-app api`로 다시 만든다. `app/web/types.d.ts` 창에서만 쓰는 형식
- `platform.rs` OS별 코드, `vendor/conpty` Microsoft의 새 ConPTY (MIT)
- `spikes/` 1단계 검증 프로그램, `spikes/gui/cdp.py` GUI 조작·캡처 도구, `spikes/tui` 예전 TUI (빌드하지 않음)

상태와 설정은 `~/.minnow`에 있다 (`MINNOW_HOME`으로 변경). 에이전트의 전역 설정은 고치지 않는다.

### 번역

코드에는 한국어를 적고, `locales/en.json`이 한국어 문구마다 영어를 갖고 있다. 긴 글은 `@이름`으로 적고 `locales/ko.json`과 `locales/en.json`에 둔다. Windows 설치 화면은 `locales/setup.json`을 쓴다.
문구를 고친 뒤에는 `python scripts/check-locales.py`를 돌린다. 빠진 번역, 안 쓰는 번역, 자리표시가 다른 번역을 찾는다.
문서도 두 언어로 둔다: `README.md`(영어)와 `README.ko.md`(한국어), `CHANGELOG.en.md`(영어)와 `CHANGELOG.md`(한국어).

## 앱 아이콘

앱 아이콘은 AI가 만든 이미지다. Google의 이미지 생성 모델 나노바나나 3(Nano Banana 3)로 만들었고(2026-12-30), 모양과 색을 고치지 않고 쓴다.
원본은 `assets/icon/icon.svg`이고, `python assets/icon/build.py`로 `app/icons`의 `.ico`, `.icns`, PNG를 다시 만든다. 자세한 출처는 `assets/icon/README.md`에 있다.

## 1단계 검증 결과 (2026-12-29, Windows 11, Claude Code 2.1.358)

- hook으로 세션 ID, 작업 중, 대기 중, 승인 필요를 감지한다.
- **Esc로 중단하거나 승인을 거절하면 hook이 오지 않는다.** 터미널 제목(`✳` 대기, `◐`/`◑` 작업)과
  화면 아래의 "esc to cancel"로 보완한다. Claude Code가 이 표시를 바꾸면 `status.rs`를 고쳐야 한다.
- 여러 줄 한글과 이모지가 그대로 전달된다. 단, 붙여넣기만 하면 Claude Code가 `<pasted_content>`로 감싸므로
  머리말 한 줄을 타이핑한 뒤 본문을 붙여넣는다.
- `ORCA_*`를 넘기지 않으면 전역 Orca hook은 실행되지만 아무 일도 하지 않는다.
- ConPTY는 `ESC[6n`에 답하지 않으면 멈춘다. 데몬이 답한다.
- 신뢰 확인은 git 저장소 단위로 묻는다. worktree에서는 원래 저장소를 신뢰할지 묻는다.
  minnow는 수락하지 않고 "확인 필요"로 표시한다.
- `Stop` hook의 `background_tasks`와 `session_crons`로 재워도 되는지 판단한다.
- libghostty-vt는 Windows MSVC에서 Zig 없이 빌드된다. Mac용은 타입 검사만 했다.
- Windows에 든 ConPTY는 Kitty 이미지 데이터를 버린다. 새 ConPTY를 함께 두면 통과한다.
- `PermissionRequest`에 답하는 다른 전역 hook이 있으면 minnow의 승인 창에서도 그 hook이 먼저 허용할 수 있다.
- 메모리(Windows, RSS): 에이전트 하나 약 310MB, 데몬 약 15MB.
- 창(Windows, WebView2 포함 7개 프로세스): RSS 합계 약 390MB, 전용 메모리 약 83MB. 같은 때 잰 Orca는 1,487MB와 569MB.
- 편집기(Monaco)는 파일을 처음 열 때 불러온다. 그때 전용 메모리가 약 45MB 늘고, 파일을 닫아도 창을 닫을 때까지 돌아오지 않는다.
- GUI와 알림은 Mac에서 아직 빌드해 보지 않았다 (타입 검사만 통과).
