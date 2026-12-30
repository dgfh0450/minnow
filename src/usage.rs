//! 탭마다 쓰는 메모리와 연 포트. CLI와 창이 같은 계산을 쓰고, 데몬에는 부담을 주지 않는다.
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    net::IpAddr,
};

use anyhow::{Context, Result, ensure};
use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use crate::{
    platform,
    proto::{AgentInfo, Client, Op, Tab},
};

/// 끄면 탭이나 대화를 잃는 프로그램.
const KEEP: &[&str] = &["claude", "minnow", "openconsole", "conhost", "tmux", "screen", "login", "wsl"];
const SHELLS: &[&str] = &["powershell", "pwsh", "cmd", "bash", "zsh", "sh", "dash", "fish", "nu"];

struct Procs {
    sys: System,
    children: HashMap<Pid, Vec<Pid>>,
}

impl Procs {
    fn read(memory: bool) -> Self {
        let kind = ProcessRefreshKind::nothing();
        let mut sys = System::new();
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, if memory { kind.with_memory() } else { kind });
        let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
        for (pid, p) in sys.processes() {
            // Linux의 스레드는 같은 메모리를 다시 세게 된다.
            let (Some(parent), None) = (p.parent(), p.thread_kind()) else { continue };
            // 부모가 자식보다 늦게 시작했다면 PID가 재사용된 무관한 프로세스다.
            if sys.process(parent).is_some_and(|q| q.start_time() <= p.start_time()) {
                children.entry(parent).or_default().push(*pid);
            }
        }
        Self { sys, children }
    }

    /// `roots`와 그 자손. `skip`에 든 것과 그 아래는 뺀다.
    fn tree(&self, roots: impl IntoIterator<Item = u32>, skip: &HashSet<Pid>) -> HashSet<Pid> {
        let mut todo: Vec<Pid> = roots.into_iter().map(Pid::from_u32).collect();
        let mut out = HashSet::new();
        while let Some(p) = todo.pop() {
            if self.sys.process(p).is_some() && !skip.contains(&p) && out.insert(p) {
                todo.extend(self.children.get(&p).into_iter().flatten());
            }
        }
        out
    }

    /// 탭에 속한 프로세스. 중간 프로세스가 끝나 부모를 잃은 것도 데몬이 알려 준 목록으로 찾는다.
    fn members(&self, root: u32, known: &[u32]) -> HashSet<Pid> {
        #[allow(unused_mut)]
        let mut roots: Vec<u32> = known.iter().copied().chain([root]).collect();
        #[cfg(unix)]
        roots.extend(
            self.sys.processes().iter().filter(|(_, p)| p.session_id() == Some(Pid::from_u32(root))).map(|(pid, _)| pid.as_u32()),
        );
        self.tree(roots, &HashSet::new())
    }

    fn bytes(&self, pids: &HashSet<Pid>) -> u64 {
        pids.iter().filter_map(|p| self.sys.process(*p)).map(|p| p.memory()).sum()
    }

    fn name(&self, pid: Pid) -> String {
        self.sys.process(pid).map(|p| p.name().to_string_lossy().into_owned()).unwrap_or_default()
    }
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct TabUse {
    pub id: String,
    pub space: String,
    pub memory: u64,
    pub processes: usize,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Usage {
    /// 데몬과 그것이 직접 띄운 보조 프로세스(ConPTY 등).
    pub daemon: u64,
    pub tabs: Vec<TabUse>,
    pub total: u64,
    /// 묻는 프로그램 자신. 창이면 WebView까지 들어간다. 합계에는 넣지 않는다.
    pub caller: u64,
}

/// 탭 id마다 데몬이 아는 프로세스.
type Pids = BTreeMap<String, Vec<u32>>;

fn state(client: &mut Client) -> Result<(Vec<AgentInfo>, Pids)> {
    let agents = client.get(Op::List)?;
    // 0.5.0까지의 데몬은 모르는 요청이다. 부모를 따라가는 것만으로도 대개 맞다.
    Ok((agents, client.get(Op::Pids).unwrap_or_default()))
}

pub fn memory(client: &mut Client) -> Result<Usage> {
    let daemon = client.call(Op::Ping)?["pid"].as_u64().unwrap_or(0) as u32;
    let (agents, known) = state(client)?;
    let procs = Procs::read(true);
    let mut seen = HashSet::new();
    let mut tabs = Vec::new();
    for a in agents {
        let Some(pid) = a.pid else { continue };
        let own = procs.members(pid, known.get(&a.id).map_or(&[], Vec::as_slice));
        tabs.push(TabUse { memory: procs.bytes(&own), processes: own.len(), id: a.id, space: a.space });
        seen.extend(own);
    }
    // 창이 데몬을 띄웠으면 데몬도 창의 자손이다. 서로의 몫을 뺀다.
    let me = std::process::id();
    let mut others = seen.clone();
    others.insert(Pid::from_u32(daemon));
    let caller = procs.bytes(&procs.tree([me], &others));
    seen.insert(Pid::from_u32(me));
    let daemon = procs.bytes(&procs.tree([daemon], &seen));
    let total = daemon + tabs.iter().map(|t| t.memory).sum::<u64>();
    Ok(Usage { daemon, tabs, total, caller })
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Port {
    pub agent: String,
    pub space: String,
    pub pid: u32,
    pub port: u16,
    pub address: IpAddr,
    pub process: String,
    /// Claude나 셸 자신이 연 것이면 끄지 않는다.
    pub can_stop: bool,
}

/// minnow가 띄운 탭의 프로세스가 연 TCP 포트.
pub fn ports(client: &mut Client) -> Result<Vec<Port>> {
    let (agents, known) = state(client)?;
    let procs = Procs::read(false);
    let mut owner: HashMap<u32, (&AgentInfo, bool)> = HashMap::new();
    for a in &agents {
        let Some(root) = a.pid else { continue };
        for pid in procs.members(root, known.get(&a.id).map_or(&[], Vec::as_slice)) {
            let parent = procs.sys.process(pid).and_then(|p| p.parent()).map(Pid::as_u32);
            // claude.cmd처럼 셸을 거쳐 뜬 Claude는 이름이 node일 수 있다.
            let wrapped = a.tab == Tab::Claude && parent == Some(root) && is(SHELLS, &procs.name(Pid::from_u32(root)));
            let name = procs.name(pid);
            let keep = pid.as_u32() == root || wrapped || is(KEEP, &name) || is(SHELLS, &name);
            owner.insert(pid.as_u32(), (a, !keep));
        }
    }
    let pids: Vec<u32> = owner.keys().copied().collect();
    let mut out: Vec<Port> = Vec::new();
    for (pid, address, port) in platform::listening(&pids)? {
        let Some((a, can_stop)) = owner.get(&pid) else { continue };
        // IPv4와 IPv6로 함께 연 것은 하나로 보여 준다.
        if out.iter().any(|p| p.pid == pid && p.port == port) {
            continue;
        }
        let process = procs.name(Pid::from_u32(pid));
        out.push(Port { agent: a.id.clone(), space: a.space.clone(), pid, port, address, process, can_stop: *can_stop });
    }
    out.sort_by_key(|p| (p.port, p.pid));
    Ok(out)
}

fn is(list: &[&str], name: &str) -> bool {
    let name = name.to_lowercase();
    let name = name.trim_start_matches('-').trim_end_matches(".exe");
    list.contains(&name)
}

/// 서버 하나를 끈다. 끄기 직전에 같은 탭의 프로세스가 아직 그 포트를 쓰는지 다시 확인한다.
pub fn stop_port(client: &mut Client, agent: &str, pid: u32, port: u16) -> Result<()> {
    platform::terminate(pid, || {
        let now = ports(client)?;
        let p = now.iter().find(|p| p.agent == agent && p.pid == pid && p.port == port);
        let p = p.context(t!("이미 끝났거나 다른 프로그램으로 바뀌었습니다"))?;
        ensure!(p.can_stop, "{}", t!("Claude나 셸은 여기서 끄지 않습니다. 탭을 닫으세요"));
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shells_and_claude_are_kept() {
        assert!(is(KEEP, "Claude.exe") && is(SHELLS, "-zsh") && is(SHELLS, "pwsh.exe"));
        assert!(!is(KEEP, "node.exe") && !is(SHELLS, "python3"));
    }

    #[test]
    fn listeners_are_found_and_verified() {
        let me = std::process::id();
        let s = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = s.local_addr().unwrap().port();
        let mine = |list: Vec<(u32, IpAddr, u16)>| list.into_iter().any(|(p, a, n)| p == me && n == port && a.is_loopback());
        assert!(mine(platform::listening(&[me]).unwrap()));
        assert!(platform::listening(&[]).unwrap().is_empty());
        drop(s);
        assert!(!mine(platform::listening(&[me]).unwrap()));
        // 확인이 거절되면 끄지 않는다. 껐다면 이 시험이 끝나지 못한다.
        assert!(platform::terminate(me, || anyhow::bail!("아님")).is_err());
    }

    #[test]
    fn trees_skip_and_do_not_repeat() {
        let procs = Procs::read(true);
        let me = Pid::from_u32(std::process::id());
        let all = procs.tree([me.as_u32(), me.as_u32()], &HashSet::new());
        assert!(all.contains(&me) && procs.bytes(&all) > 0);
        assert!(procs.tree([me.as_u32()], &HashSet::from([me])).is_empty());
        assert!(procs.members(me.as_u32(), &[u32::MAX - 1]).contains(&me));
    }
}
