# 출처

- 원본: Anthropic `skills` 저장소의 `skills/pptx` 스킬 (https://github.com/anthropics/skills/tree/main/skills/pptx)
- 라이선스: Apache License 2.0 (`LICENSE.txt` 동봉, 2026-11-06 재라이선스)
- 가져온 사본: Claude 동기화 스킬 폴더(2026-12 사본), 2026-12-04에 복사
- 가져온 파일: `office/`(validate.py · validators/ · helpers/ · schemas/ · symbol_fonts.py), `slide_text.py`, `apply_theme.js`
- 뺀 파일: `office/soffice.py`, `thumbnail.py`(LibreOffice 의존 — 이 하네스는 PowerPoint로 렌더함), `add_slide.py`, `clean.py`
- 수정: 없음. 고치지 않고 그대로 쓴다(engine/vendor/는 훅이 수정을 막음).
- 실행: 파이썬 3.10 이상 필요(`match` 문법) → 프로젝트 `.venv`(Homebrew python@3.12)로 실행.
- `package.json`의 `"type": "commonjs"`: 엔진은 ESM이라 `apply_theme.js`(CommonJS)를 이 폴더에서만 CommonJS로 읽게 한다.
