//! CLI 도움말의 영어. clap의 설명은 컴파일할 때 정해지므로 영어일 때만 바꿔 끼운다.
//! 번역은 다른 문구와 함께 `locales/en.json`에 있다.
use clap::Command;
use minnow::lang;

fn find(ko: impl ToString) -> Option<&'static str> {
    lang::english(&ko.to_string())
}

pub fn english(mut c: Command) -> Command {
    if let Some(en) = c.get_about().and_then(find) {
        // 긴 설명도 같은 글이거나 없다.
        c = c.about(en).long_about(en);
    }
    c = c.mut_args(|a| match a.get_help().and_then(find) {
        Some(en) => a.help(en).long_help(en),
        None => a,
    });
    c.mut_subcommands(english)
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    #[test]
    fn everything_is_translated() {
        fn left(c: &clap::Command, out: &mut Vec<String>) {
            let texts = c.get_about().into_iter().chain(c.get_long_about()).chain(c.get_arguments().filter_map(|a| a.get_help()));
            out.extend(texts.map(|t| t.to_string()).filter(|t| t.chars().any(|c| ('가'..='힣').contains(&c))));
            c.get_subcommands().for_each(|c| left(c, out));
        }
        let mut out = vec![];
        left(&super::english(crate::Cli::command()), &mut out);
        assert!(out.is_empty(), "영어가 없는 도움말: {out:#?}");
    }
}
