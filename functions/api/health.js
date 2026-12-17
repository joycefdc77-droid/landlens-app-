/* LandLens · 서버 설정 점검 (Cloudflare Pages Functions). 키 값은 돌려주지 않고 설정 여부만 알려 준다. */
export async function onRequestGet({ env }) {
  const has = (k) => { const v = env[k] || ''; return { set: v.length > 0, looksValid: v.length >= 16 }; };
  return Response.json({
    ok: true, version: '0.4', platform: 'cloudflare-pages',
    keys: { VWORLD_KEY: has('VWORLD_KEY'), JUSO_KEY: has('JUSO_KEY'), DATA_GO_KR_KEY: has('DATA_GO_KR_KEY'), PARTNER_KEYS: { set: !!(env.PARTNER_KEYS || '').trim(), count: String(env.PARTNER_KEYS || '').split(',').filter((p) => p.includes(':')).length } },
    time: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
