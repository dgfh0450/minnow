//! 오른쪽 패널의 파일 트리와 변경 목록. 데몬을 거치지 않고 디스크와 git을 직접 읽는다.
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail};

use crate::git::git;

/// 폴더 하나에서 보여 줄 항목 수. `node_modules`처럼 큰 폴더를 펼쳐도 멈추지 않게 한다.
const MAX_ENTRIES: usize = 1000;
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// 추적되지 않는 파일은 이보다 작을 때만 줄 수를 센다.
const MAX_COUNT: u64 = 1024 * 1024;

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub depth: usize,
    pub dir: bool,
    pub open: bool,
}

/// 펼친 폴더까지 한 줄씩 늘어놓는다. 폴더가 먼저, 그다음 이름순이다.
pub fn tree(root: &Path, open: &HashSet<PathBuf>) -> Vec<Entry> {
    fn walk(dir: &Path, depth: usize, open: &HashSet<PathBuf>, out: &mut Vec<Entry>) {
        let Ok(read) = std::fs::read_dir(dir) else { return };
        let mut list: Vec<Entry> = read
            .flatten()
            .filter(|e| e.file_name() != ".git")
            .take(MAX_ENTRIES)
            .map(|e| {
                let path = e.path();
                let dir = path.is_dir();
                Entry { name: clean(&e.file_name().to_string_lossy()), depth, dir, open: dir && open.contains(&path), path }
            })
            .collect();
        list.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase()));
        for e in list {
            let inner = e.open.then(|| e.path.clone());
            out.push(e);
            if let Some(p) = inner {
                walk(&p, depth + 1, open, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, open, &mut out);
    out
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Change {
    /// 저장소 루트에서의 경로. 구분자는 `/`.
    pub path: String,
    /// M 수정, A 추가, D 삭제, U 추적되지 않음.
    pub kind: char,
    pub added: usize,
    pub removed: usize,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
pub struct Changes {
    pub root: PathBuf,
    pub branch: Option<String>,
    pub list: Vec<Change>,
}

/// `git::diff`와 같은 기준(worktree를 만들 때의 커밋, 없으면 HEAD)으로 센다.
pub fn changes(cwd: &Path, base: Option<&str>) -> Result<Changes> {
    // 에이전트의 git 명령과 index.lock을 두고 다투지 않게 한다.
    let run = |cwd: &Path, args: &[&str]| git(cwd, &[&["--no-optional-locks"], args].concat());
    let root = crate::git::native(run(cwd, &["rev-parse", "--show-toplevel"])?.trim());
    let branch = crate::git::current_branch(cwd);
    let base = base.unwrap_or("HEAD");
    let diff = |how: &str| run(&root, &["diff", "--no-ext-diff", "--no-renames", "-z", how, base]);
    let mut list = Vec::new();
    // 커밋이 하나도 없으면 HEAD가 없다. 추적되지 않는 파일만 보여 준다.
    if run(&root, &["rev-parse", "--verify", "--quiet", base]).is_ok() {
        let kinds = diff("--name-status")?;
        let mut kinds = kinds.split('\0');
        while let (Some(k), Some(path)) = (kinds.next().filter(|k| !k.is_empty()), kinds.next()) {
            list.push(Change { path: path.into(), kind: k.chars().next().unwrap_or('M'), added: 0, removed: 0 });
        }
        for line in diff("--numstat")?.split('\0') {
            let mut p = line.splitn(3, '\t');
            if let (Some(a), Some(r), Some(path)) = (p.next(), p.next(), p.next())
                && let Some(c) = list.iter_mut().find(|c| c.path == path)
            {
                // 바이너리는 `-`로 온다.
                (c.added, c.removed) = (a.parse().unwrap_or(0), r.parse().unwrap_or(0));
            }
        }
    }
    for path in run(&root, &["ls-files", "-z", "--others", "--exclude-standard"])?.split('\0').filter(|p| !p.is_empty()) {
        let file = root.join(path);
        let small = file.metadata().is_ok_and(|m| m.is_file() && m.len() < MAX_COUNT);
        let added = if small { open(&file).map_or(0, |f| f.text.lines().count()) } else { 0 };
        list.push(Change { path: path.into(), kind: 'U', added, removed: 0 });
    }
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Changes { root, branch, list })
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct File {
    pub text: String,
    /// 저장할 때 그사이 바뀌었는지 알아보는 값.
    pub version: String,
    /// UTF-8이 아니면 저장할 때 깨지므로 고치지 못하게 한다.
    pub readonly: bool,
}

/// 저장하려는 파일이 연 뒤에 바뀌었다.
pub const CHANGED: &str = "디스크에서 바뀐 파일";

fn version(bytes: &[u8]) -> String {
    format!("{:016x}", crate::platform::fnv(bytes))
}

/// 편집기에서 열 글 파일을 읽는다.
pub fn open(path: &Path) -> Result<File> {
    let meta = path.metadata().context("파일을 열지 못함")?;
    if !meta.is_file() {
        bail!("일반 파일이 아님");
    }
    if meta.len() > MAX_FILE {
        bail!("5MB보다 커서 열지 않음");
    }
    let bytes = std::fs::read(path).context("파일을 열지 못함")?;
    if bytes.contains(&0) {
        bail!("글 파일이 아님");
    }
    let version = version(&bytes);
    Ok(match String::from_utf8(bytes) {
        Ok(text) => File { text, version, readonly: false },
        Err(e) => File { text: String::from_utf8_lossy(e.as_bytes()).into_owned(), version, readonly: true },
    })
}

/// 지금 디스크에 있는 내용의 버전. 파일이 없으면 None.
pub fn disk_version(path: &Path) -> Result<Option<String>> {
    match std::fs::read(path) {
        Ok(b) => Ok(Some(version(&b))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).context("파일을 읽지 못함"),
    }
}

/// 연 뒤에 바뀌지 않았을 때만 저장하고 새 버전을 돌려준다. `known`이 None이면 덮어쓴다.
pub fn save(path: &Path, text: &str, known: Option<&str>) -> Result<String> {
    if let Some(k) = known
        && disk_version(path)?.as_deref() != Some(k)
    {
        bail!(CHANGED);
    }
    std::fs::write(path, text).context("저장하지 못함")?;
    Ok(version(text.as_bytes()))
}

/// 비교 기준 커밋에 있던 내용. 그때 없던 파일이면 빈 글.
pub fn original(path: &Path, base: Option<&str>) -> Result<String> {
    let dir = path.parent().context("잘못된 경로")?;
    let name = path.file_name().and_then(|n| n.to_str()).context("잘못된 경로")?;
    let base = base.unwrap_or("HEAD");
    // `./`는 dir 기준이다.
    let spec = format!("{base}:./{name}");
    match git(dir, &["cat-file", "-e", &spec]) {
        Ok(_) => git(dir, &["show", "--no-textconv", &spec]),
        Err(_) => Ok(String::new()),
    }
}

/// 파일 이름과 내용의 제어 문자가 바깥 터미널로 나가지 않게 한다.
pub fn clean(s: &str) -> String {
    s.replace('\t', "    ").chars().filter(|c| !c.is_control()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_files_and_changes() {
        let dir = std::env::temp_dir().join(format!("minnow-panel-{}-{}", std::process::id(), crate::proto::now_ms()));
        std::fs::create_dir_all(dir.join("src/깊은")).unwrap();
        std::fs::write(dir.join("a.txt"), "1\n2\n").unwrap();
        std::fs::write(dir.join("지울 것.txt"), "1\n").unwrap();
        assert!(changes(&dir, None).is_err());
        git(&dir, &["init", "-b", "main"]).unwrap();
        // 첫 커밋 전에도 동작해야 한다.
        assert_eq!(changes(&dir, None).unwrap().list.len(), 2);
        git(&dir, &["add", "."]).unwrap();
        git(&dir, &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "x"]).unwrap();
        std::fs::write(dir.join("a.txt"), "1\n3\n4\n").unwrap();
        std::fs::remove_file(dir.join("지울 것.txt")).unwrap();
        std::fs::write(dir.join("src/깊은/새 파일.rs"), "x\ny\n").unwrap();
        let c = changes(&dir.join("src"), None).unwrap();
        let got: Vec<_> = c.list.iter().map(|c| (c.path.as_str(), c.kind, c.added, c.removed)).collect();
        assert_eq!(got, [("a.txt", 'M', 2, 1), ("src/깊은/새 파일.rs", 'U', 2, 0), ("지울 것.txt", 'D', 0, 1)]);
        assert_eq!(c.branch.as_deref(), Some("main"));

        let names = |open: &[PathBuf]| -> Vec<(String, usize)> {
            tree(&dir, &open.iter().cloned().collect()).into_iter().map(|e| (e.name, e.depth)).collect()
        };
        assert_eq!(names(&[]), [("src".into(), 0), ("a.txt".into(), 0)]);
        assert_eq!(names(&[dir.join("src")]), [("src".into(), 0), ("깊은".into(), 1), ("a.txt".into(), 0)]);
        std::fs::write(dir.join("bin"), [0, 1]).unwrap();
        assert!(open(&dir.join("bin")).is_err());

        let file = dir.join("a.txt");
        let first = open(&file).unwrap();
        assert!(!first.readonly);
        assert_eq!(original(&file, None).unwrap(), "1\n2\n");
        assert_eq!(original(&dir.join("src/깊은/새 파일.rs"), None).unwrap(), "");
        let second = save(&file, "가\r\n", Some(&first.version)).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), "가\r\n".as_bytes());
        assert_eq!(disk_version(&file).unwrap(), Some(second.clone()));
        // 그사이 다른 프로그램이 고쳤으면 덮어쓰지 않는다.
        std::fs::write(&file, "claude").unwrap();
        assert_eq!(save(&file, "나", Some(&second)).unwrap_err().to_string(), CHANGED);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "claude");
        save(&file, "나", None).unwrap();
        std::fs::remove_file(&file).unwrap();
        assert_eq!(disk_version(&file).unwrap(), None);
        std::fs::write(dir.join("cp949.txt"), [0xb0, 0xa1]).unwrap();
        assert!(open(&dir.join("cp949.txt")).unwrap().readonly);
        assert_eq!(clean("a\x1b[31m\tb"), "a[31m    b");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
