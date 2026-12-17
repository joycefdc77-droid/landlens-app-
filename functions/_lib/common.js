/* LandLens · 서버 함수 공용 도구 (Cloudflare Pages Functions)
 * - 키는 env 에서만 읽고 응답·로그에 넣지 않는다.
 * - 공공 API 응답은 Cache API 로 캐시해 무료 한도를 아낀다.
 */
export const json = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    'Access-Control-Allow-Origin': '*',
  },
});

export const err = (code, message, status = 400) => json({ ok: false, error: { code, message } }, status);

/* 키를 지운 URL (오류 메시지용) */
export const safeUrl = (u) => String(u).replace(/(key|confmKey)=[^&]*/gi, '$1=***');

/** 공공 API GET (+ 캐시). 캐시 키는 키 값을 뺀 URL */
export async function cachedFetch(ctx, url, ttl, init) {
  const cacheKey = new Request('https://cache.landlens/' + encodeURIComponent(safeUrl(url)));
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return { data: await hit.json(), cached: true };
  }
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 15000);
  let res;
  try {
    const { cacheIf, ...fi } = init || {};
    res = await fetch(url, { ...fi, signal: ac.signal, headers: { Accept: 'application/json', ...(fi.headers || {}) } });
  } catch (e) {
    throw new Error('외부 API 응답 없음 (' + (e.name === 'AbortError' ? '시간 초과' : e.message) + ')');
  } finally { clearTimeout(tm); }
  const text = await res.text();
  if (!res.ok) throw new Error(`외부 API HTTP ${res.status}`);
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('외부 API가 JSON이 아닌 응답을 보냈습니다: ' + text.slice(0, 120)); }
  const okToCache = !(init && typeof init.cacheIf === 'function') || init.cacheIf(data);
  if (cache && ttl && okToCache) {
    const put = new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttl}` } });
    ctx.waitUntil(cache.put(cacheKey, put));
  }
  return { data, cached: false };
}

/** 응답 안에서 처음 나오는 '객체 배열'을 찾는다 (NED API 등 응답 키 이름이 제각각인 경우 대비) */
export function firstObjArray(o, depth = 0) {
  if (!o || depth > 6) return null;
  if (Array.isArray(o)) return o.length && typeof o[0] === 'object' ? o : null;
  if (typeof o === 'object') for (const k of Object.keys(o)) { const r = firstObjArray(o[k], depth + 1); if (r) return r; }
  return null;
}

/** 브이월드 공통 파라미터: domain 은 키 발급 때 등록한 서비스 URL 과 같아야 한다 */
export function vworldBase(env, request) {
  const key = (env.VWORLD_KEY || '').trim();
  if (!key) return null;
  const domain = env.VWORLD_DOMAIN || new URL(request.url).origin;
  return { key, domain };
}

/** 정보 상태 Fact (AGENTS.md §3) */
export const official = (value, source, asOf) => (value == null || value === ''
  ? { value: null, status: 'unknown', source }
  : { value, status: 'official', source, ...(asOf ? { asOf } : {}) });

/** 지번 문자열 → PNU 19자리 (법정동코드10 + 산여부1 + 본번4 + 부번4) */
export function makePnu(admCd, mtYn, main, sub) {
  if (!/^\d{10}$/.test(String(admCd || ''))) return null;
  const m = String(parseInt(main, 10) || 0).padStart(4, '0');
  const s = String(parseInt(sub, 10) || 0).padStart(4, '0');
  return String(admCd) + (String(mtYn) === '1' ? '2' : '1') + m + s;
}
