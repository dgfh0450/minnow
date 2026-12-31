<p align="center"><img src="app/icons/128x128.png" width="96" alt="minnow"></p>

<h1 align="center">minnow</h1>

<p align="center"><b>A lightweight Orca, rebuilt in Rust.</b><br>English | <a href="README.ko.md">한국어</a></p>

![minnow window with agents on the left, the Git graph in the middle, and files on the right](docs/images/screenshot.en.png)

Run several coding agents side by side, each in its own Git worktree, and switch between them in one window. Agents keep running in a background daemon after you close the window.

**Why "minnow"?** An orca is a huge whale. A minnow is a tiny, light fish. minnow keeps the parts of Orca we use most and aims to use far less memory.

## Agents

- Claude Code
- Codex (GPT)
- Antigravity CLI (Gemini)

Pick which ones to use, and their models, the first time you open the app.

## Install

**Windows** (64-bit, 10 or later): download `minnow-<version>-setup.exe` from [Releases](https://github.com/dgfh0450/minnow/releases) and run it. It isn't signed, so if Windows shows a warning, choose "More info → Run anyway".

**Mac** (Apple silicon, 11 or later): download `minnow-0.14.0-mac-arm64.pkg` from [Releases](https://github.com/dgfh0450/minnow/releases) and double-click it. It installs to `/Applications` and adds the `minnow` command. It isn't signed, so macOS may refuse to open it. Choose "Open Anyway" under Privacy & Security in System Settings, then open the installer again. If it still won't open, run this in Terminal before double-clicking, using the actual path and version of your file:

```sh
xattr -dr com.apple.quarantine ~/Downloads/minnow-0.14.0-mac-arm64.pkg
```

If the installed app is still blocked, run `xattr -dr com.apple.quarantine /Applications/minnow.app`.

You need Git and at least one agent, installed and signed in. GitHub issues and PRs also need `gh`.

## Build and run

Needs Rust and Node 26 LTS. You can manage the Node version with [nvm](https://github.com/coreybutler/nvm-windows).

```
nvm install 26
nvm use 26
npm ci
cargo build --release --workspace
target/release/minnow
```

## Shortcuts

`Ctrl+Shift` on Windows, `Cmd` on a Mac, plus:

| Key | Action |
|---|---|
| N | New workspace |
| T / E | New agent tab / terminal tab |
| J | Show or hide the auxiliary terminal |
| ↑ ↓ / 1-9 | Switch worktree |
| P / F | Open a file / search file contents |
| D / Y | Diff / Git graph |
| G | Tasks (GitHub issues and PRs) |
| O / I | Dashboard / activity |
| W | Close tab |

Press `?` at the bottom left for the full list.

## More

- [Guide](https://github.com/dgfh0450/minnow/blob/main/docs/guide.en.md): features, commands, settings, code structure
- [Changelog](CHANGELOG.en.md)

## Credits

minnow is inspired by [Orca](https://github.com/stablyai/orca) by Lovecast Inc. Its layout, colors, and many features follow Orca, which is released under the MIT License ([license](licenses/LICENSE-orca)). minnow is an independent project and isn't affiliated with Orca or Lovecast Inc.

All of minnow's own code was written by Claude, using Claude Code. The app icon was generated with Google Nano Banana 3.

## License

[MIT](LICENSE)
