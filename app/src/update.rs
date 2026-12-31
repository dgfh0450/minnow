//! 새 버전 확인과 설치. GitHub 릴리즈에 올린 `update.json`과 설치 파일을 OS에 든 curl로 받는다.
//! 둘 다 `scripts/sign-update.py`가 서명하고, 여기 든 공개 키로 확인되지 않으면 쓰지 않는다.
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread::sleep,
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use minisign_verify::{PublicKey, Signature};
use minnow::{platform, t};
use serde::{Deserialize, Serialize};

const RELEASES: &str = "https://github.com/dgfh0450/minnow/releases";
/// 시험용 빌드에서만 다른 키를 넣는다.
const KEY: &str = match option_env!("MINNOW_UPDATE_KEY") {
    Some(k) => k,
    None => include_str!("../update.pub"),
};
const OS: &str = if cfg!(windows) { "windows-x64" } else { "macos" };

/// 서명된 새 버전 정보.
#[derive(Deserialize)]
struct Release {
    version: String,
    notes: HashMap<String, String>,
    files: HashMap<String, Download>,
}

#[derive(Deserialize)]
struct Download {
    name: String,
    size: u64,
    sig: String,
}

#[derive(Deserialize)]
struct Signed {
    payload: String,
    sig: String,
}

/// 지금보다 새 버전.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Update {
    version: String,
    /// 언어마다 바뀐 내용
    notes: HashMap<String, String>,
    /// 여기서 바로 설치할 수 있는지. 아니면 내려받는 페이지를 연다.
    installable: bool,
    page: String,
}

fn verify(data: &[u8], sig: &str) -> Result<()> {
    let bad = || t!("서명이 맞지 않아 업데이트를 쓰지 않습니다");
    let key = PublicKey::from_base64(KEY.trim()).context(bad())?;
    key.verify(data, &Signature::decode(sig).context(bad())?, false).context(bad())
}

fn number(v: &str) -> Option<[u32; 3]> {
    let mut n = v.split('.').map(|p| p.parse().ok());
    let out = [n.next()??, n.next()??, n.next()??];
    n.next().is_none().then_some(out)
}

fn read(text: &str) -> Result<Release> {
    let signed: Signed = serde_json::from_str(text).context(t!("업데이트 정보를 읽지 못함"))?;
    verify(signed.payload.as_bytes(), &signed.sig)?;
    let r: Release = serde_json::from_str(&signed.payload).context(t!("업데이트 정보를 읽지 못함"))?;
    ensure!(number(&r.version).is_some(), "{}", t!("업데이트 정보를 읽지 못함"));
    Ok(r)
}

/// 주소를 바꿔도 서명을 확인하므로 다른 파일을 설치하게 할 수는 없다.
fn curl(path: &str) -> Command {
    let own = std::env::var("MINNOW_UPDATE_URL").ok();
    let program = match std::env::var_os("SystemRoot") {
        Some(root) if cfg!(windows) => Path::new(&root).join("System32").join("curl.exe"),
        _ => "/usr/bin/curl".into(),
    };
    let mut c = Command::new(program);
    c.args(["-q", "-fsSL", "--connect-timeout", "15", "--speed-limit", "1000", "--speed-time", "30", "--proto"]);
    c.arg(if own.is_some() { "=http,https" } else { "=https" });
    c.arg(format!("{}/{path}", own.as_deref().unwrap_or(RELEASES))).stdin(Stdio::null());
    platform::quiet(&mut c);
    c
}

fn latest() -> Result<Release> {
    let out = curl("latest/download/update.json").args(["--max-time", "40", "--max-filesize", "1000000"]).output().context(t!("새 버전을 확인하지 못함"))?;
    ensure!(out.status.success(), "{}: {}", t!("새 버전을 확인하지 못함"), String::from_utf8_lossy(&out.stderr).trim());
    read(&String::from_utf8_lossy(&out.stdout))
}

/// 설치 파일로 깔린 경로. zip이나 직접 빌드한 것은 건드리지 않는다.
/// Windows: 설치 폴더(uninstall.exe 옆). Mac: /Applications/minnow.app 번들.
fn installed() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
        return dir.join("uninstall.exe").is_file().then_some(dir);
    }
    #[cfg(target_os = "macos")]
    {
        let exe = std::env::current_exe().ok()?;
        let app = exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app"))?;
        return app.starts_with("/Applications").then(|| app.to_path_buf());
    }
    #[allow(unreachable_code)]
    None
}

fn newer(r: &Release) -> bool {
    number(&r.version) > number(env!("CARGO_PKG_VERSION"))
}

pub fn check() -> Result<Option<Update>> {
    let r = latest()?;
    Ok(newer(&r).then(|| Update {
        installable: installed().is_some() && r.files.contains_key(OS),
        page: format!("{RELEASES}/tag/v{}", r.version),
        version: r.version,
        notes: r.notes,
    }))
}

/// 받아서 설치하고 새 창의 실행 파일을 돌려준다. 멈췄으면 None. `progress`에는 받은 비율(0~100)을 알린다.
pub fn install(stop: &AtomicBool, progress: impl Fn(u64)) -> Result<Option<PathBuf>> {
    let dir = installed().context(t!("설치 파일로 깐 minnow만 여기서 업데이트할 수 있습니다"))?;
    let r = latest()?;
    ensure!(newer(&r), "{}", t!("이미 최신 버전입니다"));
    let file = r.files.get(OS).context(t!("이 OS용 설치 파일이 없음"))?;
    ensure!(file.name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)), "{}", t!("업데이트 정보를 읽지 못함"));
    let temp = std::env::temp_dir().join(format!("minnow-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp);
    fs::create_dir(&temp)?;
    let done = fetch(&r.version, file, &temp.join(&file.name), stop, progress).and_then(|got| if got { run(&temp.join(&file.name), &file.sig, &dir).map(|()| true) } else { Ok(false) });
    let _ = fs::remove_dir_all(&temp);
    Ok(done?.then(|| next_exe(&dir)))
}

fn fetch(version: &str, file: &Download, to: &Path, stop: &AtomicBool, progress: impl Fn(u64)) -> Result<bool> {
    let mut child = curl(&format!("download/v{version}/{}", file.name)).args(["--max-filesize", "300000000", "-o"]).arg(to).stderr(Stdio::piped()).spawn().context(t!("업데이트를 받지 못함"))?;
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        if stop.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(false);
        }
        progress(fs::metadata(to).map_or(0, |m| m.len()) * 100 / file.size.max(1));
        sleep(Duration::from_millis(200));
    };
    let mut why = String::new();
    child.stderr.take().map(|mut e| e.read_to_string(&mut why));
    ensure!(status.success(), "{}: {}", t!("업데이트를 받지 못함"), why.trim());
    progress(100);
    Ok(true)
}

/// 설치 후 실행할 새 minnow-app 경로.
fn next_exe(installed: &Path) -> PathBuf {
    #[cfg(windows)]
    return installed.join("minnow-app.exe");
    #[cfg(target_os = "macos")]
    return installed.join("Contents/MacOS/minnow-app");
    #[allow(unreachable_code)]
    installed.join("minnow-app")
}

/// 확인한 파일을 연 채로 실행해, 그사이 다른 것으로 바뀌지 않게 한다.
#[cfg(windows)]
fn run(setup: &Path, sig: &str, dir: &Path) -> Result<()> {
    use std::os::windows::{fs::OpenOptionsExt, process::CommandExt};
    const SHARE_READ: u32 = 1;
    let mut f = fs::OpenOptions::new().read(true).share_mode(SHARE_READ).open(setup)?;
    let mut data = Vec::new();
    f.read_to_end(&mut data)?;
    verify(&data, sig)?;
    drop(data);
    // /D는 마지막에, 따옴표 없이 적어야 한다.
    let status = Command::new(setup).raw_arg(format!("/S /D={}", dir.display())).status().context(t!("설치하지 못함"))?;
    drop(f);
    if !status.success() {
        anyhow::bail!("{}: {}", t!("설치하지 못함"), status);
    }
    Ok(())
}

/// DMG를 마운트해 .app을 ditto로 교체한다.
#[cfg(target_os = "macos")]
fn run(dmg: &Path, sig: &str, app_bundle: &Path) -> Result<()> {
    let data = fs::read(dmg)?;
    verify(&data, sig)?;
    drop(data);
    let mount = std::env::temp_dir().join(format!("minnow-mount-{}", std::process::id()));
    let _ = fs::remove_dir_all(&mount);
    fs::create_dir_all(&mount)?;
    let attach = Command::new("hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
        .arg(&mount).arg(dmg)
        .output().context(t!("업데이트를 설치하지 못함"))?;
    ensure!(attach.status.success(), "{}: {}", t!("업데이트를 설치하지 못함"), String::from_utf8_lossy(&attach.stderr).trim());
    let result = fs::read_dir(&mount)
        .context(t!("업데이트를 설치하지 못함"))
        .and_then(|mut d| {
            d.find(|e| e.as_ref().ok().is_some_and(|e| e.path().extension().is_some_and(|x| x == "app")))
                .context(t!("업데이트를 설치하지 못함"))
                .and_then(|e| e.context(t!("업데이트를 설치하지 못함")))
        })
        .and_then(|src| {
            let s = Command::new("ditto").arg(src.path()).arg(app_bundle).status().context(t!("업데이트를 설치하지 못함"))?;
            ensure!(s.success(), "{}", t!("업데이트를 설치하지 못함"));
            Ok(())
        });
    let _ = Command::new("hdiutil").args(["detach"]).arg(&mount).status();
    let _ = fs::remove_dir_all(&mount);
    result
}

#[cfg(not(any(windows, target_os = "macos")))]
fn run(_: &Path, _: &str, _: &Path) -> Result<()> {
    anyhow::bail!("{}", t!("이 OS용 설치 파일이 없음"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert!(number("0.12.0") > number("0.11.9") && number("1.0.0") > number("0.99.0") && number("0.12.10") > number("0.12.9"));
        assert!(number("0.12").is_none() && number("0.12.0-a").is_none() && number("0.12.0.1").is_none());
    }

    #[test]
    fn refuses_unsigned() {
        assert!(PublicKey::from_base64(KEY.trim()).is_ok());
        let fake = r#"{"payload":"{\"version\":\"9.9.9\",\"notes\":{},\"files\":{}}","sig":"untrusted comment: x\nAAAA\ntrusted comment: x\nAAAA"}"#;
        assert!(read(fake).is_err());
    }
}
