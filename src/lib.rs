//! 데몬, CLI, GUI가 함께 쓰는 코드.
#[macro_use]
pub mod lang;
pub mod agents;
pub mod cleanup;
pub mod daemon;
pub mod discard;
pub mod files;
pub mod git;
pub mod github;
pub mod graph;
pub mod outbox;
pub mod panel;
pub mod platform;
pub mod project;
pub mod proto;
pub mod sessions;
pub mod status;
pub mod setup;
pub mod sheet;
pub mod term;
pub mod tidy;
pub mod usage;
pub mod workspace;

use std::{thread::sleep, time::Duration};

use anyhow::{Context, Result, bail};
use proto::{Client, Space};

/// 데몬에 연결하고, 없으면 띄운다.
pub fn connect() -> Result<Client> {
    let home = platform::home()?;
    match platform::connect(&home) {
        Ok(s) => return Ok(Client::new(s)),
        // 데몬은 떠 있다. 새로 띄우려 하지 않는다.
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return Err(e).context(t!("데몬에 접속할 권한이 없음. 에이전트의 샌드박스 안에서는 ask와 worker-done만 쓸 수 있음")),
        Err(_) => {}
    }
    platform::spawn_daemon(&home)?;
    for _ in 0..100 {
        sleep(Duration::from_millis(50));
        if let Ok(s) = platform::connect(&home) {
            return Ok(Client::new(s));
        }
    }
    bail!("{}", tr!("데몬이 시작되지 않음. 로그: {0}", home.join("daemon.log").display()))
}

/// 떠 있는 데몬에만 연결한다. 때때로 재는 일이 데몬을 되살리지 않게 한다.
pub fn attach() -> Result<Client> {
    Ok(Client::new(platform::connect(&platform::home()?)?))
}

pub fn pr_line(x: &Space) -> String {
    let Some(p) = &x.pr else {
        return x.pr_error.clone().unwrap_or_else(|| t!("PR 없음").into());
    };
    let state = match p.state.as_str() {
        "OPEN" => t!("열림"),
        "MERGED" => t!("병합됨"),
        _ => t!("닫힘"),
    };
    let mut t = format!("PR #{} {state}", p.number);
    if !p.failed.is_empty() {
        t += &tr!(" · CI 실패 {0}", p.failed.len());
    }
    if p.running > 0 {
        t += &tr!(" · CI 진행 {0}", p.running);
    }
    if p.conflict {
        t += t!(" · 충돌");
    }
    t + &tr!(" · 댓글 {0}", p.comments)
}
