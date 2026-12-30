//! 새 worktree에서 돌리는 셋업 스크립트. 한 줄이라도 실패하면 거기서 멈춘다.
//! Windows는 cmd, Mac은 sh로 돌리고, 첫 줄이 `#!`면 그 셸(Windows는 Git Bash)을 쓴다.

use std::{
    fs,
    path::Path,
};

use anyhow::Result;
use portable_pty::CommandBuilder;

/// 스크립트를 파일로 쓰고 실행할 명령을 만든다.
pub fn command(home: &Path, id: &str, script: &str) -> Result<CommandBuilder> {
    let bash = script.starts_with("#!");
    let file = home.join(format!("setup-{id}.{}", if cfg!(windows) && !bash { "cmd" } else { "sh" }));
    #[cfg(windows)]
    {
        if bash {
            fs::write(&file, script.replace("\r\n", "\n"))?;
            let mut c = CommandBuilder::new(git_bash()?);
            c.args(["-l", "-e"]);
            c.arg(&file);
            // 로그인 셸이 홈으로 옮기지 않게 한다.
            c.env("CHERE_INVOKING", "1");
            return Ok(c);
        }
        let (body, checked) = batch(script);
        fs::write(&file, body)?;
        let run = home.join(format!("setup-{id}.run.cmd"));
        fs::write(&run, RUNNER)?;
        let mut c = CommandBuilder::new("cmd.exe");
        // 경로에 괄호나 &가 있어도 되게 따옴표까지 변수에 넣는다.
        c.args(["/D", "/C", "%MINNOW_SETUP%"]);
        c.env("MINNOW_SETUP", format!("\"{}\"", run.display()));
        c.env("MINNOW_SETUP_BODY", format!("\"{}\"", file.display()));
        c.env("MINNOW_SETUP_STOP", t!("셋업 스크립트가 멈춘 줄:"));
        if checked {
            c.env("MINNOW_SETUP_CUT", t!("셋업 스크립트가 끝까지 실행되지 않았습니다. if나 for 안의 .cmd 프로그램 앞에 call을 붙여 주세요."));
        }
        Ok(c)
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let text = script.replace("\r\n", "\n");
        fs::write(&file, if bash { text } else { format!("#!/bin/sh\nset -e\n{text}") })?;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o700))?;
        // nvm처럼 셸 설정에서 PATH를 바꾸는 도구도 찾게 한다.
        let mut c = CommandBuilder::new(std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
        c.args(["-l", "-i", "-c", "exec \"$MINNOW_SETUP\""]);
        c.env("MINNOW_SETUP", &file);
        Ok(c)
    }
}

/// 스크립트에 주는 변수. 데몬이 탭의 환경에 옮겨 넣는다.
pub const VARS: [&str; 8] = [
    "MINNOW_SETUP", "MINNOW_SETUP_BODY", "MINNOW_SETUP_STOP", "MINNOW_SETUP_CUT", "MINNOW_ROOT", "MINNOW_WORKTREE", "MINNOW_WORKSPACE_NAME", "CHERE_INVOKING",
];

/// 스크립트를 감싼다. cmd는 UTF-8 파일에서 줄 위치를 틀릴 수 있어 여기에는 영문만 두고, 안내 문구는 변수로 받는다.
#[cfg(windows)]
const RUNNER: &str = "@echo off\r
chcp 65001 >nul\r
set MINNOW_AT=\r
set MINNOW_END=\r
call %MINNOW_SETUP_BODY%\r
set MINNOW_CODE=%errorlevel%\r
if defined MINNOW_AT echo.\r
if defined MINNOW_AT echo %MINNOW_SETUP_STOP% %MINNOW_AT%\r
if not %MINNOW_CODE%==0 exit %MINNOW_CODE%\r
if defined MINNOW_END exit 0\r
if not defined MINNOW_SETUP_CUT exit 0\r
echo.\r
echo %MINNOW_SETUP_CUT%\r
exit 1\r
";

pub fn remove(home: &Path, id: &str) {
    for ext in ["cmd", "run.cmd", "sh", "log"] {
        let _ = fs::remove_file(home.join(format!("setup-{id}.{ext}")));
    }
}

/// Git for Windows에 들어 있는 bash. PATH의 bash는 WSL일 수 있다.
#[cfg(windows)]
fn git_bash() -> Result<std::path::PathBuf> {
    use anyhow::Context;
    let exec = crate::git::git(Path::new("."), &["--exec-path"])?;
    Path::new(exec.trim())
        .ancestors()
        .map(|d| d.join("bin/bash.exe"))
        .find(|p| p.is_file() && p.with_file_name("sh.exe").is_file())
        .context(t!("Git Bash를 찾지 못함. #! 줄을 지우고 cmd 문법으로 적거나 Git for Windows를 설치하세요"))
}

/// cmd 배치 파일과, 끝까지 돌았는지 확인할 수 있는지. 줄마다 실패를 확인하고,
/// `npm`처럼 .cmd인 프로그램이 스크립트를 끝내지 않게 `call`을 붙인다.
#[cfg_attr(not(windows), allow(dead_code))]
fn batch(script: &str) -> (String, bool) {
    let mut out = String::from("@echo off\r\n");
    let (mut depth, mut joined, mut leaves) = (0i32, false, false);
    for (i, raw) in script.lines().enumerate() {
        let line = raw.trim();
        let first = line.split([' ', '\t', '(', ':']).next().unwrap_or("").trim_start_matches('@').to_ascii_lowercase();
        if line.is_empty() || first == "rem" || line.starts_with(':') {
            out += &format!("{line}\r\n");
            continue;
        }
        leaves |= line.to_ascii_lowercase().split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == "exit" || w == "goto");
        let (text, change) = with_calls(line, joined);
        depth += change;
        joined = line.ends_with('^');
        out += &text;
        // 괄호 안이나 다음 줄로 이어지는 명령 사이에는 확인을 끼울 수 없다.
        if depth <= 0 && !joined {
            depth = 0;
            let stop = |code| format!("(set MINNOW_AT={}& exit /b {code})", i + 1);
            // `a || echo 괜찮음`은 성공이지만 errorlevel에는 a의 실패가 남는다.
            out += &if line.contains("||") { format!("||{}\r\nver >nul", stop("1")) } else { format!("\r\nif not %errorlevel%==0 {}", stop("%errorlevel%")) };
        }
        out += "\r\n";
    }
    // `if exist x npm ci`처럼 call을 붙이지 못한 .cmd는 나머지를 조용히 건너뛰므로, 끝까지 왔다고 표시한다.
    (out + "set MINNOW_END=1\r\nexit /b 0\r\n", !leaves)
}

/// 명령이 시작하는 곳마다 `call`을 붙인 줄과, 그 줄에서 달라진 괄호 깊이.
#[cfg_attr(not(windows), allow(dead_code))]
fn with_calls(line: &str, joined: bool) -> (String, i32) {
    // cmd에 들어 있는 명령은 붙이지 않아도 되고, call은 %와 ^를 한 번 더 해석한다.
    const INSIDE: &str = " if for call goto exit set cd chdir pushd popd echo setlocal endlocal mkdir md copy del erase move ren rename type rd rmdir mklink title ver path prompt shift start assoc ftype date time vol verify color cls dir pause break else do in not exist defined ";
    let (mut out, mut depth, mut quoted, mut start) = (String::new(), 0, false, !joined);
    let mut rest = line;
    while let Some(c) = rest.chars().next() {
        if start && !quoted && !c.is_whitespace() && !"@()&|".contains(c) {
            let word: String = rest.chars().take_while(|c| !" \t&|()<>:/.".contains(*c)).collect();
            if !INSIDE.contains(&format!(" {} ", word.to_ascii_lowercase())) || word.is_empty() || word.contains(' ') {
                out += "call ";
            }
            start = false;
        }
        match c {
            '"' => quoted = !quoted,
            '^' if !quoted => {
                // 다음 글자는 글자 그대로다.
                out.push(c);
                rest = &rest[1..];
                if let Some(n) = rest.chars().next() {
                    out.push(n);
                    rest = &rest[n.len_utf8()..];
                }
                continue;
            }
            '(' if !quoted => {
                depth += 1;
                start = true;
            }
            ')' if !quoted => depth -= 1,
            // 2>&1의 &는 명령을 나누지 않는다.
            '&' if !quoted && !out.ends_with(['>', '<']) => start = true,
            '|' if !quoted => start = rest.starts_with("||") || out.ends_with('|'),
            _ => {}
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    (out, depth)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls() {
        let f = |s| with_calls(s, false).0;
        assert_eq!(f("npm ci && npm run build"), "call npm ci && call npm run build");
        assert_eq!(f("npm ci 2>&1 | more"), "call npm ci 2>&1 | more");
        assert_eq!(f("npm ci || npm i & cd web"), "call npm ci || call npm i & cd web");
        assert_eq!(f("copy \"%A%\\.env\" . "), "copy \"%A%\\.env\" . ");
        assert_eq!(f("echo a ^& b \"x && y\""), "echo a ^& b \"x && y\"");
        assert_eq!(f("\"C:\\a b\\x.cmd\" 1"), "call \"C:\\a b\\x.cmd\" 1");
        assert_eq!(with_calls("if exist a (", false), ("if exist a (".into(), 1));
    }

    #[cfg(windows)]
    #[test]
    fn runs_and_stops() {
        let dir = std::env::temp_dir().join(format!("minnow setup (a&b) {}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("tool.cmd"), "@echo tool %*\r\n@if \"%1\"==\"bad\" exit /b 7\r\n@exit /b 0\r\n").unwrap();
        let run = |script: &str| {
            let c = command(&dir, "t1", script).unwrap();
            let argv = c.get_argv();
            let mut p = std::process::Command::new(&argv[0]);
            p.args(&argv[1..]).current_dir(&dir).env_remove("NoDefaultCurrentDirectoryInExePath");
            for k in VARS {
                c.get_env(k).map(|v| p.env(k, v));
            }
            let o = p.output().unwrap();
            (o.status.code().unwrap(), String::from_utf8_lossy(&o.stdout).into_owned())
        };
        let (code, out) = run("rem 설명\nset NAME=한글 값\ntool one && tool two\nif exist tool.cmd (\n  tool three\n)\necho 끝 %NAME%");
        assert!(code == 0 && ["tool one", "tool two", "tool three", "끝 한글 값"].iter().all(|t| out.contains(t)), "{code} {out}");
        let (code, out) = run("tool one\ntool bad\ntool never");
        assert!(code == 7 && out.contains("멈춘 줄: 2") && !out.contains("never"), "{code} {out}");
        let (code, out) = run("if exist tool.cmd tool one\ntool never");
        assert!(code == 1 && out.contains("끝까지 실행되지"), "{code} {out}");
        let (code, out) = run("tool bad || echo 괜찮음\necho next\ntool bad || tool bad\necho never");
        assert!(code == 1 && out.contains("next") && out.contains("멈춘 줄: 3") && !out.contains("never"), "{code} {out}");
        // 긴 한글 스크립트에서도 줄 위치를 잃지 않는다.
        let long: String = (0..200).map(|i| format!("rem 가나다라마바사 {i}\necho 줄{i}\n")).collect();
        let (code, out) = run(&long);
        assert!(code == 0 && (0..200).all(|i| out.contains(&format!("줄{i}\r"))), "{code} {out}");
        assert_eq!(run("tool one\nexit /b 0\ntool never").0, 0);
        let (code, out) = run("#!/usr/bin/env bash\necho \"bash $BASH_VERSION\"\nfalse\necho never");
        assert!(code == 1 && out.contains("bash 5") && !out.contains("never"), "{code} {out}");
        remove(&dir, "t1");
        assert!(!dir.join("setup-t1.cmd").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
