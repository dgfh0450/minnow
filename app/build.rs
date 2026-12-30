use std::{path::Path, process::Command};

/// 창 코드(`web/*.ts`)를 검사하고 `ui/js`로 바꾼다. 형식이 하나라도 맞지 않으면 빌드하지 않는다.
fn main() {
    for path in ["web", "../package.json", "../package-lock.json"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let tsc = root.join("node_modules/typescript/bin/tsc");
    assert!(tsc.exists(), "\n\nTypeScript is not installed. Install Node 26 and run `npm ci` in the repository root.\n");
    let out = Command::new("node").arg(&tsc).args(["-p", "app/web"]).current_dir(root).output();
    let out = out.expect("Node 26 is required to build the window code");
    assert!(out.status.success(), "\n\n{}{}\n", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    tauri_build::build();
}
