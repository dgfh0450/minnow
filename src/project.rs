//! 프로젝트 추가: 고른 폴더가 무엇인지 살피고, 주소로 저장소를 복제한다.

use std::{
    env, fs,
    io::Read,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail};
use serde::Serialize;

use crate::{git, platform};

const DEPTH: usize = 3;
const MOST: usize = 100;
/// 폴더가 아주 크면 여기까지만 찾는다.
const PATIENCE: Duration = Duration::from_secs(10);
/// 홈 폴더 바로 아래의 개인 폴더. macOS는 이것을 읽을 때마다 허락을 묻는다. 저장소를 찾으려고 들어가지 않는다.
const PRIVATE: &[&str] = &["Pictures", "Music", "Movies", "Library"];

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "FolderScan"))]
pub struct Scan {
    pub path: PathBuf,
    /// Git 저장소면 그 루트. worktree나 하위 폴더를 골라도 원래 저장소를 가리킨다.
    pub root: Option<PathBuf>,
    /// 저장소가 아닌 폴더 안에서 찾은 저장소.
    pub repos: Vec<PathBuf>,
}

/// 창 안에서 폴더를 고를 때 보여 주는 한 단계.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "FolderList"))]
pub struct Listing {
    pub path: PathBuf,
    pub parent: Option<PathBuf>,
    pub dirs: Vec<Dir>,
    /// 파일을 고를 때만 채운다. 이름만 담는다.
    pub files: Vec<String>,
    /// 폴더가 아니라 파일의 경로를 적었으면 그 파일. `path`는 그 파일이 든 폴더다.
    pub file: Option<PathBuf>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "FolderEntry"))]
pub struct Dir {
    pub name: String,
    pub path: PathBuf,
    /// Git 저장소면 true.
    pub repo: bool,
}

/// 창 안에서 폴더나 파일을 고를 때 쓴다. 비우면 홈 폴더. 숨김 폴더는 뺀다.
pub fn list(path: Option<&Path>, files: bool) -> Result<Listing> {
    let mut path = match path.filter(|p| !p.as_os_str().is_empty()) {
        Some(p) => std::path::absolute(p)?,
        None => env::home_dir().context(t!("홈 폴더를 찾지 못함"))?,
    };
    let mut file = None;
    if files && path.is_file() {
        let dir = path.parent().context(t!("잘못된 경로"))?.to_path_buf();
        file = Some(std::mem::replace(&mut path, dir));
    }
    if !path.is_dir() {
        bail!("{}", if files { tr!("파일이나 폴더를 찾을 수 없음: {0}", path.display()) } else { tr!("폴더를 찾을 수 없음: {0}", path.display()) });
    }
    let home = env::home_dir();
    let (dirs, others): (Vec<PathBuf>, Vec<PathBuf>) = fs::read_dir(&path)?.filter_map(Result::ok).map(|e| e.path()).partition(|p| p.is_dir());
    let mut dirs: Vec<Dir> = dirs
        .into_iter()
        .filter_map(|p| {
            let name = p.file_name()?.to_string_lossy().into_owned();
            // 홈 폴더를 보여 주는 것만으로 허락을 묻는 창이 뜨지 않게, 그 안은 들여다보지 않는다.
            (!name.starts_with('.')).then(|| Dir { repo: home.as_ref() != Some(&path) && p.join(".git").exists(), name, path: p })
        })
        .collect();
    dirs.sort_by_key(|d| d.name.to_lowercase());
    let parent = path.parent().map(Path::to_path_buf);
    let mut names: Vec<String> = if files { others.iter().filter_map(|p| Some(p.file_name()?.to_string_lossy().into_owned())).collect() } else { Vec::new() };
    names.sort_by_key(|n| n.to_lowercase());
    Ok(Listing { path, parent, dirs, files: names, file })
}

pub fn scan(path: &Path) -> Result<Scan> {
    if !path.is_dir() {
        bail!("{}", tr!("폴더를 찾을 수 없음: {0}", path.display()));
    }
    let path = std::path::absolute(path)?;
    match git::main_root(&path) {
        Ok(root) => return Ok(Scan { path, root: Some(root), repos: Vec::new() }),
        // 저장소인데 Git이 거절했으면(소유자가 다름 등) 일반 폴더로 다루지 않고 까닭을 보여 준다.
        Err(e) if path.ancestors().any(|a| a.join(".git").exists()) => return Err(e),
        Err(_) => {}
    }
    let (mut repos, start) = (Vec::new(), Instant::now());
    let home = env::home_dir();
    find(&path, DEPTH, start, &mut repos, home.as_deref());
    repos.sort();
    Ok(Scan { path, root: None, repos })
}

/// 홈 폴더 바로 아래에서 개인 폴더인지. 사용자가 그 폴더를 직접 고른 것은 여기에 해당하지 않는다.
fn is_private(home: Option<&Path>, dir: &Path, name: &str) -> bool {
    home == Some(dir) && PRIVATE.contains(&name)
}

fn find(dir: &Path, depth: usize, start: Instant, out: &mut Vec<PathBuf>, home: Option<&Path>) {
    let Ok(list) = fs::read_dir(dir) else { return };
    for e in list.flatten() {
        let name = e.file_name();
        // file_type은 링크를 따라가지 않는다. junction도 폴더로 치지 않는다.
        if !e.file_type().is_ok_and(|t| t.is_dir()) || name.to_string_lossy().starts_with('.') || name == "node_modules" || name == "target" {
            continue;
        }
        if is_private(home, dir, &name.to_string_lossy()) {
            continue;
        }
        if out.len() >= MOST || start.elapsed() > PATIENCE {
            return;
        }
        let p = e.path();
        // `.git`이 파일이면 다른 저장소의 worktree나 submodule이다.
        if p.join(".git").is_dir() {
            out.push(p);
        } else if depth > 1 && !p.join(".git").exists() {
            find(&p, depth - 1, start, out, home);
        }
    }
}

/// 주소를 `parent/name`으로 복제한다. 그만두거나 실패하면 만들던 폴더를 치운다.
pub fn clone(url: &str, parent: &Path, name: &str, stop: &AtomicBool, mut say: impl FnMut(&str)) -> Result<PathBuf> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') {
        bail!("{}", t!("Git 주소를 확인하세요"));
    }
    if !parent.is_absolute() || !parent.is_dir() {
        bail!("{}", tr!("복제할 상위 폴더를 찾을 수 없음: {0}", parent.display()));
    }
    let mut parts = Path::new(name).components();
    if name.starts_with('-') || !matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None)) {
        bail!("{}", tr!("폴더 이름으로 쓸 수 없음: {0}", name));
    }
    let to = parent.join(name);
    // 이 뒤로는 우리가 만든 폴더라서 실패했을 때 지워도 된다.
    fs::create_dir(&to).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => anyhow::anyhow!("{}", tr!("이 폴더에 \"{0}\"이(가) 이미 있습니다. 다른 폴더 이름을 쓰세요.", name)),
        _ => anyhow::Error::new(e).context(t!("폴더를 만들지 못함")),
    })?;
    let done = run(url, &to, stop, &mut say);
    if done.is_err() {
        // 끝난 git이 파일을 놓을 때까지 잠깐 걸릴 수 있다.
        for _ in 0..20 {
            if fs::remove_dir_all(&to).is_ok() || !to.exists() {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
    done.map(|()| to)
}

fn run(url: &str, to: &Path, stop: &AtomicBool, say: &mut impl FnMut(&str)) -> Result<()> {
    let mut cmd = Command::new("git");
    cmd.args(["clone", "--progress", "--", url]).arg(to).env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C");
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    let mut child = platform::own_group(platform::quiet(&mut cmd)).spawn().context(t!("git을 실행하지 못함"))?;
    // git은 받는 일을 다른 프로세스에 맡기므로 함께 끝낼 수 있게 묶는다.
    let group = platform::Group::of(&child).inspect_err(|_| drop(child.kill()))?;
    let mut pipe = child.stderr.take().context(t!("출력을 읽지 못함"))?;
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    thread::spawn(move || {
        let mut buf = [0; 4096];
        while let Ok(n @ 1..) = pipe.read(&mut buf) {
            if tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    let (mut log, mut line) = (Vec::<String>::new(), Vec::new());
    loop {
        if stop.load(Ordering::Relaxed) {
            group.kill();
            let _ = child.wait();
            bail!("{}", t!("취소했습니다"));
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(bytes) => {
                for b in bytes {
                    if b != b'\r' && b != b'\n' {
                        line.push(b);
                        continue;
                    }
                    let text = String::from_utf8_lossy(&std::mem::take(&mut line)).trim().to_string();
                    if text.contains('%') {
                        say(&text);
                    } else if !text.is_empty() {
                        log.push(text);
                    }
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(_) => break,
        }
    }
    if child.wait()?.success() {
        return Ok(());
    }
    log.extend(Some(String::from_utf8_lossy(&line).trim().to_string()).filter(|s| !s.is_empty()));
    log.retain(|l| !l.starts_with("Cloning into"));
    bail!("{}", tr!("복제하지 못했습니다\n{0}", log[log.len().saturating_sub(6)..].join("\n")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(at: &Path) {
        fs::create_dir_all(at).unwrap();
        git::git(at, &["init", "-q"]).unwrap();
        git::git(at, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "첫 커밋"]).unwrap();
    }

    #[test]
    fn private_folders_are_skipped_only_directly_under_home() {
        let home = Path::new("/Users/me");
        assert!(is_private(Some(home), home, "Pictures"));
        assert!(is_private(Some(home), home, "Library"));
        // 저장소 안에 같은 이름의 폴더가 있으면 막지 않는다.
        assert!(!is_private(Some(home), &home.join("Desktop/app"), "Pictures"));
        assert!(!is_private(Some(home), home, "Desktop"));
        assert!(!is_private(None, home, "Pictures"));
    }

    #[test]
    fn lists_folders_for_the_in_app_picker() {
        let base = std::env::temp_dir().join(format!("minnow-listing-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        repo(&base.join("zeta"));
        fs::create_dir_all(base.join("Alpha/inner")).unwrap();
        fs::create_dir_all(base.join(".hidden")).unwrap();
        fs::write(base.join("file.txt"), "x").unwrap();
        let l = list(Some(&base), false).unwrap();
        assert_eq!(l.path, std::path::absolute(&base).unwrap());
        assert_eq!(l.parent, base.parent().map(Path::to_path_buf));
        // 파일과 숨김 폴더는 빼고, 이름 순서는 대소문자를 가리지 않는다.
        assert_eq!(l.dirs.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["Alpha", "zeta"]);
        assert!(!l.dirs[0].repo && l.dirs[1].repo);
        assert!(l.files.is_empty() && list(Some(&base.join("file.txt")), false).is_err());
        // 파일을 고를 때는 파일도 나오고, 파일 경로를 주면 그 폴더와 함께 알려 준다.
        let l = list(Some(&base.join("file.txt")), true).unwrap();
        assert_eq!((l.path, l.files, l.file), (std::path::absolute(&base).unwrap(), vec!["file.txt".to_string()], Some(std::path::absolute(base.join("file.txt")).unwrap())));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn scans_and_clones() {
        let base = std::env::temp_dir().join(format!("minnow-project-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        repo(&base.join("한글 폴더/a"));
        repo(&base.join("한글 폴더/묶음/b"));
        repo(&base.join("한글 폴더/node_modules/c"));
        fs::create_dir_all(base.join("빈")).unwrap();
        let s = scan(&base.join("한글 폴더")).unwrap();
        assert!(s.root.is_none());
        assert_eq!(s.repos, [base.join("한글 폴더/a"), base.join("한글 폴더/묶음/b")].map(|p| p.components().collect::<PathBuf>()));
        assert!(scan(&base.join("한글 폴더/a")).unwrap().root.is_some());
        assert!(scan(&base.join("없음")).is_err());

        let (go, url) = (AtomicBool::new(false), base.join("한글 폴더/a").display().to_string());
        let to = clone(&url, &base, "복제본", &go, |_| {}).unwrap();
        assert!(git::main_root(&to).is_ok());
        // 이미 있는 폴더는 건드리지 않는다.
        assert!(clone(&url, &base, "빈", &go, |_| {}).is_err() && base.join("빈").exists());
        for bad in ["..", "a/b", "", "-x"] {
            assert!(clone(&url, &base, bad, &go, |_| {}).is_err());
        }
        // 실패하거나 그만두면 남기지 않는다.
        assert!(clone(&base.join("없는 저장소").display().to_string(), &base, "실패", &go, |_| {}).is_err() && !base.join("실패").exists());
        assert!(clone(&url, &base, "취소", &AtomicBool::new(true), |_| {}).is_err() && !base.join("취소").exists());
        assert!(clone("--upload-pack=x", &base, "옵션", &go, |_| {}).is_err() && !base.join("옵션").exists());
        fs::remove_dir_all(base).unwrap();
    }
}
