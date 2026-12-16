#!/usr/bin/env node
/* LandLens · 정적 실행물이 바로 읽는 data/bundle.js 를 만든다 (tools/build_bundle.py 의 Node 판).
 * 입력: data/places.json, zones.json(maps.json·supplement.json은 dataFrom:'maps' 구역에만), evidence.json, axes.json, auction-samples.json
 * 실행: node tools/build_bundle.mjs
 */
import { readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '0.4';
const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const load = (n) => JSON.parse(readFileSync(join(DATA, n), 'utf8'));

function ringArea(ring) {
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / Math.max(1, ring.length);
  const kx = 111320 * Math.abs(Math.cos((lat0 * Math.PI) / 180)), ky = 110574;
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a[0] * kx * b[1] * ky - b[0] * kx * a[1] * ky;
  }
  return Math.abs(s / 2);
}
const PRIORITY = { water: 0, park: 1, wood: 2, pitch: 3, playground: 3, stadium: 3, school: 4, hospital: 5, track: 5,
  construction: 6, commercial: 7, residential: 8, grass: 9, farmland: 10, parking: 11, industrial: 12 };
function trimAreas(areas, limit = 130, minM2 = 2000) {
  return areas.map((a) => [ringArea(a.ring), a]).filter(([m2]) => m2 >= minM2)
    .sort((x, y) => (PRIORITY[x[1].kind] ?? 20) - (PRIORITY[y[1].kind] ?? 20) || y[0] - x[0])
    .slice(0, limit)
    .map(([, a]) => ({ kind: a.kind, name: a.name || '', ring: a.ring.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]) }));
}
const bld = (b) => ({ id: b.id, name: b.name || '', height: b.height ?? null, levels: b.levels ?? null,
  kind: b.kind || 'yes', date: b.date || '', ring: b.ring });

const maps = load('maps.json');
const supp = load('supplement.json').zones;
const zones = load('zones.json').zones;
const evidence = load('evidence.json');
const axes = load('axes.json');
const places = load('places.json');
const auction = load('auction-samples.json');

const outZones = {};
for (const [key, meta] of Object.entries(places.zones)) {
  let buildings, roads, rails, stations, areas, extent, fetched, source, extra;
  if (meta.dataFrom === 'maps') {
    const src = maps[key], sup = supp[key] || {};
    buildings = src.buildings.map(bld);
    roads = src.roads.map((r) => ({ type: r[4], name: '', pts: [[r[0], r[1]], [r[2], r[3]]] }));
    rails = sup.rails || []; stations = sup.stations || []; areas = trimAreas(sup.areas || []);
    extent = src.box; fetched = src.fetched; source = src.source; extra = { rawSHA256: src.rawSHA256 };
  } else {
    const src = zones[key];
    buildings = src.buildings.map(bld);
    roads = src.roads; rails = src.rails || []; stations = src.stations || []; areas = trimAreas(src.areas || []);
    const c = src.center, dLat = src.radius / 110574, dLon = src.radius / (111320 * Math.cos((c[1] * Math.PI) / 180));
    extent = [+(c[0] - dLon).toFixed(6), +(c[1] - dLat).toFixed(6), +(c[0] + dLon).toFixed(6), +(c[1] + dLat).toFixed(6)];
    fetched = src.fetched; source = src.source; extra = { radius: src.radius, center: src.center, rawSHA256: src.rawSHA256 };
  }
  const counts = { buildings: buildings.length, roads: roads.length, rails: rails.length, stations: stations.length, areas: areas.length,
    heightTagged: buildings.filter((b) => b.height || b.levels).length };
  outZones[key] = {
    key, city: meta.city, label: meta.label, short: meta.short, title: meta.title, order: meta.order,
    center: meta.center, centerNote: meta.centerNote, camera: meta.camera, road: meta.road, lot: meta.lot, change: meta.change || null,
    limits: meta.limits, sources: meta.sources, extent, fetched, source,
    license: 'https://opendatacommons.org/licenses/odbl/1-0/', counts, buildings, roads, rails, stations, areas,
    ...extra,
  };
}

const nodeMap = { '문화복지행정타운 공공청사 15호': 'yi-cityhall', '용인 도시기본계획(안)': 'gi-platform',
  '동탄2 유보지 → C32·C33 주상복합·의료복합 용지': 'hs-medical', '동탄2 의료복합단지 · (가칭)고려대학교 동탄병원': 'hs-medical' };
const plans = evidence.plans.map((p, i) => ({ id: `plan-${i + 1}`, city: p.city, year: p.year, stage: p.stage, event: p.event, date: p.date,
  name: p.name, scope: p.scope, ref: p.ref, detail: p.detail, sources: p.sources, mentionedLocation: p.mentionedLocation ?? null,
  mapNode: nodeMap[p.name] ?? null }));

const now = new Date(Date.now() + 9 * 3600e3).toISOString();
const bundle = {
  version: VERSION, checked: places.checked, generated: now.slice(0, 10) + ' ' + now.slice(11, 16) + ' KST',
  zones: outZones, plans, nodes: axes.nodes, axes: axes.axes, axesNote: axes.note, auction, evidenceChecked: evidence.checked,
  credits: {
    osm: ['OpenStreetMap 기여자', 'https://www.openstreetmap.org/copyright'],
    odbl: ['ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/'],
    three: ['Three.js r128 (MIT)', 'https://github.com/mrdoob/three.js'],
    ref: ['일부 코드: muzbox1973/osm-real-buildings-3d-town (MIT, © 2026 GPT PARK)', 'https://github.com/muzbox1973/osm-real-buildings-3d-town'],
  },
};
const path = join(DATA, 'bundle.js');
writeFileSync(path + '.tmp', `/* LandLens ${VERSION} 데이터 묶음 — tools/build_bundle.mjs 가 생성합니다. 직접 고치지 마십시오.\n   지도 데이터 © OpenStreetMap 기여자, ODbL 1.0. */\nwindow.LANDLENS=${JSON.stringify(bundle)};\n`);
renameSync(path + '.tmp', path);
console.log(`bundle.js ${Math.round(statSync(path).size / 1024)} KiB · 구역 ${Object.keys(outZones).length} · 계획 ${plans.length}`);
for (const [k, z] of Object.entries(outZones)) console.log('  ', k, z.label, JSON.stringify(z.counts));
