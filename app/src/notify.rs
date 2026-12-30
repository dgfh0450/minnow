//! 데스크톱 알림. 무엇을 알릴지는 `Watcher`가 정하고, 띄우는 일은 OS별 `native`가 한다.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use minnow::{t, tr};
use minnow::proto::{AgentInfo, Message, Space, Status, Tab};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// 승인을 대신해 주는 hook이나 이어지는 메시지로 곧 다시 일하기 시작하면 알리지 않는다.
const SETTLE: Duration = Duration::from_millis(1500);
/// 메시지 알림의 이름. 에이전트 id와 겹치지 않는다.
pub const INBOX: &str = "inbox";
static APP: OnceLock<AppHandle> = OnceLock::new();
/// 알림을 끈 worktree의 id.
static MUTED: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn mute(spaces: Vec<String>) {
    *MUTED.lock().unwrap_or_else(|e| e.into_inner()) = spaces;
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "NotifySettings"))]
pub struct Settings {
    pub on: bool,
    /// 승인이나 답이 필요할 때.
    pub ask: bool,
    /// 일을 마쳤거나 실패했을 때.
    pub done: bool,
    pub sound: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Note {
    /// 같은 이름의 알림은 새것으로 바뀐다. 누르면 이 탭(또는 받은 메시지)을 연다.
    pub tag: String,
    pub title: String,
    pub body: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Act {
    Show(Note),
    /// 확인했거나 상황이 바뀌어 더는 필요 없다.
    Clear(String),
}

#[derive(Default)]
pub struct Watcher {
    /// None이면 아직 첫 상태를 모른다. 이미 있던 일은 알리지 않는다.
    known: Option<HashMap<String, Seen>>,
    inbox: usize,
    /// 알린 메시지 중 마지막 번호. 읽지 않음으로 되돌린 것을 새 메시지로 알리지 않는다.
    last: u64,
}

struct Seen {
    status: Status,
    since: u64,
    /// 이때까지 그대로면 알린다.
    due: Option<Instant>,
    shown: bool,
}

impl Watcher {
    /// 사용자가 무엇을 보고 있는지 알아야 하는지. 출력이 쏟아질 때마다 창에 묻지 않는다.
    pub fn wants_view(&self, inbox: usize) -> bool {
        inbox > self.inbox || self.known.iter().flat_map(|k| k.values()).any(|s| s.due.is_some() || s.shown)
    }

    /// `visible`은 사용자가 지금 보고 있는 worktree. `mail`은 새 메시지가 왔을 때만 부른다.
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self, agents: &[AgentInfo], spaces: &[Space], inbox: usize, visible: Option<&str>, set: Settings, now: Instant,
        mail: impl FnOnce() -> Option<Message>,
    ) -> Vec<Act> {
        let mut acts = Vec::new();
        let first = self.known.is_none();
        let known = self.known.get_or_insert_default();
        known.retain(|id, s| {
            let here = agents.iter().any(|a| a.id == *id);
            if !here && s.shown {
                acts.push(Act::Clear(id.clone()));
            }
            here
        });
        for a in agents.iter().filter(|a| a.tab == Tab::Claude) {
            let old = known.get(&a.id).map(|s| (s.status, s.since));
            if old != Some((a.status, a.since)) {
                let due = !first && old.is_some_and(|(s, _)| news(a, s, set));
                let last = known.insert(a.id.clone(), Seen { status: a.status, since: a.since, due: due.then(|| now + SETTLE), shown: false });
                if last.is_some_and(|s| s.shown) {
                    acts.push(Act::Clear(a.id.clone()));
                }
            }
            let Some(s) = known.get_mut(&a.id) else { continue };
            if visible == Some(a.space.as_str()) {
                s.due = None;
                if std::mem::take(&mut s.shown) {
                    acts.push(Act::Clear(a.id.clone()));
                }
            } else if s.due.is_some_and(|d| now >= d) {
                s.due = None;
                // 기다리는 사이에 끄거나 메시지가 밀려 있으면 곧 다시 일한다.
                if set.on && (a.status != Status::Idle || a.queued == 0) {
                    s.shown = true;
                    acts.push(Act::Show(describe(a, spaces)));
                }
            }
        }
        if !first && inbox > self.inbox && set.on && set.ask && visible.is_none() {
            let new = mail();
            let old = new.as_ref().is_some_and(|m| m.id <= self.last);
            self.last = new.as_ref().map_or(self.last, |m| m.id.max(self.last));
            let from = new.map(|m| (agents.iter().find(|a| a.id == m.from).map_or(m.from.clone(), |a| a.shown_name().to_string()), m.body));
            let (who, body) = from.unwrap_or_else(|| ("minnow".into(), t!("받은 메시지를 확인하세요").into()));
            if !old {
                acts.push(Act::Show(Note { tag: INBOX.into(), title: cut(&tr!("{0} - 새 메시지", who), 80), body: cut(&plain(&body), 180) }));
            }
        } else if inbox == 0 && self.inbox > 0 {
            acts.push(Act::Clear(INBOX.into()));
        }
        self.inbox = inbox;
        acts
    }
}

fn news(a: &AgentInfo, old: Status, set: Settings) -> bool {
    set.on
        && !MUTED.lock().unwrap_or_else(|e| e.into_inner()).contains(&a.space)
        && match a.status {
            Status::NeedsApproval => set.ask,
            Status::Failed => set.done,
            // worker의 결과는 맡긴 에이전트나 받은 메시지로 간다.
            Status::Idle => set.done && old == Status::Working && a.coordinator.is_none(),
            _ => false,
        }
}

fn describe(a: &AgentInfo, spaces: &[Space]) -> Note {
    let space = spaces.iter().find(|s| s.id == a.space);
    let project = space.and_then(|s| s.root.as_ref().unwrap_or(&s.path).file_name()).map(|n| n.to_string_lossy().into_owned());
    let place = match (project, space.map(|s| s.title.as_str())) {
        (Some(p), Some(t)) if p != t => format!("{p} / {t}"),
        (Some(p), _) => p,
        _ => "minnow".into(),
    };
    let stopped = a.status == Status::Idle && a.note.is_some();
    let what = match a.status {
        Status::NeedsApproval => t!("확인 필요"),
        Status::Failed => t!("실패"),
        _ if stopped => t!("멈춤"),
        _ => t!("작업 완료"),
    };
    let more = if a.status == Status::NeedsApproval { None } else { a.note.as_ref().or(a.last_message.as_ref()) };
    let body = match more.map(|m| plain(m)).filter(|m| !m.is_empty()) {
        Some(m) => format!("{}: {m}", a.shown_name()),
        None => a.shown_name().to_string(),
    };
    Note { tag: a.id.clone(), title: format!("{} - {} {what}", cut(&place, 80), a.cli.title()), body: cut(&body, 180) }
}

/// Markdown 기호와 줄바꿈을 걷어 낸 한 줄.
fn plain(text: &str) -> String {
    let head: String = text.chars().take(4096).filter(|c| !matches!(c, '*' | '`')).collect();
    let lines = head.lines().map(|l| l.trim_start_matches(['#', '>', ' ']));
    lines.flat_map(str::split_whitespace).collect::<Vec<_>>().join(" ")
}

fn cut(text: &str, max: usize) -> String {
    // 제어 문자는 알림 XML에 들어갈 수 없다.
    let clean = || text.chars().filter(|c| !c.is_control());
    if clean().count() <= max { clean().collect() } else { clean().take(max - 1).chain(['…']).collect() }
}

/// 창이 뜰 때 한 번. Mac은 여기서 알림을 누른 것을 받을 준비를 한다.
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    native::init();
    native::clear_all();
}

/// 창이 없으면 눌러도 열 탭이 없으므로 끝날 때 남은 알림을 치운다.
pub fn quit() {
    native::clear_all();
}

/// 권한이 필요하면 묻는다 (Mac). 이미 정했으면 아무 일도 없다.
pub fn allow() {
    native::allow();
}

pub fn run(acts: Vec<Act>, sound: bool) {
    for act in acts {
        match act {
            Act::Show(n) => {
                if let Err(e) = native::show(&n, sound) {
                    eprintln!("{}", tr!("알림 실패: {0}", format!("{:#}", e)));
                }
            }
            Act::Clear(tag) => native::clear(&tag),
        }
    }
}

/// 시험 알림. 못 띄우는 까닭을 돌려준다.
pub fn test(sound: bool) -> anyhow::Result<()> {
    native::ready()?;
    native::show(&Note { tag: "test".into(), title: t!("minnow 알림이 켜졌습니다").into(), body: t!("Claude가 확인을 기다리거나 일을 마치면 이렇게 알려 드립니다.").into() }, sound)
}

/// 알림을 눌렀다. 어느 스레드에서든 불린다.
fn clicked(tag: &str) {
    let Some(app) = APP.get() else { return };
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    let _ = app.emit("notice", tag);
}

#[cfg(windows)]
mod native {
    use std::{
        collections::HashMap,
        sync::{Mutex, Once},
    };

    use anyhow::{Context, Result, bail};
    use minnow::t;
    use windows::{
        Data::Xml::Dom::XmlDocument,
        Foundation::TypedEventHandler,
        UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
        Win32::System::Registry::{HKEY_CURRENT_USER, REG_SZ, RegSetKeyValueW},
        core::HSTRING,
    };

    use super::Note;

    const ID: &str = "dev.minnow.app";
    /// 누른 것을 받으려면 떠 있는 동안 갖고 있어야 한다.
    static LIVE: Mutex<Option<HashMap<String, ToastNotification>>> = Mutex::new(None);

    pub fn init() {}
    pub fn allow() {}

    /// 설치 프로그램이 없으므로 알림에 나올 이름과 그림을 사용자 레지스트리에 직접 알린다.
    fn register() {
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            let set = |name: &str, value: &str| {
                let (key, value) = (HSTRING::from(format!("Software\\Classes\\AppUserModelId\\{ID}")), HSTRING::from(value));
                let bytes = (value.len() as u32 + 1) * 2;
                let _ = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &HSTRING::from(name), REG_SZ.0, Some(value.as_ptr().cast()), bytes) };
            };
            set("DisplayName", "minnow");
            if let Ok(home) = minnow::platform::home() {
                let icon = home.join("icon.png");
                if std::fs::write(&icon, include_bytes!("../icons/icon.png")).is_ok() || icon.is_file() {
                    set("IconUri", &icon.to_string_lossy());
                }
            }
        });
    }

    pub fn ready() -> Result<()> {
        register();
        // 한 번도 알림을 띄우지 않은 앱은 설정을 물을 수 없다고 답하기도 한다. 그때는 띄워 본다.
        match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(ID))?.Setting() {
            Ok(NotificationSetting::Enabled) | Err(_) => Ok(()),
            Ok(_) => bail!("{}", t!("Windows 설정에서 알림이 꺼져 있습니다. 설정 > 시스템 > 알림에서 minnow를 켜 주세요.")),
        }
    }

    pub fn show(n: &Note, sound: bool) -> Result<()> {
        register();
        let doc = XmlDocument::new()?;
        doc.LoadXml(&HSTRING::from(xml(n, sound))).context(t!("알림 내용을 만들지 못함"))?;
        let toast = ToastNotification::CreateToastNotification(&doc)?;
        toast.SetTag(&HSTRING::from(&n.tag))?;
        toast.SetGroup(&HSTRING::from("minnow"))?;
        let tag = n.tag.clone();
        toast.Activated(&TypedEventHandler::new(move |_, _| {
            super::clicked(&tag);
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(ID))?.Show(&toast)?;
        LIVE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default().insert(n.tag.clone(), toast);
        Ok(())
    }

    pub fn clear(tag: &str) {
        LIVE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default().remove(tag);
        if let Ok(h) = ToastNotificationManager::History() {
            let _ = h.RemoveGroupedTagWithId(&HSTRING::from(tag), &HSTRING::from("minnow"), &HSTRING::from(ID));
        }
    }

    pub fn clear_all() {
        if let Ok(h) = ToastNotificationManager::History() {
            let _ = h.ClearWithId(&HSTRING::from(ID));
        }
    }

    pub(super) fn xml(n: &Note, sound: bool) -> String {
        let safe = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let audio = if sound { "" } else { "<audio silent=\"true\"/>" };
        format!("<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual>{audio}</toast>", safe(&n.title), safe(&n.body))
    }
}

#[cfg(target_os = "macos")]
mod native {
    use std::sync::Mutex;

    use anyhow::{Result, bail};
    use minnow::t;
    use block2::{DynBlock, RcBlock};
    use objc2::{
        AnyThread, define_class, msg_send,
        rc::Retained,
        runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject},
    };
    use objc2_foundation::{NSArray, NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions, UNNotificationRequest,
        UNNotificationResponse, UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };

    use super::Note;

    /// 사용자가 허용했는지. None이면 아직 답을 모른다.
    static ALLOWED: Mutex<Option<bool>> = Mutex::new(None);

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "MinnowNotifyDelegate"]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// 창이 앞에 있어도 다른 worktree의 일이면 보인다.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn present(&self, _: &UNUserNotificationCenter, _: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
                done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn opened(&self, _: &UNUserNotificationCenter, r: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
                super::clicked(&r.notification().request().identifier().to_string());
                done.call(());
            }
        }
    );

    /// `.app`으로 묶이지 않은 실행 파일에서 알림 센터를 부르면 프로그램이 죽는다.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        NSBundle::mainBundle().bundlePath().to_string().ends_with(".app").then(UNUserNotificationCenter::currentNotificationCenter)
    }

    pub fn init() {
        let Some(c) = center() else { return };
        let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
        c.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // 알림 센터는 약하게만 가리킨다. 앱이 끝날 때까지 둔다.
        std::mem::forget(delegate);
    }

    pub fn allow() {
        let Some(c) = center() else { return };
        let done = RcBlock::new(|ok: Bool, _: *mut NSError| *ALLOWED.lock().unwrap_or_else(|e| e.into_inner()) = Some(ok.as_bool()));
        c.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &done);
    }

    pub fn ready() -> Result<()> {
        if center().is_none() {
            bail!("{}", t!("Mac에서는 minnow.app으로 열어야 알림이 나옵니다. scripts/bundle-mac.sh로 만드세요."));
        }
        allow();
        for _ in 0..600 {
            match *ALLOWED.lock().unwrap_or_else(|e| e.into_inner()) {
                Some(true) => return Ok(()),
                Some(false) => bail!("{}", t!("macOS가 알림을 막고 있습니다. 시스템 설정 > 알림에서 minnow를 허용해 주세요.")),
                None => {}
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        bail!("{}", t!("알림 권한에 아직 답하지 않았습니다."))
    }

    pub fn show(n: &Note, sound: bool) -> Result<()> {
        let Some(c) = center() else { return Ok(()) };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&n.title));
        content.setBody(&NSString::from_str(&n.body));
        if sound {
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&n.tag), &content, None);
        c.addNotificationRequest_withCompletionHandler(&request, None);
        Ok(())
    }

    pub fn clear(tag: &str) {
        if let Some(c) = center() {
            c.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&[NSString::from_str(tag)]));
        }
    }

    pub fn clear_all() {
        if let Some(c) = center() {
            c.removeAllDeliveredNotifications();
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod native {
    pub fn init() {}
    pub fn allow() {}
    pub fn ready() -> anyhow::Result<()> {
        anyhow::bail!("{}", t!("이 OS에서는 알림을 지원하지 않습니다."))
    }
    pub fn show(_: &super::Note, _: bool) -> anyhow::Result<()> {
        Ok(())
    }
    pub fn clear(_: &str) {}
    pub fn clear_all() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: Settings = Settings { on: true, ask: true, done: true, sound: true };

    fn agent(status: &str, since: u64) -> AgentInfo {
        serde_json::from_value(serde_json::json!({
            "id": "a1", "name": "claude", "tab": "claude", "space": "w1", "cwd": "/x", "status": status, "since": since, "session_id": null, "model": null,
            "permission_mode": null, "coordinator": null, "task_open": false, "last_message": "## 끝\n**합계** `total`을 고침", "note": null, "attention": false,
            "title": "합계 수정"
        })).unwrap()
    }
    fn space() -> Space {
        serde_json::from_value(serde_json::json!({
            "id": "w1", "title": "쿠폰 <오류>", "path": "/p/shop-worktrees/coupon", "root": "/p/shop", "linked": true, "branch": "b", "base_commit": null,
            "memo": null, "copied": [], "pr": null, "pr_at": 0, "pr_error": null, "issue": null
        })).unwrap()
    }
    struct Run(Watcher, Instant);
    impl Run {
        fn at(&mut self, ms: u64, a: AgentInfo, visible: Option<&str>, set: Settings) -> Vec<Act> {
            self.0.step(&[a], &[space()], 0, visible, set, self.1 + Duration::from_millis(ms), || None)
        }
    }
    fn start(status: &str) -> Run {
        let mut r = Run(Watcher::default(), Instant::now());
        assert!(r.at(0, agent(status, 1), None, ALL).is_empty(), "이미 있던 일은 알리지 않는다");
        r
    }

    #[test]
    fn tells_once_when_settled() {
        let mut r = start("working");
        assert!(r.at(100, agent("idle", 2), None, ALL).is_empty());
        let acts = r.at(1700, agent("idle", 2), None, ALL);
        let note = Note { tag: "a1".into(), title: format!("shop / 쿠폰 <오류> - Claude {}", t!("작업 완료")), body: "합계 수정: 끝 합계 total을 고침".into() };
        assert_eq!(acts, [Act::Show(note)]);
        assert!(r.at(5000, agent("idle", 2), None, ALL).is_empty());
        // 창에서 그 worktree를 보면 치운다.
        assert_eq!(r.at(6000, agent("idle", 2), Some("w1"), ALL), [Act::Clear("a1".into())]);
        assert!(!r.0.wants_view(0) && r.0.wants_view(1));
    }

    #[test]
    fn stays_quiet() {
        // 다른 프로그램이 곧바로 승인했다.
        let mut r = start("working");
        r.at(100, agent("needs_approval", 2), None, ALL);
        assert!(r.at(900, agent("working", 3), None, ALL).is_empty());
        assert!(r.at(9000, agent("working", 3), None, ALL).is_empty());
        // 보고 있는 worktree.
        let mut r = start("working");
        r.at(100, agent("idle", 2), Some("w1"), ALL);
        assert!(r.at(9000, agent("idle", 2), None, ALL).is_empty());
        // 끈 종류, 전체 끔, 막 시작한 세션.
        for (from, set) in [("working", Settings { done: false, ..ALL }), ("working", Settings { on: false, ..ALL }), ("starting", ALL)] {
            let mut r = start(from);
            r.at(100, agent("idle", 2), None, set);
            assert!(r.at(9000, agent("idle", 2), None, set).is_empty());
        }
        // 다른 에이전트가 맡긴 일, 밀린 메시지가 있는 에이전트.
        for f in [|a: &mut AgentInfo| a.coordinator = Some("a9".into()), |a: &mut AgentInfo| a.queued = 1] {
            let mut r = start("working");
            let mut a = agent("idle", 2);
            f(&mut a);
            r.at(100, a.clone(), None, ALL);
            assert!(r.at(9000, a, None, ALL).is_empty());
        }
    }

    #[test]
    fn asks_and_clears_when_answered() {
        let mut r = start("working");
        r.at(100, agent("needs_approval", 2), Some("w2"), ALL);
        let acts = r.at(1700, agent("needs_approval", 2), Some("w2"), ALL);
        assert!(matches!(&acts[..], [Act::Show(n)] if n.title.ends_with(t!("확인 필요")) && n.body == "합계 수정"), "{acts:?}");
        assert_eq!(r.at(1800, agent("working", 3), None, ALL), [Act::Clear("a1".into())]);
    }

    #[test]
    fn mail() {
        let mut w = Watcher::default();
        let now = Instant::now();
        let msg = || serde_json::from_value(serde_json::json!({ "id": 1, "from": "a1", "to": "user", "kind": "question", "body": "어느\n쪽?", "at": 0, "delivery": "queued", "answered": false })).ok();
        w.step(&[agent("idle", 1)], &[], 1, None, ALL, now, || unreachable!());
        let acts = w.step(&[agent("idle", 1)], &[], 2, None, ALL, now, msg);
        assert_eq!(acts, [Act::Show(Note { tag: INBOX.into(), title: tr!("{0} - 새 메시지", "합계 수정"), body: "어느 쪽?".into() })]);
        assert_eq!(w.step(&[agent("idle", 1)], &[], 0, None, ALL, now, || None), [Act::Clear(INBOX.into())]);
    }

    #[cfg(windows)]
    #[test]
    fn toast_xml() {
        let n = Note { tag: "t".into(), title: cut("a\u{1b}<b>&", 80), body: cut(&"가".repeat(300), 180) };
        let x = native::xml(&n, false);
        assert!(x.contains("<text>a&lt;b&gt;&amp;</text>") && x.contains("silent") && n.body.chars().count() == 180);
        windows::Data::Xml::Dom::XmlDocument::new().unwrap().LoadXml(&windows::core::HSTRING::from(x)).unwrap();
    }
}
