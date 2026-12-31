<p align="center"><img src="app/icons/128x128.png" width="96" alt="minnow"></p>

<h1 align="center">minnow</h1>

<p align="center"><b>Rust로 새로 만든 가벼운 Orca.</b><br><a href="README.md">English</a> | 한국어</p>

![왼쪽에 에이전트, 가운데에 Git 그래프, 오른쪽에 파일이 있는 minnow 창](docs/images/screenshot.png)

여러 코딩 에이전트를 저마다의 Git worktree에서 함께 돌리고 한 창에서 전환한다. 창을 닫아도 에이전트는 백그라운드 데몬에서 계속 일한다.

**왜 minnow인가?** Orca는 커다란 범고래이고, minnow는 피라미처럼 작고 가벼운 물고기다. Orca에서 자주 쓰는 기능만 남기고 메모리를 훨씬 덜 쓰는 것이 목표다.

## 지원 에이전트

- Claude Code
- Codex (GPT)
- Antigravity CLI (Gemini)

처음 켤 때 쓸 에이전트와 모델을 고른다.

## 설치

**Windows** (64비트 10 이상): [릴리즈](https://github.com/dgfh0450/minnow/releases)에서 `minnow-<버전>-setup.exe`를 받아 실행한다. 서명이 없어 경고가 뜨면 "추가 정보 → 실행"을 누른다.

**Mac** (Apple silicon, macOS 11 이상): [릴리즈](https://github.com/dgfh0450/minnow/releases)에서 `minnow-0.14.3-mac-arm64.pkg`를 받아 더블클릭한다. `/Applications`에 설치되고 `minnow` 명령이 추가된다. 서명하지 않은 앱이라 macOS가 열기를 막을 수 있다. 시스템 설정의 "개인정보 보호 및 보안"에서 "그래도 열기"를 누른 뒤 설치 파일을 다시 연다. 그래도 안 열리면 더블클릭하기 전에 터미널에서 실행한다:

```sh
xattr -dr com.apple.quarantine ~/Downloads/minnow-0.14.3-mac-arm64.pkg
```

설치한 뒤에도 앱이 막히면 `xattr -dr com.apple.quarantine /Applications/minnow.app`을 실행한다.

Git과 에이전트가 하나 이상 설치되고 로그인돼 있어야 한다. GitHub 이슈와 PR을 쓰려면 `gh`도 필요하다.

## 빌드해서 시작

Rust와 Node 26 LTS가 필요하다. Node 버전은 [nvm](https://github.com/coreybutler/nvm-windows)으로 맞출 수 있다.

```
nvm install 26
nvm use 26
npm ci
cargo build --release --workspace
target/release/minnow
```

## 단축키

Windows는 `Ctrl+Shift`, Mac은 `Cmd`와 함께 누른다.

| 키 | 동작 |
|---|---|
| N | 새 작업 |
| T / E | 새 에이전트 탭 / 터미널 탭 |
| J | 보조 터미널 펴기·접기 |
| ↑ ↓ / 1-9 | worktree 전환 |
| P / F | 파일 열기 / 파일 내용 검색 |
| D / Y | diff / Git 그래프 |
| G | 작업 (GitHub 이슈와 PR) |
| O / I | 대시보드 / 활동 |
| W | 탭 닫기 |

왼쪽 아래 `?`에 전체 목록이 있다.

## 더 보기

- [안내서](https://github.com/dgfh0450/minnow/blob/main/docs/guide.md): 기능, 명령, 설정, 코드 구조
- [변경 사항](CHANGELOG.md)

## 출처

minnow는 Lovecast Inc.의 [Orca](https://github.com/stablyai/orca)에서 착안했다. 화면 배치와 색, 많은 기능이 Orca를 따른다. Orca는 MIT 라이선스다([전문](licenses/LICENSE-orca)). minnow는 독립된 프로젝트이며 Orca나 Lovecast Inc.와 관계가 없다.

minnow의 모든 코드는 Claude가 Claude Code로 작성했다. 앱 아이콘은 Google Nano Banana 3로 만들었다.

## 라이선스

[MIT](LICENSE)
