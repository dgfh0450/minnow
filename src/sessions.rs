//! Claude Code가 남긴 대화 기록(`~/.claude/projects/*/<세션 ID>.jsonl`)을 읽는다.
//! 읽기만 하며, 지우는 것은 사용자가 화면에서 고른 기록 하나뿐이다.
use std::{
    borrow::Cow,
    collections::HashMap,
    env, fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::UNIX_EPOCH,
};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, value::RawValue};

const TITLE: usize = 60;
const PREVIEW: usize = 400;
/// 지시 없이 이슈만 골랐을 때 대신 넣는 글의 앞부분.
pub const ISSUE_TASK: &str = "GitHub 이슈 #";

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Session {
    pub id: String,
    pub path: PathBuf,
    /// 사용자가 붙인 이름, Claude가 지은 제목, 첫 메시지 순으로 고른다.
    pub title: String,
    pub first_prompt: String,
    pub last_prompt: String,
    pub last_role: String,
    pub last_text: String,
    pub cwd: PathBuf,
    pub branch: Option<String>,
    pub model: Option<String>,
    /// 사용자와 Claude가 주고받은 글의 수. 0이면 빈 세션.
    pub turns: usize,
    pub created: Option<String>,
    pub updated: Option<String>,
    pub mtime: u64,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Listing {
    pub sessions: Vec<Session>,
    /// 더 오래된 기록이 남아 있는지.
    pub more: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "SessionHit"))]
pub struct Hit {
    pub id: String,
    pub role: String,
    pub snippet: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line<'a> {
    #[serde(rename = "type", borrow, default)]
    kind: Cow<'a, str>,
    timestamp: Option<String>,
    cwd: Option<PathBuf>,
    git_branch: Option<String>,
    custom_title: Option<String>,
    ai_title: Option<String>,
    #[serde(default)]
    is_meta: bool,
    #[serde(default)]
    is_sidechain: bool,
    // 요청 원문을 통째로 담은 줄도 있어 필요할 때만 해석한다.
    #[serde(borrow)]
    message: Option<&'a RawValue>,
}

/// 세션 ID는 파일 이름과 명령 인자로 쓰이므로 형식을 확인한다.
pub fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') && !id.starts_with('-')
}

fn root() -> Result<PathBuf> {
    let base = match env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        Some(d) => PathBuf::from(d),
        None => env::home_dir().context(t!("홈 폴더를 알 수 없음"))?.join(".claude"),
    };
    Ok(base.join("projects"))
}

fn cut(s: &str, max: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out: String = one.chars().filter(|c| !c.is_control()).take(max + 1).collect();
    if out.chars().count() > max {
        out = out.chars().take(max).collect::<String>().trim_end().to_string() + "…";
    }
    out
}

/// minnow가 앞에 붙인 머리말과 Claude Code가 감싼 꼬리표를 뺀, 사람이 쓴 글.
fn written(text: &str) -> String {
    let text = text.trim();
    let body = if text.starts_with("[minnow]") { text.split_once('\n').map_or("", |x| x.1) } else { text };
    let tag = |l: &&str| !(l.trim_start().starts_with("<pasted_content") || l.trim_start().starts_with("</pasted_content"));
    body.lines().filter(tag).collect::<Vec<_>>().join("\n").trim().to_string()
}

/// Claude Code가 스스로 넣은 글. 사용자의 말이 아니다.
fn injected(text: &str) -> bool {
    let t = text.trim_start();
    ["<command-", "<local-command", "<system-reminder", "<bash-", "<task-notification", "[Request interrupted", "Caveat: "]
        .iter()
        .any(|p| t.starts_with(p))
}

/// 첫 메시지로 짓는 탭 제목. 이름이 될 만한 줄이 없으면 None.
pub fn title_from(prompt: &str) -> Option<String> {
    let body = written(prompt);
    // 이슈로 만든 탭은 이슈 제목이 이미 이름이다.
    if injected(prompt) || prompt.trim_start().starts_with('/') || [Some(ISSUE_TASK), crate::lang::english(ISSUE_TASK)].into_iter().flatten().any(|t| body.starts_with(t)) {
        return None;
    }
    let line = body.lines().map(|l| l.trim().trim_start_matches(['#', '-', '*', '>', ' '])).find(|l| !l.is_empty())?;
    Some(cut(line, 40))
}

fn message_text(raw: &RawValue) -> Option<(String, Option<String>)> {
    let v: Value = serde_json::from_str(raw.get()).ok()?;
    let text = match &v["content"] {
        Value::String(s) => s.clone(),
        Value::Array(parts) => {
            parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n")
        }
        _ => String::new(),
    };
    Some((text, v["model"].as_str().map(str::to_string)))
}

/// 깨졌거나 쓰는 중인 줄은 건너뛴다.
fn each_line(path: &Path, mut f: impl FnMut(Line) -> bool) -> Result<()> {
    let mut file = BufReader::with_capacity(1 << 16, fs::File::open(path)?);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        if file.read_until(b'\n', &mut buf)? == 0 {
            return Ok(());
        }
        if let Ok(l) = serde_json::from_slice::<Line>(&buf)
            && !f(l)
        {
            return Ok(());
        }
    }
}

fn parse(path: &Path) -> Result<Session> {
    let mut s = Session { path: path.into(), ..Default::default() };
    s.id = path.file_stem().context(t!("이름 없음"))?.to_string_lossy().into_owned();
    let (mut custom, mut generated, mut first) = (None, None, None);
    each_line(path, |l| {
        match &*l.kind {
            "custom-title" => custom = l.custom_title.filter(|t| !t.trim().is_empty()),
            "ai-title" => generated = l.ai_title.filter(|t| !t.trim().is_empty()).or(generated.take()),
            kind @ ("user" | "assistant") if !l.is_sidechain => {
                if s.cwd.as_os_str().is_empty() {
                    s.cwd = l.cwd.unwrap_or_default();
                }
                s.branch = l.git_branch.filter(|b| !b.is_empty() && b != "HEAD").or(s.branch.take());
                if l.timestamp.is_some() {
                    s.created = s.created.take().or(l.timestamp.clone());
                    s.updated = l.timestamp;
                }
                let Some((text, model)) = l.message.and_then(message_text) else { return true };
                if kind == "assistant" {
                    s.model = model.filter(|m| !m.starts_with('<')).or(s.model.take());
                } else if l.is_meta || injected(&text) {
                    return true;
                }
                let text = if kind == "user" { written(&text) } else { text };
                if text.trim().is_empty() {
                    return true; // 도구 호출과 결과
                }
                s.turns += 1;
                if kind == "user" {
                    if s.first_prompt.is_empty() {
                        s.first_prompt = text.chars().take(4000).collect();
                        first = title_from(&text);
                    }
                    s.last_prompt = cut(&text, PREVIEW);
                }
                (s.last_role, s.last_text) = (kind.into(), cut(&text, PREVIEW));
            }
            _ => {}
        }
        true
    })?;
    s.title = cut(&custom.or(generated).or(first).unwrap_or_default(), TITLE);
    Ok(s)
}

type Cache = HashMap<PathBuf, (u64, u64, Session)>;
static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

/// 바뀌지 않은 기록은 다시 읽지 않는다.
fn read(path: &Path, mtime: u64, len: u64) -> Option<Session> {
    let hit = |c: &Option<Cache>| c.as_ref()?.get(path).filter(|x| (x.0, x.1) == (mtime, len)).map(|x| x.2.clone());
    if let Some(s) = hit(&CACHE.lock().unwrap_or_else(|e| e.into_inner())) {
        return Some(s);
    }
    let mut s = parse(path).ok()?;
    s.mtime = mtime;
    CACHE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default().insert(path.into(), (mtime, len, s.clone()));
    Some(s)
}

/// 최근에 바뀐 순서.
fn files(root: &Path) -> Vec<(PathBuf, u64, u64)> {
    let mut out = Vec::new();
    for dir in fs::read_dir(root).into_iter().flatten().flatten() {
        for f in fs::read_dir(dir.path()).into_iter().flatten().flatten() {
            let path = f.path();
            let named = path.extension().is_some_and(|e| e == "jsonl") && path.file_stem().is_some_and(|s| valid_id(&s.to_string_lossy()));
            if let (true, Ok(m)) = (named, f.metadata()) {
                let at = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
                out.push((path, at, m.len()));
            }
        }
    }
    out.sort_by_key(|f| std::cmp::Reverse(f.1));
    out
}

/// 여러 스레드로 나눠 읽되 순서는 지킨다.
fn each<T: Send>(files: &[(PathBuf, u64, u64)], f: impl Fn(&(PathBuf, u64, u64)) -> Option<T> + Sync) -> Vec<T> {
    let size = files.len().div_ceil(4).max(1);
    std::thread::scope(|scope| {
        let f = &f;
        let jobs: Vec<_> =
            files.chunks(size).map(|part| scope.spawn(move || part.iter().filter_map(f).collect::<Vec<T>>())).collect();
        jobs.into_iter().flat_map(|j| j.join().unwrap_or_default()).collect()
    })
}

pub fn list(limit: usize) -> Result<Listing> {
    list_in(&root()?, limit)
}

fn list_in(root: &Path, limit: usize) -> Result<Listing> {
    let mut found = files(root);
    let more = found.len() > limit;
    found.truncate(limit);
    Ok(Listing { sessions: each(&found, |(p, m, n)| read(p, *m, *n)), more })
}

static SEARCH: AtomicU64 = AtomicU64::new(0);

/// 대화 전체에서 찾는다. 띄어 쓴 낱말이 모두 있는 세션만 고른다. 새 검색이 시작되면 앞의 것은 그만둔다.
pub fn search(query: &str, limit: usize) -> Result<Vec<Hit>> {
    let mine = SEARCH.fetch_add(1, Ordering::SeqCst) + 1;
    search_in(&root()?, query, limit, &|| SEARCH.load(Ordering::SeqCst) == mine)
}

fn search_in(root: &Path, query: &str, limit: usize, current: &(dyn Fn() -> bool + Sync)) -> Result<Vec<Hit>> {
    let terms: Vec<String> = query.to_lowercase().split_whitespace().map(str::to_string).collect();
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let mut found = files(root);
    found.truncate(limit);
    let hits = each(&found, |(path, ..)| {
        let mut left: Vec<&String> = terms.iter().collect();
        let mut hit: Option<Hit> = None;
        each_line(path, |l| {
            if !current() {
                left.clear();
                hit = None;
                return false;
            }
            if l.is_sidechain || l.is_meta || !matches!(&*l.kind, "user" | "assistant") {
                return true;
            }
            let Some((text, _)) = l.message.and_then(message_text) else { return true };
            if text.is_empty() || injected(&text) {
                return true;
            }
            let low = text.to_lowercase();
            if let Some(t) = left.iter().find(|t| low.contains(t.as_str()))
                && hit.is_none()
            {
                let id = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
                hit = Some(Hit { id, role: l.kind.to_string(), snippet: around(&low, &text, t) });
            }
            left.retain(|t| !low.contains(t.as_str()));
            !left.is_empty()
        })
        .ok()?;
        hit.filter(|_| left.is_empty())
    });
    Ok(hits)
}

/// 찾은 낱말 앞뒤를 조금 보여 준다.
fn around(low: &str, text: &str, term: &str) -> String {
    let at = low.find(term).map_or(0, |i| low[..i].chars().count());
    let from = at.saturating_sub(30);
    let part: String = text.chars().skip(from).take(160).collect();
    format!("{}{}", if from > 0 { "…" } else { "" }, cut(&part, 160))
}

/// 세션의 지금 제목.
pub fn title(id: &str) -> Option<String> {
    if !valid_id(id) {
        return None;
    }
    let name = format!("{id}.jsonl");
    let path = fs::read_dir(root().ok()?).ok()?.flatten().map(|d| d.path().join(&name)).find(|p| p.is_file())?;
    parse(&path).ok().map(|s| s.title).filter(|t| !t.is_empty())
}

/// 기록 하나를 지운다. 되돌릴 수 없으므로 부르기 전에 확인받는다.
pub fn delete(path: &Path) -> Result<()> {
    delete_in(&root()?, path)
}

fn delete_in(root: &Path, path: &Path) -> Result<()> {
    let inside = path.canonicalize()?.parent().and_then(Path::parent) == Some(root.canonicalize()?.as_path());
    let named = path.extension().is_some_and(|e| e == "jsonl") && path.file_stem().is_some_and(|s| valid_id(&s.to_string_lossy()));
    if !inside || !named {
        bail!("{}", t!("Claude 대화 기록이 아님"));
    }
    fs::remove_file(path).context(t!("세션을 삭제하지 못함"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const A: &str = "11111111-1111-4111-8111-111111111111";
    const B: &str = "22222222-2222-4222-8222-222222222222";

    #[test]
    fn titles() {
        assert_eq!(title_from("[minnow] 사용자가 맡긴 작업입니다.\n<pasted_content id=\"x\">\n\n# 로그인  고치기\n둘째 줄\n").unwrap(), "로그인 고치기");
        assert_eq!(title_from("/clear"), None);
        assert_eq!(title_from("[minnow] 사용자가 맡긴 작업입니다.\nGitHub 이슈 #3를 처리해 주세요."), None);
        assert_eq!(title_from("<command-name>/model</command-name>"), None);
        assert_eq!(title_from(&"가".repeat(50)).unwrap().chars().count(), 41);
        assert!(valid_id(A) && !valid_id("--resume") && !valid_id("../../etc/passwd"));
    }

    #[test]
    fn reads_searches_and_deletes() {
        let root = env::temp_dir().join(format!("minnow-sessions-{}", std::process::id()));
        let dir = root.join("C--repo");
        fs::create_dir_all(&dir).unwrap();
        let user = |t: &str, at: &str| json!({ "type": "user", "cwd": "C:/repo", "gitBranch": "main", "timestamp": at, "message": { "role": "user", "content": t } });
        let lines = [
            json!({ "type": "user", "isMeta": true, "cwd": "C:/repo", "message": { "content": "메타" } }),
            user("장바구니 Total 고쳐 줘", "2026-12-29T01:00:00Z"),
            json!({ "type": "assistant", "timestamp": "2026-12-29T01:01:00Z", "message": { "model": "claude-x", "content": [{ "type": "tool_use" }, { "type": "text", "text": "음수를 막았습니다" }] } }),
            user("<local-command-stdout>x</local-command-stdout>", "2026-12-29T01:02:00Z"),
            json!({ "type": "user", "timestamp": "2026-12-29T01:02:00Z", "message": { "content": [{ "type": "tool_result", "content": "비밀" }] } }),
            json!({ "type": "ai-title", "aiTitle": "장바구니 합계" }),
        ];
        let body = lines.iter().map(|l| l.to_string()).collect::<Vec<_>>().join("\n") + "\n{\"type\":\"us";
        let file = dir.join(format!("{A}.jsonl"));
        fs::write(&file, body).unwrap();
        fs::write(dir.join(format!("{B}.jsonl")), user("다른 일", "2026-12-28T01:00:00Z").to_string()).unwrap();
        fs::write(dir.join("memo.jsonl"), "{}").unwrap();

        let all = list_in(&root, 10).unwrap();
        assert_eq!((all.sessions.len(), all.more), (2, false));
        assert!(list_in(&root, 1).unwrap().more);
        let s = all.sessions.iter().find(|s| s.id == A).unwrap();
        assert_eq!((s.title.as_str(), s.first_prompt.as_str(), s.turns), ("장바구니 합계", "장바구니 Total 고쳐 줘", 2));
        assert_eq!((s.last_role.as_str(), s.last_text.as_str(), s.model.as_deref()), ("assistant", "음수를 막았습니다", Some("claude-x")));
        assert_eq!((s.cwd.as_path(), s.branch.as_deref()), (Path::new("C:/repo"), Some("main")));
        assert_eq!(all.sessions.iter().find(|s| s.id == B).unwrap().title, "다른 일");

        let find = |q: &str| search_in(&root, q, 10, &|| true).unwrap();
        // 낱말이 서로 다른 메시지에 있어도 찾는다.
        assert_eq!(find("total 음수")[0].id, A);
        assert!(find("비밀").is_empty() && find("total 없는말").is_empty() && find(" ").is_empty());
        assert!(search_in(&root, "total", 10, &|| false).unwrap().is_empty());

        assert!(delete_in(&root, &dir.join("memo.jsonl")).is_err());
        let outside = root.join(format!("{A}.jsonl"));
        fs::write(&outside, "").unwrap();
        assert!(delete_in(&root, &outside).is_err());
        delete_in(&root, &file).unwrap();
        assert!(!file.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
