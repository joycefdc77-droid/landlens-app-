/* LandLens · 접근 확인
 * - 우리 화면(같은 사이트)에서 온 요청: Referer/Origin 호스트가 같다
 * - 파트너: X-LandLens-Key 헤더(또는 ?key=)가 env.PARTNER_KEYS 의 키와 같다
 *   PARTNER_KEYS 형식: "이름:키,이름2:키2" (키는 24자 이상 무작위 문자열)
 * 키 값은 응답·로그에 넣지 않는다.
 */
export function sameSite(request) {
  const self = new URL(request.url).host;
  const ref = request.headers.get('Origin') || request.headers.get('Referer') || '';
  let h = '';
  try { h = new URL(ref).host; } catch (e) { return false; }
  return h === self || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** @returns {{configured:boolean, partner:string|null}} */
export function partnerOf(request, env) {
  const raw = String(env.PARTNER_KEYS || '').trim();
  if (!raw) return { configured: false, partner: null };
  const given = (request.headers.get('X-LandLens-Key') || new URL(request.url).searchParams.get('key') || '').trim();
  if (given.length < 24) return { configured: true, partner: null };
  for (const pair of raw.split(',')) {
    const i = pair.indexOf(':');
    if (i < 1) continue;
    const name = pair.slice(0, i).trim(), key = pair.slice(i + 1).trim();
    if (key.length >= 24 && timingSafeEqual(key, given)) return { configured: true, partner: name };
  }
  return { configured: true, partner: null };
}
