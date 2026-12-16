# 고지 · Attribution

랜드렌즈 0.4 (LandLens 0.4) · 공개 시범판 · 2026-11-26

## 지도 데이터

© OpenStreetMap 기여자 (OpenStreetMap contributors) — [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)
- 라이선스: **Open Database License (ODbL) 1.0** — [opendatacommons.org/licenses/odbl/1-0](https://opendatacommons.org/licenses/odbl/1-0/)
- 이 앱의 `data/maps.json`, `data/supplement.json`, `data/zones.json`, `data/bundle.js`의 지도 부분은 OpenStreetMap API 0.6에서 추출한 변경된 자료이며, 원본 데이터베이스가 아닙니다.
- 실시간 검색은 Nominatim과 OpenStreetMap API 0.6·Overpass API를 호출합니다. 결과 화면은 데이터를 저장하지 않고 세션 안에서만 사용합니다.

## 소프트웨어

- **Three.js r128** — MIT License, © 2010-2021 three.js authors. 전문: `vendor/LICENSE-three.txt`
- **OrbitControls** (three.js examples) — MIT License, 위와 같음.

## 포함한 오픈소스 코드 (MIT)

- [muzbox1973/osm-real-buildings-3d-town](https://github.com/muzbox1973/osm-real-buildings-3d-town) — MIT, © 2026 GPT PARK (https://gptparkai.com/)
  - 0.3까지는 설계만 참고했습니다(고정 커밋 `00128313f4fc2cfa818def3cf7d6be1403afdad7`).
  - **0.4부터 다음 부분은 원본 코드(커밋 `1d711aa39977ce6fbd9897daa6d46e89aaa7169e`)를 옮겨 고쳐 씁니다.**
    - `height.js` — 종류·면적 기준 기본 층수(`osmFloors`), 건물 종류 분류(`bLetter`), 외곽선 방향 틀(`footFrame`), 아파트 단지·동 판별 규칙
    - `tools/bake_zone.mjs` — Overpass 다중 미러 재시도 구조
  - 원본 `data.js`와 스크린샷은 포함하지 않습니다.

원본 라이선스 전문:

```
MIT License

Copyright (c) 2026 GPT PARK (https://gptparkai.com/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 공공 자료

계획·고시·경매 안내는 각 기관 원문 링크로만 연결합니다. 문서의 저작권과 이용 조건은 기관 표시를 따릅니다.
경·공매 카드의 수치는 화면 시연용 **시범 샘플**이며 실제 물건 정보가 아닙니다.
투자가치 리포트의 최근 시세칸은 처음에 감정가를 시세로 가정한 **시범 입력값**이며, 실거래가를 조회해 채운 값이 아닙니다.
2040 도로계획의 선형·좌표는 원문 도면을 확보하지 못해 지도에 표시하지 않았습니다.
