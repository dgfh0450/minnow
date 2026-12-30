//! hook, 터미널 제목, 화면을 합쳐 에이전트 상태를 정한다.
//!
//! Esc로 중단하거나 승인을 거절하면 Claude Code는 아무 hook도 보내지 않는다.
//! 대기 중일 때 제목이 `✳`로, 작업 중일 때 `◐`/`◑`로 시작하는 것으로 보완한다.
//! 다른 에이전트는 hook 대신 터미널 신호(OSC 7501)로 상태를 직접 알린다. 그때는 화면이나 제목으로 짐작하지 않는다.
use std::collections::BTreeSet;

use base64::{Engine, engine::general_purpose::STANDARD};

use crate::proto::{HookEvent, Status};

const OSC: &[u8] = b"\x1b]7501;";
/// 규격이 정한 한 신호의 최대 길이.
const OSC_MAX: usize = 4096;
/// `7501;?`에 돌려줄 답. 이것을 받아야 상태를 보내는 프로그램이 있다.
pub const OSC_REPLY: &[u8] = b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

/// 프로그램이 스스로 알린 상태. `id`가 있으면 그 아래의 작업이나 창에 대한 것이다.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub id: Option<String>,
    pub state: String,
    pub msg: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Signal {
    Query,
    Report(Report),
}

/// 출력에서 상태 신호만 골라낸다. 신호가 두 번에 나뉘어 와도 된다.
#[derive(Default)]
pub struct Scanner(Vec<u8>);

impl Scanner {
    pub fn feed(&mut self, data: &[u8]) -> Vec<Signal> {
        self.0.extend_from_slice(data);
        let (mut out, mut at) = (Vec::new(), 0);
        while let Some(i) = self.0[at..].windows(OSC.len()).position(|w| w == OSC) {
            let (start, body) = (at + i, at + i + OSC.len());
            let end = self.0[body..].iter().position(|b| matches!(b, 7 | 0x1b));
            match end {
                Some(n) => {
                    out.extend(std::str::from_utf8(&self.0[body..body + n]).ok().and_then(parse));
                    at = body + n;
                }
                None if self.0.len() - start > OSC_MAX => at = body,
                None => {
                    self.0.drain(..start);
                    return out;
                }
            }
        }
        // 끝에 걸린 머리 부분만 남긴다.
        let rest = &self.0[at..];
        let keep = (1..OSC.len()).rev().find(|n| rest.ends_with(&OSC[..*n])).unwrap_or(0);
        self.0.drain(..self.0.len() - keep);
        out
    }
}

fn parse(body: &str) -> Option<Signal> {
    if body.trim() == "?" {
        return Some(Signal::Query);
    }
    let mut r = Report::default();
    for (k, v) in body.split(':').filter_map(|p| p.split_once('=')) {
        match k.trim() {
            "state" => r.state = v.trim().into(),
            "id" => {
                let ok = !v.is_empty() && v.len() <= 128 && v.chars().all(|c| c.is_ascii_alphanumeric() || "_.+-/".contains(c));
                r.id = Some(ok.then(|| v.to_string())?);
            }
            "msg" => {
                let text = STANDARD.decode(v.trim()).ok().and_then(|b| String::from_utf8(b).ok())?;
                r.msg = Some(text.chars().filter(|c| !c.is_control()).collect()).filter(|t: &String| !t.is_empty());
            }
            _ => {}
        }
    }
    matches!(r.state.as_str(), "idle" | "working" | "done" | "blocked" | "error" | "clear").then_some(Signal::Report(r))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Glyph {
    Unknown,
    Idle,
    Busy,
}

#[derive(Debug)]
pub struct Detector {
    pub status: Status,
    pub since: u64,
    glyph: Glyph,
    glyph_at: u64,
    pending_tool: Option<(String, u64)>,
    /// 승인 창에 대답일 수 있는 키가 들어온 시각.
    answered_at: Option<u64>,
    /// 프로그램이 상태를 직접 알려 주는지.
    reports: bool,
    root: Option<String>,
    blocked: BTreeSet<String>,
}

impl Detector {
    pub fn new(status: Status, now: u64) -> Self {
        Self {
            status,
            since: now,
            glyph: Glyph::Unknown,
            glyph_at: now,
            pending_tool: None,
            answered_at: None,
            reports: false,
            root: None,
            blocked: BTreeSet::new(),
        }
    }

    pub fn reporting(status: Status, now: u64) -> Self {
        Self { reports: true, ..Self::new(status, now) }
    }

    pub fn report(&mut self, r: &Report, now: u64) {
        if !self.reports || !self.status.live() || matches!(self.status, Status::Sleeping | Status::Waiting) {
            return;
        }
        match (&r.id, r.state.as_str()) {
            (None, "clear") => {
                self.root = None;
                self.blocked.clear();
            }
            (None, s) => self.root = Some(s.into()),
            (Some(id), "blocked") => {
                self.blocked.insert(id.clone());
            }
            (Some(id), _) => self.blocked.retain(|b| b != id && !b.starts_with(&format!("{id}/"))),
        }
        let status = match self.root.as_deref() {
            _ if !self.blocked.is_empty() => Status::NeedsApproval,
            Some("blocked") => Status::NeedsApproval,
            Some("working") => Status::Working,
            Some(_) => Status::Idle,
            // 신뢰 확인이 끝났지만 아직 준비되지 않았다.
            None if self.status == Status::NeedsApproval => Status::Starting,
            None => return,
        };
        self.set(status, now);
    }

    pub fn set(&mut self, status: Status, now: u64) {
        if self.status != status {
            self.status = status;
            self.since = now;
            self.answered_at = None;
        }
        if status != Status::NeedsApproval {
            self.pending_tool = None;
        }
    }

    pub fn hook(&mut self, e: &HookEvent, now: u64) {
        if !self.status.live() || matches!(self.status, Status::Sleeping | Status::Waiting) {
            return;
        }
        let tool = e.tool.clone().unwrap_or_default();
        match e.name.as_str() {
            "SessionStart" => {
                if self.status != Status::Working {
                    self.set(Status::Idle, now);
                }
            }
            "UserPromptSubmit" => self.set(Status::Working, now),
            "PermissionRequest" => self.ask(tool, e.input_hash, now),
            "PreToolUse" if matches!(tool.as_str(), "AskUserQuestion" | "ExitPlanMode") => {
                self.ask(tool, e.input_hash, now)
            }
            "Notification" if matches!(e.notification.as_deref(), Some("permission_prompt" | "elicitation_dialog")) => {
                if self.status == Status::Working {
                    self.set(Status::NeedsApproval, now);
                }
            }
            "PostToolUse" | "PostToolUseFailure" => {
                // 병렬 도구 중 다른 것이 끝난 경우에는 승인 대기를 유지한다.
                if self.status == Status::NeedsApproval && self.pending_tool == Some((tool, e.input_hash)) {
                    self.set(Status::Working, now);
                }
            }
            "PostToolBatch" if self.status == Status::NeedsApproval && !e.from_subagent => {
                self.set(Status::Working, now);
            }
            "Stop" | "StopFailure" if !e.from_subagent => self.set(Status::Idle, now),
            _ => {}
        }
    }

    fn ask(&mut self, tool: String, hash: u64, now: u64) {
        self.set(Status::NeedsApproval, now);
        self.pending_tool = Some((tool, hash));
        self.answered_at = None;
        // 창이 뜨면 제목이 다시 ✳로 바뀐다. 그 전에 남은 스피너는 무시한다.
        self.glyph = Glyph::Unknown;
        self.glyph_at = now;
    }

    pub fn title(&mut self, title: &str, now: u64) {
        if self.reports {
            return;
        }
        let glyph = match title.chars().next() {
            Some('✳') => Glyph::Idle,
            Some('◐' | '◑' | '◒' | '◓' | '\u{2801}'..='\u{28ff}') => Glyph::Busy,
            _ => return,
        };
        if self.status == Status::NeedsApproval {
            match (self.glyph, glyph) {
                (Glyph::Idle, Glyph::Busy) => self.set(Status::Working, now),
                (Glyph::Unknown, Glyph::Busy) => return,
                _ => {}
            }
        }
        if self.glyph != glyph {
            self.glyph = glyph;
            self.glyph_at = now;
        }
    }

    pub fn input(&mut self, data: &str, now: u64) {
        let answer = matches!(data, "\x1b" | "\r" | "\x03") || data.chars().all(|c| c.is_ascii_digit());
        if self.status == Status::NeedsApproval && answer {
            self.answered_at = Some(now);
        }
    }

    /// `dialog`는 화면 아래에 "esc to cancel" 같은 선택 창이 보이는지.
    pub fn tick(&mut self, dialog: bool, now: u64) {
        if self.reports {
            return;
        }
        let age = |t: u64| now.saturating_sub(t);
        match self.status {
            Status::Starting if dialog && age(self.since) > 2000 => self.set(Status::NeedsApproval, now),
            Status::Working if self.glyph == Glyph::Idle && age(self.since.max(self.glyph_at)) > 1500 => {
                self.set(if dialog { Status::NeedsApproval } else { Status::Idle }, now);
            }
            // Stop 직후 다른 Stop hook이 도는 동안에도 스피너가 잠시 남는다.
            Status::Idle if self.glyph == Glyph::Busy && age(self.since) > 2500 => self.set(Status::Working, now),
            Status::NeedsApproval if self.answered_at.is_some_and(|t| age(t) > 1200) => {
                self.answered_at = None;
                if !dialog && self.glyph != Glyph::Busy {
                    self.set(Status::Idle, now);
                }
            }
            _ => {}
        }
    }

    pub fn can_deliver(&self, now: u64) -> bool {
        self.status == Status::Idle && self.glyph != Glyph::Busy && now.saturating_sub(self.since) > 600
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(name: &str) -> HookEvent {
        HookEvent { name: name.into(), ..Default::default() }
    }
    fn tool(name: &str, tool: &str, hash: u64) -> HookEvent {
        HookEvent { tool: Some(tool.into()), input_hash: hash, ..ev(name) }
    }
    fn working() -> Detector {
        let mut d = Detector::new(Status::Starting, 0);
        d.hook(&ev("SessionStart"), 100);
        d.title("✳ Claude Code", 100);
        d.hook(&ev("UserPromptSubmit"), 1000);
        d
    }

    #[test]
    fn normal_turn() {
        let mut d = working();
        d.tick(false, 1200);
        assert_eq!(d.status, Status::Working);
        d.title("◐ x", 1300);
        d.tick(false, 60_000);
        assert_eq!(d.status, Status::Working);
        d.hook(&ev("Stop"), 60_000);
        assert_eq!(d.status, Status::Idle);
        // Stop 뒤 잠시 남은 스피너로 되돌아가지 않지만 전달도 하지 않는다.
        d.tick(false, 61_000);
        assert_eq!(d.status, Status::Idle);
        assert!(!d.can_deliver(61_000));
        d.title("✳ x", 61_100);
        assert!(d.can_deliver(61_200));
    }

    #[test]
    fn interrupt_without_hook() {
        let mut d = working();
        d.title("◐ x", 1300);
        d.title("✳ x", 5000);
        d.tick(false, 5500);
        assert_eq!(d.status, Status::Working);
        d.tick(false, 6600);
        assert_eq!(d.status, Status::Idle);
    }

    #[test]
    fn approval_denied_with_esc() {
        let mut d = working();
        d.title("◐ x", 1300);
        d.hook(&tool("PermissionRequest", "Write", 7), 2000);
        d.title("◑ x", 2010); // 승인 창이 그려지기 전에 남은 프레임
        assert_eq!(d.status, Status::NeedsApproval);
        d.title("✳ x", 2100);
        d.tick(true, 60_000);
        assert_eq!(d.status, Status::NeedsApproval);
        d.input("\x1b", 60_000);
        d.tick(false, 61_300);
        assert_eq!(d.status, Status::Idle);
    }

    #[test]
    fn approval_accepted() {
        let mut d = working();
        d.hook(&tool("PermissionRequest", "Write", 7), 2000);
        d.hook(&tool("PostToolUse", "Read", 1), 2100);
        assert_eq!(d.status, Status::NeedsApproval);
        d.title("✳ x", 2200);
        d.title("◐ x", 3000);
        assert_eq!(d.status, Status::Working);
        d.hook(&tool("PermissionRequest", "Bash", 8), 4000);
        d.hook(&tool("PostToolUse", "Bash", 8), 4500);
        assert_eq!(d.status, Status::Working);
    }

    #[test]
    fn multi_step_dialog_stays() {
        let mut d = working();
        d.hook(&tool("PreToolUse", "AskUserQuestion", 1), 2000);
        d.title("✳ x", 2100);
        d.input("\r", 3000);
        d.tick(true, 4300);
        assert_eq!(d.status, Status::NeedsApproval);
    }

    #[test]
    fn trust_dialog() {
        let mut d = Detector::new(Status::Starting, 0);
        d.tick(true, 2500);
        assert_eq!(d.status, Status::NeedsApproval);
        d.hook(&ev("SessionStart"), 9000);
        assert_eq!(d.status, Status::Idle);
    }

    #[test]
    fn signals_split_and_checked() {
        let mut s = Scanner::default();
        assert_eq!(s.feed(b"ab\x1b]75"), []);
        assert_eq!(s.feed(b"01;?\x1b\\x"), [Signal::Query]);
        assert_eq!(s.feed(b"\x1b]7501;state=blocked:kind=permission:app=antigravity:msg=VHJ1c3QgdGhpcyBmb2xkZXI/"), []);
        let r = Report { state: "blocked".into(), msg: Some("Trust this folder?".into()), id: None };
        assert_eq!(s.feed(b"\x07\x1b]7501;state=idle:app=codex\x07"), [Signal::Report(r), Signal::Report(Report { state: "idle".into(), ..Default::default() })]);
        // 모르는 상태와 잘못된 id는 버린다.
        assert_eq!(s.feed(b"\x1b]7501;state=x\x07\x1b]7501;state=idle:id=a b\x07"), []);
        assert_eq!(s.feed(&[b"\x1b]7501;".as_slice(), &[b'a'; 9000]].concat()), []);
        assert!(s.0.len() < 10);
        assert_eq!(s.feed(b"\x1b]7501;state=done\x07").len(), 1);
    }

    #[test]
    fn reported_status() {
        let say = |d: &mut Detector, id: Option<&str>, state: &str| d.report(&Report { id: id.map(Into::into), state: state.into(), msg: None }, 10);
        let mut d = Detector::reporting(Status::Starting, 0);
        // 신뢰 확인 창에서는 전달하지 않는다. 화면이나 제목으로도 바뀌지 않는다.
        say(&mut d, Some("startup/trust"), "blocked");
        d.title("✳ x", 20);
        d.tick(false, 90_000);
        assert!(d.status == Status::NeedsApproval && !d.can_deliver(90_000));
        say(&mut d, Some("startup/trust"), "clear");
        assert!(d.status == Status::Starting && !d.can_deliver(90_000));
        say(&mut d, None, "idle");
        assert!(d.status == Status::Idle && d.can_deliver(90_000));
        say(&mut d, None, "working");
        say(&mut d, Some("turn/1"), "blocked");
        assert_eq!(d.status, Status::NeedsApproval);
        say(&mut d, Some("turn"), "clear");
        assert_eq!(d.status, Status::Working);
        say(&mut d, None, "done");
        assert_eq!(d.status, Status::Idle);
        let mut c = Detector::new(Status::Starting, 0);
        say(&mut c, None, "idle");
        assert_eq!(c.status, Status::Starting);
    }

    #[test]
    fn queued_prompt_starts_without_hook() {
        let mut d = working();
        d.hook(&ev("Stop"), 5000);
        d.title("◐ x", 5100);
        d.tick(false, 7600);
        assert_eq!(d.status, Status::Working);
    }
}
