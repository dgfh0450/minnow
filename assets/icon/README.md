# 앱 아이콘

한국어 | [English](README.en.md)

| 항목 | 내용 |
|---|---|
| 원본 | `icon.svg` (받은 파일 이름 `gemini-svg.svg`) |
| 만든 도구 | Google 나노바나나 3 (Nano Banana 3), AI 이미지 생성 |
| 받은 날 | 2026-12-30 |
| 고친 점 | 없음. 크기별 변환만 했고, macOS용 `icon.icns`에는 바깥 여백을 뒀다 |

창 왼쪽 위의 로고(`app/ui/logo.js`)는 같은 그림에서 배경을 빼고 파란색과 흰색을 테마의 글자색으로 바꾼 것이다. 주황색은 그대로다. 원본을 바꾸면 함께 바꾼다.

`python build.py`가 `app/icons`의 `icon.ico`, `icon.icns`, PNG를 만든다 (Chrome과 Pillow 필요).

`setup-head.bmp`와 `setup.bmp`는 Windows 설치 화면의 위쪽 아이콘과 마지막 화면의 옆 그림이다. 같은 아이콘을 같은 색 바탕에 올렸다.
