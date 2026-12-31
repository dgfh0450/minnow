//! 지원하는 에이전트 프로그램: 찾기, 모델 목록, 실행 인자, 대화 기록에서 세션 찾기.
//! 각 프로그램의 전역 설정은 고치지 않는다. 실행할 때 넘기는 인자만 쓰고, 기록은 읽기만 한다.
use std::{
    collections::{BTreeMap, HashMap},
    env, fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, UNIX_EPOCH},
};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{platform, proto::AgentConf, sessions, workspace};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Cli {
    #[default]
    Claude,
    /// OpenAI Codex (GPT)
    Codex,
    /// Google Antigravity CLI (Gemini)
    Antigravity,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Model {
    pub id: String,
    pub name: String,
}

/// 화면에서 고를 수 있게 보여 주는 에이전트.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Installed {
    pub cli: Cli,
    pub name: String,
    /// 이 PC에 없으면 None.
    pub path: Option<PathBuf>,
    pub models: Vec<Model>,
}

#[derive(Debug, PartialEq)]
pub struct Found {
    pub id: String,
    pub at: u64,
    pub title: Option<String>,
}

impl Cli {
    pub const ALL: [Cli; 3] = [Cli::Claude, Cli::Codex, Cli::Antigravity];

    pub fn id(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Antigravity => "antigravity",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::Claude => "Claude",
            Self::Codex => "Codex",
            Self::Antigravity => "Antigravity",
        }
    }

    pub fn parse(s: &str) -> Result<Self> {
        Ok(match s.to_ascii_lowercase().as_str() {
            "claude" => Self::Claude,
            "codex" | "gpt" => Self::Codex,
            "antigravity" | "agy" | "gemini" => Self::Antigravity,
            _ => bail!("{}", tr!("모르는 에이전트: {0} (claude, codex, antigravity 중 하나)", s)),
        })
    }

    fn command(self) -> &'static str {
        if self == Self::Antigravity { "agy" } else { self.id() }
    }

    /// 상태를 hook이 아니라 터미널 신호(OSC 7501)로 알려 주는지.
    pub fn reports(self) -> bool {
        self != Self::Claude
    }

    /// 데몬이 켜진 뒤에 설치한 것도 찾는다.
    pub fn find(self) -> Option<PathBuf> {
        let var = format!("MINNOW_{}", self.command().to_uppercase());
        if let Some(p) = env::var_os(var) {
            return Some(p.into()).filter(|p: &PathBuf| p.is_file());
        }
        platform::find_installed(self.command(), self.folders())
    }

    /// 설치 프로그램이 기본으로 까는 곳.
    fn folders(self) -> Vec<PathBuf> {
        let home = env::home_dir().unwrap_or_default();
        let mut dirs = vec![home.join(".local/bin")];
        if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            match self {
                Self::Codex => dirs.push(local.join("Programs/OpenAI/Codex/bin")),
                Self::Antigravity => dirs.push(local.join("agy/bin")),
                Self::Claude => {}
            }
        }
        if cfg!(unix) {
            dirs.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into(), home.join(".npm-global/bin"), home.join(".bun/bin")]);
        }
        dirs
    }

    fn models(self, path: &Path) -> Vec<Model> {
        match self {
            // 별칭은 그 계열의 최신 모델을 가리킨다.
            Self::Claude => ["fable", "opus", "sonnet", "haiku"]
                .map(|m| Model { id: m.into(), name: format!("{}{}", m[..1].to_uppercase(), &m[1..]) })
                .into(),
            Self::Codex => fs::read(codex_home().join("models_cache.json")).map(|b| codex_models(&b)).unwrap_or_default(),
            Self::Antigravity => {
                static CACHE: Mutex<Option<Vec<Model>>> = Mutex::new(None);
                if let Some(m) = &*CACHE.lock().unwrap_or_else(|e| e.into_inner()) {
                    return m.clone();
                }
                let mut cmd = Command::new(path);
                workspace::clean_env(&mut cmd);
                platform::quiet(&mut cmd);
                cmd.arg("models");
                let out = workspace::output_within(cmd, Duration::from_secs(12)).unwrap_or_default();
                let list = agy_models(&String::from_utf8_lossy(&out));
                if !list.is_empty() {
                    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some(list.clone());
                }
                list
            }
        }
    }

    /// 이 폴더에서 `since` 뒤에 시작하거나 이어진 대화. 오래된 것부터.
    pub fn sessions_since(self, cwd: &Path, since: u64) -> Vec<Found> {
        let mut list = match self {
            Self::Claude => Vec::new(),
            Self::Codex => codex_sessions(&codex_home(), cwd, since),
            Self::Antigravity => agy_sessions(&agy_home(), cwd, since),
        };
        list.sort_by_key(|f| f.at);
        list
    }

    /// 이 프로그램에만 있는 실행 인자. Claude의 것은 데몬이 따로 만든다.
    pub fn args(self, model: Option<&str>, resume: Option<&str>, instructions: Option<&str>, extra: &[String]) -> Vec<String> {
        let mut a: Vec<String> = Vec::new();
        match self {
            Self::Claude => {}
            Self::Codex => {
                if resume.is_some() {
                    a.push("resume".into());
                }
                // 함께 쓰는 서버에 붙으면 탭을 닫아도 일이 남고 MINNOW_AGENT가 섞인다.
                a.push("--no-daemon".into());
                if let Some(text) = instructions {
                    // TOML 문자열은 JSON 문자열과 같은 방식으로 적을 수 있다.
                    a.extend(["-c".into(), format!("developer_instructions={}", Value::from(text))]);
                }
            }
            Self::Antigravity => a.push("--no-server".into()),
        }
        if let Some(m) = model {
            a.extend(["--model".into(), m.into()]);
        }
        a.extend(extra.iter().cloned());
        match (self, resume) {
            (Self::Codex, Some(id)) => a.push(id.into()),
            (Self::Antigravity, Some(id)) => a.extend(["--conversation".into(), id.into()]),
            _ => {}
        }
        a
    }
}

/// 띄울 프로그램과 맨 앞에 둘 인자. 설정한 실행 명령(예: `ccc`)이 있으면 그것을, 없으면 찾은 프로그램을 쓴다.
/// Unix에서 이름만 적은 명령은 터미널에서 친 것과 같게 사용자 셸로 띄운다. 별칭과 셸 함수도 된다.
pub fn launcher(cli: Cli, conf: &AgentConf) -> Result<(PathBuf, Vec<String>)> {
    let mut words = split_args(&conf.command)?.into_iter();
    let Some(name) = words.next() else {
        return Ok((cli.find().with_context(|| tr!("이 PC에서 찾지 못한 에이전트: {0}", cli.title()))?, Vec::new()));
    };
    let rest: Vec<String> = words.collect();
    let missing = || tr!("실행 명령을 찾지 못함: {0}", name);
    if name.contains(['/', '\\']) {
        let path = match name.strip_prefix("~/") {
            Some(p) => env::home_dir().unwrap_or_default().join(p),
            None => PathBuf::from(&name),
        };
        return Ok((Some(path).filter(|p| p.is_file()).with_context(missing)?, rest));
    }
    if cfg!(windows) {
        return Ok((platform::find_installed(&name, Vec::new()).with_context(missing)?, rest));
    }
    let shell = platform::user_shell().0;
    let args = shell_args(&shell, &name, &rest);
    Ok((shell, args))
}

/// 뒤에 붙는 인자를 그대로 `name`에 넘기는 셸 인자.
/// 작업 제어를 끄지 않으면 명령이 다른 프로세스 그룹이 되어, 탭을 닫아도 남는다.
fn shell_args(shell: &Path, name: &str, rest: &[String]) -> Vec<String> {
    let quoted: String = rest.iter().map(|a| format!(" '{}'", a.replace('\'', r"'\''"))).collect();
    let mut args: Vec<String> = ["-l", "-i", "-c"].map(String::from).into();
    if shell.file_name().is_some_and(|n| n == "fish") {
        args.push(format!("status job-control none\n{name}{quoted} $argv"));
    } else {
        // 별칭은 줄 단위로 펼쳐지므로 줄을 나눈다. 마지막 인자는 $0이다.
        args.extend([format!("set +m\n{name}{quoted} \"$@\""), name.into()]);
    }
    args
}

/// 첫 낱말은 따옴표 없이 셸에 들어가므로(별칭을 펼치려면 그래야 한다) 이름에 쓰는 글자만 받는다.
pub fn check_command(c: &str) -> Result<()> {
    let words = split_args(c)?;
    let Some(name) = words.first() else { return Ok(()) };
    let plain = !name.starts_with('-') && name.chars().all(|c| c.is_alphanumeric() || "._+-".contains(c));
    if !(plain || name.contains(['/', '\\'])) || c.chars().any(char::is_control) {
        bail!("{}", tr!("실행 명령이 올바르지 않음: {0}", c));
    }
    Ok(())
}

/// 설치된 것과 없는 것을 모두 돌려준다. 모델 목록을 물어보느라 몇 초 걸릴 수 있다.
pub fn installed(all: &BTreeMap<Cli, AgentConf>) -> Vec<Installed> {
    std::thread::scope(|s| {
        let jobs = Cli::ALL.map(|cli| {
            let conf = conf(all, cli);
            s.spawn(move || {
                let found = cli.find();
                let models = found.as_deref().map(|p| cli.models(p)).unwrap_or_default();
                // 원래 프로그램을 못 찾아도 실행 명령을 정해 두었으면 쓸 수 있다.
                let path = Some(conf.command.trim()).filter(|c| !c.is_empty()).map(PathBuf::from).or(found);
                Installed { cli, name: cli.title().into(), path, models }
            })
        });
        jobs.into_iter().filter_map(|j| j.join().ok()).collect()
    })
}

/// 모델 이름은 명령 인자로 쓰이므로 형식을 확인한다.
pub fn check_model(m: &str) -> Result<()> {
    let ok = |c: char| c.is_ascii_alphanumeric() || "-_.:/[]@".contains(c);
    if m.is_empty() || m.starts_with('-') || m.len() > 120 || !m.chars().all(ok) {
        bail!("{}", tr!("모델 이름이 올바르지 않음: {0}", m));
    }
    Ok(())
}

/// 따옴표로 묶은 것은 한 덩어리로 본다.
pub fn split_args(s: &str) -> Result<Vec<String>> {
    let (mut out, mut word, mut quote) = (Vec::new(), None::<String>, None);
    for c in s.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => word.get_or_insert_default().push(c),
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            None if c.is_whitespace() => out.extend(word.take()),
            None => word.get_or_insert_default().push(c),
        }
    }
    if quote.is_some() {
        bail!("{}", t!("닫지 않은 따옴표가 있음"));
    }
    out.extend(word);
    Ok(out)
}

pub fn conf(all: &BTreeMap<Cli, AgentConf>, cli: Cli) -> AgentConf {
    all.get(&cli).cloned().unwrap_or_default()
}

fn codex_home() -> PathBuf {
    env::var_os("CODEX_HOME").filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| env::home_dir().unwrap_or_default().join(".codex"))
}

fn agy_home() -> PathBuf {
    env::var_os("MINNOW_AGY_HOME").map(PathBuf::from).unwrap_or_else(|| env::home_dir().unwrap_or_default().join(".gemini/antigravity-cli"))
}

/// 사용자가 직접 적어 둔 지침이 있으면 덮어쓰지 않는다.
pub fn codex_has_instructions() -> bool {
    fs::read_to_string(codex_home().join("config.toml")).is_ok_and(|t| t.lines().any(|l| l.trim_start().starts_with("developer_instructions")))
}

fn codex_models(bytes: &[u8]) -> Vec<Model> {
    let v: Value = serde_json::from_slice(bytes).unwrap_or_default();
    let list = v["models"].as_array().cloned().unwrap_or_default();
    list.iter()
        .filter(|m| m["visibility"] == "list")
        .filter_map(|m| {
            let id = m["slug"].as_str()?.to_string();
            Some(Model { name: m["display_name"].as_str().unwrap_or(&id).into(), id })
        })
        .filter(|m| check_model(&m.id).is_ok())
        .collect()
}

fn agy_models(out: &str) -> Vec<Model> {
    out.lines()
        .filter_map(|l| l.split_once('\t'))
        .map(|(id, name)| Model { id: id.trim().into(), name: name.trim().into() })
        .filter(|m| check_model(&m.id).is_ok())
        .collect()
}

fn same_folder(a: &Path, b: &Path) -> bool {
    a == b || matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn children(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    v.sort();
    v.reverse();
    v
}

/// `sessions/<년>/<월>/<일>/rollout-<시각>-<세션 ID>.jsonl`. 첫 줄에 폴더가 적혀 있다.
fn codex_sessions(home: &Path, cwd: &Path, since: u64) -> Vec<Found> {
    let days = children(&home.join("sessions")).into_iter().flat_map(|y| children(&y)).flat_map(|m| children(&m)).take(3);
    let mut out = Vec::new();
    for path in days.flat_map(|d| children(&d)) {
        let Ok(meta) = path.metadata() else { continue };
        let (made, changed) = (millis(meta.created()), millis(meta.modified()));
        if path.extension().is_none_or(|e| e != "jsonl") || changed < since || made < since {
            continue;
        }
        let mut first = String::new();
        if fs::File::open(&path).and_then(|f| BufReader::new(f).read_line(&mut first)).is_err() {
            continue;
        }
        let v: Value = serde_json::from_str(&first).unwrap_or_default();
        let p = &v["payload"];
        // 하위 에이전트의 기록은 source가 객체다.
        if v["type"] != "session_meta" || p["source"].is_object() || !same_folder(Path::new(p["cwd"].as_str().unwrap_or_default()), cwd) {
            continue;
        }
        if let Some(id) = p["id"].as_str().filter(|i| sessions::valid_id(i)) {
            out.push(Found { id: id.into(), at: made, title: None });
        }
    }
    if !out.is_empty() {
        let index = fs::read_to_string(home.join("session_index.jsonl")).unwrap_or_default();
        let names: HashMap<String, String> = index
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter_map(|v| Some((v["id"].as_str()?.to_string(), v["thread_name"].as_str()?.to_string())))
            .collect();
        for f in &mut out {
            f.title = names.get(&f.id).and_then(|t| sessions::title_from(t));
        }
    }
    out
}

/// 보낸 글마다 한 줄. 첫 줄에는 대화 ID가 아직 없을 수 있다.
fn agy_sessions(home: &Path, cwd: &Path, since: u64) -> Vec<Found> {
    let mut out: Vec<Found> = Vec::new();
    for l in fs::read_to_string(home.join("history.jsonl")).unwrap_or_default().lines() {
        let Ok(v) = serde_json::from_str::<Value>(l) else { continue };
        let at = v["timestamp"].as_u64().unwrap_or(0);
        let Some(id) = v["conversationId"].as_str().filter(|i| sessions::valid_id(i)) else { continue };
        if at < since || v["type"] == "slash_command" || !same_folder(Path::new(v["workspace"].as_str().unwrap_or_default()), cwd) {
            continue;
        }
        match out.iter_mut().find(|f| f.id == id) {
            Some(f) => f.at = at,
            None => out.push(Found { id: id.into(), at, title: v["display"].as_str().and_then(sessions::title_from) }),
        }
    }
    out
}

/// 후보 중 이 탭의 대화. 어느 탭의 것인지 확실하지 않으면 고르지 않는다. 남의 대화를 이어 열게 된다.
pub fn pick(found: Vec<Found>, claimed: &[String], alone: bool) -> Option<Found> {
    let mut left: Vec<Found> = found.into_iter().filter(|f| !claimed.contains(&f.id)).collect();
    if left.len() == 1 || alone { left.pop() } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "01234567-0000-7000-8000-00000000000a";
    const B: &str = "01234567-0000-4000-8000-00000000000b";

    fn temp(name: &str) -> PathBuf {
        let d = env::temp_dir().join(format!("minnow-agents-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn arguments() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(Cli::Codex.args(Some("gpt-6-luna"), Some(A), Some("a \"b\"\nc"), &s(&["-s", "read-only"])),
            s(&["resume", "--no-daemon", "-c", r#"developer_instructions="a \"b\"\nc""#, "--model", "gpt-6-luna", "-s", "read-only", A]));
        assert_eq!(Cli::Antigravity.args(None, Some(B), None, &[]), s(&["--no-server", "--conversation", B]));
        assert_eq!(split_args(r#" -a  "b c" 'd "e"' "" "#).unwrap(), s(&["-a", "b c", "d \"e\"", ""]));
        assert!(split_args("\"x").is_err());
        assert!(check_model("--yolo").is_err() && check_model("a b").is_err() && check_model("claude-opus-5-6[1m]").is_ok());
        assert!(Cli::parse("AGY").unwrap() == Cli::Antigravity && Cli::parse("x").is_err());
    }

    #[test]
    fn models() {
        let c = br#"{"models":[{"slug":"gpt-6-luna","display_name":"GPT-6-Luna","visibility":"list"},{"slug":"r","visibility":"hide"}]}"#;
        assert_eq!(codex_models(c), [Model { id: "gpt-6-luna".into(), name: "GPT-6-Luna".into() }]);
        assert!(codex_models(b"x").is_empty());
        assert_eq!(agy_models("Fetching available models...\ngemini-helium-high\tGemini Helium (High)\n").len(), 1);
    }

    #[test]
    fn codex_session() {
        let (home, cwd, other) = (temp("codex"), temp("codex-cwd"), temp("codex-other"));
        let day = home.join("sessions/2026/12/30");
        fs::create_dir_all(&day).unwrap();
        let put = |id: &str, cwd: &Path, source: Value| {
            let v = serde_json::json!({ "type": "session_meta", "payload": { "id": id, "cwd": cwd, "source": source } });
            fs::write(day.join(format!("rollout-2026-12-30T16-08-37-{id}.jsonl")), format!("{v}\n{{}}\n")).unwrap();
        };
        put(A, &cwd, "cli".into());
        put(B, &other, "cli".into());
        put("01234567-0000-7000-8000-00000000000c", &cwd, serde_json::json!({ "subagent": "review" }));
        fs::write(home.join("session_index.jsonl"), format!("{{\"id\":\"{A}\",\"thread_name\":\"쿠폰 고치기\"}}\n")).unwrap();
        let f = codex_sessions(&home, &cwd, 0);
        assert_eq!((f.len(), f[0].id.as_str(), f[0].title.as_deref()), (1, A, Some("쿠폰 고치기")));
        assert!(codex_sessions(&home, &cwd, u64::MAX).is_empty());
        [home, cwd, other].iter().for_each(|d| fs::remove_dir_all(d).unwrap());
    }

    #[test]
    fn agy_session() {
        let (home, cwd) = (temp("agy"), temp("agy-cwd"));
        let line = |at: u64, id: Option<&str>, text: &str| serde_json::json!({ "display": text, "timestamp": at, "workspace": cwd, "conversationId": id }).to_string();
        fs::write(home.join("history.jsonl"), [line(5, Some(B), "옛것"), line(10, None, "첫 지시"), line(10, Some(A), "첫 지시"), line(20, Some(A), "둘째")].join("\n")).unwrap();
        assert_eq!(agy_sessions(&home, &cwd, 8), [Found { id: A.into(), at: 20, title: Some("첫 지시".into()) }]);
        [home, cwd].iter().for_each(|d| fs::remove_dir_all(d).unwrap());
    }

    #[test]
    fn picks_only_when_sure() {
        let f = |ids: &[&str]| ids.iter().enumerate().map(|(i, id)| Found { id: id.to_string(), at: i as u64, title: None }).collect::<Vec<_>>();
        let id = |x: Option<Found>| x.map(|f| f.id);
        assert_eq!(id(pick(f(&["a", "b"]), &["a".into()], false)).as_deref(), Some("b"));
        assert_eq!(id(pick(f(&["a", "b"]), &[], false)), None);
        assert_eq!(id(pick(f(&["a", "b"]), &[], true)).as_deref(), Some("b"));
    }

    #[test]
    fn checks_commands() {
        for ok in ["", " ccc ", "ccc --model opus", "/usr/local/bin/ccc", "~/bin/ccc -x", "'/my dir/ccc'"] {
            assert!(check_command(ok).is_ok(), "{ok}");
        }
        for bad in ["ccc;ls", "$(ls)", "-x", "a&&b", "ccc 'x", "ccc\nls", "FOO=1 ccc"] {
            assert!(check_command(bad).is_err(), "{bad}");
        }
        let missing = AgentConf { command: "/no/such/ccc".into(), ..Default::default() };
        assert!(launcher(Cli::Claude, &missing).is_err());
    }

    /// 별칭과 함수가 받은 인자를 바꾸지 않고 넘기고, 탭의 프로세스 그룹 안에서 돈다.
    #[test]
    #[cfg(unix)]
    fn runs_aliases_and_functions() {
        for shell in ["/bin/zsh", "/bin/bash"].map(Path::new).into_iter().filter(|p| p.exists()) {
            let home = temp(&format!("alias-{}", shell.file_name().unwrap().display()));
            let rc = "alias ccc='printf \"[%s]\" one'\nfff() { printf '(%s)' \"$@\"; }\nppp() { /bin/sh -c 'ps -o pgid= -p $$'; true; }\n";
            for f in [".zshrc", ".bash_profile"] {
                fs::write(home.join(f), rc).unwrap();
            }
            let run = |name: &str, more: &[&str]| {
                let mut cmd = Command::new(shell);
                cmd.args(shell_args(shell, name, &["it's".into()])).args(more).env("HOME", &home).env("ZDOTDIR", &home);
                std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
                let child = cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn().unwrap();
                let id = child.id();
                (id, String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap())
            };
            assert_eq!(run("ccc", &["a b", "$HOME"]).1, "[one][it's][a b][$HOME]", "{shell:?}");
            assert_eq!(run("fff", &["--resume", "x"]).1, "(it's)(--resume)(x)", "{shell:?}");
            let (id, group) = run("ppp", &[]);
            assert_eq!(group.trim(), id.to_string(), "{shell:?}");
            fs::remove_dir_all(home).unwrap();
        }
    }
}
