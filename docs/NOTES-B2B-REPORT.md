# B2B 인쇄·PDF 리포트 + 투자 면책 고지

작성 2026-11-30 · 대상 `landlens-app/` · 배포 `https://landlens-kr.netlify.app`

## 1. 더한 것

| 항목 | 이전 | 지금 |
|---|---|---|
| 투자 면책 고지 | 화면 맨 아래 한 줄(`foot-note`) | 투자가치 탭 **맨 아래 고지 블록** + **인쇄 리포트 푸터**에 전문 |
| 인쇄·PDF | 없음 | 투자가치 탭 **`리포트 PDF / 인쇄`** 버튼 → `window.print()` |
| 인쇄 스타일 | 없음 | `@media print` + `@page A4` · 지도·패널·핀·조작 버튼 모두 제거, 리포트 본문만 출력 |
| 리포트 본문 | 없음 | `#print-report` (화면에서는 `display:none`, 인쇄할 때만 보임) |

## 2. 면책 고지

문구는 요청받은 전문 그대로 한 곳(`app.js`의 `DISCLAIMER`)에 두고, 화면과 인쇄가 같은 문자열을 씁니다.

> 본 서비스의 시세·수익률·개발계획 정보는 공개 자료 기반의 참고용 추정치이며, 실제 경·공매 입찰 및 부동산 거래의 최종 판단과 책임은 이용자 본인에게 있습니다. 등기부등본·매각물건명세서·현장 임장을 반드시 별도로 확인하시기 바랍니다.

- 화면: `.disclaimer` — 경고 상자 대신 카드와 같은 톤(반투명 카드 배경 + 금색 3px 표시선 + 작은 회색 글씨). 고정(fixed) 요소가 아니라 스크롤 맨 아래에 놓입니다.
- 인쇄: `.pr-disclaimer` — 리포트 푸터에서 굵은 상단 괘선 아래 7.6pt로 출력.

## 3. 인쇄 리포트 구성 (A4 세로, 여백 12mm)

`reportHTML()`이 현재 상태(분석 지점·입력값·계획 거리)에서 매번 다시 만듭니다. `renderValue()` 때 갱신되고, `beforeprint`에서도 한 번 더 만들어 Ctrl+P로 바로 인쇄해도 내용이 비지 않습니다.

| 쪽 | 내용 |
|---|---|
| 1 | 머리글(LandLens · 기준일 · 출력일 · 리포트 번호) · ① 대상 물건·지번 · ② 가격 요약 · ③ 반경 내 2030·2040 개발계획·교통 호재 |
| 2 | ④ 참고 출처 · ⑤ 입찰 전 확인 항목 · ⑥ 상담 메모(서명란) · 푸터(면책 고지 · `LandLens · https://landlens-kr.netlify.app`) |

- **가격은 억원·만원 병기**: `7억 8,000만 원 (78,000만원)` 형태. 예상 낙찰가는 최저매각가를 낙찰가로 본 값임을 옆 칸에 적었습니다.
- **출처**는 `evidence.json`에서 온 거점·계획·시 전체 계획의 원문 링크를 중복 없이 12개까지 2단으로 모읍니다(URL은 글자로 출력해 종이에서도 읽힘).
- **상담 메모**는 출력해서 손으로 적는 칸입니다. 표시가 아니라 빈 줄입니다.
- 프리셋 5구역 모두 **A4 2장**에 떨어지고, 섹션이 다음 장으로 밀리며 생기는 빈칸은 최대 91px입니다(브라우저 인쇄 미리보기 · `page.pdf()`로 확인).

## 4. 인쇄 CSS 요점

```css
@media print{
  @page{size:A4;margin:12mm}
  html,body{height:auto!important;overflow:visible!important;background:#fff!important}
  #app{display:none!important}          /* 3D 캔버스·사이드 패널·시트 핸들 전부 제거 */
  .print-report{display:block!important}
}
```

- 화면은 `position:fixed` + `overflow:hidden`이라 인쇄에서 그대로 두면 첫 장만 나옵니다. `html,body`를 `height:auto; overflow:visible`로 되돌립니다.
- `break-inside:avoid`를 섹션·표·푸터에 걸어 표가 페이지 경계에서 잘리지 않게 했습니다.
- 인쇄 중에는 `document.title`을 `랜드렌즈 투자가치 리포트 · <지점> · <날짜>`로 바꿔, 브라우저의 'PDF로 저장' 기본 파일 이름이 리포트 이름이 되게 했습니다(`afterprint`에서 복원).

## 5. 동작

```
[리포트 PDF / 인쇄] 클릭
→ buildPrintReport()  (현재 값으로 #print-report 갱신)
→ document.title 교체
→ window.print()      (인쇄 창 · 모바일은 공유 시트 → 인쇄)
→ afterprint 에서 제목 복원
```

- 버튼은 투자가치 탭에서 공식 조회 링크 바로 아래 **폭 100% 46px** 로 놓아 데스크톱·모바일 모두 같은 자리에서 누를 수 있습니다.
- `window.print()`가 막히는 환경이면 안내 문구를 띄우고 Ctrl+P(모바일은 공유 → 인쇄)를 권합니다.

## 6. 검증 (2026-11-30)

`python3 test/verify.py` → **143/143 통과**(기존 108 + 신규 35)

- 데스크톱·모바일 콘솔 error 0 · 페이지 오류 0
- 면책 고지: 전문 일치, 투자가치 리포트의 마지막 자식, `position`이 fixed/sticky 아님
- 버튼: 문구·크기(403×46 / 모바일 358×46), `window.print()` 1회 호출
- `@media print`·`@page` 규칙이 `styles.css` 원문과 CSSOM 양쪽에 존재, `#app` 숨김·`.print-report` 표시 규칙 확인
- 인쇄 미디어: `#app`·`#scene`·`#controls`·`#sheet-toggle`·`#panel` 모두 사라지고 리포트만 남음
- 리포트 본문: 물건명·접수번호(S-HS-01)·기준일·예상 낙찰가(49,900만원)·예상 시세차익(28,100만원)·계획 요약·출처 URL·면책 전문·`https://landlens-kr.netlify.app`
- `page.pdf()` 결과 **A4 2장** → `docs/report-sample.pdf`, 미리보기 `preview-report.png`

## 7. 남은 과제

1. **실거래가 자동 채우기** — data.go.kr 어댑터의 `marketPrice()`를 서버 경유로 채우면 리포트의 '최근 실거래 시세'가 실제 값이 됩니다(지금은 감정가를 시세로 가정한 시범 입력값).
2. **물건 사진·필지 도면** — PDF에 지도 정지 화면(캔버스 캡처)이나 필지 경계를 넣으면 상담용으로 더 설득력이 있습니다. 지금은 숫자·계획·출처만 담습니다.
3. **회사·중개사 정보** — B2B 상담에 쓰려면 리포트 머리글에 사무소명·연락처를 넣는 자리(입력 또는 URL 파라미터)가 필요합니다.
4. **비용 반영 수익률** — 취득세·명도비·수리비를 넣은 순수익을 리포트 표에 추가.
