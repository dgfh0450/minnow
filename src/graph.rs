//! Git 그래프. 커밋 기록을 읽기만 하고 저장소를 바꾸지 않는다.
use std::{collections::HashMap, path::Path};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

use crate::{
    git::{DiffLine, git, git_fed, parse_diff},
    panel::{Change, compared},
    platform::fnv,
};

const MAX_PAGE: usize = 2000;
const MAX_DIFF: usize = 5 * 1024 * 1024;

/// 어디서부터 거슬러 올라갈지.
#[derive(Clone, Debug, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(rename = "GraphFrom"))]
#[serde(rename_all = "snake_case")]
pub enum Pick {
    Head,
    All,
    /// 고른 브랜치와 태그의 전체 이름 (`refs/heads/main`).
    Refs(Vec<String>),
    /// 다음 쪽을 이어 읽을 때, 첫 쪽에서 받은 시작점. 그사이 커밋이 늘어도 어긋나지 않는다.
    Tips(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Ref {
    pub name: String,
    /// 가리키는 커밋.
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Commit {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub at: u64,
    pub subject: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Graph {
    pub commits: Vec<Commit>,
    pub more: bool,
    pub tips: Vec<String>,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub refs: Vec<Ref>,
    /// 커밋을 볼 수 있는 웹 주소의 앞부분.
    pub web: Option<String>,
    /// 브랜치나 HEAD가 움직였는지 알아보는 값.
    pub mark: String,
}

fn is_id(s: &str) -> bool {
    (4..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// `known`이 지금 상태와 같으면 읽지 않고 None을 돌려준다.
pub fn log(cwd: &Path, pick: &Pick, skip: usize, limit: usize, known: Option<&str>) -> Result<Option<Graph>> {
    git(cwd, &["rev-parse", "--git-dir"])?;
    let head = git(cwd, &["rev-parse", "--verify", "--quiet", "HEAD"]).ok().map(|h| h.trim().to_string());
    let branch = crate::git::current_branch(cwd);
    let list = git(
        cwd,
        &["for-each-ref", "--format=%(refname)%09%(objectname)%09%(*objectname)", "refs/heads", "refs/remotes", "refs/tags"],
    )?;
    let mark = format!("{:x}", fnv(format!("{head:?}{branch:?}{list}").as_bytes()));
    if known == Some(mark.as_str()) {
        return Ok(None);
    }
    let refs: Vec<Ref> = list
        .lines()
        .filter_map(|l| {
            let mut p = l.split('\t');
            let (name, id) = (p.next()?, p.next()?);
            // 주석 있는 태그는 태그가 아니라 커밋을 가리키게 한다.
            let id = p.next().filter(|t| !t.is_empty()).unwrap_or(id);
            let alias = name.starts_with("refs/remotes/") && name.ends_with("/HEAD");
            (!alias).then(|| Ref { name: name.into(), id: id.into() })
        })
        .collect();
    let mut tips: Vec<String> = match pick {
        Pick::Head => head.iter().cloned().collect(),
        Pick::All => head.iter().cloned().chain(refs.iter().map(|r| r.id.clone())).collect(),
        Pick::Refs(names) => {
            let at: HashMap<&str, &str> = refs.iter().map(|r| (r.name.as_str(), r.id.as_str())).collect();
            names.iter().filter_map(|n| at.get(n.as_str())).map(|s| s.to_string()).collect()
        }
        Pick::Tips(ids) => ids.clone(),
    };
    if !tips.iter().all(|t| is_id(t)) {
        bail!("{}", t!("잘못된 커밋"));
    }
    let mut seen = std::collections::HashSet::new();
    tips.retain(|t| seen.insert(t.clone()));
    let limit = limit.clamp(1, MAX_PAGE);
    let mut commits = Vec::new();
    if !tips.is_empty() {
        let (skip, count) = (format!("--skip={skip}"), format!("--max-count={}", limit + 1));
        let args = [
            "--no-optional-locks", "log", "--no-show-signature", "--no-color", "--no-notes", "--encoding=UTF-8", "--topo-order", "-z",
            "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s", &skip, &count, "--stdin",
        ];
        commits = parse(&git_fed(cwd, &args, Some(&format!("{}\n", tips.join("\n"))))?);
    }
    let more = commits.len() > limit;
    commits.truncate(limit);
    let web = git(cwd, &["remote", "get-url", "origin"]).ok().and_then(|u| web(u.trim()));
    Ok(Some(Graph { commits, more, tips, head, branch, refs, web, mark }))
}

fn parse(text: &str) -> Vec<Commit> {
    let f: Vec<&str> = text.split('\0').collect();
    let row = |c: &[&str]| Commit {
        id: c[0].into(),
        parents: c[1].split_whitespace().map(str::to_string).collect(),
        author: c[2].into(),
        email: c[3].into(),
        at: c[4].parse().unwrap_or(0),
        subject: c[5].into(),
    };
    f.as_chunks::<6>().0.iter().map(|r| row(r)).collect()
}

/// GitHub 원격의 커밋 주소. 주소에 든 계정 정보는 뺀다.
fn web(url: &str) -> Option<String> {
    let rest = url.split_once("://").map(|(_, r)| r.to_string()).or_else(|| url.contains('@').then(|| url.replacen(':', "/", 1)))?;
    let rest = rest.split_once('@').map_or(rest.as_str(), |(_, r)| r);
    let path = rest.strip_prefix("github.com/")?.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let ok = path.split('/').count() == 2 && path.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c));
    ok.then(|| format!("https://github.com/{path}/commit/"))
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "CommitDetail"))]
pub struct Detail {
    pub message: String,
    pub files: Vec<Change>,
}

/// 첫 부모. 첫 커밋이면 빈 트리와 비교한다.
fn base(cwd: &Path, id: &str) -> Result<String> {
    if !is_id(id) {
        bail!("{}", t!("잘못된 커밋"));
    }
    let parent = git(cwd, &["rev-parse", "--verify", "--quiet", &format!("{id}^1")]);
    Ok(parent.or_else(|_| git_fed(cwd, &["hash-object", "-t", "tree", "--stdin"], None))?.trim().to_string())
}

pub fn detail(cwd: &Path, id: &str) -> Result<Detail> {
    let base = base(cwd, id)?;
    let message = git(cwd, &["show", "-s", "--no-show-signature", "--no-color", "--no-notes", "--encoding=UTF-8", "--format=%B", id])?;
    Ok(Detail { message: message.trim().into(), files: compared(cwd, &[&base, id])? })
}

pub fn diff(cwd: &Path, id: &str) -> Result<Vec<DiffLine>> {
    let base = base(cwd, id)?;
    let root = git(cwd, &["rev-parse", "--show-toplevel"])?;
    let text = git(Path::new(root.trim()), &["diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", &base, id])
        .context(t!("변경 내용을 읽지 못함"))?;
    if text.len() > MAX_DIFF {
        bail!("{}", tr!("변경이 너무 커서 보여 주지 않음 ({0}MB)", text.len() / 1024 / 1024));
    }
    Ok(parse_diff(&text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_address() {
        let w = |u: &str| web(u);
        let want = Some("https://github.com/o/r.x/commit/".to_string());
        assert_eq!(w("https://user:secret@github.com/o/r.x.git"), want);
        assert_eq!(w("git@github.com:o/r.x.git"), want);
        assert_eq!(w("ssh://git@github.com/o/r.x"), want);
        assert_eq!((w("https://example.com/o/r"), w("C:/repo"), w("https://github.com/o/r/x?y")), (None, None, None));
    }

    #[test]
    fn reads_history() {
        let dir = std::env::temp_dir().join(format!("minnow-graph-{}-{}", std::process::id(), crate::proto::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let run = |a: &[&str]| git(&dir, &[&["-c", "user.name=가 나", "-c", "user.email=t@example.invalid"], a].concat()).unwrap();
        run(&["init", "-b", "main"]);
        assert!(log(&dir, &Pick::All, 0, 10, None).unwrap().unwrap().commits.is_empty());
        std::fs::write(dir.join("한글.txt"), "1\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "처음\n\n본문"]);
        run(&["switch", "-c", "side"]);
        std::fs::write(dir.join("b.txt"), "1\n2\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "곁가지"]);
        run(&["switch", "main"]);
        run(&["commit", "--allow-empty", "--allow-empty-message", "-m", ""]);
        run(&["merge", "--no-ff", "-m", "병합", "side"]);
        run(&["tag", "-a", "v1", "-m", "태그"]);

        let g = log(&dir, &Pick::Head, 0, 2, None).unwrap().unwrap();
        assert_eq!((g.commits.len(), g.more, g.branch.as_deref()), (2, true, Some("main")));
        let top = &g.commits[0];
        assert_eq!((top.subject.as_str(), top.parents.len(), top.author.as_str()), ("병합", 2, "가 나"));
        assert!(g.refs.iter().any(|r| r.name == "refs/tags/v1" && r.id == top.id), "태그는 커밋을 가리킨다");
        assert!(log(&dir, &Pick::Head, 0, 2, Some(&g.mark)).unwrap().is_none());
        // 그사이 커밋이 늘어도 다음 쪽이 이어진다.
        run(&["commit", "--allow-empty", "-m", "나중"]);
        let next = log(&dir, &Pick::Tips(g.tips.clone()), 2, 10, None).unwrap().unwrap();
        assert_eq!((next.commits.len(), next.more, next.commits[1].subject.as_str()), (2, false, "처음"));
        let side = log(&dir, &Pick::Refs(vec!["refs/heads/side".into(), "--all".into()]), 0, 10, None).unwrap().unwrap();
        assert_eq!(side.commits.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["곁가지", "처음"]);
        assert!(log(&dir, &Pick::Tips(vec!["--output=x".into()]), 0, 10, None).is_err());

        let d = detail(&dir, &top.id).unwrap();
        assert_eq!((d.files.len(), d.files[0].path.as_str(), d.files[0].added), (1, "b.txt", 2));
        let first = &next.commits[1].id;
        let d = detail(&dir, first).unwrap();
        assert_eq!((d.message.as_str(), d.files[0].path.as_str(), d.files[0].kind), ("처음\n\n본문", "한글.txt", 'A'));
        assert!(diff(&dir, first).unwrap().iter().any(|l| l.text == "+1" && l.at == Some(("한글.txt".into(), 1))));
        assert!(detail(&dir, "HEAD").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
