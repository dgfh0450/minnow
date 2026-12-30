"""icon.svg를 app/icons의 .ico, .icns, PNG로 바꾼다. 사용법: python assets/icon/build.py (Chrome과 Pillow 필요)"""
import io, pathlib, struct, subprocess, tempfile
from PIL import Image
CHROME = next(p for p in ("C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") if pathlib.Path(p).is_file())
here = pathlib.Path(__file__).resolve().parent
out = here.parents[1] / "app" / "icons"
SIZES = (1024, 512, 256, 128, 64, 48, 40, 32, 24, 20, 16)
MAC = 824 / 1024  # macOS는 아이콘 둘레에 여백을 둔다. 없으면 Dock에서 혼자 커 보인다.

def render():
    """크기마다 SVG에서 바로 그린다. 큰 그림을 줄이는 것보다 작은 크기가 선명하다."""
    imgs, pos, y = "", {}, 0
    for s in SIZES:
        for mac, x, w in ((False, 0, s), (True, 1040 + s * (1 - MAC) / 2, s * MAC)):
            imgs += f'<img src="{(here / "icon.svg").as_uri()}" style="position:absolute;left:{x}px;top:{y + (s - w) / 2}px;width:{w}px;height:{w}px">'
            pos[mac, s] = (1040 if mac else 0, y)
        y += s + 8
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp = pathlib.Path(tmp)
        (tmp / "p.html").write_text(f'<!DOCTYPE html><body style="margin:0">{imgs}', encoding="utf-8")
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--force-device-scale-factor=1", "--hide-scrollbars",
            "--default-background-color=00000000", "--allow-file-access-from-files", f"--user-data-dir={tmp / 'profile'}",
            f"--window-size=2100,{y + 200}", f"--screenshot={tmp / 's.png'}", (tmp / "p.html").as_uri()],
            check=True, capture_output=True, timeout=60)
        sheet = Image.open(tmp / "s.png").convert("RGBA")
    return {k: sheet.crop((x, y, x + k[1], y + k[1])) for k, (x, y) in pos.items()}

def png(im):
    b = io.BytesIO(); im.save(b, "PNG", optimize=True); return b.getvalue()

im = render()
for name, s in (("32x32", 32), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
    (out / f"{name}.png").write_bytes(png(im[False, s]))

ico = [(s, png(im[False, s])) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)]
head, body, at = struct.pack("<3H", 0, 1, len(ico)), b"", 6 + 16 * len(ico)
for s, data in ico:
    head += struct.pack("<4B2H2I", s % 256, s % 256, 0, 0, 1, 32, len(data), at + len(body)); body += data
(out / "icon.ico").write_bytes(head + body)

icns = b"".join(struct.pack(">4sI", t, len(d) + 8) + d for t, d in ((t, png(im[True, s])) for t, s in (
    (b"ic11", 32), (b"ic12", 64), (b"ic07", 128), (b"ic13", 256), (b"ic08", 256), (b"ic14", 512), (b"ic09", 512), (b"ic10", 1024))))
(out / "icon.icns").write_bytes(b"icns" + struct.pack(">I", len(icns) + 8) + icns)
