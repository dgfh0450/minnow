//! Windows에서는 새 ConPTY를 실행 파일 옆에 복사한다 (vendor/conpty/README.md).
use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=vendor/conpty");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("aarch64") { "arm64" } else { "x64" };
    // OUT_DIR = <target>/<profile>/build/... (그 아래 구조는 Cargo 버전마다 다르다)
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let build = out.ancestors().find(|p| p.file_name().is_some_and(|n| n == "build")).unwrap();
    let profile = build.parent().unwrap();
    for file in ["conpty.dll", "OpenConsole.exe"] {
        let from = PathBuf::from("vendor/conpty").join(arch).join(file);
        let to = profile.join(file);
        if fs::read(&from).ok() != fs::read(&to).ok() {
            fs::copy(&from, &to).unwrap_or_else(|e| panic!("{} 복사 실패: {e}", to.display()));
        }
    }
}
