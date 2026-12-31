# Release notes

[한국어](CHANGELOG.md) | English

## 0.14.3 (2026-12-31)

- You can open files without a project. Choose "Open file…" from the `+` at the top or the add project button, or enter a full path in quick open (`P`).
- Drop a file on the tab bar or an open document to open it. Dropping it on a terminal still inserts its path.
- The "Changes" panel can show a flat list or a folder tree.
- You can discard uncommitted changes in the "Changes" panel. Use the button that appears when you point at a file or folder, the right-click menu, or the discard all button at the top. minnow asks first, and discarded content stays in the trash. Commits are never touched.
- The "Changes" panel is split into Conflicts, Uncommitted, and Committed. With six or more files, you can filter by name.
- Files in conflict during a merge or rebase appear at the top, and "Ask agent to resolve" hands them to the agent.

## 0.14.2 (2026-12-31)

- You can collect projects into groups in the left list. Choose "New group" from the add project button, then pick a name and projects. You can also drag a project onto a group, or right-click it and choose "Move to group". Groups can be collapsed and dragged into a different order. Deleting a group keeps its projects.
- When you add a project, its original repository folder now appears in the list as the default workspace and opens right away, as in Orca. No new folder is made, and it uses the branch that is checked out. No agent starts by itself.
- Worktrees deleted by Claude or in a terminal now disappear from the left list within seconds. If a tab is still running there, it isn't stopped and the card says "Folder deleted". Close the tab, or right-click the card and choose "Remove from list".
- On a Mac, the refresh button and the panel button at the top right no longer overlap.
- The agent starts right away in a new worktree, and the setup script runs in a setup tab next to it. To make it wait, turn on "Start the agent after the setup script finishes" in the project settings. Projects that already have a script keep waiting.
- Removed the automatic install based on lock files. If you need a command such as `npm ci`, put it in the project's setup script. The `--install` option of `minnow project` is gone too.
- You can ask an agent to set up the setup script for you. When an agent proposes settings with `minnow project`, compare them with the current ones in the window, then apply or decline. Nothing changes until you approve.
- Items you've checked now disappear from the Activity list the bell opens. To keep them, turn this off in Settings under Notifications.
- Fixed in-app updates failing on a Mac when minnow was installed from the `.pkg`. minnow now asks for your Mac password if it needs permission, and shows the reason if an update fails. This takes effect from the next update, so if updating fails on your Mac, install 0.14.2 from the `.pkg` once more.

## 0.14.0 (2026-12-31)

- Each agent can have its own run command. Enter something like `ccc` instead of `claude` in Settings under Agents, and tabs you open from then on start with it. On a Mac, aliases and functions from your terminal work too. From the command line, use `minnow config claude-command ccc`.
- Import worktrees made by other programs such as Orca. When you add a project, minnow finds the worktrees the repository already has and lets you pick. For a project you already added, right-click it and choose "Import existing worktrees". The folders aren't moved.
- An imported worktree can be taken off the list without deleting its folder. Deleting one always warns that it was created outside minnow.
- Adding a project and choosing the clone or worktree location now use a folder browser inside the app instead of the OS dialog. You can type a path, and add several projects at once.
- When looking for repositories in your home folder, minnow no longer goes into Pictures, Music, Movies, or Library.

## 0.13.0 (2026-12-30)

- Mac now downloads and installs updates in place, then reopens the window. The DMG is downloaded and the .app is replaced. Agents keep running meanwhile.
- The default worktree location changed from a sibling folder (`<repo>-worktrees`) to `.worktrees` inside the repository, matching Claude Code's behavior.

## 0.12.0 (2026-12-30)

- When a new version is out, minnow tells you at the bottom of the window. Select it to see what changed. On Windows it can download and install the update and reopen the window. Agents keep running meanwhile.
- It checks GitHub when the window opens and once a day. You can turn this off or check right away in Settings under General.
- A downloaded file is installed only if its minnow signature is valid.
- On a Mac, or if you use the zip, it opens the download page instead.
- Fixed "Resume all" and "Close" sometimes being ignored when selected just as the daemon restarted.
- Version 0.11.0 and earlier can't update themselves, so install this version yourself.

## 0.11.0 (2026-12-30)

- The window code moved from JavaScript to TypeScript with the strictest checks on.
- The types shared by the window and the daemon are now generated from the Rust code. Changing only one side stops the build.
- Every push to GitHub now runs checks and tests on Windows and Mac.
- Fixed hover tooltips in the editor, which were on although they were meant to be off.
- The dashboard now shows each agent and terminal instead of each worktree. Select one to open that tab. You can also group them by worktree.
- Use `Ctrl` (`⌘` on Mac) with `+`, `-`, or `0` to change size. In the terminal or editor it changes the text, and elsewhere it scales the whole interface. You can also change both in Settings under Appearance.
- Fixed questions and reports from Codex workers never arriving because Codex's sandbox blocked them.
- Removed the "Preview" label from Codex and Antigravity.
- Added a little space between the agent and terminal rows in the left cards.
- Fixed possible errors when opening the menu of a tab or worktree that had already gone.
- Building from source now needs Node 26 LTS. People who use the installer don't need it.

## 0.10.2 (2026-12-30)

- Executables no longer contain folder paths from the computer they were built on. Features are the same as in 0.10.1.
- The README now credits Orca, and Orca's license is included. The README is in English by default, with Korean in `README.ko.md`. It is much shorter now, and the details moved to `docs/guide.en.md`.
- Installers are now available from GitHub Releases: https://github.com/dgfh0450/minnow/releases

## 0.10.1 (2026-12-30)

- Choose an agent from the `+` next to the tabs, the `+` on a card in the left list, the card's right-click menu, or the empty screen. Select `›` to pick a model too.
- Select several models to use for each agent. They appear directly in the menu. Set them in the first-run dialog or in Settings, or with `minnow config codex-models a,b`.
- "Default model" now reads "Auto (chosen by Claude)" and so on.
- After an update, opening the window also moves the daemon to the new version. If no tabs are running it switches right away. Otherwise you choose between switching now and switching when work finishes. Agents are resumed afterwards.
- Fixed a problem where the agent list wasn't loaded again when the daemon changed while the window was open, which left only Claude and a message asking you to restart the daemon.

## 0.10.0 (2026-12-30)

Besides Claude, you can now use Codex (GPT) and the Antigravity CLI (Gemini). Update both the window and the daemon.

- The first time you open the app, it finds the agents on your computer and asks which to use, which is the default, and which model each uses. For missing ones it opens installation instructions.
- Choose the agent in the new workspace dialog and the `+` menu. The dialog also lets you pick the model.
- Under "Agents" in Settings, turn each agent on or off and set its default model and extra arguments.
- Codex and Antigravity support status, notifications, instructions and messages, resume, and automatic recovery. Their global settings are never changed.
- Agents installed after the daemon started are found without restarting it.
- Commands: added `minnow agents`, `--agent` for `new` and `worker-start`, and settings such as `default-agent` and `codex-model`.

### Known limits

- Codex and Antigravity are in preview. Installation, sign-in, and the status signal at the trust prompt were checked with the real programs. Sending instructions and resuming after that were checked with a test program that sends the same signals.
- Searching past conversations and choosing MCP servers and plugins only work with Claude.
- Claude names new worktrees. Without Claude they get temporary names.
- Not run on a Mac. Only the type check passed.

## 0.9.0 (2026-12-30)

The app is now available in English. Update both the window and the daemon.

- The window, daemon messages, notifications, commands and their help, and the Windows installer are available in Korean and English.
- The app follows the language of your computer and uses English if that isn't Korean. Change it under "General" in Settings. The window is redrawn right away and agents keep running. The command is `minnow lang ko|en|system`.
- The Windows installer asks for the language the first time, starting from the language of your computer.
- Names for new worktrees are written in the language of your instructions.
- Translations are kept in `locales`, and `scripts/check-locales.py` finds missing ones. The documents are available in both languages too.
- Click a file name in Claude's conversation (`README.md`, `src/a.ts:42`) to open it in a tab at the top. The click used to go to Claude Code, so it took `Ctrl`+click.
- Worktree cards list every terminal and the auxiliary terminal on its own line, and clicking one goes to it. They used to show only a count. Unnamed terminals are numbered when there are several.
- `Ctrl+F` also works in the Markdown preview and in diffs, with the find box inside the file area. The browser's own find bar used to appear outside it.
- Fixed `null` appearing under "Automatic install" in the new workspace dialog.

### Known limits

- What an agent writes, and names and notes saved earlier, stay in their original language.
- Not tried on a Mac. It only passed type checking.

## 0.8.2 (2026-12-30)

- Added a Windows installer (`minnow-0.8.2-setup.exe`). It installs to your user folder without administrator rights and registers in the Start menu and the app list. It isn't signed.
- Installing a new version over a running one doesn't end working Claude sessions.
- Fixed the app not starting on computers without the Visual C++ redistributable (`VCRUNTIME140.dll`). This affects every zip up to 0.8.0.
- Fixed the "Workspace options" title being squeezed into a vertical line.
- The Mac script also makes a dmg. It hasn't been run on a Mac.

## 0.8.0 (2026-12-30)

Added setup scripts, a table viewer, dashboard filters, and context menus, and refined the tabs and borders. Update both the window and the daemon.

### App icon

- Changed the app icon. The image was made with Google Nano Banana 3.
- Added the logo to the top left of the window. It has no background, is white in dark mode and black in light mode, and keeps its orange.
- Windows notifications show the new icon too. They used to keep the first picture that was saved.

### Setup script

- The one-line preparation command is now a script with several lines. An existing command carries over.
- Choose when it runs: always, ask every time, or skip. You can change it each time in the new workspace dialog, or with `--setup` and `--skip-setup`.
- It runs in a "setup" tab that closes on success. On failure the failing line and output stay. Fix it and run it again, and the waiting Claude starts.
- Choose whether Claude starts after the script (default) or together with it.
- The variables `MINNOW_ROOT`, `MINNOW_WORKTREE`, and `MINNOW_WORKSPACE_NAME` are available.

### Table viewer

- View CSV, TSV, Excel (`xlsx`, `xlsm`, `xlsb`, `xls`), and `ods` files as tables. Switch sheets, filter rows, and copy cell values. They can't be edited.
- Korean CSV files saved by Excel (CP949, UTF-16) are read too.
- Only values are shown. Cell colors, merged cells, formats such as currency, and charts aren't. Formulas show the result saved in the file.
- Up to 20,000 rows and 256 columns are read.

### Pin everywhere

- "Pin everywhere" keeps a file, table, terminal, or Claude tab at the far left of the tab bar in every worktree. It is marked with a color and a globe, and shows the name of the worktree it came from.
- Tabs pinned in one worktree only appear to the right of the divider with a gray pin.
- Terminals and Claude aren't started again. The original one is shown. Pins survive reopening the window, and files are read when you first view them.

### Menus

- Right-click a tab: pin everywhere or in this worktree, color, copy the tab ID, session ID, or path, close all other tabs. File tabs have a menu too.
- Right-click a worktree: pin to top, mark as read or unread, mute, put all to sleep, copy the name, branch, or ID, new workspace in this project.

### Window

- Group the dashboard by project or status, filter by both, and choose the order.
- Added a button to collapse or expand all projects in the left list.
- Tabs size themselves to their name (88 to 220px), and the longest names shrink first when space runs out. If they still don't fit, scroll sideways with the wheel. The selected tab and the new tab button always stay visible.
- The borders between the top bar and the left, middle, and right panels are continuous.
- Fixed checkboxes in task lists not appearing in the Markdown preview.
- Fixed the button that collapses the left panel moving each time it was pressed.

## 0.7.0 (2026-12-30)

Added a light theme, session recovery, and worktree cleanup. Update both the window and the daemon.

### Theme

- Choose System, Dark, or Light under "Appearance" in Settings. System follows the OS and changes with it right away. The default is still dark.
- The terminal, editor, Markdown preview, Mermaid diagrams, and graph change color too.
- Programs in the terminal are told about the brightness. If Claude Code's theme is `auto`, it changes while running.
- Text colors that would blend into the light background are drawn dark enough to read.

### Session recovery

- After the daemon stops or the computer restarts, "Resume all" appears above the left list if Claude sessions were open. The command is `minnow recover`.
- Turn on "Restore sessions automatically" in Settings (off by default) to resume without asking.
- Conversations are resumed, but work in progress doesn't continue on its own. Terminal tabs aren't restored.
- Sessions open when a daemon older than 0.7.0 stopped can't be detected, so they aren't listed. Use "Resume" on the tab.

### Worktree cleanup

- "Clean up worktrees" on the dashboard or in the workspace options lists merged or long-unused worktrees with their size. Pick some and delete their folders together. Branches are kept.
- Worktrees with something to lose, such as uncommitted changes, aren't deleted right away. They are collected and you are asked again. Nothing is ever deleted automatically.
- Size is measured only while the page is open, and symbolic links and junctions aren't followed. PR status is from the last check, and `gh` isn't called.

### Other

- Git commands that check status no longer lock the index, so they don't clash with the Git commands of working agents.

## 0.6.0 (2026-12-30)

Added a Settings page, an Activity panel on the left, adding projects, and memory and port display. Update both the window and the daemon.

### Settings page

- Settings are now a page instead of a dialog (`Ctrl+,`, `⌘,` on a Mac). Categories and search are on the left, the settings on the right, and changes are saved right away.
- Options that were spread around (font size, left list, file list, notifications, PR checks, project settings) are in one place.
- New settings: keep the computer awake, scrollback size, word wrap, default view for Markdown, branches shown first in the graph

### Left panel

- The bell shows Activity in the left panel instead of a dialog. See agents that need attention or have finished together with your messages, and answer questions right there. It has read marks, a status filter, search, and removing several at once.
- Moved the dashboard button right below the list button.

### Adding projects

- Choose "Browse folders" or "Clone from URL" with the button above the left list or in the new workspace dialog.
- If you pick a folder that isn't a repository, minnow finds the repositories inside so you can choose which to import, or opens the folder as is.
- Added projects appear in the left list even without a workspace. "Remove project" in the menu only takes it off the list and deletes no files.

### Memory, ports, staying awake

- The status bar shows total memory and the cards show memory per agent (including child processes). It is measured every 10 seconds only while the window is visible.
- "Ports" in the status bar lists servers started in tabs by worktree, and lets you open or stop them. It looks only while the list is open. The command is `minnow ports`.
- "Keep the computer awake" (off by default) stops the computer from sleeping only while Claude works. The screen can still turn off.

### Other

- Added "Don't ask again" to the confirmations for closing a running tab, deleting a worktree, and moving to the trash. Undo it under "General" in Settings. You are always asked when something would be lost.
- Agent session history shows the Claude icon, model, workspace, branch, message count, and time with icons.

### Fixed

- "Add project" in the new workspace dialog could open the folder picker behind other windows, so nothing seemed to happen
- Errors were hidden behind an open dialog

### Known limits

- Not tried on a Mac. It only passed type checking.
- On Windows, some laptops may still sleep when the lid is closed or on battery.

## 0.5.0 (2026-12-30)

Added desktop notifications. The daemon doesn't need a restart if it is 0.4.0 or later.

- Uses Windows notifications and macOS Notification Center. You are notified when Claude waits for approval or an answer, finishes, or fails, and when you receive a message.
- Clicking a notification brings the window forward and opens that Claude tab. Notifications you have seen or that no longer apply are cleared.
- You aren't notified about the worktree you are viewing, work that resumes within 1.5 seconds, or workers started by another agent.
- Turn all notifications, each kind, and the sound on or off in Settings, and send a test. Everything is on by default.
- Added `scripts/bundle-mac.sh`, a script that bundles the Mac app

### Known limits

- Notifications don't arrive when the window is closed (minimized is fine).
- Not tried on a Mac. It only passed type checking.

## 0.4.1 (2026-12-30)

Only the window changed. It works the same with a 0.4.0 daemon.

- Made icon lines thicker and button icons brighter.
- Added a Git graph button to worktree cards and their menu.
- The graph's view (current branch, all branches, selected branches) is remembered per worktree instead of per project.

## 0.4.0 (2026-12-30)

Added a Git graph, find in terminal, and format on save. Update both the window and the daemon.

### Git graph

- "Graph" in the "Changes" panel or `Ctrl+Shift+Y`. Shows branches and tags, the graph, message, author, and date in the same order as Orca.
- View the current branch, all branches, or selected branches. Commits load 200 at a time.
- Click a commit to see its text and changed files, and a file to see its diff. You can add notes to diff lines and send them to Claude.
- Branches open in a worktree show the agent's status, and clicking one takes you there.
- It is view-only and never changes the repository.

### Find in terminal

- `Ctrl+Shift+S`. Searches past output too, with match case and regular expressions. Works in the auxiliary terminal.
- When you are viewing a file, the editor's find opens instead.

### Format on save

- Turn it on in Settings (off by default). Rust uses `rustfmt`, everything else the Prettier installed in the project.
- If the tool fails, you are told and the original content is saved.

### Fixed

- After choosing "New file" or "New folder" on a collapsed folder, the name field appeared late and what you typed went elsewhere

### Known limits

- Claude Code redraws the screen itself, so earlier conversation isn't kept in the terminal. Find in terminal only searches the visible screen. Search earlier conversation in "History".
- Not tested with the real GitHub or on a Mac.

## 0.3.0 (2026-12-30)

Added file handling and search so you don't need to open VS Code, and a Tasks page for GitHub issues across projects. Update both the window and the daemon.

### Tasks page

- See issues and PRs from several projects in one place and create worktrees right away. Project tabs at the top divide them, and you can drag the tabs to reorder.
- The same table as Orca: ID, title, labels, assignees, status, updated. PRs show reviewers, CI checks, mergeability, and changed lines
- Filters: status, presets (assigned to me, created by me, needs my review), labels, search
- Issues you already started show "Open" and Claude's status. Select several to create them together.
- Read the description and comments beside the list.
- `gh` isn't called on a timer, only when you open the page, change a filter, or refresh.

### Files

- Quick open (`Ctrl+Shift+P`, or `Ctrl+P` outside the terminal). `name:42` jumps to a line.
- Search file contents (`Ctrl+Shift+F`): match case, whole word, regular expression, find in folder. Files in `.gitignore` are skipped.
- File list menu: new file, new folder, rename, duplicate, delete (to the trash), copy path, show in the file explorer, open in terminal
- Hide Git-ignored files and dotfiles, collapse all
- Material Icon Theme icons for files and folders

### Viewing

- Mermaid diagrams and code coloring in Markdown, previews for `.mmd` and `.mermaid` files
- Click file paths (`src/a.ts:42`) and web addresses in the terminal to open them

### Fixed

- The Markdown preview didn't appear if a code file had been opened first
- While the dashboard or a preview covered the terminal, typing went to the hidden terminal

### Changed

- The shortcut for checking a PR moved from `Ctrl+Shift+P` to `Ctrl+Shift+R`.

### Known limits

- The Tasks page doesn't change anything on GitHub (assignees, merging, new issues).
- Terminal links only recognize one line of a long address that Claude printed over several lines.
- Math is shown as text.
- Not tested with the real GitHub or on a Mac.

## 0.2.0 (2026-12-30)

Brought the window closer to Orca. Update both the window and the daemon.

### New workspace

- Type a number, search term, GitHub address, or branch into the name field to see matches. Picking one creates the worktree right away.
- Create from PRs and existing branches as well as issues.
- Added a note, the starting branch, skipping the install, and "Create another".
- For PRs from another repository (a fork), copying files, installing, and preparation commands don't run automatically.

### Left list

- Cards list Claude conversations one per line: status, title, last answer, model, elapsed time
- Group (project, PR, status, none), sort (agent activity, name, recent, manual), card layout, and properties to show
- Filters: sleeping, default branch, detached HEAD, created from the CLI, project
- Hide and collapse projects, and drag to reorder them
- The default order is "Agent activity". Choose "Manual" to keep it fixed as in 0.1.0.

### Tabs and session history

- Tab titles follow the conversation title. If Claude hasn't given one, the first message is used. You can also change it yourself.
- Find, resume, and delete past conversations in "History" in the right panel. It searches the conversation text too.

### Viewing files

- Markdown preview (outline, tables, task lists, local images) and SVG preview. Images from the internet aren't loaded.
- Image viewer: zoom in, zoom out, fit to window, actual size
- Files that can't be opened show the reason in the viewer, where you can open them in the default app or try again.
- Raised the text file limit from 5MB to 10MB.

### Other

- If the daemon is an older version, a notice appears at the bottom. Click it to confirm and restart.
- Shortcuts that move between worktrees follow the order on the screen.

### Known limits

- Orca's rich editor (editing in the preview), GitLab, Linear, Jira, and named project groups aren't included.
- Code blocks in Markdown aren't colored, and math and Mermaid diagrams are shown as text.
- Grouping by "Status" uses the agent's status, not Orca's workflow stages.
- Not tested with the real GitHub or on a Mac.

## 0.1.0 (2026-12-29)

The first version. A desktop app that runs several Claude Code agents in a background daemon and switches between them in one window.
Checked on Windows 11 with Claude Code 2.1.358.

### Window

- A window made with Tauri. The layout and colors follow Orca. It replaces the terminal interface (TUI) made first.
- Left: worktrees by project with agent status, search, and a one-line note per worktree
- Middle: tabs for Claude, terminals, and files, and one auxiliary terminal per worktree
- Right: file tree and changes
- Drag borders to resize, and collapse either panel or the auxiliary terminal.
- A dashboard showing the status of every worktree at a glance
- Add notes to diff lines and send them to an agent
- Agents keep running when the window is closed, and the window reconnects when the daemon comes back.

### Terminal

- Parsed with libghostty-vt and drawn directly. Supports composing Korean text, selecting and copying, the mouse, and Kitty images.
- The ConPTY built into Windows drops image data, so Microsoft's newer ConPTY is included.

### File editor

- Monaco 0.55.1. Supports syntax coloring, find and replace, and comparing with the previous content. Autocomplete and error marks are off.
- Asks before closing a tab or window with unsaved changes.
- If an agent changes the same file, the new content is loaded. If you have unsaved changes, they aren't overwritten and you are told.

### Agents

- Hooks and the terminal screen tell working, idle, and needs attention apart. Claude's global settings aren't changed.
- Resume finished conversations
- Choose MCP servers and plugins per agent
- Messages sent while an agent works are delivered when it is idle

### Worktrees

- Haiku reads your instructions and picks a Korean display name and an English branch name.
- The worktree location is set per project.
- New worktrees copy files, run the install command that matches the lock file, and run the setup command, in that order.
- Deleting removes the whole folder. It asks first if there are uncommitted changes, untracked files, unmerged commits, or files edited after they were copied.

### Orchestration

- Agents hand tasks to other agents and exchange questions, answers, and completion reports (`worker-start`, `ask`, `reply`, `worker-done`).

### GitHub

- Create a worktree from an issue number, check PR status, send failed CI to an agent
- Automatic checks for merges, CI, reviews, and conflicts are turned on one by one. All are off by default, and then `gh` is never called on its own.

### Memory (Windows, measured once each)

| | RSS | Private memory |
|---|---|---|
| Window (including WebView2) | about 390MB | about 83MB |
| After opening the first file | | grows by about 45MB |
| Daemon | about 15MB | |
| One agent | about 310MB | |

- At most 2 builds run with `minnow run` and automatic installs run at once (`max-builds`).
- Agents that have been idle for long can be put to sleep. This is off by default (`sleep-minutes`).

### Known limits

- Neither built nor run on a Mac. Only the daemon and commands, without the window, passed type checking.
- GitHub features were only tested with a fake `gh`.
- Korean input was only checked by automated tests, not with a real keyboard.
- Replying to messages in the window, actually sending diff notes, dropping files, and saving settings weren't tested.
- The memory used after opening the editor is returned only when the window closes.
- Files over 5MB don't open, and files that aren't UTF-8 are read-only.
- If another global hook answers approval requests, it may allow them first.
- Builds that agents run directly, without `minnow run`, don't count toward the limit.
