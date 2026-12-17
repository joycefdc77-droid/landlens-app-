/* 서버 함수 단위 테스트 — 외부 API는 가짜 응답으로 대체 (node --test) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as search } from '../functions/api/search.js';
import { onRequestGet as parcel } from '../functions/api/parcel.js';
import { onRequestGet as health } from '../functions/api/health.js';
import { makePnu } from '../functions/_lib/common.js';

const PNU = '4159012600109670164';
const ring = [[127.095, 37.199], [127.096, 37.199], [127.096, 37.200], [127.095, 37.200], [127.095, 37.199]];
const calls = [];
globalThis.fetch = async (url) => {
  const u = String(url); calls.push(u);
  const ok = (o) => new Response(JSON.stringify(o), { status: 200 });
  if (u.includes('juso.go.kr')) return ok({ results: { common: { errorCode: '0' }, juso: [
    { roadAddr: '경기도 화성시 동탄구 동탄역로 151', jibunAddr: '경기도 화성시 동탄구 오산동 967-164', admCd: '4159012600', mtYn: '0', lnbrMnnm: '967', lnbrSlno: '164', bdNm: '관광안내소', zipNo: '18462' }] } });
  if (u.includes('/req/search') && u.includes('category=parcel')) return ok({ response: { status: 'OK', result: { items: [
    { id: PNU, address: { parcel: '경기도 화성시 동탄구 오산동 967-164' }, point: { x: '127.0955', y: '37.1995' } }] } } });
  if (u.includes('/req/search')) return ok({ response: { status: 'NOT_FOUND' } });
  if (u.includes('LP_PA_CBND_BUBUN') && u.includes('BOX(')) return ok({ response: { status: 'OK', result: { featureCollection: { features: [
    { geometry: { type: 'MultiPolygon', coordinates: [[ring]] }, properties: { pnu: PNU } },
    { geometry: { type: 'MultiPolygon', coordinates: [[ring.map(([x, y]) => [x + 0.001, y])]] }, properties: { pnu: '4159012600109670165', jibun: '967-165' } }] } } } });
  if (u.includes('LP_PA_CBND_BUBUN')) return ok({ response: { status: 'OK', result: { featureCollection: { features: [
    { geometry: { type: 'MultiPolygon', coordinates: [[ring]] }, properties: { pnu: PNU, jibun: '967-164 대', addr: '경기도 화성시 동탄구 오산동 967-164', jiga: '3500000', gosi_year: '2026', gosi_month: '01' } }] } } } });
  if (u.includes('getLandCharacteristics')) return ok({ landCharacteristicss: { field: [
    { stdrYear: '2026', lndcgrCodeNm: '대', lndpclAr: '1234.5', prposArea1Nm: '일반상업지역', prposArea2Nm: '지정되지않음', ladUseSittnNm: '상업용', pblntfPclnd: '3600000', lastUpdtDt: '2026-06-01', roadSideCodeNm: '광대소각' }] } });
  if (u.includes('getLandUseAttr')) return ok({ landUses: { field: [
    { prposAreaDstrcCodeNm: '일반상업지역', cnflcAtNm: '포함', lastUpdtDt: '2026-03-02' },
    { prposAreaDstrcCodeNm: '지구단위계획구역', cnflcAtNm: '포함' }] } });
  return new Response('not mocked', { status: 500 });
};
const ctx = (path, env = { VWORLD_KEY: 'v'.repeat(36), JUSO_KEY: 'j'.repeat(40) }) => ({
  request: new Request('https://landlens.pages.dev' + path, { headers: { Referer: 'https://landlens.pages.dev/' } }), env, waitUntil() {},
});
const body = async (r) => JSON.parse(await r.text());

test('PNU 만들기: 일반 1 / 산 2, 본번·부번 4자리', () => {
  assert.equal(makePnu('4159012600', '0', '967', '164'), PNU);
  assert.equal(makePnu('4146125321', '1', '12', ''), '4146125321200120000');
  assert.equal(makePnu('123', '0', '1', '1'), null);
});

test('health: 키 값은 숨기고 설정 여부만', async () => {
  const j = await body(await health(ctx('/api/health')));
  assert.equal(j.keys.VWORLD_KEY.set, true);
  assert.ok(!JSON.stringify(j).includes('vvvv'));
});

test('search: 도로명주소 + 브이월드 결과를 PNU로 합치고 좌표를 붙인다', async () => {
  const j = await body(await search(ctx('/api/search?q=' + encodeURIComponent('동탄역로 151'))));
  assert.equal(j.ok, true);
  assert.equal(j.items.length, 1);
  const it = j.items[0];
  assert.equal(it.pnu, PNU);
  assert.equal(it.road, '경기도 화성시 동탄구 동탄역로 151');
  assert.equal(it.lon, 127.0955);
  assert.deepEqual(it.srcs.sort(), ['juso', 'vworld-parcel']);
});

test('search: 키 없음 → 503, 짧은 검색어 → 400', async () => {
  assert.equal((await search(ctx('/api/search?q=동탄', {}))).status, 503);
  assert.equal((await search(ctx('/api/search?q=a'))).status, 400);
});

test('parcel: 경계·공식 Fact·토지이용계획·주변 필지', async () => {
  const j = await body(await parcel(ctx('/api/parcel?pnu=' + PNU + '&around=1')));
  assert.equal(j.ok, true);
  assert.equal(j.rings[0].length, 5);
  assert.equal(j.facts.landCategory.value, '대');
  assert.equal(j.facts.landCategory.status, 'official');
  assert.equal(j.facts.areaM2.value, 1234.5);
  assert.equal(j.facts.zoning.value, '일반상업지역');
  assert.equal(j.facts.officialPricePerM2.value, 3600000);
  assert.equal(j.facts.officialPricePerM2.asOf, '2026년 기준');
  assert.equal(j.landUsePlans.items.length, 2);
  assert.equal(j.neighbors.length, 1, '선택 필지는 주변 목록에서 뺀다');
  for (const f of Object.values(j.facts)) assert.ok(['official', 'unknown'].includes(f.status));
});

test('parcel: 응답·오류에 키가 새지 않는다', async () => {
  const r = await parcel(ctx('/api/parcel?pnu=123'));
  assert.equal(r.status, 400);
  const j = await body(await parcel(ctx('/api/parcel?lon=127.0955&lat=37.1995')));
  assert.ok(!JSON.stringify(j).includes('vvvvvvvv'));
});

test('trade: XML 파싱·해제거래 제외·㎡당 중앙값·키 미노출', async () => {
  const { onRequestGet, parseItems } = await import('../functions/api/trade.js');
  const xml = `<response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header><body><items>
    <item><aptNm>동탄역 시범</aptNm><dealAmount>  85,000</dealAmount><excluUseAr>84.9</excluUseAr><floor>12</floor><dealYear>2026</dealYear><dealMonth>11</dealMonth><dealDay>3</dealDay><umdNm>여울동</umdNm><jibun>1</jibun><cdealType> </cdealType></item>
    <item><aptNm>취소건</aptNm><dealAmount>90,000</dealAmount><excluUseAr>84.9</excluUseAr><dealYear>2026</dealYear><dealMonth>11</dealMonth><dealDay>5</dealDay><umdNm>여울동</umdNm><cdealType>O</cdealType></item>
    </items><totalCount>2</totalCount></body></response>`;
  assert.equal(parseItems(xml).items.length, 2);
  globalThis.fetch = async (u) => { assert.match(String(u), /serviceKey=/); return new Response(xml, { status: 200 }); };
  const res = await onRequestGet({ request: new Request('https://x.dev/api/trade?kind=apt&lawd=41597&ym=202611&months=1', { headers: { Referer: 'https://x.dev/' } }), env: { DATA_GO_KR_KEY: 'SECRET-DATA-KEY-123456' }, waitUntil() {} });
  const j = await res.json();
  assert.equal(j.ok, true); assert.equal(j.count, 1); assert.equal(j.items[0].priceWon, 850000000);
  assert.equal(j.summary.medianPerM2, Math.round(850000000 / 84.9));
  assert.ok(!JSON.stringify(j).includes('SECRET-DATA-KEY'));
  globalThis.fetch = async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>', { status: 200 });
  const bad = await onRequestGet({ request: new Request('https://x.dev/api/trade?kind=land&lawd=41597&ym=202610&months=1', { headers: { Referer: 'https://x.dev/' } }), env: { DATA_GO_KR_KEY: 'SECRET-DATA-KEY-123456' }, waitUntil() {} });
  assert.equal(bad.status, 502); const bj = await bad.json(); assert.match(bj.error.message, /NOT_REGISTERED/); assert.ok(!JSON.stringify(bj).includes('SECRET'));
});

test('접근 제한: 외부 사이트는 403, 파트너 키는 통과, 키 비교는 정확히', async () => {
  const { onRequestGet } = await import('../functions/api/trade.js');
  const { partnerOf } = await import('../functions/_lib/auth.js');
  const env = { DATA_GO_KR_KEY: 'k'.repeat(20), PARTNER_KEYS: 'acme:ABCDEFGHIJKLMNOPQRSTUVWX12,b:short' };
  const ext = await onRequestGet({ request: new Request('https://x.dev/api/trade?lawd=41597', { headers: { Referer: 'https://evil.example/' } }), env, waitUntil() {} });
  assert.equal(ext.status, 403);
  assert.equal(partnerOf(new Request('https://x.dev/a', { headers: { 'X-LandLens-Key': 'ABCDEFGHIJKLMNOPQRSTUVWX12' } }), env).partner, 'acme');
  assert.equal(partnerOf(new Request('https://x.dev/a', { headers: { 'X-LandLens-Key': 'ABCDEFGHIJKLMNOPQRSTUVWX13' } }), env).partner, null);
  assert.equal(partnerOf(new Request('https://x.dev/a?key=short'), env).partner, null);
  assert.equal(partnerOf(new Request('https://x.dev/a'), {}).configured, false);
});

test('v1 미들웨어·plans: 키 없으면 401, 미설정 503, 계획 거점 상태', async () => {
  const { onRequest } = await import('../functions/api/v1/_middleware.js');
  const { onRequestGet: plans } = await import('../functions/api/v1/plans.js');
  const next = async () => new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
  const r503 = await onRequest({ request: new Request('https://x.dev/api/v1/plans'), env: {}, next, data: {} });
  assert.equal(r503.status, 503);
  const env = { PARTNER_KEYS: 'acme:ABCDEFGHIJKLMNOPQRSTUVWX12' };
  const r401 = await onRequest({ request: new Request('https://x.dev/api/v1/plans'), env, next, data: {} });
  assert.equal(r401.status, 401);
  const ok = await onRequest({ request: new Request('https://x.dev/api/v1/plans', { headers: { 'X-LandLens-Key': 'ABCDEFGHIJKLMNOPQRSTUVWX12' } }), env, next, data: {} });
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('X-LandLens-Partner'), 'acme');
  const doc = await onRequest({ request: new Request('https://x.dev/api/v1'), env: {}, next, data: {} });
  assert.equal(doc.status, 200);
  const fs = await import('node:fs');
  const files = { '/data/axes.json': fs.readFileSync(new URL('../data/axes.json', import.meta.url), 'utf8'), '/data/evidence.json': fs.readFileSync(new URL('../data/evidence.json', import.meta.url), 'utf8') };
  const ASSETS = { fetch: async (u) => new Response(files[new URL(u).pathname], { status: files[new URL(u).pathname] ? 200 : 404 }) };
  const res = await plans({ request: new Request('https://x.dev/api/v1/plans?lon=127.0955&lat=37.1999&radius=5'), env: { ASSETS } });
  const j = await res.json();
  assert.equal(j.ok, true); assert.ok(j.count >= 1);
  assert.ok(['official', 'estimated', 'unknown'].includes(j.nodes[0].evidence.status));
  assert.equal(j.nodes[0].location.status, 'estimated');
  const bad = await plans({ request: new Request('https://x.dev/api/v1/plans?lon=0&lat=0'), env: { ASSETS } });
  assert.equal(bad.status, 400);
});
