//! 터미널 해석부. libghostty-vt를 쓰는 곳은 이 파일뿐이다.
use anyhow::Result;
use ghostty_vt::{
    Event, RenderState, Terminal, TerminalOptions,
    fmt::{Formatter, FormatterOptions},
    kitty::graphics::{ImageFormat, PlacementIterator, RustPngDecoder, set_png_decoder},
    render::{CellIterator, ImageIterator, RowIterator},
    screen::CellWide,
    style::{RgbColor, StyleColor, Underline},
    terminal::{ColorScheme, Mode, Point, PointCoordinate, ScrollViewport},
};
use serde::{Deserialize, Serialize};

/// 이미지 계산에 쓰는 셀 크기(픽셀). Windows Terminal의 Sixel은 셀을 항상 10x20으로 본다.
pub const CELL: (u32, u32) = (10, 20);
/// Kitty 이미지 자리표시자 글자.
pub const PLACEHOLDER: char = '\u{10EEEE}';

pub const BOLD: u8 = 1;
pub const DIM: u8 = 2;
pub const ITALIC: u8 = 4;
pub const UNDERLINE: u8 = 8;
pub const INVERSE: u8 = 16;
pub const STRIKE: u8 = 32;
pub const HIDDEN: u8 = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "TermColor"))]
pub enum Color {
    #[default]
    None,
    Idx(u8),
    Rgb(u8, u8, u8),
}

fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

/// 모양이 같은 이어진 셀들.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Run {
    pub t: String,
    /// 두 칸짜리 글자들.
    #[serde(default, skip_serializing_if = "is_default")]
    #[cfg_attr(feature = "ts", ts(as = "Option<_>", optional))]
    pub wide: bool,
    /// 전체가 한 셀(결합 문자 등). 아니면 글자마다 한 셀이다.
    #[serde(default, skip_serializing_if = "is_default")]
    #[cfg_attr(feature = "ts", ts(as = "Option<_>", optional))]
    pub one: bool,
    #[serde(default, skip_serializing_if = "is_default")]
    #[cfg_attr(feature = "ts", ts(as = "Option<_>", optional))]
    pub fg: Color,
    #[serde(default, skip_serializing_if = "is_default")]
    #[cfg_attr(feature = "ts", ts(as = "Option<_>", optional))]
    pub bg: Color,
    #[serde(default, skip_serializing_if = "is_default")]
    #[cfg_attr(feature = "ts", ts(as = "Option<_>", optional))]
    pub attr: u8,
}

/// 화면에 보이는 이미지 조각. 자리표시자 방식이면 한 줄에 하나씩 나온다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Placed {
    pub id: u32,
    pub generation: u64,
    pub col: i32,
    pub row: i32,
    pub cols: u32,
    pub rows: u32,
    /// 조각 왼쪽 위에서 이미지까지의 거리와 그릴 크기(픽셀).
    pub offset: (u32, u32),
    pub size: (u32, u32),
    /// 원본에서 쓸 부분: x, y, 너비, 높이.
    pub source: (u32, u32, u32, u32),
}

/// 자리표시자가 가리키는 배치. 바깥 터미널이 Kitty 규격이면 그대로 다시 만든다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Virtual {
    pub id: u32,
    pub placement: u32,
    pub generation: u64,
    pub cols: u32,
    pub rows: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Frame {
    pub cols: u16,
    pub lines: Vec<Vec<Run>>,
    pub cursor: Option<(u16, u16)>,
    pub app_cursor: bool,
    pub mouse: bool,
    pub scrolled: usize,
    /// 첫 줄이 지난 출력까지 합쳐 몇 번째 줄인지.
    #[serde(default)]
    pub top: usize,
    pub placed: Vec<Placed>,
    pub virtuals: Vec<Virtual>,
}

pub struct Pixels {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(rename = "TermHistory"))]
pub struct History {
    pub rows: Vec<String>,
    /// 다음 줄로 이어지는 줄.
    pub wrapped: Vec<usize>,
}

#[derive(Default)]
pub struct Output {
    /// PTY로 돌려보낼 질의 응답 (`ESC[6n` 등).
    pub reply: Vec<u8>,
    pub title: Option<String>,
}

pub struct Term {
    inner: Terminal,
    render: RenderState,
    rows: RowIterator,
    cells: CellIterator,
    images: ImageIterator,
    placements: PlacementIterator,
    /// 마지막 출력 뒤로 다시 계산하지 않은 상태면 None.
    dialog: Option<bool>,
}

// SAFETY: 핸들은 스레드에 묶이지 않고, 동시에 쓰지만 않으면 된다. 모두 Term이
// 소유하며 데몬은 상태 잠금 안에서만 Term에 접근한다.
unsafe impl Send for Term {}

/// PNG 해독기는 `write`를 부르는 스레드마다 등록해야 한다. 전역 값도 바꾸므로 잠금 안에서 부른다.
pub fn init_thread() {
    if let Err(e) = set_png_decoder(Some(Box::new(RustPngDecoder::new()))) {
        eprintln!("{}", tr!("PNG 해독기 등록 실패: {0}", e));
    }
}

impl Term {
    pub fn new(rows: u16, cols: u16, scrollback_bytes: usize, image_bytes: u64) -> Result<Self> {
        let mut inner = Terminal::new(TerminalOptions { cols, rows, max_scrollback: scrollback_bytes })?;
        inner.set_kitty_image_storage_limit(image_bytes)?;
        inner.resize(cols, rows, CELL.0, CELL.1)?;
        Ok(Self {
            inner,
            render: RenderState::new()?,
            rows: RowIterator::new()?,
            cells: CellIterator::new()?,
            images: ImageIterator::new()?,
            placements: PlacementIterator::new()?,
            dialog: None,
        })
    }

    /// 프로그램이 물어보면 알려 줄 밝기. 바뀔 때 알려 달라고 한 프로그램에는 보낼 바이트를 돌려준다.
    /// 색은 GUI(`term.js`)와 같아야 한다.
    pub fn set_light(&mut self, light: bool) -> Result<Vec<u8>> {
        let rgb = |v: u32| Some(RgbColor { r: (v >> 16) as u8, g: (v >> 8) as u8, b: v as u8 });
        let (fg, bg, scheme) =
            if light { (0x2e3434, 0xffffff, ColorScheme::Light) } else { (0xffffff, 0x282c34, ColorScheme::Dark) };
        self.inner.set_default_fg_color(rgb(fg))?;
        self.inner.set_default_bg_color(rgb(bg))?;
        self.inner.set_color_scheme(Some(scheme));
        if !self.inner.mode(Mode::COLOR_SCHEME_REPORT)? {
            return Ok(Vec::new());
        }
        let mut buf = [0; 16];
        let n = scheme.encode_report(&mut buf)?;
        Ok(buf[..n].to_vec())
    }

    pub fn write(&mut self, data: &[u8]) -> Output {
        self.inner.vt_write(data);
        self.dialog = None;
        let mut out = Output::default();
        for e in self.inner.events() {
            match e {
                Event::PtyWrite(b) => out.reply.extend(b),
                Event::TitleChanged(t) => out.title = Some(t),
                _ => {}
            }
        }
        out
    }

    pub fn resize(&mut self, rows: u16, cols: u16) {
        self.dialog = None;
        if let Err(e) = self.inner.resize(cols, rows, CELL.0, CELL.1) {
            eprintln!("{}", tr!("화면 크기 변경 실패: {0}", e));
        }
    }

    /// 양수면 위로 올린다.
    pub fn scroll(&mut self, delta: i32) {
        self.inner.scroll_viewport(ScrollViewport::Delta(-(delta as isize)));
    }

    pub fn scroll_to_bottom(&mut self) {
        self.inner.scroll_viewport(ScrollViewport::Bottom);
    }

    /// 이 줄이 화면 맨 위에 오게 한다.
    pub fn scroll_to(&mut self, row: usize) {
        self.inner.scroll_viewport(ScrollViewport::Row(row));
    }

    /// 지난 출력까지 모든 줄.
    pub fn history(&self) -> Result<History> {
        let text = Formatter::new(&self.inner, FormatterOptions::new().with_trim(true))?.format_alloc()?;
        let rows: Vec<String> = String::from_utf8_lossy(&text).split('\n').map(|l| l.trim_end().replace(PLACEHOLDER, " ")).collect();
        let mut wrapped = Vec::new();
        for y in 0..rows.len().min(self.inner.total_rows()?) {
            if self.inner.grid_ref(Point::Screen(PointCoordinate { x: 0, y: y as u32 }))?.row()?.is_wrapped()? {
                wrapped.push(y);
            }
        }
        Ok(History { rows, wrapped })
    }

    pub fn bracketed_paste(&self) -> bool {
        self.inner.mode(Mode::BRACKETED_PASTE).unwrap_or(false)
    }

    /// 화면의 글자. 줄 끝 공백과 아래쪽 빈 줄은 뺀다.
    pub fn text(&mut self) -> Vec<String> {
        let mut lines: Vec<String> = self
            .frame()
            .lines
            .iter()
            .map(|runs| runs.iter().map(|r| if r.t.starts_with(PLACEHOLDER) { " " } else { &r.t }).collect::<String>().trim_end().to_string())
            .collect();
        while lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        lines
    }

    /// 화면 맨 아래에 선택 창이 떠 있는지.
    pub fn dialog(&mut self) -> bool {
        if let Some(d) = self.dialog {
            return d;
        }
        let lines = self.text();
        let d = lines.iter().rev().filter(|l| !l.is_empty()).take(3).any(|l| l.to_lowercase().contains("esc to cancel"));
        self.dialog = Some(d);
        d
    }

    pub fn frame(&mut self) -> Frame {
        self.try_frame().unwrap_or_else(|e| {
            eprintln!("{}", tr!("화면을 읽지 못함: {0}", format!("{:#}", e)));
            Frame::default()
        })
    }

    fn try_frame(&mut self) -> Result<Frame> {
        let scrollbar = self.inner.scrollbar()?;
        let mut frame = Frame {
            cols: self.inner.cols()?,
            app_cursor: self.inner.mode(Mode::DECCKM)?,
            mouse: self.inner.is_mouse_tracking()?,
            scrolled: (scrollbar.total.saturating_sub(scrollbar.len).saturating_sub(scrollbar.offset)) as usize,
            top: scrollbar.offset as usize,
            ..Default::default()
        };
        let snap = self.render.update(&self.inner)?;
        if snap.cursor_visible()? {
            frame.cursor = snap.cursor_viewport()?.map(|c| (c.x, c.y));
        }
        let mut text = String::new();
        let mut rows = self.rows.update(&snap)?;
        while let Some(row) = rows.next() {
            let mut line: Vec<Run> = Vec::new();
            let mut cells = self.cells.update(row)?;
            while let Some(cell) = cells.next() {
                let raw = cell.raw_cell()?;
                let wide = match raw.wide()? {
                    CellWide::SpacerTail => continue,
                    w => w == CellWide::Wide,
                };
                text.clear();
                if raw.has_text()? {
                    cell.graphemes_utf8(&mut text)?;
                }
                if text.is_empty() {
                    text.push(' ');
                }
                let (mut fg, mut bg, mut attr) = (Color::None, Color::None, 0);
                if raw.has_styling()? {
                    let s = cell.style()?;
                    (fg, bg) = (color(s.fg_color), color(s.bg_color));
                    for (on, bit) in [
                        (s.bold, BOLD),
                        (s.faint, DIM),
                        (s.italic, ITALIC),
                        (s.underline != Underline::None, UNDERLINE),
                        (s.inverse, INVERSE),
                        (s.strikethrough, STRIKE),
                        (s.invisible, HIDDEN),
                    ] {
                        attr |= if on { bit } else { 0 };
                    }
                } else if let Some(c) = cell.bg_color()? {
                    // 배경색만 있는 셀은 스타일 없이 색만 따로 들고 있다.
                    bg = Color::Rgb(c.r, c.g, c.b);
                }
                let one = text.chars().nth(1).is_some();
                match line.last_mut() {
                    Some(r) if !one && !r.one && (r.wide, r.fg, r.bg, r.attr) == (wide, fg, bg, attr) => {
                        r.t.push_str(&text);
                    }
                    _ => line.push(Run { t: text.clone(), wide, one, fg, bg, attr }),
                }
            }
            frame.lines.push(line);
        }
        let mut images = self.images.update(&snap)?;
        while let Some(p) = images.next() {
            let p = p?;
            frame.placed.push(Placed {
                id: p.image_id,
                generation: p.image_generation,
                col: p.viewport_col,
                row: p.viewport_row,
                cols: p.grid_cols,
                rows: p.grid_rows,
                offset: (p.cell_offset_x, p.cell_offset_y),
                size: (p.pixel_width, p.pixel_height),
                source: (p.source_x, p.source_y, p.source_width, p.source_height),
            });
        }
        snap.clean()?;
        if !frame.placed.is_empty() {
            let graphics = self.inner.kitty_graphics()?;
            let mut it = self.placements.update(&graphics)?;
            while let Some(p) = it.next() {
                let id = p.image_id()?;
                let shown = frame.placed.iter().find(|x| x.id == id);
                if let (true, Some(shown)) = (p.is_virtual()?, shown) {
                    frame.virtuals.push(Virtual {
                        id,
                        placement: p.placement_id()?,
                        generation: shown.generation,
                        cols: p.columns()?,
                        rows: p.rows()?,
                    });
                }
            }
        }
        Ok(frame)
    }

    pub fn image(&self, id: u32) -> Option<Pixels> {
        let image = self.inner.kitty_graphics().ok()?.image(id)?;
        let (width, height) = (image.width().ok()?, image.height().ok()?);
        let data = image.data().ok()?;
        let rgba: Vec<u8> = match image.format().ok()? {
            ImageFormat::Rgba => data.to_vec(),
            ImageFormat::Rgb => data.as_chunks::<3>().0.iter().flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
            ImageFormat::Gray => data.iter().flat_map(|g| [*g, *g, *g, 255]).collect(),
            ImageFormat::GrayAlpha => data.as_chunks::<2>().0.iter().flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
            _ => return None,
        };
        (rgba.len() == width as usize * height as usize * 4 && !rgba.is_empty())
            .then_some(Pixels { width, height, rgba })
    }
}

fn color(c: StyleColor) -> Color {
    match c {
        StyleColor::None => Color::None,
        StyleColor::Palette(i) => Color::Idx(i.0),
        StyleColor::Rgb(c) => Color::Rgb(c.r, c.g, c.b),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_theme() {
        let mut t = Term::new(5, 20, 1000, 0).unwrap();
        let ask = b"\x1b]11;?\x1b\\";
        assert!(t.set_light(false).unwrap().is_empty()); // 알려 달라고 하지 않았다.
        assert!(String::from_utf8(t.write(ask).reply).unwrap().contains("rgb:2828/2c2c/3434"));
        t.write(b"\x1b[?2031h");
        assert_eq!(t.set_light(true).unwrap(), b"\x1b[?997;2n");
        assert!(String::from_utf8(t.write(ask).reply).unwrap().contains("rgb:ffff/ffff/ffff"));
        assert_eq!(t.write(b"\x1b[?996n").reply, b"\x1b[?997;2n");
        // 바꿔도 색을 정하지 않은 글자는 그대로 기본색이다.
        t.write(b"a");
        assert_eq!(t.frame().lines[0][0].fg, Color::None);
    }

    fn term() -> Term {
        init_thread();
        Term::new(6, 40, 100_000, 1_000_000).unwrap()
    }

    #[test]
    fn text_style_and_width() {
        let mut t = term();
        t.write("a한\x1b[1;31mb\x1b[0m e\u{301}".as_bytes());
        let f = t.frame();
        let runs: Vec<_> = f.lines[0].iter().map(|r| (r.t.trim_end(), r.wide, r.one, r.attr, r.fg)).collect();
        assert_eq!(runs[0], ("a", false, false, 0, Color::None));
        assert_eq!(runs[1], ("한", true, false, 0, Color::None));
        assert_eq!(runs[2], ("b", false, false, BOLD, Color::Idx(1)));
        assert!(runs[4].2 && runs[4].0.chars().count() == 2);
        assert_eq!(f.cursor, Some((6, 0)));
    }

    #[test]
    fn answers_and_title() {
        let mut t = term();
        let o = t.write(b"\x1b[6n\x1b]0;\xe2\x9c\xb3 x\x07");
        assert_eq!(o.reply, b"\x1b[1;1R");
        assert_eq!(o.title.as_deref(), Some("✳ x"));
        // 조각으로 나뉘어 와도 답한다.
        assert!(t.write(b"\x1b[6").reply.is_empty());
        assert_eq!(t.write(b"n").reply, b"\x1b[1;1R");
    }

    #[test]
    fn dialog_only_at_bottom() {
        let mut t = term();
        t.write(b"esc to cancel\r\na\r\nb\r\nc\r\n> ");
        assert!(!t.dialog());
        t.write(b"\r\nenter to confirm - Esc to cancel");
        assert!(t.dialog());
    }

    #[test]
    fn scrollback() {
        let mut t = term();
        for i in 0..20 {
            t.write(format!("{i}\r\n").as_bytes());
        }
        t.scroll(3);
        assert_eq!(t.frame().scrolled, 3);
        t.scroll_to_bottom();
        assert_eq!(t.frame().scrolled, 0);
    }

    #[test]
    fn history_rows() {
        let mut t = term();
        t.write("\r\n\r\n첫 줄\r\n".as_bytes());
        t.write(format!("{}끝\r\n", "가나다라마".repeat(5)).as_bytes());
        for i in 0..20 {
            t.write(format!("n{i}\r\n").as_bytes());
        }
        let h = t.history().unwrap();
        assert_eq!((h.rows[0].as_str(), h.rows[2].as_str(), h.rows[4].as_str(), &h.wrapped[..]), ("", "첫 줄", "가나다라마끝", &[3][..]));
        let at = h.rows.iter().position(|r| r == "n7").unwrap();
        t.scroll_to(at);
        let f = t.frame();
        assert_eq!((f.top, f.lines[0][0].t.trim_end()), (at, "n7"));
        // 화면의 줄과 지난 출력의 줄 번호가 같다.
        t.scroll_to_bottom();
        let (top, text) = (t.frame().top, t.text());
        assert_eq!(h.rows[top], text[0]);
    }

    #[test]
    fn images() {
        let mut t = term();
        // 2x1 RGB, 2x1칸 자리표시자. 색 7이 이미지 번호다.
        t.write(b"\x1b_Ga=T,U=1,q=2,f=24,s=2,v=1,i=7,c=2,r=1;/wAAAP8A\x1b\\");
        t.write("\x1b[38;5;7m\u{10EEEE}\u{305}\u{305}\u{10EEEE}\u{305}\u{30D}".as_bytes());
        let f = t.frame();
        assert_eq!((f.placed.len(), f.virtuals.len()), (1, 1), "{f:?}");
        assert_eq!((f.virtuals[0].cols, f.virtuals[0].rows), (2, 1));
        let p = t.image(7).unwrap();
        assert_eq!((p.width, p.height, &p.rgba[..]), (2, 1, &[255, 0, 0, 255, 0, 255, 0, 255][..]));

        let mut off = Term::new(6, 40, 0, 0).unwrap();
        off.write(b"\x1b_Ga=T,f=24,s=2,v=1,i=7;/wAAAP8A\x1b\\");
        assert!(off.image(7).is_none() && off.frame().placed.is_empty());
    }
}
