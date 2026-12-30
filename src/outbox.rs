//! 샌드박스 안의 에이전트가 보내는 질문과 완료 보고.
//!
//! Codex 같은 에이전트는 명령을 샌드박스에서 실행해 데몬에 접속하지 못한다. 접속을 풀어 주면
//! 샌드박스 안에서 데몬을 시켜 무엇이든 실행할 수 있으므로, 이 두 가지만 임시 폴더의 파일로 받는다.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

use crate::{platform::fnv, proto::Op};

pub const ENV: &str = "MINNOW_OUTBOX";
const MAX_BYTES: u64 = 64 << 10;
const MAX_FILES: usize = 16;

/// 파일로 받는 것은 이 둘뿐이다. 다른 요청은 늘리지 않는다.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Note {
    Ask { question: String },
    Done { summary: String, failed: bool },
}

pub fn dir(home: &Path, agent: &str) -> PathBuf {
    std::env::temp_dir().join(format!("minnow-{:016x}", fnv(home.to_string_lossy().as_bytes()))).join(agent)
}

/// 지난 실행이 남긴 것을 지우고 새로 만든다.
pub fn reset(dir: &Path) -> io::Result<()> {
    let _ = fs::remove_dir_all(dir);
    fs::create_dir_all(dir)
}

/// 데몬에 접속하지 못한 `minnow ask`와 `worker-done`이 쓴다. 보낼 수 없는 요청이면 false.
pub fn leave(op: &Op) -> Result<bool> {
    let Some(dir) = std::env::var_os(ENV).map(PathBuf::from) else { return Ok(false) };
    let note = match op {
        Op::Ask { question } => Note::Ask { question: question.clone() },
        Op::Done { summary, failed } => Note::Done { summary: summary.clone(), failed: *failed },
        _ => return Ok(false),
    };
    write(&dir, &note)?;
    Ok(true)
}

fn write(dir: &Path, note: &Note) -> Result<()> {
    let text = serde_json::to_vec(note)?;
    if text.len() as u64 > MAX_BYTES {
        bail!("{}", tr!("내용이 너무 깁니다 ({0}KB까지)", MAX_BYTES >> 10));
    }
    let name = format!("{:020}-{}", crate::proto::now_ms(), std::process::id());
    let temp = dir.join(format!("{name}.tmp"));
    fs::write(&temp, text)?;
    fs::rename(&temp, dir.join(format!("{name}.json")))?;
    Ok(())
}

/// 남긴 것을 순서대로 읽고 지운다. 샌드박스 안에서 만든 파일이므로 형식이 다르면 버린다.
pub fn take(dir: &Path) -> Vec<Note> {
    let Ok(list) = fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<PathBuf> = list.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "json")).collect();
    files.sort();
    files.truncate(MAX_FILES);
    let read = |p: &PathBuf| {
        let ok = fs::symlink_metadata(p).is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES);
        let note = ok.then(|| serde_json::from_slice(&fs::read(p).ok()?).ok()).flatten();
        let _ = fs::remove_file(p);
        note
    };
    files.iter().filter_map(read).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_reports_pass() {
        let dir = std::env::temp_dir().join(format!("minnow-outbox-{}", std::process::id()));
        reset(&dir).unwrap();
        let (ask, done) = (Note::Ask { question: "가?".into() }, Note::Done { summary: "끝".into(), failed: true });
        write(&dir, &ask).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        write(&dir, &done).unwrap();
        fs::write(dir.join("1.json"), r#"{"stop":{"agent":"a1"}}"#).unwrap();
        fs::write(dir.join("2.json"), vec![b' '; MAX_BYTES as usize + 1]).unwrap();
        fs::create_dir(dir.join("3.json")).unwrap();
        assert_eq!(take(&dir), [ask, done]);
        assert_eq!(take(&dir), []);
        assert!(write(&dir, &Note::Ask { question: "가".repeat(MAX_BYTES as usize) }).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
