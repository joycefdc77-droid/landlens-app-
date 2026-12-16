/* LandLens · 브라우저용 브이월드 설정  GET /api/vworld-config
 * 브이월드 API는 해외·클라우드 서버 IP의 요청을 막아(Cloudflare에서 HTTP 520) 브라우저가 JSONP로 직접 부른다.
 * 브이월드 인증키는 '등록한 서비스 URL(도메인)'에서만 쓰도록 발급되는 브라우저용 키라서, 이 사이트 화면에만 건넨다.
 * (다른 사이트에서 이 주소를 부르면 돌려주지 않는다)
 */
export async function onRequestGet({ env, request }) {
  const url = new URL(request.url);
  const ref = request.headers.get('Referer') || request.headers.get('Origin') || '';
  let refHost = '';
  try { refHost = new URL(ref).host; } catch (e) { /* noop */ }
  const allowed = refHost === url.host || /(^|\.)localhost(:\d+)?$/.test(refHost);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' };
  if (!allowed) return new Response(JSON.stringify({ ok: false, error: { code: 'forbidden', message: '이 사이트 화면에서만 씁니다.' } }), { status: 403, headers });
  if (!env.VWORLD_KEY) return new Response(JSON.stringify({ ok: false, error: { code: 'not_configured', message: 'VWORLD_KEY 없음' } }), { status: 503, headers });
  return new Response(JSON.stringify({ ok: true, key: String(env.VWORLD_KEY).trim(), domain: env.VWORLD_DOMAIN || url.origin }), { headers });
}
