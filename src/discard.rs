//! 커밋하지 않은 변경 버리기. 지금 내용은 휴지통에 남기고 마지막 커밋의 내용으로 되돌린다.
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

use anyhow::{Context, Result};

use crate::{
    git::{git, git_fed, native},
    platform,
};

/// 버리지 못하고 그대로 둔 파일.
#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Kept {
    pub path: String,
    pub why: String,
    /// 휴지통에 넣지 못했을 뿐이라 바로 지우면 버릴 수 있다.
    pub trash: bool,
}

/// 추적하는 파일 가운데 마지막 커밋과 다른 것. M 수정, A 스테이지한 새 파일, D 삭제. 커밋이 없으면 비어 있다.
pub fn edited(root: &Path) -> Result<HashMap<String, char>> {
    let mut out = HashMap::new();
    if git(root, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok() {
        let text = git(root, &["--no-optional-locks", "diff", "--no-ext-diff", "--no-renames", "-z", "--name-status", "HEAD"])?;
        let mut parts = text.split('\0');
        while let (Some(k), Some(path)) = (parts.next().filter(|k| !k.is_empty()), parts.next()) {
            out.insert(path.into(), k.chars().next().unwrap_or('M'));
        }
    }
    Ok(out)
}

/// `edited`에 추적되지 않는 파일(U)을 더한 것.
fn loose(root: &Path) -> Result<HashMap<String, char>> {
    let mut out = edited(root)?;
    for path in git(root, &["ls-files", "-z", "--others", "--exclude-standard"])?.split('\0').filter(|p| !p.is_empty()) {
        out.entry(path.into()).or_insert('U');
    }
    Ok(out)
}

/// 충돌해서 아직 풀지 않은 파일.
fn conflicts(root: &Path) -> Result<HashSet<String>> {
    Ok(git(root, &["ls-files", "-u", "-z"])?.split('\0').filter_map(|l| Some(l.split_once('\t')?.1.to_string())).collect())
}

/// `paths`는 저장소 루트에서의 경로. Git이 바뀌었다고 답한 것만 다룬다. `forever`면 휴지통을 거치지 않으며, 부르기 전에 확인받는다.
pub fn discard(cwd: &Path, paths: &[String], forever: bool) -> Result<Vec<Kept>> {
    let root = native(git(cwd, &["rev-parse", "--show-toplevel"])?.trim());
    let (now, mut kept) = (loose(&root)?, Vec::new());
    let unmerged = conflicts(&root)?;
    let mut todo = Vec::new();
    for path in paths {
        let Some(kind) = now.get(path) else { continue };
        let why = if unmerged.contains(path) {
            t!("충돌 중인 파일")
        } else if root.join(native(path)).symlink_metadata().is_ok_and(|m| m.is_dir()) {
            t!("다른 Git 저장소가 든 폴더")
        } else {
            todo.push((path, *kind));
            continue;
        };
        kept.push(Kept { path: path.clone(), why: why.into(), trash: false });
    }
    // index를 먼저 되돌린다. 다른 git이 잠그고 있으면 파일을 건드리기 전에 여기서 멈춘다.
    let staged: String = todo.iter().filter(|t| t.1 != 'U').map(|t| format!("{}\0", t.0)).collect();
    if !staged.is_empty() {
        git_fed(&root, &["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&staged)).context(t!("변경을 버리지 못함"))?;
    }
    let mut back = String::new();
    for (path, kind) in todo {
        let file = root.join(native(path));
        if file.symlink_metadata().is_ok() {
            let gone = if forever { fs::remove_file(&file).or_else(|_| fs::remove_dir(&file)).context(t!("지우지 못함")) } else { platform::trash(&file) };
            if let Err(e) = gone {
                kept.push(Kept { path: path.clone(), why: format!("{e:#}"), trash: !forever });
                continue;
            }
        }
        if !matches!(kind, 'A' | 'U') {
            back += &format!("{path}\0");
        }
    }
    if !back.is_empty() {
        git_fed(&root, &["checkout-index", "-f", "-z", "--stdin"], Some(&back)).context(t!("마지막 커밋의 내용을 꺼내지 못함. 버리기 전 파일은 휴지통에 있습니다"))?;
    }
    Ok(kept)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discards_only_loose() {
        let dir = std::env::temp_dir().join(format!("minnow-discard-{}-{}", std::process::id(), crate::proto::now_ms()));
        fs::create_dir_all(dir.join("하위 폴더")).unwrap();
        let put = |p: &str, t: &str| fs::write(dir.join(p), t).unwrap();
        let read = |p: &str| fs::read_to_string(dir.join(p)).ok();
        let run = |a: &[&str]| git(&dir, &[&["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false"], a].concat());
        run(&["init", "-b", "main"]).unwrap();
        run(&["config", "core.autocrlf", "false"]).unwrap();
        put("새것.txt", "1");
        // 첫 커밋 전에도 새 파일은 버릴 수 있다.
        assert!(discard(&dir, &["새것.txt".into()], true).unwrap().is_empty() && read("새것.txt").is_none());
        for f in ["a.txt", "b.txt", "[c].txt", "하위 폴더/d.txt", "c.txt"] {
            put(f, "처음\n");
        }
        run(&["add", "."]).unwrap();
        run(&["commit", "-m", "x"]).unwrap();
        for f in ["a.txt", "b.txt", "[c].txt", "c.txt", "새것.txt", "stage.txt"] {
            put(f, "고침\n");
        }
        run(&["add", "a.txt", "stage.txt"]).unwrap();
        fs::remove_dir_all(dir.join("하위 폴더")).unwrap();
        fs::create_dir(dir.join("안쪽")).unwrap();
        git(&dir.join("안쪽"), &["init"]).unwrap();
        fs::write(dir.join("안쪽/x"), "").unwrap();
        let all = loose(&dir).unwrap();
        assert_eq!((all["a.txt"], all["stage.txt"], all["하위 폴더/d.txt"], all["새것.txt"]), ('M', 'A', 'D', 'U'));
        // 잠겨 있으면 아무 파일도 건드리지 않는다.
        put(".git/index.lock", "");
        assert!(discard(&dir, &["b.txt".into(), "새것.txt".into()], true).is_err());
        assert!(read("b.txt").unwrap() == "고침\n" && read("새것.txt").is_some());
        fs::remove_file(dir.join(".git/index.lock")).unwrap();
        // 고르지 않은 것, 저장소 밖, 안쪽 저장소는 그대로 둔다. 대괄호는 이름 그대로 본다.
        let pick = ["a.txt", "[c].txt", "하위 폴더/d.txt", "새것.txt", "stage.txt", "안쪽/", "../밖.txt"].map(String::from);
        let kept = discard(&dir, &pick, true).unwrap();
        assert_eq!(kept.iter().map(|k| (k.path.as_str(), k.trash)).collect::<Vec<_>>(), [("안쪽/", false)]);
        for f in ["a.txt", "[c].txt", "하위 폴더/d.txt"] {
            assert_eq!(read(f).as_deref(), Some("처음\n"), "{f}");
        }
        assert!(read("새것.txt").is_none() && read("stage.txt").is_none() && dir.join("안쪽/x").exists());
        assert_eq!((read("b.txt").as_deref(), read("c.txt").as_deref()), (Some("고침\n"), Some("고침\n")));
        assert_eq!(run(&["diff", "--cached", "--name-only"]).unwrap(), "");
        // 충돌 중인 파일은 버리지 않는다.
        run(&["commit", "-am", "main"]).unwrap();
        run(&["checkout", "-b", "other", "HEAD~1"]).unwrap();
        put("b.txt", "다름\n");
        run(&["commit", "-am", "other"]).unwrap();
        assert!(run(&["merge", "main"]).is_err());
        assert_eq!(discard(&dir, &["b.txt".into()], true).unwrap().len(), 1);
        assert!(read("b.txt").unwrap().contains("<<<<"));
        let list = crate::panel::changes(&dir, None).unwrap().list;
        assert_eq!(list.iter().filter(|c| c.path == "b.txt").map(|c| (c.conflict, c.loose)).collect::<Vec<_>>(), [(true, None)]);
        assert!(list.iter().any(|c| c.path == "c.txt" && !c.conflict && c.loose == Some('M')));
        let base = run(&["rev-parse", "HEAD~1"]).unwrap();
        let list = crate::panel::changes(&dir, Some(base.trim())).unwrap().list;
        assert_eq!(list.iter().filter(|c| c.conflict).map(|c| c.path.as_str()).collect::<Vec<_>>(), ["b.txt"]);
        assert!(list.iter().any(|c| c.path == "안쪽/" && c.kind == 'U' && c.loose == Some('U')));
        // 이쪽 내용으로 고쳐 두기만 하고 풀었다고 표시하지 않으면 여전히 충돌이다.
        put("b.txt", "다름\n");
        assert!(crate::panel::changes(&dir, None).unwrap().list.iter().any(|c| c.path == "b.txt" && c.conflict));
        fs::remove_dir_all(&dir).unwrap();
    }
}
