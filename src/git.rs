//! `git` 명령 호출과 worktree.
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
};

use anyhow::{Context, Result, bail};

pub fn git(cwd: &Path, args: &[&str]) -> Result<String> {
    git_fed(cwd, args, None)
}

/// `input`을 표준 입력으로 넣는다. git이 입력을 다 읽은 뒤에 출력하는 명령에만 쓴다.
pub fn git_fed(cwd: &Path, args: &[&str], input: Option<&str>) -> Result<String> {
    let mut child = crate::platform::quiet(&mut Command::new("git"))
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        // 살펴보기만 할 때는 index를 잠그지 않아 일하는 에이전트의 git과 부딪치지 않는다.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context(t!("git을 실행하지 못함"))?;
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        // 먼저 끝난 git은 아래의 종료 코드로 알 수 있다.
        let _ = pipe.write_all(text.as_bytes());
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        bail!("git {}: {}", args.first().unwrap_or(&""), String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// worktree 안에서 불러도 원래 저장소의 루트를 돌려준다.
pub fn main_root(cwd: &Path) -> Result<PathBuf> {
    let list = worktrees(cwd)?;
    Ok(list.into_iter().next().context(t!("worktree 목록이 비어 있음"))?.path)
}

pub fn current_branch(cwd: &Path) -> Option<String> {
    let b = git(cwd, &["branch", "--show-current"]).ok()?;
    Some(b.trim().to_string()).filter(|b| !b.is_empty())
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Worktree {
    pub path: PathBuf,
    pub branch: Option<String>,
    pub locked: bool,
}

/// Git은 Windows에서도 `/`로 답한다. OS에 맞는 구분자로 바꾼다.
pub fn native(path: &str) -> PathBuf {
    Path::new(path).components().collect()
}

pub fn worktrees(cwd: &Path) -> Result<Vec<Worktree>> {
    let mut list: Vec<Worktree> = Vec::new();
    for line in git(cwd, &["worktree", "list", "--porcelain"])?.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            list.push(Worktree { path: native(p), branch: None, locked: false });
        } else if let (true, Some(w)) = (line == "locked" || line.starts_with("locked "), list.last_mut()) {
            w.locked = true;
        } else if let (Some(b), Some(w)) = (line.strip_prefix("branch refs/heads/"), list.last_mut()) {
            w.branch = Some(b.to_string());
        }
    }
    Ok(list)
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Branch {
    pub name: String,
    /// 원격에만 있으면 `origin/이름`.
    pub remote: Option<String>,
    pub at: u64,
}

/// 최근에 커밋한 순서의 브랜치. 로컬에 있는 것은 원격 쪽을 뺀다.
pub fn branches(cwd: &Path) -> Result<Vec<Branch>> {
    let text = git(cwd, &["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(committerdate:unix)", "refs/heads", "refs/remotes"])?;
    let rows: Vec<(&str, u64)> =
        text.lines().filter_map(|l| l.split_once('\t')).map(|(r, t)| (r, t.parse().unwrap_or(0))).collect();
    let mut seen: std::collections::HashSet<&str> = rows.iter().filter_map(|r| r.0.strip_prefix("refs/heads/")).collect();
    let mut out = Vec::new();
    for (r, at) in rows {
        if let Some(name) = r.strip_prefix("refs/heads/") {
            out.push(Branch { name: name.into(), remote: None, at });
        } else if let Some((full, name)) = r.strip_prefix("refs/remotes/").and_then(|f| Some((f, f.split_once('/')?.1)))
            && name != "HEAD"
            && seen.insert(name)
        {
            out.push(Branch { name: name.into(), remote: Some(full.into()), at });
        }
    }
    Ok(out)
}

/// PR의 커밋을 받아 worktree를 만들 브랜치와 시작점을 돌려준다.
pub fn fetch_pr(cwd: &Path, number: u64, branch: &str, fork: bool) -> Result<(String, Option<String>)> {
    let remotes = git(cwd, &["remote"])?;
    let remote = remotes.lines().find(|r| *r == "origin").or(remotes.lines().next()).context(t!("원격 저장소가 없음"))?;
    if remote.starts_with('-') {
        bail!("{}", tr!("쓸 수 없는 원격 이름: {0}", remote));
    }
    // fork의 브랜치 이름은 `main`일 수도 있어 그대로 쓰지 않는다.
    let local = if fork { format!("pr-{number}") } else { branch.to_string() };
    git(cwd, &["check-ref-format", "--branch", &local]).context(t!("잘못된 브랜치 이름"))?;
    if git(cwd, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{local}")]).is_ok() {
        return Ok((local, None));
    }
    let (from, to) = if fork {
        (format!("refs/pull/{number}/head"), format!("refs/heads/{local}"))
    } else {
        (format!("refs/heads/{branch}"), format!("refs/remotes/{remote}/{branch}"))
    };
    git(cwd, &["fetch", "--quiet", remote, &format!("+{from}:{to}")])?;
    Ok((local, (!fork).then_some(to)))
}

pub struct Created {
    pub path: PathBuf,
    pub branch: String,
    pub base_commit: Option<String>,
    pub is_new: bool,
}

/// 브랜치용 worktree를 만든다. `explicit`이면 사용자가 준 이름이라 이미 있는 브랜치를
/// 그대로 쓰고, 아니면 겹칠 때 `-2`를 붙인다. 폴더 이름은 브랜치에서 `minnow/`를 뺀 것이다.
pub fn create_worktree(cwd: &Path, dir: &Path, branch: &str, base: Option<&str>, explicit: bool) -> Result<Created> {
    // 여러 worker가 동시에 같은 이름을 고르지 않게 한다.
    static LOCK: Mutex<()> = Mutex::new(());
    let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if branch.starts_with('-') || base.is_some_and(|b| b.starts_with('-')) {
        bail!("{}", t!("브랜치 이름은 '-'로 시작할 수 없음"));
    }
    git(cwd, &["check-ref-format", "--branch", branch]).context(t!("잘못된 브랜치 이름"))?;
    let list = worktrees(cwd)?;
    if let (true, Some(w)) = (explicit, list.iter().find(|w| w.branch.as_deref() == Some(branch))) {
        return Ok(Created { path: w.path.clone(), branch: branch.into(), base_commit: None, is_new: false });
    }
    let exists = |b: &str| git(cwd, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{b}")]).is_ok();
    let folder = |b: &str| -> String {
        let b = b.strip_prefix(crate::workspace::PREFIX).unwrap_or(b);
        b.chars().map(|c| if c.is_alphanumeric() || "._-".contains(c) { c } else { '-' }).collect()
    };
    let numbered = |s: &str, n: u32| if n == 1 { s.to_string() } else { format!("{s}-{n}") };
    let (branch, path) = (1..1000)
        .map(|n| {
            let b = if explicit { branch.to_string() } else { numbered(branch, n) };
            let f = if explicit { numbered(&folder(branch), n) } else { folder(&b) };
            (b, dir.join(f))
        })
        .find(|(b, p)| !p.exists() && (explicit || !exists(b)))
        .context(t!("쓸 수 있는 이름이 없음"))?;
    let target = path.to_str().context(t!("경로가 UTF-8이 아님"))?;
    let old = exists(&branch);
    if old {
        git(cwd, &["worktree", "add", target, &branch])?;
    } else {
        git(cwd, &["worktree", "add", "-b", &branch, target, base.unwrap_or("HEAD")])?;
    }
    let base_commit = if old {
        git(cwd, &["merge-base", base.unwrap_or("HEAD"), &branch]).ok()
    } else {
        git(&path, &["rev-parse", "HEAD"]).ok()
    };
    Ok(Created { path, branch, base_commit: base_commit.map(|s| s.trim().to_string()), is_new: true })
}

/// 브랜치 이름이나 경로로 worktree를 찾는다. 원래 저장소는 제외한다.
pub fn find_worktree(cwd: &Path, target: &str) -> Result<Worktree> {
    let same = |p: &Path| match (p.canonicalize(), cwd.join(target).canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    worktrees(cwd)?
        .into_iter()
        .skip(1)
        .find(|w| w.branch.as_deref() == Some(target) || same(&w.path))
        .with_context(|| tr!("worktree를 찾지 못함: {0}", target))
}

/// worktree 폴더 전체를 지운다. 브랜치는 남긴다. 확인은 호출한 쪽이 먼저 한다.
pub fn remove_worktree(root: &Path, w: &Worktree) -> Result<()> {
    if w.locked {
        bail!("{}", t!("git worktree lock으로 잠긴 worktree"));
    }
    if root.starts_with(&w.path) {
        bail!("{}", t!("원래 저장소를 포함한 폴더는 지울 수 없음"));
    }
    // 이름부터 바꿔 본다. 사용 중인 파일이 있으면 여기서 실패하므로 반쯤 지워지지 않는다.
    let trash = w.path.with_file_name(format!(".minnow-deleting-{}", crate::proto::now_ms()));
    let mut renamed = std::fs::rename(&w.path, &trash);
    for _ in 0..20 {
        if renamed.is_ok() {
            break;
        }
        // 방금 끝낸 프로세스가 파일을 놓을 때까지 잠깐 기다린다.
        std::thread::sleep(std::time::Duration::from_millis(100));
        renamed = std::fs::rename(&w.path, &trash);
    }
    renamed
        .with_context(|| tr!("다른 프로그램이 {0}를 쓰고 있어 지우지 못함", w.path.display()))?;
    let path = w.path.to_str().context(t!("경로가 UTF-8이 아님"))?;
    git(root, &["worktree", "remove", "--force", path])?;
    // 심볼릭 링크와 junction은 링크만 지우고 대상은 따라가지 않는다.
    std::fs::remove_dir_all(&trash).with_context(|| tr!("일부를 지우지 못함: {0}", trash.display()))
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct DiffLine {
    pub text: String,
    /// 메모를 달 수 있는 줄의 파일과 줄 번호(지운 줄은 이전 번호).
    pub at: Option<(String, usize)>,
}

pub fn diff(cwd: &Path, base: Option<&str>) -> Result<Vec<DiffLine>> {
    let root = PathBuf::from(git(cwd, &["rev-parse", "--show-toplevel"])?.trim());
    let text = git(&root, &["diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base.unwrap_or("HEAD")])?;
    let mut lines = parse_diff(&text);
    for file in git(&root, &["ls-files", "-z", "--others", "--exclude-standard"])?.split('\0').filter(|f| !f.is_empty()) {
        lines.push(DiffLine { text: format!("untracked {file}"), at: None });
        let path = root.join(file);
        let small = path.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() < 256 * 1024);
        match std::fs::read_to_string(&path) {
            Ok(body) if small => lines.extend(
                body.lines()
                    .enumerate()
                    .map(|(i, l)| DiffLine { text: format!("+{l}"), at: Some((file.to_string(), i + 1)) }),
            ),
            _ => lines.push(DiffLine { text: t!("(내용 생략)").into(), at: None }),
        }
    }
    Ok(lines)
}

pub fn parse_diff(text: &str) -> Vec<DiffLine> {
    let (mut old_file, mut file) = (String::new(), String::new());
    let (mut old, mut new) = (0usize, 0usize);
    let (mut old_left, mut new_left) = (0usize, 0usize);
    let mut out = Vec::new();
    for line in text.lines() {
        let mut at = None;
        if old_left + new_left > 0 {
            match line.as_bytes().first() {
                Some(b'+') => {
                    at = Some((file.clone(), new));
                    new += 1;
                    new_left = new_left.saturating_sub(1);
                }
                Some(b'-') => {
                    at = Some((old_file.clone(), old));
                    old += 1;
                    old_left = old_left.saturating_sub(1);
                }
                Some(b'\\') => {}
                _ => {
                    at = Some((file.clone(), new));
                    old += 1;
                    new += 1;
                    old_left = old_left.saturating_sub(1);
                    new_left = new_left.saturating_sub(1);
                }
            }
        } else if let Some(f) = line.strip_prefix("--- ") {
            old_file = f.trim_end().trim_start_matches("a/").to_string();
        } else if let Some(f) = line.strip_prefix("+++ ") {
            file = f.trim_end().trim_start_matches("b/").to_string();
        } else if let Some(h) = line.strip_prefix("@@ -") {
            let range = |s: &str| {
                let mut p = s.trim_start_matches('+').split(',').map(|n| n.parse().unwrap_or(0));
                (p.next().unwrap_or(0), p.next().unwrap_or(1))
            };
            let mut parts = h.split(' ');
            (old, old_left) = range(parts.next().unwrap_or(""));
            (new, new_left) = range(parts.next().unwrap_or(""));
        }
        out.push(DiffLine { text: line.to_string(), at });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_line_numbers() {
        let d = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,3 +3,3 @@ fn\n keep\n--- old\n+new\n last\n";
        let l = parse_diff(d);
        let at = |i: usize| l[i].at.clone().map(|(_, n)| n);
        assert_eq!((at(3), at(4), at(5), at(6), at(7)), (None, Some(3), Some(4), Some(4), Some(5)));
        assert_eq!(l[6].at.as_ref().unwrap().0, "x");
    }

    #[test]
    fn worktree_lifecycle() {
        let base = std::env::temp_dir().join(format!("minnow-git-{}-{}", std::process::id(), crate::proto::now_ms()));
        let repo = base.join("저장소");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]).unwrap();
        std::fs::write(repo.join("a.txt"), "1\n").unwrap();
        git(&repo, &["add", "."]).unwrap();
        git(&repo, &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "x"]).unwrap();

        let dir = repo.join(".worktrees");
        let c = create_worktree(&repo, &dir, "minnow/fix-it", None, false).unwrap();
        assert!(c.is_new && c.path.ends_with(".worktrees/fix-it") && c.base_commit.is_some());
        let second = create_worktree(&repo, &dir, "minnow/fix-it", None, false).unwrap();
        assert!(second.branch == "minnow/fix-it-2" && second.path.ends_with("fix-it-2"));
        assert!(!create_worktree(&repo, &dir, "minnow/fix-it", None, true).unwrap().is_new);
        assert!(create_worktree(&repo, &dir, "feat/한글", None, true).unwrap().path.ends_with("feat-한글"));
        assert!(create_worktree(&repo, &dir, "-x", None, true).is_err());
        assert_eq!(main_root(&c.path).unwrap(), main_root(&repo).unwrap());

        let root = main_root(&repo).unwrap();
        let w = find_worktree(&repo, "minnow/fix-it").unwrap();
        let warn = |w: &Worktree, copied: &[(String, u64)]| crate::workspace::removal_warnings(w, &root, copied, false).unwrap();
        assert!(warn(&w, &[]).is_empty());
        std::fs::write(repo.join(".env"), "A=1").unwrap();
        std::fs::write(repo.join(".git/info/exclude"), ".env\n").unwrap();
        let copied = crate::workspace::copy_files(&repo, &w.path, &[".env".into(), "none".into()]).unwrap();
        assert!(copied.len() == 1 && warn(&w, &copied).is_empty());
        std::fs::write(w.path.join(".env"), "A=2").unwrap();
        std::fs::write(w.path.join("새 파일.txt"), "가\n나\n").unwrap();
        std::fs::write(w.path.join("a.txt"), "2\n").unwrap();
        let d = diff(&w.path, c.base_commit.as_deref()).unwrap();
        assert_eq!(d.last().unwrap().at, Some(("새 파일.txt".into(), 2)));
        assert_eq!(warn(&w, &copied).len(), 3);
        git(&w.path, &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-am", "y"]).unwrap();
        assert!(warn(&w, &[]).iter().any(|s| s.contains("병합 안 된 커밋 1개")));

        // 링크는 링크만 지워지고 대상은 남아야 한다.
        let outside = base.join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("keep"), "x").unwrap();
        #[cfg(windows)]
        {
            let ok = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(w.path.join("link")).arg(&outside).output().unwrap();
            assert!(ok.status.success());
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, w.path.join("link")).unwrap();
        // 읽기 전용 파일도 지워야 한다.
        let mut p = std::fs::metadata(w.path.join("a.txt")).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(w.path.join("a.txt"), p).unwrap();
        remove_worktree(&root, &w).unwrap();
        assert!(!w.path.exists() && outside.join("keep").exists());
        assert!(find_worktree(&repo, "minnow/fix-it").is_err());
        assert!(git(&repo, &["rev-parse", "--verify", "refs/heads/minnow/fix-it"]).is_ok());
        assert!(find_worktree(&repo, "main").is_err());
        std::fs::remove_dir_all(&base).unwrap();
    }
}
