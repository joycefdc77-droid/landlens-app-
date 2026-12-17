/* GET /api/v1/plans?lon=&lat=&radius= — 주변 2030·2040 계획 거점 (정적 근거 자료에서 계산) */
import { json, err } from '../../_lib/common.js';

const R = 6371.0088;
const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const dLat = r(b[1] - a[1]), dLon = r(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
export function sourceStatus(sources) {
  const hosts = (sources || []).map(([, u]) => { try { return new URL(u).host; } catch (e) { return ''; } });
  const gov = hosts.filter((h) => /\.go\.kr$/.test(h)).length;
  if (gov) return { status: 'official', basis: `공공기관 원문 ${gov}건` + (hosts.length > gov ? ` · 보도 ${hosts.length - gov}건` : '') };
  if (hosts.length) return { status: 'estimated', basis: `언론 보도 ${hosts.length}건` };
  return { status: 'unknown', basis: '출처 없음' };
}

async function asset(ctx, path) {
  const u = new URL(path, ctx.request.url);
  const r = ctx.env.ASSETS ? await ctx.env.ASSETS.fetch(u) : await fetch(u);
  if (!r.ok) throw new Error('자료 파일을 읽지 못했습니다: ' + path);
  return r.json();
}

export async function onRequestGet(ctx) {
  const sp = new URL(ctx.request.url).searchParams;
  const lon = +sp.get('lon'), lat = +sp.get('lat');
  if (!isFinite(lon) || !isFinite(lat) || lon < 124 || lon > 132 || lat < 33 || lat > 39) return err('bad_point', 'lon, lat(경위도, 한국 범위)를 넣으세요.');
  const radius = Math.min(Math.max(+sp.get('radius') || 5, 0.5), 20);
  let axes, ev;
  try { [axes, ev] = await Promise.all([asset(ctx, '/data/axes.json'), asset(ctx, '/data/evidence.json')]); }
  catch (e) { return err('data', e.message, 500); }
  const nodes = (axes.nodes || []).map((n) => ({ n, d: km([lon, lat], [n.lon, n.lat]) })).filter((x) => x.d <= radius).sort((a, b) => a.d - b.d)
    .map(({ n, d }) => {
      const s = sourceStatus(n.sources);
      return {
        id: n.id, name: n.name, city: n.city, stage: n.stage, stageNote: n.stageNote,
        distanceKm: Math.round(d * 100) / 100, distanceNote: '직선거리(계산값)',
        evidence: { status: s.status, basis: s.basis, checked: ev.checked },
        location: { lon: n.lon, lat: n.lat, status: 'estimated', note: n.coordNote },
        sources: (n.sources || []).map(([name, url]) => ({ name, url })),
      };
    });
  return json({
    ok: true, point: { lon, lat }, radiusKm: radius, count: nodes.length, checked: ev.checked, nodes,
    stageNote: "stage(확정·추진·검토)는 원문에 적힌 절차 단계이며, 정보의 확실성(evidence.status)과는 다른 값입니다.",
    disclaimer: '계획 거점과의 직선거리입니다. 개별 필지의 계획 적용 여부는 토지이음에서 확인하세요.',
  }, 200, 3600);
}
