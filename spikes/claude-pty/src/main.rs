//! 1단계 검증: PTY로 Claude Code를 띄워 hook, 입력, 전역 hook 간섭을 확인한다.
//! 사용법: claude-pty <input|permission|interrupt|isolated|trust|no-cpr>
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread::sleep,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, bail};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde_json::{Value, json};

const EVENTS: &[&str] = &[
    "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
    "PostToolBatch", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd",
];
const ROWS: u16 = 40;
const COLS: u16 = 120;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

/// hook으로 실행될 때: stdin의 JSON을 기록만 하고 아무것도 출력하지 않는다.
fn hook() -> Result<()> {
    let mut raw = Vec::new();
    std::io::stdin().read_to_end(&mut raw)?;
    let leaked: Vec<String> = env::vars_os()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .filter(|k| k.starts_with("ORCA_") || k.starts_with("HERDR_"))
        .collect();
    let line = json!({
        "at": now_ms(),
        "payload": serde_json::from_slice::<Value>(&raw)?,
        "leaked_env": leaked,
    });
    let path = env::var_os("MINNOW_SPIKE_EVENTS").context("MINNOW_SPIKE_EVENTS 없음")?;
    let mut f = fs::OpenOptions::new().create(true).append(true).open(path)?;
    f.write_all(format!("{line}\n").as_bytes())?;
    Ok(())
}

fn should_drop(key: &str) -> bool {
    let k = key.to_ascii_uppercase();
    k.starts_with("ORCA_")
        || k.starts_with("HERDR_")
        || k.starts_with("CLAUDE_CODE_")
        || matches!(k.as_str(), "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT")
}

#[derive(Default)]
struct Seen {
    bytes: usize,
    cpr: usize,
    paste_on: bool,
}

struct Session {
    child: Box<dyn Child + Send + Sync>,
    _master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    parser: Arc<Mutex<vt100::Parser>>,
    seen: Arc<Mutex<Seen>>,
    events: PathBuf,
    cursor: usize,
    start: Instant,
    start_ms: u64,
}

fn count(hay: &[u8], needle: &[u8]) -> usize {
    hay.windows(needle.len()).filter(|w| *w == needle).count()
}

impl Session {
    fn spawn(dir: &Path, tag: &str, cwd: &Path, extra: &[&str], reply_cpr: bool) -> Result<Self> {
        fs::create_dir_all(dir)?;
        let exe = env::current_exe()?;
        let hooks: serde_json::Map<String, Value> = EVENTS
            .iter()
            .map(|e| {
                let cmd = json!({"type": "command", "command": exe, "args": ["hook"], "timeout": 10});
                (e.to_string(), json!([{"hooks": [cmd]}]))
            })
            .collect();
        let settings = dir.join("settings.json");
        fs::write(&settings, serde_json::to_vec_pretty(&json!({"hooks": hooks}))?)?;
        let events = dir.join(format!("{tag}.events.jsonl"));
        fs::write(&events, "")?;

        let mut cmd = CommandBuilder::new("claude");
        cmd.env_clear();
        for (k, v) in env::vars_os() {
            if !should_drop(&k.to_string_lossy()) {
                cmd.env(k, v);
            }
        }
        cmd.env("MINNOW_SPIKE_EVENTS", &events);
        cmd.env("CLAUDE_CODE_FORCE_TERMINAL_IMAGES", "1");
        cmd.args(["--model", "haiku", "--settings"]);
        cmd.arg(&settings);
        cmd.arg("--debug-file");
        cmd.arg(dir.join(format!("{tag}.debug.log")));
        cmd.args(extra);
        cmd.cwd(cwd);

        let pair = native_pty_system().openpty(PtySize { rows: ROWS, cols: COLS, pixel_width: 0, pixel_height: 0 })?;
        let (start, start_ms) = (Instant::now(), now_ms());
        let child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        let writer = Arc::new(Mutex::new(pair.master.take_writer()?));
        let parser = Arc::new(Mutex::new(vt100::Parser::new(ROWS.try_into()?, COLS.try_into()?, 0)));
        let seen = Arc::new(Mutex::new(Seen::default()));
        let (w, p, s) = (writer.clone(), parser.clone(), seen.clone());
        let mut raw_log = fs::File::create(dir.join(format!("{tag}.pty.raw")))?;
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            // 조각 경계에 걸친 시퀀스를 위해 직전 끝부분을 남긴다. 완성된 시퀀스는 다시 세지 않는다.
            let mut tail: Vec<u8> = Vec::new();
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let _ = raw_log.write_all(&buf[..n]);
                p.lock().unwrap().process(&buf[..n]);
                let old = tail.len();
                tail.extend_from_slice(&buf[..n]);
                let cpr = count(&tail, b"\x1b[6n") - count(&tail[..old], b"\x1b[6n");
                {
                    let mut s = s.lock().unwrap();
                    s.bytes += n;
                    s.cpr += cpr;
                    s.paste_on |= count(&tail, b"\x1b[?2004h") > 0;
                }
                if reply_cpr {
                    for _ in 0..cpr {
                        let (r, c) = p.lock().unwrap().screen().cursor_position();
                        let _ = w.lock().unwrap().write_all(format!("\x1b[{};{}R", r + 1, c + 1).as_bytes());
                    }
                }
                let cut = tail.len().saturating_sub(16);
                tail.drain(..cut);
            }
        });
        Ok(Self { child, _master: pair.master, writer, parser, seen, events, cursor: 0, start, start_ms })
    }

    fn log(&self, msg: impl std::fmt::Display) {
        println!("[{:6} ms] {msg}", self.start.elapsed().as_millis());
    }

    /// 아직 보지 않은 다음 hook 이벤트.
    fn next(&mut self) -> Result<Option<(String, Value)>> {
        let text = fs::read_to_string(&self.events)?;
        let complete = text.rfind('\n').map_or("", |i| &text[..i]);
        let Some(line) = complete.lines().nth(self.cursor) else { return Ok(None) };
        self.cursor += 1;
        let v: Value = serde_json::from_str(line)?;
        let p = v["payload"].clone();
        let name = p["hook_event_name"].as_str().unwrap_or("?").to_string();
        let detail: serde_json::Map<String, Value> = [
            "source", "tool_name", "notification_type", "message", "reason", "last_assistant_message",
            "stop_hook_active", "permission_mode",
        ]
        .iter()
        .filter_map(|k| p.get(*k).map(|v| (k.to_string(), v.clone())))
        .collect();
        println!(
            "[{:6} ms]   hook {name} {} leaked={}",
            v["at"].as_u64().unwrap().saturating_sub(self.start_ms),
            Value::Object(detail),
            v["leaked_env"]
        );
        Ok(Some((name, p)))
    }

    fn wait(&mut self, want: &str, secs: u64) -> Result<Value> {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            while let Some((name, p)) = self.next()? {
                if name == want {
                    return Ok(p);
                }
            }
            sleep(Duration::from_millis(30));
        }
        self.screen("시간 초과");
        bail!("{want} hook이 {secs}초 안에 오지 않음")
    }

    fn observe(&mut self, secs: u64) -> Result<Vec<String>> {
        let end = Instant::now() + Duration::from_secs(secs);
        let mut names = Vec::new();
        while Instant::now() < end {
            while let Some((n, _)) = self.next()? {
                names.push(n);
            }
            sleep(Duration::from_millis(30));
        }
        Ok(names)
    }

    fn ready(&mut self) -> Result<Value> {
        let p = self.wait("SessionStart", 25)?;
        let end = Instant::now() + Duration::from_secs(10);
        while !self.seen.lock().unwrap().paste_on {
            if Instant::now() > end {
                bail!("bracketed paste가 켜지지 않음");
            }
            sleep(Duration::from_millis(20));
        }
        self.log("bracketed paste 켜짐, 입력 시작");
        Ok(p)
    }

    fn write(&self, s: &str) -> Result<()> {
        let mut w = self.writer.lock().unwrap();
        w.write_all(s.as_bytes())?;
        w.flush()?;
        Ok(())
    }

    fn submit(&self, text: &str) -> Result<()> {
        self.write(&format!("\x1b[200~{text}\x1b[201~"))?;
        sleep(Duration::from_millis(300));
        self.write("\r")?;
        self.log("붙여넣기 + Enter 전송");
        Ok(())
    }

    fn screen(&self, title: &str) {
        println!("--- 화면: {title}");
        for l in self.parser.lock().unwrap().screen().contents().lines().filter(|l| !l.trim().is_empty()) {
            println!("  | {l}");
        }
        println!("---");
    }

    fn exit(&mut self) -> Result<()> {
        self.submit("/exit")?;
        self.wait("SessionEnd", 10)?;
        let end = Instant::now() + Duration::from_secs(5);
        while Instant::now() < end {
            if let Some(s) = self.child.try_wait()? {
                self.log(format!("프로세스 종료: {s:?}"));
                return Ok(());
            }
            sleep(Duration::from_millis(50));
        }
        bail!("SessionEnd 후 프로세스가 끝나지 않음")
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill(); // 직접 띄운 자식만 종료한다.
    }
}

fn check(name: &str, ok: bool) {
    println!("{} {name}", if ok { "PASS" } else { "FAIL" });
}

fn same_prompt(label: &str, got: &Value, want: &str) {
    let got = got["prompt"].as_str().unwrap_or("");
    check(label, got == want);
    if got != want {
        println!("  보냄: {want:?}\n  받음: {got:?}");
    }
}

fn run(name: &str) -> Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("runs").join(name);
    let cwd = root.join("work");
    fs::create_dir_all(&cwd)?;
    match name {
        "input" => {
            let mut s = Session::spawn(&root, "first", &cwd, &[], true)?;
            let start = s.ready()?;
            let id = start["session_id"].as_str().context("session_id 없음")?.to_string();
            let m1 = "이 대화의 암호는 '은빛송사리'야.\n둘째 줄: 한글, English, 123\n\n넷째 줄: 이모지 🐟 끝.\n도구를 쓰지 말고 '확인'이라고만 답해줘.";
            s.submit(m1)?;
            let p = s.wait("UserPromptSubmit", 10)?;
            same_prompt("여러 줄 한글(LF) 원문 일치", &p, m1);
            s.wait("Stop", 40)?;
            // Stop 직후 밀린 메시지 전달을 흉내 낸다. 접히는 긴 붙여넣기도 함께 확인.
            let mut m2: String = (1..=60).map(|i| format!("{i}번째 줄: 밀린 메시지 본문입니다.\n")).collect();
            m2.push_str("도구를 쓰지 말고 '둘째 확인'이라고만 답해줘.");
            s.submit(&m2)?;
            let p = s.wait("UserPromptSubmit", 10)?;
            same_prompt("Stop 직후 61줄 메시지 원문 일치", &p, &m2);
            s.wait("Stop", 40)?;
            s.screen("두 메시지 뒤");
            s.exit()?;
            println!("CPR 질의 {}회", s.seen.lock().unwrap().cpr);

            let mut r = Session::spawn(&root, "resume", &cwd, &["--resume", &id], true)?;
            let p = r.ready()?;
            check("--resume 뒤 세션 ID 유지", p["session_id"] == id.as_str());
            r.submit("내가 알려준 암호만 답해줘. 도구는 쓰지 마.")?;
            let p = r.wait("Stop", 40)?;
            check("--resume 뒤 대화 기억", p["last_assistant_message"].as_str().unwrap_or("").contains("은빛송사리"));
            r.exit()?;
        }
        "permission" => {
            let mut s = Session::spawn(&root, "perm", &cwd, &["--permission-mode", "manual"], true)?;
            s.ready()?;
            let ask = "Write 도구로 현재 폴더에 perm.txt 파일을 만들어줘. 내용은 hello. 거절되면 다시 시도하지 마.";
            let _ = fs::remove_file(cwd.join("perm.txt"));
            s.submit(ask)?;
            s.wait("PermissionRequest", 40)?;
            sleep(Duration::from_millis(1500));
            s.screen("승인 요청");
            s.write("\x1b")?;
            s.log("Esc로 거절");
            let after = s.observe(8)?;
            println!("거절 뒤 hook: {after:?}");
            check("거절 시 파일이 생기지 않음", !cwd.join("perm.txt").exists());
            s.submit(ask)?;
            s.wait("PermissionRequest", 40)?;
            sleep(Duration::from_millis(1500));
            s.write("\r")?;
            s.log("Enter로 승인 (이 검증용 파일만)");
            s.wait("PostToolUse", 20)?;
            check("승인 시 파일 생성", cwd.join("perm.txt").exists());
            s.wait("Stop", 40)?;
            s.exit()?;
        }
        "interrupt" => {
            let mut s = Session::spawn(&root, "int", &cwd, &[], true)?;
            s.ready()?;
            s.submit("도구를 쓰지 말고 물고기에 대한 아주 긴 글을 3000자 이상 써줘.")?;
            s.wait("UserPromptSubmit", 10)?;
            sleep(Duration::from_secs(4));
            s.write("\x1b")?;
            s.log("작업 중 Esc");
            let after = s.observe(8)?;
            println!("중단 뒤 hook: {after:?}");
            s.screen("중단 뒤");
        }
        "isolated" => {
            let mut s = Session::spawn(&root, "iso", &cwd, &["--setting-sources", "project,local"], true)?;
            s.ready()?;
            s.submit("'확인'이라고만 답해줘. 도구는 쓰지 마.")?;
            s.wait("Stop", 40)?;
            s.exit()?;
        }
        "typed" => {
            // 붙여넣기로 취급되지 않게 직접 타이핑: 줄바꿈은 Ctrl+J(LF).
            let mut s = Session::spawn(&root, "typed", &cwd, &[], true)?;
            s.ready()?;
            let m = "첫 줄 한글 abc\n둘째 줄 🐟\n\n도구 없이 '확인'이라고만 답해줘.";
            for c in m.chars() {
                s.write(&c.to_string())?;
                sleep(Duration::from_millis(8));
            }
            sleep(Duration::from_millis(300));
            s.write("\r")?;
            let p = s.wait("UserPromptSubmit", 10)?;
            same_prompt("직접 타이핑 원문 일치", &p, m);
            s.wait("Stop", 40)?;
            s.exit()?;
        }
        "lead" => {
            // 머리말은 타이핑하고 본문만 붙여넣는다.
            let mut s = Session::spawn(&root, "lead", &cwd, &[], true)?;
            s.ready()?;
            s.write("[minnow] 사용자가 맡긴 작업입니다. 아래 내용을 수행해 주세요.")?;
            sleep(Duration::from_millis(150));
            s.submit("첫 줄 한글\n둘째 줄 🐟\n도구 없이 '확인'이라고만 답해줘.")?;
            let p = s.wait("UserPromptSubmit", 10)?;
            println!("받음: {:?}", p["prompt"]);
            s.wait("Stop", 40)?;
            // 작업 중에 보낸 메시지가 어떻게 되는가
            s.submit("도구를 쓰지 말고 물고기에 대해 600자로 써줘.")?;
            s.wait("UserPromptSubmit", 10)?;
            sleep(Duration::from_millis(1500));
            s.submit("작업 중에 보낸 추가 메시지: 마지막에 '추가확인'이라고 써줘.")?;
            println!("작업 중 전송 뒤 hook: {:?}", s.observe(20)?);
            s.screen("작업 중 전송 뒤");
        }
        "image" => {
            // Claude Code가 이미지를 Kitty 형식으로 내보내는가 (conpty.dll이 옆에 있어야 통과)
            let mut s = Session::spawn(&root, "image", &cwd, &[], true)?;
            s.ready()?;
            s.submit("Read 도구로 a.png를 읽고 '봤음'이라고만 답해줘.")?;
            s.wait("Stop", 40)?;
            sleep(Duration::from_secs(1));
            let raw = fs::read(root.join("image.pty.raw"))?;
            println!("Kitty 조각 {}개", count(&raw, b"\x1b_G"));
            s.screen("이미지 읽은 뒤");
        }
        "trust" => {
            // 신뢰되지 않은 새 폴더. 창은 확인만 하고 수락하지 않는다.
            let fresh = env::temp_dir().join(format!("minnow-trust-{}", now_ms()));
            fs::create_dir(&fresh)?;
            let mut s = Session::spawn(&root, "trust", &fresh, &[], true)?;
            let ev = s.observe(10)?;
            println!("신뢰 확인 전 hook: {ev:?}");
            s.screen("새 폴더");
            drop(s);
            sleep(Duration::from_millis(500));
            let _ = fs::remove_dir(&fresh); // 비어 있을 때만 지워진다.
        }
        "no-cpr" => {
            let mut s = Session::spawn(&root, "nocpr", &cwd, &[], false)?;
            let ev = s.observe(10)?;
            let seen = s.seen.lock().unwrap();
            println!("CPR 무응답: 출력 {}바이트, 질의 {}회, hook {ev:?}", seen.bytes, seen.cpr);
        }
        _ => bail!("모르는 시나리오: {name}"),
    }
    Ok(())
}

fn main() -> Result<()> {
    match env::args().nth(1).as_deref() {
        Some("hook") => hook(),
        Some(name) => run(name),
        None => bail!("시나리오를 지정하세요"),
    }
}
