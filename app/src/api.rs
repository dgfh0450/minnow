//! 창 코드(app/web)가 쓰는 형식 `api.d.ts`를 Rust 코드에서 만든다.
//! `cargo test`는 파일이 지금 코드와 같은지 확인하고, `UPDATE_API=1 cargo test -p minnow-app api`는 새로 쓴다.
use minnow::{agents, cleanup, files, git, github, graph, panel, project, proto, sessions, sheet, term, tidy, usage};
use ts_rs::{Config, TS};

/// 이름만 다른 형식. 나머지는 `모듈::이름`에서 이름만 쓴다.
const NAMES: &[(&str, &str)] = &[
    ("files::Hit", "FoundLine"),
    ("sessions::Hit", "SessionHit"),
    ("github::Detail", "TaskDetail"),
    ("graph::Detail", "CommitDetail"),
    ("panel::View", "FileView"),
    ("graph::Pick", "GraphFrom"),
    ("project::Scan", "FolderScan"),
    ("project::Listing", "FolderList"),
    ("project::Dir", "FolderEntry"),
    ("notify::Settings", "NotifySettings"),
    ("tauri::ipc::Response", "ArrayBuffer"),
];

/// 겹친 괄호 안을 건드리지 않고 쉼표로 나눈다.
fn split(s: &str) -> Vec<&str> {
    let (mut out, mut depth, mut from) = (Vec::new(), 0, 0);
    for (i, c) in s.char_indices() {
        match c {
            '<' | '(' | '[' => depth += 1,
            '>' | ')' | ']' => depth -= 1,
            ',' if depth == 0 => {
                out.push(s[from..i].trim());
                from = i + 1;
            }
            _ => {}
        }
    }
    out.push(s[from..].trim());
    out.retain(|p| !p.is_empty());
    out
}

fn ty(t: &str) -> String {
    let inside = |name: &str| t.strip_prefix(name)?.strip_prefix('<')?.strip_suffix('>');
    if let Some((_, name)) = NAMES.iter().find(|n| n.0 == t) {
        return name.to_string();
    }
    if let Some(i) = inside("Option") {
        return format!("{} | null", ty(i));
    }
    if let Some(i) = inside("Vec").or_else(|| inside("HashSet")) {
        return format!("Array<{}>", ty(i));
    }
    if let Some(i) = inside("Channel") {
        return format!("Channel<{}>", ty(i));
    }
    if let Some(i) = inside("Result") {
        return ty(split(i)[0]);
    }
    if let Some(i) = inside("Answer") {
        return ty(i);
    }
    match t {
        "()" | "" => "null".into(),
        "String" | "&'static str" | "PathBuf" => "string".into(),
        "usize" | "u64" | "u32" | "u16" => "number".into(),
        "bool" => "boolean".into(),
        // 데몬의 답은 요청마다 다르다. 창 코드의 `Answers`가 정한다.
        "Answer" | "Value" => "unknown".into(),
        _ if t.starts_with('(') => format!("[{}]", split(&t[1..t.len() - 1]).iter().map(|p| ty(p)).collect::<Vec<_>>().join(", ")),
        _ => t.rsplit("::").next().unwrap().into(),
    }
}

fn commands() -> String {
    let source = include_str!("main.rs");
    let mut out = String::from("/** 창이 부를 수 있는 명령: 인자와 결과. */\ninterface Commands {\n");
    for part in source.split("#[tauri::command]\n").skip(1) {
        let head = part.split(" {\n").next().unwrap().trim_start_matches("async ").trim_start_matches("fn ");
        let (name, rest) = head.split_once('(').unwrap();
        let (args, result) = match rest.rsplit_once(") -> ") {
            Some((a, r)) => (a, r),
            None => (rest.trim_end_matches(')'), ""),
        };
        let args: Vec<_> = split(args)
            .into_iter()
            .filter_map(|a| a.split_once(": "))
            .filter(|(_, t)| !["State", "AppHandle", "WebviewWindow"].iter().any(|p| t.starts_with(p)))
            .map(|(n, t)| format!("{n}{}: {}", if t.starts_with("Option") { "?" } else { "" }, ty(t)))
            .collect();
        out += &format!("  {name}: [{{ {} }}, {}];\n", args.join("; "), ty(result));
    }
    out + "}\n"
}

fn all() -> String {
    let cfg = Config::new().with_large_int("number");
    let mut out = String::from("// Rust 코드에서 만든 파일. 고치지 말고 `UPDATE_API=1 cargo test -p minnow-app api`로 다시 만든다.\n\n");
    macro_rules! add { ($($t:ty),* $(,)?) => { $(
        out += &<$t as TS>::docs().unwrap_or_default();
        out += &format!("{}\n\n", <$t as TS>::decl(&cfg));
    )* } }
    add!(
        proto::Status, proto::Tab, proto::Space, proto::Project, proto::When, proto::ProjectRef, proto::ProjectSet, proto::Proposal, proto::AgentInfo, proto::Kind,
        proto::Delivery, proto::Message, proto::NewAgent, proto::HookEvent, proto::AgentConf, proto::Config, proto::Mark, proto::Op, proto::ScreenData,
        proto::Snapshot, panel::Entry, panel::Change, panel::Changes, panel::File, panel::View, files::Files, files::Find, files::Hit, files::Found,
        github::Pr, github::Item, github::Task, github::Detail, graph::Pick, graph::Ref, graph::Commit, graph::Graph, graph::Detail, sessions::Session,
        sessions::Listing, sessions::Hit, usage::TabUse, usage::Usage, usage::Port, cleanup::Candidate, minnow::discard::Kept, project::Scan, project::Listing, project::Dir, sheet::Sheet, sheet::Name,
        agents::Cli, agents::Model, agents::Installed, term::Color, term::Run, term::Placed, term::Virtual, term::Frame, term::History, git::Branch, git::Worktree,
        git::DiffLine, tidy::Tidied, crate::notify::Settings, crate::update::Update,
    );
    out + &commands()
}

#[test]
fn api_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/web/api.d.ts");
    let now = all();
    if std::env::var_os("UPDATE_API").is_some() {
        std::fs::write(path, &now).unwrap();
    }
    assert!(std::fs::read_to_string(path).unwrap_or_default() == now, "app/web/api.d.ts가 Rust 코드와 다름. UPDATE_API=1 cargo test -p minnow-app api로 다시 만들 것");
}
