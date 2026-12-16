/* LandLens · 필지 정보  GET /api/parcel?pnu=4159012600109670164   또는 ?lon=127.09&lat=37.19
 *   &around=1  주변 필지 경계(반경 약 150 m)도 함께
 * 자료 (모두 국토교통부 브이월드, 공식 → status: 'official')
 *   - 연속지적도 LP_PA_CBND_BUBUN: 필지 경계, 지번, 공시지가(jiga)
 *   - 토지특성 getLandCharacteristics: 지목, 면적, 용도지역, 이용상황, 지형, 도로접면, 공시지가
 *   - 토지이용계획 getLandUseAttr: 용도지역·지구·구역 목록과 포함/저촉 여부
 */
import { json, err, cachedFetch, vworldBase, firstObjArray, official } from '../_lib/common.js';

const VW_DATA = 'https://api.vworld.kr/req/data';
const NED = 'https://api.vworld.kr/ned/data';
const DAY = 86400;

const vwq = (vb) => `&key=${encodeURIComponent(vb.key)}&domain=${encodeURIComponent(vb.domain)}`;

async function cadastral(ctx, vb, filter, size) {
  const u = `${VW_DATA}?service=data&version=2.0&request=GetFeature&data=LP_PA_CBND_BUBUN&format=json&errorformat=json` +
    `&size=${size}&page=1&geometry=true&attribute=true&crs=EPSG:4326&${filter}${vwq(vb)}`;
  const { data } = await cachedFetch(ctx, u, 30 * DAY);
  const r = data && data.response;
  if (!r || r.status === 'NOT_FOUND') return [];
  if (r.status !== 'OK') throw new Error('연속지적도: ' + ((r.error && (r.error.text || r.error.code)) || r.status));
  return (r.result && r.result.featureCollection && r.result.featureCollection.features) || [];
}

/* (Multi)Polygon → 바깥 고리 목록 [[lon,lat],...] (좌표 7자리) */
function outerRings(g) {
  if (!g) return [];
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.map((p) => (p[0] || []).map(([x, y]) => [Math.round(x * 1e7) / 1e7, Math.round(y * 1e7) / 1e7])).filter((r) => r.length >= 4);
}
function centroid(rings) {
  let sx = 0, sy = 0, n = 0;
  rings.forEach((r) => r.forEach(([x, y]) => { sx += x; sy += y; n++; }));
  return n ? [sx / n, sy / n] : null;
}

async function ned(ctx, vb, op, params) {
  const u = `${NED}/${op}?format=json&numOfRows=100&pageNo=1&${params}${vwq(vb)}`;
  const { data } = await cachedFetch(ctx, u, 30 * DAY);
  if (data && data.response && data.response.status && data.response.status !== 'OK') {
    throw new Error(op + ': ' + ((data.response.error && data.response.error.text) || data.response.status));
  }
  return firstObjArray(data) || [];
}

async function characteristics(ctx, vb, pnu) {
  const y = new Date().getFullYear();
  for (const yr of [y, y - 1, y - 2]) {
    const rows = await ned(ctx, vb, 'getLandCharacteristics', `pnu=${pnu}&stdrYear=${yr}`).catch(() => []);
    if (rows.length) return rows.sort((a, b) => String(b.stdrYear || '').localeCompare(String(a.stdrYear || '')))[0];
  }
  return null;
}

export async function onRequestGet(ctx) {
  const sp = new URL(ctx.request.url).searchParams;
  const vb = vworldBase(ctx.env, ctx.request);
  if (!vb) return err('not_configured', '서버에 브이월드 키(VWORLD_KEY)가 설정되지 않았습니다.', 503);

  let pnu = (sp.get('pnu') || '').trim();
  const lon = parseFloat(sp.get('lon')), lat = parseFloat(sp.get('lat'));
  if (pnu && !/^\d{19}$/.test(pnu)) return err('bad_pnu', 'PNU는 숫자 19자리입니다.');
  if (!pnu && !(lon > 124 && lon < 132 && lat > 33 && lat < 39)) return err('bad_point', 'pnu 또는 한국 안의 lon·lat을 주세요.');

  try {
    const feats = pnu
      ? await cadastral(ctx, vb, `attrFilter=pnu:=:${pnu}`, 1)
      : await cadastral(ctx, vb, `geomFilter=POINT(${lon} ${lat})`, 1);
    if (!feats.length) return err('not_found', '해당 위치·지번의 필지를 찾지 못했습니다.', 404);
    const f = feats[0], p = f.properties || {};
    pnu = String(p.pnu || pnu);
    const rings = outerRings(f.geometry);
    const center = centroid(rings);

    const [ch, uses, around] = await Promise.all([
      characteristics(ctx, vb, pnu).catch((e) => ({ __err: e.message })),
      ned(ctx, vb, 'getLandUseAttr', `pnu=${pnu}`).catch((e) => ({ __err: e.message })),
      sp.get('around') && center ? (() => {
        const dLon = 150 / (111320 * Math.cos((center[1] * Math.PI) / 180)), dLat = 150 / 110574;
        return cadastral(ctx, vb, `geomFilter=BOX(${center[0] - dLon},${center[1] - dLat},${center[0] + dLon},${center[1] + dLat})`, 1000)
          .catch(() => []);
      })() : Promise.resolve([]),
    ]);

    const SRC_CB = '국토교통부 연속지적도(브이월드 LP_PA_CBND_BUBUN)';
    const SRC_CH = '국토교통부 토지특성정보(브이월드)';
    const SRC_LU = '국토교통부 토지이용계획정보(브이월드)';
    const gosi = p.gosi_year ? `${p.gosi_year}-${String(p.gosi_month || '01').padStart(2, '0')}` : undefined;
    const c = ch && !ch.__err ? ch : null;
    const chAsOf = c ? (c.lastUpdtDt || (c.stdrYear ? c.stdrYear + '년 기준' : undefined)) : undefined;
    const num = (v) => (v == null || v === '' ? null : +v);

    const facts = {
      address: official(p.addr || null, SRC_CB),
      jibun: official(p.jibun || null, SRC_CB),
      landCategory: official(c && c.lndcgrCodeNm, SRC_CH, chAsOf),
      areaM2: official(c && num(c.lndpclAr), SRC_CH, chAsOf),
      zoning: official(c && [c.prposArea1Nm, c.prposArea2Nm].filter((v) => v && v !== '지정되지않음').join(' · '), SRC_CH, chAsOf),
      landUse: official(c && c.ladUseSittnNm, SRC_CH, chAsOf),
      terrain: official(c && [c.tpgrphHgCodeNm, c.tpgrphFrmCodeNm].filter(Boolean).join(' · '), SRC_CH, chAsOf),
      roadSide: official(c && c.roadSideCodeNm, SRC_CH, chAsOf),
      officialPricePerM2: official(num(c && c.pblntfPclnd) ?? num(p.jiga), c && c.pblntfPclnd ? SRC_CH : SRC_CB + ' jiga', c && c.stdrYear ? c.stdrYear + '년 기준' : gosi),
    };
    const plans = Array.isArray(uses) ? uses.map((u) => ({
      name: u.prposAreaDstrcCodeNm || u.prposAreaDstrcNm || '',
      relation: u.cnflcAtNm || '',
      asOf: u.lastUpdtDt || u.registDt || undefined,
    })).filter((u) => u.name) : [];

    return json({
      ok: true, pnu, center, rings,
      facts,
      landUsePlans: { status: plans.length ? 'official' : (uses && uses.__err ? 'unknown' : 'official'), source: SRC_LU, items: plans,
        ...(uses && uses.__err ? { note: uses.__err } : {}) },
      neighbors: around.filter((g) => (g.properties || {}).pnu !== pnu).slice(0, 800)
        .map((g) => ({ pnu: (g.properties || {}).pnu, jibun: (g.properties || {}).jibun, rings: outerRings(g.geometry) })),
      notes: [ch && ch.__err ? '토지특성: ' + ch.__err : null].filter(Boolean),
      disclaimer: '공공데이터를 그대로 옮긴 참고 정보입니다. 거래·인허가 전 토지이용계획확인원(토지이음)과 등기부를 확인하세요.',
      links: { eum: `https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?isNoScr=script&mode=search&pnu=${pnu}` },
    }, 200, 3600);
  } catch (e) {
    return err('upstream', e.message, 502);
  }
}
