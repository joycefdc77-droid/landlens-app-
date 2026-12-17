/* GET /api/v1 — 파트너 API 안내 (공개) */
export async function onRequestGet({ request }) {
  const o = new URL(request.url).origin;
  return Response.json({
    ok: true, name: 'LandLens Partner API', version: 'v1',
    auth: '요청 헤더 X-LandLens-Key: <발급받은 키>',
    endpoints: [
      { path: '/api/v1/trade', params: 'kind=apt|land, lawd=시군구코드 5자리(PNU 앞 5자리), ym=YYYYMM(기본 이번 달), months=1~6, umd=법정동명(선택)', example: o + '/api/v1/trade?kind=apt&lawd=41597&months=3&umd=여울동' },
      { path: '/api/v1/plans', params: 'lon, lat, radius=km(기본 5, 최대 20)', example: o + '/api/v1/plans?lon=127.0955&lat=37.1999&radius=5' },
    ],
    embed: { builder: o + '/embed.html', iframe: o + '/?embed=1&pnu=<PNU 19자리>&brand=<사무소명>' },
    notes: [
      '값마다 status: official(공식 확인) | estimated(추정) | unknown(미확인) 와 source 가 붙습니다.',
      '필지 경계·공시지가·용도지역은 브이월드 정책상 브라우저에서만 조회되므로 임베드(iframe)로 제공합니다.',
      '투자 권유가 아닌 참고 정보입니다. 출처 표시: 국토교통부(실거래가), 랜드렌즈.',
    ],
  }, { headers: { 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' } });
}
