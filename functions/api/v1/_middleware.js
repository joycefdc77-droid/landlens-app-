/* LandLens 파트너 API v1 공통: 키 확인 · CORS · 사용 기록(헤더) */
import { partnerOf } from '../../_lib/auth.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-LandLens-Key, Content-Type', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
const out = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });

export async function onRequest(ctx) {
  if (ctx.request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = new URL(ctx.request.url).pathname.replace(/\/+$/, '');
  if (path === '/api/v1') return ctx.next(); // 안내 문서는 공개
  const { configured, partner } = partnerOf(ctx.request, ctx.env);
  if (!configured) return out({ ok: false, error: { code: 'not_configured', message: '파트너 API가 아직 열리지 않았습니다(PARTNER_KEYS 없음).' } }, 503);
  if (!partner) return out({ ok: false, error: { code: 'unauthorized', message: 'X-LandLens-Key 헤더에 발급받은 파트너 키를 넣으세요.' } }, 401);
  ctx.data.partner = partner;
  const res = await ctx.next();
  const r = new Response(res.body, res);
  Object.entries(CORS).forEach(([k, v]) => r.headers.set(k, v));
  r.headers.set('X-LandLens-Partner', partner);
  return r;
}
