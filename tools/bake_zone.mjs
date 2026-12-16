#!/usr/bin/env node
/* LandLens 0.4 · 구역 3D 지도 데이터 굽기 (Overpass API → data/zones.json)
 *
 * 사용: node tools/bake_zone.mjs <key> <lat> <lon> <radius_m>
 *   예) node tools/bake_zone.mjs hs 37.19986205 127.0954914 1000
 *
 * - 건물: way + multipolygon relation(외곽 고리)까지 받는다. 높이·층수는 OSM 태그만 저장(추정값은 앱이 화면에서 계산).
 * - 도로·철도·역·면(공원·물·녹지·용도)을 함께 받는다.
 * - 자료: © OpenStreetMap 기여자, ODbL 1.0. 결과 파일은 ODbL 적용 대상이다.
 * - 다중 미러 재시도 구조는 muzbox1973/osm-real-buildings-3d-town (MIT, © 2026 GPT PARK)의 overpass()를 참고했다.
 */
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZONES = join(ROOT, 'data', 'zones.json');
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const UA = 'LandLens/0.4 zone baker (ODbL attribution kept)';

const [key, latS, lonS, rS] = process.argv.slice(2);
if (!key || !latS || !lonS) {
  console.error('사용: node tools/bake_zone.mjs <key> <lat> <lon> [radius_m=1000]');
  process.exit(1);
}
const lat = +latS, lon = +lonS, R = +(rS || 1000);

const a = `around:${R},${lat.toFixed(7)},${lon.toFixed(7)}`;
const QUERY = `[out:json][timeout:170];(
way["building"](${a});
relation["building"]["type"="multipolygon"](${a});
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${a});
way["railway"~"^(rail|subway|light_rail|monorail|narrow_gauge|tram)$"](${a});
node["railway"="station"](around:${Math.round(R * 1.1)},${lat.toFixed(7)},${lon.toFixed(7)});
way["leisure"~"^(park|garden|playground|pitch|track|stadium|golf_course)$"](${a});
way["landuse"~"^(forest|grass|meadow|cemetery|farmland|residential|construction|commercial|retail|industrial)$"](${a});
way["natural"~"^(wood|water)$"](${a});
relation["natural"="water"]["type"="multipolygon"](${a});
);out geom meta qt;`;

async function overpass(q) {
  let last = '';
  for (let round = 0; round < 2; round++) {
    for (const url of MIRRORS) {
      const ac = new AbortController();
      const tm = setTimeout(() => ac.abort(), 180000);
      try {
        process.stderr.write(`· ${url.split('/')[2]} 요청 중…\n`);
        const res = await fetch(url, {
          method: 'POST', signal: ac.signal,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
          body: 'data=' + encodeURIComponent(q),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        const js = JSON.parse(text);
        if (js.remark && /error|timed out|memory/i.test(js.remark)) throw new Error(js.remark.slice(0, 100));
        return { js, raw: text, url };
      } catch (e) {
        last = url.split('/')[2] + ': ' + (e.name === 'AbortError' ? 'timeout' : e.message);
        process.stderr.write(`  실패 ${last}\n`);
      } finally { clearTimeout(tm); }
    }
    await new Promise((r) => setTimeout(r, 15000));
  }
  throw new Error('Overpass 실패: ' + last);
}

const rad = (d) => (d * Math.PI) / 180;
function ringAreaM2(ring) {
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / Math.max(1, ring.length);
  const kx = 111320 * Math.abs(Math.cos(rad(lat0))), ky = 110574;
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    s += p[0] * kx * q[1] * ky - q[0] * kx * p[1] * ky;
  }
  return Math.abs(s / 2);
}
const r7 = (v) => Math.round(v * 1e7) / 1e7;
const pt = (p) => [r7(p.lon), r7(p.lat)];

/* relation 외곽 멤버(way 조각)를 이어 닫힌 고리로 만든다 */
function joinRings(members) {
  const segs = members.filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === '') && m.geometry && m.geometry.length > 1)
    .map((m) => m.geometry.map(pt));
  const rings = [];
  const key = (p) => p[0] + ',' + p[1];
  while (segs.length) {
    let cur = segs.shift();
    let guard = 0;
    while (key(cur[0]) !== key(cur[cur.length - 1]) && guard++ < 500) {
      const end = key(cur[cur.length - 1]);
      const i = segs.findIndex((s) => key(s[0]) === end || key(s[s.length - 1]) === end);
      if (i < 0) break;
      let s = segs.splice(i, 1)[0];
      if (key(s[0]) !== end) s = s.slice().reverse();
      cur = cur.concat(s.slice(1));
    }
    if (cur.length >= 4 && key(cur[0]) === key(cur[cur.length - 1])) rings.push(cur.slice(0, -1));
  }
  return rings;
}

function areaKindOf(t) {
  const lei = t.leisure;
  if (lei === 'park' || lei === 'garden') return 'park';
  if (lei === 'playground') return 'playground';
  if (lei === 'pitch' || lei === 'golf_course') return 'pitch';
  if (lei === 'track') return 'track';
  if (lei === 'stadium') return 'stadium';
  if (t.landuse === 'forest' || t.natural === 'wood') return 'wood';
  if (t.natural === 'water') return 'water';
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'cemetery') return 'grass';
  if (t.landuse === 'farmland') return 'farmland';
  if (t.landuse === 'residential') return 'residential';
  if (t.landuse === 'construction') return 'construction';
  if (t.landuse === 'commercial' || t.landuse === 'retail') return 'commercial';
  if (t.landuse === 'industrial') return 'industrial';
  return null;
}

const num = (v) => { const n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return n > 0 ? n : null; };

function parse(js) {
  const out = { buildings: [], roads: [], rails: [], stations: [], areas: [] };
  const seen = new Set();
  for (const el of js.elements) {
    const t = el.tags || {};
    const date = (el.timestamp || '').slice(0, 10);
    if (el.type === 'node') {
      if (t.railway === 'station' && !seen.has('n' + el.id)) {
        seen.add('n' + el.id);
        out.stations.push({ id: String(el.id), name: t['name:ko'] || t.name || '', lat: r7(el.lat), lon: r7(el.lon), kind: t.station || 'rail' });
      }
      continue;
    }
    let rings = [];
    if (el.type === 'relation') rings = joinRings(el.members || []);
    else if (el.geometry && el.geometry.length > 1) {
      const pts = el.geometry.map(pt);
      if (t.building || areaKindOf(t)) { if (pts.length >= 4) rings = [pts.slice(0, -1)]; }
      else rings = [pts]; // 선형(도로·철도)
    }
    if (!rings.length) continue;

    if (t.building) {
      rings.forEach((ring, i) => {
        if (ringAreaM2(ring) < 15) return;
        out.buildings.push({
          id: (el.type === 'relation' ? 'r' : '') + el.id + (i ? '-' + i : ''),
          name: t['name:ko'] || t.name || '',
          height: num(t.height), levels: num(t['building:levels']),
          kind: t.building || 'yes', date, ring,
        });
      });
      continue;
    }
    if (t.highway) {
      out.roads.push({ type: t.highway, name: t.name || '', bridge: !!t.bridge && t.bridge !== 'no', tunnel: !!t.tunnel && t.tunnel !== 'no', pts: rings[0] });
      continue;
    }
    if (t.railway) {
      if (['yard', 'siding', 'spur', 'crossover'].includes(t.service)) continue;
      const under = (!!t.tunnel && t.tunnel !== 'no') || t.location === 'underground' || parseFloat(t.layer || 0) < 0;
      out.rails.push({ id: String(el.id), name: t.name || '', kind: t.railway, under, bridge: !!t.bridge && t.bridge !== 'no', pts: rings[0] });
      continue;
    }
    const kind = areaKindOf(t);
    if (kind) rings.forEach((ring) => { if (ringAreaM2(ring) >= 900) out.areas.push({ kind, name: t.name || '', ring }); });
  }
  return out;
}

const { js, raw, url } = await overpass(QUERY);
const parsed = parse(js);
const file = JSON.parse(readFileSync(ZONES, 'utf8'));
file.zones[key] = {
  center: [r7(lon), r7(lat)],
  radius: R,
  fetched: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' KST',
  source: 'Overpass API (' + url.split('/')[2] + ') · OpenStreetMap',
  license: 'ODbL 1.0 · © OpenStreetMap 기여자',
  rawSHA256: createHash('sha256').update(raw).digest('hex'),
  osmBase: (js.osm3s && js.osm3s.timestamp_osm_base) || '',
  ...parsed,
};
const tmp = ZONES + '.tmp';
writeFileSync(tmp, JSON.stringify(file, null, 0));
renameSync(tmp, ZONES);
const tagged = parsed.buildings.filter((b) => b.height || b.levels).length;
console.log(`${key}: 건물 ${parsed.buildings.length}(높이·층수 태그 ${tagged}) · 도로 ${parsed.roads.length} · 철도 ${parsed.rails.length} · 역 ${parsed.stations.length} · 면 ${parsed.areas.length}`);
