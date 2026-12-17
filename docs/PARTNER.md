# 랜드렌즈 B2B 연동 안내 (중개사무소·부동산 플랫폼)

## 1. 임베드 (가장 쉬움 · 코딩 없음)
- 코드 만들기: `https://landlens-kr.pages.dev/embed.html`
- 형식: `https://landlens-kr.pages.dev/?embed=1&pnu=<PNU 19자리>&brand=<사무소명>`
- 옵션
  | 파라미터 | 값 | 설명 |
  |---|---|---|
  | `pnu` / `lon`,`lat` / `q` | 필지번호 / 경위도 / 주소 | 처음 열 위치 (하나만) |
  | `brand`, `person`, `tel` | 글자 | 지도 위 띠·인쇄 리포트 머리글 |
  | `logo` | `https://…` 이미지 | 로고 (https만) |
  | `theme` | `day` \| `night` | 기본 night |
  | `tab` | `plans` \| `value` \| `sources` | 첫 탭 |
  | `search` | `0` | 검색창 숨김 |
- 필지를 고르면 부모 창에 `postMessage({source:'landlens', type:'landlens:parcel', pnu, address, center})`, 준비되면 `type:'landlens:ready'`.
- 필지 경계·공시지가·용도지역(브이월드)은 브라우저에서만 조회되는 공공 API라 임베드로만 제공합니다.

## 2. 파트너 API v1 (서버 연동)
- 안내: `GET /api/v1` (공개)
- 인증: 요청 헤더 `X-LandLens-Key: <발급 키>`
- `GET /api/v1/trade?kind=apt|land&lawd=41597&months=3&umd=여울동` — 국토부 실거래가(해제 거래 제외, ㎡당 중앙값)
- `GET /api/v1/plans?lon=127.0955&lat=37.1999&radius=5` — 주변 2030·2040 계획 거점(단계·근거 상태·직선거리)
- 모든 값에 `status: official | estimated | unknown` 과 출처.

## 3. 파트너 키 발급 (운영자)
1. 키 만들기(PowerShell): `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 32 | % {[char]$_})`
2. Cloudflare → landlens-kr → Settings → Variables and Secrets → `PARTNER_KEYS` (Secret)
   값 형식: `파트너이름:키,다른파트너:키2` → 저장 후 Retry deployment
3. 파트너에게 키 전달(메일·메신저 1:1). 키를 바꾸려면 값만 교체.
- 내부용 `/api/trade`, `/api/search` 는 랜드렌즈 화면 또는 파트너 키로만 열립니다(무료 한도 보호).
- 공공데이터 개발계정 한도(일 약 1,000회) 안에서 운영. 같은 지역·같은 달은 서버 캐시.

## 4. 요금(안)
- 시범: 무료 (임베드·리포트)
- 중개사 임베드·브랜드 리포트: 월 29,000원 / 플랫폼 API: 월 150,000원~ (docs: 랜드렌즈 3D 기획 03 참고)
