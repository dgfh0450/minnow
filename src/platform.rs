//! OS마다 다른 코드는 모두 여기에 둔다.
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use anyhow::{Context, Result};
use interprocess::local_socket::{Listener, ListenerOptions, Name, Stream, prelude::*};

/// 상태 파일, 소켓, hook 설정이 있는 폴더. `MINNOW_HOME`으로 바꿀 수 있다.
pub fn home() -> Result<PathBuf> {
    let dir = match env::var_os("MINNOW_HOME") {
        Some(p) => std::path::absolute(p)?,
        None => env::home_dir().context("홈 폴더를 찾을 수 없음")?.join(".minnow"),
    };
    if !dir.is_dir() {
        fs::create_dir_all(&dir).with_context(|| format!("{} 생성 실패", dir.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
    }
    Ok(dir)
}

#[cfg(windows)]
fn socket_name(home: &Path) -> io::Result<Name<'static>> {
    use interprocess::local_socket::GenericNamespaced;
    // named pipe는 PC 전체가 이름을 공유하므로 홈 경로별로 다른 이름을 쓴다.
    // 기본 ACL에서는 다른 일반 사용자가 쓰기로 열 수 없다.
    let key = home.to_string_lossy().to_lowercase();
    format!("minnow-{:016x}", fnv(key.as_bytes())).to_ns_name::<GenericNamespaced>()
}

#[cfg(unix)]
fn socket_name(home: &Path) -> io::Result<Name<'static>> {
    use interprocess::local_socket::GenericFilePath;
    home.join("minnow.sock").to_fs_name::<GenericFilePath>()
}

pub fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3))
}

pub fn connect(home: &Path) -> io::Result<Stream> {
    Stream::connect(socket_name(home)?)
}

pub fn listen(home: &Path) -> io::Result<Listener> {
    #[cfg(unix)]
    if Stream::connect(socket_name(home)?).is_err() {
        // 응답하는 데몬이 없으면 남은 소켓 파일은 지난 실행의 흔적이다.
        let _ = fs::remove_file(home.join("minnow.sock"));
    }
    ListenerOptions::new().name(socket_name(home)?).create_sync()
}

/// 데몬과 hook이 쓰는 `minnow` 실행 파일. GUI에서는 옆에 있는 것을 쓴다.
fn program() -> Result<PathBuf> {
    let exe = env::current_exe()?;
    if exe.file_stem().is_some_and(|s| s == "minnow-app") {
        let cli = exe.with_file_name(format!("minnow{}", env::consts::EXE_SUFFIX));
        anyhow::ensure!(cli.is_file(), "{}가 없음. minnow-app과 같은 폴더에 두세요", cli.display());
        return Ok(cli);
    }
    Ok(exe)
}

/// 콘솔이 없는 GUI에서 불러도 검은 창이 뜨지 않게 한다.
pub fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(cmd, 0x0800_0000);
    cmd
}

/// 터미널을 닫아도 살아 있는 데몬 프로세스를 띄운다.
pub fn spawn_daemon(home: &Path) -> Result<()> {
    let log = fs::File::create(home.join("daemon.log"))?;
    let build = || -> Result<Command> {
        let mut cmd = Command::new(program()?);
        cmd.arg("daemon").current_dir(home).stdin(Stdio::null()).stdout(Stdio::null()).stderr(log.try_clone()?);
        Ok(cmd)
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::{
            Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation},
            System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
        };
        const NO_WINDOW: u32 = 0x0800_0000;
        const NEW_GROUP: u32 = 0x0000_0200;
        const BREAKAWAY: u32 = 0x0100_0000;
        // 데몬이 호출자의 출력 파이프를 물려받으면 `$(minnow ...)`가 끝나지 않는다.
        for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            unsafe { SetHandleInformation(GetStdHandle(id), HANDLE_FLAG_INHERIT, 0) };
        }
        // 부모 터미널의 job에서 벗어나되, 허용되지 않으면 그대로 띄운다.
        if build()?.creation_flags(NO_WINDOW | NEW_GROUP | BREAKAWAY).spawn().is_err() {
            build()?.creation_flags(NO_WINDOW | NEW_GROUP).spawn()?;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let mut cmd = build()?;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        cmd.spawn()?;
    }
    Ok(())
}

/// PTY로 띄운 프로세스와 그 자손의 묶음.
///
/// Windows는 PID를 재사용해서 부모 PID로 자식을 찾으면(`taskkill /T`) 무관한
/// 프로세스를 끝낼 수 있다. Job Object에는 실제 자손만 들어간다.
#[cfg(windows)]
pub struct Group(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Group {
    pub fn new(child: &dyn portable_pty::Child) -> io::Result<Self> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::JobObjects::*;
        let process = child.as_raw_handle().ok_or_else(|| io::Error::other("프로세스 핸들 없음"))?;
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(io::Error::last_os_error());
            }
            let job = OwnedHandle::from_raw_handle(job);
            // 데몬이 죽으면 에이전트도 함께 끝난다.
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                size_of_val(&info) as u32,
            ) != 0
                && AssignProcessToJobObject(job.as_raw_handle(), process) != 0;
            if ok { Ok(Self(job)) } else { Err(io::Error::last_os_error()) }
        }
    }

    pub fn kill(&self) {
        use std::os::windows::io::AsRawHandle;
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.0.as_raw_handle(), 1) };
    }
}

#[cfg(unix)]
pub struct Group(i32);

#[cfg(unix)]
impl Group {
    pub fn new(child: &dyn portable_pty::Child) -> io::Result<Self> {
        // portable-pty가 setsid를 호출하므로 pid가 곧 프로세스 그룹이다.
        child.process_id().map(|p| Self(p as i32)).ok_or_else(|| io::Error::other("pid 없음"))
    }

    pub fn kill(&self) {
        unsafe { libc::kill(-self.0, libc::SIGKILL) };
    }
}

/// 휴지통으로 보낸다. 휴지통이 없는 드라이브면 Windows가 직접 물어본다.
#[cfg(windows)]
pub fn trash(path: &Path) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::*;
    // 끝에 NUL 두 개가 있어야 한다.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    op.wFunc = FO_DELETE;
    op.pFrom = from.as_ptr();
    op.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as u16;
    let code = unsafe { SHFileOperationW(&mut op) };
    if op.fAnyOperationsAborted != 0 {
        anyhow::bail!("취소했습니다");
    }
    anyhow::ensure!(code == 0 && path.symlink_metadata().is_err(), "휴지통으로 보내지 못함 (코드 {code})");
    Ok(())
}

#[cfg(not(windows))]
pub fn trash(path: &Path) -> Result<()> {
    let home = env::home_dir().context("홈 폴더를 알 수 없음")?;
    let bin = if cfg!(target_os = "macos") { home.join(".Trash") } else { home.join(".local/share/Trash/files") };
    let name = path.file_name().context("잘못된 경로")?.to_string_lossy().into_owned();
    let to = (0..1000)
        .map(|n| bin.join(if n == 0 { name.clone() } else { format!("{name} {n}") }))
        .find(|p| p.symlink_metadata().is_err())
        .context("휴지통에 같은 이름이 너무 많음")?;
    fs::rename(path, to).context("휴지통으로 보내지 못함")
}

/// 기본 앱으로 열거나(`reveal`이면 폴더에서 보여 주거나) 브라우저로 주소를 연다.
pub fn open_outside(target: &str, reveal: bool) -> Result<()> {
    let web = target.starts_with("https://") || target.starts_with("http://");
    if target.contains(['"', '\n', '\r']) || (web && target.contains(char::is_whitespace)) {
        anyhow::bail!("열 수 없는 주소");
    }
    if !web && !Path::new(target).is_absolute() {
        anyhow::bail!("열 수 없는 경로");
    }
    if !web && !Path::new(target).exists() {
        anyhow::bail!("파일이 없음");
    }
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("explorer.exe");
        // 쉼표가 든 경로를 explorer가 나누지 않도록 늘 따옴표로 감싼다.
        c.raw_arg(if reveal && !web { format!("/select,\"{target}\"") } else { format!("\"{target}\"") });
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" });
        if reveal && !web && cfg!(target_os = "macos") {
            c.arg("-R");
        }
        c.arg(target);
        c
    };
    cmd.stdin(Stdio::null()).spawn().context("열지 못함")?;
    Ok(())
}

/// `npm`처럼 .cmd로 된 명령도 찾는다. Windows의 `Command`는 .exe만 찾는다.
pub fn find_program(name: &str) -> PathBuf {
    #[cfg(windows)]
    if Path::new(name).extension().is_none() {
        let dirs: Vec<PathBuf> = if name.contains(['/', '\\']) {
            vec![PathBuf::new()]
        } else {
            env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect()
        };
        for dir in dirs {
            for ext in ["exe", "cmd", "bat"] {
                let path = dir.join(name).with_extension(ext);
                if path.is_file() {
                    return path;
                }
            }
        }
    }
    name.into()
}

/// 터미널 탭에서 띄울 셸.
pub fn user_shell() -> (PathBuf, &'static [&'static str]) {
    #[cfg(windows)]
    {
        let pwsh = find_program("pwsh");
        (if pwsh.is_absolute() { pwsh } else { "powershell.exe".into() }, &["-NoLogo"])
    }
    #[cfg(unix)]
    {
        (env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()).into(), &["-l"])
    }
}

/// 사용자가 등록한 setup 명령을 셸로 실행한다.
pub fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd");
        c.args(["/D", "/S", "/C"]).raw_arg(format!("\"{command}\""));
        c
    }
    #[cfg(unix)]
    {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    }
}
