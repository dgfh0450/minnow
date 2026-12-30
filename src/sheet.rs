//! 스프레드시트를 읽어 표로 보여 준다. 고치지 않는다.

use std::{collections::BTreeMap, fs::File, io::BufReader, path::Path};

use anyhow::{Context, Result, anyhow, bail};
use calamine::{Data, Reader, SheetVisible, Sheets, open_workbook_auto};

pub const MAX_BYTES: u64 = 30 * 1024 * 1024;
/// 작은 파일이 풀면서 메모리를 다 쓰지 않게 한다.
const MAX_UNPACKED: u64 = 400 * 1024 * 1024;
const MAX_ROWS: u32 = 20_000;
const MAX_COLS: u32 = 256;
const MAX_CELLS: usize = 400_000;

#[derive(Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Sheet {
    pub names: Vec<Name>,
    /// 읽은 시트의 번호.
    pub at: usize,
    /// 빈 줄도 자리를 차지한다. 줄마다 마지막 값까지만 들어 있다.
    pub rows: Vec<Vec<String>>,
    /// 너무 커서 앞부분만 읽었는지.
    pub cut: bool,
}

#[derive(Debug, PartialEq, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(rename = "SheetName"))]
pub struct Name {
    pub name: String,
    pub hidden: bool,
}

pub fn is_sheet(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["xlsx", "xlsm", "xlsb", "xls", "ods"].contains(&e.to_ascii_lowercase().as_str()))
}

/// `at`이 None이면 숨기지 않은 첫 시트.
pub fn read(path: &Path, at: Option<usize>) -> Result<Sheet> {
    if !is_sheet(path) {
        bail!("{}", t!("스프레드시트가 아님"));
    }
    if path.metadata().context(t!("파일을 열지 못함"))?.len() > MAX_BYTES {
        bail!("{}", t!("파일이 너무 큼"));
    }
    if let Ok(mut z) = zip::ZipArchive::new(BufReader::new(File::open(path)?)) {
        let total: u64 = (0..z.len()).filter_map(|i| z.by_index_raw(i).ok().map(|f| f.size())).sum();
        if total > MAX_UNPACKED {
            bail!("{}", t!("압축을 풀면 너무 커서 열지 않음"));
        }
    }
    let mut book = open_workbook_auto(path).map_err(|e| anyhow!("{}", tr!("읽지 못함. 암호가 걸렸거나 손상된 파일일 수 있습니다: {0}", e)))?;
    let names: Vec<Name> = book.sheets_metadata().iter().map(|s| Name { name: s.name.clone(), hidden: s.visible != SheetVisible::Visible }).collect();
    let at = at.or_else(|| names.iter().position(|n| !n.hidden)).unwrap_or(0);
    let name = names.get(at).context(t!("시트가 없음"))?.name.clone();
    let mut t = Table::default();
    // 떨어진 칸 두 개만 있어도 전체 범위를 만들지 않도록, 되는 형식은 칸을 하나씩 읽는다.
    macro_rules! cells {
        ($b:expr) => {{
            let mut r = $b.worksheet_cells_reader(&name)?;
            while let Some(c) = r.next_cell()? {
                let (row, col) = c.get_position();
                if !t.put(row, col, &Data::from(c.get_value().clone())) {
                    break;
                }
            }
        }};
    }
    match &mut book {
        Sheets::Xlsx(b) => cells!(b),
        Sheets::Xlsb(b) => cells!(b),
        _ => {
            let range = book.worksheet_range(&name)?;
            let (top, left) = range.start().unwrap_or_default();
            for (r, row) in range.rows().enumerate() {
                if !row.iter().enumerate().all(|(c, v)| t.put(top + r as u32, left + c as u32, v)) {
                    break;
                }
            }
        }
    }
    let mut rows = Vec::new();
    for (r, cells) in t.rows {
        rows.resize(r as usize, Vec::new());
        let mut line: Vec<String> = Vec::new();
        for (c, v) in cells {
            line.resize(c as usize, String::new());
            line.push(v);
        }
        rows.push(line);
    }
    Ok(Sheet { names, at, rows, cut: t.cut })
}

#[derive(Default)]
struct Table {
    rows: BTreeMap<u32, BTreeMap<u32, String>>,
    count: usize,
    cut: bool,
}

impl Table {
    /// 더 읽지 않아도 되면 false.
    fn put(&mut self, row: u32, col: u32, v: &Data) -> bool {
        let text = show(v);
        if text.is_empty() {
            return true;
        }
        if row >= MAX_ROWS || self.count >= MAX_CELLS {
            self.cut = true;
            return false;
        }
        if col >= MAX_COLS {
            self.cut = true;
            return true;
        }
        self.count += 1;
        self.rows.entry(row).or_default().insert(col, text);
        true
    }
}

fn show(v: &Data) -> String {
    match v {
        // 엑셀처럼 15자리까지만 보여 0.30000000000000004가 나오지 않게 한다.
        Data::Float(f) => match format!("{f:.14e}").parse::<f64>() {
            Ok(n) if n != 0.0 && !(1e-6..1e15).contains(&n.abs()) => format!("{n:e}"),
            Ok(n) => n.to_string(),
            Err(_) => f.to_string(),
        },
        Data::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Data::DateTime(d) if d.is_duration() => {
            let s = (d.as_f64() * 86400.0).round() as i64;
            format!("{}{}:{:02}:{:02}", if s < 0 { "-" } else { "" }, s.abs() / 3600, s.abs() / 60 % 60, s.abs() % 60)
        }
        Data::DateTime(d) => {
            let (y, mo, da, h, mi, s, _) = d.to_ymd_hms_milli();
            let time = format!("{h:02}:{mi:02}:{s:02}");
            match (d.as_f64() < 1.0, time.as_str()) {
                (true, _) => time,
                (_, "00:00:00") => format!("{y}-{mo:02}-{da:02}"),
                _ => format!("{y}-{mo:02}-{da:02} {time}"),
            }
        }
        Data::Error(e) => e.to_string(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn numbers() {
        assert_eq!(show(&Data::Float(0.1 + 0.2)), "0.3");
        assert_eq!(show(&Data::Float(1234567.0)), "1234567");
        assert_eq!(show(&Data::Float(1.5e20)), "1.5e20");
        assert_eq!(show(&Data::Float(-0.25)), "-0.25");
        assert_eq!(show(&Data::Float(0.0)), "0");
    }

    #[test]
    fn reads_far_cells_without_filling_between() {
        let path = std::env::temp_dir().join(format!("minnow-sheet-{}.xlsx", std::process::id()));
        let mut z = zip::ZipWriter::new(File::create(&path).unwrap());
        let ns = "xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";
        let rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
        for (name, text) in [
            ("_rels/.rels", format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"r0\" Type=\"{}\" Target=\"xl/workbook.xml\"/></Relationships>", rel.replace("worksheet", "officeDocument"))),
            ("xl/workbook.xml", format!("<workbook {ns}><sheets><sheet name=\"숨김\" sheetId=\"1\" state=\"hidden\" r:id=\"r1\"/><sheet name=\"매출\" sheetId=\"2\" r:id=\"r2\"/></sheets></workbook>")),
            ("xl/_rels/workbook.xml.rels", format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"r1\" Type=\"{rel}\" Target=\"worksheets/a.xml\"/><Relationship Id=\"r2\" Type=\"{rel}\" Target=\"worksheets/b.xml\"/></Relationships>")),
            ("xl/worksheets/a.xml", format!("<worksheet {ns}><sheetData/></worksheet>")),
            ("xl/worksheets/b.xml", format!("<worksheet {ns}><sheetData><row r=\"2\"><c r=\"B2\" t=\"inlineStr\"><is><t>한글</t></is></c><c r=\"C2\"><v>0.1</v></c></row><row r=\"1048576\"><c r=\"XFD1048576\"><v>1</v></c></row></sheetData></worksheet>")),
        ] {
            z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(text.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        let s = read(&path, None).unwrap();
        assert_eq!((s.at, s.cut, s.names[0].hidden, s.names[1].name.as_str()), (1, true, true, "매출"));
        assert_eq!(s.rows, [vec![], vec!["".to_string(), "한글".into(), "0.1".into()]]);
        assert_eq!(read(&path, Some(0)).unwrap().rows.len(), 0);
        std::fs::write(&path, "엑셀이 아님").unwrap();
        assert!(read(&path, None).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
