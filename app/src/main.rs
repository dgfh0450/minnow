//! 데스크톱 창. 데몬이 보내는 스냅샷을 화면(ui/)에 넘기고, 화면의 요청을 데몬에 전한다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(test)]
mod api;
mod notify;
mod update;

use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};

use anyhow::Result;
use minnow::{cleanup, connect, files, git, github, graph, lang, panel, platform, project, proto::*, sessions, sheet, t, tidy, usage};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, WebviewWindow, async_runtime::spawn_blocking, ipc::Channel};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

type Answer<T = Value> = Result<T, String>;

#[derive(Default)]
struct App {
    /// 키 입력처럼 순서가 중요한 짧은 요청에 쓰는 연결.
    client: Mutex<Option<Client>>,
    /// 화면을 받을 탭과 보조 터미널.
    focus: Mutex<(Option<String>, Option<String>)>,
    /// 화면을 새로 고치면 올라가서 앞서 돌던 watch를 끝낸다.
    watch: Mutex<u64>,
    /// 무엇을 알릴지. 화면이 켜질 때 정해 준다.
    notify: Mutex<notify::Settings>,
    /// 지금 하는 복제를 멈추는 스위치.
    clone: Mutex<Arc<AtomicBool>>,
    /// 용량을 재는 일을 멈추는 스위치.
    sizing: Mutex<Arc<AtomicBool>>,
    /// 업데이트를 받는 일을 멈추는 스위치.
    updating: Mutex<Arc<AtomicBool>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn answer<T>(r: Result<T>) -> Answer<T> {
    r.map_err(|e| format!("{e:#}"))
}

impl App {
    fn call(&self, op: Op) -> Result<Value> {
        let mut slot = lock(&self.client);
        let client = match &mut *slot {
            Some(c) => c,
            None => slot.insert(connect()?),
        };
        let result = client.call(op);
        // 데몬이 거절한 것인지 연결이 끊긴 것인지는 다시 물어봐야 안다.
        if result.is_err() && client.call(Op::Ping).is_err() {
            *slot = None;
        }
        result
    }
}

/// 동기 명령이라 부른 순서대로 처리된다.
#[tauri::command]
fn call(app: State<App>, op: Op) -> Answer {
    answer(app.call(op))
}

/// 오래 걸릴 수 있는 요청. 입력을 막지 않게 따로 연결한다.
#[tauri::command]
async fn call_slow(op: Op) -> Answer {
    background(move || connect()?.call(op)).await
}

async fn background<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Answer<T> {
    spawn_blocking(move || answer(f())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn focus(app: State<App>, main: Option<String>, aux: Option<String>) -> Answer {
    *lock(&app.focus) = (main, aux);
    answer(app.call(Op::Poke)) // 기다리는 watch를 깨워 새 화면을 받는다.
}

/// 스냅샷을 보고 알림을 띄우거나 치운다.
fn tell(handle: &AppHandle, app: &App, news: &mut notify::Watcher, v: &Value) {
    let (Ok(agents), Ok(spaces)) = (Vec::<AgentInfo>::deserialize(&v["agents"]), Vec::<Space>::deserialize(&v["spaces"])) else { return };
    let set = *lock(&app.notify);
    let inbox = v["inbox"].as_u64().unwrap_or(0) as usize;
    // 창이 앞에 있을 때 보고 있는 worktree.
    let here = news.wants_view(inbox) && handle.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
    let (main, aux) = lock(&app.focus).clone();
    let id = main.or(aux).filter(|_| here);
    let visible = id.and_then(|id| agents.iter().find(|a| a.id == id)).map(|a| a.space.clone());
    let mail = || {
        let list: Vec<Message> = serde_json::from_value(app.call(Op::Inbox { mark_read: false }).ok()?).ok()?;
        list.into_iter().next_back()
    };
    notify::run(news.step(&agents, &spaces, inbox, visible.as_deref(), set, Instant::now(), mail), set.sound);
}

#[tauri::command]
fn notify_set(app: State<App>, set: notify::Settings, muted: Vec<String>) {
    notify::mute(muted);
    *lock(&app.notify) = set;
    if set.on {
        notify::allow();
    }
}

#[tauri::command]
async fn notify_test(sound: bool) -> Answer<()> {
    background(move || notify::test(sound)).await
}

/// 바뀔 때마다 스냅샷을 보낸다. 끊기면 `{"lost": 이유}`를 보내고 끝난다.
#[tauri::command]
fn watch(handle: AppHandle, app: State<App>, out: Channel<Value>) {
    let mine = {
        let mut n = lock(&app.watch);
        *n += 1;
        *n
    };
    std::thread::spawn(move || {
        let app = handle.state::<App>();
        let run = || -> Result<()> {
            let mut client = connect()?;
            let (mut seen, mut seen_screen) = (0, (0, 0));
            let mut first = true;
            let mut news = notify::Watcher::default();
            loop {
                let (focus, aux) = lock(&app.focus).clone();
                let v = client.call(Op::Watch { seen, seen_screen, focus, aux })?;
                if *lock(&app.watch) != mine {
                    return Ok(());
                }
                tell(&handle, &app, &mut news, &v);
                let screen = |i: usize| v["screen_rev"][i].as_u64().unwrap_or(0);
                let new = (v["rev"].as_u64().unwrap_or(0), (screen(0), screen(1)));
                // 데몬은 바뀐 것이 없어도 1초마다 답한다.
                if std::mem::take(&mut first) || new != (seen, seen_screen) {
                    (seen, seen_screen) = new;
                    out.send(v)?;
                }
            }
        };
        if let Err(e) = run() {
            let _ = out.send(json!({ "lost": format!("{e:#}") }));
        }
    });
}

#[tauri::command]
async fn tree(root: PathBuf, open: HashSet<PathBuf>) -> Answer<Vec<panel::Entry>> {
    background(move || Ok(panel::tree(&root, &open))).await
}

#[tauri::command]
async fn changes(cwd: PathBuf, base: Option<String>) -> Answer<panel::Changes> {
    background(move || panel::changes(&cwd, base.as_deref())).await
}

#[tauri::command]
async fn read_file(path: PathBuf) -> Answer<panel::View> {
    background(move || panel::view(&path)).await
}

#[tauri::command]
async fn read_sheet(path: PathBuf, at: Option<usize>) -> Answer<sheet::Sheet> {
    background(move || sheet::read(&path, at)).await
}

/// 그림은 JSON으로 바꾸지 않고 바이트 그대로 보낸다.
#[tauri::command]
async fn read_image(path: PathBuf) -> Result<tauri::ipc::Response, String> {
    let bytes = spawn_blocking(move || panel::image(&path)).await.map_err(|e| e.to_string())?;
    bytes.map(tauri::ipc::Response::new).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn sessions(limit: usize) -> Answer<sessions::Listing> {
    background(move || sessions::list(limit)).await
}

#[tauri::command]
async fn search_sessions(query: String, limit: usize) -> Answer<Vec<sessions::Hit>> {
    background(move || sessions::search(&query, limit)).await
}

#[tauri::command]
async fn delete_session(path: PathBuf) -> Answer<()> {
    background(move || sessions::delete(&path)).await
}

#[tauri::command]
async fn branches(cwd: PathBuf) -> Answer<Vec<git::Branch>> {
    background(move || git::branches(&cwd)).await
}

/// 창이 보일 때만 화면이 부른다.
#[tauri::command]
async fn memory() -> Answer<usage::Usage> {
    background(move || usage::memory(&mut minnow::attach()?)).await
}

#[tauri::command]
async fn ports() -> Answer<Vec<usage::Port>> {
    background(move || usage::ports(&mut minnow::attach()?)).await
}

#[tauri::command]
async fn stop_port(agent: String, pid: u32, port: u16) -> Answer<()> {
    background(move || usage::stop_port(&mut minnow::attach()?, &agent, pid, port)).await
}

#[tauri::command]
async fn list_files(root: PathBuf) -> Answer<files::Files> {
    background(move || Ok(files::files(&root))).await
}

#[tauri::command]
async fn grep(root: PathBuf, find: files::Find) -> Answer<files::Found> {
    background(move || files::grep(&root, &find)).await
}

#[tauri::command]
async fn create_path(root: PathBuf, dir: PathBuf, name: String, folder: bool) -> Answer<PathBuf> {
    background(move || files::create(&root, &dir, &name, folder)).await
}

#[tauri::command]
async fn rename_path(root: PathBuf, path: PathBuf, name: String) -> Answer<PathBuf> {
    background(move || files::rename(&root, &path, &name)).await
}

#[tauri::command]
async fn duplicate_path(root: PathBuf, path: PathBuf) -> Answer<PathBuf> {
    background(move || files::duplicate(&root, &path)).await
}

#[tauri::command]
async fn remove_path(root: PathBuf, path: PathBuf, forever: bool) -> Answer<()> {
    background(move || files::remove(&root, &path, forever)).await
}

#[tauri::command]
async fn resolve_path(bases: Vec<PathBuf>, names: Vec<String>) -> Answer<Option<PathBuf>> {
    background(move || Ok(files::resolve(&bases, &names))).await
}

/// 작업 화면을 열거나 새로 고쳤을 때만 부른다.
#[tauri::command]
async fn tasks(cwd: PathBuf, pr: bool, state: String, filter: String, limit: usize) -> Answer<Vec<github::Task>> {
    background(move || github::tasks(&cwd, pr, &state, &filter, limit)).await
}

#[tauri::command]
async fn task_detail(cwd: PathBuf, pr: bool, number: u64) -> Answer<github::Detail> {
    background(move || github::detail(&cwd, pr, number)).await
}

/// 사용자가 새 작업 창에 입력했을 때만 부른다.
#[tauri::command]
async fn search_github(cwd: PathBuf, query: String) -> Answer<Vec<github::Item>> {
    background(move || github::search(&cwd, &query)).await
}

#[tauri::command]
async fn open_outside(target: String, reveal: bool) -> Answer<()> {
    background(move || platform::open_outside(&target, reveal)).await
}

#[tauri::command]
async fn disk_version(path: PathBuf) -> Answer<Option<String>> {
    background(move || panel::disk_version(&path)).await
}

#[tauri::command]
async fn save_file(path: PathBuf, text: String, known: Option<String>) -> Answer<String> {
    background(move || panel::save(&path, &text, known.as_deref())).await
}

#[tauri::command]
async fn original(path: PathBuf, base: Option<String>) -> Answer<String> {
    background(move || panel::original(&path, base.as_deref())).await
}

/// `known`과 같은 상태면 null.
#[tauri::command]
async fn git_graph(cwd: PathBuf, pick: graph::Pick, skip: usize, limit: usize, known: Option<String>) -> Answer<Option<graph::Graph>> {
    background(move || graph::log(&cwd, &pick, skip, limit, known.as_deref())).await
}

#[tauri::command]
async fn git_commit(cwd: PathBuf, id: String) -> Answer<graph::Detail> {
    background(move || graph::detail(&cwd, &id)).await
}

#[tauri::command]
async fn git_commit_diff(cwd: PathBuf, id: String) -> Answer<Vec<git::DiffLine>> {
    background(move || graph::diff(&cwd, &id)).await
}

#[tauri::command]
async fn tidy_text(root: PathBuf, path: PathBuf, text: String) -> Answer<Option<tidy::Tidied>> {
    background(move || tidy::tidy(&root, &path, &text)).await
}

#[tauri::command]
async fn diff(cwd: PathBuf, base: Option<String>) -> Answer<Vec<git::DiffLine>> {
    background(move || git::diff(&cwd, base.as_deref())).await
}

#[tauri::command]
async fn pick_folder(window: WebviewWindow, from: Option<PathBuf>) -> Answer<Option<String>> {
    background(move || {
        let picked = picker(&window, from).blocking_pick_folder();
        Ok(picked.and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
    })
    .await
}

#[tauri::command]
async fn pick_folders(window: WebviewWindow, from: Option<PathBuf>) -> Answer<Vec<String>> {
    background(move || {
        let picked = picker(&window, from).blocking_pick_folders().unwrap_or_default();
        Ok(picked.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.display().to_string()).collect())
    })
    .await
}

/// 부모 창을 정하지 않으면 다른 창 뒤에 떠서 아무 일도 없는 것처럼 보인다.
fn picker(window: &WebviewWindow, from: Option<PathBuf>) -> FileDialogBuilder<tauri::Wry> {
    let d = window.dialog().file().set_parent(window).set_title(t!("폴더 선택"));
    match from.filter(|p| p.is_dir()) {
        Some(p) => d.set_directory(p),
        None => d,
    }
}

#[tauri::command]
async fn scan_folder(path: PathBuf) -> Answer<project::Scan> {
    background(move || project::scan(&path)).await
}

#[tauri::command]
async fn clone_repo(app: State<'_, App>, url: String, parent: PathBuf, name: String, out: Channel<String>) -> Answer<String> {
    let stop = Arc::new(AtomicBool::new(false));
    // 앞서 하던 것이 남아 있으면 멈춘다.
    std::mem::replace(&mut *lock(&app.clone), stop.clone()).store(true, Ordering::Relaxed);
    background(move || Ok(project::clone(&url, &parent, &name, &stop, |t| drop(out.send(t.to_string())))?.display().to_string())).await
}

#[tauri::command]
async fn cleanup_list() -> Answer<Vec<cleanup::Candidate>> {
    background(|| cleanup::list(&mut connect()?)).await
}

/// 하나씩 재서 끝나는 대로 `[id, 바이트]`를 보낸다.
#[tauri::command]
async fn cleanup_sizes(app: State<'_, App>, dirs: Vec<(String, PathBuf)>, out: Channel<(String, u64)>) -> Answer<()> {
    let stop = Arc::new(AtomicBool::new(false));
    std::mem::replace(&mut *lock(&app.sizing), stop.clone()).store(true, Ordering::Relaxed);
    background(move || {
        for (id, dir) in dirs {
            let Some(n) = cleanup::size(&dir, &stop) else { break };
            out.send((id, n))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
fn stop_cleanup(app: State<App>) {
    lock(&app.sizing).store(true, Ordering::Relaxed);
}

#[tauri::command]
fn stop_clone(app: State<App>) {
    lock(&app.clone).store(true, Ordering::Relaxed);
}

#[tauri::command]
async fn update_check() -> Answer<Option<update::Update>> {
    background(update::check).await
}

/// 설치가 끝나면 새 창을 열고 이 창을 닫는다. 사용자가 멈췄으면 false.
#[tauri::command]
async fn update_install(handle: AppHandle, out: Channel<u32>) -> Answer<bool> {
    let stop = Arc::new(AtomicBool::new(false));
    std::mem::replace(&mut *lock(&handle.state::<App>().updating), stop.clone()).store(true, Ordering::Relaxed);
    let next = background(move || update::install(&stop, |n| drop(out.send(n.min(100) as u32)))).await?;
    let Some(exe) = next else { return Ok(false) };
    std::process::Command::new(&exe).spawn().map_err(|e| format!("{}: {e}", t!("업데이트했지만 창을 다시 열지 못했습니다. minnow를 직접 켜 주세요")))?;
    handle.exit(0);
    Ok(true)
}

#[tauri::command]
fn update_stop(app: State<App>) {
    lock(&app.updating).store(true, Ordering::Relaxed);
}

/// 고른 언어를 저장하고 실제로 쓸 언어를 돌려준다.
#[tauri::command]
fn set_lang(lang: String) -> Result<&'static str, String> {
    lang::set(&lang).map_err(|e| e.to_string())?;
    Ok(lang::code())
}

fn lang_script() -> String {
    format!("window.LOCALE={{picked:{:?},lang:{:?},en:{}}};", lang::picked().unwrap_or("system"), lang::code(), lang::EN)
}

fn main() {
    // minnow 안의 셸에서 열어도 에이전트가 아니라 사용자의 요청으로 보낸다. 아직 스레드가 없다.
    unsafe { std::env::remove_var("MINNOW_AGENT") };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // 첫 글자부터 고른 언어로 그려지게 어떤 스크립트보다 먼저 알려 준다.
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("lang").js_init_script(lang_script()).build())
        .manage(App::default())
        .invoke_handler(tauri::generate_handler![
            call, call_slow, focus, watch, tree, changes, read_file, read_image, read_sheet, disk_version, save_file, original, diff,
            pick_folder, pick_folders, scan_folder, clone_repo, stop_clone, cleanup_list, cleanup_sizes, stop_cleanup, sessions, search_sessions, delete_session, branches, search_github, open_outside,
            list_files, grep, create_path, rename_path, duplicate_path, remove_path, resolve_path, tasks, task_detail,
            git_graph, git_commit, git_commit_diff, tidy_text, set_lang, notify_set, notify_test, memory, ports, stop_port, update_check, update_install, update_stop
        ])
        .setup(|app| {
            notify::init(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect(t!("창을 열지 못함"))
        .run(|handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                lock(&handle.state::<App>().clone).store(true, Ordering::Relaxed);
                lock(&handle.state::<App>().updating).store(true, Ordering::Relaxed);
                notify::quit();
            }
        });
}
