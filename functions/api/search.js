/* LandLens · 지번·도로명 통합 검색  GET /api/search?q=동탄역로 151
 * 1) 행정안전부 도로명주소 검색 API(JUSO_KEY): 도로명·지번 둘 다 찾고 PNU를 만든다
 * 2) 브이월드 검색 API(VWORLD_KEY): 지번(parcel)·도로명(road) 검색, 좌표 포함
 * 두 결과를 PNU 기준으로 합친다. 좌표가 없는 후보는 화면에서 /api/parcel?pnu= 로 위치를 얻는다.
 */
import { json, err, cachedFetch, vworldBase, makePnu } from '../_lib/common.js';
import { sameSite, partnerOf } from '../_lib/auth.js';

const JUSO = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
const VW_SEARCH = 'https://api.vworld.kr/req/search';

async function viaJuso(ctx, q) {
  const key = (ctx.env.JUSO_KEY || '').trim();
  if (!key) return { items: [], note: 'JUSO_KEY 없음' };
  const u = `${JUSO}?confmKey=${encodeURIComponent(key)}&currentPage=1&countPerPage=10&resultType=json&keyword=${encodeURIComponent(q)}`;
  const site = ctx.env.JUSO_DOMAIN || new URL(ctx.request.url).origin;
  // 운영키는 등록한 서비스 URL에서 온 요청만 받는다 → Referer 로 사이트 주소를 알린다. 오류 응답은 캐시하지 않는다
  const { data } = await cachedFetch(ctx, u, 86400, { headers: { Referer: site + '/', Origin: site }, cacheIf: (d) => !(d && d.results && d.results.common && d.results.common.errorCode && d.results.common.errorCode !== '0') });
  const c = data && data.results && data.results.common;
  if (c && c.errorCode && c.errorCode !== '0') return { items: [], note: '도로명주소 API: ' + (c.errorMessage || c.errorCode) };
  const list = (data && data.results && data.results.juso) || [];
  return {
    items: list.map((j) => ({
      pnu: makePnu(j.admCd, j.mtYn, j.lnbrMnnm, j.lnbrSlno),
      road: j.roadAddr || '', jibun: j.jibunAddr || '', building: j.bdNm || '', zip: j.zipNo || '',
      lon: null, lat: null, src: 'juso',
    })),
  };
}

async function viaVworld(ctx, q, category) {
  const vb = vworldBase(ctx.env, ctx.request);
  if (!vb) return { items: [], note: 'VWORLD_KEY 없음' };
  const u = `${VW_SEARCH}?service=search&request=search&version=2.0&crs=EPSG:4326&size=10&page=1&type=address&category=${category}` +
    `&format=json&errorformat=json&query=${encodeURIComponent(q)}&key=${encodeURIComponent(vb.key)}&domain=${encodeURIComponent(vb.domain)}`;
  const { data } = await cachedFetch(ctx, u, 86400);
  const r = data && data.response;
  if (!r || r.status === 'NOT_FOUND') return { items: [] };
  if (r.status !== 'OK') return { items: [], note: '브이월드 검색: ' + ((r.error && (r.error.text || r.error.code)) || r.status) };
  const items = (r.result && r.result.items) || [];
  return {
    items: items.map((it) => {
      const a = it.address || {};
      return {
        pnu: category === 'parcel' && /^\d{19}$/.test(String(it.id || '')) ? String(it.id) : null,
        road: a.road || '', jibun: a.parcel || '', building: a.bldnm || '', zip: a.zipcode || '',
        lon: it.point ? +it.point.x : null, lat: it.point ? +it.point.y : null, src: 'vworld-' + category,
      };
    }),
  };
}

export async function onRequestGet(ctx) {
  if (!sameSite(ctx.request) && !partnerOf(ctx.request, ctx.env).partner) return err('forbidden', '이 API는 랜드렌즈 화면 또는 등록된 파트너 키로만 쓸 수 있습니다.', 403);
  const q = (new URL(ctx.request.url).searchParams.get('q') || '').trim();
  if (q.length < 2) return err('bad_query', '검색어를 2글자 이상 입력하세요.');
  if (q.length > 80) return err('bad_query', '검색어가 너무 깁니다.');
  if (!ctx.env.JUSO_KEY && !ctx.env.VWORLD_KEY) return err('not_configured', '서버에 주소 검색 키가 설정되지 않았습니다.', 503);

  const notes = [];
  const settle = (p) => p.then((r) => { if (r.note) notes.push(r.note); return r.items; }, (e) => { notes.push(e.message); return []; });
  const [ju, vp, vr] = await Promise.all([settle(viaJuso(ctx, q)), settle(viaVworld(ctx, q, 'parcel')), settle(viaVworld(ctx, q, 'road'))]);

  // PNU(없으면 주소 문자열) 기준으로 합치기: 좌표는 브이월드, 주소 표기는 도로명주소 API 우선
  const map = new Map();
  const keyOf = (it) => it.pnu || ('t:' + (it.jibun || it.road));
  for (const it of [...ju, ...vp, ...vr]) {
    const k = keyOf(it);
    const cur = map.get(k);
    if (!cur) { map.set(k, { ...it, srcs: [it.src] }); continue; }
    for (const f of ['pnu', 'road', 'jibun', 'building', 'zip']) if (!cur[f] && it[f]) cur[f] = it[f];
    if (cur.lon == null && it.lon != null) { cur.lon = it.lon; cur.lat = it.lat; }
    cur.srcs.push(it.src);
  }
  const items = [...map.values()].slice(0, 12).map(({ src, ...rest }) => rest);
  return json({ ok: true, query: q, items, notes, sources: ['행정안전부 도로명주소 검색 API', '국토교통부 브이월드 검색 API'] }, 200, 3600);
}
