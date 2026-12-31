//! 오른쪽 패널의 파일 트리와 변경 목록. 데몬을 거치지 않고 디스크와 git을 직접 읽는다.
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail};

use crate::git::git;

/// 폴더 하나에서 보여 줄 항목 수. `node_modules`처럼 큰 폴더를 펼쳐도 멈추지 않게 한다.
const MAX_ENTRIES: usize = 1000;
const MAX_FILE: u64 = 10 * 1024 * 1024;
const MAX_IMAGE: u64 = 30 * 1024 * 1024;
/// 추적되지 않는 파일은 이보다 작을 때만 줄 수를 센다.
const MAX_COUNT: u64 = 1024 * 1024;

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub depth: usize,
    pub dir: bool,
    pub open: bool,
    /// `.gitignore`에 걸린 파일.
    pub ignored: bool,
}

/// 펼친 폴더까지 한 줄씩 늘어놓는다. 폴더가 먼저, 그다음 이름순이다.
pub fn tree(root: &Path, open: &HashSet<PathBuf>) -> Vec<Entry> {
    // 무시된 폴더는 안을 훑지 않고 이름만 나온다.
    let args = ["--no-optional-locks", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    let ignored: HashSet<PathBuf> =
        git(root, &args).unwrap_or_default().split('\0').filter(|p| !p.is_empty()).map(|p| root.join(crate::git::native(p))).collect();
    fn walk(dir: &Path, depth: usize, open: &HashSet<PathBuf>, ignored: &HashSet<PathBuf>, under: bool, out: &mut Vec<Entry>) {
        let Ok(read) = std::fs::read_dir(dir) else { return };
        let mut list: Vec<Entry> = read
            .flatten()
            .filter(|e| e.file_name() != ".git")
            .take(MAX_ENTRIES)
            .map(|e| {
                let path = e.path();
                let dir = path.is_dir();
                Entry {
                    name: clean(&e.file_name().to_string_lossy()),
                    depth,
                    dir,
                    open: dir && open.contains(&path),
                    ignored: under || ignored.contains(&path),
                    path,
                }
            })
            .collect();
        list.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase()));
        for e in list {
            let inner = e.open.then(|| (e.path.clone(), e.ignored));
            out.push(e);
            if let Some((p, under)) = inner {
                walk(&p, depth + 1, open, ignored, under, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, open, &ignored, false, &mut out);
    out
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Change {
    /// 저장소 루트에서의 경로. 구분자는 `/`.
    pub path: String,
    /// M 수정, A 추가, D 삭제, U 추적되지 않음.
    pub kind: char,
    pub added: usize,
    pub removed: usize,
    /// 커밋하지 않은 것이 있으면 마지막 커밋과 견준 상태. 이것만 버릴 수 있다.
    pub loose: Option<char>,
    /// 병합이나 rebase 중에 충돌해 아직 풀지 않은 파일. 버릴 수 없으므로 `loose`는 비운다.
    pub conflict: bool,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Changes {
    pub root: PathBuf,
    pub branch: Option<String>,
    pub list: Vec<Change>,
}

/// `git diff <revs>`에서 달라진 파일과 줄 수.
pub fn compared(cwd: &Path, revs: &[&str]) -> Result<Vec<Change>> {
    let diff = |how: &str| git(cwd, &[&["--no-optional-locks", "diff", "--no-ext-diff", "--no-renames", "-z", how], revs].concat());
    let mut list = Vec::new();
    let kinds = diff("--name-status")?;
    let mut kinds = kinds.split('\0');
    while let (Some(k), Some(path)) = (kinds.next().filter(|k| !k.is_empty()), kinds.next()) {
        list.push(Change { path: path.into(), kind: k.chars().next().unwrap_or('M'), added: 0, removed: 0, loose: None, conflict: false });
    }
    let at: std::collections::HashMap<String, usize> = list.iter().enumerate().map(|(i, c)| (c.path.clone(), i)).collect();
    for line in diff("--numstat")?.split('\0') {
        let mut p = line.splitn(3, '\t');
        if let (Some(a), Some(r), Some(path)) = (p.next(), p.next(), p.next())
            && let Some(i) = at.get(path)
        {
            // 바이너리는 `-`로 온다.
            (list[*i].added, list[*i].removed) = (a.parse().unwrap_or(0), r.parse().unwrap_or(0));
        }
    }
    Ok(list)
}

/// `git::diff`와 같은 기준(worktree를 만들 때의 커밋, 없으면 HEAD)으로 센다.
pub fn changes(cwd: &Path, base: Option<&str>) -> Result<Changes> {
    // 에이전트의 git 명령과 index.lock을 두고 다투지 않게 한다.
    let run = |cwd: &Path, args: &[&str]| git(cwd, &[&["--no-optional-locks"], args].concat());
    let root = crate::git::native(run(cwd, &["rev-parse", "--show-toplevel"])?.trim());
    let branch = crate::git::current_branch(cwd);
    // git을 부르는 데 드는 시간이 크므로 한 번 읽은 것을 다시 쓴다.
    let from = base.unwrap_or("HEAD");
    // 커밋이 하나도 없으면 HEAD가 없다. 추적되지 않는 파일만 보여 준다.
    let known = run(&root, &["rev-parse", "--verify", "--quiet", from]).is_ok();
    let mut list = if known { compared(&root, &[from])? } else { Vec::new() };
    let mut loose: std::collections::HashMap<String, char> = match base {
        Some(_) => crate::discard::edited(&root)?,
        None => list.iter().map(|c| (c.path.clone(), c.kind)).collect(),
    };
    let mut conflicts = std::collections::BTreeSet::new();
    // 추적되지 않는 것은 `? 경로`, 충돌한 것은 `M 모드 해시 단계<탭>경로`로 온다.
    for line in run(&root, &["ls-files", "-z", "-t", "--others", "--unmerged", "--exclude-standard"])?.split('\0') {
        let Some(path) = line.strip_prefix("? ") else {
            conflicts.extend(line.split_once('\t').map(|(_, path)| path.to_string()));
            continue;
        };
        let file = root.join(path);
        let small = file.metadata().is_ok_and(|m| m.is_file() && m.len() < MAX_COUNT);
        let added = if small { open(&file).map_or(0, |f| f.text.lines().count()) } else { 0 };
        list.push(Change { path: path.into(), kind: 'U', added, removed: 0, loose: None, conflict: false });
        loose.entry(path.into()).or_insert('U');
    }
    for c in &mut list {
        c.conflict = conflicts.remove(&c.path);
        c.loose = loose.get(&c.path).copied().filter(|_| !c.conflict);
    }
    // 기준 커밋과 내용이 같아도 충돌은 풀어야 한다.
    list.extend(conflicts.into_iter().map(|path| Change { path, kind: 'M', added: 0, removed: 0, loose: None, conflict: true }));
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Changes { root, branch, list })
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "TextFile"))]
pub struct File {
    pub text: String,
    /// 저장할 때 그사이 바뀌었는지 알아보는 값.
    pub version: String,
    /// UTF-8이 아니면 저장할 때 깨지므로 고치지 못하게 한다.
    pub readonly: bool,
}

/// 파일을 눌렀을 때 뷰어에 보여 줄 것. 읽지 못하면 오류로 돌려준다.
#[derive(Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "FileView"))]
#[serde(tag = "show", rename_all = "lowercase")]
pub enum View {
    Text(File),
    /// 내용은 `image`로 따로 받는다.
    Image { size: u64, version: String },
    /// 내용은 `sheet::read`로 시트마다 읽는다.
    Sheet { size: u64, version: String },
    Binary { size: u64 },
    Large { size: u64, limit: u64 },
}

pub fn image_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

pub fn view(path: &Path) -> Result<View> {
    let size = file_size(path)?;
    // SVG는 글로 열고, 미리보기에서만 그림으로 그린다.
    let image = image_type(path).is_some_and(|t| t != "image/svg+xml");
    let sheet = crate::sheet::is_sheet(path);
    let limit = if sheet { crate::sheet::MAX_BYTES } else if image { MAX_IMAGE } else { MAX_FILE };
    if size > limit {
        let mut head = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(std::fs::File::open(path)?, 8192), &mut head)?;
        return Ok(if !image && !sheet && head.contains(&0) { View::Binary { size } } else { View::Large { size, limit } });
    }
    let bytes = std::fs::read(path).context(t!("파일을 읽지 못함"))?;
    if image {
        return Ok(View::Image { size, version: version(&bytes) });
    }
    if sheet {
        return Ok(View::Sheet { size, version: version(&bytes) });
    }
    if let Some(text) = old_csv(path, &bytes) {
        return Ok(View::Text(File { text, version: version(&bytes), readonly: true }));
    }
    Ok(if bytes.contains(&0) { View::Binary { size } } else { View::Text(file(bytes)) })
}

/// 엑셀이 저장한 CSV는 UTF-8이 아니라 CP949나 UTF-16일 때가 많다.
fn old_csv(path: &Path, bytes: &[u8]) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !["csv", "tsv"].contains(&ext.as_str()) || std::str::from_utf8(bytes).is_ok() {
        return None;
    }
    let kind = encoding_rs::Encoding::for_bom(bytes).map_or(encoding_rs::EUC_KR, |(e, _)| e);
    let (text, _, bad) = kind.decode(bytes);
    (!bad && !text.contains('\0')).then(|| text.into_owned())
}

pub fn image(path: &Path) -> Result<Vec<u8>> {
    if image_type(path).is_none() {
        bail!("{}", t!("그림 파일이 아님"));
    }
    if file_size(path)? > MAX_IMAGE {
        bail!("{}", t!("그림이 너무 큼"));
    }
    std::fs::read(path).context(t!("파일을 읽지 못함"))
}

fn file_size(path: &Path) -> Result<u64> {
    let meta = path.metadata().context(t!("파일을 열지 못함"))?;
    if !meta.is_file() {
        bail!("{}", t!("일반 파일이 아님"));
    }
    Ok(meta.len())
}

fn file(bytes: Vec<u8>) -> File {
    let version = version(&bytes);
    match String::from_utf8(bytes) {
        Ok(text) => File { text, version, readonly: false },
        Err(e) => File { text: String::from_utf8_lossy(e.as_bytes()).into_owned(), version, readonly: true },
    }
}

/// 저장하려는 파일이 연 뒤에 바뀌었다.
pub const CHANGED: &str = "디스크에서 바뀐 파일";

fn version(bytes: &[u8]) -> String {
    format!("{:016x}", crate::platform::fnv(bytes))
}

/// 편집기에서 열 글 파일을 읽는다.
pub fn open(path: &Path) -> Result<File> {
    if file_size(path)? > MAX_FILE {
        bail!("{}", t!("너무 커서 열지 않음"));
    }
    let bytes = std::fs::read(path).context(t!("파일을 열지 못함"))?;
    if bytes.contains(&0) {
        bail!("{}", t!("글 파일이 아님"));
    }
    Ok(file(bytes))
}

/// 지금 디스크에 있는 내용의 버전. 파일이 없으면 None.
pub fn disk_version(path: &Path) -> Result<Option<String>> {
    match std::fs::read(path) {
        Ok(b) => Ok(Some(version(&b))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).context(t!("파일을 읽지 못함")),
    }
}

/// 연 뒤에 바뀌지 않았을 때만 저장하고 새 버전을 돌려준다. `known`이 None이면 덮어쓴다.
pub fn save(path: &Path, text: &str, known: Option<&str>) -> Result<String> {
    if let Some(k) = known
        && disk_version(path)?.as_deref() != Some(k)
    {
        bail!("{}", t!(CHANGED));
    }
    std::fs::write(path, text).context(t!("저장하지 못함"))?;
    Ok(version(text.as_bytes()))
}

/// 비교 기준 커밋에 있던 내용. 그때 없던 파일이면 빈 글.
pub fn original(path: &Path, base: Option<&str>) -> Result<String> {
    let dir = path.parent().context(t!("잘못된 경로"))?;
    let name = path.file_name().and_then(|n| n.to_str()).context(t!("잘못된 경로"))?;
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
        std::fs::write(dir.join(".gitignore"), "/node/\n*.log\n").unwrap();
        std::fs::create_dir(dir.join("node")).unwrap();
        std::fs::write(dir.join("node/x.js"), "").unwrap();
        std::fs::write(dir.join("src/a.log"), "").unwrap();
        let all = tree(&dir, &[dir.join("node"), dir.join("src")].into());
        let hidden: Vec<_> = all.iter().filter(|e| e.ignored).map(|e| e.name.as_str()).collect();
        assert_eq!(hidden, ["node", "x.js", "a.log"]);
        std::fs::write(dir.join("bin"), [0, 1]).unwrap();
        assert!(open(&dir.join("bin")).is_err());
        assert_eq!(view(&dir.join("bin")).unwrap(), View::Binary { size: 2 });
        assert!(view(&dir.join("없음")).is_err() && view(&dir).is_err() && image(&dir.join("a.txt")).is_err());
        assert!(matches!(view(&dir.join("a.txt")).unwrap(), View::Text(_)));
        std::fs::write(dir.join("x.PNG"), [0, 1, 2]).unwrap();
        assert!(matches!(view(&dir.join("x.PNG")).unwrap(), View::Image { size: 3, .. }));
        assert_eq!(image(&dir.join("x.PNG")).unwrap(), [0, 1, 2]);
        let big = std::fs::File::create(dir.join("big.log")).unwrap();
        std::io::Write::write_all(&mut &big, b"text").unwrap();
        // 뒤는 0으로 채워지지만 앞부분만 보고 고른다.
        big.set_len(MAX_FILE + 1).unwrap();
        assert_eq!(view(&dir.join("big.log")).unwrap(), View::Binary { size: MAX_FILE + 1 });
        std::fs::write(dir.join("big.log"), vec![b'a'; MAX_FILE as usize + 1]).unwrap();
        assert_eq!(view(&dir.join("big.log")).unwrap(), View::Large { size: MAX_FILE + 1, limit: MAX_FILE });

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

    #[test]
    fn korean_csv() {
        let p = Path::new("a.CSV");
        let (cp949, ..) = encoding_rs::EUC_KR.encode("이름,값");
        assert_eq!(old_csv(p, &cp949).as_deref(), Some("이름,값"));
        assert_eq!(old_csv(p, b"\xff\xfe1\0,\x002\0").as_deref(), Some("1,2"));
        assert_eq!(old_csv(p, "이름".as_bytes()), None);
        assert_eq!(old_csv(Path::new("a.txt"), &cp949), None);
    }
}
