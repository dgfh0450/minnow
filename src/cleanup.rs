//! worktree 정리 화면에 보일 정보. 읽기만 하고, 지우는 일은 데몬의 삭제 확인을 거친다.
//! `gh`는 부르지 않는다. PR 상태는 데몬이 마지막으로 확인한 값을 쓴다.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::UNIX_EPOCH,
};

use anyhow::Result;
use serde::Serialize;

use crate::{
    git,
    proto::{AgentInfo, Client, Op, Space},
    workspace,
};

#[derive(Clone, Debug, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Candidate {
    pub id: String,
    /// 병합된 PR이거나, 만든 뒤의 커밋이 모두 원래 저장소에 들어갔다.
    pub merged: bool,
    /// 에이전트가 움직였거나 커밋한 마지막 시각.
    pub used: u64,
    /// 지우면 잃는 것.
    pub warnings: Vec<String>,
    /// `git worktree lock`으로 잠겼다.
    pub locked: bool,
    /// 살펴보지 못한 까닭. 이때는 고를 수 없다.
    pub error: Option<String>,
}

pub fn list(client: &mut Client) -> Result<Vec<Candidate>> {
    let spaces: Vec<Space> = client.get(Op::Spaces)?;
    let agents: Vec<AgentInfo> = client.get(Op::List)?;
    let mut last: BTreeMap<&str, u64> = BTreeMap::new();
    for a in &agents {
        let t = last.entry(&a.space).or_default();
        *t = a.since.max(*t);
    }
    let todo = Mutex::new(spaces.iter().filter(|x| x.linked && !x.path.as_os_str().is_empty()));
    let out = Mutex::new(Vec::new());
    // git은 대개 기다리는 시간이라 몇 개씩 함께 돌린다. 일하는 에이전트를 밀어내지 않게 넷까지만.
    thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                loop {
                    let Some(x) = todo.lock().unwrap_or_else(|e| e.into_inner()).next() else { break };
                    let used = last.get(x.id.as_str()).copied().unwrap_or(0);
                    let c = look(x, used).unwrap_or_else(|e| Candidate { id: x.id.clone(), used, error: Some(format!("{e:#}")), ..Default::default() });
                    out.lock().unwrap_or_else(|e| e.into_inner()).push(c);
                }
            });
        }
    });
    Ok(out.into_inner().unwrap_or_else(|e| e.into_inner()))
}

fn look(x: &Space, used: u64) -> Result<Candidate> {
    let w = git::find_worktree(&x.path, &x.path.to_string_lossy())?;
    let root = git::main_root(&w.path)?;
    let head = git::git(&w.path, &["rev-parse", "HEAD"])?;
    let head = head.trim();
    let by_pr = x.pr.as_ref().is_some_and(|p| p.state == "MERGED" && p.head == head);
    let warnings = workspace::removal_warnings(&w, &root, &x.copied, by_pr)?;
    let merged = by_pr || merged_here(&root, x.base_commit.as_deref(), head);
    // HEAD 기록은 커밋, 전환, 초기화 때마다 바뀐다.
    let log = git::git(&w.path, &["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"])?;
    let touched = fs::metadata(log.trim()).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
    Ok(Candidate { id: x.id.clone(), merged, used: used.max(touched.map_or(0, |t| t.as_millis() as u64)), warnings, locked: w.locked, error: None })
}

/// 만든 뒤에 커밋한 것이 있고 모두 원래 저장소의 HEAD나 원격 기본 브랜치에 들어갔는지.
fn merged_here(root: &Path, base: Option<&str>, head: &str) -> bool {
    base.is_some_and(|b| b != head)
        && ["HEAD", "refs/remotes/origin/HEAD"].iter().any(|to| git::git(root, &["merge-base", "--is-ancestor", head, to]).is_ok())
}

/// 폴더의 크기. 심볼릭 링크와 junction은 따라가지 않는다. 그만두면 None.
pub fn size(dir: &Path, stop: &AtomicBool) -> Option<u64> {
    let mut sum = 0;
    let mut todo: Vec<PathBuf> = vec![dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf())];
    #[cfg(unix)]
    let mut seen = std::collections::HashSet::new();
    while let Some(d) = todo.pop() {
        if stop.load(Ordering::Relaxed) {
            return None;
        }
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() {
                todo.push(e.path());
            } else if kind.is_file()
                && let Ok(m) = e.metadata()
            {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    // 이 worktree 바깥과 함께 쓰는 파일도 한 번은 센다.
                    if m.nlink() > 1 && !seen.insert((m.dev(), m.ino())) {
                        continue;
                    }
                }
                sum += m.len();
            }
        }
    }
    Some(sum)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_merged_and_measures() {
        let base = std::env::temp_dir().join(format!("minnow-cleanup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let repo = base.join("저장소");
        fs::create_dir_all(&repo).unwrap();
        let g = |d: &Path, a: &[&str]| git::git(d, &[&["-c", "user.name=t", "-c", "user.email=t@example.invalid"], a].concat()).unwrap();
        g(&repo, &["init", "-q", "-b", "main"]);
        g(&repo, &["commit", "-q", "--allow-empty", "-m", "a"]);
        let c = git::create_worktree(&repo, &base.join("w"), "minnow/x", None, false).unwrap();
        let x = Space { id: "w1".into(), path: c.path.clone(), linked: true, base_commit: c.base_commit, ..Default::default() };
        // 아직 아무것도 커밋하지 않은 것은 병합된 것이 아니다.
        let fresh = look(&x, 5).unwrap();
        assert!(!fresh.merged && fresh.warnings.is_empty() && fresh.used > 5 && !fresh.locked);
        fs::write(c.path.join("a.bin"), vec![0; 3000]).unwrap();
        g(&c.path, &["add", "."]);
        g(&c.path, &["commit", "-q", "-m", "b"]);
        let ahead = look(&x, 0).unwrap();
        assert!(!ahead.merged && ahead.warnings.len() == 1);
        g(&repo, &["merge", "-q", "--no-ff", "-m", "m", "minnow/x"]);
        let done = look(&x, 0).unwrap();
        assert!(done.merged && done.warnings.is_empty());

        // 링크 너머는 세지 않는다.
        let outside = base.join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("big"), vec![0; 90_000]).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(c.path.join("link")).arg(&outside).output().unwrap().status.success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, c.path.join("link")).unwrap();
        let n = size(&c.path, &AtomicBool::new(false)).unwrap();
        assert!((3000..90_000).contains(&n), "{n}");
        assert!(size(&c.path, &AtomicBool::new(true)).is_none());
        g(&repo, &["worktree", "lock", &c.path.to_string_lossy()]);
        assert!(look(&x, 0).unwrap().locked);
        fs::remove_dir_all(base).unwrap();
    }
}
