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
        None => env::home_dir().context(t!("홈 폴더를 찾을 수 없음"))?.join(".minnow"),
    };
    if !dir.is_dir() {
        fs::create_dir_all(&dir).with_context(|| tr!("{0} 생성 실패", dir.display()))?;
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
        anyhow::ensure!(cli.is_file(), "{}", tr!("{0}가 없음. minnow-app과 같은 폴더에 두세요", cli.display()));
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

/// Unix에서 `Group::of`로 자손까지 끝낼 수 있게 따로 묶는다.
pub fn own_group(cmd: &mut Command) -> &mut Command {
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(cmd, 0);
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
        Self::hold(child.as_raw_handle().ok_or_else(|| io::Error::other(t!("프로세스 핸들 없음")))?)
    }

    pub fn of(child: &std::process::Child) -> io::Result<Self> {
        Self::hold(std::os::windows::io::AsRawHandle::as_raw_handle(child))
    }

    fn hold(process: std::os::windows::io::RawHandle) -> io::Result<Self> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::JobObjects::*;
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

    /// 묶음에 든 프로세스. 부모가 먼저 끝난 자손도 들어 있다.
    pub fn pids(&self) -> Vec<u32> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::{JobObjectBasicProcessIdList, QueryInformationJobObject};
        // 앞의 두 u32는 전체 수와 받은 수, 나머지가 PID다.
        let mut buf = vec![0usize; 64];
        loop {
            let head = 8 / size_of::<usize>();
            let len = (buf.len() * size_of::<usize>()) as u32;
            let ok = unsafe {
                QueryInformationJobObject(
                    self.0.as_raw_handle(),
                    JobObjectBasicProcessIdList,
                    buf.as_mut_ptr().cast(),
                    len,
                    std::ptr::null_mut(),
                )
            };
            let more = ok == 0 && io::Error::last_os_error().raw_os_error() == Some(234); // ERROR_MORE_DATA
            if !more || buf.len() > 1 << 16 {
                let got = if ok == 0 { 0 } else { unsafe { *buf.as_ptr().cast::<u32>().add(1) as usize } };
                return buf[head..].iter().take(got).map(|p| *p as u32).collect();
            }
            buf = vec![0; buf.len() * 4];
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
        child.process_id().map(|p| Self(p as i32)).ok_or_else(|| io::Error::other(t!("pid 없음")))
    }

    /// `own_group`으로 띄운 것이어야 한다.
    pub fn of(child: &std::process::Child) -> io::Result<Self> {
        Ok(Self(child.id() as i32))
    }

    /// Unix에서는 세션 번호로 찾으므로 묶음의 우두머리만 알려 준다.
    pub fn pids(&self) -> Vec<u32> {
        vec![self.0 as u32]
    }

    pub fn kill(&self) {
        unsafe { libc::kill(-self.0, libc::SIGKILL) };
    }
}

/// 가지고 있는 동안 PC가 잠들지 않는다. 화면이 꺼지는 것은 막지 않는다.
/// 데몬이 갑자기 끝나도 OS(또는 도우미 명령)가 푼다.
#[cfg(windows)]
pub struct Awake(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Awake {
    pub fn new() -> io::Result<Self> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::{Foundation::INVALID_HANDLE_VALUE, System::Power::*, System::Threading::*};
        let mut why: Vec<u16> = t!("minnow: 에이전트가 일하는 중\0").encode_utf16().collect();
        let context = REASON_CONTEXT {
            Version: 0,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 { SimpleReasonString: why.as_mut_ptr() },
        };
        unsafe {
            let h = PowerCreateRequest(&context);
            if h.is_null() || h == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error());
            }
            let h = OwnedHandle::from_raw_handle(h);
            if PowerSetRequest(h.as_raw_handle(), PowerRequestSystemRequired) == 0 {
                return Err(io::Error::last_os_error());
            }
            // 화면이 꺼진 뒤 앱을 멈추는 PC에서도 데몬이 돌게 한다. 없는 PC도 있어 실패해도 된다.
            PowerSetRequest(h.as_raw_handle(), PowerRequestExecutionRequired);
            Ok(Self(h))
        }
    }
}

#[cfg(windows)]
impl Drop for Awake {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::Power::*;
        unsafe {
            PowerClearRequest(self.0.as_raw_handle(), PowerRequestSystemRequired);
            PowerClearRequest(self.0.as_raw_handle(), PowerRequestExecutionRequired);
        }
    }
}

#[cfg(unix)]
pub struct Awake(std::process::Child);

#[cfg(unix)]
impl Awake {
    pub fn new() -> io::Result<Self> {
        let me = std::process::id().to_string();
        // 둘 다 데몬이 사라지면 스스로 끝난다.
        let mut cmd = if cfg!(target_os = "macos") {
            let mut c = Command::new("/usr/bin/caffeinate");
            c.args(["-i", "-w", &me]);
            c
        } else {
            let mut c = Command::new("systemd-inhibit");
            c.args(["--what=idle:sleep", "--who=minnow", "--why=agents are working", "tail", "-f", "/dev/null", "--pid", &me]);
            c
        };
        let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        // 권한이 없으면 바로 끝난다.
        std::thread::sleep(std::time::Duration::from_millis(50));
        match child.try_wait()? {
            Some(s) => Err(io::Error::other(tr!("잠자기 방지 명령이 끝남: {0}", s))),
            None => Ok(Self(child)),
        }
    }
}

#[cfg(unix)]
impl Drop for Awake {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// `pids`가 열고 기다리는 TCP 포트: (pid, 주소, 포트).
#[cfg(windows)]
pub fn listening(pids: &[u32]) -> Result<Vec<(u32, std::net::IpAddr, u16)>> {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
    use windows_sys::Win32::{
        NetworkManagement::IpHelper::*,
        Networking::WinSock::{AF_INET, AF_INET6},
    };
    /// 표를 받아 줄마다 읽는다. 표의 첫 u32가 줄 수다.
    unsafe fn rows<R: Copy>(family: u16, offset: usize) -> Result<Vec<R>> {
        let mut size = 16 * 1024u32;
        for _ in 0..8 {
            let mut buf = vec![0u64; size as usize / 8 + 1];
            size = (buf.len() * 8) as u32;
            let p = buf.as_mut_ptr();
            let code = unsafe { GetExtendedTcpTable(p.cast(), &mut size, 0, family.into(), TCP_TABLE_OWNER_PID_LISTENER, 0) };
            if code == 0 {
                let n = unsafe { *p.cast::<u32>() } as usize;
                let first = unsafe { p.cast::<u8>().add(offset).cast::<R>() };
                return Ok((0..n).map(|i| unsafe { first.add(i).read_unaligned() }).collect());
            }
            // 122: 버퍼가 작음. 그사이 늘 수 있어 넉넉히 잡는다.
            anyhow::ensure!(code == 122, "{}", tr!("포트 목록을 읽지 못함 (코드 {0})", code));
            size += 4096;
        }
        anyhow::bail!("{}", t!("포트 목록이 계속 바뀜"))
    }
    let port = |p: u32| u16::from_be(p as u16);
    let four = unsafe { rows::<MIB_TCPROW_OWNER_PID>(AF_INET, std::mem::offset_of!(MIB_TCPTABLE_OWNER_PID, table)) }?;
    let six = unsafe { rows::<MIB_TCP6ROW_OWNER_PID>(AF_INET6, std::mem::offset_of!(MIB_TCP6TABLE_OWNER_PID, table)) }?;
    let four = four.iter().map(|r| (r.dwOwningPid, IpAddr::V4(Ipv4Addr::from(r.dwLocalAddr.to_ne_bytes())), port(r.dwLocalPort)));
    let six = six.iter().map(|r| (r.dwOwningPid, IpAddr::V6(Ipv6Addr::from(r.ucLocalAddr)), port(r.dwLocalPort)));
    Ok(four.chain(six).filter(|r| pids.contains(&r.0)).collect())
}

#[cfg(target_os = "linux")]
pub fn listening(pids: &[u32]) -> Result<Vec<(u32, std::net::IpAddr, u16)>> {
    use std::{collections::HashMap, net::IpAddr};
    let mut open: HashMap<String, (IpAddr, u16)> = HashMap::new();
    for file in ["/proc/net/tcp", "/proc/net/tcp6"] {
        for line in fs::read_to_string(file).unwrap_or_default().lines().skip(1) {
            let f: Vec<&str> = line.split_whitespace().collect();
            let (Some(local), Some(&"0A"), Some(inode)) = (f.get(1), f.get(3), f.get(9)) else { continue };
            let Some((addr, port)) = local.split_once(':') else { continue };
            let word = |i: usize| u32::from_str_radix(addr.get(i * 8..i * 8 + 8).unwrap_or("0"), 16).unwrap_or(0).to_ne_bytes();
            let ip = if addr.len() == 8 {
                IpAddr::from(word(0))
            } else {
                IpAddr::from(<[u8; 16]>::try_from([word(0), word(1), word(2), word(3)].concat()).unwrap_or_default())
            };
            open.insert(format!("socket:[{inode}]"), (ip, u16::from_str_radix(port, 16).unwrap_or(0)));
        }
    }
    let mut out = Vec::new();
    for pid in pids {
        for fd in fs::read_dir(format!("/proc/{pid}/fd")).into_iter().flatten().flatten() {
            let Ok(link) = fs::read_link(fd.path()) else { continue };
            if let Some((ip, port)) = link.to_str().and_then(|l| open.get(l)) {
                out.push((*pid, *ip, *port));
            }
        }
    }
    Ok(out)
}

#[cfg(all(unix, not(target_os = "linux")))]
pub fn listening(pids: &[u32]) -> Result<Vec<(u32, std::net::IpAddr, u16)>> {
    if pids.is_empty() {
        return Ok(Vec::new()); // -p 없이 부르면 모든 프로세스를 찾는다.
    }
    let list = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    // 하나도 없으면 실패로 끝나므로 결과만 읽는다.
    let out = Command::new("/usr/sbin/lsof").args(["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-Fpn", "-p", &list]).output().context(t!("lsof를 실행하지 못함"))?;
    Ok(parse_lsof(&String::from_utf8_lossy(&out.stdout)))
}

/// `p<pid>` 다음에 그 프로세스의 `n<주소>:<포트>`가 이어진다.
#[cfg(any(test, all(unix, not(target_os = "linux"))))]
fn parse_lsof(text: &str) -> Vec<(u32, std::net::IpAddr, u16)> {
    let mut pid = 0;
    let mut out = Vec::new();
    for line in text.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().unwrap_or(0);
        } else if let Some((host, port)) = line.strip_prefix('n').and_then(|n| n.rsplit_once(':')) {
            let host = host.trim_matches(['[', ']']);
            let ip = if host == "*" { Some(std::net::Ipv4Addr::UNSPECIFIED.into()) } else { host.parse().ok() };
            if let (Some(ip), Ok(port)) = (ip, port.parse()) {
                out.push((pid, ip, port));
            }
        }
    }
    out
}

/// `check`가 통과하면 프로세스 하나를 끝낸다.
#[cfg(windows)]
pub fn terminate(pid: u32, check: impl FnOnce() -> Result<()>) -> Result<()> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_TERMINATE, TerminateProcess};
    let h = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
    if h.is_null() {
        return Err(io::Error::last_os_error()).context(t!("이미 끝났거나 끌 수 없는 프로세스"));
    }
    // 핸들을 쥐고 있는 동안에는 이 PID가 다른 프로세스에 다시 쓰이지 않는다.
    let h = unsafe { OwnedHandle::from_raw_handle(h) };
    check()?;
    if unsafe { TerminateProcess(h.as_raw_handle(), 1) } == 0 {
        return Err(io::Error::last_os_error()).context(t!("끄지 못함"));
    }
    Ok(())
}

#[cfg(unix)]
pub fn terminate(pid: u32, check: impl FnOnce() -> Result<()>) -> Result<()> {
    check()?;
    // 서버가 정리하고 끝낼 수 있게 한다.
    if unsafe { libc::kill(pid as i32, libc::SIGTERM) } != 0 {
        return Err(io::Error::last_os_error()).context(t!("끄지 못함"));
    }
    Ok(())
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
        anyhow::bail!("{}", t!("취소했습니다"));
    }
    anyhow::ensure!(code == 0 && path.symlink_metadata().is_err(), "{}", tr!("휴지통으로 보내지 못함 (코드 {0})", code));
    Ok(())
}

#[cfg(not(windows))]
pub fn trash(path: &Path) -> Result<()> {
    let home = env::home_dir().context(t!("홈 폴더를 알 수 없음"))?;
    let bin = if cfg!(target_os = "macos") { home.join(".Trash") } else { home.join(".local/share/Trash/files") };
    let name = path.file_name().context(t!("잘못된 경로"))?.to_string_lossy().into_owned();
    let to = (0..1000)
        .map(|n| bin.join(if n == 0 { name.clone() } else { format!("{name} {n}") }))
        .find(|p| p.symlink_metadata().is_err())
        .context(t!("휴지통에 같은 이름이 너무 많음"))?;
    fs::rename(path, to).context(t!("휴지통으로 보내지 못함"))
}

/// 기본 앱으로 열거나(`reveal`이면 폴더에서 보여 주거나) 브라우저로 주소를 연다.
pub fn open_outside(target: &str, reveal: bool) -> Result<()> {
    let web = target.starts_with("https://") || target.starts_with("http://");
    if target.contains(['"', '\n', '\r']) || (web && target.contains(char::is_whitespace)) {
        anyhow::bail!("{}", t!("열 수 없는 주소"));
    }
    if !web && !Path::new(target).is_absolute() {
        anyhow::bail!("{}", t!("열 수 없는 경로"));
    }
    if !web && !Path::new(target).exists() {
        anyhow::bail!("{}", t!("파일이 없음"));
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
    cmd.stdin(Stdio::null()).spawn().context(t!("열지 못함"))?;
    Ok(())
}

/// `npm`처럼 .cmd로 된 명령도 찾는다. Windows의 `Command`는 .exe만 찾는다.
pub fn find_program(name: &str) -> PathBuf {
    #[cfg(windows)]
    if Path::new(name).extension().is_none() {
        let dirs = if name.contains(['/', '\\']) { vec![PathBuf::new()] } else { path_dirs() };
        if let Some(p) = find_in(name, dirs) {
            return p;
        }
    }
    name.into()
}

fn path_dirs() -> Vec<PathBuf> {
    env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect()
}

fn find_in(name: &str, dirs: Vec<PathBuf>) -> Option<PathBuf> {
    #[cfg(windows)]
    let names = ["exe", "cmd", "bat"].map(|e| format!("{name}.{e}"));
    #[cfg(unix)]
    let names = [name.to_string()];
    dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

/// PATH, 데몬이 켜진 뒤에 바뀐 PATH, `more` 순서로 찾는다.
pub fn find_installed(name: &str, more: Vec<PathBuf>) -> Option<PathBuf> {
    find_in(name, path_dirs()).or_else(|| find_in(name, saved_path())).or_else(|| find_in(name, more))
}

/// 레지스트리에 저장된 PATH. 설치 프로그램이 여기에 더한다.
#[cfg(windows)]
fn saved_path() -> Vec<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Registry::{HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let read = |root: HKEY, key: &str| -> Option<std::ffi::OsString> {
        let mut buf = vec![0u16; 32768];
        let mut size = (buf.len() * 2) as u32;
        // SAFETY: 이름은 0으로 끝나고, size는 buf의 바이트 수다. %...%는 펼쳐서 준다.
        let e = unsafe {
            RegGetValueW(root, wide(key).as_ptr(), wide("Path").as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size)
        };
        let n = (size as usize / 2).saturating_sub(1);
        (e == 0).then(|| std::ffi::OsString::from_wide(&buf[..n]))
    };
    [
        read(HKEY_CURRENT_USER, "Environment"),
        read(HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
    ]
    .into_iter()
    .flatten()
    .flat_map(|p| env::split_paths(&p).collect::<Vec<_>>())
    .collect()
}

#[cfg(unix)]
fn saved_path() -> Vec<PathBuf> {
    Vec::new()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsof_output() {
        let got = parse_lsof("p12\nf3\nn*:5173\nf4\nn[::1]:3000\np40\nf9\nn127.0.0.1:80\nnbad\n");
        let ip = |s: &str| s.parse().unwrap();
        assert_eq!(got, [(12, ip("0.0.0.0"), 5173), (12, ip("::1"), 3000), (40, ip("127.0.0.1"), 80)]);
    }

    /// Windows가 지금 무엇 때문에 깨어 있는지는 관리자만 볼 수 있지만, 깨어 있어야 하는지는 누구나 볼 수 있다.
    #[cfg(windows)]
    #[test]
    fn awake_is_held_and_released() {
        use windows_sys::Win32::System::Power::{CallNtPowerInformation, ES_SYSTEM_REQUIRED, SystemExecutionState};
        let held = || {
            let mut v = 0u32;
            let code = unsafe { CallNtPowerInformation(SystemExecutionState, std::ptr::null(), 0, (&raw mut v).cast(), 4) };
            assert_eq!(code, 0);
            v & ES_SYSTEM_REQUIRED != 0
        };
        let before = held();
        let a = Awake::new().unwrap();
        assert!(held());
        drop(a);
        // 다른 프로그램이 이미 막고 있었으면 풀린 것을 볼 수 없다.
        assert!(before || !held());
        eprintln!("시험 전 상태: {before}");
    }
}
