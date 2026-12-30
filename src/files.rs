//! 파일 목록, 내용 검색, 파일 만들기·이름 바꾸기·지우기. 창에서 사용자가 고른 것만 바꾼다.
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Component, Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use anyhow::{Context, Result, bail};
use serde::Serialize;

use crate::{git::git, platform};

const MAX_FILES: usize = 50_000;
const MAX_HITS: usize = 2000;

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Files {
    /// root에서의 경로. 구분자는 `/`.
    pub list: Vec<String>,
    pub more: bool,
}

/// 빨리 열기에 쓰는 파일 목록. `.gitignore`에 걸린 것은 뺀다.
pub fn files(root: &Path) -> Files {
    let run = |args: &[&str]| git(root, &[&["--no-optional-locks", "ls-files", "-z"], args].concat());
    let mut list: Vec<String> = match run(&["--cached", "--others", "--exclude-standard"]) {
        Ok(text) => {
            let gone = run(&["--deleted"]).unwrap_or_default();
            let mut seen: HashSet<&str> = gone.split('\0').collect();
            text.split('\0').filter(|p| !p.is_empty() && seen.insert(p)).take(MAX_FILES + 1).map(str::to_string).collect()
        }
        Err(_) => {
            let mut out = Vec::new();
            walk(root, "", &mut out);
            out
        }
    };
    let more = list.len() > MAX_FILES;
    list.truncate(MAX_FILES);
    Files { list, more }
}

/// Git 저장소가 아닌 폴더.
fn walk(dir: &Path, at: &str, out: &mut Vec<String>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(kind) = e.file_type() else { continue };
        if out.len() > MAX_FILES {
            return;
        }
        if kind.is_dir() {
            if !matches!(name.as_str(), ".git" | "node_modules" | "target") {
                walk(&e.path(), &format!("{at}{name}/"), out);
            }
        } else {
            out.push(format!("{at}{name}"));
        }
    }
}

#[derive(Debug, Default, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(default)]
pub struct Find {
    pub text: String,
    /// 이 폴더 안에서만. root에서의 경로.
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub folder: Option<String>,
    pub case: bool,
    pub word: bool,
    pub regex: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "FoundLine"))]
pub struct Hit {
    pub path: String,
    pub line: usize,
    /// 편집기의 열 번호(UTF-16, 1부터).
    pub col: usize,
    pub text: String,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Found {
    pub hits: Vec<Hit>,
    pub more: bool,
}

static GREP: Mutex<(u64, Option<Child>)> = Mutex::new((0, None));

/// 내용에서 찾는다. 새 검색을 시작하면 앞의 것은 끝낸다.
pub fn grep(root: &Path, find: &Find) -> Result<Found> {
    if find.text.is_empty() || find.text.contains(['\n', '\0']) {
        return Ok(Found::default());
    }
    let inside = git(root, &["rev-parse", "--is-inside-work-tree"]).is_ok();
    let mut cmd = Command::new("git");
    platform::quiet(&mut cmd).args(["--no-optional-locks", "-c", "core.quotepath=false", "-c", "grep.fullName=false", "grep"]);
    if inside {
        cmd.arg("--untracked");
    } else {
        cmd.args(["--no-index", "--exclude-standard"]);
    }
    cmd.args(["-I", "-n", "-z", "--column", "--no-color", if find.regex { "-E" } else { "-F" }]);
    if !find.case {
        cmd.arg("-i");
    }
    if find.word {
        cmd.arg("-w");
    }
    cmd.args(["-e", &find.text, "--"]);
    if let Some(f) = find.folder.as_ref().filter(|f| !f.is_empty()) {
        cmd.arg(if inside { format!(":(literal){f}") } else { f.clone() });
    }
    cmd.current_dir(root).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let (mine, out, mut err) = {
        let mut slot = GREP.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut old) = slot.1.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        let mut child = cmd.spawn().context(t!("git을 실행하지 못함"))?;
        slot.0 += 1;
        let pipes = (slot.0, child.stdout.take().context(t!("출력 없음"))?, child.stderr.take().context(t!("출력 없음"))?);
        slot.1 = Some(child);
        pipes
    };
    let errors = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = err.read_to_end(&mut s);
        String::from_utf8_lossy(&s).into_owned()
    });
    let (mut found, mut buf, mut out) = (Found::default(), Vec::new(), BufReader::new(out));
    while matches!({ buf.clear(); out.read_until(b'\n', &mut buf) }, Ok(1..)) {
        if found.hits.len() == MAX_HITS {
            found.more = true;
            break;
        }
        found.hits.extend(parse_hit(&buf));
    }
    let mut slot = GREP.lock().unwrap_or_else(|e| e.into_inner());
    if slot.0 != mine {
        bail!("{}", t!("취소됨"));
    }
    let code = slot.1.take().map(|mut c| {
        if found.more {
            let _ = c.kill();
        }
        c.wait().ok().and_then(|s| s.code())
    });
    drop(slot);
    // 1은 찾은 것이 없다는 뜻이다.
    if !found.more && found.hits.is_empty() && !matches!(code.flatten(), Some(0 | 1)) {
        bail!("{}", errors.join().unwrap_or_default().trim());
    }
    Ok(found)
}

/// `경로\0줄\0열\0내용`. 열은 바이트로 온다.
fn parse_hit(raw: &[u8]) -> Option<Hit> {
    let mut p = raw.splitn(4, |b| *b == 0);
    let path = String::from_utf8_lossy(p.next()?).into_owned();
    let mut num = || std::str::from_utf8(p.next()?).ok()?.parse::<usize>().ok();
    let (line, col) = (num()?, num()?);
    let body = raw.splitn(4, |b| *b == 0).nth(3)?;
    let before = String::from_utf8_lossy(&body[..(col - 1).min(body.len())]).into_owned();
    let whole = String::from_utf8_lossy(body);
    // 아주 긴 줄은 찾은 곳 둘레만 보낸다.
    let from = before.chars().count().saturating_sub(60);
    let text: String = whole.trim_end().chars().skip(from).take(240).collect();
    let text = crate::panel::clean(if from > 0 { &text } else { text.trim_start() });
    Some(Hit { path, line, col: before.encode_utf16().count() + 1, text: if from > 0 { format!("…{text}") } else { text } })
}

fn check_name(name: &str) -> Result<()> {
    let bad = name.is_empty()
        || matches!(name, "." | "..")
        || name.chars().any(|c| c.is_control() || matches!(c, '/' | '\\'))
        || (cfg!(windows) && (name.contains(['<', '>', ':', '"', '|', '?', '*']) || name.ends_with(['.', ' '])));
    if bad {
        bail!("{}", tr!("쓸 수 없는 이름: {0}", name));
    }
    Ok(())
}

/// 고칠 대상이 worktree 안에 있는지 본다. 바깥을 가리키는 링크를 거친 경로와 `.git`도 막는다.
fn check_inside(root: &Path, path: &Path) -> Result<()> {
    let up = path.components().any(|c| matches!(c, Component::ParentDir));
    let parent = path.parent().context(t!("잘못된 경로"))?.canonicalize().context(t!("폴더가 없음"))?;
    let top = root.canonicalize()?;
    let rest = parent.strip_prefix(&top).ok().filter(|_| !up).context(t!("이 워크스페이스 밖의 파일은 고치지 않음"))?;
    let name = path.file_name().context(t!("잘못된 경로"))?;
    if rest.iter().chain([name]).any(|p| p.eq_ignore_ascii_case(".git")) {
        bail!("{}", t!(".git 안은 고치지 않음"));
    }
    Ok(())
}

/// `a/b.ts`처럼 적으면 중간 폴더도 만든다.
pub fn create(root: &Path, dir: &Path, name: &str, folder: bool) -> Result<PathBuf> {
    let parts: Vec<&str> = name.trim().split('/').collect();
    parts.iter().try_for_each(|p| check_name(p))?;
    let mut at = dir.to_path_buf();
    for p in &parts[..parts.len() - 1] {
        at.push(p);
        check_inside(root, &at)?;
        if !at.is_dir() {
            fs::create_dir(&at).context(t!("폴더를 만들지 못함"))?;
        }
    }
    at.push(parts[parts.len() - 1]);
    check_inside(root, &at)?;
    let made = if folder { fs::create_dir(&at) } else { fs::File::create_new(&at).map(drop) };
    made.map_err(|e| taken(e, &at))?;
    Ok(at)
}

fn taken(e: std::io::Error, path: &Path) -> anyhow::Error {
    if e.kind() == std::io::ErrorKind::AlreadyExists {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        return anyhow::anyhow!("{}", tr!("같은 이름이 이미 있습니다: {0}", name));
    }
    anyhow::Error::new(e).context(t!("만들지 못함"))
}

pub fn rename(root: &Path, from: &Path, name: &str) -> Result<PathBuf> {
    let name = name.trim();
    check_name(name)?;
    check_inside(root, from)?;
    let to = from.with_file_name(name);
    check_inside(root, &to)?;
    // 대소문자만 바꾸면 같은 파일로 나온다.
    let same = to.canonicalize().ok().is_some_and(|t| from.canonicalize().is_ok_and(|f| f == t));
    if to.symlink_metadata().is_ok() && !same {
        return Err(taken(std::io::ErrorKind::AlreadyExists.into(), &to));
    }
    fs::rename(from, &to).context(t!("이름을 바꾸지 못함. 다른 프로그램이 쓰고 있을 수 있습니다"))?;
    Ok(to)
}

pub fn duplicate(root: &Path, path: &Path) -> Result<PathBuf> {
    check_inside(root, path)?;
    let meta = path.symlink_metadata()?;
    if meta.is_symlink() {
        bail!("{}", t!("링크는 복제하지 않음"));
    }
    let (stem, ext) = match (path.file_stem(), path.extension()) {
        (Some(s), Some(e)) if meta.is_file() => (s.to_string_lossy(), format!(".{}", e.to_string_lossy())),
        _ => (path.file_name().context(t!("잘못된 경로"))?.to_string_lossy(), String::new()),
    };
    let to = (1..1000)
        .map(|n| path.with_file_name(tr!("{0} 복사본{1}{2}", stem, if n == 1 { String::new() } else { format!(" {n}") }, ext)))
        .find(|p| p.symlink_metadata().is_err())
        .context(t!("쓸 수 있는 이름이 없음"))?;
    copy(path, &to)?;
    Ok(to)
}

/// 링크는 따라가지 않고 건너뛴다.
fn copy(from: &Path, to: &Path) -> Result<()> {
    if !from.is_dir() {
        fs::copy(from, to).context(t!("복제하지 못함"))?;
        return Ok(());
    }
    fs::create_dir(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        if !e.file_type()?.is_symlink() {
            copy(&e.path(), &to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// 휴지통으로 보낸다. `forever`면 바로 지우며, 부르기 전에 확인받는다.
pub fn remove(root: &Path, path: &Path, forever: bool) -> Result<()> {
    check_inside(root, path)?;
    let meta = path.symlink_metadata().context(t!("파일이 없음"))?;
    if path.canonicalize().ok() == root.canonicalize().ok() {
        bail!("{}", t!("워크스페이스 폴더는 여기서 지우지 않음"));
    }
    if !forever {
        return platform::trash(path);
    }
    if meta.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path).or_else(|_| fs::remove_dir(path)) }
        .context(t!("지우지 못함"))
}

/// 터미널에 나온 글이 가리키는 파일. 다른 컴퓨터의 경로는 보지도 않는다.
pub fn resolve(bases: &[PathBuf], names: &[String]) -> Option<PathBuf> {
    for name in names {
        if name.len() > 1000 || name.starts_with("\\\\") || name.starts_with("//") {
            continue;
        }
        let path = match name.strip_prefix("~/").or(name.strip_prefix("~\\")) {
            Some(rest) => std::env::home_dir()?.join(rest),
            None => PathBuf::from(name),
        };
        let tries: Vec<PathBuf> = if path.is_absolute() { vec![path] } else { bases.iter().map(|b| b.join(&path)).collect() };
        if let Some(p) = tries.into_iter().find(|p| p.is_file()) {
            // `..`를 정리해 같은 파일이 두 탭으로 열리지 않게 한다.
            let mut out = PathBuf::new();
            for c in p.components() {
                match c {
                    Component::ParentDir => drop(out.pop()),
                    Component::CurDir => {}
                    c => out.push(c),
                }
            }
            return Some(out);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_changes_files() {
        let base = std::env::temp_dir().join(format!("minnow-files-{}-{}", std::process::id(), crate::proto::now_ms()));
        let dir = base.join("저장소");
        fs::create_dir_all(dir.join("src/한 글")).unwrap();
        fs::write(dir.join("src/한 글/a.ts"), "x\n  가나 Total = total;\n").unwrap();
        fs::write(dir.join("b.txt"), format!("{} total\n", "가".repeat(400))).unwrap();
        fs::write(base.join("outside.txt"), "total").unwrap();
        let q = |t: &str| Find { text: t.into(), ..Default::default() };
        let paths = |f: &Found| f.hits.iter().map(|h| h.path.clone()).collect::<Vec<_>>();
        // Git 저장소가 아니어도 찾는다.
        assert_eq!(grep(&dir, &q("total")).unwrap().hits.len(), 2);
        assert_eq!(files(&dir).list.len(), 2);

        git(&dir, &["init", "-b", "main"]).unwrap();
        fs::write(dir.join(".gitignore"), "ignored/\n").unwrap();
        fs::create_dir(dir.join("ignored")).unwrap();
        fs::write(dir.join("ignored/z.txt"), "total").unwrap();
        let f = grep(&dir, &q("total")).unwrap();
        assert_eq!(paths(&f), ["b.txt", "src/한 글/a.ts"]);
        let a = &f.hits[1];
        assert_eq!((a.line, a.col, a.text.as_str()), (2, 6, "가나 Total = total;"));
        assert!(f.hits[0].text.starts_with('…') && f.hits[0].text.ends_with("total") && f.hits[0].col == 402);
        assert_eq!(grep(&dir, &Find { case: true, ..q("Total") }).unwrap().hits.len(), 1);
        assert!(grep(&dir, &Find { word: true, ..q("tota") }).unwrap().hits.is_empty());
        assert_eq!(grep(&dir, &Find { regex: true, ..q("t.tal;$") }).unwrap().hits.len(), 1);
        assert!(grep(&dir, &Find { regex: true, ..q("(") }).is_err());
        assert_eq!(paths(&grep(&dir, &Find { folder: Some("src".into()), ..q("total") }).unwrap()), ["src/한 글/a.ts"]);
        // 옵션처럼 생긴 글도 그대로 찾는다.
        assert!(grep(&dir, &q("--open-files-in-pager=x")).unwrap().hits.is_empty());
        let mut list = files(&dir).list;
        list.sort();
        assert_eq!(list, [".gitignore", "b.txt", "src/한 글/a.ts"]);

        let new = create(&dir, &dir, "lib/새.ts", false).unwrap();
        assert!(new.is_file() && create(&dir, &dir, "lib/새.ts", false).is_err());
        assert!(create(&dir, &dir, "../x", false).is_err() && create(&dir, &base, "x", false).is_err());
        assert!(create(&dir, &dir.join(".git"), "x", false).is_err());
        fs::write(&new, "내용").unwrap();
        let copy = duplicate(&dir, &new).unwrap();
        assert!(copy.ends_with("새 복사본.ts") && fs::read_to_string(&copy).unwrap() == "내용");
        assert!(duplicate(&dir, &new).unwrap().ends_with("새 복사본 2.ts"));
        assert!(rename(&dir, &copy, "새.ts").unwrap_err().to_string().contains("이미 있습니다"));
        assert!(rename(&dir, &copy, "A.ts").is_ok() && rename(&dir, &dir.join("lib/A.ts"), "a.ts").is_ok());
        assert!(duplicate(&dir, &dir.join("lib")).unwrap().join("새.ts").is_file());
        assert!(remove(&dir, &base.join("outside.txt"), true).is_err() && remove(&dir, &dir, true).is_err());
        remove(&dir, &dir.join("lib 복사본"), true).unwrap();
        assert!(!dir.join("lib 복사본").exists());

        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(resolve(std::slice::from_ref(&dir), &s(&["없음", "src/../b.txt"])), Some(dir.join("b.txt")));
        assert_eq!(resolve(std::slice::from_ref(&dir), &s(&["\\\\host\\share\\b.txt", "//host/b.txt", "src"])), None);
        fs::remove_dir_all(base).unwrap();
    }
}
