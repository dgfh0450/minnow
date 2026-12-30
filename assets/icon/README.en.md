# App icon

[한국어](README.md) | English

| Item | Details |
|---|---|
| Original | `icon.svg` (received as `gemini-svg.svg`) |
| Made with | Google Nano Banana 3, AI image generation |
| Received | 2026-12-30 |
| Changes | None. Only converted to different sizes, with an outer margin added in `icon.icns` for macOS |

The logo at the top left of the window (`app/ui/logo.js`) is the same picture without its background, with blue and white replaced by the theme's text color. The orange is unchanged. If the original changes, change the logo too.

`python build.py` makes `icon.ico`, `icon.icns`, and the PNG files in `app/icons` (needs Chrome and Pillow).

`setup-head.bmp` and `setup.bmp` are the icon at the top of the Windows installer and the side picture on its last page. They show the same icon on a background of the same color.
