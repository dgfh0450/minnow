//! 1단계 검증: Kitty 이미지가 PTY(ConPTY)를 지나 libghostty-vt까지 오는가.
use std::{env, io::{Read, Write}, sync::mpsc, thread::sleep, time::{Duration, Instant}};
use ghostty_vt::{Event, Terminal, TerminalOptions, kitty::graphics::{RustPngDecoder, set_png_decoder}, render::{ImageIterator, RenderState}};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};

/// 4x2 RGB 이미지. 큰 이미지는 4096바이트 조각으로 나눠 보낸다.
fn emit() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Console::*;
        let h = GetStdHandle(STD_OUTPUT_HANDLE);
        let mut m = 0;
        GetConsoleMode(h, &mut m);
        SetConsoleMode(h, m | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
    }
    let mut o = std::io::stdout();
    let _ = o.write_all(b"before\r\n\x1b[>0q\x1b_Ga=q,i=9,s=1,v=1,f=24;AAAA\x1b\\");
    let _ = o.write_all(b"\x1b_Ga=T,f=24,s=4,v=2,i=7,c=10,r=3,q=2;/wAA/wAA/wAA/wAAAP8AAP8AAP8AAP8A\x1b\\");
    let _ = o.write_all(b"\r\nafter\r\n");
    let big = "A".repeat(4096);
    let _ = write!(o, "\x1b_Ga=T,f=24,s=64,v=64,i=8,m=1,q=2;{big}\x1b\\");
    for i in 0..3 {
        let _ = write!(o, "\x1b_Gm={};{big}\x1b\\", u8::from(i < 2));
    }
    let _ = o.flush();
    sleep(Duration::from_millis(1500));
}

fn main() -> anyhow::Result<()> {
    if env::args().nth(1).as_deref() == Some("emit") {
        emit();
        return Ok(());
    }
    set_png_decoder(Some(Box::new(RustPngDecoder::new())))?;
    let mut t = Terminal::new(TerminalOptions { cols: 80, rows: 24, max_scrollback: 1_000_000 })?;
    t.resize(80, 24, 8, 16)?;
    let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })?;
    let mut cmd = CommandBuilder::new(env::current_exe()?);
    cmd.arg("emit");
    let _child = pair.slave.spawn_command(cmd)?;
    let mut r = pair.master.try_clone_reader()?;
    let mut w = pair.master.take_writer()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut b = [0u8; 8192];
        while let Ok(n @ 1..) = r.read(&mut b) {
            let _ = tx.send(b[..n].to_vec());
        }
    });
    let end = Instant::now() + Duration::from_millis(1800);
    let mut raw = Vec::new();
    while let Ok(b) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
        t.vt_write(&b);
        raw.extend(b);
        for e in t.events() {
            if let Event::PtyWrite(p) = e {
                println!("응답: {:?}", String::from_utf8_lossy(&p));
                w.write_all(&p)?;
            }
        }
    }
    println!("APC G 조각 {}개, 전체 {}바이트", raw.windows(3).filter(|x| x == b"\x1b_G").count(), raw.len());
    let mut rs = RenderState::new()?;
    let snap = rs.update(&t)?;
    let mut it = ImageIterator::new()?;
    let mut it = it.update(&snap)?;
    while let Some(p) = it.next() {
        let p = p?;
        let g = t.kitty_graphics()?;
        let len = g.image(p.image_id).map(|i| i.data().map(|d| d.len()));
        println!("이미지 {} 위치 {},{} 칸 {}x{} 데이터 {len:?}", p.image_id, p.viewport_col, p.viewport_row, p.grid_cols, p.grid_rows);
    }
    Ok(())
}
