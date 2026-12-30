"""코드에서 쓰는 문구와 locales를 견준다. 빠진 번역, 안 쓰는 번역, 자리표시가 다른 번역, 감싸지 않은 한국어를 찾는다.

사용: python -X utf8 scripts/check-locales.py
"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HANGUL = re.compile("[가-힣]")
# 언어를 고르는 칸의 언어 이름은 옮기지 않는다.
KEEP = {"한국어", "language 언어 한국어 korean english 영어"}
ESCAPES = {"n": "\n", "t": "\t", "0": "\0", "r": "\r"}
used, bare = {}, []


def cook(s):
    s = re.sub(r"\\\r?\n\s*", "", s)
    return re.sub(r"\\(.)", lambda m: ESCAPES.get(m[1], m[1]), s)


def use(key, where):
    used.setdefault(key, where)


def js(path):
    s = path.read_text(encoding="utf-8")

    def template(i, tagged):
        """`의 다음 글자부터 읽는다. 끝난 자리를 돌려준다."""
        key, n, start = "", 0, i
        while s[i] != "`":
            if s[i] == "\\":
                key += s[i : i + 2]
                i += 2
            elif s.startswith("${", i):
                key += "{%d}" % n
                n += 1
                i = code(i + 2, "}") + 1
            else:
                key += s[i]
                i += 1
        if tagged:
            use(cook(key), where(start))
        elif HANGUL.search(key):
            bare.append((where(start), key))
        return i + 1

    def where(i):
        return f"{path.relative_to(ROOT).as_posix()}:{s.count(chr(10), 0, i) + 1}"

    def code(i, end=None):
        depth, last = 0, ""
        while i < len(s):
            c = s[i]
            if end and c == end and depth == 0:
                return i
            if s.startswith("//", i):
                i = s.find("\n", i)
                i = len(s) if i < 0 else i
                continue
            if s.startswith("/*", i):
                i = s.index("*/", i) + 2
                continue
            if c in "'\"":
                j = i + 1
                while s[j] != c:
                    j += 2 if s[j] == "\\" else 1
                text, call = cook(s[i + 1 : j]), re.search(r"\b(tr\(|says\([^()]*, )$", s[max(0, i - 40) : i])
                if call:
                    use(text, where(i))
                elif HANGUL.search(text) and text not in KEEP:
                    bare.append((where(i), text))
                i, last = j + 1, c
                continue
            if c == "`":
                i, last = template(i + 1, bool(re.search(r"\btr$", s[max(0, i - 3) : i]))), c
                continue
            if c == "/" and (last in "(,=:[!&|?{};+" or re.search(r"\breturn\s*$", s[max(0, i - 8) : i])):
                j, group = i + 1, False
                while s[j] != "/" or group:
                    if s[j] == "\\":
                        j += 1
                    elif s[j] in "[]":
                        group = s[j] == "["
                    j += 1
                i, last = j + 1, "/"
                continue
            depth += (c in "({[") - (c in ")}]")
            last = last if c.isspace() else c
            i += 1
        return i

    code(0)


def rust(path):
    s = path.read_text(encoding="utf-8").split("#[cfg(test)]\nmod tests")[0]
    token = re.compile(r'//[^\n]*|\'(?:\\.[^\']*|[^\\\'])\'|r(#*)".*?"\1|"((?:[^"\\]|\\.)*)"', re.S)
    for m in token.finditer(s):
        if m[2] is None:
            continue
        text, before = cook(m[2]), s[: m.start()]
        where = f"{path.relative_to(ROOT).as_posix()}:{before.count(chr(10)) + 1}"
        if re.search(r"\bt!\($|\btr!\(\s*$|_TASK: &str = $|CHANGED: &str = $", before[-40:]):
            use(text, where)
        elif HANGUL.search(text):
            bare.append((where, text))


for p in sorted((ROOT / "app/web").glob("*.ts")):
    js(p)
for a in re.findall(r'(?:placeholder|aria-label)="([^"]*)"', (ROOT / "app/ui/index.html").read_text(encoding="utf-8")):
    use(a, "app/ui/index.html")
for p in sorted([*(ROOT / "src").glob("*.rs"), *(ROOT / "app/src").glob("*.rs")]):
    if p.name != "api.rs":  # 시험에서만 쓰는 파일
        rust(p)
# clap 도움말은 src/main.rs의 문서 주석이다. 빠졌는지는 help.rs의 시험이 본다.
docs = [" ".join(x.strip()[4:] for x in m[0].strip().split("\n")).rstrip(".") for m in re.finditer(r"(?: *///[^\n]*\n)+", (ROOT / "src/main.rs").read_text(encoding="utf-8"))]

en, ko = (json.loads((ROOT / f"locales/{x}.json").read_text(encoding="utf-8")) for x in ("en", "ko"))
slots = lambda t: set(re.findall(r"\{(\d+)", t))
bad = 0
for title, rows in (
    ("영어가 없음", [(w, k) for k, w in used.items() if k not in en and HANGUL.search(ko.get(k, k))]),
    ("ko.json에 없음", [(w, k) for k, w in used.items() if k.startswith("@") and k not in ko]),
    ("쓰지 않는 번역", [("locales/en.json", k) for k in en if k not in used and k not in docs]),
    ("자리표시가 다름", [("locales/en.json", f"{k!r} → {v!r}") for k, v in en.items() if slots(ko.get(k, k)) != slots(v)]),
    ("영어에 한국어가 남음", [("locales/en.json", v) for v in en.values() if HANGUL.search(v)]),
    ("감싸지 않은 한국어", bare),
):
    for where, text in rows:
        print(f"{title}  {where}  {text[:110]!r}")
    bad += len(rows)
print(f"문구 {len(used)}개, 문제 {bad}개")
sys.exit(bool(bad))
