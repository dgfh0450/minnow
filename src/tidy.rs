//! 저장할 때 자동 정리. 프로젝트에 이미 있는 도구만 쓰고, 파일이 아니라 글을 주고받는다.
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

use anyhow::{Context, Result, bail};

use crate::{platform, workspace};

const LIMIT: Duration = Duration::from_secs(10);
const PRETTIER: [&str; 24] = [
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "json", "jsonc", "json5", "css", "scss", "less", "html", "vue", "md", "mdx", "yaml",
    "yml", "graphql", "gql", "hbs", "handlebars",
];

#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Tidied {
    pub tool: &'static str,
    pub text: String,
}

/// 쓸 도구가 없으면 None. `root`는 worktree의 맨 위 폴더이며 그 바깥은 보지 않는다.
pub fn tidy(root: &Path, path: &Path, text: &str) -> Result<Option<Tidied>> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let up = || path.ancestors().skip(1).take_while(|d| d.starts_with(root));
    let (tool, mut cmd) = if ext == "rs" {
        let mut cmd = Command::new(platform::find_program("rustfmt"));
        cmd.args(["--emit", "stdout", "--edition", &edition(up())]).current_dir(path.parent().context(t!("잘못된 경로"))?);
        ("rustfmt", cmd)
    } else if let (true, Some((dir, bin))) = (PRETTIER.contains(&ext.as_str()), up().find_map(prettier)) {
        let mut cmd = Command::new(platform::find_program("node"));
        cmd.arg(bin).arg("--stdin-filepath").arg(path).current_dir(dir);
        ("Prettier", cmd)
    } else {
        return Ok(None);
    };
    workspace::clean_env(&mut cmd);
    cmd.env_remove("FORCE_COLOR").env("NO_COLOR", "1");
    platform::quiet(&mut cmd);
    let out = workspace::output_fed(cmd, Some(text.into()), LIMIT).with_context(|| tr!("{0} 실행 실패", tool))?;
    let out = String::from_utf8(out).context(t!("UTF-8이 아닌 결과"))?;
    if out.trim().is_empty() && !text.trim().is_empty() {
        bail!("{}", tr!("{0}가 빈 결과를 돌려줌", tool));
    }
    Ok(Some(Tidied { tool, text: out }))
}

/// 이 폴더에 설치된 Prettier의 실행 파일.
fn prettier(dir: &Path) -> Option<(PathBuf, PathBuf)> {
    let home = dir.join("node_modules/prettier");
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(home.join("package.json")).ok()?).ok()?;
    let bin = v["bin"].as_str().or(v["bin"]["prettier"].as_str())?;
    Some((dir.to_path_buf(), home.join(bin)))
}

/// 가까운 Cargo.toml의 edition. 워크스페이스 값을 물려받으면 위로 더 찾는다.
fn edition<'a>(dirs: impl Iterator<Item = &'a Path>) -> String {
    for d in dirs {
        let Ok(text) = std::fs::read_to_string(d.join("Cargo.toml")) else { continue };
        let found = text.lines().filter_map(|l| l.trim().strip_prefix("edition")?.trim_start().strip_prefix('=')).next();
        if let Some(y) = found.and_then(|v| v.trim().trim_start_matches('"').get(..4)).filter(|y| y.bytes().all(|b| b.is_ascii_digit())) {
            return y.into();
        }
    }
    "2021".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rust_files() {
        let dir = std::env::temp_dir().join(format!("minnow-tidy-{}-{}", std::process::id(), crate::proto::now_ms()));
        std::fs::create_dir_all(dir.join("a/src")).unwrap();
        std::fs::write(dir.join("Cargo.toml"), "[workspace.package]\nedition = \"2024\"\n").unwrap();
        std::fs::write(dir.join("a/Cargo.toml"), "[package]\nedition.workspace = true\n").unwrap();
        let file = dir.join("a/src/x.rs");
        assert_eq!(edition(file.ancestors().skip(1)), "2024");
        let t = tidy(&dir, &file, "fn  main( ){let 가=1;}").unwrap().unwrap();
        assert_eq!((t.tool, t.text.replace("\r\n", "\n").as_str()), ("rustfmt", "fn main() {\n    let 가 = 1;\n}\n"));
        assert!(tidy(&dir, &file, "fn main( {").is_err());
        // Prettier가 설치되지 않은 프로젝트와 모르는 파일은 건드리지 않는다.
        assert!(tidy(&dir, &dir.join("a.ts"), "a").unwrap().is_none());
        assert!(tidy(&dir, &dir.join("a.bin"), "a").unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
