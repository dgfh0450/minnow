//! `gh`로 PR과 이슈를 읽는다. 언제 부를지는 데몬이 정하며, 자동 확인은 기본으로 모두 꺼져 있다.
use std::{path::Path, process::Command, time::Duration};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{platform, workspace};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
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
    cmd.args(args).current_dir(cwd).env("GH_PROMPT_DISABLED", "1");
    let out = workspace::output_within(cmd, Duration::from_secs(30)).context("gh 호출 실패")?;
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

/// 켜 둔 항목 중 새로 생긴 일만 알린다.
pub fn news(old: Option<&Pr>, new: &Pr, merged: bool, ci: bool, review: bool, conflict: bool) -> Vec<String> {
    let blank = Pr { state: "OPEN".into(), ..Default::default() };
    let old_pr = old.unwrap_or(&blank);
    let mut out = Vec::new();
    if merged && new.state == "MERGED" && old_pr.state != "MERGED" {
        out.push("병합됨".to_string());
    }
    if ci && !new.failed.is_empty() && new.failed != old_pr.failed {
        let names: Vec<&str> = new.failed.iter().map(|f| f.0.as_str()).collect();
        out.push(format!("CI 실패: {}", names.join(", ")));
    }
    if review && new.comments > old_pr.comments && old.is_some() {
        out.push(format!("새 댓글·리뷰 {}개", new.comments - old_pr.comments));
    }
    if conflict && new.conflict && !old_pr.conflict {
        out.push("충돌 발생".to_string());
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
}
