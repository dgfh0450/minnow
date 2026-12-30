//! `gh`로 PR과 이슈를 읽는다. 언제 부를지는 데몬이 정하며, 자동 확인은 기본으로 모두 꺼져 있다.
use std::{path::Path, process::Command, time::Duration};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{platform, workspace};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Pr {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub branch: String,
    /// OPEN, MERGED, CLOSED
    pub state: String,
    pub conflict: bool,
    /// 실패한 CI 검사의 이름과 주소.
    pub failed: Vec<(String, String)>,
    pub running: usize,
    pub comments: usize,
    /// PR 브랜치의 마지막 커밋.
    pub head: String,
}

const FIELDS: &str = "number,title,url,headRefName,headRefOid,state,mergeable,statusCheckRollup,comments,reviews";

fn gh(cwd: &Path, args: &[&str]) -> Result<Value> {
    let program = std::env::var_os("MINNOW_GH").unwrap_or_else(|| platform::find_program("gh").into());
    let mut cmd = Command::new(program);
    workspace::clean_env(&mut cmd);
    platform::quiet(&mut cmd).args(args).current_dir(cwd).env("GH_PROMPT_DISABLED", "1");
    let out = workspace::output_within(cmd, Duration::from_secs(30)).context(t!("gh 호출 실패"))?;
    Ok(serde_json::from_slice(&out)?)
}

fn parse(v: &Value) -> Pr {
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let len = |k: &str| v[k].as_array().map_or(0, Vec::len);
    let checks = v["statusCheckRollup"].as_array().cloned().unwrap_or_default();
    // CheckRun은 conclusion/name/detailsUrl, StatusContext는 state/context/targetUrl을 쓴다.
    let pick = |c: &Value, a: &str, b: &str| c[a].as_str().filter(|s| !s.is_empty()).or(c[b].as_str()).unwrap_or("").to_string();
    let result = |c: &Value| pick(c, "conclusion", "state");
    let bad = ["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"];
    Pr {
        number: v["number"].as_u64().unwrap_or(0),
        title: s("title"),
        url: s("url"),
        branch: s("headRefName"),
        state: s("state"),
        conflict: v["mergeable"] == "CONFLICTING",
        failed: checks
            .iter()
            .filter(|c| bad.contains(&result(c).as_str()))
            .map(|c| (pick(c, "name", "context"), pick(c, "detailsUrl", "targetUrl")))
            .collect(),
        running: checks.iter().filter(|c| matches!(result(c).as_str(), "" | "PENDING" | "EXPECTED")).count(),
        comments: len("comments") + len("reviews"),
        head: s("headRefOid"),
    }
}

/// 저장소의 열린 PR을 한 번에 읽는다.
pub fn open_prs(cwd: &Path) -> Result<Vec<Pr>> {
    let v = gh(cwd, &["pr", "list", "--state", "open", "--limit", "100", "--json", FIELDS])?;
    Ok(v.as_array().map(|a| a.iter().map(parse).collect()).unwrap_or_default())
}

pub fn pr_by_number(cwd: &Path, number: u64) -> Result<Pr> {
    Ok(parse(&gh(cwd, &["pr", "view", &number.to_string(), "--json", FIELDS])?))
}

/// 브랜치의 가장 최근 PR. 병합되거나 닫힌 것도 찾는다.
pub fn pr_by_branch(cwd: &Path, branch: &str) -> Result<Option<Pr>> {
    let v = gh(cwd, &["pr", "list", "--head", branch, "--state", "all", "--limit", "1", "--json", FIELDS])?;
    Ok(v.get(0).map(parse))
}

pub struct Issue {
    pub title: String,
    pub body: String,
    pub url: String,
}

pub fn issue(cwd: &Path, number: u64) -> Result<Issue> {
    let v = gh(cwd, &["issue", "view", &number.to_string(), "--json", "title,body,url"])?;
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    Ok(Issue { title: s("title"), body: s("body"), url: s("url") })
}

/// 새 worktree를 만들 때 고르는 이슈나 PR.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Item {
    pub number: u64,
    pub title: String,
    pub pr: bool,
    /// OPEN, CLOSED, MERGED
    pub state: String,
    pub url: String,
    pub updated: String,
    pub branch: Option<String>,
}

const ITEM: &str = "number,title,state,url,updatedAt";

fn item(v: &Value) -> Item {
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    Item {
        number: v["number"].as_u64().unwrap_or(0),
        title: s("title"),
        // `gh issue view`는 PR 번호도 받는다.
        pr: s("url").contains("/pull/"),
        state: s("state"),
        url: s("url"),
        updated: s("updatedAt"),
        branch: v["headRefName"].as_str().map(str::to_string),
    }
}

/// 이슈와 PR을 찾는다. 비우면 최근의 열린 것, 숫자면 그 번호.
pub fn search(cwd: &Path, query: &str) -> Result<Vec<Item>> {
    let query = query.trim();
    if !query.is_empty() && query.bytes().all(|b| b.is_ascii_digit()) {
        return match gh(cwd, &["issue", "view", query, "--json", ITEM]) {
            Ok(v) => Ok(vec![item(&v)]),
            Err(e) if format!("{e:#}").contains("Could not resolve") => Ok(Vec::new()),
            Err(e) => Err(e),
        };
    }
    let find = format!("--search={query}");
    let filter = if query.is_empty() { ["--state=open", "--limit=100"] } else { ["--state=all", "--limit=20"] };
    let list = |kind: &str, fields: &str| -> Result<Vec<Item>> {
        let mut args = vec![kind, "list", filter[0], filter[1], "--json", fields];
        if !query.is_empty() {
            args.push(&find);
        }
        Ok(gh(cwd, &args)?.as_array().map(|a| a.iter().map(item).collect()).unwrap_or_default())
    };
    let (issues, prs) = std::thread::scope(|s| {
        let prs = s.spawn(|| list("pr", &format!("{ITEM},headRefName")));
        (list("issue", ITEM), prs.join().unwrap_or_else(|_| Ok(Vec::new())))
    });
    let mut all = issues?;
    all.extend(prs?);
    all.sort_by(|a, b| b.updated.cmp(&a.updated));
    Ok(all)
}

/// 작업 화면의 한 줄.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Task {
    #[serde(flatten)]
    pub item: Item,
    pub author: String,
    pub assignees: Vec<String>,
    /// 이름과 색(16진수 6자리).
    pub labels: Vec<(String, String)>,
    pub draft: bool,
    /// APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED
    pub review: Option<String>,
    pub reviewers: Vec<String>,
    /// 닫은 까닭: COMPLETED, NOT_PLANNED, DUPLICATE
    pub reason: Option<String>,
    /// CI 검사: 실패, 진행 중, 전체.
    pub checks: (usize, usize, usize),
    /// MERGEABLE, CONFLICTING, UNKNOWN
    pub mergeable: Option<String>,
    /// 파일 수, 더한 줄, 지운 줄.
    pub delta: Option<(u64, u64, u64)>,
}

fn names(v: &Value, key: &str) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x[key].as_str()).map(str::to_string).collect()
}

fn task(v: &Value) -> Task {
    let labels = v["labels"].as_array().into_iter().flatten();
    let mut item = item(v);
    if v["isCrossRepository"].as_bool() == Some(true) {
        // fork의 브랜치 이름은 `main`일 수도 있다. 가져올 때 쓰는 이름으로 바꾼다 (git::fetch_pr).
        item.branch = Some(format!("pr-{}", item.number));
    }
    let word = |k: &str| v[k].as_str().filter(|r| !r.is_empty()).map(str::to_string);
    // 사람은 login, 팀은 name으로 온다.
    let asked = v["reviewRequests"].as_array().into_iter().flatten().filter_map(|r| r["login"].as_str().or(r["name"].as_str()));
    let ci = parse(v);
    Task {
        item,
        author: v["author"]["login"].as_str().unwrap_or("").into(),
        assignees: names(&v["assignees"], "login"),
        labels: labels.filter_map(|l| Some((l["name"].as_str()?.into(), l["color"].as_str()?.into()))).collect(),
        draft: v["isDraft"].as_bool().unwrap_or(false),
        review: word("reviewDecision"),
        reviewers: asked.map(str::to_string).collect(),
        reason: word("stateReason"),
        checks: (ci.failed.len(), ci.running, v["statusCheckRollup"].as_array().map_or(0, Vec::len)),
        mergeable: word("mergeable"),
        delta: v["changedFiles"].as_u64().map(|n| (n, v["additions"].as_u64().unwrap_or(0), v["deletions"].as_u64().unwrap_or(0))),
    }
}

/// 이슈나 PR 목록. `state`는 open, closed, merged, all이고 `filter`는 `assignee:@me` 같은 GitHub 검색식이다.
pub fn tasks(cwd: &Path, pr: bool, state: &str, filter: &str, limit: usize) -> Result<Vec<Task>> {
    let mut fields = format!("{ITEM},author,assignees,labels");
    if pr {
        fields += ",headRefName,isCrossRepository,isDraft,reviewDecision,reviewRequests,statusCheckRollup,mergeable,changedFiles,additions,deletions";
    } else {
        fields += ",stateReason";
    }
    let (limit, state, find) = (format!("--limit={}", limit.clamp(1, 200)), format!("--state={state}"), format!("--search={filter}"));
    let mut args = vec![if pr { "pr" } else { "issue" }, "list", &state, &limit, "--json", &fields];
    if !filter.trim().is_empty() {
        args.push(&find);
    }
    Ok(gh(cwd, &args)?.as_array().map(|a| a.iter().map(task).collect()).unwrap_or_default())
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "TaskDetail"))]
pub struct Detail {
    pub task: Task,
    pub body: String,
    /// 쓴 사람, 시각, 글.
    pub comments: Vec<(String, String, String)>,
}

pub fn detail(cwd: &Path, pr: bool, number: u64) -> Result<Detail> {
    let fields = format!("{ITEM},author,assignees,labels,body,comments");
    let v = gh(cwd, &[if pr { "pr" } else { "issue" }, "view", &number.to_string(), "--json", &fields])?;
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let comments = v["comments"].as_array().into_iter().flatten();
    Ok(Detail {
        body: text(&v["body"]),
        comments: comments.map(|c| (text(&c["author"]["login"]), text(&c["createdAt"]), text(&c["body"]))).collect(),
        task: task(&v),
    })
}

pub struct PrHead {
    pub pr: Pr,
    pub body: String,
    /// 다른 저장소(fork)에서 온 PR.
    pub fork: bool,
}

pub fn pr_head(cwd: &Path, number: u64) -> Result<PrHead> {
    let v = gh(cwd, &["pr", "view", &number.to_string(), "--json", &format!("{FIELDS},isCrossRepository,body")])?;
    let fork = v["isCrossRepository"].as_bool().unwrap_or(true);
    Ok(PrHead { pr: parse(&v), body: v["body"].as_str().unwrap_or("").into(), fork })
}

/// 켜 둔 항목 중 새로 생긴 일만 알린다.
pub fn news(old: Option<&Pr>, new: &Pr, merged: bool, ci: bool, review: bool, conflict: bool) -> Vec<String> {
    let blank = Pr { state: "OPEN".into(), ..Default::default() };
    let old_pr = old.unwrap_or(&blank);
    let mut out = Vec::new();
    if merged && new.state == "MERGED" && old_pr.state != "MERGED" {
        out.push(t!("병합됨").to_string());
    }
    if ci && !new.failed.is_empty() && new.failed != old_pr.failed {
        let names: Vec<&str> = new.failed.iter().map(|f| f.0.as_str()).collect();
        out.push(tr!("CI 실패: {0}", names.join(", ")));
    }
    if review && new.comments > old_pr.comments && old.is_some() {
        out.push(tr!("새 댓글·리뷰 {0}개", new.comments - old_pr.comments));
    }
    if conflict && new.conflict && !old_pr.conflict {
        out.push(t!("충돌 발생").to_string());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_pr() {
        let p = parse(&json!({
            "number": 7, "title": "t", "url": "u", "headRefName": "minnow/x", "state": "OPEN", "mergeable": "CONFLICTING",
            "statusCheckRollup": [
                { "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "d" },
                { "__typename": "CheckRun", "name": "lint", "status": "IN_PROGRESS", "conclusion": "" },
                { "__typename": "StatusContext", "context": "ci/x", "state": "ERROR", "targetUrl": "e" },
                { "__typename": "CheckRun", "name": "ok", "conclusion": "SUCCESS" }
            ],
            "comments": [{}, {}], "reviews": [{}]
        }));
        assert_eq!(p.failed, vec![("test".into(), "d".into()), ("ci/x".into(), "e".into())]);
        assert_eq!((p.running, p.comments, p.conflict), (1, 3, true));
        assert_eq!(news(None, &p, true, true, true, true).len(), 2);
        assert!(news(Some(&p), &p, true, true, true, true).is_empty());
        assert!(news(None, &p, false, false, false, false).is_empty());
        let merged = Pr { state: "MERGED".into(), ..p.clone() };
        assert_eq!(news(Some(&p), &merged, true, false, false, false), ["병합됨"]);
    }

    #[test]
    fn parses_task() {
        let v = serde_json::json!({ "number": 3, "title": "t", "state": "OPEN", "url": "https://x/pull/3", "updatedAt": "z",
            "author": { "login": "a" }, "assignees": [{ "login": "b" }], "labels": [{ "name": "bug", "color": "ff0000" }],
            "headRefName": "f", "isDraft": true, "reviewDecision": "", "reviewRequests": [{ "login": "c" }, { "name": "팀" }], "mergeable": "CONFLICTING",
            "statusCheckRollup": [{ "conclusion": "FAILURE", "name": "x" }, { "conclusion": "", "name": "y" }, { "state": "SUCCESS", "context": "z" }], "changedFiles": 2, "additions": 5, "deletions": 1 });
        let t = task(&v);
        assert!(t.item.pr && t.draft && t.review.is_none() && t.assignees == ["b"] && t.author == "a");
        assert_eq!((t.checks, t.delta, t.reviewers.join(",").as_str()), ((1, 1, 3), Some((2, 5, 1)), "c,팀"));
        assert_eq!(t.labels, [("bug".to_string(), "ff0000".to_string())]);
        assert_eq!(serde_json::to_value(&t).unwrap()["number"], 3);
        let mut fork = v.clone();
        fork["isCrossRepository"] = true.into();
        assert_eq!((t.item.branch.as_deref(), task(&fork).item.branch.as_deref()), (Some("f"), Some("pr-3")));
    }
}
