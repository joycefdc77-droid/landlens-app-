/* LandLens · 국토교통부 실거래가  GET /api/trade?kind=apt|land&lawd=41597&ym=202611[&months=3][&umd=여울동]
 * 공공데이터포털(data.go.kr) 키: env.DATA_GO_KR_KEY (Decoding 키). 키는 응답·오류에 넣지 않는다.
 * 같은 시군구·같은 달 응답은 캐시(지난달 이전 7일, 이번 달 6시간)해 무료 한도(일 1,000회)를 아낀다.
 */
import { json, err, safeUrl } from '../_lib/common.js';
import { sameSite, partnerOf } from '../_lib/auth.js';

const EP = {
  apt: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade',
  land: 'https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade',
};
const SRC = {
  apt: '국토교통부 아파트 매매 실거래가 자료(공공데이터포털)',
  land: '국토교통부 토지 매매 실거래가 자료(공공데이터포털)',
};

/* 아주 작은 XML 파서: <item>…</item> 안의 <tag>값</tag> 만 읽는다 */
const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
export function parseItems(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const o = {};
    for (const t of m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)) o[t[1]] = unxml(t[2]);
    items.push(o);
  }
  const tag = (n) => { const r = xml.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)); return r ? unxml(r[1]) : ''; };
  return { items, resultCode: tag('resultCode'), resultMsg: tag('resultMsg'), totalCount: +tag('totalCount') || 0, authMsg: tag('returnAuthMsg') };
}

const num = (v) => { const n = Number(String(v || '').replace(/,/g, '')); return Number.isFinite(n) && String(v).trim() !== '' ? n : null; };
const pick = (o, ...ks) => { for (const k of ks) if (o[k] != null && o[k] !== '') return o[k]; return ''; };

export function normalize(kind, it) {
  const y = pick(it, 'dealYear', '년'), m = pick(it, 'dealMonth', '월'), d = pick(it, 'dealDay', '일');
  const date = y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  const priceMan = num(pick(it, 'dealAmount', '거래금액'));                 // 만원
  const cancelled = !!String(pick(it, 'cdealType', '해제여부')).trim();       // 'O' = 해제된 거래
  const base = { date, priceWon: priceMan == null ? null : priceMan * 10000, umd: pick(it, 'umdNm', '법정동'), jibun: pick(it, 'jibun', '지번'),
    dealType: pick(it, 'dealingGbn', '거래유형'), cancelled };
  if (kind === 'apt') {
    const area = num(pick(it, 'excluUseAr', '전용면적'));
    return Object.assign(base, { name: pick(it, 'aptNm', '아파트'), areaM2: area, floor: num(pick(it, 'floor', '층')), built: num(pick(it, 'buildYear', '건축년도')),
      perM2: area && priceMan ? Math.round((priceMan * 10000) / area) : null });
  }
  const area = num(pick(it, 'dealArea', '거래면적'));
  return Object.assign(base, { jimok: pick(it, 'jimok', '지목'), landUse: pick(it, 'landUse', '용도지역'), areaM2: area, share: pick(it, 'shareDealingType', '지분거래구분'),
    perM2: area && priceMan ? Math.round((priceMan * 10000) / area) : null });
}

function months(ym, n) {
  let y = +ym.slice(0, 4), m = +ym.slice(4, 6); const out = [];
  for (let i = 0; i < n; i++) { out.push(`${y}${String(m).padStart(2, '0')}`); m--; if (!m) { m = 12; y--; } }
  return out;
}
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2); };

async function fetchMonth(ctx, kind, lawd, ym, key) {
  const url = `${EP[kind]}?serviceKey=${encodeURIComponent(key)}&LAWD_CD=${lawd}&DEAL_YMD=${ym}&pageNo=1&numOfRows=1000`;
  const now = new Date(Date.now() + 9 * 3600e3), cur = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const ttl = ym >= cur ? 6 * 3600 : 7 * 86400;
  const cacheKey = new Request('https://cache.landlens/trade/' + kind + '/' + lawd + '/' + ym);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) { const hit = await cache.match(cacheKey); if (hit) return hit.json(); }
  // 공공데이터포털은 가끔 느리다: 25초 기다리고, 시간 초과·5xx면 한 번 더
  let text, status;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 25000);
    try { const r = await fetch(url, { signal: ac.signal }); status = r.status; text = await r.text(); }
    catch (e) { status = 0; text = ''; if (attempt) throw new Error('실거래가 API 응답 없음 (' + (e.name === 'AbortError' ? '시간 초과' : e.message) + ')'); }
    finally { clearTimeout(tm); }
    if (status && status < 500) break;
  }
  const p = parseItems(text || '');
  if (status !== 200 || p.authMsg || !/<response>/.test(text || '') || (p.resultCode && !/^0+$/.test(p.resultCode))) {
    const msg = p.authMsg || p.resultMsg || (text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || ('HTTP ' + status);
    throw new Error('실거래가 API: ' + safeUrl(msg));
  }
  const data = { ym, total: p.totalCount, items: p.items.map((it) => normalize(kind, it)) };
  if (cache) ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` } })));
  return data;
}

export async function onRequestGet(ctx) {
  // 무료 한도를 지키기 위해 우리 화면 또는 등록된 파트너만 쓴다
  if (!sameSite(ctx.request) && !partnerOf(ctx.request, ctx.env).partner) return err('forbidden', '이 API는 랜드렌즈 화면 또는 등록된 파트너 키로만 쓸 수 있습니다. /api/v1 을 보세요.', 403);
  return tradeHandler(ctx);
}

export async function tradeHandler(ctx) {
  const sp = new URL(ctx.request.url).searchParams;
  const key = (ctx.env.DATA_GO_KR_KEY || '').trim();
  if (!key) return err('not_configured', '서버에 DATA_GO_KR_KEY가 없습니다.', 503);
  const kind = sp.get('kind') === 'land' ? 'land' : 'apt';
  const lawd = (sp.get('lawd') || '').trim();
  if (!/^\d{5}$/.test(lawd)) return err('bad_lawd', '시군구코드(lawd)는 5자리 숫자입니다. PNU 앞 5자리를 쓰세요.');
  const now = new Date(Date.now() + 9 * 3600e3);
  const ym = /^\d{6}$/.test(sp.get('ym') || '') ? sp.get('ym') : `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const n = Math.min(Math.max(parseInt(sp.get('months') || '3', 10) || 3, 1), 6);
  const umd = (sp.get('umd') || '').trim();

  const results = await Promise.all(months(ym, n).map((m) => fetchMonth(ctx, kind, lawd, m, key).then((d) => d, (e) => ({ ym: m, error: e.message, items: [] }))));
  const errors = results.filter((r) => r.error);
  if (errors.length === results.length) return err('upstream', errors[0].error, 502);

  let items = results.flatMap((r) => r.items).filter((t) => !t.cancelled);
  const cancelled = results.flatMap((r) => r.items).length - items.length;
  if (umd) items = items.filter((t) => t.umd === umd);
  items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const per = items.map((t) => t.perM2).filter((v) => v != null);

  return json({
    ok: true, kind, lawd, umd: umd || null, months: results.map((r) => r.ym),
    count: items.length,
    summary: { medianPerM2: median(per), status: per.length ? 'official' : 'unknown', note: '해제된 거래 제외 · 신고가 기준(시세 아님)' },
    items: items.slice(0, 300),
    notes: [cancelled ? `해제된 거래 ${cancelled}건은 뺐습니다.` : null, ...errors.map((e) => `${e.ym}: ${e.error}`)].filter(Boolean),
    source: SRC[kind], status: 'official',
    disclaimer: '실거래 신고 자료입니다. 신고 지연(최대 30일)으로 최근 달은 적게 보일 수 있고, 지번 일부는 가려져 있습니다.',
  }, 200, 3600);
}
