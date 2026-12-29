//! 화면. 데몬이 보내는 스냅샷을 그리고 키 입력을 돌려보낸다.
use std::{
    collections::{HashMap, HashSet},
    env,
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

use anyhow::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use ratatui::{
    DefaultTerminal, Frame,
    buffer::Buffer,
    crossterm::{
        event::{
            self, DisableBracketedPaste, DisableMouseCapture, EnableBracketedPaste, EnableMouseCapture, Event,
            KeyCode, KeyEvent, KeyEventKind, KeyModifiers, MouseButton, MouseEvent, MouseEventKind,
        },
        execute,
    },
    layout::{Constraint, Layout, Position, Rect},
    style::{Color, Modifier, Style, Stylize},
    text::{Line, Span},
    widgets::{Block, Borders, Clear, Paragraph, Wrap},
};
use serde::{Deserialize, Serialize};
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use crate::{
    connect,
    daemon::NEEDS_CONFIRM,
    git,
    panel::{self, Change, Changes, Entry},
    platform,
    image::{self, Protocol},
    pr_line,
    proto::*,
    term::{self, Pixels},
};

const HELP: &[(&str, &str)] = &[
    ("o", "대시보드 (모든 worktree의 상태)"),
    ("j k / ↑ ↓ / 1-9", "worktree 전환"),
    ("h l / ← → / Tab", "탭 전환"),
    ("n", "새 작업 (새 worktree 또는 폴더)"),
    ("c / t", "이 worktree에 Claude 탭 / 터미널 탭 열기"),
    ("b", "왼쪽 목록 열기·접기"),
    ("f / g", "오른쪽 패널의 파일 / 변경 (Esc로 돌아가기, q로 닫기)"),
    ("< >", "오른쪽 패널 폭 (경계를 마우스로 끌어도 됨)"),
    ("/", "worktree 검색"),
    ("s", "보조 터미널 열기·접기"),
    ("u", "위(탭)와 아래(보조 터미널) 사이 이동"),
    ("+ -", "보조 터미널 높이"),
    ("e / T", "메모 / 표시 이름 고치기"),
    ("p", "PR 확인, CI 실패 전달"),
    ("d", "diff 보기, 줄에 메모 달아 보내기"),
    ("i", "받은 메시지"),
    ("m", "밀린 메시지를 지금 전달 (입력창의 초안과 합쳐질 수 있음)"),
    ("x / r", "탭 중지 / 이어서 열기"),
    ("z", "쉬는 에이전트 재우기 (메시지가 오면 깨어남)"),
    ("X", "끝난 탭을 목록에서 지우기"),
    ("D", "worktree 삭제 (폴더 전체, 브랜치는 남김)"),
    ("q", "TUI 닫기 (에이전트는 계속 실행)"),
];

enum Msg {
    Input(Event),
    Snap(Box<Snapshot>),
    Lost(String),
    /// 오래 걸리는 worktree 삭제의 결과. (worktree, 오류)
    Removed(String, Option<String>),
    /// 오른쪽 패널의 변경 목록. (worktree, 결과)
    Changes(String, Result<Changes, String>),
}

// Orca 어두운 테마의 색.
const SIDE_BG: Color = Color::Rgb(0x2a, 0x2a, 0x2a);
const PANEL_BG: Color = Color::Rgb(0x17, 0x17, 0x17);
const TABS_BG: Color = Color::Rgb(0x10, 0x10, 0x10);
const ACTIVE_BG: Color = Color::Rgb(0x40, 0x40, 0x40);
const LINE: Color = Color::Rgb(0x45, 0x45, 0x45);
const TEXT: Color = Color::Rgb(0xf0, 0xf0, 0xf0);
const MUTED: Color = Color::Rgb(0x96, 0x96, 0x96);
const CLAUDE: Color = Color::Rgb(0xd9, 0x77, 0x57);
const BADGE: Color = Color::Rgb(0x4c, 0x3a, 0x78);
const ADDED: Color = Color::Rgb(0x81, 0xb8, 0x8b);
const MODIFIED: Color = Color::Rgb(0xe2, 0xc0, 0x8d);
const DELETED: Color = Color::Rgb(0xc7, 0x4e, 0x39);
const UNTRACKED: Color = Color::Rgb(0x73, 0xc9, 0x91);
const ADDED_BG: Color = Color::Rgb(0x2c, 0x3a, 0x24);
const DELETED_BG: Color = Color::Rgb(0x4b, 0x1c, 0x1c);
const ALERT: Color = Color::Rgb(0xff, 0x7b, 0x72);

/// 다음에 열 때도 그대로 두는 배치.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Sizes {
    side: u16,
    side_open: bool,
    panel: u16,
    panel_open: bool,
    aux: u16,
}

impl Default for Sizes {
    fn default() -> Self {
        Self { side: 34, side_open: true, panel: 36, panel_open: true, aux: 12 }
    }
}

const SIDE_MIN: u16 = 20;
const PANEL_MIN: u16 = 20;
/// 오른쪽 패널을 열어도 에이전트 화면에 남겨 두는 폭.
const CENTER_MIN: u16 = 70;

impl Sizes {
    /// 창 폭에 맞춘 아이콘 줄, 왼쪽 목록, 오른쪽 패널의 폭.
    fn columns(&self, width: u16) -> (u16, u16, u16) {
        let rail = if width >= 100 { 4 } else { 0 };
        let side = match (self.side_open, width >= 80) {
            (false, _) => 0,
            (true, true) => self.side.clamp(SIDE_MIN, width / 2),
            (true, false) => 16.min(width / 2),
        };
        let panel = if self.panel_open { self.panel.min((width - rail - side).saturating_sub(CENTER_MIN)) } else { 0 };
        (rail, side, if panel < PANEL_MIN { 0 } else { panel })
    }

    fn load() -> Self {
        let text = platform::home().ok().and_then(|h| std::fs::read_to_string(h.join("ui.json")).ok());
        text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    /// 저장하지 못해도 이번 화면에는 영향이 없다.
    fn save(&self) {
        if let (Ok(h), Ok(t)) = (platform::home(), serde_json::to_string(self)) {
            let _ = std::fs::write(h.join("ui.json"), t);
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Drag {
    Side,
    Panel,
    Aux,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum View {
    #[default]
    Files,
    Changes,
}

#[derive(Default)]
struct Panel {
    view: View,
    /// 지금 내용이 어느 worktree의 것인지.
    space: Option<String>,
    open: HashSet<PathBuf>,
    rows: Vec<Entry>,
    changes: Option<Result<Changes, String>>,
    at: usize,
    top: usize,
    /// 다음에 그릴 때 선택한 줄이 보이게 옮긴다.
    reveal: bool,
    checked: Option<Instant>,
    busy: bool,
    again: bool,
}

impl Panel {
    fn list(&self) -> &[Change] {
        match &self.changes {
            Some(Ok(c)) => &c.list,
            _ => &[],
        }
    }
    fn len(&self) -> usize {
        if self.view == View::Files { self.rows.len() } else { self.list().len() }
    }
}

/// 마우스로 누를 수 있는 곳.
#[derive(Clone)]
enum Hit {
    Space(String),
    Tab(String),
    CloseTab(String),
    CloseView,
    NewTab,
    NewWork,
    Search,
    Dashboard,
    Inbox,
    Help,
    Side,
    Panel,
    View(View),
    Refresh,
    Row(usize),
}

struct FileView {
    name: String,
    lines: Vec<String>,
    top: usize,
    left: usize,
    /// 닫으면 패널로 돌아간다.
    back: bool,
}

const FOLDER: usize = 0;
const TASK: usize = 1;
const PLACE: usize = 2;
const NAME: usize = 3;
const BRANCH: usize = 4;
const ISSUE: usize = 5;
const NEW_WORKTREE: &str = "새 worktree";
const IN_FOLDER: &str = "이 폴더";

struct Form {
    fields: [(&'static str, String); 6],
    at: usize,
}

enum Field {
    Memo,
    Title,
}

struct DiffView {
    agent: String,
    lines: Vec<git::DiffLine>,
    at: usize,
    top: usize,
    notes: Vec<(usize, String)>,
    editing: Option<String>,
    back: bool,
}

enum Confirm {
    Stop,
    Forget,
    Worktree { space: String, force: bool },
}

enum Mode {
    Normal,
    Prefix,
    /// 오른쪽 패널에서 키를 받는다.
    Panel,
    Search,
    File(FileView),
    Help,
    New(Form),
    /// 처음 쓰는 저장소의 worktree 위치를 묻는다.
    Location { path: String, form: Form },
    Edit { space: String, field: Field, text: String },
    Dashboard,
    Pr,
    Confirm(Confirm, String),
    Diff(DiffView),
    Inbox { mail: Vec<Message>, at: usize, reply: Option<String> },
}

struct App {
    client: Client,
    tx: mpsc::Sender<Msg>,
    /// 데몬에서 화면을 받을 탭과 보조 터미널.
    focus: Arc<Mutex<Focus>>,
    space: Option<String>,
    /// worktree마다 마지막으로 본 탭.
    tabs: HashMap<String, String>,
    /// 방금 만들어 곧 목록에 나타날 탭. (worktree, 탭)
    want: Option<(String, String)>,
    selected: Option<String>,
    spaces: Vec<Space>,
    agents: Vec<AgentInfo>,
    screen: Option<term::Frame>,
    aux_screen: Option<term::Frame>,
    aux_open: bool,
    aux_focus: bool,
    aux_area: Rect,
    sizes: Sizes,
    drag: Option<Drag>,
    /// 끌 수 있는 경계.
    edges: Vec<(Rect, Drag)>,
    hits: Vec<(Rect, Hit)>,
    panel: Panel,
    panel_area: Rect,
    filter: String,
    list_top: usize,
    list_reveal: bool,
    images: Protocol,
    /// Kitty: 바깥 터미널에 보낸 이미지. (에이전트, 배치)
    sent: Vec<(String, term::Virtual)>,
    /// Sixel: 지금 그려져 있는 조각과 그 자리.
    drawn: Vec<(Rect, term::Placed)>,
    pixels: HashMap<(String, u32, u64), Option<Pixels>>,
    inbox: usize,
    seen: HashMap<String, Status>,
    mode: Mode,
    error: Option<String>,
    prefix: char,
    width: u16,
    list_area: Rect,
    term_area: Rect,
    sent_size: Option<(u16, u16, u16, Focus)>,
}

type Focus = (Option<String>, Option<String>);

pub fn run() -> Result<()> {
    let client = connect()?;
    let mut watcher = connect()?;
    let focus = Arc::new(Mutex::new(Focus::default()));
    let (tx, rx) = mpsc::channel();
    let (tx2, focus2) = (tx.clone(), focus.clone());
    thread::spawn(move || {
        let (mut seen, mut seen_screen) = (0, (0, 0));
        loop {
            let (focus, aux) = focus2.lock().unwrap().clone();
            match watcher.get::<Snapshot>(Op::Watch { seen, seen_screen, focus, aux }) {
                Ok(s) => {
                    (seen, seen_screen) = (s.rev, s.screen_rev);
                    if tx2.send(Msg::Snap(Box::new(s))).is_err() {
                        return;
                    }
                }
                Err(e) => {
                    let _ = tx2.send(Msg::Lost(format!("{e:#}")));
                    return;
                }
            }
        }
    });

    let mut terminal = ratatui::init();
    let _ = execute!(std::io::stdout(), EnableMouseCapture, EnableBracketedPaste);
    let tx3 = tx.clone();
    thread::spawn(move || {
        while let Ok(e) = event::read() {
            if tx3.send(Msg::Input(e)).is_err() {
                return;
            }
        }
    });
    let prefix = env::var("MINNOW_PREFIX").ok().and_then(|p| p.chars().next()).filter(char::is_ascii_lowercase);
    let mut app = App {
        client,
        tx,
        focus,
        space: None,
        tabs: HashMap::new(),
        want: None,
        selected: None,
        spaces: Vec::new(),
        agents: Vec::new(),
        screen: None,
        aux_screen: None,
        aux_open: true,
        aux_focus: false,
        aux_area: Rect::ZERO,
        sizes: Sizes::load(),
        drag: None,
        edges: Vec::new(),
        hits: Vec::new(),
        panel: Panel::default(),
        panel_area: Rect::ZERO,
        filter: String::new(),
        list_top: 0,
        list_reveal: true,
        images: Protocol::detect(),
        sent: Vec::new(),
        drawn: Vec::new(),
        pixels: HashMap::new(),
        inbox: 0,
        seen: HashMap::new(),
        mode: Mode::Normal,
        error: None,
        prefix: prefix.unwrap_or('q'),
        width: 0,
        list_area: Rect::ZERO,
        term_area: Rect::ZERO,
        sent_size: None,
    };
    let result = app.main_loop(&mut terminal, &rx);
    for (_, v) in &app.sent {
        print!("{}", image::kitty_delete(v.id));
    }
    let _ = execute!(std::io::stdout(), DisableMouseCapture, DisableBracketedPaste);
    ratatui::restore();
    result
}

fn is_text(k: &KeyEvent) -> bool {
    matches!(k.code, KeyCode::Char(_)) && !k.modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT)
}

/// Windows에서는 붙여넣기가 키 입력으로 쪼개져 온다. 한꺼번에 들어온 키 중간에
/// Enter가 있으면 줄마다 제출되지 않도록 붙여넣기 하나로 합친다.
fn merge_paste(events: Vec<Event>) -> Vec<Event> {
    let keys: Vec<&KeyEvent> = events
        .iter()
        .filter_map(|e| match e {
            Event::Key(k) if k.kind != KeyEventKind::Release => Some(k),
            _ => None,
        })
        .collect();
    let plain = |k: &&KeyEvent| is_text(k) || matches!(k.code, KeyCode::Enter | KeyCode::Tab);
    let inner_enter = keys
        .iter()
        .position(|k| k.code == KeyCode::Enter)
        .is_some_and(|i| i > 0 && keys[i..].iter().any(|k| is_text(k)));
    if keys.len() < 4 || !inner_enter || !keys.iter().all(plain) {
        return events;
    }
    let text = keys
        .iter()
        .map(|k| match k.code {
            KeyCode::Char(c) => c,
            KeyCode::Tab => '\t',
            _ => '\n',
        })
        .collect();
    vec![Event::Paste(text)]
}

/// 키 하나를 터미널 바이트로 바꾼다.
fn encode(k: &KeyEvent, app_cursor: bool) -> Option<String> {
    let m = k.modifiers;
    let (shift, alt, ctrl) =
        (m.contains(KeyModifiers::SHIFT), m.contains(KeyModifiers::ALT), m.contains(KeyModifiers::CONTROL));
    let code = 1 + u8::from(shift) + 2 * u8::from(alt) + 4 * u8::from(ctrl);
    let letter = |c: char| match (code, app_cursor) {
        (1, true) => format!("\x1bO{c}"),
        (1, false) => format!("\x1b[{c}"),
        _ => format!("\x1b[1;{code}{c}"),
    };
    let tilde = |n: u8| if code == 1 { format!("\x1b[{n}~") } else { format!("\x1b[{n};{code}~") };
    Some(match k.code {
        KeyCode::Char(c) => {
            // AltGr은 Windows에서 Ctrl+Alt로 온다. 글자 그대로 보낸다.
            let altgr = ctrl && alt && !c.is_ascii_alphanumeric();
            let base = match c.to_ascii_lowercase() {
                l @ 'a'..='z' if ctrl => ((l as u8 - b'a' + 1) as char).to_string(),
                ' ' | '@' if ctrl && !alt => "\0".into(),
                '[' if ctrl && !alt => "\x1b".into(),
                '\\' if ctrl && !alt => "\x1c".into(),
                ']' if ctrl && !alt => "\x1d".into(),
                '_' | '/' | '-' if ctrl && !alt => "\x1f".into(),
                _ => c.to_string(),
            };
            if alt && !altgr { format!("\x1b{base}") } else { base }
        }
        // 줄바꿈은 LF(Ctrl+J)로 보내야 제출되지 않는다.
        KeyCode::Enter if shift || alt || ctrl => "\n".into(),
        KeyCode::Enter => "\r".into(),
        KeyCode::Backspace if alt || ctrl => "\x1b\x7f".into(),
        KeyCode::Backspace => "\x7f".into(),
        KeyCode::Tab => "\t".into(),
        KeyCode::BackTab => "\x1b[Z".into(),
        KeyCode::Esc => "\x1b".into(),
        KeyCode::Up => letter('A'),
        KeyCode::Down => letter('B'),
        KeyCode::Right => letter('C'),
        KeyCode::Left => letter('D'),
        KeyCode::Home => letter('H'),
        KeyCode::End => letter('F'),
        KeyCode::Insert => tilde(2),
        KeyCode::Delete => tilde(3),
        KeyCode::PageUp => tilde(5),
        KeyCode::PageDown => tilde(6),
        KeyCode::F(n @ 1..=4) if code == 1 => format!("\x1bO{}", (b'P' + n - 1) as char),
        KeyCode::F(n @ 1..=4) => format!("\x1b[1;{code}{}", (b'P' + n - 1) as char),
        KeyCode::F(n @ 5..=12) => tilde([15, 17, 18, 19, 20, 21, 23, 24][n as usize - 5]),
        _ => return None,
    })
}

fn edit(text: &mut String, k: &KeyEvent) {
    match k.code {
        KeyCode::Char('u') if k.modifiers.contains(KeyModifiers::CONTROL) => text.clear(),
        KeyCode::Char(c) if is_text(k) => text.push(c),
        KeyCode::Enter if k.modifiers.intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) => text.push('\n'),
        KeyCode::Backspace => {
            text.pop();
        }
        _ => {}
    }
}

impl App {
    fn main_loop(&mut self, terminal: &mut DefaultTerminal, rx: &mpsc::Receiver<Msg>) -> Result<()> {
        loop {
            self.refresh_panel(false);
            let images = self.prepare_images();
            terminal.draw(|f| self.draw(f))?;
            self.draw_images(images)?;
            let focus = self.focus.lock().unwrap().clone();
            let aux = if self.aux_area.height > 0 { self.aux_area.height } else { self.sizes.aux };
            let size = (self.term_area.height, aux, self.term_area.width, focus.clone());
            if self.sent_size.as_ref() != Some(&size) && size.0 > 0 && size.2 > 0 {
                self.call(Op::Resize { rows: size.0, aux_rows: size.1, cols: size.2, focus: focus.0, aux: focus.1 });
                self.sent_size = Some(size);
            }
            let mut inputs = Vec::new();
            let mut next = rx.recv().ok();
            while let Some(msg) = next {
                match msg {
                    Msg::Input(e) => inputs.push(e),
                    Msg::Snap(s) => self.snapshot(*s),
                    Msg::Removed(_, None) => self.error = None,
                    Msg::Removed(space, Some(e)) if e.contains(NEEDS_CONFIRM) => {
                        let text = format!("{e}\n\n그래도 폴더 전체를 지울까요? 되돌릴 수 없습니다.");
                        self.mode = Mode::Confirm(Confirm::Worktree { space, force: true }, text);
                    }
                    Msg::Removed(_, Some(e)) => self.error = Some(e),
                    Msg::Changes(space, result) => {
                        self.panel.busy = false;
                        if self.panel.space.as_ref() == Some(&space) {
                            self.panel.changes = Some(result);
                            self.panel.at = self.panel.at.min(self.panel.len().saturating_sub(1));
                        }
                        if std::mem::take(&mut self.panel.again) {
                            self.refresh_panel(true);
                        }
                    }
                    Msg::Lost(e) => anyhow::bail!("데몬 연결이 끊김: {e}"),
                }
                // 키가 몰려오면 붙여넣기일 수 있으니 조금 더 모은다.
                let wait = if inputs.len() > 3 { 10 } else { 0 };
                next = rx.recv_timeout(Duration::from_millis(wait)).ok();
            }
            for e in merge_paste(inputs) {
                if self.event(e) {
                    return Ok(());
                }
            }
        }
    }

    fn load_pixels(&mut self, agent: &str, id: u32, generation: u64) {
        let key = (agent.to_string(), id, generation);
        if self.pixels.contains_key(&key) {
            return;
        }
        // 막 지워진 이미지일 수 있으므로 실패해도 알리지 않는다.
        let load = |c: &mut Client| -> Option<Pixels> {
            let v = c.call(Op::Image { agent: agent.into(), id }).ok()?;
            let rgba = STANDARD.decode(v["rgba"].as_str()?).ok()?;
            Some(Pixels { width: v["width"].as_u64()? as u32, height: v["height"].as_u64()? as u32, rgba })
        };
        let p = load(&mut self.client);
        self.pixels.insert(key, p);
    }

    /// 화면을 그리기 전에: 사라진 이미지를 지우고, 그린 뒤에 내보낼 명령을 만든다.
    fn prepare_images(&mut self) -> String {
        use std::fmt::Write;
        let mut after = String::new();
        let mut before = String::new();
        let area = self.term_area;
        let agent = self.selected.clone().unwrap_or_default();
        let empty = Default::default();
        let frame = self.screen.as_ref().unwrap_or(&empty);
        let (placed, virtuals) = (frame.placed.clone(), frame.virtuals.clone());
        match self.images {
            Protocol::Off => return after,
            Protocol::Kitty => {
                let gone = |(a, v): &(String, term::Virtual)| *a != agent || !virtuals.contains(v);
                for (_, v) in self.sent.extract_if(.., |x| gone(x)) {
                    before += &image::kitty_delete(v.id);
                }
                for v in virtuals {
                    if !self.sent.iter().any(|(_, s)| *s == v) {
                        self.load_pixels(&agent, v.id, v.generation);
                        if let Some(Some(p)) = self.pixels.get(&(agent.clone(), v.id, v.generation)) {
                            before += &image::kitty(&v, p);
                        }
                        self.sent.push((agent.clone(), v));
                    }
                }
                self.pixels.clear(); // 바깥 터미널이 보관하므로 더 필요 없다.
            }
            Protocol::Sixel => {
                // 창이 떠 있는 동안에는 글자를 덮지 않게 이미지를 내린다.
                let visible = matches!(self.mode, Mode::Normal | Mode::Prefix | Mode::Panel | Mode::Search);
                let mut now = Vec::new();
                for p in placed.into_iter().filter(|_| visible) {
                    let left = p.col.max(0);
                    let top = p.row.max(0);
                    let right = (p.col + p.cols as i32).min(area.width as i32);
                    let bottom = (p.row + p.rows as i32).min(area.height as i32);
                    if left < right && top < bottom && p.size.0 > 0 && p.size.1 > 0 {
                        let r = Rect::new(area.x + left as u16, area.y + top as u16, (right - left) as u16, (bottom - top) as u16);
                        now.push((r, p));
                    }
                }
                if now == self.drawn {
                    return after;
                }
                // 이미지 자리의 셀은 빈칸이라 ratatui가 다시 쓰지 않는다. 직접 지운다.
                for (r, _) in &self.drawn {
                    for y in r.y..r.bottom() {
                        let _ = write!(before, "\x1b[0m\x1b[{};{}H{:w$}", y + 1, r.x + 1, "", w = r.width as usize);
                    }
                }
                let keep: Vec<_> = now.iter().map(|(_, p)| (agent.clone(), p.id, p.generation)).collect();
                self.pixels.retain(|k, _| keep.contains(k));
                for (r, p) in &now {
                    self.load_pixels(&agent, p.id, p.generation);
                    if let Some(Some(px)) = self.pixels.get(&(agent.clone(), p.id, p.generation)) {
                        let from = ((r.x - area.x) as i32 - p.col, (r.y - area.y) as i32 - p.row);
                        let from = (from.0 as u32, from.1 as u32);
                        let to = (from.0 + u32::from(r.width), from.1 + u32::from(r.height));
                        let _ = write!(after, "\x1b[{};{}H{}", r.y + 1, r.x + 1, image::sixel(p, px, from, to));
                    }
                }
                self.drawn = now;
            }
        }
        if !before.is_empty() {
            use std::io::Write;
            let _ = std::io::stdout().write_all(before.as_bytes());
        }
        after
    }

    fn draw_images(&self, commands: String) -> Result<()> {
        use std::io::Write;
        if !commands.is_empty() {
            // 커서를 저장했다가 되돌려 한글 입력창 위치가 흔들리지 않게 한다.
            let mut out = std::io::stdout().lock();
            write!(out, "\x1b7{commands}\x1b8")?;
            out.flush()?;
        }
        Ok(())
    }

    fn call(&mut self, op: Op) -> Option<serde_json::Value> {
        match self.client.call(op) {
            Ok(v) => Some(v),
            Err(e) => {
                self.error = Some(format!("{e:#}"));
                None
            }
        }
    }

    fn snapshot(&mut self, s: Snapshot) {
        let mut bell = false;
        let mut moved = false;
        for a in &s.agents {
            let old = self.seen.insert(a.id.clone(), a.status);
            let waits = matches!(a.status, Status::NeedsApproval | Status::Failed)
                || (a.status == Status::Idle && old == Some(Status::Working));
            bell |= old.is_some_and(|o| o != a.status) && waits;
            moved |= old != Some(a.status) && Some(&a.space) == self.space.as_ref();
        }
        bell |= s.inbox > self.inbox;
        if bell {
            use std::io::Write;
            let _ = std::io::stdout().write_all(b"\x07");
        }
        self.inbox = s.inbox;
        (self.spaces, self.agents) = (s.spaces, s.agents);
        group(&mut self.spaces);
        if let Some((space, tab)) = self.want.take_if(|w| self.agents.iter().any(|a| a.id == w.1)) {
            // 이미 있는 worktree로 합쳐졌을 수 있으므로 탭이 속한 곳을 다시 찾는다.
            let space = self.agents.iter().find(|a| a.id == tab).map_or(space, |a| a.space.clone());
            self.tabs.insert(space.clone(), tab);
            self.space = Some(space);
            self.aux_focus = false;
        }
        if self.space().is_none() {
            let moved = self.agents.iter().find(|a| Some(&a.id) == self.selected.as_ref()).map(|a| a.space.clone());
            self.space = moved.or_else(|| self.spaces.first().map(|x| x.id.clone()));
        }
        self.refresh_focus();
        let take = |d: Option<ScreenData>, id: Option<String>| d.filter(|d| Some(&d.agent) == id.as_ref()).map(|d| d.frame);
        let (main, aux) = self.focus.lock().unwrap().clone();
        self.screen = take(s.screen, main);
        self.aux_screen = take(s.aux, aux);
        if moved {
            self.refresh_panel(true); // 에이전트가 막 일을 끝냈다면 파일이 바뀌었을 것이다.
        }
    }

    /// 패널이 열려 있을 때만 읽는다. 타이머 없이, 화면이 바뀔 때 5초에 한 번까지만 다시 읽는다.
    fn refresh_panel(&mut self, force: bool) {
        if !self.sizes.panel_open {
            return;
        }
        let (space, path, base) = match self.space().filter(|x| !x.path.as_os_str().is_empty()) {
            Some(x) => (x.id.clone(), x.path.clone(), x.base_commit.clone()),
            None => {
                self.panel.space = None;
                self.panel.rows.clear();
                self.panel.changes = None;
                return;
            }
        };
        let p = &mut self.panel;
        let new = p.space.as_ref() != Some(&space);
        if new {
            p.space = Some(space.clone());
            (p.changes, p.at, p.top) = (None, 0, 0);
        } else if !force && p.checked.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
            return;
        }
        p.checked = Some(Instant::now());
        self.read_tree();
        if std::mem::replace(&mut self.panel.busy, true) {
            self.panel.again = true;
            return;
        }
        let tx = self.tx.clone();
        thread::spawn(move || {
            let result = panel::changes(&path, base.as_deref()).map_err(|e| format!("{e:#}"));
            let _ = tx.send(Msg::Changes(space, result));
        });
    }

    fn read_tree(&mut self) {
        let Some(root) = self.space().map(|x| x.path.clone()) else { return };
        let p = &mut self.panel;
        let kept = p.rows.get(p.at).map(|e| e.path.clone());
        p.rows = panel::tree(&root, &p.open);
        if p.view == View::Files {
            // 위에 파일이 생겨도 고른 줄은 그대로 둔다.
            let same = p.rows.iter().position(|e| Some(&e.path) == kept.as_ref());
            p.at = same.unwrap_or(p.at).min(p.rows.len().saturating_sub(1));
        }
    }

    /// 패널을 열고 키를 옮긴다. `toggle`이면 이미 보고 있을 때 닫는다.
    fn show_panel(&mut self, view: View, toggle: bool) {
        if toggle && self.panel_area.width > 0 && self.panel.view == view {
            self.sizes.panel_open = false;
            self.sizes.save();
            return;
        }
        let (rail, side, _) = self.sizes.columns(self.width);
        if self.width < rail + side + CENTER_MIN + PANEL_MIN {
            self.error = Some(format!("창이 좁아 패널을 열 수 없음. 창을 넓히거나 Ctrl+{} b로 목록을 접으세요", self.prefix.to_ascii_uppercase()));
            return;
        }
        self.sizes.panel_open = true;
        self.sizes.save();
        self.set_view(view);
        self.refresh_panel(true);
        self.mode = Mode::Panel;
    }

    fn set_view(&mut self, view: View) {
        if self.panel.view != view {
            (self.panel.view, self.panel.at, self.panel.top) = (view, 0, 0);
        }
    }

    fn panel_key(&mut self, k: KeyEvent) {
        self.mode = Mode::Panel;
        let last = self.panel.len().saturating_sub(1);
        let at = self.panel.at;
        let files = self.panel.view == View::Files;
        self.panel.reveal = true;
        match k.code {
            KeyCode::Char(c) if c == self.prefix && k.modifiers == KeyModifiers::CONTROL => self.mode = Mode::Prefix,
            KeyCode::Esc => self.mode = Mode::Normal,
            KeyCode::Char('q') => {
                self.sizes.panel_open = false;
                self.sizes.save();
                self.mode = Mode::Normal;
            }
            KeyCode::Down | KeyCode::Char('j') => self.panel.at = (at + 1).min(last),
            KeyCode::Up | KeyCode::Char('k') => self.panel.at = at.saturating_sub(1),
            KeyCode::PageDown => self.panel.at = (at + 20).min(last),
            KeyCode::PageUp => self.panel.at = at.saturating_sub(20),
            KeyCode::Home => self.panel.at = 0,
            KeyCode::End => self.panel.at = last,
            KeyCode::Tab => self.set_view(if files { View::Changes } else { View::Files }),
            KeyCode::Char('f') => self.set_view(View::Files),
            KeyCode::Char('g') => self.set_view(View::Changes),
            KeyCode::Char('r') => self.refresh_panel(true),
            KeyCode::Char('<' | '>') => self.widen(k.code == KeyCode::Char('<')),
            KeyCode::Enter | KeyCode::Right | KeyCode::Char('l') => self.open_row(at, true),
            KeyCode::Left | KeyCode::Char('h') if files => match self.panel.rows.get(at) {
                Some(e) if e.open => self.open_row(at, true),
                Some(e) => {
                    let depth = e.depth;
                    if let Some(up) = self.panel.rows[..at].iter().rposition(|e| e.depth < depth) {
                        self.panel.at = up;
                    }
                }
                None => {}
            },
            _ => {}
        }
    }

    /// 화살표 방향으로 경계를 옮긴다. `<`는 패널을 넓힌다.
    fn widen(&mut self, wider: bool) {
        let shown = if self.panel_area.width > 0 { self.panel_area.width } else { self.sizes.panel };
        self.sizes.panel = if wider { shown + 4 } else { shown.saturating_sub(4).max(PANEL_MIN) };
        let (_, _, fits) = self.sizes.columns(self.width);
        if fits > 0 {
            self.sizes.panel = fits;
        }
        self.sizes.save();
    }

    /// 폴더는 펼치거나 접고, 파일은 가운데에 열고, 변경은 diff에서 그 자리를 연다.
    fn open_row(&mut self, i: usize, back: bool) {
        self.panel.at = i;
        if self.panel.view == View::Changes {
            let Some(path) = self.panel.list().get(i).map(|c| c.path.clone()) else { return };
            self.open_diff(Some(&path), back);
            return;
        }
        let Some(e) = self.panel.rows.get(i).cloned() else { return };
        if e.dir {
            if !self.panel.open.remove(&e.path) {
                self.panel.open.insert(e.path);
            }
            self.read_tree();
            return;
        }
        match panel::read(&e.path) {
            Ok(text) => {
                self.error = None;
                let lines = text.lines().map(panel::clean).collect();
                self.mode = Mode::File(FileView { name: e.name, lines, top: 0, left: 0, back });
            }
            Err(x) => self.error = Some(format!("{}: {x:#}", e.name)),
        }
    }

    fn open_diff(&mut self, file: Option<&str>, back: bool) {
        let Some((path, base)) = self.space().map(|x| (x.path.clone(), x.base_commit.clone())) else { return };
        let agent = self.current().map(|a| a.id.clone()).unwrap_or_default();
        match git::diff(&path, base.as_deref()) {
            Ok(lines) if lines.is_empty() => self.error = Some("변경 없음".into()),
            Ok(lines) => {
                let here = |f: &str| {
                    lines.iter().position(|l| l.at.as_ref().is_some_and(|a| a.0 == f) || l.text == format!("새 파일 {f}"))
                };
                let at = file.and_then(here).unwrap_or(0);
                self.error = None;
                self.mode = Mode::Diff(DiffView { agent, lines, at, top: at, notes: vec![], editing: None, back });
            }
            Err(e) => self.error = Some(format!("{e:#}")),
        }
    }

    fn file_key(&mut self, mut v: FileView, k: KeyEvent) {
        let last = v.lines.len().saturating_sub(1);
        match k.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.mode = if v.back { Mode::Panel } else { Mode::Normal };
                return;
            }
            KeyCode::Down | KeyCode::Char('j') => v.top += 1,
            KeyCode::Up | KeyCode::Char('k') => v.top = v.top.saturating_sub(1),
            KeyCode::PageDown | KeyCode::Char(' ') => v.top += 20,
            KeyCode::PageUp => v.top = v.top.saturating_sub(20),
            KeyCode::Home | KeyCode::Char('g') => v.top = 0,
            KeyCode::End | KeyCode::Char('G') => v.top = last,
            KeyCode::Right | KeyCode::Char('l') => v.left += 8,
            KeyCode::Left | KeyCode::Char('h') => v.left = v.left.saturating_sub(8),
            _ => {}
        }
        v.top = v.top.min(last);
        self.mode = Mode::File(v);
    }

    fn matches(&self, x: &Space) -> bool {
        let q = self.filter.to_lowercase();
        let has = |s: &str| s.to_lowercase().contains(&q);
        q.is_empty() || has(&x.title) || has(&project(x)) || x.branch.as_deref().is_some_and(has)
    }

    fn ask_close(&mut self) {
        if let Some(a) = self.current() {
            self.mode = if a.status.live() {
                Mode::Confirm(Confirm::Stop, format!("{} {}를 중지할까요?", a.id, a.name))
            } else {
                Mode::Confirm(Confirm::Forget, format!("{} {}를 목록에서 지울까요?", a.id, a.name))
            };
        }
    }

    fn new_form(&mut self) {
        let here = env::current_dir().unwrap_or_default();
        let dir = self.space().and_then(|x| x.root.clone().or(Some(x.path.clone()))).unwrap_or(here);
        let git = git::main_root(&dir).is_ok();
        let place = if git { NEW_WORKTREE } else { IN_FOLDER };
        let fields = [
            ("폴더", dir.display().to_string()),
            ("지시 내용", String::new()),
            ("일할 곳 (스페이스로 바꾸기)", place.to_string()),
            ("이름 (비우면 지시를 보고 지음)", String::new()),
            ("브랜치 (비우면 지시를 보고 지음)", String::new()),
            ("GitHub 이슈 번호 (선택)", String::new()),
        ];
        self.mode = Mode::New(Form { fields, at: TASK });
    }

    fn open_inbox(&mut self) {
        if let Some(v) = self.call(Op::Inbox { mark_read: true }) {
            let mail: Vec<Message> = serde_json::from_value(v).unwrap_or_default();
            let at = mail.len().saturating_sub(1);
            self.mode = Mode::Inbox { mail, at, reply: None };
        }
    }

    fn toggle_side(&mut self) {
        self.sizes.side_open = !self.sizes.side_open;
        self.sizes.save();
    }

    fn click(&mut self, hit: Hit) {
        self.mode = Mode::Normal;
        self.error = None;
        match hit {
            Hit::Space(id) => self.select_space(id),
            Hit::Tab(id) => self.select_tab(id),
            Hit::CloseTab(id) => {
                self.select_tab(id);
                self.ask_close();
            }
            Hit::CloseView => {}
            Hit::NewTab => self.open_tab(Tab::Claude),
            Hit::NewWork => self.new_form(),
            Hit::Search => self.mode = Mode::Search,
            Hit::Dashboard => self.mode = Mode::Dashboard,
            Hit::Inbox => self.open_inbox(),
            Hit::Help => self.mode = Mode::Help,
            Hit::Side => self.toggle_side(),
            Hit::Panel => self.show_panel(self.panel.view, true),
            Hit::View(v) => {
                self.set_view(v);
                self.refresh_panel(true);
                self.mode = Mode::Panel;
            }
            Hit::Refresh => self.refresh_panel(true),
            Hit::Row(i) => {
                self.mode = Mode::Panel;
                self.open_row(i, true);
            }
        }
    }

    fn space(&self) -> Option<&Space> {
        self.spaces.iter().find(|x| Some(&x.id) == self.space.as_ref())
    }

    fn tabs_of<'a>(&'a self, space: &'a str) -> impl Iterator<Item = &'a AgentInfo> {
        self.agents.iter().filter(move |a| a.space == space && a.tab != Tab::Aux)
    }

    /// 접어 두면 화면에는 없지만 데몬에서는 계속 돈다.
    fn aux(&self) -> Option<&AgentInfo> {
        self.agents.iter().find(|a| a.tab == Tab::Aux && Some(&a.space) == self.space.as_ref())
    }

    /// 보여 줄 탭과 보조 터미널을 정하고, 바뀌었으면 데몬에 알린다.
    fn refresh_focus(&mut self) {
        let tab = self.space.as_ref().and_then(|x| {
            let last = self.tabs.get(x);
            let kept = self.tabs_of(x).find(|a| Some(&a.id) == last);
            kept.or_else(|| self.tabs_of(x).next()).map(|a| a.id.clone())
        });
        let aux = self.aux().filter(|_| self.aux_open).map(|a| a.id.clone());
        self.aux_focus &= aux.is_some();
        self.selected = tab.clone();
        let new = (tab, aux);
        let mut focus = self.focus.lock().unwrap();
        if *focus != new {
            if focus.0 != new.0 {
                self.screen = None;
            }
            if focus.1 != new.1 {
                self.aux_screen = None;
            }
            *focus = new;
            drop(focus);
            self.call(Op::Poke); // 기다리는 watch를 깨워 새 화면을 받는다.
        }
    }

    fn select_space(&mut self, id: String) {
        self.error = None;
        self.aux_focus = false;
        self.list_reveal = true;
        self.space = Some(id.clone());
        self.call(Op::Visit { space: id });
        self.refresh_focus();
    }

    fn select_tab(&mut self, id: String) {
        if let Some(x) = self.space.clone() {
            self.tabs.insert(x.clone(), id);
            self.select_space(x);
        }
    }

    fn step_space(&mut self, by: isize) {
        let n = self.spaces.len() as isize;
        if n > 0 {
            let i = self.spaces.iter().position(|x| Some(&x.id) == self.space.as_ref()).unwrap_or(0) as isize;
            self.select_space(self.spaces[(i + by).rem_euclid(n) as usize].id.clone());
        }
    }

    fn step_tab(&mut self, by: isize) {
        let Some(x) = self.space.clone() else { return };
        let ids: Vec<String> = self.tabs_of(&x).map(|a| a.id.clone()).collect();
        if !ids.is_empty() {
            let i = ids.iter().position(|a| Some(a) == self.selected.as_ref()).unwrap_or(0) as isize;
            self.select_tab(ids[(i + by).rem_euclid(ids.len() as isize) as usize].clone());
        }
    }

    /// 지금 보는 worktree에 탭을 연다.
    fn open_tab(&mut self, tab: Tab) {
        let Some(space) = self.space.clone() else {
            self.error = Some("먼저 작업을 만드세요 (n)".into());
            return;
        };
        let op = Op::New(NewAgent { space: Some(space), tab, ..Default::default() });
        if let Some(v) = self.call(op) {
            if tab == Tab::Aux {
                (self.aux_open, self.aux_focus) = (true, false);
            } else {
                self.expect(&v);
            }
        }
    }

    fn expect(&mut self, v: &serde_json::Value) {
        if let (Some(id), Some(space)) = (v["id"].as_str(), v["space"].as_str()) {
            self.want = Some((space.into(), id.into()));
        }
    }

    /// 선택한 탭.
    fn current(&self) -> Option<&AgentInfo> {
        self.agents.iter().find(|a| Some(&a.id) == self.selected.as_ref())
    }

    /// 키 입력을 받는 터미널.
    fn active(&self) -> Option<&AgentInfo> {
        if self.aux_focus { self.aux() } else { self.current() }
    }

    fn send(&mut self, data: String) {
        if let Some(a) = self.active().filter(|a| a.status.live()) {
            let agent = a.id.clone();
            if a.status == Status::Sleeping {
                if data == "\r" {
                    self.call(Op::Resume { agent });
                }
                return;
            }
            self.call(Op::Input { agent, data });
        }
    }

    /// true면 종료한다.
    fn event(&mut self, e: Event) -> bool {
        match e {
            Event::Key(k) if k.kind != KeyEventKind::Release => return self.key(k),
            Event::Paste(text) => self.paste(text),
            Event::Mouse(m) => self.mouse(m),
            Event::Resize(..) => self.drawn.clear(), // 화면이 지워지므로 이미지를 다시 그린다.
            _ => {}
        }
        false
    }

    fn paste(&mut self, text: String) {
        let one_line = || text.replace(['\r', '\n'], "");
        match &mut self.mode {
            Mode::New(f) if f.at == PLACE => {}
            Mode::New(f) => {
                let add = if f.at == TASK { text } else { one_line() };
                f.fields[f.at].1.push_str(&add);
            }
            Mode::Location { path: t, .. } | Mode::Edit { text: t, .. } => t.push_str(&one_line()),
            Mode::Diff(DiffView { editing: Some(t), .. }) | Mode::Inbox { reply: Some(t), .. } => t.push_str(&text),
            Mode::Search => self.filter.push_str(&one_line()),
            Mode::Normal => {
                if let Some(a) = self.active().filter(|a| a.status.live() && a.status != Status::Sleeping) {
                    let agent = a.id.clone();
                    self.call(Op::Paste { agent, text });
                }
            }
            _ => {}
        }
    }

    fn mouse(&mut self, m: MouseEvent) {
        let at = Position::new(m.column, m.row);
        let down = m.kind == MouseEventKind::Down(MouseButton::Left);
        let wheel = match m.kind {
            MouseEventKind::ScrollUp => 1,
            MouseEventKind::ScrollDown => -1,
            _ => 0,
        };
        let step = |n: usize, last: usize| if wheel > 0 { n.saturating_sub(3) } else { (n + 3).min(last) };
        let in_center = self.term_area.union(self.aux_area).contains(at);
        match &mut self.mode {
            Mode::Normal | Mode::Panel => {}
            Mode::File(v) => {
                if wheel != 0 && in_center {
                    v.top = step(v.top, v.lines.len().saturating_sub(1));
                    return;
                }
            }
            Mode::Diff(v) => {
                if wheel != 0 && in_center && v.editing.is_none() {
                    v.at = step(v.at, v.lines.len() - 1);
                    return;
                }
                if !v.notes.is_empty() || v.editing.is_some() {
                    return; // 아직 보내지 않은 메모를 잃지 않게 한다.
                }
            }
            _ => return,
        }
        match (m.kind, self.drag) {
            (MouseEventKind::Drag(MouseButton::Left), Some(d)) => {
                let (rail, side, panel) = self.sizes.columns(self.width);
                match d {
                    Drag::Side => {
                        let max = self.width.saturating_sub(rail + panel + CENTER_MIN).max(SIDE_MIN);
                        self.sizes.side = (m.column + 1).saturating_sub(rail).clamp(SIDE_MIN, max);
                    }
                    Drag::Panel => {
                        let max = self.width.saturating_sub(rail + side + CENTER_MIN).max(PANEL_MIN);
                        self.sizes.panel = self.width.saturating_sub(m.column).clamp(PANEL_MIN, max);
                    }
                    Drag::Aux => {
                        self.sizes.aux = self.aux_area.bottom().saturating_sub(m.row + 1).clamp(3, 60);
                    }
                }
                return;
            }
            (MouseEventKind::Up(_), Some(_)) => {
                self.drag = None;
                self.sizes.save();
                return;
            }
            _ => {}
        }
        if down {
            self.drag = self.edges.iter().find(|(r, _)| r.contains(at)).map(|(_, d)| *d);
            if self.drag.is_some() {
                return;
            }
            // 나중에 넣은 것이 더 좁은 자리다.
            if let Some((_, hit)) = self.hits.iter().rev().find(|(r, _)| r.contains(at)).cloned() {
                self.click(hit);
                return;
            }
        }
        if wheel != 0 && self.list_area.contains(at) {
            self.list_top = if wheel > 0 { self.list_top.saturating_sub(3) } else { self.list_top + 3 };
            return;
        }
        if wheel != 0 && self.panel_area.contains(at) {
            self.panel.top = step(self.panel.top, self.panel.len().saturating_sub(1));
            return;
        }
        if !matches!(self.mode, Mode::Normal | Mode::Panel) {
            return;
        }
        let in_aux = self.aux_area.contains(at);
        if !in_aux && !self.term_area.contains(at) {
            return;
        }
        if matches!(m.kind, MouseEventKind::Down(_)) {
            self.aux_focus = in_aux;
            self.mode = Mode::Normal;
        }
        let (screen, area) = if in_aux { (&self.aux_screen, self.aux_area) } else { (&self.screen, self.term_area) };
        let Some(mouse_on) = screen.as_ref().map(|s| s.mouse) else { return };
        let target = if in_aux { self.aux() } else { self.current() }.map(|a| a.id.clone());
        if !mouse_on {
            if let (true, Some(agent)) = (wheel != 0, target) {
                self.call(Op::Scroll { agent, delta: wheel * 3 });
            }
            return;
        }
        let button = |b| match b {
            MouseButton::Left => 0,
            MouseButton::Middle => 1,
            MouseButton::Right => 2,
        };
        let (code, end) = match m.kind {
            MouseEventKind::Down(b) => (button(b), 'M'),
            MouseEventKind::Up(b) => (button(b), 'm'),
            MouseEventKind::Drag(b) => (button(b) + 32, 'M'),
            MouseEventKind::ScrollUp => (64, 'M'),
            MouseEventKind::ScrollDown => (65, 'M'),
            _ => return,
        };
        let (x, y) = (m.column - area.x + 1, m.row - area.y + 1);
        if let Some(agent) = target {
            self.call(Op::Input { agent, data: format!("\x1b[<{code};{x};{y}{end}") });
        }
    }

    fn key(&mut self, k: KeyEvent) -> bool {
        match std::mem::replace(&mut self.mode, Mode::Normal) {
            Mode::Normal => {
                if k.code == KeyCode::Char(self.prefix) && k.modifiers == KeyModifiers::CONTROL {
                    self.mode = Mode::Prefix;
                    self.error = None;
                } else {
                    let screen = if self.aux_focus { &self.aux_screen } else { &self.screen };
                    let app_cursor = screen.as_ref().is_some_and(|s| s.app_cursor);
                    if let Some(data) = encode(&k, app_cursor) {
                        self.send(data);
                    }
                }
            }
            Mode::Prefix => return self.command(k),
            Mode::Help => {}
            Mode::Panel => self.panel_key(k),
            Mode::File(v) => self.file_key(v, k),
            Mode::Search => match k.code {
                KeyCode::Esc => self.filter.clear(),
                KeyCode::Enter => {
                    let first = self.spaces.iter().find(|x| self.matches(x)).map(|x| x.id.clone());
                    self.filter.clear();
                    if let Some(id) = first {
                        self.select_space(id);
                    }
                }
                _ => {
                    edit(&mut self.filter, &k);
                    self.mode = Mode::Search;
                }
            },
            Mode::New(f) => self.form_key(f, k),
            Mode::Location { mut path, form } => match k.code {
                KeyCode::Esc => self.mode = Mode::New(form),
                KeyCode::Enter => {
                    let cwd = PathBuf::from(form.fields[FOLDER].1.trim());
                    let set = ProjectSet { worktrees: Some(path.trim().into()), ..Default::default() };
                    if self.call(Op::Project { cwd, set: Some(set) }).is_some() {
                        self.submit(form);
                    } else {
                        self.mode = Mode::Location { path, form };
                    }
                }
                _ => {
                    edit(&mut path, &k);
                    self.mode = Mode::Location { path, form };
                }
            },
            Mode::Edit { space, field, mut text } => match k.code {
                KeyCode::Esc => {}
                KeyCode::Enter => {
                    let (title, memo) = match field {
                        Field::Title => (Some(text), None),
                        Field::Memo => (None, Some(text)),
                    };
                    self.call(Op::EditSpace { space, title, memo });
                }
                _ => {
                    edit(&mut text, &k);
                    self.mode = Mode::Edit { space, field, text };
                }
            },
            Mode::Dashboard => match k.code {
                KeyCode::Esc | KeyCode::Char('q' | 'o') | KeyCode::Enter => {}
                code => {
                    match code {
                        KeyCode::Down | KeyCode::Char('j') => self.step_space(1),
                        KeyCode::Up | KeyCode::Char('k') => self.step_space(-1),
                        _ => {}
                    }
                    self.mode = Mode::Dashboard;
                }
            },
            Mode::Pr => match (k.code, self.space.clone(), self.current().map(|a| a.id.clone())) {
                (KeyCode::Char('r'), Some(space), _) => {
                    self.call(Op::CheckPr { space, wait: false });
                    self.mode = Mode::Pr;
                }
                (KeyCode::Char('s'), Some(space), Some(agent)) => {
                    self.call(Op::SendCi { space, agent });
                }
                (KeyCode::Esc | KeyCode::Char('q'), ..) => {}
                _ => self.mode = Mode::Pr,
            },
            Mode::Confirm(c, text) => match k.code {
                KeyCode::Char('y') => self.confirmed(c),
                KeyCode::Char('n') | KeyCode::Esc => {}
                _ => self.mode = Mode::Confirm(c, text),
            },
            Mode::Diff(v) => self.diff_key(v, k),
            Mode::Inbox { mail, at, reply } => self.inbox_key(mail, at, reply, k),
        }
        false
    }

    fn command(&mut self, k: KeyEvent) -> bool {
        let cur = self.current().cloned();
        let confirm = |c, t: String| Mode::Confirm(c, t);
        match (k.code, cur) {
            (KeyCode::Char('q'), _) if k.modifiers.is_empty() => return true,
            // prefix를 두 번 누르면 에이전트에 그대로 보낸다.
            (KeyCode::Char(c), _) if c == self.prefix && k.modifiers == KeyModifiers::CONTROL => {
                self.send(((c as u8 - b'a' + 1) as char).to_string());
            }
            (KeyCode::Char('n'), _) => self.new_form(),
            (KeyCode::Char('o'), _) => self.mode = Mode::Dashboard,
            (KeyCode::Char('j') | KeyCode::Down, _) => self.step_space(1),
            (KeyCode::Char('k') | KeyCode::Up, _) => self.step_space(-1),
            (KeyCode::Char('l') | KeyCode::Right | KeyCode::Tab, _) => self.step_tab(1),
            (KeyCode::Char('h') | KeyCode::Left | KeyCode::BackTab, _) => self.step_tab(-1),
            (KeyCode::Char(c @ '1'..='9'), _) => {
                if let Some(x) = self.spaces.get(c as usize - '1' as usize) {
                    self.select_space(x.id.clone());
                }
            }
            (KeyCode::Char('c'), _) => self.open_tab(Tab::Claude),
            (KeyCode::Char('t'), _) => self.open_tab(Tab::Shell),
            (KeyCode::Char('s'), _) => {
                if self.aux().is_none() {
                    self.open_tab(Tab::Aux);
                } else {
                    self.aux_open = !self.aux_open;
                    self.refresh_focus();
                }
            }
            (KeyCode::Char('b'), _) => self.toggle_side(),
            (KeyCode::Char('f'), _) => self.show_panel(View::Files, false),
            (KeyCode::Char('g'), _) => self.show_panel(View::Changes, false),
            (KeyCode::Char('<' | '>'), _) => self.widen(k.code == KeyCode::Char('<')),
            (KeyCode::Char('/'), _) => {
                self.sizes.side_open = true;
                self.mode = Mode::Search;
            }
            (KeyCode::Char('u'), _) => self.aux_focus = !self.aux_focus && self.aux_open && self.aux().is_some(),
            (KeyCode::Char('+' | '='), _) => {
                self.sizes.aux = (self.sizes.aux + 3).min(60);
                self.sizes.save();
            }
            (KeyCode::Char('-'), _) => {
                self.sizes.aux = self.sizes.aux.saturating_sub(3).max(3);
                self.sizes.save();
            }
            (KeyCode::Char(c @ ('e' | 'T')), _) => {
                if let Some(x) = self.space() {
                    let (field, text) = match c {
                        'e' => (Field::Memo, x.memo.clone().unwrap_or_default()),
                        _ => (Field::Title, x.title.clone()),
                    };
                    self.mode = Mode::Edit { space: x.id.clone(), field, text };
                }
            }
            (KeyCode::Char('p'), _) => {
                if let Some(space) = self.space.clone() {
                    self.call(Op::CheckPr { space, wait: false });
                    self.mode = Mode::Pr;
                }
            }
            (KeyCode::Char('D'), _) => {
                if let Some(x) = self.space().filter(|x| x.linked) {
                    let live: Vec<&str> =
                        self.agents.iter().filter(|a| a.space == x.id && a.status.live()).map(|a| a.name.as_str()).collect();
                    let stop = if live.is_empty() { String::new() } else { format!("\n먼저 끝낼 탭: {}", live.join(", ")) };
                    let text = format!("worktree 폴더 전체를 지울까요? 브랜치는 남습니다.\n{}\n{}{stop}", x.title, x.path.display());
                    self.mode = confirm(Confirm::Worktree { space: x.id.clone(), force: false }, text);
                } else {
                    self.error = Some("원래 저장소나 일반 폴더는 지우지 않음".into());
                }
            }
            (KeyCode::Char('i'), _) => self.open_inbox(),
            (KeyCode::Char('?'), _) => self.mode = Mode::Help,
            (KeyCode::Char('d'), _) => self.open_diff(None, false),
            (KeyCode::Char('m'), Some(a)) => {
                self.call(Op::Deliver { agent: a.id });
            }
            (KeyCode::Char('x'), Some(a)) if a.status.live() => {
                self.mode = confirm(Confirm::Stop, format!("{} {}를 중지할까요?", a.id, a.name));
            }
            (KeyCode::Char('z'), Some(a)) => {
                self.call(Op::Sleep { agent: a.id });
            }
            (KeyCode::Char('r'), Some(a)) => {
                self.call(Op::Resume { agent: a.id });
            }
            (KeyCode::Char('X'), None) => {
                if let Some(space) = self.space.clone() {
                    self.call(Op::ForgetSpace { space });
                }
            }
            (KeyCode::Char('X'), Some(a)) => {
                self.mode = confirm(Confirm::Forget, format!("{} {}를 목록에서 지울까요?", a.id, a.name));
            }
            _ => {}
        }
        false
    }

    fn confirmed(&mut self, c: Confirm) {
        let cur = self.current().map(|a| a.id.clone());
        match (c, cur) {
            (Confirm::Stop, Some(agent)) => drop(self.call(Op::Stop { agent })),
            (Confirm::Forget, Some(agent)) => drop(self.call(Op::Forget { agent })),
            (Confirm::Worktree { space, force }, _) => {
                // node_modules가 크면 오래 걸리므로 화면을 막지 않는다.
                self.error = Some("worktree를 지우는 중…".into());
                let tx = self.tx.clone();
                thread::spawn(move || {
                    let op = Op::RemoveWorktree { cwd: PathBuf::new(), target: space.clone(), force };
                    let result = connect().and_then(|mut c| c.call(op));
                    let _ = tx.send(Msg::Removed(space, result.err().map(|e| format!("{e:#}"))));
                });
            }
            _ => {}
        }
    }

    fn form_key(&mut self, mut f: Form, k: KeyEvent) {
        let n = f.fields.len();
        match k.code {
            KeyCode::Esc => return,
            KeyCode::Tab | KeyCode::Down => f.at = (f.at + 1) % n,
            KeyCode::BackTab | KeyCode::Up => f.at = (f.at + n - 1) % n,
            KeyCode::Enter if k.modifiers.is_empty() => return self.submit(f),
            _ if f.at == PLACE => {
                if matches!(k.code, KeyCode::Char(' ') | KeyCode::Left | KeyCode::Right) {
                    let v = &mut f.fields[PLACE].1;
                    *v = if v == NEW_WORKTREE { IN_FOLDER } else { NEW_WORKTREE }.into();
                }
            }
            _ => edit(&mut f.fields[f.at].1, &k),
        }
        self.mode = Mode::New(f);
    }

    fn submit(&mut self, f: Form) {
        let opt = |i: usize| Some(f.fields[i].1.trim().to_string()).filter(|s| !s.is_empty());
        let cwd = PathBuf::from(f.fields[FOLDER].1.trim());
        let issue = match opt(ISSUE).map(|n| n.trim_start_matches('#').parse::<u64>()).transpose() {
            Ok(n) => n,
            Err(_) => {
                self.error = Some("이슈 번호는 숫자여야 함".into());
                self.mode = Mode::New(f);
                return;
            }
        };
        let worktree = f.fields[PLACE].1 == NEW_WORKTREE;
        if !worktree && (issue.is_some() || opt(BRANCH).is_some()) {
            self.error = Some("브랜치와 이슈 번호는 새 worktree에서만 쓸 수 있음".into());
            self.mode = Mode::New(f);
            return;
        }
        if worktree {
            match self.call(Op::Project { cwd: cwd.clone(), set: None }) {
                Some(v) if v["registered"] == true => {}
                Some(v) => {
                    let path = v["project"]["worktrees"].as_str().unwrap_or_default().into();
                    self.mode = Mode::Location { path, form: f };
                    return;
                }
                None => {
                    self.mode = Mode::New(f);
                    return;
                }
            }
        }
        let op = Op::New(NewAgent {
            cwd,
            worktree,
            issue,
            task: opt(TASK),
            name: opt(NAME),
            branch: opt(BRANCH),
            ..Default::default()
        });
        match self.call(op) {
            Some(v) => self.expect(&v),
            None => self.mode = Mode::New(f),
        }
    }

    fn diff_key(&mut self, mut v: DiffView, k: KeyEvent) {
        if let Some(mut t) = v.editing.take() {
            match k.code {
                KeyCode::Esc => {}
                KeyCode::Enter if k.modifiers.is_empty() => {
                    v.notes.retain(|(i, _)| *i != v.at);
                    if !t.trim().is_empty() {
                        v.notes.push((v.at, t));
                        v.notes.sort_by_key(|n| n.0);
                    }
                }
                _ => {
                    edit(&mut t, &k);
                    v.editing = Some(t);
                }
            }
            self.mode = Mode::Diff(v);
            return;
        }
        let last = v.lines.len() - 1;
        match k.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.mode = if v.back { Mode::Panel } else { Mode::Normal };
                return;
            }
            KeyCode::Down | KeyCode::Char('j') => v.at = (v.at + 1).min(last),
            KeyCode::Up | KeyCode::Char('k') => v.at = v.at.saturating_sub(1),
            KeyCode::PageDown | KeyCode::Char(' ') => v.at = (v.at + 20).min(last),
            KeyCode::PageUp => v.at = v.at.saturating_sub(20),
            KeyCode::Home | KeyCode::Char('g') => v.at = 0,
            KeyCode::End | KeyCode::Char('G') => v.at = last,
            KeyCode::Enter | KeyCode::Char('c') if v.lines[v.at].at.is_some() => {
                let old = v.notes.iter().find(|n| n.0 == v.at).map(|n| n.1.clone());
                v.editing = Some(old.unwrap_or_default());
            }
            KeyCode::Char('s') if !v.notes.is_empty() => {
                let mut body = String::from("diff를 보고 남긴 메모입니다. 반영해 주세요.\n");
                for (i, note) in &v.notes {
                    if let Some((file, line)) = &v.lines[*i].at {
                        body += &format!("\n{file}:{line}\n  코드: {}\n  메모: {note}\n", v.lines[*i].text);
                    }
                }
                if self.call(Op::Send { to: v.agent.clone(), body }).is_some() {
                    return;
                }
            }
            _ => {}
        }
        self.mode = Mode::Diff(v);
    }

    fn inbox_key(&mut self, mut mail: Vec<Message>, mut at: usize, mut reply: Option<String>, k: KeyEvent) {
        if let Some(t) = &mut reply {
            match k.code {
                KeyCode::Esc => reply = None,
                KeyCode::Enter if k.modifiers.is_empty() => {
                    let (id, body) = (mail[at].id, t.clone());
                    if !body.trim().is_empty() && self.call(Op::Reply { id, body }).is_some() {
                        mail[at].answered = true;
                        reply = None;
                    }
                }
                _ => edit(t, &k),
            }
        } else {
            match k.code {
                KeyCode::Esc | KeyCode::Char('q') => return,
                KeyCode::Up | KeyCode::Char('k') => at = at.saturating_sub(1),
                KeyCode::Down | KeyCode::Char('j') => at = (at + 1).min(mail.len().saturating_sub(1)),
                KeyCode::Char('r') if mail.get(at).is_some_and(|m| m.kind == Kind::Question && !m.answered) => {
                    reply = Some(String::new());
                }
                _ => {}
            }
        }
        self.mode = Mode::Inbox { mail, at, reply };
    }

    fn draw(&mut self, f: &mut Frame) {
        let [body, bar] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(f.area());
        self.width = body.width;
        self.hits.clear();
        self.edges.clear();
        let (rail, side, panel) = self.sizes.columns(body.width);
        let [rail, list, center, panel] = Layout::horizontal([
            Constraint::Length(rail),
            Constraint::Length(side),
            Constraint::Min(1),
            Constraint::Length(panel),
        ])
        .areas(body);
        let aux = if self.aux().is_some() && self.aux_open { self.sizes.aux.min(center.height.saturating_sub(7)) } else { 0 };
        let [tabs, main, line, low] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Min(1),
            Constraint::Length(self.aux().is_some().into()),
            Constraint::Length(aux),
        ])
        .areas(center);
        (self.term_area, self.aux_area, self.panel_area) = (main, low, panel);
        self.draw_rail(f, rail);
        self.draw_list(f, list);
        self.draw_tabs(f, tabs);
        self.draw_term(f);
        if line.height > 0 {
            let key = self.prefix.to_ascii_uppercase();
            let hint = if aux == 0 { format!("접힘, Ctrl+{key} s 펴기") } else { format!("Ctrl+{key} u 이동, s 접기, +- 높이") };
            let text = format!("── 보조 터미널 ({hint}) ");
            let fill = "─".repeat((line.width as usize).saturating_sub(text.width()));
            let color = if self.aux_focus { Color::Yellow } else { LINE };
            f.render_widget(Line::from(text + &fill).fg(color), line);
            if aux > 0 {
                self.edges.push((line, Drag::Aux));
            }
        }
        if let (Some(screen), true) = (&self.aux_screen, aux > 0) {
            draw_screen(screen, false, low, f.buffer_mut());
            self.place_cursor(f, screen, low, self.aux_focus);
        }
        self.draw_panel(f, panel);
        self.draw_bar(f, bar);
        let below = Rect::new(center.x, main.y, center.width, body.bottom() - main.y);
        self.draw_popup(f, body, below);
    }

    /// 맨 왼쪽 아이콘 줄.
    fn draw_rail(&mut self, f: &mut Frame, area: Rect) {
        if area.width == 0 {
            return;
        }
        paint(f, area, SIDE_BG, MUTED);
        let mail = self.inbox > 0;
        let items = [
            ("≡", self.sizes.side_open, false, Hit::Side),
            ("✉", matches!(self.mode, Mode::Inbox { .. }), mail, Hit::Inbox),
            ("▦", matches!(self.mode, Mode::Dashboard), false, Hit::Dashboard),
            ("±", self.panel_area.width > 0, false, Hit::Panel),
        ];
        for (i, (icon, on, alert, hit)) in items.into_iter().enumerate() {
            let r = Rect::new(area.x, area.y + 1 + 2 * i as u16, area.width, 1).intersection(area);
            let color = if alert { Color::Yellow } else if on { TEXT } else { MUTED };
            f.render_widget(Line::from(format!(" {icon}{}", if alert { "•" } else { "" })).fg(color), r);
            self.hits.push((r, hit));
        }
        let r = Rect::new(area.x, area.bottom().saturating_sub(1), area.width, 1);
        f.render_widget(" ?", r);
        self.hits.push((r, Hit::Help));
    }

    fn place_cursor(&self, f: &mut Frame, screen: &term::Frame, area: Rect, focused: bool) {
        if let (Mode::Normal, true, Some((x, y))) = (&self.mode, focused, screen.cursor)
            && x < area.width
            && y < area.height
        {
            f.set_cursor_position((area.x + x, area.y + y));
        }
    }

    fn draw_tabs(&mut self, f: &mut Frame, area: Rect) {
        paint(f, area, TABS_BG, MUTED);
        // 가운데에 연 파일이나 diff도 탭처럼 보여 준다.
        let view = match &self.mode {
            Mode::File(v) => Some(v.name.clone()),
            Mode::Diff(_) => Some("변경 내용".into()),
            _ => None,
        };
        let on = |a: &AgentInfo| view.is_none() && Some(&a.id) == self.selected.as_ref();
        let mut tabs: Vec<(Line, bool, Hit, Hit)> = Vec::new();
        for a in self.space.iter().flat_map(|x| self.tabs_of(x)) {
            let mail = if a.queued > 0 { format!(" ✉{}", a.queued) } else { String::new() };
            let name = Span::raw(format!(" {}{mail} ", fit(&a.name, 24)));
            let (icon, color) = tab_icon(a);
            let name = if on(a) { name.fg(TEXT) } else { name };
            let line = Line::from(vec![Span::styled(format!(" {icon}"), color), name, "× ".fg(MUTED)]);
            tabs.push((line, on(a), Hit::Tab(a.id.clone()), Hit::CloseTab(a.id.clone())));
        }
        if let Some(name) = view {
            let line = Line::from(vec![format!(" {} ", fit(&name, 24)).fg(TEXT).italic(), "× ".fg(MUTED)]);
            tabs.push((line, true, Hit::CloseView, Hit::CloseView));
        }
        // 넘치면 고른 탭이 보일 때까지 앞쪽 탭을 뺀다. 오른쪽 6칸은 버튼 자리다.
        let room = area.width.saturating_sub(6) as usize;
        let chosen = tabs.iter().position(|t| t.1).unwrap_or(0);
        let mut first = 0;
        while first < chosen && tabs[first..=chosen].iter().map(|t| t.0.width() + 1).sum::<usize>() > room {
            first += 1;
        }
        let end = area.x + room as u16;
        let mut x = area.x;
        for (line, active, open, close) in tabs.into_iter().skip(first) {
            let w = (line.width() as u16).min(end.saturating_sub(x));
            if w < 4 {
                break;
            }
            let r = Rect::new(x, area.y, w, 1);
            if active {
                f.buffer_mut().set_style(r, Style::new().bg(ACTIVE_BG));
            }
            f.render_widget(line, r);
            self.hits.push((r, open));
            self.hits.push((Rect::new(r.right() - 3, r.y, 3, 1), close));
            x += w + 1;
        }
        if self.space.is_some() {
            self.button(f, x, area, " + ", Hit::NewTab);
        }
        if area.width > 10 {
            self.button(f, area.right() - 3, area, " ◨ ", Hit::Panel);
        }
    }

    fn button(&mut self, f: &mut Frame, x: u16, area: Rect, text: &'static str, hit: Hit) {
        let r = Rect::new(x, area.y, text.width() as u16, 1).intersection(area);
        f.render_widget(text, r);
        self.hits.push((r, hit));
    }

    /// 왼쪽: 검색과 프로젝트별 worktree.
    fn draw_list(&mut self, f: &mut Frame, area: Rect) {
        self.list_area = Rect::ZERO;
        if area.width < 8 || area.height < 6 {
            return;
        }
        paint(f, area, SIDE_BG, TEXT);
        let edge = Rect::new(area.right() - 1, area.y, 1, area.height);
        f.render_widget(Block::new().borders(Borders::RIGHT).border_style(Style::new().fg(LINE)), edge);
        self.edges.push((edge, Drag::Side));
        let area = Rect { width: area.width - 1, ..area };
        let width = area.width as usize;
        let at = |y: u16| Rect::new(area.x, area.y + y, area.width, 1);

        let searching = matches!(self.mode, Mode::Search);
        let field = Rect::new(area.x + 1, area.y + 1, area.width - 2, 1);
        paint(f, field, if searching { ACTIVE_BG } else { Color::Rgb(0x35, 0x35, 0x35) }, MUTED);
        let text = if searching { format!(" / {}", self.filter).fg(TEXT) } else { " / 검색".into() };
        let end = field.x + (text.width() as u16).min(field.width - 1);
        f.render_widget(text, field);
        if searching {
            f.set_cursor_position((end, field.y));
        }
        self.hits.push((field, Hit::Search));
        f.render_widget(ends(vec![" 프로젝트".fg(MUTED)], vec!["+ ".fg(MUTED)], width), at(3));
        self.hits.push((Rect::new(area.right() - 3, area.y + 3, 3, 1), Hit::NewWork));

        // (글, 고른 worktree인지, 누르면 갈 worktree)
        let mut rows: Vec<(Line, bool, Option<String>)> = Vec::new();
        let mut chosen = 0..0;
        let now = now_ms();
        let mut last = None;
        for (i, x) in self.spaces.iter().enumerate().filter(|(_, x)| self.matches(x)) {
            if last.replace(project_key(x)) != Some(project_key(x)) {
                let name = project(x);
                let badge: String = name.chars().filter(|c| c.is_alphanumeric()).take(2).collect::<String>().to_uppercase();
                let badge = fit(&badge, 3);
                let head = vec![" ".into(), format!(" {badge} ").fg(TEXT).bg(BADGE), format!(" {name}").bold()];
                rows.push((ends(head, vec![], width), false, None));
            }
            let start = rows.len();
            let selected = Some(&x.id) == self.space.as_ref();
            let top = summary(self.tabs_of(&x.id));
            let attention = !selected && self.tabs_of(&x.id).any(|a| a.attention);
            let title = Span::raw(format!("  {}", panel::clean(&x.title)));
            let title = if attention { title.bold().fg(Color::Yellow) } else { title };
            // 명령을 고르는 동안에는 시간 대신 전환할 번호를 보여 준다.
            let when = match (&self.mode, top) {
                (Mode::Prefix, _) if i < 9 => format!("{} ", i + 1).yellow(),
                (_, Some(a)) => format!("{} ", age(now, a.since)).fg(MUTED),
                _ => "".into(),
            };
            rows.push((ends(vec![title], vec![when], width), selected, Some(x.id.clone())));
            let mut info: Vec<Span> = vec!["  ".into()];
            for a in self.tabs_of(&x.id) {
                let ((icon, color), (mark, tone)) = (tab_icon(a), look(a.status));
                info.push(Span::styled(icon, color));
                if a.tab == Tab::Claude {
                    info.push(Span::styled(mark, tone));
                }
                info.push(" ".into());
            }
            let label = top.map_or(Span::from("탭 없음").fg(MUTED), |a| {
                Span::styled(a.status.label(), if a.status == Status::NeedsApproval { ALERT } else { MUTED })
            });
            info.push(label);
            let pr = x.pr.as_ref().map(|p| format!("#{}{} ", p.number, if p.state == "MERGED" { " 병합됨" } else { "" }).cyan());
            rows.push((ends(info, pr.into_iter().collect(), width), selected, Some(x.id.clone())));
            if let Some(m) = &x.memo {
                rows.push((ends(vec![format!("  {}", panel::clean(m)).cyan()], vec![], width), selected, Some(x.id.clone())));
            }
            if selected {
                chosen = start..rows.len();
            }
            rows.push((Line::default(), false, None));
        }
        let list = Rect::new(area.x, area.y + 5, area.width, area.height - 5);
        let h = list.height as usize;
        if std::mem::take(&mut self.list_reveal) {
            // 첫 줄로 가면 프로젝트 이름도 보이게 한 줄 더 올린다.
            self.list_top = self.list_top.min(chosen.start.saturating_sub(1)).max(chosen.end.saturating_sub(h));
        }
        self.list_top = self.list_top.min(rows.len().saturating_sub(h));
        for (y, (line, selected, id)) in rows.into_iter().skip(self.list_top).take(h).enumerate() {
            let r = Rect::new(list.x, list.y + y as u16, list.width, 1);
            if selected {
                f.buffer_mut().set_style(r, Style::new().bg(ACTIVE_BG));
            }
            f.render_widget(line, r);
            if let Some(id) = id {
                self.hits.push((r, Hit::Space(id)));
            }
        }
        self.list_area = list;
    }

    /// 오른쪽: 파일 트리 또는 변경 목록.
    fn draw_panel(&mut self, f: &mut Frame, area: Rect) {
        if area.width < 8 || area.height < 5 {
            return;
        }
        paint(f, area, PANEL_BG, TEXT);
        let focused = matches!(self.mode, Mode::Panel);
        let edge = Rect::new(area.x, area.y, 1, area.height);
        let color = if focused { MUTED } else { LINE };
        f.render_widget(Block::new().borders(Borders::LEFT).border_style(Style::new().fg(color)), edge);
        self.edges.push((edge, Drag::Panel));
        let area = Rect { x: area.x + 1, width: area.width - 1, ..area };
        let width = area.width as usize;

        let mut x = area.x;
        for (view, text) in [(View::Files, " 파일 ".to_string()), (View::Changes, format!(" 변경 {} ", self.panel.list().len()))] {
            let r = Rect::new(x, area.y, text.width() as u16, 1).intersection(area);
            let on = self.panel.view == view;
            f.render_widget(Line::from(text).style(if on { Style::new().fg(TEXT).bg(ACTIVE_BG) } else { Style::new().fg(MUTED) }), r);
            self.hits.push((r, Hit::View(view)));
            x = r.right() + 1;
        }
        self.button(f, area.right() - 3, area, " × ", Hit::Panel);
        self.button(f, area.right() - 6, area, " ↻ ", Hit::Refresh);

        let changes = self.panel.changes.as_ref().and_then(|c| c.as_ref().ok());
        let list = self.panel.list();
        let (left, right) = match self.panel.view {
            View::Files => {
                let name = self.space().and_then(|x| x.path.file_name()).map(|n| n.to_string_lossy().into_owned());
                (panel::clean(&name.unwrap_or_default()), vec![])
            }
            View::Changes => {
                let (a, r) = list.iter().fold((0, 0), |s, c| (s.0 + c.added, s.1 + c.removed));
                let sum = if list.is_empty() { vec![] } else { vec![format!("+{a}").fg(ADDED), format!(" -{r} ").fg(DELETED)] };
                (changes.map(|c| c.branch.clone().unwrap_or("(브랜치 없음)".into())).unwrap_or_default(), sum)
            }
        };
        f.render_widget(ends(vec![format!(" {left}").bold()], right, width), Rect::new(area.x, area.y + 1, area.width, 1));

        let body = Rect::new(area.x, area.y + 3, area.width, area.height - 3);
        let h = body.height as usize;
        let (at, len) = (self.panel.at, self.panel.len());
        let mut top = self.panel.top;
        if self.panel.reveal {
            top = top.min(at).max((at + 1).saturating_sub(h));
        }
        top = top.min(len.saturating_sub(h));
        let mut lines: Vec<Line> = Vec::new();
        match self.panel.view {
            View::Files => {
                for e in self.panel.rows.iter().skip(top).take(h) {
                    let mark = if !e.dir { "  " } else if e.open { "▾ " } else { "▸ " };
                    let color = changes.and_then(|c| {
                        let path = e.path.strip_prefix(&c.root).ok()?;
                        let hit = |c: &&Change| if e.dir { std::path::Path::new(&c.path).starts_with(path) } else { std::path::Path::new(&c.path) == path };
                        c.list.iter().find(hit).map(|c| if e.dir { MODIFIED } else { kind_color(c.kind) })
                    });
                    let name = e.name.clone().fg(color.unwrap_or(TEXT));
                    lines.push(ends(vec![format!(" {}", "  ".repeat(e.depth)).into(), mark.fg(MUTED), name], vec![], width));
                }
            }
            View::Changes => {
                for c in list.iter().skip(top).take(h) {
                    let (dir, name) = c.path.rsplit_once('/').unwrap_or(("", &c.path));
                    let left = vec![format!(" {}", panel::clean(name)).fg(kind_color(c.kind)), format!(" {}", panel::clean(dir)).fg(MUTED)];
                    let mut right = Vec::new();
                    if c.added > 0 {
                        right.push(format!("+{} ", c.added).fg(ADDED));
                    }
                    if c.removed > 0 {
                        right.push(format!("-{} ", c.removed).fg(DELETED));
                    }
                    right.push(format!("{} ", c.kind).fg(kind_color(c.kind)));
                    lines.push(ends(left, right, width));
                }
            }
        }
        if lines.is_empty() {
            let text = match (&self.panel.changes, self.panel.view) {
                (Some(Err(e)), View::Changes) if e.contains("not a git repository") => "Git 저장소가 아님".into(),
                (Some(Err(e)), View::Changes) => panel::clean(e),
                (None, View::Changes) if self.panel.space.is_some() => "읽는 중…".into(),
                (Some(_), View::Changes) => "변경 없음".into(),
                _ => "파일 없음".into(),
            };
            f.render_widget(Paragraph::new(text).fg(MUTED).wrap(Wrap { trim: true }), body.inner(ratatui::layout::Margin::new(1, 0)));
        }
        for (y, line) in lines.into_iter().enumerate() {
            let r = Rect::new(body.x, body.y + y as u16, body.width, 1);
            if focused && top + y == at {
                f.buffer_mut().set_style(r, Style::new().bg(ACTIVE_BG));
            }
            f.render_widget(line, r);
            self.hits.push((r, Hit::Row(top + y)));
        }
        (self.panel.top, self.panel.reveal) = (top, false);
    }

    fn draw_term(&self, f: &mut Frame) {
        let area = self.term_area;
        if let Some(screen) = &self.screen {
            draw_screen(screen, self.images == Protocol::Kitty, area, f.buffer_mut());
            self.place_cursor(f, screen, area, !self.aux_focus);
            return;
        }
        let key = self.prefix.to_ascii_uppercase();
        let text = match (self.current(), self.space()) {
            (None, None) => format!("작업이 없습니다.\n\nCtrl+{key} n  새 작업\nCtrl+{key} ?  도움말"),
            (None, Some(x)) => {
                format!("{}\n{}\n\nCtrl+{key} c  Claude 탭\nCtrl+{key} t  터미널 탭\nCtrl+{key} D  worktree 삭제", x.title, x.path.display())
            }
            (Some(a), _) => {
                let mut t = format!("{} {}: {}\n{}\n", a.id, a.name, a.status.label(), a.cwd.display());
                if let Some(n) = &a.note {
                    t += &format!("\n{n}\n");
                }
                if let Some(m) = &a.last_message {
                    t += &format!("\n마지막 답:\n{m}\n");
                }
                if a.status == Status::Sleeping {
                    t += "\nEnter  이어서 열기 (메시지를 보내도 열립니다)";
                } else if !a.status.live() {
                    t += &format!("\nCtrl+{key} r  이어서 열기\nCtrl+{key} X  목록에서 지우기");
                }
                t
            }
        };
        f.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), area);
    }

    fn dashboard(&self) -> (Vec<Line<'static>>, usize) {
        let now = now_ms();
        let mut lines = Vec::new();
        let mut at = 0;
        for x in &self.spaces {
            let selected = Some(&x.id) == self.space.as_ref();
            if selected {
                at = lines.len();
            }
            let title = Span::raw(format!(" {} ", x.title)).bold();
            lines.push(Line::from(vec![
                if selected { title.reversed() } else { title },
                Span::raw(x.branch.as_ref().map(|b| format!(" {b}")).unwrap_or_default()).cyan(),
            ]));
            if let Some(m) = &x.memo {
                lines.push(Line::from(format!("   메모: {m}")).yellow());
            }
            if x.pr.is_some() || x.pr_error.is_some() {
                lines.push(Line::from(format!("   {} ({} 전 확인)", pr_line(x), age(now, x.pr_at))));
            }
            for a in self.agents.iter().filter(|a| a.space == x.id) {
                let (icon, color) = look(a.status);
                let said = a.note.as_ref().or(a.last_message.as_ref()).and_then(|m| m.lines().find(|l| !l.trim().is_empty()));
                let name = if a.tab == Tab::Aux { "보조 터미널" } else { a.name.as_str() };
                lines.push(Line::from(vec![
                    Span::styled(format!("   {icon} "), color),
                    Span::raw(format!("{} {name}  {} {}", a.id, a.status.label(), age(now, a.since))),
                    Span::raw(said.map(|s| format!("  {s}")).unwrap_or_default()).dark_gray(),
                ]));
            }
            lines.push(Line::from(format!("   {}", x.path.display())).dark_gray());
            lines.push(Line::default());
        }
        (lines, at)
    }

    fn draw_bar(&mut self, f: &mut Frame, area: Rect) {
        paint(f, area, SIDE_BG, MUTED);
        let key = self.prefix.to_ascii_uppercase();
        let mut left: Vec<Span> = Vec::new();
        if let Some(e) = &self.error {
            left.push(format!(" {} ", panel::clean(&e.replace('\n', " "))).white().on_red());
        } else {
            match &self.mode {
                Mode::Prefix => left.push(" n 새 작업  j/k worktree  h/l 탭  c/t 탭 열기  f 파일  g 변경  b 목록  s 보조  o 대시보드  i 메시지  q 닫기  ? 도움말 ".black().on_yellow()),
                Mode::Panel => left.push(" ↑↓ 이동  Enter 열기  Tab 파일/변경  < > 폭  r 새로고침  Esc 돌아가기  q 닫기 ".fg(TEXT)),
                Mode::File(_) => left.push(" ↑↓ ←→ 이동  q 닫기 ".fg(TEXT)),
                Mode::Search => left.push(" Enter 첫 결과로 이동  Esc 취소 ".fg(TEXT)),
                _ => {
                    left.push(format!(" Ctrl+{key} 명령 ").into());
                    if let Some(n) = self.screen.as_ref().map(|s| s.scrolled).filter(|n| *n > 0) {
                        left.push(format!(" ↑{n}줄 ").black().on_cyan());
                    }
                    if let Some(a) = self.current() {
                        let (icon, color) = look(a.status);
                        left.push(Span::styled(format!(" {icon} "), color));
                        let about = [Some(a.id.as_str()), Some(a.status.label()), a.model.as_deref(), a.permission_mode.as_deref()];
                        left.push(about.into_iter().flatten().collect::<Vec<_>>().join(" · ").into());
                        if let Some(n) = &a.note {
                            left.push(format!("  {}", panel::clean(&n.replace('\n', " "))).yellow());
                        }
                    }
                }
            }
        }
        let mut right = Vec::new();
        for s in [Status::NeedsApproval, Status::Failed, Status::Working, Status::Idle] {
            let n = self.agents.iter().filter(|a| a.tab == Tab::Claude && a.status == s).count();
            if n > 0 {
                let (icon, color) = look(s);
                right.push(Span::styled(format!("{icon} "), color));
                right.push(format!("{} {n}  ", s.label()).into());
            }
        }
        if self.inbox > 0 {
            let text = format!(" ✉ 새 메시지 {} ", self.inbox);
            let w = text.width() as u16;
            self.hits.push((Rect::new(area.right().saturating_sub(w), area.y, w, 1).intersection(area), Hit::Inbox));
            right.push(text.black().on_green());
        }
        f.render_widget(ends(left, right, area.width as usize), area);
    }

    /// `center`는 탭 줄 아래의 가운데 영역. 파일과 diff는 창 대신 그 자리에 그린다.
    fn draw_popup(&mut self, f: &mut Frame, area: Rect, center: Rect) {
        let popup = |f: &mut Frame, w: u16, h: u16, title: &str| {
            let (w, h) = (w.min(area.width), h.min(area.height));
            let r = Rect::new(area.x + (area.width - w) / 2, area.y + (area.height - h) / 2, w, h);
            let block = Block::bordered().title(format!(" {title} "));
            let inner = block.inner(r);
            f.render_widget(Clear, r);
            f.render_widget(block, r);
            inner
        };
        let cursor = |f: &mut Frame, r: Rect, text: &str| {
            let last = text.rsplit('\n').next().unwrap_or("");
            let x = (last.width() as u16).min(r.width.saturating_sub(1));
            let y = (text.matches('\n').count() as u16).min(r.height.saturating_sub(1));
            f.set_cursor_position((r.x + x, r.y + y));
        };
        // 입력이 칸보다 길면 끝부분을 보여 준다.
        let tail = |s: &str, w: u16| {
            let mut s = s;
            while s.width() as u16 >= w && !s.is_empty() {
                s = &s[s.chars().next().map_or(0, char::len_utf8)..];
            }
            s.to_string()
        };
        let self_kind = match &self.mode {
            Mode::Location { .. } => 0,
            Mode::Edit { field: Field::Memo, .. } => 1,
            _ => 2,
        };
        let board = if matches!(self.mode, Mode::Dashboard) { self.dashboard() } else { Default::default() };
        match &mut self.mode {
            Mode::Normal | Mode::Prefix | Mode::Panel | Mode::Search => {}
            Mode::File(v) => {
                f.render_widget(Clear, center);
                let digits = v.lines.len().max(1).to_string().len();
                let lines = v.lines.iter().enumerate().skip(v.top).take(center.height as usize).map(|(i, l)| {
                    let shown: String = l.chars().skip(v.left).collect();
                    Line::from(vec![format!(" {:>digits$}  ", i + 1).fg(MUTED), shown.into()])
                });
                let lines: Vec<Line> = lines.collect();
                f.render_widget(if lines.is_empty() { Paragraph::new(" (빈 파일)") } else { Paragraph::new(lines) }, center);
            }
            Mode::Help => {
                let r = popup(f, 76, HELP.len() as u16 + 5, "도움말");
                let key = self.prefix.to_ascii_uppercase();
                let mut lines = vec![Line::from(format!("Ctrl+{key}를 누른 뒤:"))];
                lines.extend(HELP.iter().map(|(k, d)| Line::from(vec![format!("  {k:<18}").cyan(), Span::raw(*d)])));
                lines.push(Line::from("줄바꿈은 Shift+Enter 또는 Ctrl+J, 글 선택은 Shift+드래그").dark_gray());
                f.render_widget(Paragraph::new(lines), r);
            }
            Mode::New(form) => {
                let r = popup(f, 84, 17, "새 작업 (Tab 이동, Enter 시작, Esc 취소)");
                let mut y = r.y;
                for (i, (label, value)) in form.fields.iter().enumerate() {
                    let h = if i == TASK { 4 } else { 1 };
                    if y + 1 + h > r.bottom() {
                        break;
                    }
                    let style = if i == form.at { Style::new().yellow() } else { Style::new().dark_gray() };
                    f.render_widget(Line::styled(*label, style), Rect::new(r.x, y, r.width, 1));
                    let field = Rect::new(r.x + 2, y + 1, r.width.saturating_sub(2), h);
                    let shown: Vec<String> = value.split('\n').map(|l| tail(l, field.width)).collect();
                    let shown = shown[shown.len().saturating_sub(h as usize)..].join("\n");
                    f.render_widget(Paragraph::new(shown.clone()), field);
                    if i == form.at {
                        cursor(f, field, &shown);
                    }
                    y += 1 + h;
                }
            }
            Mode::Location { path: text, .. } | Mode::Edit { text, .. } => {
                let title = match &self_kind {
                    0 => "처음 쓰는 저장소입니다. worktree를 둘 폴더 (Enter 확인, Esc 취소)",
                    1 => "메모 (Enter 저장, 비우면 지움)",
                    _ => "표시 이름 (Enter 저장, 브랜치와 폴더는 그대로)",
                };
                let r = popup(f, 84, 3, title);
                let shown = tail(text, r.width);
                f.render_widget(shown.as_str(), r);
                cursor(f, r, &shown);
            }
            Mode::Dashboard => {
                let r = popup(f, area.width, area.height, "대시보드 (j/k 이동, Enter 열기, q 닫기)");
                let (lines, at) = board;
                let skip = (at + 8).saturating_sub(r.height as usize).min(at);
                f.render_widget(Paragraph::new(lines.into_iter().skip(skip).collect::<Vec<_>>()), r);
            }
            Mode::Pr => {
                let r = popup(f, 90, 16, "PR (r 다시 확인, s 실패한 CI를 이 탭에 전달, q 닫기)");
                let Some(x) = self.spaces.iter().find(|x| Some(&x.id) == self.space.as_ref()) else { return };
                let mut t = format!("{}\n{} ({} 전 확인)\n", x.title, pr_line(x), age(now_ms(), x.pr_at));
                if let Some(p) = &x.pr {
                    t += &format!("{}\n{}\n", p.title, p.url);
                    p.failed.iter().for_each(|(name, _)| t += &format!("실패: {name}\n"));
                }
                if let (Some(e), true) = (&x.pr_error, x.pr.is_some()) {
                    t += &format!("\n확인 실패: {e}");
                }
                f.render_widget(Paragraph::new(t).wrap(Wrap { trim: false }), r);
            }
            Mode::Confirm(_, text) => {
                let h = text.lines().count() as u16 + 4;
                let r = popup(f, 84, h.max(6), "확인");
                let text = format!("{text}\n\ny 예 / n 아니요");
                f.render_widget(Paragraph::new(text).wrap(Wrap { trim: false }), r);
            }
            Mode::Diff(v) => {
                f.render_widget(Clear, center);
                let [head, r] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(center);
                let title = format!(" c 메모 달기 · s {}에게 보내기({}) · q 닫기", v.agent, v.notes.len());
                f.render_widget(Line::from(title).fg(MUTED), head);
                let [r, foot] = Layout::vertical([Constraint::Min(1), Constraint::Length(3)]).areas(r);
                let h = r.height.max(1) as usize;
                v.top = v.top.min(v.at).max((v.at + 1).saturating_sub(h));
                let lines = v.lines.iter().enumerate().skip(v.top).take(h).map(|(i, l)| {
                    let style = match (l.at.is_some(), l.text.as_bytes().first()) {
                        (true, Some(b'+')) => Style::new().fg(TEXT).bg(ADDED_BG),
                        (true, Some(b'-')) => Style::new().fg(TEXT).bg(DELETED_BG),
                        (false, _) => Style::new().fg(MUTED),
                        _ => Style::new(),
                    };
                    let mark = if v.notes.iter().any(|n| n.0 == i) { "✎ " } else { "  " };
                    let text = format!("{mark}{}", panel::clean(&l.text));
                    // 줄 끝까지 색을 칠한다.
                    let fill = " ".repeat((r.width as usize).saturating_sub(text.width()));
                    let line = Line::from(text + &fill).style(style);
                    if i == v.at { line.reversed() } else { line }
                });
                f.render_widget(Paragraph::new(lines.collect::<Vec<_>>()), r);
                let block = Block::new().borders(Borders::TOP);
                let inner = block.inner(foot);
                f.render_widget(block, foot);
                if let Some(t) = &v.editing {
                    let shown = tail(&format!("메모: {}", t.replace('\n', "⏎")), inner.width);
                    f.render_widget(shown.as_str(), inner);
                    cursor(f, inner, &shown);
                } else if let Some((_, n)) = v.notes.iter().find(|n| n.0 == v.at) {
                    f.render_widget(format!("메모: {n}"), inner);
                } else if let Some((file, line)) = &v.lines[v.at].at {
                    f.render_widget(Line::from(format!("{file}:{line}")).dark_gray(), inner);
                }
            }
            Mode::Inbox { mail, at, reply } => {
                let r = popup(f, area.width * 9 / 10, area.height * 9 / 10, "받은 메시지 (↑↓ 이동, r 답하기, q 닫기)");
                let Some(m) = mail.get(*at) else {
                    f.render_widget("메시지 없음", r);
                    return;
                };
                let [text, foot] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(r);
                let kind = match m.kind {
                    Kind::Question if !m.answered => "질문 (답을 기다림)",
                    Kind::Question => "질문 (답함)",
                    Kind::Done => "완료 보고",
                    Kind::Notice => "알림",
                    _ => "메시지",
                };
                let space = self.spaces.iter().find(|x| x.id == m.from).map_or("", |x| x.title.as_str());
                let name = self.agents.iter().find(|a| a.id == m.from).map_or(space, |a| a.name.as_str());
                let head = format!("{}/{}  #{} {} {name}  {kind}", *at + 1, mail.len(), m.id, m.from);
                let body = Paragraph::new(format!("{head}\n\n{}", m.body)).wrap(Wrap { trim: false });
                f.render_widget(body, text);
                if let Some(t) = reply {
                    let shown = tail(&format!("답: {}", t.replace('\n', "⏎")), foot.width);
                    f.render_widget(shown.as_str(), foot);
                    cursor(f, foot, &shown);
                }
            }
        }
    }
}

fn paint(f: &mut Frame, area: Rect, bg: Color, fg: Color) {
    f.buffer_mut().set_style(area, Style::new().bg(bg).fg(fg));
}

fn kind_color(kind: char) -> Color {
    match kind {
        'A' => ADDED,
        'D' => DELETED,
        'U' => UNTRACKED,
        _ => MODIFIED,
    }
}

fn tab_icon(a: &AgentInfo) -> (&'static str, Color) {
    if a.tab == Tab::Claude { ("✻", CLAUDE) } else { ("$", Color::Cyan) }
}

/// 같은 저장소의 worktree를 묶는 기준.
fn project_key(x: &Space) -> &std::path::Path {
    x.root.as_deref().unwrap_or(&x.path)
}

fn project(x: &Space) -> String {
    let name = project_key(x).file_name().map(|n| panel::clean(&n.to_string_lossy()));
    name.unwrap_or_else(|| "준비 중".into())
}

/// 프로젝트가 처음 나온 순서대로 모은다. 그 안의 순서는 그대로다.
fn group(spaces: &mut [Space]) {
    let mut order: Vec<PathBuf> = Vec::new();
    for x in spaces.iter() {
        if !order.iter().any(|p| p == project_key(x)) {
            order.push(project_key(x).into());
        }
    }
    spaces.sort_by_key(|x| order.iter().position(|p| p == project_key(x)));
}

/// 왼쪽과 오른쪽 끝에 붙인 한 줄. 좁으면 왼쪽 글을 자른다.
fn ends(left: Vec<Span<'static>>, right: Vec<Span<'static>>, width: usize) -> Line<'static> {
    let tail: usize = right.iter().map(Span::width).sum();
    let mut room = width.saturating_sub(tail + usize::from(tail > 0));
    let mut out = Vec::new();
    for s in left {
        if room == 0 {
            break;
        }
        let cut = Span::styled(fit(&s.content, room), s.style);
        room -= cut.width().min(room);
        out.push(cut);
    }
    out.push(" ".repeat(room + usize::from(tail > 0)).into());
    out.extend(right);
    Line::from(out)
}

fn look(s: Status) -> (&'static str, Color) {
    match s {
        Status::Working => ("●", Color::Yellow),
        Status::Idle => ("○", Color::Green),
        Status::NeedsApproval => ("▲", ALERT),
        Status::Preparing | Status::Starting => ("…", Color::Cyan),
        Status::Running => ("$", Color::Cyan),
        Status::Waiting => ("◌", Color::Cyan),
        Status::Sleeping => ("z", Color::DarkGray),
        Status::Exited => ("×", Color::DarkGray),
        Status::Failed => ("!", ALERT),
    }
}

/// 여러 탭 중 사용자가 먼저 알아야 할 상태.
fn summary<'a>(tabs: impl Iterator<Item = &'a AgentInfo>) -> Option<&'a AgentInfo> {
    tabs.min_by_key(|a| match a.status {
        Status::NeedsApproval => 0,
        Status::Failed => 1,
        Status::Working => 2,
        Status::Preparing | Status::Waiting | Status::Starting => 3,
        Status::Idle => 4,
        Status::Sleeping => 5,
        Status::Running => 6,
        Status::Exited => 7,
    })
}

fn age(now: u64, since: u64) -> String {
    match now.saturating_sub(since) / 1000 {
        s @ 0..60 => format!("{s}초"),
        s @ 60..3600 => format!("{}분", s / 60),
        s => format!("{}시간", s / 3600),
    }
}

/// 칸에 맞게 자른다.
fn fit(s: &str, width: usize) -> String {
    if s.width() <= width {
        return s.into();
    }
    let mut out = String::new();
    for c in s.chars() {
        if out.width() + c.width().unwrap_or(0) + 1 > width {
            break;
        }
        out.push(c);
    }
    out + "…"
}

fn draw_screen(frame: &term::Frame, placeholders: bool, area: Rect, buf: &mut Buffer) {
    let color = |c| match c {
        term::Color::None => Color::Reset,
        term::Color::Idx(i) => Color::Indexed(i),
        term::Color::Rgb(r, g, b) => Color::Rgb(r, g, b),
    };
    for (y, line) in frame.lines.iter().take(area.height as usize).enumerate() {
        let mut x = 0u16;
        for run in line {
            let mut style = Style::new().fg(color(run.fg)).bg(color(run.bg));
            for (bit, m) in [
                (term::BOLD, Modifier::BOLD),
                (term::DIM, Modifier::DIM),
                (term::ITALIC, Modifier::ITALIC),
                (term::UNDERLINE, Modifier::UNDERLINED),
                (term::INVERSE, Modifier::REVERSED),
                (term::STRIKE, Modifier::CROSSED_OUT),
                (term::HIDDEN, Modifier::HIDDEN),
            ] {
                if run.attr & bit != 0 {
                    style = style.add_modifier(m);
                }
            }
            let width = if run.wide { 2 } else { 1 };
            let mut put = |symbol: &str| {
                // 두 칸 글자가 오른쪽 끝에서 잘리면 그리지 않는다.
                if x < area.width {
                    let fits = x + width <= area.width;
                    let cell = &mut buf[(area.x + x, area.y + y as u16)];
                    cell.set_symbol(if fits { symbol } else { " " }).set_style(style);
                }
                x = x.saturating_add(width);
            };
            if run.one {
                let hide = run.t.starts_with(term::PLACEHOLDER) && !placeholders;
                put(if hide { " " } else { &run.t });
            } else {
                let mut b = [0; 4];
                run.t.chars().for_each(|c| put(c.encode_utf8(&mut b)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(code: KeyCode, m: KeyModifiers) -> KeyEvent {
        KeyEvent::new(code, m)
    }
    fn typed(s: &str) -> Vec<Event> {
        s.chars()
            .map(|c| Event::Key(key(if c == '\n' { KeyCode::Enter } else { KeyCode::Char(c) }, KeyModifiers::NONE)))
            .collect()
    }

    #[test]
    fn key_bytes() {
        let e = |c, m| encode(&key(c, m), false).unwrap();
        assert_eq!(e(KeyCode::Char('한'), KeyModifiers::NONE), "한");
        assert_eq!(e(KeyCode::Char('c'), KeyModifiers::CONTROL), "\x03");
        assert_eq!(e(KeyCode::Char('p'), KeyModifiers::ALT), "\x1bp");
        assert_eq!(e(KeyCode::Char('@'), KeyModifiers::CONTROL | KeyModifiers::ALT), "@");
        assert_eq!(e(KeyCode::Enter, KeyModifiers::NONE), "\r");
        assert_eq!(e(KeyCode::Enter, KeyModifiers::SHIFT), "\n");
        assert_eq!(e(KeyCode::Up, KeyModifiers::NONE), "\x1b[A");
        assert_eq!(e(KeyCode::Left, KeyModifiers::CONTROL), "\x1b[1;5D");
        assert_eq!(e(KeyCode::F(5), KeyModifiers::NONE), "\x1b[15~");
        assert_eq!(encode(&key(KeyCode::Up, KeyModifiers::NONE), true).unwrap(), "\x1bOA");
    }

    #[test]
    fn paste_is_merged() {
        assert_eq!(merge_paste(typed("첫 줄\n둘째\n")), vec![Event::Paste("첫 줄\n둘째\n".into())]);
        // 빠르게 친 글과 마지막 Enter는 그대로 둔다.
        assert_eq!(merge_paste(typed("안녕하세요\n")).len(), 6);
        assert_eq!(merge_paste(typed("\nabcd")).len(), 5);
    }

    #[test]
    fn column_widths() {
        let s = Sizes::default();
        assert_eq!(s.columns(200), (4, 34, 36));
        assert_eq!(s.columns(120), (4, 34, 0)); // 에이전트 화면이 먼저다.
        assert_eq!(Sizes { side_open: false, ..s.clone() }.columns(120), (4, 0, 36));
        assert_eq!(s.columns(60), (0, 16, 0));
        assert_eq!(s.columns(1), (0, 0, 0));
    }

    #[test]
    fn projects_are_grouped() {
        let x = |id: &str, root: Option<&str>, path: &str| Space {
            id: id.into(),
            root: root.map(Into::into),
            path: path.into(),
            ..Default::default()
        };
        let mut l = vec![x("1", Some("/a"), "/a-w/1"), x("2", None, "/b"), x("3", Some("/a"), "/a"), x("4", None, "/b")];
        group(&mut l);
        assert_eq!(l.iter().map(|x| x.id.as_str()).collect::<String>(), "1324");
        assert_eq!((project(&l[0]), project(&l[2])), ("a".into(), "b".into()));
    }

    #[test]
    fn line_ends() {
        let text = |l: Line| l.spans.iter().map(|s| s.content.to_string()).collect::<String>();
        assert_eq!(text(ends(vec!["가나".into()], vec!["2m".into()], 8)), "가나  2m");
        assert_eq!(text(ends(vec!["가나다라".into()], vec!["2m".into()], 8)), "가나… 2m");
        assert_eq!(ends(vec!["긴 글입니다".into()], vec![], 5).width(), 5);
    }

    #[test]
    fn wide_cells() {
        let run = |t: &str, wide, one| term::Run { t: t.into(), wide, one, fg: Default::default(), bg: Default::default(), attr: 0 };
        let lines = vec![vec![run("a", false, false), run("한글", true, false), run("e\u{301}", false, true)]];
        let frame = term::Frame { cols: 6, lines, ..Default::default() };
        let area = Rect::new(0, 0, 6, 1);
        let mut buf = Buffer::empty(area);
        draw_screen(&frame, false, area, &mut buf);
        let at = |x| buf[(x, 0)].symbol();
        assert_eq!((at(0), at(1), at(3), at(5)), ("a", "한", "글", "e\u{301}"));
    }
}
