//! 표시 언어와 번역. 코드에는 한국어를 적고 영어는 `locales/en.json`에서 찾는다. 긴 글은 `@이름`으로 적고
//! `ko.json`과 `en.json`에 둔다. 빠진 번역은 `python scripts/check-locales.py`로 찾는다.
//!
//! 언어는 `~/.minnow/lang` 파일에 `ko`나 `en`이 있으면 그것을, 없으면 OS를 따른다.
//! 창, 데몬, CLI, 설치 파일이 이 파일 하나를 같이 쓴다.
use std::{
    collections::HashMap,
    env,
    fmt::Display,
    fs,
    path::PathBuf,
    sync::{LazyLock, Mutex, PoisonError},
    time::{Duration, Instant},
};

pub const EN: &str = include_str!("../locales/en.json");
pub const KO: &str = include_str!("../locales/ko.json");

type Texts = LazyLock<HashMap<String, String>>;
// 쓰는 언어만 읽는다.
static ENGLISH: Texts = LazyLock::new(|| serde_json::from_str(EN).expect("locales/en.json"));
static KOREAN: Texts = LazyLock::new(|| serde_json::from_str(KO).expect("locales/ko.json"));

/// 고정 문구: `t!("닫기")`
#[macro_export]
macro_rules! t {
    ($key:expr) => {
        $crate::lang::get($key)
    };
}

/// 값이 들어가는 문구: `tr!("{0}을 읽지 못함", path)`
#[macro_export]
macro_rules! tr {
    ($key:literal $(, $arg:expr)+ $(,)?) => {
        $crate::lang::fill($crate::lang::get($key), &[$(&$arg as &dyn ::std::fmt::Display),+])
    };
}

pub fn get(key: &'static str) -> &'static str {
    let texts = if en() {
        &ENGLISH
    } else if key.starts_with('@') {
        &KOREAN
    } else {
        return key;
    };
    texts.get(key).map_or(key, String::as_str)
}

/// 고른 언어와 관계없이 영어를 찾는다.
pub fn english(key: &str) -> Option<&'static str> {
    ENGLISH.get(key).map(String::as_str)
}

/// `{0}`에 값을 넣고, `{0:file|files}`는 값이 1인지에 따라 고른다. 화면의 `lang.js`와 같은 규칙이다.
pub fn fill(text: &str, args: &[&dyn Display]) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let slot = rest.find('}').and_then(|end| {
            let (n, words) = rest[1..end].split_once(':').map_or((&rest[1..end], None), |(n, w)| (n, w.split_once('|')));
            let v = args.get(n.parse::<usize>().ok()?)?.to_string();
            Some((end + 1, words.map_or(v.clone(), |(one, many)| if v == "1" { one } else { many }.to_string())))
        });
        match slot {
            Some((n, v)) => {
                out.push_str(&v);
                rest = &rest[n..];
            }
            None => {
                out.push('{');
                rest = &rest[1..];
            }
        }
    }
    out + rest
}

// 오류 문구를 만드는 중에도 불리므로 `platform::home`을 쓰지 않는다.
fn file() -> Option<PathBuf> {
    let home = env::var_os("MINNOW_HOME").map(PathBuf::from).or_else(|| env::home_dir().map(|h| h.join(".minnow")))?;
    Some(home.join("lang"))
}

/// 사용자가 고른 언어. 고르지 않았으면 없다.
pub fn picked() -> Option<&'static str> {
    match fs::read_to_string(file()?).ok()?.trim() {
        "ko" => Some("ko"),
        "en" => Some("en"),
        _ => None,
    }
}

/// OS의 언어. 한국어가 아니면 영어로 본다.
pub fn system() -> &'static str {
    if sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("ko")) { "ko" } else { "en" }
}

fn resolve() -> bool {
    if cfg!(test) {
        return false;
    }
    match picked() {
        Some(l) => l == "en",
        None => system() == "en",
    }
}

static SEEN: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

/// 영어로 보여 줄지. 데몬은 오래 떠 있으므로 바뀐 설정을 1초 안에 알아챈다.
pub fn en() -> bool {
    let mut seen = SEEN.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((at, en)) = *seen
        && at.elapsed() < Duration::from_secs(1)
    {
        return en;
    }
    let en = resolve();
    *seen = Some((Instant::now(), en));
    en
}

pub fn code() -> &'static str {
    if en() { "en" } else { "ko" }
}

/// `ko`, `en`이 아니면 OS를 따른다.
pub fn set(lang: &str) -> std::io::Result<()> {
    let file = file().ok_or(std::io::ErrorKind::NotFound)?;
    if matches!(lang, "ko" | "en") {
        fs::write(file, lang)?;
    } else if let Err(e) = fs::remove_file(file)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        return Err(e);
    }
    *SEEN.lock().unwrap_or_else(PoisonError::into_inner) = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills() {
        assert_eq!(fill("{1}: {0} {0:tab|tabs}", &[&1, &"a"]), "a: 1 tab");
        assert_eq!(fill("{0} {0:tab|tabs} {x} {9}", &[&2]), "2 tabs {x} {9}");
        // 넣은 값 안의 괄호는 다시 풀지 않는다.
        assert_eq!(fill("{0}{1}", &[&"{1}", &"b"]), "{1}b");
        assert!(get("@guide").contains("worker-start"));
        assert_eq!(ENGLISH["닫기"], "Close");
    }
}
