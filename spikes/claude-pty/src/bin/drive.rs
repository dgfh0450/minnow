//! 다른 TUI를 PTY 안에서 조작하고 화면을 글로 찍는다.
//! 사용법: drive <실행 파일> <단계>...   단계: wait:<ms> | screen | shot:<파일>(셀마다 한 줄) | 그 밖은 입력(\e \r \n \xNN)
use std::{env, io::{Read, Write}, sync::{Arc, Mutex}, thread::sleep, time::Duration};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};

fn unescape(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c != '\\' { out.push(c); continue; }
        match it.next() {
            Some('e') => out.push('\x1b'),
            Some('r') => out.push('\r'),
            Some('n') => out.push('\n'),
            Some('x') => {
                let h: String = it.by_ref().take(2).collect();
                out.push(u8::from_str_radix(&h, 16).unwrap() as char);
            }
            _ => out.push('\\'),
        }
    }
    out
}

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    // DRIVE_SIZE=50x200 (행x열)
    let size = env::var("DRIVE_SIZE").unwrap_or("34x120".into());
    let (r, c) = size.split_once('x').unwrap();
    let (rows, cols): (u16, u16) = (r.parse()?, c.parse()?);
    let pair = native_pty_system().openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })?;
    let mut cmd = CommandBuilder::new(&args[0]);
    cmd.cwd(env::current_dir()?);
    let mut child = pair.slave.spawn_command(cmd)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader()?;
    let writer = Arc::new(Mutex::new(pair.master.take_writer()?));
    let parser = Arc::new(Mutex::new(vt100::Parser::new(rows.try_into()?, cols.try_into()?, 0)));
    let (w, p) = (writer.clone(), parser.clone());
    let mut raw = env::var_os("DRIVE_RAW").map(|p| std::fs::File::create(p).unwrap());
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            if let Some(f) = &mut raw { let _ = f.write_all(&buf[..n]); }
            p.lock().unwrap().process(&buf[..n]);
            if buf[..n].windows(4).any(|x| x == b"\x1b[6n") {
                let _ = w.lock().unwrap().write_all(b"\x1b[1;1R");
            }
        }
    });
    for step in &args[1..] {
        if let Some(ms) = step.strip_prefix("wait:") {
            sleep(Duration::from_millis(ms.parse()?));
        } else if let Some(file) = step.strip_prefix("shot:") {
            let p = parser.lock().unwrap();
            let mut out = format!("{rows} {cols}\n");
            for (y, x) in (0..rows).flat_map(|y| (0..cols).map(move |x| (y, x))) {
                if let Some(c) = p.screen().cell(y, x).filter(|c| !c.is_wide_continuation()) {
                    out += &format!("{y}\t{x}\t{}\t{:?}\t{:?}\t{}{}{}\n", c.contents(), c.fgcolor(), c.bgcolor(), c.bold() as u8, c.inverse() as u8, c.is_wide() as u8);
                }
            }
            std::fs::write(file, out)?;
        } else if step == "screen" {
            let p = parser.lock().unwrap();
            println!("┌ 커서 {:?}", p.screen().cursor_position());
            for r in p.screen().rows(0, cols) { println!("│{}", r.trim_end()); }
            println!("└");
        } else {
            writer.lock().unwrap().write_all(unescape(step).as_bytes())?;
        }
    }
    sleep(Duration::from_millis(500));
    println!("종료 상태: {:?}", child.try_wait()?);
    let _ = child.kill();
    Ok(())
}
