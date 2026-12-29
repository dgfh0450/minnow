//! 바깥 터미널에 이미지를 그리는 명령 만들기: Ghostty는 Kitty, Windows Terminal은 Sixel.
use base64::{Engine, engine::general_purpose::STANDARD};

use crate::term::{CELL, Pixels, Placed, Virtual};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Protocol {
    Off,
    Kitty,
    Sixel,
}

impl Protocol {
    /// `MINNOW_IMAGES=kitty|sixel|off`가 우선한다.
    pub fn detect() -> Self {
        let var = |k| std::env::var(k).unwrap_or_default();
        match var("MINNOW_IMAGES").as_str() {
            "kitty" => return Self::Kitty,
            "sixel" => return Self::Sixel,
            "off" => return Self::Off,
            _ => {}
        }
        let ghostty = var("TERM_PROGRAM").eq_ignore_ascii_case("ghostty") || var("TERM").contains("ghostty");
        if ghostty || var("TERM") == "xterm-kitty" {
            Self::Kitty
        } else if !var("WT_SESSION").is_empty() {
            Self::Sixel
        } else {
            Self::Off
        }
    }
}

/// 이미지를 보내고 자리표시자용 배치를 만든다. 자리표시자 글자는 화면 셀로 따로 그린다.
pub fn kitty(v: &Virtual, p: &Pixels) -> String {
    let data = STANDARD.encode(&p.rgba);
    let mut out = String::with_capacity(data.len() + 256);
    let mut rest = data.as_str();
    let mut head =
        format!("a=T,U=1,q=2,f=32,s={},v={},i={},p={},c={},r={},", p.width, p.height, v.id, v.placement, v.cols, v.rows);
    loop {
        let (now, later) = rest.split_at(rest.len().min(4096));
        out += &format!("\x1b_G{head}m={};{now}\x1b\\", u8::from(!later.is_empty()));
        if later.is_empty() {
            return out;
        }
        head.clear();
        rest = later;
    }
}

pub fn kitty_delete(id: u32) -> String {
    format!("\x1b_Ga=d,d=I,q=2,i={id}\x1b\\")
}

/// 조각을 Sixel로 바꾼다. 보이는 칸 (x0, y0)..(x1, y1)만 그린다 (조각 기준 칸 번호).
pub fn sixel(p: &Placed, image: &Pixels, (x0, y0): (u32, u32), (x1, y1): (u32, u32)) -> String {
    let (w, h) = ((x1 - x0) * CELL.0, (y1 - y0) * CELL.1);
    // 6x6x6 색으로 줄인다. 투명한 점은 None.
    let color = |x: u32, y: u32| -> Option<u8> {
        let (x, y) = (x + x0 * CELL.0, y + y0 * CELL.1);
        let (dx, dy) = (x.checked_sub(p.offset.0)?, y.checked_sub(p.offset.1)?);
        if dx >= p.size.0 || dy >= p.size.1 {
            return None;
        }
        let scale = |d: u32, size: u32, start: u32, len: u32| start + (u64::from(d) * u64::from(len) / u64::from(size)) as u32;
        let sx = scale(dx, p.size.0, p.source.0, p.source.2).min(image.width - 1);
        let sy = scale(dy, p.size.1, p.source.1, p.source.3).min(image.height - 1);
        let at = (sy as usize * image.width as usize + sx as usize) * 4;
        let px = &image.rgba[at..at + 4];
        // 경계가 뭉치지 않게 점마다 조금씩 다르게 반올림한다.
        const BAYER: [[u32; 4]; 4] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
        let bias = BAYER[(y % 4) as usize][(x % 4) as usize] * 16 + 8;
        let q = |v: u8| ((u32::from(v) * 5 + bias) / 256).min(5) as u8;
        (px[3] >= 128).then(|| q(px[0]) * 36 + q(px[1]) * 6 + q(px[2]))
    };
    // P2=1: 안 그린 점은 그대로 둔다.
    let mut out = format!("\x1bP0;1;0q\"1;1;{w};{h}");
    let mut defined = [false; 216];
    for top in (0..h).step_by(6) {
        let mut bands: Vec<(u8, Vec<u8>)> = Vec::new();
        for y in top..(top + 6).min(h) {
            for x in 0..w {
                let Some(c) = color(x, y) else { continue };
                let i = bands.iter().position(|b| b.0 == c).unwrap_or_else(|| {
                    bands.push((c, vec![0; w as usize]));
                    bands.len() - 1
                });
                bands[i].1[x as usize] |= 1 << (y - top);
            }
        }
        for (c, bits) in bands {
            if !std::mem::replace(&mut defined[c as usize], true) {
                out += &format!("#{c};2;{};{};{}", c / 36 * 20, c / 6 % 6 * 20, c % 6 * 20);
            }
            out += &format!("#{c}");
            for run in bits.chunk_by(|a, b| a == b) {
                let ch = (run[0] + 63) as char;
                if run.len() > 3 {
                    out += &format!("!{}{ch}", run.len());
                } else {
                    out.extend(std::iter::repeat_n(ch, run.len()));
                }
            }
            out.push('$');
        }
        out.push('-');
    }
    out + "\x1b\\"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kitty_chunks() {
        let v = Virtual { id: 5, placement: 1, generation: 1, cols: 2, rows: 1 };
        let p = Pixels { width: 40, height: 40, rgba: vec![0; 6400] };
        let s = kitty(&v, &p);
        assert!(s.starts_with("\x1b_Ga=T,U=1,q=2,f=32,s=40,v=40,i=5,p=1,c=2,r=1,m=1;"));
        assert_eq!(s.matches("\x1b_G").count(), 3);
        assert!(s.contains("\x1b_Gm=0;"));
    }

    #[test]
    fn sixel_solid_cell() {
        let p = Placed { id: 1, generation: 1, col: 0, row: 0, cols: 1, rows: 1, offset: (0, 0), size: CELL, source: (0, 0, 1, 1) };
        let s = sixel(&p, &Pixels { width: 1, height: 1, rgba: vec![255, 0, 0, 255] }, (0, 0), (1, 1));
        assert!(s.starts_with("\x1bP0;1;0q\"1;1;10;20#180;2;100;0;0#180!10~$-"), "{s:?}");
        assert!(s.ends_with("!10B$-\x1b\\")); // 마지막 띠는 2줄만
        let clear = sixel(&p, &Pixels { width: 1, height: 1, rgba: vec![255, 0, 0, 0] }, (0, 0), (1, 1));
        assert!(!clear.contains('#'));
    }
}
