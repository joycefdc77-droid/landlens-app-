/* LandLens · 서버 설정 점검. 키 값은 절대 돌려주지 않고, 설정 여부와 길이 범위만 알려 준다. */
export default async () => {
  const has = (k) => {
    const v = process.env[k] || '';
    return { set: v.length > 0, looksValid: v.length >= 16 };
  };
  return Response.json({
    ok: true,
    version: '0.4',
    keys: { VWORLD_KEY: has('VWORLD_KEY'), JUSO_KEY: has('JUSO_KEY') },
    time: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
};
