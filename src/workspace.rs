//! 새 worktree의 이름 짓기, 준비, 삭제 전 확인.
use std::{
    env, fs,
    path::{Component, Path},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

use crate::{git, platform};

pub const PREFIX: &str = "minnow/";

#[derive(Debug, PartialEq)]
pub struct Name {
    pub title: String,
    pub branch: String,
}

/// 부모 세션과 Orca의 흔적을 자식에게 넘기지 않는다.
pub fn drop_env(key: &str) -> bool {
    let k = key.to_ascii_uppercase();
    ["ORCA_", "HERDR_", "CLAUDE_CODE_", "MINNOW_"].iter().any(|p| k.starts_with(p))
        || matches!(k.as_str(), "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT")
}

pub fn clean_env(cmd: &mut Command) {
    for (k, _) in env::vars_os() {
        if drop_env(&k.to_string_lossy()) {
            cmd.env_remove(k);
        }
    }
}

pub fn claude() -> std::ffi::OsString {
    crate::agents::Cli::Claude.find().unwrap_or_else(|| platform::find_program("claude")).into()
}

/// 지시 내용으로 표시 이름과 브랜치 이름을 짓는다. 실패하면 호출한 쪽이 임시 이름을 쓴다.
pub fn suggest_name(task: &str, home: &Path) -> Result<Name> {
    let schema = json!({
        "type": "object",
        "properties": {
            "title": { "type": "string", "description": "Readable title that shows the task at a glance, written in the language of the task (a Korean task gets a Korean title). Up to 25 Korean or 45 Latin characters, no period" },
            "branch": { "type": "string", "description": "Short English kebab-case git branch name, 2-5 words, no prefix" }
        },
        "required": ["title", "branch"],
        "additionalProperties": false
    });
    let task: String = task.chars().take(4000).collect();
    let mut cmd = Command::new(claude());
    clean_env(&mut cmd);
    cmd.args(["-p", "--model", "haiku", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence"])
        .args(["--system-prompt", "You name a coding task. The user message is the task text; do not perform it, only name it."])
        .args(["--output-format", "json", "--json-schema", &schema.to_string()])
        // 지시가 '-'로 시작해도 옵션으로 읽히지 않게 한다.
        .args(["--", &task])
        .current_dir(home);
    let out = output_within(cmd, Duration::from_secs(25))?;
    parse_name(&serde_json::from_slice(&out)?)
}

fn parse_name(v: &Value) -> Result<Name> {
    let field = |k: &str| v["structured_output"][k].as_str().with_context(|| tr!("응답에 {0}가 없음", k));
    let title: String = field("title")?.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
    let branch = slug(field("branch")?.trim_start_matches(PREFIX)).context(t!("브랜치 이름을 만들 수 없음"))?;
    if title.is_empty() {
        bail!("{}", t!("제목이 비어 있음"));
    }
    Ok(Name { title: title.chars().filter(|c| !c.is_control()).collect(), branch: format!("{PREFIX}{branch}") })
}

/// 영문 소문자, 숫자, '-'만 남긴다.
pub fn slug(s: &str) -> Option<String> {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(50);
    let out = out.trim_end_matches('-').to_string();
    (!out.is_empty()).then_some(out)
}

/// 정해진 시간 안에 끝나지 않으면 프로세스를 끝내고 실패로 본다.
pub fn output_within(cmd: Command, limit: Duration) -> Result<Vec<u8>> {
    output_fed(cmd, None, limit)
}

pub fn output_fed(mut cmd: Command, input: Option<String>, limit: Duration) -> Result<Vec<u8>> {
    let stdin = if input.is_some() { Stdio::piped() } else { Stdio::null() };
    let mut child = cmd.stdin(stdin).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    fn read(mut r: impl std::io::Read + Send + 'static) -> std::thread::JoinHandle<Vec<u8>> {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = r.read_to_end(&mut b);
            b
        })
    }
    let out = read(child.stdout.take().context(t!("출력 없음"))?);
    let err = read(child.stderr.take().context(t!("출력 없음"))?);
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        // 읽으면서 쓰는 프로그램과 서로 기다리지 않게 따로 넣는다.
        std::thread::spawn(move || std::io::Write::write_all(&mut pipe, text.as_bytes()));
    }
    let end = Instant::now() + limit;
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            bail!("{}", tr!("{0}초 안에 끝나지 않음", limit.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(30));
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if !status.success() {
        let text = String::from_utf8_lossy(if err.is_empty() { &out } else { &err }).trim().chars().take(500).collect::<String>();
        bail!("{status}: {text}");
    }
    Ok(out)
}

/// 잠금 파일에 맞는 설치 명령.
pub fn install_command(dir: &Path) -> Option<&'static str> {
    [
        ("pnpm-lock.yaml", "pnpm install"),
        ("bun.lock", "bun install"),
        ("bun.lockb", "bun install"),
        ("yarn.lock", "yarn install"),
        ("package-lock.json", "npm ci"),
        ("uv.lock", "uv sync"),
    ]
    .into_iter()
    .find(|(file, _)| dir.join(file).is_file())
    .map(|(_, cmd)| cmd)
}

/// 원래 저장소의 `.env` 같은 파일을 복사하고 내용의 해시를 기억한다.
pub fn copy_files(root: &Path, to: &Path, files: &[String]) -> Result<Vec<(String, u64)>> {
    let mut copied = Vec::new();
    for f in files {
        check_relative(f)?;
        let (src, dst) = (root.join(f), to.join(f));
        if !src.is_file() || dst.exists() {
            continue;
        }
        if let Some(dir) = dst.parent() {
            fs::create_dir_all(dir)?;
        }
        let body = fs::read(&src)?;
        fs::write(&dst, &body)?;
        copied.push((f.clone(), platform::fnv(&body)));
    }
    Ok(copied)
}

/// worktree를 둘 폴더로 쓸 수 있는지 확인한다. 저장소 안쪽은 막는다.
pub fn check_location(root: &Path, dir: &Path) -> Result<()> {
    if !dir.is_absolute() {
        bail!("{}", t!("worktree 위치는 절대 경로여야 함"));
    }
    let real = |p: &Path| -> Result<std::path::PathBuf> {
        let p = std::path::absolute(p)?;
        let base = p.ancestors().find(|a| a.exists()).context(t!("없는 드라이브"))?;
        Ok(base.canonicalize()?.join(p.strip_prefix(base)?))
    };
    if dir.components().any(|c| c == Component::ParentDir) {
        bail!("{}", tr!("worktree 위치에 .. 경로는 쓸 수 없음: {0}", dir.display()));
    }
    if real(dir)? == real(root)? {
        bail!("{}", tr!("worktree 위치는 저장소 루트와 달라야 함: {0}", dir.display()));
    }
    Ok(())
}

pub fn check_relative(f: &str) -> Result<()> {
    let ok = !f.is_empty() && Path::new(f).components().all(|c| matches!(c, Component::Normal(_)));
    if ok { Ok(()) } else { bail!("{}", tr!("저장소 안의 상대 경로가 아님: {0}", f)) }
}

/// worktree를 지우면 잃는 것. 비어 있으면 그냥 지워도 된다.
pub fn removal_warnings(w: &git::Worktree, root: &Path, copied: &[(String, u64)], merged: bool) -> Result<Vec<String>> {
    let mut warnings = Vec::new();
    let status = git::git(&w.path, &["status", "--porcelain", "--untracked-files=all"])?;
    let (new, changed): (Vec<&str>, Vec<&str>) = status.lines().partition(|l| l.starts_with("??"));
    let list = |what: &str, lines: &[&str]| {
        let names: Vec<&str> = lines.iter().take(8).map(|l| l.get(3..).unwrap_or(l)).collect();
        let more = if lines.len() > 8 { tr!(" 외 {0}개", lines.len() - 8) } else { String::new() };
        tr!("{0} {1}개: {2}{3}", what, lines.len(), names.join(", "), more)
    };
    if !changed.is_empty() {
        warnings.push(list(t!("커밋하지 않은 변경"), &changed));
    }
    if !new.is_empty() {
        warnings.push(list(t!("추적되지 않는 파일"), &new));
    }
    if !merged {
        let main = git::git(root, &["rev-parse", "HEAD"])?;
        let mut args = vec!["rev-list", "--count", "HEAD", "--not", main.trim()];
        if git::git(root, &["rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD"]).is_ok() {
            args.push("refs/remotes/origin/HEAD");
        }
        let n = git::git(&w.path, &args)?;
        if n.trim() != "0" {
            warnings.push(tr!("병합 안 된 커밋 {0}개 (브랜치는 남음)", n.trim()));
        }
    }
    let edited: Vec<&str> = copied
        .iter()
        .filter(|(f, hash)| fs::read(w.path.join(f)).is_ok_and(|b| platform::fnv(&b) != *hash))
        .map(|(f, _)| f.as_str())
        .collect();
    if !edited.is_empty() {
        warnings.push(tr!("복사한 뒤 고친 파일: {0} (Git이 관리하지 않아 되살릴 수 없음)", edited.join(", ")));
    }
    Ok(warnings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_checked() {
        let v = |t: &str, b: &str| json!({ "structured_output": { "title": t, "branch": b } });
        let n = parse_name(&v(" 로그인  오류\n고치기 ", "minnow/Fix Login..Error~")).unwrap();
        assert_eq!(n, Name { title: "로그인 오류 고치기".into(), branch: "minnow/fix-login-error".into() });
        assert!(parse_name(&v("제목", "한글")).is_err());
        assert!(parse_name(&v("", "a")).is_err());
        assert!(parse_name(&json!({ "result": "x" })).is_err());
    }

    #[test]
    fn location_check() {
        let root = env::temp_dir().join(format!("minnow-loc-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        // 루트 자체는 안 됨
        assert!(check_location(&root, &root).is_err());
        // 상대 경로는 안 됨
        assert!(check_location(&root, Path::new("x")).is_err());
        // .. 는 안 됨
        assert!(check_location(&root, &root.join("a/../b")).is_err());
        // 저장소 옆 폴더: OK
        let mut beside = root.clone().into_os_string();
        beside.push("-worktrees");
        assert!(check_location(&root, Path::new(&beside)).is_ok());
        // 저장소 안 하위 폴더(.worktrees 등): OK
        assert!(check_location(&root, &root.join(".worktrees")).is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copy_stays_inside() {
        for bad in ["../x", "/etc/passwd", "a/../../b", ""] {
            assert!(check_relative(bad).is_err(), "{bad}");
        }
        assert!(check_relative(".env").is_ok() && check_relative("config/.env.local").is_ok());
    }

    #[test]
    fn slow_command_is_stopped() {
        let t = Instant::now();
        let mut c = platform::shell(if cfg!(windows) { "ping -n 20 127.0.0.1" } else { "exec sleep 20" });
        c.stdin(Stdio::null());
        assert!(output_within(c, Duration::from_millis(300)).is_err());
        assert!(t.elapsed() < Duration::from_secs(5));
    }
}
