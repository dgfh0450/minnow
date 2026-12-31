# minnow guide

[한국어](guide.md) | English

The details behind the [README](../README.md).

## Install

**Windows** (64-bit, 10 or later): download `minnow-<version>-setup.exe` from [Releases](https://github.com/dgfh0450/minnow/releases) and run it. It installs to `%LOCALAPPDATA%\Programs\minnow` without administrator rights and adds a Start menu entry. To update, install the new version over the old one. Running Claude sessions don't end. Open the window again afterwards and the daemon moves to the new version. If no tabs are running it switches right away. Otherwise it asks whether to switch now or when work finishes. Agents are resumed after the switch. Remove it from the app list in Windows Settings. Your settings and history (`~/.minnow`) are kept. To use it without installing, unpack the zip.

**Mac**: open the dmg made by `scripts/bundle-mac.sh` and move `minnow.app` to the Applications folder.

When a new version is out, it's shown at the bottom of the window. Select it to see what changed and update. A copy installed with the Windows installer updates in place; otherwise the download page opens. You can turn the check off in Settings under General.

The app isn't signed, so a warning appears the first time you open it. On Windows choose "More info → Run anyway". On a Mac choose "Open Anyway" under "Privacy & Security" in System Settings. If it still won't open, run `xattr -dr com.apple.quarantine /Applications/minnow.app` in Terminal. Git and at least one agent (Claude Code, Codex, or the Antigravity CLI) must be installed and signed in, and the GitHub features need `gh`.

## Language

The app is available in Korean and English. It follows the language of your computer and uses English if that isn't Korean. You can pick a language in the Windows installer, in "General" in Settings, or with `minnow lang ko|en|system`.

## Build and run

```
npm ci                              # once. Node 26 LTS
cargo build --release --workspace   # target/release/minnow, minnow-app
minnow                              # opens the window, the daemon starts when needed
```

You need Node 26 LTS but not Zig. Node is only used to check the window code (`app/web/*.ts`) and compile it to JavaScript, so people who install minnow don't need it. The version is in `.nvmrc`; with nvm, run `nvm install 26` and `nvm use 26`. `cargo build` stops if the types don't match. The build downloads the official prebuilt libghostty-vt. Windows needs WebView2 (included in Windows 11).
If you move the programs, keep `minnow` and `minnow-app` in the same folder. On Windows, move `conpty.dll` and `OpenConsole.exe` with them.
Without those two files, everything works except images inside the terminal.

To make the distribution files, build with `python scripts/build-release.py` and run `python scripts/package-windows.py` on Windows (needs NSIS) or `scripts/bundle-mac.sh` on a Mac. They are written to `dist`. For the app to find a new version, also upload the `update.json` made by `python scripts/sign-update.py` to the release (needs the signing key).

On a Mac, build `target/release/minnow.app` with `scripts/bundle-mac.sh` and open that. macOS notifications only appear for an app that is bundled and signed this way (no developer certificate is needed).

Before rebuilding the programs, stop the daemon with `minnow shutdown` (Windows can't overwrite a running program).

## The window

The left side lists worktrees by project. The middle has tabs (Claude, terminals, open files) and the worktree's auxiliary terminal. The right side shows files and changes.
Drag the borders to resize. Right-click a worktree or tab for more actions. Agents keep running when you close the window.

Shortcuts use `Ctrl+Shift` on Windows and `Cmd` on a Mac. The `?` at the bottom left shows the full list.

| Key | Action | Key | Action |
|---|---|---|---|
| N | New workspace | B / L | Left sidebar / right panel |
| T / E | Claude tab / terminal tab | D | Diff. Click a line to add a note and send it |
| W | Close tab | O / I | Dashboard / activity |
| J / U | Open or collapse / move to the auxiliary terminal | ↑ ↓ / 1-9 | Switch worktree |
| H | Agent session history | K | Search workspaces |
| P | Quick open file | F | Search file contents |
| G | Tasks (GitHub issues and PRs) | R / M | Check PR / note |
| Y | Git graph | S | Find in terminal (or in the file you are viewing. On a Mac, saving the file comes first) |

`Ctrl` (`⌘` on Mac) with `+`, `-`, or `0` changes size: the text in the terminal or editor, and the whole interface elsewhere. Outside the terminal, `Ctrl+P` also opens quick open. `Ctrl+,` (`⌘,` on a Mac) opens Settings, `Ctrl+Tab` switches tabs, and `Shift+Enter` adds a new line. Drop a file on the window to insert its path.

In the new workspace dialog, type a name, an issue or PR number, a search term, a GitHub address, or a branch into the name field to see matches. Picking one creates the workspace right away (`Shift`+click only selects it).
`gh` is called only when you type in this field, choose the GitHub tab, or use the Tasks page. For a PR from another repository (a fork), copying files, installing, and the setup script are skipped.

The Tasks page (`G`) collects issues and PRs from several projects. Pick projects at the top, and filter by status, preset, or label. "Start" creates a worktree and Claude right away, and items you already started show "Open" instead. You can also select several and create them together.
`gh` is called only when you open the page, change a filter, open an item, or refresh. Within 5 minutes the loaded list is reused.

A desktop notification appears when Claude waits for approval or an answer, finishes, or fails (Windows notifications, macOS Notification Center). Click it to open the tab. You aren't notified about the worktree you are viewing or about workers started by another agent. Choose the kinds and the sound in Settings, where you can also send a test. Notifications arrive when the window is minimized, but not when it is closed.

The bell shows Activity in the left sidebar: agents that need attention or have finished, and messages you received. You can answer questions right there. Items you've checked disappear from the list. You can turn this off in Settings under Notifications.

Add projects with the button above the left list. Pick a folder on your computer or clone a Git address. Its original folder then appears as the default workspace, where you can open an agent or terminal on the branch that is checked out. You can open a folder that isn't a repository, but Git features such as worktrees don't work there. If the repository already has worktrees, for example from Orca, you can choose which ones to import. For a project you already added, right-click it and choose "Import existing worktrees".

Click memory or ports in the status bar to see them by worktree. Memory is measured every 10 seconds only while the window is visible, and ports only while the list is open.

The options button above the left list controls grouping, sorting, card layout, and filters. Drag projects to reorder them, and hide them from their menu. If you have many projects, collect them into groups. Create one with "New group" from the add project button. To move a project in or out, drag it onto the group name or use "Move to group" in its menu. Groups appear only when the list is grouped by project.
"History" in the right panel finds and resumes the conversations Claude Code keeps in `~/.claude/projects`.

The Git graph (`Y`, the graph button on a worktree card, or "Graph" in the "Changes" panel) shows how branches split and merge. Use the filter to show the current branch, all branches, or selected branches. Click a commit to see its files, and a file to see its diff. Branches open in a worktree show the agent's status, and clicking one takes you there. The graph is view-only and never changes the repository.

The "Changes" panel shows a flat list or a folder tree, split into Conflicts, Uncommitted, and Committed. "Ask agent to resolve" sends the conflicts to an agent in that worktree. With six or more files, you can filter by name. Point at a file or folder and use its button to discard uncommitted changes. Edited files go back to the last commit and new files are removed, and what you discard stays in the trash. Commits, files with conflicts, and folders that hold another Git repository are left alone.

To open a file outside your projects, choose "Open file…" from the `+` at the top. You can also enter a full path in quick open or drop the file on the tab bar.

Right-click the file list for new file, new folder, rename, duplicate, delete (to the trash), copy path, open in terminal, and find in folder.
Click `src/a.ts:42` or a web address in the terminal to open it. Files open in a tab at the top. In programs that use the mouse themselves, such as Claude Code, use `Ctrl`+click (`⌘`+click on a Mac) for web addresses.

Clicking a file opens it in the editor. Save with `Ctrl+S` (`⌘S` on a Mac). Shortcuts such as find work as in VS Code. `Ctrl+F` also works in previews and diffs. Markdown, SVG, and Mermaid (`.mmd`) files open as a preview, and "Source" lets you edit them. Images are shown as they are. Files over 10MB and files that aren't text show an explanation, and files that aren't UTF-8 are read-only.

CSV, TSV, Excel (`xlsx`, `xlsm`, `xlsb`, `xls`), and `ods` files open as tables. They are view-only and show values only (no cell colors, merged cells, number formats, or charts). Up to 20,000 rows and 256 columns are read.

Right-click a tab at the top and choose "Pin everywhere" to keep a file or terminal at the far left of the tab bar in every worktree, marked with a globe. The same menu pins a tab in this worktree only (marked with a pin), sets a color, copies the tab ID, and closes all other tabs. Right-click a worktree on the left to pin it to the top, mark it as read, mute it, or copy its name, branch, or path.
Turn on "Format on save" under "Editor" in Settings (off by default) to format `.rs` files with `rustfmt` and other files with the Prettier installed in the project's `node_modules` (needs `node`). If the tool is missing, the file is saved as is. If it fails, you are told and the file is saved as is.
When an open file changes on disk, the new content is loaded. If you have unsaved changes, they are kept and you are told.

Choose System, Dark, or Light under "Appearance" in Settings. Programs in the terminal are told too, so Claude Code follows along if its theme is `auto`.

Open "Clean up worktrees" from the dashboard or the workspace options. It lists merged or long-unused worktrees with their size so you can pick which to delete. If something would be lost, you are asked separately. It never calls `gh`.

## Agents

The first time you open the app, it finds the agents installed on your computer and asks which to use and which is the default. Later, turn them on or off and set a default model and extra arguments under "Agents" in Settings. You can select several models to use for each agent.

Choose an agent from the `+` next to the tabs, the `+` on a card in the left list, or the card's right-click menu. The models you selected appear directly in the menu, and `›` shows all of them. The new workspace dialog also lets you pick the agent and model.

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Status, notifications, instructions and messages, resume | Yes | Yes | Yes |
| Choosing a model | Yes | Yes | Yes |
| Told about the commands for sharing work between agents | Yes | Yes | You need to tell it to read `minnow guide` |
| Searching past conversations, choosing MCP servers and plugins | Yes | No | No |

For Codex and Antigravity, the app reads the status signal they send to the terminal (OSC 7501), so you need a version that sends it. You answer the trust prompt for a new folder yourself, and no instructions are sent before that. If you open several of the same agent in one folder, "Resume" appears only when it is certain which conversation belongs to the tab. Global settings of these programs are never changed.

Claude picks the names, so new worktrees get temporary names if you don't use Claude.

## Commands

| Command | Action |
|---|---|
| `minnow new ["instructions"]` | Start an agent in the current folder |
| `minnow new -w ["instructions"]` | Start in a new worktree. The name and branch come from the instructions |
| `minnow new --branch b` / `--issue 12` | New worktree with your own branch / from a GitHub issue |
| `minnow new --agent codex --model <model>` | Choose the agent and model. Also works with `worker-start` |
| `minnow agents` | Installed agents and the models you can pick |
| `minnow ls` / `worker-read <id>` | List / status and screen |
| `minnow send <id> "..."` | Message, delivered when the agent is idle |
| `minnow worker-start [-w] "task"` | Hand out a task and receive a completion report |
| `minnow ask` / `reply <number>` / `worker-done` | A worker's question / answer / report |
| `minnow inbox` | Questions, reports, and notices sent to you |
| `minnow recover` | Resume every Claude that was open when the daemon stopped |
| `minnow resume` / `worker-stop` / `rm` / `sleep` | Resume / stop / remove from the list / put to sleep |
| `minnow worktree ls` / `memo` / `rename` / `rm` | List worktrees / note / display name / delete |
| `minnow project [--worktrees folder] [--setup script] [--setup-when run\|ask\|skip] [--setup-wait on\|off] [--copy .env]` | Settings per repository |
| `minnow pr [worktree] [--send-ci <id>]` | Check the PR / send failed CI to an agent |
| `minnow run -- <build command>` | Run with a limit on how many run at once |
| `minnow ports` | Ports opened by servers started in tabs |
| `minnow lang [system\|ko\|en]` | Display language |
| `minnow config [key value]` / `mem` / `shutdown [--force]` | Settings / memory / stop the daemon |

Agents that run commands in a sandbox, such as Codex, can't connect to the daemon. `ask` and `worker-done` leave a file instead, and the daemon delivers it when the turn ends. Other commands only work outside the sandbox.

Tell an agent to "split this up among workers" and it reads `minnow guide` and uses these commands on its own.

## Worktrees

- The location is asked once per repository, the first time you create a worktree. The default is `<repository>-worktrees` next to the repository. A location inside the repository is refused.
- When a worktree is created, minnow copies files (`--copy`), then runs the setup script. Put install commands such as `npm ci` in the setup script. minnow does not install anything on its own.
- Write the setup script in the project settings. It can have several lines and stops at the first line that fails. It runs in a "setup" tab. The tab closes on success. On failure the output stays so you can fix the script and run it again.
  - It uses cmd syntax on Windows and sh on a Mac. If the first line is `#!/usr/bin/env bash`, it runs with bash (Git Bash on Windows).
  - Variables: `MINNOW_ROOT` (the original repository folder), `MINNOW_WORKTREE` (the new worktree folder), `MINNOW_WORKSPACE_NAME` (the folder name)
  - You can also ask Claude to write it. Agents can only propose settings with `minnow project`. Nothing changes until you select "Review" in the sidebar or activity list and apply it. Codex and Antigravity run commands in a sandbox and may not be able to propose.
  - Choose when it runs: always (default), ask every time, or skip. You can change it in the new workspace dialog, or with `--setup` and `--skip-setup`.
  - By default the agent starts right away and the script runs in a tab next to it. Turn on "Start the agent after the setup script finishes" to make it wait.
- Deleting a worktree deletes the whole folder and keeps the branch. If there are uncommitted changes, untracked files, unmerged commits, files edited after they were copied, or working agents, it stops and asks. Links are removed without touching what they point to.
- Other files in `.gitignore` are deleted without a warning.

## Settings

Change them on the Settings page or with `minnow config`. These are the names used by the command.

| Key | Default | Meaning |
|---|---|---|
| `default-agent` | claude | Agent used first for new tabs and new work: `claude`, `codex`, or `antigravity` |
| `claude` `codex` `antigravity` | on | Whether to use it. Add `-model` (default model), `-models` (models in the menu, separated by commas), `-args` (extra arguments), or `-command` (command to run instead of the program, such as `ccc`) |
| `max-builds` | 2 | How many `minnow run` commands run at once. 0 means no limit |
| `image-mb` | 10 | Images kept per agent. 0 turns them off |
| `scrollback-mb` | 2 | Past output kept per terminal (1 to 100), from the next tab you open |
| `keep-awake` | off | Keeps the computer awake while Claude works. The screen can still turn off |
| `restore-sessions` | off | Resumes the Claude sessions that were open when the daemon starts. When off, the left list asks |
| `mcp` | all | `none` or a path to an MCP config file. Set per agent with `new --mcp` |
| `plugins` | all | `none` or names separated by commas. Set per agent with `new --plugins` |
| `shell` | OS default | Shell for terminal tabs. Windows PowerShell uses about 80MB each, `cmd` about 8MB |
| `max-running` | 0 | How many agents run at once. 0 means no limit |
| `sleep-minutes` | 0 | Ends the process after this long idle and resumes when a message arrives. 0 means never |
| `check-merged` `check-ci` `check-review` `check-conflict` | off | Automatic PR checks (every 5 minutes). When all are off, `gh` is never called on its own |

The build limit works by telling agents to use `minnow run`, so builds an agent runs directly aren't counted.

## Structure

- `daemon.rs` PTYs, tabs, mailbox, queue
- `status.rs` status detection, `term.rs` terminal parsing (the only place that uses libghostty-vt)
- `proto.rs` message format, `panel.rs` file tree, changes, opening and saving files
- `app/src/main.rs` connects the window to the daemon. `app/web/term.ts` draws the terminal and handles input, `editor.ts` is the file editor (`app/ui/vendor/monaco`), `sheet.ts` and `src/sheet.rs` the table viewer, `side.ts` the left list, `newwork.ts` the new workspace dialog, `viewer.ts` previews and explanations (`app/ui/vendor/markdown`), `history.ts` session history, `files.ts` the file menu, quick open, content search, and icons (`app/ui/vendor/material-icons`), `tasks.ts` the Tasks page, and `app.ts` everything else
- `git.rs` worktrees and diffs, `workspace.rs` naming, preparation, and deletion checks, `github.rs` PRs and issues
- `files.rs` file list, content search (`git grep`), create, rename, delete
- `usage.rs` memory and ports per tab, `project.rs` inspecting folders and cloning
- `app/web/settings.ts` Settings page, `activity.ts` Activity panel, `project.ts` adding projects, `usage.ts` memory and port lists
- `outbox.rs` questions and reports left by sandboxed agents
- `agents.rs` and `app/web/agents.ts` finding agents, model lists, launch arguments, and the picker
- `sessions.rs` reading and searching Claude conversations, tab titles
- `lang.rs` and `app/web/lang.ts` display language, `locales/` translations
- `app/web/api.d.ts` declarations generated from the Rust types. Regenerate them with `UPDATE_API=1 cargo test -p minnow-app api`. `app/web/types.d.ts` types used only by the window
- `platform.rs` OS-specific code, `vendor/conpty` Microsoft's newer ConPTY (MIT)
- `spikes/` programs from the first verification step, `spikes/gui/cdp.py` a tool to drive and capture the GUI, `spikes/tui` the old TUI (not built)

State and settings are in `~/.minnow` (change it with `MINNOW_HOME`). Global settings of the agents are never changed.

### Translations

The code contains Korean, and `locales/en.json` maps each Korean text to English. Long texts are written as `@name` and kept in `locales/ko.json` and `locales/en.json`. The Windows installer uses `locales/setup.json`.
After changing any text, run `python scripts/check-locales.py`. It finds missing, unused, and mismatched translations.
Documents are kept in both languages too: `README.md` (English) and `README.ko.md` (Korean), `CHANGELOG.en.md` (English) and `CHANGELOG.md` (Korean).

## App icon

The app icon is an AI-generated image. It was made with Google's image model Nano Banana 3 (2026-12-30) and is used without changes to its shape or colors.
The original is `assets/icon/icon.svg`. `python assets/icon/build.py` rebuilds the `.ico`, `.icns`, and PNG files in `app/icons`. See `assets/icon/README.en.md` for details.

## First verification results (2026-12-29, Windows 11, Claude Code 2.1.358)

- Hooks report the session ID and the working, idle, and needs-approval states.
- **No hook fires when you interrupt with Esc or deny a request.** minnow fills the gap with the terminal title (`✳` idle, `◐`/`◑` working) and "esc to cancel" at the bottom of the screen. If Claude Code changes these, `status.rs` must be updated.
- Multi-line Korean text and emoji arrive intact. Text that is only pasted gets wrapped in `<pasted_content>` by Claude Code, so minnow types one leading line and then pastes the body.
- Without `ORCA_*` variables, the global Orca hook runs but does nothing.
- ConPTY stalls unless `ESC[6n` is answered. The daemon answers it.
- The trust question is asked per Git repository. In a worktree it asks about the original repository.
  minnow doesn't accept it for you and shows "Needs attention".
- `background_tasks` and `session_crons` in the `Stop` hook decide whether an agent may sleep.
- libghostty-vt builds with Windows MSVC without Zig. For the Mac, only type checking was done.
- The ConPTY built into Windows drops Kitty image data. It passes through when the newer ConPTY is placed alongside.
- If another global hook answers `PermissionRequest`, that hook may allow requests before minnow's prompt does.
- Memory (Windows, RSS): about 310MB per agent, about 15MB for the daemon.
- The window (Windows, 7 processes including WebView2): about 390MB total RSS, about 83MB private memory. Orca measured at the same time: 1,487MB and 569MB.
- The editor (Monaco) loads when you first open a file. Private memory grows by about 45MB and isn't returned until the window is closed.
- The GUI and notifications haven't been built on a Mac yet (type checking passes).
