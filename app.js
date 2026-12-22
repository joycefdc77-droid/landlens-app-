/* 랜드렌즈 0.4 · 3D 실건물 지도 + 2030·2040 계획 + 경·공매 + 투자가치 리포트
   자료: 지도 © OpenStreetMap 기여자 (ODbL 1.0) · Three.js r128 (MIT)
   일부 코드: muzbox1973/osm-real-buildings-3d-town (MIT, © 2026 GPT PARK) — height.js·joinRings 등, NOTICE.md 참고 */
(function () {
  'use strict';

  const L = window.LANDLENS;
  if (!L) {
    document.body.innerHTML = '<p style="padding:24px;font:14px sans-serif">데이터 묶음(data/bundle.js)을 읽지 못했습니다. tools/build_bundle.py 를 실행한 뒤 다시 열어 주세요.</p>';
    return;
  }

  /* ────────────────────────── 공용 유틸 ────────────────────────── */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.prototype.slice.call(r.querySelectorAll(s));
  const rad = (d) => (d * Math.PI) / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const R_EARTH = 6371.0088;
  function kmBetween(a, b) { // [lon,lat] 두 점의 대권 직선거리(km)
    const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function kmText(km) {
    if (!isFinite(km)) return '—';
    if (km < 1) return Math.round(km * 1000) + ' m';
    if (km < 10) return km.toFixed(2) + ' km';
    return km.toFixed(1) + ' km';
  }
  function wonText(n) {
    if (n == null) return '미표기';
    const eok = Math.floor(n / 1e8), man = Math.round((n % 1e8) / 1e4);
    return (eok ? eok + '억 ' : '') + (man ? man.toLocaleString('ko-KR') + '만 ' : '') + '원';
  }
  /* 계획 '단계'(확정·추진·검토)는 정보 상태와 다른 축이므로 테두리형으로 구분 */
  function stageBadge(stage) {
    const map = { '확정': ['confirm', '확정'], '추진': ['progress', '추진'], '검토': ['check', '검토'] };
    const [cls, label] = map[stage] || ['unknown', stage || '미표기'];
    return `<span class="badge stage ${cls}" title="원문에 적힌 계획 절차 단계">단계 ${esc(label)}</span>`;
  }
  /* 정보 상태 배지 — 화면 전체 공통 (건물·필지·계획·가격) */
  const INFO = {
    official: ['confirm', '공식 확인', '공공기관 원문·공공데이터로 확인한 값'],
    estimated: ['progress', '추정', '규칙·보도·커뮤니티 자료로 추정한 값'],
    unknown: ['unknown', '미확인', '자료가 없거나 대조하지 않은 값'],
    sample: ['sample', '샘플', '화면 시연용 가짜 값 · 실제 물건 아님'],
    input: ['neutral', '입력값', '사용자가 넣은 값'],
    calc: ['neutral', '계산값', '입력값·공식값으로 계산한 값 · 시세 아님'],
  };
  function infoBadge(st) {
    const [cls, label, tip] = INFO[st] || INFO.unknown;
    return `<span class="badge info ${cls}" title="${esc(tip)}">${label}</span>`;
  }
  function infoLine(st, source, asOf) {
    return `${infoBadge(st)}<span class="fact-src">${esc(source || '')}${asOf ? ' · ' + esc(asOf) : ''}</span>`;
  }
  /* 출처 목록으로 근거 상태 판단: 정부·지자체(go.kr) 원문이 있으면 공식, 보도만 있으면 추정 */
  function sourceStatus(sources) {
    const hosts = (sources || []).map(([, u]) => { try { return new URL(u).host; } catch (e) { return ''; } });
    const gov = hosts.filter((h) => /\.go\.kr$/.test(h)).length;
    if (gov) return { st: 'official', label: `공공기관 원문 ${gov}건${hosts.length > gov ? ' · 보도 ' + (hosts.length - gov) + '건' : ''}` };
    if (hosts.length) return { st: 'estimated', label: `언론 보도 ${hosts.length}건 · 공공기관 원문 미확보` };
    return { st: 'unknown', label: '출처 없음' };
  }
  function srcLinks(sources) {
    if (!sources || !sources.length) return '';
    return `<div class="srcs">${sources.map(([name, url], i) =>
      `<a class="src" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(name)}">${esc(name.length > 26 ? name.slice(0, 25) + '…' : name)}</a>`).join('')}</div>`;
  }
  function status(text, ms = 3400) {
    const el = $('#map-status');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(status._t);
    status._t = setTimeout(() => el.classList.remove('on'), ms);
  }

  /* ────────────────────────── 상태 ────────────────────────── */
  const S = {
    zoneKey: 'hs',
    zone: null,          // 현재 구역 데이터(프리셋 또는 실시간)
    center: [127.0954914, 37.19986205],
    proj: null,
    radius: 1000,
    target: null,        // { lon, lat, label, note, kind }
    theme: 'night',
    labels: true,
    xray: false,
    planYear: 'all',
    planCity: 'city',
    tab: 'plans',
    candidates: [],
    pick: [],
    busy: false,
    // 데모 모드: 경·공매 샘플 물건은 이 모드에서만 보이고 계산기에 들어간다
    demo: /[?&]demo=1\b/.test(location.search) || (function () { try { return localStorage.getItem('ll-demo') === '1'; } catch (e) { return false; } })(),
    trade: null,              // 필지 주변 실거래 { umd, apt, land, error }
    // 0.3 투자가치 리포트 상태 (입력값은 모두 화면 안에서만 쓰고 저장하지 않는다)
    value: {
      itemId: null,
      kind: 'apt',            // apt | land
      appraisal: null,        // 원 단위
      minPrice: null,
      market: null,
      marketSample: false,    // 시세를 감정가로 가정한 시범 입력값인지
      marketSource: null,     // 'sample' | 'input' | 'trade'
      marketNote: '',
      units: { appraisal: 'eok', minPrice: 'eok', market: 'eok' },
      site: null,             // { lon, lat, label, note, source }
      checks: {},
      sample: null,
    },
  };

  /* ────────────────────────── 3D 준비 ────────────────────────── */
  const PAL = {
    day: {
      sky: 0xdfe6ee, ground: 0xd7dbdf, sheet: 0xf1f2f0, grid: 0xc2c8cd, grid2: 0xcfd4d8,
      bKnown: 0xf2eee6, bKnownRoof: 0xd6cfc0, bUnknown: 0xdde4ea, bUnknownRoof: 0xc6cfd8,
      roadMajor: 0x9ca4ae, roadMinor: 0xbcc1c8, roadTunnel: 0xced2d7,
      rail: 0x8a83a2, railSub: 0x3f6fa0, railLight: 0x2f8f76, railUnder: 0x9a92b5,
      water: 0xafd3e4, park: 0xc7dcbb, wood: 0xafcaa0, grass: 0xd6e2c6, farmland: 0xdfdab2,
      residential: 0xe9e6df, commercial: 0xe4d6cf, industrial: 0xd9d9d5, construction: 0xdfd0b4,
      school: 0xdde7d3, hospital: 0xf0dcd8, parking: 0xd5d5d2, playground: 0xe8d9bd,
      pitch: 0xc2dba8, stadium: 0xd6d8cd, track: 0xd2b7a8,
      outline: 0x1f6feb, axis: 0x8b93a3, cone: 0xe0453a,
      sun: 0.72, hemi: 0.5, fogNearMul: 2.0, fogFarMul: 26,
      sunColor: 0xfff4e2, hemiSky: 0xeaf1f8, hemiGround: 0x8e8676, fog: 0xe9eff6,
    },
    /* 밤 — 화면 패널과 같은 깊은 네이비 야경. 지도와 UI가 한 몸처럼 보이게 한다. */
    night: {
      sky: 0x0a1729, ground: 0x02050a, sheet: 0x03080f, grid: 0x0d1c2c, grid2: 0x0a1725,
      bKnown: 0x3f6fa4, bKnownRoof: 0x4f8cc6, bUnknown: 0x35618b, bUnknownRoof: 0x4377a5,
      roadMajor: 0x33587c, roadMinor: 0x25455f, roadTunnel: 0x14293d,
      rail: 0x9f93c9, railSub: 0x4fb0ec, railLight: 0x3fd3ad, railUnder: 0x6d63a0,
      water: 0x051622, park: 0x06180f, wood: 0x05130d, grass: 0x071a11, farmland: 0x0a160e,
      residential: 0x091522, commercial: 0x0b1623, industrial: 0x09161f, construction: 0x0f161d,
      school: 0x071a19, hospital: 0x0e1622, playground: 0x0b161d, parking: 0x09151f,
      pitch: 0x071a10, stadium: 0x0b1722, track: 0x0d1a22,
      outline: 0x38bdf8, axis: 0x3f6388, cone: 0xff8f73,
      sun: 0.72, hemi: 0.56, fogNearMul: 2.4, fogFarMul: 32,
      sunColor: 0xc2daff, hemiSky: 0x33587f, hemiGround: 0x2e4a68, fog: 0x040a12,
    },
  };
  const MAT = {}; // key → THREE.Material

  let renderer, scene, camera, controls, world, overlay, groundMesh, pickMesh;
  let beacons = [], pulseRings = [], axisLines = [];
  let labelList = [];
  const V3 = new THREE.Vector3();

  function mat(key, opts) {
    if (MAT[key]) return MAT[key];
    const o = Object.assign({ color: PAL[S.theme][key] != null ? PAL[S.theme][key] : 0xcccccc }, opts || {});
    const m = new THREE.MeshLambertMaterial(o);
    MAT[key] = m;
    m.userData.key = key;
    return m;
  }

  function initThree() {
    const canvas = $('#scene');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.sRGBEncoding;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(PAL[S.theme].sky);
    scene.fog = new THREE.Fog(PAL[S.theme].fog != null ? PAL[S.theme].fog : PAL[S.theme].sky, 5200, 52000);

    camera = new THREE.PerspectiveCamera(42, 1, 2, 90000);
    camera.position.set(0, 900, 1000);

    controls = new THREE.OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.rotateSpeed = 0.75;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.8;
    controls.maxPolarAngle = Math.PI * 0.492;
    controls.minDistance = 120;
    controls.maxDistance = 42000;
    controls.screenSpacePanning = false;
    controls.target.set(0, 0, 0);

    const hemi = new THREE.HemisphereLight(0xeaf1f8, 0x8e8676, 0.5);
    hemi.name = 'hemi';
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e2, 0.72);
    sun.name = 'sun';
    sun.position.set(-0.55, 1.15, 0.4).multiplyScalar(3000);
    scene.add(sun);

    if (window.innerWidth > 900) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const sun2 = scene.getObjectByName('sun');
      if (sun2) {
        sun2.castShadow = true;
        sun2.shadow.mapSize.set(2048, 2048);
        const k = 1500;
        Object.assign(sun2.shadow.camera, { left: -k, right: k, top: k, bottom: -k, near: 50, far: 9000 });
        sun2.shadow.camera.updateProjectionMatrix();
        sun2.shadow.bias = -0.0006;
        sun2.shadow.normalBias = 2.5;
      }
    }
    world = new THREE.Group();
    overlay = new THREE.Group();
    scene.add(world, overlay);

    const ro = new ResizeObserver(resize); // 패널 폭이 바뀌어도 캔버스가 따라간다
    ro.observe($('#map'));
    window.addEventListener('resize', resize);
    resize();
    animate();
  }

  function resize() {
    const el = $('#map');
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    if (typeof applyViewShift === 'function') applyViewShift();
    else camera.updateProjectionMatrix();
  }

  /* ────────────────────────── 투영 ────────────────────────── */
  function projector(center) {
    const lat0 = center[1];
    const kx = 111320 * Math.cos(rad(lat0));
    const kz = 110574;
    return {
      center,
      x: (lon) => (lon - center[0]) * kx,
      z: (lat) => (lat0 - lat) * kz,
      lon: (x) => center[0] + x / kx,
      lat: (z) => lat0 - z / kz,
      kx, kz,
    };
  }
  function toXY(pts) { // [[lon,lat],...] → [[x,z],...]
    const P = S.proj;
    return pts.map((p) => [P.x(p[0]), P.z(p[1])]);
  }
  function lonLatOf(x, z) { const P = S.proj; return [P.lon(x), P.lat(z)]; }

  /* ────────────────────────── 지오메트리 병합 ────────────────────────── */
  function GeoBucket() { return { chunks: [], n: 0 }; }
  function pushGeometry(bucket, geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.attributes.position ? g.attributes.position.array : null;
    if (!pos || !pos.length) return;
    bucket.chunks.push(pos);
    bucket.n += pos.length;
  }
  function bucketMesh(bucket, material, opts) {
    if (!bucket.n) return null;
    const arr = new Float32Array(bucket.n);
    let o = 0;
    for (const c of bucket.chunks) { arr.set(c, o); o += c.length; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, material);
    m.matrixAutoUpdate = false;
    m.castShadow = !!renderer.shadowMap.enabled;
    m.receiveShadow = true;
    return m;
  }
  function ribbon(pts, width, y) {
    const pos = [];
    const hw = width / 2;
    for (let i = 1; i < pts.length; i++) {
      const [x1, z1] = pts[i - 1], [x2, z2] = pts[i];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const nx = (-dz / len) * hw, nz = (dx / len) * hw;
      const ax = x1 + nx, az = z1 + nz, bx = x1 - nx, bz = z1 - nz;
      const cx = x2 - nx, cz = z2 - nz, dx2 = x2 + nx, dz2 = z2 + nz;
      pos.push(ax, y, az, cx, y, cz, bx, y, bz, ax, y, az, dx2, y, dz2, cx, y, cz);
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.computeVertexNormals();
    return g;
  }
  function flatPolygon(pts, y) {
    const shape = new THREE.Shape();
    pts.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
    let g;
    try { g = new THREE.ShapeGeometry(shape); } catch (e) { return null; }
    g.rotateX(-Math.PI / 2);
    g.translate(0, y, 0);
    return g;
  }
  function extrudeBuilding(ring, height, base) {
    const shape = new THREE.Shape();
    ring.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
    let g;
    try {
      g = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
    } catch (e) { return null; }
    g.rotateX(-Math.PI / 2);
    if (base) g.translate(0, base, 0);
    return g;
  }
  function splitGroups(geo) {
    // ExtrudeGeometry: group 0 = 위·아래 면(지붕), group 1 = 옆면
    const out = { roof: [], side: [] };
    const pos = geo.attributes.position.array;
    for (const gr of geo.groups) {
      const arr = pos.subarray(gr.start * 3, (gr.start + gr.count) * 3);
      (gr.materialIndex ? out.side : out.roof).push(arr);
    }
    return out;
  }
  function nonIndexed(geo) { return geo.index ? geo.toNonIndexed() : geo; }

  /* ────────────────────────── 라벨 ────────────────────────── */
  function clearLabels() {
    const layer = $('#labels');
    layer.innerHTML = '';
    labelList = [];
  }
  function addLabel(text, pos, cls, sub) {
    const el = document.createElement('div');
    el.className = 'lbl ' + (cls || '');
    el.innerHTML = esc(text) + (sub ? ` <span class="stage">${esc(sub)}</span>` : '');
    $('#labels').appendChild(el);
    labelList.push({ el, pos, w: Math.min(240, Math.max(28, text.length * 12)) });
    return el;
  }
  function updateLabels() {
    const w = $('#map').clientWidth, h = $('#map').clientHeight;
    for (const it of labelList) {
      V3.copy(it.pos).project(camera);
      const x = (V3.x * 0.5 + 0.5) * w, y = (-V3.y * 0.5 + 0.5) * h;
      const half = (it.w || 60) / 2;
      if (!S.labels || V3.z > 1 || x + half < 0 || x - half > w || y < -30 || y > h + 30) {
        it.el.style.display = 'none';
        continue;
      }
      it.el.style.display = '';
      it.el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      it.el.style.zIndex = String(2000 - Math.round((V3.z * 0.5 + 0.5) * 1000));
    }
  }

  /* ────────────────────────── 장면 구성 ────────────────────────── */
  const ROADW = {
    motorway: 17, trunk: 15, primary: 13, secondary: 11, tertiary: 9,
    unclassified: 7.5, residential: 7.5, living_street: 6.5, pedestrian: 5.5,
    motorway_link: 7.5, trunk_link: 7.5, primary_link: 7.5, secondary_link: 7, tertiary_link: 7,
  };
  const AREA_PRIORITY = ['water', 'park', 'wood', 'pitch', 'playground', 'stadium', 'school',
    'hospital', 'construction', 'track', 'commercial', 'residential', 'grass', 'farmland', 'parking', 'industrial'];

  function disposeGroup(g) {
    g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    while (g.children.length) g.remove(g.children[0]);
  }

  function buildWorld(zone) {
    disposeGroup(world);
    disposeGroup(overlay);
    clearLabels();
    beacons = []; pulseRings = []; axisLines = []; pickMesh = null;
    // 화면 중심은 '자료가 실제로 있는 범위'(건물·도로)로 잡는다
    let bw = 1e9, bs = 1e9, be = -1e9, bn = -1e9;
    const grow = (lon, lat) => { if (lon < bw) bw = lon; if (lon > be) be = lon; if (lat < bs) bs = lat; if (lat > bn) bn = lat; };
    (zone.buildings || []).forEach((b) => b.ring.forEach((p) => grow(p[0], p[1])));
    (zone.roads || []).forEach((r) => (r.pts || []).forEach((p) => grow(p[0], p[1])));
    const ext0 = zone.extent;
    const vc = be > bw ? [(bw + be) / 2, (bs + bn) / 2]
      : (ext0 ? [(ext0[0] + ext0[2]) / 2, (ext0[1] + ext0[3]) / 2] : zone.center);
    S.proj = projector(vc);
    S.viewCenter = vc;
    const P = S.proj;
    S.viewRX = be > bw ? Math.abs((be - bw) * P.kx) / 2 : 420;
    S.viewRZ = bn > bs ? Math.abs((bn - bs) * P.kz) / 2 : 420;
    S.viewRadius = Math.hypot(S.viewRX, S.viewRZ);

    const bKnown = GeoBucket(), bKnownRoof = GeoBucket(), bUnk = GeoBucket(), bUnkRoof = GeoBucket();
    const roadsMajor = GeoBucket(), roadsMinor = GeoBucket(), roadsTunnel = GeoBucket();
    const railsAbove = GeoBucket(), railsUnder = GeoBucket();
    const areas = {};

    const d = zone.buildings || [];
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    const note = (x, z) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; };

    /* 1) 면(공원·물·녹지) — 가장 아래 */
    let areaLabels = 0;
    (zone.areas || []).forEach((a) => {
      if (a.kind === 'residential') return;
      const pts = toXY(a.ring);
      if (pts.length < 3) return;
      if (ext0) { // 자료 범위 밖으로 크게 뻗은 면은 그리지 않는다(경계 근처는 남긴다)
        const cx0 = pts.reduce((t, q) => t + q[0], 0) / pts.length;
        const cz0 = pts.reduce((t, q) => t + q[1], 0) / pts.length;
        const mx = Math.abs(P.x(ext0[2]) - P.x(ext0[0])) * 0.08;
        const mz = Math.abs(P.z(ext0[1]) - P.z(ext0[3])) * 0.08;
        if (cx0 < P.x(ext0[0]) - mx || cx0 > P.x(ext0[2]) + mx || cz0 < P.z(ext0[3]) - mz || cz0 > P.z(ext0[1]) + mz) return;
      }
      const g = flatPolygon(pts, 0.05);
      if (!g) return;
      const kind = AREA_PRIORITY.indexOf(a.kind) >= 0 ? a.kind : 'grass';
      if (!areas[kind]) areas[kind] = GeoBucket();
      g.translate(0, (AREA_PRIORITY.indexOf(kind) + 1) * 0.012, 0);
      pushGeometry(areas[kind], g);
      if (a.name && a.name.length > 1 && a.kind !== 'farmland') {
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
        const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        if (a.name.length <= 14 && areaLabels < 5) { addLabel(a.name, new THREE.Vector3(cx, 12, cz), 'area'); areaLabels++; }
      }
    });

    /* 2) 도로 */
    (zone.roads || []).forEach((r) => {
      const pts = toXY(r.pts || []);
      if (pts.length < 2) return;
      pts.forEach(([x, z]) => note(x, z));
      const w = ROADW[r.type] || 7;
      const major = /^(motorway|trunk|primary|secondary)/.test(r.type);
      const g = ribbon(pts, w, r.tunnel ? 0.08 : 0.12);
      if (!g) return;
      pushGeometry(r.tunnel ? roadsTunnel : major ? roadsMajor : roadsMinor, g);
    });

    /* 3) 철도 */
    (zone.rails || []).forEach((r) => {
      const pts = toXY(r.pts || []);
      if (pts.length < 2) return;
      const y = r.under ? -7 : r.bridge ? 7 : 0.35;
      const g = ribbon(pts, 3.6, y);
      if (!g) return;
      pushGeometry(r.under ? railsUnder : railsAbove, g);
      const line = ribbon(pts, 1.5, y + 0.06);
      if (line) pushGeometry(r.under ? railsUnder : railsAbove, line);
    });

    /* 4) 건물 */
    const pickList = [];
    const grid = new Map();
    const cell = 120;
    // 높이·층수 판정(태그 → 추정, 상태 배지) — height.js
    const resAreas = (zone.areas || []).filter((a) => a.kind === 'residential' && a.ring && a.ring.length > 2)
      .map((a) => ({ kind: a.kind, name: a.name, ring: toXY(a.ring) }));
    const assessed = window.LandLensHeight.assess(
      d.map((b) => ({ b, ring: toXY(b.ring) })).filter((it) => it.ring.length >= 3), resAreas);
    assessed.forEach((it) => {
      const b = it.b, ring = it.ring, h = it.h, estimated = !it.tagged;
      const geo = extrudeBuilding(ring, h, 0);
      if (!geo) return;
      const parts = splitGroups(geo);
      const known = it.tagged;
      const roofB = known ? bKnownRoof : bUnkRoof;
      const sideB = known ? bKnown : bUnk;
      parts.roof.forEach((arr) => pushArr(roofB, arr));
      parts.side.forEach((arr) => pushArr(sideB, arr));
      let cx = 0, cz = 0, bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
      ring.forEach(([x, z]) => { cx += x; cz += z; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); });
      cx /= ring.length; cz /= ring.length;
      note(bx0, bz0); note(bx1, bz1);
      const item = { b, cx, cz, bbox: [bx0, bx1, bz0, bz1], h, estimated, ring, t: it.t, floors: it.floors, height: it.height };
      pickList.push(item);
      for (let gx = Math.floor(bx0 / cell); gx <= Math.floor(bx1 / cell); gx++) {
        for (let gz = Math.floor(bz0 / cell); gz <= Math.floor(bz1 / cell); gz++) {
          const k = gx + ',' + gz;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(item);
        }
      }
    });
    S.pick = pickList;
    S.pickGrid = grid;
    S.pickCell = cell;

    function pushArr(bucket, arr) { bucket.chunks.push(arr); bucket.n += arr.length; }

    /* 5) 지면 */
    const groundGeo = new THREE.PlaneGeometry(70000, 70000);
    groundGeo.rotateX(-Math.PI / 2);
    groundMesh = new THREE.Mesh(groundGeo, mat('ground', { side: THREE.DoubleSide }));
    groundMesh.position.y = -0.2;
    groundMesh.receiveShadow = true;
    world.add(groundMesh);

    // 자료 범위를 밝은 판으로 표시 (지도 위 모형이 떠 보이지 않게)
    if (zone.extent) {
      const ex = zone.extent;
      const w = (ex[2] - ex[0]) * P.kx, d = (ex[3] - ex[1]) * P.kz;
      const sheetGeo = new THREE.PlaneGeometry(w, d);
      sheetGeo.rotateX(-Math.PI / 2);
      const sheet = new THREE.Mesh(sheetGeo, mat('ground', { side: THREE.DoubleSide }));
      sheet.position.set((P.x(ex[0]) + P.x(ex[2])) / 2, -0.12, (P.z(ex[1]) + P.z(ex[3])) / 2);
      sheet.receiveShadow = true;
      world.add(sheet);
      S.sheet = sheet;
    }

    const gridSize = 24000, div = 48;
    const gridHelper = new THREE.GridHelper(gridSize, div, PAL[S.theme].grid, PAL[S.theme].grid2);
    gridHelper.position.y = -0.1;
    gridHelper.material.transparent = true;
    gridHelper.material.opacity = 0.55;
    gridHelper.name = 'grid';
    world.add(gridHelper);
    S.grid = gridHelper;

    /* 6) 재질별 메시 */
    const add = (bucket, key, opts) => {
      const m = bucketMesh(bucket, mat(key, Object.assign({ side: THREE.DoubleSide }, opts || {})));
      if (m) world.add(m);
      return m;
    };
    Object.keys(areas).forEach((k) => add(areas[k], k, { transparent: true, opacity: 0.2, depthWrite: false }));
    add(roadsMajor, 'roadMajor');
    add(roadsMinor, 'roadMinor');
    add(roadsTunnel, 'roadTunnel', { transparent: true, opacity: 0.45 });
    add(railsAbove, 'rail');
    add(railsUnder, 'railUnder', { transparent: true, opacity: 0.9 });
    const roofKnownMesh = add(bKnownRoof, 'bKnownRoof');
    const roofUnkMesh = add(bUnkRoof, 'bUnknownRoof');
    const sideKnownMesh = add(bKnown, 'bKnown');
    const sideUnkMesh = add(bUnk, 'bUnknown');
    S.buildMeshes = [roofKnownMesh, roofUnkMesh, sideKnownMesh, sideUnkMesh].filter(Boolean);

    /* 7) 자료 범위 테두리 */
    const ext = zone.extent;
    if (ext) {
      const x0 = P.x(ext[0]), x1 = P.x(ext[2]), z0 = P.z(ext[3]), z1 = P.z(ext[1]);
      const pts = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts.map(([x, z]) => new THREE.Vector3(x, 0.4, z)));
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: PAL[S.theme].outline, transparent: true, opacity: 0.35 }));
      line.name = 'extent';
      world.add(line);
      S.extentLine = line;
    }

    /* 8) 역 표시 + 라벨 */
    (zone.stations || []).forEach((st) => {
      const x = P.x(st.lon), z = P.z(st.lat);
      const g = new THREE.CylinderGeometry(5.5, 5.5, 16, 12);
      const m = new THREE.Mesh(g, mat('railSub'));
      m.position.set(x, 8, z);
      world.add(m);
      const nearNode = L.nodes.some((n) => Math.hypot(P.x(n.lon) - x, P.z(n.lat) - z) < 260);
      if (st.name && !nearNode) addLabel(st.name, new THREE.Vector3(x, 30, z), 'station');
    });

    /* 9) 계획 거점 비콘 */
    L.nodes.forEach((n) => {
      const x = P.x(n.lon), z = P.z(n.lat);
      const g = new THREE.Group();
      const color = n.stage === '확정' ? 0x12734a : n.stage === '추진' ? 0xc47f14 : 0x5b4bbd;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 150, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
      pole.position.y = 75;
      const head = new THREE.Mesh(new THREE.SphereGeometry(13, 16, 12),
        new THREE.MeshBasicMaterial({ color }));
      head.position.y = 156;
      const disc = new THREE.Mesh(new THREE.RingGeometry(34, 44, 48),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 1.2;
      g.add(pole, head, disc);
      g.position.set(x, 0, z);
      g.userData.base = 160;
      overlay.add(g);
      beacons.push({ group: g, node: n, x, z });
      addLabel(n.name, new THREE.Vector3(x, 176, z), 'node', n.stage);
    });

    /* 10) 축(표시용 직선) */
    (L.axes || []).forEach((ax) => {
      const a = L.nodes.find((n) => n.id === ax.from), b = L.nodes.find((n) => n.id === ax.to);
      if (!a || !b) return;
      const x1 = P.x(a.lon), z1 = P.z(a.lat), x2 = P.x(b.lon), z2 = P.z(b.lat);
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x1, 24, z1), new THREE.Vector3(x2, 24, z2)]);
      const line = new THREE.Line(g, new THREE.LineDashedMaterial({
        color: PAL[S.theme].axis, dashSize: 90, gapSize: 70, transparent: true, opacity: 0.8,
      }));
      line.computeLineDistances();
      overlay.add(line);
      axisLines.push(line);
      addLabel(ax.name, new THREE.Vector3((x1 + x2) / 2, 34, (z1 + z2) / 2), 'axis');
    });

    /* 11) 검색 지점 핀·링 */
    if (S.target) drawTarget();
    drawAnalysisPin();
    drawParcel();

    applyTheme(S.theme, true);
    updateLegendTheme();
  }

  /* ────────────────────────── 검색 지점 핀 ────────────────────────── */
  function drawTarget() {
    // 기존 핀·라벨 제거
    for (const o of overlay.children.slice()) if (o.userData.pin === 'target') overlay.remove(o);
    labelList = labelList.filter((it) => {
      if (it.el.classList.contains('target')) { it.el.remove(); return false; }
      return true;
    });
    pulseRings = [];
    if (!S.target) return;
    const P = S.proj;
    const x = P.x(S.target.lon), z = P.z(S.target.lat);
    const color = PAL[S.theme].cone;

    const g = new THREE.Group();
    g.userData.pin = 'target';
    const mark = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 110, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    pole.position.y = 55;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(14, 34, 20), new THREE.MeshBasicMaterial({ color }));
    cone.rotation.x = Math.PI;
    cone.position.y = 126;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(4.5, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    tip.position.y = 108;
    mark.add(pole, cone, tip);
    g.add(mark);
    S.pinMark = mark;

    [[1000, 0.62, 10], [3000, 0.34, 7]].forEach(([r, op, w]) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - w, r + w, 180),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.6;
      g.add(ring);
    });

    const pulse = new THREE.Mesh(new THREE.RingGeometry(26, 34, 64),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    pulse.rotation.x = -Math.PI / 2;
    pulse.position.y = 0.8;
    pulse.userData.pulse = true;
    g.add(pulse);
    pulseRings.push(pulse);

    g.position.set(x, 0, z);
    overlay.add(g);
    addLabel(S.target.short || '검색 지점', new THREE.Vector3(x, 160, z), 'target');
  }

  /* 투자가치 분석 지점 핀 (검색 핀과 구분되는 파란 마커) */
  function drawAnalysisPin() {
    if (!overlay) return;
    for (const o of overlay.children.slice()) if (o.userData.pin === 'value') overlay.remove(o);
    labelList = labelList.filter((it) => {
      if (it.el.classList.contains('vsite')) { it.el.remove(); return false; }
      return true;
    });
    S.valuePinMark = null;
    S.valuePinLabelPos = null;
    const site = S.value && S.value.site;
    if (!site || !S.proj) return;
    const x = S.proj.x(site.lon), z = S.proj.z(site.lat);
    const color = 0x1f6feb;
    const g = new THREE.Group();
    g.userData.pin = 'value';
    g.renderOrder = 5;
    const mark = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 96, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));
    pole.position.y = 48;
    pole.renderOrder = 5;
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(12, 0),
      new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
    head.position.y = 104;
    head.renderOrder = 6;
    mark.add(pole, head);
    g.add(mark);
    const ring = new THREE.Mesh(new THREE.RingGeometry(32, 40, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.66, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 1.0;
    g.add(ring);
    g.position.set(x, 0, z);
    overlay.add(g);
    S.valuePinMark = mark;
    const labelPos = new THREE.Vector3(x, 120, z);
    S.valuePinLabelPos = labelPos;
    addLabel('분석 지점', labelPos, 'vsite');
  }

  /* ────────────────────────── 테마 ────────────────────────── */
  function applyTheme(theme, silent) {
    S.theme = theme;
    const p = PAL[theme];
    document.getElementById('app').dataset.theme = theme;
    if (!scene) return;
    scene.background.setHex(p.sky);
    if (scene.fog) { scene.fog.color.setHex(p.fog != null ? p.fog : p.sky); }

    Object.keys(MAT).forEach((k) => {
      if (p[k] != null) MAT[k].color.setHex(p[k]);
    });
    // 밤에는 건물이 지면과 구분되게 아주 약한 자체광을 준다
    ['bKnown', 'bUnknown', 'bKnownRoof', 'bUnknownRoof'].forEach((k) => {
      if (MAT[k] && MAT[k].emissive) MAT[k].emissive.setHex(theme === 'night' ? 0x0a1a2c : 0x000000);
    });
    if (S.grid) {
      S.grid.material.color.setHex(p.grid);
      S.grid.material.opacity = theme === 'night' ? 0.35 : 0.55;
    }
    if (S.extentLine) S.extentLine.material.color.setHex(p.outline);
    axisLines.forEach((l) => l.material.color.setHex(p.axis));
    const hemi = scene.getObjectByName('hemi');
    if (hemi) {
      hemi.intensity = p.hemi;
      if (p.hemiSky != null) hemi.color.setHex(p.hemiSky);
      if (p.hemiGround != null) hemi.groundColor.setHex(p.hemiGround);
    }
    const sun = scene.getObjectByName('sun');
    if (sun) {
      sun.intensity = p.sun;
      if (p.sunColor != null) sun.color.setHex(p.sunColor);
    }
    // 핀·비콘은 다시 그린다
    if (overlay) {
      for (const o of overlay.children.slice()) if (o.userData.pin) overlay.remove(o);
      if (S.target) drawTarget();
      drawAnalysisPin();
    }
    if (!silent) status(theme === 'night' ? '밤 화면' : '낮 화면');
    document.getElementById('ctl-theme').setAttribute('aria-pressed', theme === 'night' ? 'true' : 'false');
    $('#ctl-theme span').textContent = theme === 'night' ? '낮' : '밤';
    const icon = $('#ctl-theme svg path');
    if (icon) icon.setAttribute('d', theme === 'night'
      ? 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.2 7.8l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'
      : 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z');
  }

  function updateLegendTheme() { /* 범례 색은 CSS 고정, 야간 대비만 body 클래스로 처리 */ }

  /* ────────────────────────── 시점 ────────────────────────── */
  function visibleMapRect() {
    const el = $('#map');
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    let visibleH = H;
    if (window.matchMedia('(max-width:900px)').matches) {
      const m = el.getBoundingClientRect();
      const p = $('#panel').getBoundingClientRect();
      visibleH = Math.max(200, p.top - m.top);
    }
    return { W, H, visibleH };
  }

  function defaultCamera(zone) {
    // 큰 구역은 중심부를 먼저 보여 주고, 사용자가 줌아웃해 전체를 본다
    const RX = clamp(S.viewRX || 420, 120, 950);
    const RZ = clamp(S.viewRZ || 420, 120, 950);
    const { H, visibleH } = visibleMapRect();
    const vFov = rad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.4, camera.aspect || 1.5));
    const el = rad(46);
    // 가로는 폭, 세로는 눌러 본 깊이(cos)에 건물 높이를 더해 잡는다
    const tall = Math.min(120, (S.zone && S.zone.counts && S.zone.counts.heightTagged ? 90 : 40));
    const dHorz = (RX * 1.1) / Math.tan(hFov / 2);
    const dVert = ((RZ * Math.cos(el) + tall * 0.6) * H) / (Math.max(120, visibleH) * Math.tan(vFov / 2));
    const wide = visibleH >= H - 8;
    const dist = clamp(Math.max(dHorz, dVert) * (wide ? 1.26 : 1.06), 380, 42000);
    const tz = wide ? Math.min(150, RZ * 0.14) : 0;
    return {
      pos: new THREE.Vector3(0, dist * Math.sin(el), dist * Math.cos(el) + tz),
      target: new THREE.Vector3(0, 0, tz),
    };
  }
  let fly = null;
  function flyTo(pos, target, ms) {
    fly = {
      t0: performance.now(), ms: ms || 850,
      p0: camera.position.clone(), p1: pos.clone(),
      t0v: controls.target.clone(), t1v: target.clone(),
    };
  }
  function stepFly(now) {
    if (!fly) return;
    const k = clamp((now - fly.t0) / fly.ms, 0, 1);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(fly.p0, fly.p1, e);
    controls.target.lerpVectors(fly.t0v, fly.t1v, e);
    if (k >= 1) fly = null;
  }
  // 모바일 하단 시트에 가린 만큼 모델을 화면 위쪽으로 올린다 (원근은 그대로)
  function applyViewShift() {
    if (!camera) return;
    const el = $('#map');
    const W = el.clientWidth || window.innerWidth;
    const H = el.clientHeight || window.innerHeight;
    const { visibleH } = visibleMapRect();
    const shift = Math.max(0, (H - visibleH) / 2);
    if (shift > 2) camera.setViewOffset(W, H, 0, shift, W, H);
    else camera.clearViewOffset();
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
  }

  function resetView() {
    if (!S.zone) return;
    const c = defaultCamera(S.zone);
    flyTo(c.pos, c.target, 750);
    status('시점을 초기화했습니다');
  }
  function fitNodes() {
    const P = S.proj;
    if (!P) return;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    L.nodes.forEach((n) => {
      const x = P.x(n.lon), z = P.z(n.lat);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    });
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxZ - minZ, 1200);
    const dist = span * 1.15;
    flyTo(new THREE.Vector3(cx, dist * 0.95, cz + dist * 0.75), new THREE.Vector3(cx, 0, cz), 950);
    status(`계획 거점 ${L.nodes.length}곳을 한 화면에 담았습니다`);
  }
  function lookAtNode(node) {
    const P = S.proj;
    const x = P.x(node.lon), z = P.z(node.lat);
    flyTo(new THREE.Vector3(x, 700, z + 780), new THREE.Vector3(x, 0, z), 900);
    status(node.name + ' 로 이동했습니다');
  }

  /* ────────────────────────── 렌더 루프 ────────────────────────── */
  let lastT = 0;
  function animate(now) {
    requestAnimationFrame(animate);
    now = now || performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016);
    lastT = now;

    stepFly(now);
    controls.update();

    // 비콘은 화면에서 같은 크기로 보이게 거리 보정
    const h = $('#map').clientHeight || 1;
    const camDist = Math.max(1, camera.position.distanceTo(controls.target));
    const pxWorld = h / (2 * Math.tan(rad(camera.fov / 2)) * camDist);
    const bScale = clamp(46 / (160 * pxWorld), 0.35, 90);
    beacons.forEach((b) => b.group.scale.setScalar(bScale));
    if (S.pinMark) S.pinMark.scale.setScalar(bScale * 0.95);
    if (S.valuePinMark) S.valuePinMark.scale.setScalar(bScale * 1.6);
    if (S.valuePinLabelPos) S.valuePinLabelPos.y = 104 * (bScale * 1.6) + 16;

    pulseRings.forEach((r) => {
      const t = (now % 1800) / 1800;
      r.scale.setScalar(1 + t * 1.9);
      r.material.opacity = 0.75 * (1 - t);
    });

    updateLabels();
    renderer.render(scene, camera);
  }

  /* ────────────────────────── 건물 선택 ────────────────────────── */
  const raycaster = new THREE.Raycaster();
  let downPt = null;
  function pickAt(clientX, clientY) {
    if (!S.pick || !S.pick.length) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera({ x: nx, y: ny }, camera);
    let wx = null, wz = null;
    if (S.buildMeshes && S.buildMeshes.length) {
      const hits = raycaster.intersectObjects(S.buildMeshes, false);
      if (hits.length) { wx = hits[0].point.x; wz = hits[0].point.z; }
    }
    if (wx == null) { // 지면 교차점
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, pt)) return;
      wx = pt.x; wz = pt.z;
    }
    const cell = S.pickCell;
    const list = S.pickGrid.get(Math.floor(wx / cell) + ',' + Math.floor(wz / cell)) || [];
    const hit = list.find((it) => pip(wx, wz, it.ring));
    if (hit) showInspector(hit);
    else if (S.api.parcel) { const ll = lonLatOf(wx, wz); selectParcelAt(ll[0], ll[1]).then((ok) => { if (!ok) hideInspector(); }); }
    else hideInspector();
  }
  function pip(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }
  function showInspector(it) {
    const b = it.b, HB = window.LandLensHeight;
    const hf = it.height || { value: it.h, status: 'estimated', source: '' };
    const ff = it.floors || { value: null, status: 'unknown', source: '층수 자료 없음' };
    const fact = (txt, f) => `${txt} ${HB.badge(f)}<span class="fact-src">${esc(f.source || '')}${f.asOf ? ' · ' + esc(f.asOf) : ''}</span>`;
    const ll = lonLatOf(it.cx, it.cz);
    const isRel = /^r/.test(String(b.id));
    const osmUrl = `https://www.openstreetmap.org/${isRel ? 'relation' : 'way'}/${esc(String(b.id).replace(/^r/, '').replace(/-\d+$/, ''))}`;
    $('#insp-body').innerHTML = `
      <h3>${esc(b.name || '이름 미표기 건물')}</h3>
      <p class="sub">OSM ${isRel ? 'relation' : 'way'} ${esc(b.id)} · 최근 편집 ${esc(b.date || '미표기')}</p>
      <dl class="kv">
        <dt>층수</dt><dd>${fact(ff.value ? ff.value + '층' : '층수 미확인', ff)}</dd>
        <dt>높이</dt><dd>${fact('약 ' + Math.round(hf.value) + ' m', hf)}</dd>
        <dt>건물 종류</dt><dd>${esc(HB.KIND_KO[it.t] || '기타')} <span class="fact-src">OSM building=${esc(b.kind || '미표기')}</span></dd>
        <dt>중심 좌표</dt><dd>${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}</dd>
      </dl>
      <div class="warn">공식 확인 값이 아닙니다. 높이·층수는 커뮤니티(OSM) 자료 또는 LandLens 추정이며, 규제·경계·가치 판단의 근거로 쓰지 마세요. 공식 값은 건축물대장(세움터)에서 확인하세요.</div>
      <div class="srcs"><a class="src" href="${osmUrl}" target="_blank" rel="noopener">OSM에서 보기</a></div>`;
    $('#inspector').hidden = false;
    $('#insp-body').scrollTop = 0;
  }
  function hideInspector() { $('#inspector').hidden = true; }

  /* ────────────────────────── 구역 적용 ────────────────────────── */
  function zoneMetaForUI(zone) { return zone; }

  function applyZone(zone, opts) {
    opts = opts || {};
    S.zone = zone;
    S.center = zone.center;
    S.proj = projector(zone.center);
    if (!opts.keepTarget) S.target = null;
    buildWorld(zone);
    if (S.xray) setXray(true);
    renderZoneHead();
    renderPlans();
    renderAuction();
    renderSources();
    renderValue();
    renderPresets();
    applyViewShift();
    const c = defaultCamera(zone);
    camera.position.copy(c.pos);
    controls.target.copy(c.target);
    controls.update();
    if (S.target) {
      // 검색 지점이 구역 밖(예: 구역 중심에서 멀리)일 때만 그쪽으로 시점을 옮긴다
      const d = kmBetween(S.viewCenter || zone.center, [S.target.lon, S.target.lat]);
      if (d > 0.9) {
        const dx = S.proj.x(S.target.lon), dz = S.proj.z(S.target.lat);
        const pull = Math.min(0.55, 900 / Math.max(1, d * 1000));
        flyTo(new THREE.Vector3(dx * pull, 760, dz * pull + 700), new THREE.Vector3(dx * pull, 0, dz * pull), 850);
      }
    }
  }

  function loadZone(key) {
    const zone = L.zones[key];
    if (!zone) return;
    S.zoneKey = key;
    S.target = null;
    S.value.site = null; // 구역을 옮기면 투자가치 분석 지점도 구역 중심으로
    hideInspector();
    $('#candidates').hidden = true;
    $('#candidates').innerHTML = '';
    note('');
    applyZone(zone);
    status(`${zone.label} · ${zone.counts.buildings}동 · OSM ${zone.fetched}`);
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }

  /* ────────────────────────── 패널 렌더 ────────────────────────── */
  function renderPresets() {
    const el = $('#presets');
    el.innerHTML = Object.keys(L.zones).map((k) => {
      const z = L.zones[k];
      const on = S.zoneKey === k && !S.zone.live;
      return `<button class="preset ${on ? 'on' : ''}" data-zone="${esc(k)}" aria-pressed="${on}">
        <span class="num">${z.order}</span>${esc(z.short)}</button>`;
    }).join('');
  }

  function renderZoneHead() {
    const z = S.zone;
    const c = z.counts;
    const el = $('#zone-head');
    const badges = [];
    badges.push(`<span class="badge neutral">OSM 실데이터</span>`);
    if (c && c.heightTagged != null) badges.push(`<span class="badge neutral">높이·층수 태그 ${c.heightTagged}동</span>`);
    if (z.live) badges.push(`<span class="badge progress">실시간 검색</span>`);
    const addr = S.target
      ? `<p class="zone-addr"><span class="k">검색 지점</span>${esc(S.target.label)}</p>
         <p class="zone-addr"><span class="k">좌표</span>${S.target.lat.toFixed(6)}, ${S.target.lon.toFixed(6)} · 반경 ${(S.radius / 1000).toFixed(0)} km</p>`
      : `<p class="zone-addr"><span class="k">도로명</span>${esc(z.road || '미표기')} ${infoBadge(z.road ? 'official' : 'unknown')}</p>
         <p class="zone-addr"><span class="k">지번</span>${esc(z.lot || '미표기')} ${infoBadge(z.lot ? (z.change ? 'estimated' : 'official') : 'unknown')}</p>`;
    el.innerHTML = `
      <div class="zone-title">
        <h2>${esc(z.title)}</h2><span class="city">${esc(z.city)}</span>
      </div>
      <div class="zone-badges">${badges.join('')}</div>
      ${addr}
      ${z.change ? `<div class="zone-change"><span class="tag">주소 변경</span>${esc(z.change.text)}${(z.change.sources || []).map(([n, u]) => ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</div>` : ''}
      <div class="zone-stats">
        <span class="st">건물 ${c ? c.buildings : 0}동</span>
        <span class="st">도로 ${c ? c.roads : 0}개</span>
        <span class="st">철도 ${c ? c.rails : 0}구간</span>
        <span class="st">역 ${c ? c.stations : 0}</span>
        <span class="st">추출 ${esc(z.fetched || '미표기')}</span>
      </div>`;
  }

  function refPoint() { // 거리 계산 기준점
    if (S.target) return [S.target.lon, S.target.lat];
    return S.zone ? S.zone.center : S.center;
  }
  function refLabel() { return S.target ? '검색 지점' : '구역 중심'; }

  function zoneCity() {
    const c = (S.zone && S.zone.city) || '';
    if (/화성/.test(c)) return 'hs';
    if (/용인/.test(c)) return 'yi';
    return null;
  }

  function renderPlans() {
    const el = $('#pane-plans');
    const years = ['all', 2030, 2040];
    const city = zoneCity();
    const cityFiltered = S.planCity === 'city' && city ? L.plans.filter((p) => p.city === city) : L.plans;
    const filtered = cityFiltered.filter((p) => S.planYear === 'all' || p.year === Number(S.planYear));

    const planCards = filtered.map((p) => {
      const node = p.mapNode ? L.nodes.find((n) => n.id === p.mapNode) : null;
      const dist = node ? kmBetween(refPoint(), [node.lon, node.lat]) : null;
      return `<article class="card plan-card s-${p.stage === '확정' ? 'confirm' : p.stage === '추진' ? 'progress' : 'check'}">
        <div class="top">
          ${stageBadge(p.stage)}
          <span class="yr">${p.year ? p.year + ' 목표' : '목표연도 미표기'}</span>
          <span class="badge neutral">${esc(p.event)}</span>
          ${dist != null ? `<span class="dist" title="거점까지 직선거리">${esc(node.name.split('·')[0].trim())} ${dist < 0.06 ? '현재 구역' : kmText(dist)}</span>` : '<span class="dist na">지도 위치 없음 · 시 전체 범위</span>'}
        </div>
        <h3>${esc(p.name)}</h3>
        <p class="ref">범위 ${esc(p.scope)} · ${esc(p.date || '일자 미표기')} · ${esc(p.ref)}</p>
        <p>${esc(p.detail)}</p>
        <p class="info-line"><span class="k">근거</span>${(() => { const r = sourceStatus(p.sources); return infoLine(r.st, r.label, '확인 ' + L.evidenceChecked); })()}</p>
        ${srcLinks(p.sources)}
      </article>`;
    }).join('');

    const nodeCards = L.nodes.slice().sort((a, b) => kmBetween(refPoint(), [a.lon, a.lat]) - kmBetween(refPoint(), [b.lon, b.lat]))
      .map((n, i) => {
        const d = kmBetween(refPoint(), [n.lon, n.lat]);
        return `<article class="card node-card">
          <div class="num">${i + 1}</div>
          <div class="body">
            <div class="row">${stageBadge(n.stage)}<span class="meta">${esc(n.kicker)}</span></div>
            <h3 style="margin-top:3px">${esc(n.name)}</h3>
            <div class="row" style="margin-top:5px">
              <span class="dist">${refLabel()}에서 직선 ${kmText(d)}</span>
            </div>
            <p>${esc(n.stageNote)}</p>
            <p class="info-line"><span class="k">단계 근거</span>${(() => { const r = sourceStatus(n.sources); return infoLine(r.st, r.label, '확인 ' + L.evidenceChecked); })()}</p>
            <p class="info-line"><span class="k">지도 위치</span>${infoLine('estimated', n.coordNote || '대표 지점 좌표')}</p>
            <button class="go" data-node="${esc(n.id)}">지도에서 보기 →</button>
            ${srcLinks(n.sources)}
          </div>
        </article>`;
      }).join('');

    el.innerHTML = `
      <div class="filters" role="group" aria-label="계획 필터">
        ${city ? `<button class="filter ${S.planCity === 'city' ? 'on' : ''}" data-city="city">${city === 'hs' ? '화성' : '용인'} 계획</button>
        <button class="filter ${S.planCity !== 'city' ? 'on' : ''}" data-city="all">두 시 전체</button>` : ''}
        ${years.map((y) => `<button class="filter ${String(S.planYear) === String(y) ? 'on' : ''}" data-year="${y}">${y === 'all' ? '전체 연도' : y}</button>`).join('')}
      </div>
      <div class="section-head"><h3>2030·2040 계획·고시</h3><span class="note">기준일 ${esc(L.evidenceChecked)}</span></div>
      ${planCards || '<p class="foot-note">이 연도의 계획 기록이 없습니다.</p>'}
      <div class="section-head" style="margin-top:14px"><h3>개발 거점과 거리</h3><span class="note">${esc(refLabel())} 기준 · 직선거리</span></div>
      ${nodeCards}
      <p class="foot-note">거리는 두 좌표 사이의 대권 직선거리입니다. 도로 이동거리·통행시간이 아닙니다. 지도 위 축선은 거점을 잇는 표시용 직선이며, 계획 도로·철도·경계의 실제 선형은 원문 도면을 확보하지 못해 그리지 않았습니다.</p>
      <button class="btn ghost" id="fit-all" style="width:100%;margin-top:6px">거점 ${L.nodes.length}곳을 한 화면에 보기</button>`;
  }

  function renderAuction() {
    const el = $('#pane-auction');
    const ref = refPoint();
    const items = L.auction.items.slice().sort((a, b) => {
      const za = L.zones[a.zone], zb = L.zones[b.zone];
      return kmBetween(ref, za.center) - kmBetween(ref, zb.center);
    });
    const cards = items.map((it) => {
      const zone = L.zones[it.zone];
      const pos = offsetPoint(zone.center, it.offset);
      const dTarget = kmBetween(ref, pos);
      const nearest = L.nodes.map((n) => ({ n, d: kmBetween(pos, [n.lon, n.lat]) })).sort((a, b) => a.d - b.d)[0];
      const rate = it.appraisal ? Math.round((it.minPrice / it.appraisal) * 100) : null;
      return `<article class="card">
        <div class="top row">
          ${infoBadge('sample')}<span class="meta">실제 물건 아님</span>
          <span class="badge neutral">${esc(it.channel)}</span>
          <span class="badge neutral">${esc(zone.label)}</span>
        </div>
        <h3 style="margin-top:6px">${esc(it.kind)} · ${esc(it.address)}</h3>
        <dl class="price-table">
          <dt>감정가</dt><dd>${wonText(it.appraisal)}</dd>
          <dt>최저매각가</dt><dd>${wonText(it.minPrice)} ${rate ? `<span class="meta">(${rate}% · ${it.round}회차)</span>` : ''}</dd>
          <dt>유찰</dt><dd>${it.fails}회</dd>
          <dt>면적</dt><dd class="small">${esc(it.area)}</dd>
          <dt>${it.channel === '온비드 공매' ? '입찰기간' : '매각기일'}</dt><dd class="small">${esc(it.date)}</dd>
          <dt>사건·공고</dt><dd class="small">${esc(it.caseNo)}</dd>
        </dl>
        <div class="row" style="margin-top:8px">
          <span class="dist">${refLabel()}에서 ${kmText(dTarget)}</span>
          <span class="dist na" title="가장 가까운 계획 거점까지 직선거리">계획 거점 ${esc(nearest.n.name.split('·')[0].trim())} ${kmText(nearest.d)}</span>
        </div>
        <button type="button" class="btn val-go" data-analyze="${esc(it.id)}">이 물건 투자가치 분석 →</button>
        ${srcLinks([['원문 검색 · ' + (it.channel === '온비드 공매' ? '온비드' : '법원경매정보'),
          it.channel === '온비드 공매' ? 'https://www.onbid.co.kr/' : 'https://www.courtauction.go.kr/']])}
      </article>`;
    }).join('');

    if (!S.demo) {
      el.innerHTML = `
      <div class="card">
        <h3>실제 경·공매 물건 조회</h3>
        <p>경·공매 물건은 법원경매정보와 온비드 원문에서 확인하세요. 랜드렌즈는 아직 실제 물건 목록을 받아오지 않습니다(유료·제휴 자료).</p>
        <div class="official-links">
          ${L.auction.official.map(([n, u]) => `<a class="src" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}
        </div>
        <p class="meta" style="margin-top:10px">찾은 물건의 감정가·최저매각가를 <b>투자가치</b> 탭에 넣으면, 주변 실거래가·계획 호재와 함께 계산합니다.</p>
      </div>
      <div class="card demo-card">
        <div class="row">${infoBadge('sample')}<span class="meta">화면 시연용</span></div>
        <h3 style="margin-top:6px">데모 모드</h3>
        <p>상담·발표용으로 가짜 경·공매 물건 ${L.auction.items.length}건을 띄워 계산 흐름을 보여 줍니다. 실제 물건이 아닙니다.</p>
        <button type="button" class="btn ghost" data-demo="on" style="width:100%">데모 물건 보기</button>
      </div>`;
      return;
    }
    el.innerHTML = `
      <div class="demo-bar">${infoBadge('sample')}<b>데모 모드</b><span>아래 물건은 모두 가짜입니다</span><button type="button" class="btn ghost mini" data-demo="off">데모 끄기</button></div>
      <details class="notice" id="auction-notice">
        <summary>시범 샘플 데이터 · 안내 · 한계 보기</summary>
        <div class="n-body"><b>시범 샘플 데이터입니다.</b> ${esc(L.auction.notice)}</div>
      </details>
      <div class="section-head"><h3>공식 조회</h3><span class="note">실제 물건은 아래에서</span></div>
      <div class="official-links">
        ${L.auction.official.map(([n, u]) => `<a class="src" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}
      </div>
      <div class="section-head" style="margin-top:14px"><h3>주변 경·공매 후보(샘플)</h3><span class="note">${esc(refLabel())} 가까운 순</span></div>
      ${cards}
      <p class="foot-note">최저매각가율은 회차별 80% 체감을 가정해 만든 샘플 값입니다. 실제 최저매각가·유찰 횟수·권리관계는 법원 매각물건명세서와 온비드 공고문으로 확인해야 하며, 이 화면은 권리분석이나 수익률을 계산하지 않습니다.</p>`;
  }

  /* ══════════════════════ 투자가치 리포트 (0.3) ══════════════════════
     원칙: 화면의 모든 금액은 '입력값'이고, 시세는 처음에 감정가를 시세로 가정한
     시범 입력값으로만 채운다. 실제 거래가·권리관계를 지어내지 않는다. */
  const UNIT_FACTOR = { eok: 1e8, man: 1e4 };
  const UNIT_LABEL = { eok: '억원', man: '만원' };
  const VALUE_CHECKS = [
    ['rights', '권리분석', '임차인·전입세대·유치권·법정지상권 확인'],
    ['zoning', '토지이음', '용도지역·도로 저촉·각종 규제 확인'],
    ['price', '실거래가', '국토부 실거래가 공개시스템에서 최근 시세 확인'],
    ['doc', '매각물건명세서', '법원·온비드 원문 공고문과 명세서 확인'],
    ['tax', '자금·세금', '취득세·보유세·양도세와 자금 조달 계획'],
  ];
  const pct = (x, d) => {
    if (x == null || !isFinite(x)) return '—';
    const n = d == null ? 1 : d;
    const v = Math.round(x * Math.pow(10, n)) / Math.pow(10, n);
    return v.toFixed(n) + '%';
  };

  function wonShort(n) { // 1억 2,345만원 (음수 대응)
    if (n == null || !isFinite(n)) return '—';
    const sign = n < 0 ? '-' : '';
    const a = Math.abs(Math.round(n));
    const eok = Math.floor(a / 1e8);
    const man = Math.round((a % 1e8) / 1e4);
    let s = '';
    if (eok) s += eok.toLocaleString('ko-KR') + '억 ';
    if (man || !eok) s += man.toLocaleString('ko-KR') + '만 ';
    return sign + s + '원';
  }
  function parseMoney(raw) { // '7.8' · '78,000' → 숫자(단위는 호출부에서 곱함)
    if (raw == null) return null;
    const t = String(raw).replace(/[,\s원]/g, '');
    if (!t) return null;
    if (!/^\d*\.?\d+$/.test(t)) return null;
    const n = Number(t);
    return isFinite(n) ? n : null;
  }
  function moneyToDisplay(won, unit) {
    if (won == null || !isFinite(won)) return '';
    const v = won / UNIT_FACTOR[unit || 'eok'];
    return String(Math.round(v * 1e4) / 1e4);
  }
  function unitFor(won) { return won != null && won >= 1e8 ? 'eok' : 'man'; }

  /* 경·공매 샘플 물건 → 계산기 기본값. 시세는 '감정가를 시세로 가정한 시범 입력값'. */
  function primeValue(item, site) {
    const v = S.value;
    v.checks = v.checks || {};
    const it = item || (L.auction && L.auction.items && L.auction.items[0]);
    if (!it) { v.appraisal = v.minPrice = v.market = null; return; }
    v.itemId = it.id;
    v.kind = /아파트|오피스텔|근린/.test(it.kind || '') ? 'apt' : 'land';
    v.appraisal = it.appraisal == null ? null : it.appraisal;
    v.minPrice = it.minPrice == null ? null : it.minPrice;
    v.market = it.appraisal == null ? null : it.appraisal;
    v.marketSample = true;
    v.marketSource = 'sample';
    v.marketNote = '감정가를 시세로 가정한 시범 입력값 · 실거래가 아님';
    v.units = { appraisal: unitFor(v.appraisal), minPrice: unitFor(v.minPrice), market: unitFor(v.market) };
    v.sample = {
      id: it.id, kind: it.kind, channel: it.channel, address: it.address,
      caseNo: it.caseNo, area: it.area, date: it.date, round: it.round, fails: it.fails,
    };
    if (site) v.site = site;
  }

  function valueSite() {
    if (S.value.site) return S.value.site;
    if (S.target) {
      return {
        lon: S.target.lon, lat: S.target.lat,
        label: S.target.short || S.target.label,
        note: '검색 지점 · ' + (S.target.note || 'Nominatim 지오코딩 결과, 필지 경계 아님'),
        source: 'search',
      };
    }
    if (S.zone) {
      return {
        lon: S.zone.center[0], lat: S.zone.center[1],
        label: S.zone.label, note: '구역 중심 · ' + (S.zone.city || ''),
        source: 'zone',
      };
    }
    return null;
  }

  function valueNumbers() {
    const v = S.value;
    const a = v.appraisal, m = v.minPrice, k = v.market;
    const discount = a > 0 && m != null ? ((a - m) / a) * 100 : null;
    const minRate = a > 0 && m != null ? (m / a) * 100 : null;
    const gain = m != null && k != null ? k - m : null;
    const gainRate = k > 0 && gain != null ? (gain / k) * 100 : null;
    const entryRate = m > 0 && gain != null ? (gain / m) * 100 : null;
    const rise = m > 0 && k != null ? (k / m - 1) * 100 : null;
    return { discount, minRate, gain, gainRate, entryRate, rise };
  }

  /* 계획 호재: 확정·추진 거점까지 직선거리로 점수를 매긴다(검토 단계는 제외). */
  function planCatalyst(site) {
    if (!site) return null;
    const rows = L.nodes.map((n) => ({ n, d: kmBetween([site.lon, site.lat], [n.lon, n.lat]) }))
      .sort((a, b) => a.d - b.d);
    let best = 0, bestRow = null;
    rows.forEach((r) => {
      if (r.n.stage === '검토') return;
      let s;
      if (r.d <= 1) s = r.n.stage === '확정' ? 1.0 : 0.8;
      else if (r.d <= 3) s = r.n.stage === '확정' ? 0.7 : 0.55;
      else if (r.d <= 5) s = r.n.stage === '확정' ? 0.45 : 0.35;
      else if (r.d <= 10) s = r.n.stage === '확정' ? 0.2 : 0.15;
      else s = 0.05;
      if (s > best) { best = s; bestRow = r; }
    });
    const in1 = rows.filter((r) => r.d <= 1 && (r.n.stage === '확정' || r.n.stage === '추진')).length;
    const in3 = rows.filter((r) => r.d <= 3 && (r.n.stage === '확정' || r.n.stage === '추진')).length;
    const score = clamp(best + Math.min(0.1, 0.05 * Math.max(0, in3 - 1)), 0, 1);
    return {
      score, rows, nearest: rows[0] || null, key: bestRow, in1, in3,
      text: bestRow ? bestRow.n.name.split('·')[0].trim() + ' ' + bestRow.n.stage + ' · ' + (bestRow.d < 0.05 ? '현재 지점' : kmText(bestRow.d))
        : '주변 10km 안에 확정·추진 거점 없음',
    };
  }

  /* 점수 대신 '긍정 신호 / 주의 / 확인 필요' 개수로 보여 준다. 합산 점수는 근거가 약해 쓰지 않는다. */
  function valueSignals() {
    const v = S.value;
    const n = valueNumbers();
    const cat = planCatalyst(valueSite());
    const pos = [], warn = [], todo = [];
    if (n.gainRate == null) todo.push(v.minPrice == null ? '최저매각가가 없어 가격 여력을 판단하지 않았습니다' : '비교 시세가 없어 가격 여력을 판단하지 않았습니다');
    else if (n.gainRate >= 15) pos.push(`최저가가 비교 시세보다 ${pct(n.gainRate)} 낮음`);
    else if (n.gainRate < 0) warn.push(`최저가가 비교 시세보다 ${pct(-n.gainRate)} 높음`);
    else warn.push(`비교 시세와 차이가 ${pct(n.gainRate)}로 얇음`);
    if (n.discount != null && n.discount >= 30) pos.push(`감정가 대비 ${pct(n.discount)} 할인`);
    if (v.market != null && v.marketSource === 'sample') todo.push('비교 시세가 시범 입력값입니다 (실거래로 바꾸세요)');
    else if (v.market != null && v.marketSource !== 'trade') todo.push('비교 시세를 국토부 실거래가로 확인하세요');
    if (cat && cat.in1) pos.push(`1km 안 확정·추진 계획 거점 ${cat.in1}곳`);
    else if (cat && cat.in3) pos.push(`3km 안 확정·추진 계획 거점 ${cat.in3}곳`);
    else if (cat) warn.push('3km 안에 확정·추진 계획 거점 없음');
    VALUE_CHECKS.forEach(([k, label]) => { if (!v.checks[k]) todo.push(label + ' 확인 전'); });
    let band;
    if (n.gainRate == null) band = ['판정 대기', v.minPrice == null ? '최저매각가(또는 매입 예정가)와 비교 시세를 넣으면 판정합니다.' : '비교 시세를 넣으면 판정합니다.', 'unknown'];
    else if (pos.length >= 2 && !warn.length) band = ['긍정 신호 우세', '가격 여력과 계획 호재가 함께 있습니다.', 'confirm'];
    else if (pos.length > warn.length) band = ['긍정 신호 일부', '주의 항목을 먼저 확인하세요.', 'progress'];
    else if (pos.length && pos.length === warn.length) band = ['근거 엇갈림', '긍정 신호와 주의 신호가 같이 있습니다.', 'check'];
    else band = ['근거 약함', '지금 입력값으로는 긍정 신호가 적습니다.', 'unknown'];
    return { n, cat, pos, warn, todo, band };
  }

  function moneyField(field, label, hint, flag) {
    const v = S.value;
    const unit = v.units[field] || 'eok';
    const val = v[field] == null ? '' : moneyToDisplay(v[field], unit);
    return `<div class="field" data-field="${field}">
      <div class="field-top">
        <label for="val-${field}">${esc(label)}</label>
        <div class="seg unit" role="group" aria-label="${esc(label)} 단위">
          ${['eok', 'man'].map((u) => `<button type="button" class="seg-btn ${unit === u ? 'on' : ''}" data-unit="${u}" data-for="${field}">${UNIT_LABEL[u]}</button>`).join('')}
        </div>
      </div>
      <input id="val-${field}" class="money-in" data-field="${field}" type="text" inputmode="decimal" autocomplete="off"
        value="${esc(val)}" placeholder="${unit === 'eok' ? '예: 7.8' : '예: 78000'}" aria-describedby="val-${field}-won">
      <p class="money-won"><span id="val-${field}-won">${v[field] == null ? '값 없음' : wonShort(v[field])}</span>${flag || ''}</p>
      <p class="field-hint">${esc(hint)}</p>
    </div>`;
  }

  function renderValue() {
    const el = $('#pane-value');
    if (!el) return;
    const v = S.value;
    const site = valueSite();
    const s = v.sample;
    el.innerHTML = `
      <details class="notice warm">
        <summary>참고용 계산 화면 · 계산 기준 보기</summary>
        <div class="n-body">
          ${s ? '감정가·최저매각가는 <b>데모 샘플 물건</b>이고, 최근 시세는 <b>감정가를 시세로 가정한 시범 입력값</b>입니다.'
            : '감정가·최저매각가는 <b>직접 넣는 값</b>입니다. 최근 시세는 직접 넣거나, 필지를 고른 뒤 <b>주변 실거래가(국토부)</b>로 채울 수 있습니다.'}
          숫자를 바꾸면 바로 다시 계산됩니다.
        </div>
      </details>
      <div class="val-links">
        ${(L.auction.official || []).map(([n, u]) => `<a class="src" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}
      </div>
      <div class="report-bar">
        <button type="button" class="btn primary report-btn" data-val="print">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z"/></svg>
          <span>리포트 PDF / 인쇄</span>
        </button>
        <p class="report-hint"><span class="report-tag">B2B 상담용</span> A4 리포트로 출력됩니다 · 인쇄 창에서 <b>PDF로 저장</b>을 고르세요</p>
      </div>
      <details class="card brand-box" id="brand-box">
        <summary>리포트 발행자 (중개사무소) ${loadBrand().name ? '· <b>' + esc(loadBrand().name) + '</b>' : '· 미입력'}</summary>
        <div class="brand-form">
          <input id="br-name" maxlength="40" placeholder="사무소명 (예: 동탄역 OO공인중개사)" value="${esc(loadBrand().name)}">
          <input id="br-person" maxlength="30" placeholder="담당자" value="${esc(loadBrand().person)}">
          <input id="br-tel" maxlength="20" inputmode="tel" placeholder="전화" value="${esc(loadBrand().tel)}">
          <input id="br-logo" maxlength="300" placeholder="로고 이미지 주소 (https://…, 선택)" value="${esc(loadBrand().logo)}">
          <button type="button" class="btn mini" data-val="brand-save">저장</button>
          <p class="meta">입력값은 이 브라우저에만 저장되고, 인쇄 리포트 머리글과 상담자 칸에 들어갑니다.</p>
        </div>
      </details>
      <div id="val-card"></div>
      <div class="card val-site">
        <div class="row">
          <span class="badge neutral">분석 지점</span>
          <span class="dist">${site ? esc(site.source === 'auction' ? '경·공매 물건' : site.source === 'search' ? '검색 지점' : '구역 중심') : '없음'}</span>
          ${s ? '<span class="badge sample">시범 샘플</span>' : ''}
        </div>
        <h3 style="margin-top:5px">${esc(site ? site.label : '분석 지점이 없습니다')}</h3>
        <p class="meta">${esc(site ? site.note : '')}</p>
        ${s ? `<p class="meta">${esc(s.channel + ' · ' + s.kind + ' · ' + s.area)} · ${esc(s.caseNo)} · ${esc(s.date)}</p>` : ''}
        <div class="row" style="margin-top:7px">
          <button type="button" class="btn ghost mini" data-val="goto">지도에서 보기</button>
          <button type="button" class="btn ghost mini" data-val="zone">구역 중심으로</button>
        </div>
      </div>
      <div class="section-head"><h3>시세차익 계산기</h3><span class="note">입력 즉시 계산</span></div>
      <div class="card val-form" id="val-form">
        <div class="field">
          <div class="field-top"><label>물건 유형</label></div>
          <div class="seg wide" role="group" aria-label="물건 유형">
            <button type="button" class="seg-btn ${v.kind === 'apt' ? 'on' : ''}" data-kind="apt">아파트</button>
            <button type="button" class="seg-btn ${v.kind === 'land' ? 'on' : ''}" data-kind="land">토지·상가</button>
          </div>
        </div>
        ${moneyField('appraisal', '감정가', '경매·공매 감정평가액')}
        ${moneyField('minPrice', '최저매각가', '이번 회차 최저 입찰가')}
        ${moneyField('market', '최근 실거래 시세', '비교 기준이 되는 최근 거래가', `<span class="flag-sample" id="val-market-flag">${marketFlagText()}</span>`)}
      </div>
      <div id="val-trade"></div>
      <div id="val-results"></div>
      <div id="val-plans"></div>
      <p class="foot-note">이 화면은 투자 판단을 대신하지 않습니다. ${s ? '경·공매 값은 데모 샘플이고, ' : ''} 계획 거리·단계는 기준일 ${esc(L.evidenceChecked)} 자료의 직선거리입니다. 실제 입찰 전에 매각물건명세서·등기부등본·토지이음·현장 확인을 하십시오.</p>
      <div class="disclaimer" id="val-disclaimer">
        <p class="disclaimer-k">투자 참고용 안내 · 면책 고지</p>
        <p class="disclaimer-body">${esc(DISCLAIMER)}</p>
        <p class="disclaimer-meta">리포트 PDF / 인쇄 시 이 고지가 리포트 하단에 함께 출력됩니다.</p>
      </div>`;
    recalcValue();
    renderValueTrade();
    renderValuePlans();
    buildPrintReport();
  }

  function marketFlagText() {
    const v = S.value;
    if (v.market == null) return '';
    if (v.marketSource === 'sample') return '시범 입력값 · 실거래가 아님';
    if (v.marketSource === 'trade') return '국토부 실거래 중앙값으로 계산 · ' + (v.marketNote || '');
    return '직접 입력값';
  }

  /* 투자가치 탭의 실거래 참고 상자: 필지 카드에서 받은 S.trade 를 쓴다 */
  function renderValueTrade() {
    const el = document.getElementById('val-trade');
    if (!el) return;
    const T = S.trade;
    if (!T) {
      el.innerHTML = `<div class="card val-trade"><div class="row">${infoBadge('unknown')}<b>주변 실거래가</b></div>
        <p class="meta">${S.api.trade ? '지도에서 필지를 누르거나 주소를 검색하면 그 동네 최근 3개월 국토부 실거래가를 불러옵니다.' : '이 서버에는 실거래가 연동이 없습니다. 최근 시세를 직접 넣으세요.'}</p></div>`;
      return;
    }
    el.innerHTML = `<div class="card val-trade">${tradeBlockHTML(T, true)}</div>`;
  }

  function recalcValue() {
    updateValueResults();
    updateValueCard();
    const flag = document.getElementById('val-market-flag');
    if (flag) flag.textContent = marketFlagText();
  }

  function valueResultsHTML() {
    const n = valueNumbers();
    const v = S.value;
    let band = ['대기', '감정가와 최저매각가를 넣으면 계산합니다.', 'unknown'];
    if (n.discount != null) {
      if (n.discount >= 30) band = ['넉넉', '', 'confirm'];
      else if (n.discount >= 15) band = ['보통', '', 'progress'];
      else band = ['얇음', '', 'check'];
      const kindTx = v.kind === 'apt' ? '아파트' : '토지·상가';
      band[1] = `${kindTx} 기준 감정가 대비 ${pct(n.discount)} 낮은 최저가입니다.`
        + (n.rise != null ? ` 입찰가가 최저가에서 ${pct(n.rise)} 넘게 오르면 시세(${wonShort(v.market)})와 같아집니다.` : '')
        + (n.gain != null && n.gain < 0 ? ' 지금 입력한 시세로는 차익이 없습니다.' : '');
    }
    return `<div class="card val-results">
      <div class="section-head"><h3>계산 결과</h3><span class="note">입력 즉시</span></div>
      <div class="res">
        <div class="res-k">① 감정가 대비 할인율 ${infoBadge('calc')}</div>
        <div class="res-v" id="res-discount">${pct(n.discount)}</div>
        <div class="res-s">최저매각가 ${wonShort(v.minPrice)} / 감정가 ${wonShort(v.appraisal)}${n.minRate != null ? ' · 감정가의 ' + pct(n.minRate) + ' 수준' : ''}</div>
      </div>
      <div class="res">
        <div class="res-k">② 최근 시세 대비 예상 시세차익 ${infoBadge('calc')}</div>
        <div class="res-v ${n.gain != null && n.gain < 0 ? 'neg' : ''}" id="res-gain">${n.gain == null ? '비교 시세를 입력하세요' : wonShort(n.gain) + ' · ' + pct(n.gainRate)}</div>
        <div class="res-s">${n.gain == null ? '최근 실거래 시세를 넣으면 시세차익을 계산합니다.' : `시세 ${wonShort(v.market)} − 최저가 ${wonShort(v.minPrice)}${n.entryRate != null ? ' · 투입(최저가) 대비 ' + (n.entryRate > 0 ? '+' : '') + pct(n.entryRate) : ''}`}</div>
      </div>
      <div class="res">
        <div class="res-k">③ 안전마진 요약</div>
        <div class="res-v"><span class="badge ${band[2]}" id="res-margin">${band[0]}</span></div>
        <div class="res-s">${esc(band[1])}</div>
      </div>
      <p class="foot-note">낙찰가·수리비·명도비·세금은 반영하지 않은 단순 계산입니다. 감정가·최저가·시세는 모두 입력값입니다.</p>
    </div>`;
  }

  function valueCardHTML() {
    const { n, cat, pos, warn, todo, band } = valueSignals();
    const v = S.value;
    const checked = VALUE_CHECKS.filter(([k]) => v.checks[k]).length;
    const list = (arr, cls) => arr.length ? `<ul class="sig-list ${cls}">${arr.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
    return `<div class="card val-card">
      <div class="top">
        <span class="badge neutral">투자가치 요약</span>
        ${infoBadge('calc')}<span class="meta">참고용 · 점수 아님</span>
      </div>
      <div class="sig-row">
        <div class="sig pos"><b id="val-pos">${pos.length}</b><span>긍정 신호</span></div>
        <div class="sig warn"><b>${warn.length}</b><span>주의</span></div>
        <div class="sig todo"><b>${todo.length}</b><span>확인 필요</span></div>
      </div>
      <div style="margin-top:10px"><span class="badge ${band[2]}" id="val-band">${band[0]}</span> <span class="meta">${esc(band[1])}</span></div>
      ${list(pos, 'pos')}${list(warn, 'warn')}
      <dl class="kv">
        <dt>가격 여력</dt><dd>${n.gainRate == null ? '비교 시세 없음' : '비교 시세 대비 ' + pct(n.gainRate)}</dd>
        <dt>계획 호재</dt><dd>${cat ? esc(cat.text) : '지점 없음'}</dd>
        <dt>호재 개수</dt><dd>1km 안 ${cat ? cat.in1 : 0}곳 · 3km 안 ${cat ? cat.in3 : 0}곳 (확정·추진)</dd>
        <dt>확인 항목</dt><dd>${checked}/${VALUE_CHECKS.length} 확인</dd>
        <dt>자료 상태</dt><dd>시세 ${infoBadge(v.market == null ? 'unknown' : v.marketSource === 'trade' ? 'calc' : v.marketSource === 'sample' ? 'sample' : 'input')} · 계획 단계 ${infoBadge('official')}<span class="fact-src">${v.marketSource === 'trade' ? '국토부 실거래 중앙값 기반 · ' : ''}계획 기준 ${esc(L.evidenceChecked)} · 거리는 직선 계산값</span></dd>
      </dl>
      <div class="chk-list">
        ${VALUE_CHECKS.map(([k, label, desc]) => `<label class="chk-item"><input type="checkbox" class="chk" data-check="${k}" ${v.checks[k] ? 'checked' : ''}><span><b>${esc(label)}</b> ${esc(desc)}</span></label>`).join('')}
      </div>
      <p class="verdict">참고용 분석 요약 — 점수가 아니라 근거 개수입니다 (입찰 전 권리분석·임차인·토지이음 확인 필수)</p>
    </div>`;
  }

  function updateValueResults() {
    const el = $('#val-results');
    if (el) el.innerHTML = valueResultsHTML();
  }
  function updateValueCard() {
    const el = $('#val-card');
    if (el) el.innerHTML = valueCardHTML();
  }

  /* 2040 계획·개발 변경 요약 — 거리 띠별로 묶고, 좌표 없는 시 전체 계획은 따로 */
  function planKindOf(p) {
    if (/도시기본계획/.test(p.name)) return ['도로·공간구조', 'road'];
    if (/정비기본계획/.test(p.name)) return ['정비정책', 'renewal'];
    if (/공공청사|행정타운/.test(p.name)) return ['공공시설', 'facility'];
    return ['기타', 'etc'];
  }
  function planLine(p, cls) {
    const [kindTx] = planKindOf(p);
    return `<div class="plan-line ${cls || ''}">
      <div class="row">${stageBadge(p.stage)}<span class="yr">${p.year ? p.year + ' 목표' : '목표연도 미표기'}</span><span class="badge neutral">${esc(p.event)}</span><span class="badge neutral">${esc(kindTx)}</span></div>
      <p class="ref">${esc(p.name)} · ${esc(p.date || '일자 미표기')} · ${esc(p.ref)}</p>
      <p>${esc(p.detail)}</p>
      ${srcLinks(p.sources)}
    </div>`;
  }

  function renderValuePlans() {
    const el = $('#val-plans');
    if (!el) return;
    const site = valueSite();
    if (!site) { el.innerHTML = ''; return; }
    const rows = L.nodes.map((n) => ({ n, d: kmBetween([site.lon, site.lat], [n.lon, n.lat]) }))
      .sort((a, b) => a.d - b.d);
    const bands = [
      { id: 'b1', label: '반경 1km', test: (d) => d <= 1 },
      { id: 'b3', label: '반경 1~3km', test: (d) => d > 1 && d <= 3 },
      { id: 'b5', label: '반경 3~5km', test: (d) => d > 3 && d <= 5 },
      { id: 'b5p', label: '5km 밖', test: (d) => d > 5 },
    ].map((b) => ({ ...b, rows: rows.filter((r) => b.test(r.d)) }));
    const cityPlans = L.plans.filter((p) => !p.mapNode);

    const nodeCard = (r) => {
      const n = r.n;
      const linked = L.plans.filter((p) => p.mapNode === n.id);
      const year = (n.relatedPlan || '').match(/20\d\d/);
      return `<article class="card plan-card val-node s-${n.stage === '확정' ? 'confirm' : n.stage === '추진' ? 'progress' : 'check'}">
        <div class="top">
          ${stageBadge(n.stage)}
          <span class="yr">${year ? year[0] + ' 목표' : '목표연도 미표기'}</span>
          <span class="badge neutral">${esc(n.kicker)}</span>
          <span class="dist">${r.d < 0.05 ? '현재 지점' : kmText(r.d)}</span>
        </div>
        <h3>${esc(n.name)}</h3>
        <p class="ref">핵심 변경점</p>
        <p>${esc(n.stageNote)}</p>
        ${linked.map((p) => `<p class="ref">관련 고시 · ${esc(p.name)} · ${esc(p.date || '일자 미표기')} · ${esc(p.ref)}</p>${srcLinks(p.sources)}`).join('')}
        ${srcLinks(n.sources)}
      </article>`;
    };

    el.innerHTML = `
      <div class="section-head" style="margin-top:14px"><h3>2030·2040 계획·개발 변경 요약</h3><span class="note">${esc(L.evidenceChecked)} 기준 · 직선거리</span></div>
      <p class="band-sum">${bands.map((b) => `${b.label} <b>${b.rows.length}</b>곳`).join(' · ')}</p>
      ${bands.map((b) => `
        <div class="band" id="val-band-${b.id}"><span class="band-k">${b.label}</span><span class="band-n">${b.rows.length}곳</span></div>
        ${b.rows.length ? b.rows.map(nodeCard).join('') : '<p class="foot-note">이 거리 안에 등록된 계획 거점이 없습니다.</p>'}
      `).join('')}
      <div class="section-head" style="margin-top:14px"><h3>시 전체 계획</h3><span class="note">위치 좌표 없음 · 거리 계산 제외</span></div>
      <div class="card">${cityPlans.map((p) => planLine(p, 'city-plan')).join('')}</div>
      <div class="card road-note">
        <h3>도로계획은 왜 거리로 안 보이나</h3>
        <p>2040 도시기본계획의 간선도로망은 원문 도면(PDF)의 좌표·선형을 확보하지 못해 지도에 그리거나 거리로 계산하지 않았습니다. 지어낸 선형을 표시하지 않는다는 원칙 때문입니다.</p>
        <p>필지별 도로 저촉·용도지역은 <a href="https://www.eum.go.kr/" target="_blank" rel="noopener">토지이음</a>에서, 각 계획의 변경 내용은 위 카드의 원문 링크에서 확인하십시오.</p>
      </div>`;
  }

  /* ══════════════════════ B2B 인쇄·PDF 리포트 ══════════════════════
     화면과 인쇄가 같은 숫자를 쓰도록, 리포트는 renderValue() 때마다 다시 만든다.
     화면에서는 숨기고 @media print 에서만 A4 용지로 보인다(styles.css). */
  const SITE_URL = /^https?:/.test(location.protocol) && !/localhost|127\.0\.0\.1/.test(location.host) ? location.origin : 'https://landlens-kr.pages.dev';

  /* ── 발행자(중개사무소) 정보: 리포트 머리글·임베드 띠에 쓴다. 이 브라우저에만 저장 ── */
  function safeLogo(u) { return /^https:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : ''; }
  function loadBrand() {
    let b = {};
    try { b = JSON.parse(localStorage.getItem('ll-brand') || '{}') || {}; } catch (e) { b = {}; }
    const e = S.embed || {};
    return {
      name: String(e.brand || b.name || '').slice(0, 40),
      person: String(e.person || b.person || '').slice(0, 30),
      tel: String(e.tel || b.tel || '').replace(/[^\d\-+() ]/g, '').slice(0, 20),
      logo: safeLogo(e.logo || b.logo),
    };
  }
  function saveBrand(b) {
    try { localStorage.setItem('ll-brand', JSON.stringify(b)); } catch (e) { /* noop */ }
  }
  const DISCLAIMER = '본 서비스의 시세·수익률·개발계획 정보는 공개 자료 기반의 참고용 추정치이며, 실제 경·공매 입찰 및 부동산 거래의 최종 판단과 책임은 이용자 본인에게 있습니다. 등기부등본·매각물건명세서·현장 임장을 반드시 별도로 확인하시기 바랍니다.';

  function todayText(d) {
    const t = d || new Date();
    const p = (x) => String(x).padStart(2, '0');
    return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate());
  }
  function wonBoth(n) { // 7억 8,000만원 (78,000만원) — 억원·만원 병기
    if (n == null || !isFinite(n)) return '—';
    return wonShort(n) + '<span class="pr-man">(' + Math.round(n / 1e4).toLocaleString('ko-KR') + '만원)</span>';
  }
  function distText(km) { return km < 0.05 ? '현재 지점' : kmText(km); }
  function cut(text, max) {
    const t = String(text == null ? '' : text);
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }

  /* evidence.json 에서 온 거점·계획 원문 링크를 중복 없이 모은다. */
  function reportSources(rows) {
    const out = [], seen = {};
    const push = (list) => (list || []).forEach(([name, url]) => {
      const k = url || name;
      if (!k || seen[k]) return;
      seen[k] = 1;
      out.push([name, url]);
    });
    rows.forEach((r) => {
      push(r.n.sources);
      L.plans.filter((p) => p.mapNode === r.n.id).forEach((p) => push(p.sources));
    });
    L.plans.filter((p) => !p.mapNode).forEach((p) => push(p.sources));
    return out;
  }

  function reportHTML() {
    const site = valueSite();
    const { n, pos, warn, todo, band } = valueSignals();
    const v = S.value;
    const z = S.zone || {};
    const s = v.sample;
    const rows = site
      ? L.nodes.map((x) => ({ n: x, d: kmBetween([site.lon, site.lat], [x.lon, x.lat]) })).sort((a, b) => a.d - b.d)
      : [];
    const near = rows.filter((r) => r.d <= 5);
    const shown = near.length ? near : rows.slice(0, 3);
    const cnt = (a, b) => rows.filter((r) => r.d > a && r.d <= b).length;
    const cityPlans = L.plans.filter((p) => !p.mapNode);
    const sources = reportSources(shown);
    const verdict = band[0];
    const kindTx = site ? (site.source === 'auction' ? '경·공매 물건' : site.source === 'search' ? '검색 지점' : '구역 중심') : '없음';
    const repNo = 'LL-' + String(v.itemId || (S.zoneKey || 'SITE')).toUpperCase() + '-' + todayText().replace(/-/g, '');

    const priceRows = [
      ['감정평가액', wonBoth(v.appraisal), '경·공매 감정평가액 (입력값)'],
      ['예상 낙찰가', wonBoth(v.minPrice), '이번 회차 최저매각가를 낙찰가로 본 값'],
      ['비교 시세', wonBoth(v.market), v.marketSource === 'sample' ? '감정가를 시세로 가정한 시범 입력값 · 실거래가 아님' : v.marketSource === 'trade' ? '국토부 실거래 ㎡당 중앙값 × 면적 (계산값)' : '직접 입력한 비교 시세'],
      ['예상 시세차익', n.gain == null ? '—' : (n.gain > 0 ? '+' : '') + wonBoth(n.gain), '최근 시세 − 예상 낙찰가'],
      ['시세차익률', pct(n.gainRate), '시세차익 ÷ 최근 시세'],
      ['감정가 대비 할인율', pct(n.discount), '최저매각가가 감정가보다 낮은 폭'],
      ['투입(낙찰가) 대비 수익률', n.entryRate == null ? '—' : (n.entryRate > 0 ? '+' : '') + pct(n.entryRate), '시세차익 ÷ 최저매각가'],
      ['손익분기 낙찰가', wonBoth(v.market), '낙찰가가 이 값을 넘으면 입력 시세 기준 차익 0'],
    ].map(([k, val, note]) => `<tr><th>${esc(k)}</th><td class="pr-num">${val}</td><td class="pr-sub2">${esc(note)}</td></tr>`).join('');

    const planRows = shown.map((r) => {
      const node = r.n;
      const yr = (node.relatedPlan || '').match(/20\d\d/);
      return `<tr>
        <td class="pr-num">${distText(r.d)}</td>
        <td><span class="pr-stage">${esc(node.stage)}</span></td>
        <td><b>${esc(node.name)}</b><br><span class="pr-sub2">${esc(node.kicker || '')}</span></td>
        <td>${esc(cut(node.stageNote, 150))}</td>
        <td class="pr-num">${yr ? yr[0] : '—'}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="5">반경 5km 안에 등록된 계획 거점이 없습니다.</td></tr>';

    const cityList = cityPlans.slice(0, 4).map((p) => `<li><b>${esc(p.name)}</b> · ${p.year ? p.year + ' 목표' : '목표연도 미표기'} · ${esc(p.stage)} · ${esc(p.event)} · ${esc(p.ref)}</li>`).join('');
    const srcList = sources.slice(0, 12).map(([name, url]) => `<li><span>${esc(name)}</span>${url ? `<br><span class="pr-url">${esc(url)}</span>` : ''}</li>`).join('')
      || '<li>등록된 원문 링크가 없습니다.</li>';

    return `<article class="pr-sheet">
      <header class="pr-head">
        ${(() => { const B = loadBrand(); return B.name
          ? `<div class="pr-brand pr-brand-co">${B.logo ? `<img src="${esc(B.logo)}" alt="" referrerpolicy="no-referrer">` : ''}<b>${esc(B.name)}</b><small>${esc([B.person, B.tel].filter(Boolean).join(' · '))}</small><span>with LandLens</span></div>`
          : '<div class="pr-brand">LandLens<span>0.4</span></div>'; })()}
        <div class="pr-title">
          <h1>투자가치 리포트 <em>B2B 상담용</em></h1>
          <p class="pr-sub">화성·용인 3D 도시계획 · 경·공매 · 시세차익 참고용 분석</p>
        </div>
        <div class="pr-meta">
          <div><span>기준일</span><b>${esc(L.checked)}</b></div>
          <div><span>출력일</span><b>${todayText()}</b></div>
          <div><span>리포트 번호</span><b>${esc(repNo)}</b></div>
        </div>
      </header>

      <section class="pr-sec">
        <h2>1. 대상 물건·지번</h2>
        <table class="pr-kv">
          <tbody>
            <tr><th>물건·지번명</th><td><b>${esc(site ? site.label : '분석 지점 없음')}</b></td></tr>
            <tr><th>구분</th><td>${esc(kindTx)}${s ? ' · ' + esc(s.channel + ' ' + s.caseNo) : ''}</td></tr>
            <tr><th>위치·비고</th><td>${esc(site ? site.note : '—')}</td></tr>
            <tr><th>물건 정보</th><td>${s ? esc(s.kind + ' · ' + s.area + ' · ' + (s.round ? s.round + '회차 · ' : '') + (s.fails != null ? s.fails + '회 유찰 · ' : '') + '입찰 ' + s.date) : '직접 입력값 (시범 샘플 물건 아님)'}</td></tr>
            <tr><th>구역</th><td>${esc((z.title || '—') + (z.city ? ' · ' + z.city : ''))}</td></tr>
            <tr><th>주소</th><td>${esc(z.road || z.lot || '—')}</td></tr>
            <tr><th>좌표</th><td>${site ? site.lon.toFixed(6) + ', ' + site.lat.toFixed(6) + ' (WGS84)' : '—'}</td></tr>
          </tbody>
        </table>
      </section>

      <section class="pr-sec">
        <h2>2. 가격 요약 <span class="pr-unit">억원·만원 병기</span></h2>
        <table class="pr-table pr-price">
          <tbody>${priceRows}</tbody>
        </table>
        <div class="pr-score">
          <b>${pos.length}<span>긍정</span> ${warn.length}<span>주의</span> ${todo.length}<span>확인 필요</span></b>
          <div>
            <p class="pr-verdict">${esc(verdict)}${pos.length ? ' · ' + esc(pos.join(' / ')) : ''}${warn.length ? ' · 주의: ' + esc(warn.join(' / ')) : ''}</p>
            <p class="pr-sub2">점수가 아니라 근거 개수입니다. “투자하라/말라”는 판정이 아닙니다.</p>
          </div>
        </div>
      </section>

      <section class="pr-sec">
        <h2>3. 반경 내 2030·2040 개발계획·교통 호재</h2>
        <p class="pr-lead">반경 1km <b>${cnt(-1, 1)}</b>곳 · 1~3km <b>${cnt(1, 3)}</b>곳 · 3~5km <b>${cnt(3, 5)}</b>곳 (확정·추진·검토 포함). 거리는 분석 지점과 계획 거점 좌표 사이의 직선거리이며 도로 이동거리가 아닙니다.</p>
        <table class="pr-table pr-plans">
          <thead><tr><th>거리</th><th>단계</th><th>거점·계획</th><th>핵심 변경점</th><th>목표</th></tr></thead>
          <tbody>${planRows}</tbody>
        </table>
        <div class="pr-city"><b>시 전체 계획</b><ul>${cityList || '<li>등록된 시 전체 계획이 없습니다.</li>'}</ul></div>
        <p class="pr-sub2">2040 도시기본계획의 간선도로망은 원문 도면 좌표가 없어 거리 계산에서 제외했습니다. 필지별 도로 저촉·용도지역은 토지이음에서 확인하십시오.</p>
      </section>

      <section class="pr-sec">
        <h2>4. 참고 출처</h2>
        <p class="pr-sub2">아래 원문 링크는 evidence.json 에 기록한 자료입니다. 링크는 출력 후 직접 열어 대조하십시오.</p>
        <ol class="pr-src">${srcList}</ol>
      </section>

      <section class="pr-sec">
        <h2>5. 입찰 전 확인 항목</h2>
        <ul class="pr-checks">
          ${VALUE_CHECKS.map(([k, label, desc]) => `<li><span class="pr-box">${v.checks[k] ? '✓' : ''}</span><span><b>${esc(label)}</b> · ${esc(desc)}</span></li>`).join('')}
        </ul>
        <p class="pr-sub2">표시는 이 화면에서 확인한 항목입니다. 실제 확인 결과와 원문 대조는 상담 시 함께 기록하십시오.</p>
      </section>

      <section class="pr-sec pr-memo">
        <h2>6. 상담 메모</h2>
        <ul class="pr-lines"><li></li><li></li><li></li><li></li><li></li><li></li></ul>
        <p class="pr-sign-line">상담자 <span>${esc([loadBrand().name, loadBrand().person].filter(Boolean).join(' '))}</span> · 확인일 <span></span></p>
      </section>

      <footer class="pr-foot">
        <p class="pr-disclaimer">${esc(DISCLAIMER)}</p>
        <div class="pr-sign"><b>LandLens</b> · ${SITE_URL}<span>자료 기준일 ${esc(L.checked)} (계획 근거 ${esc(L.evidenceChecked)}) · 지도 데이터 © OpenStreetMap 기여자, ODbL 1.0 · 이 리포트는 상담 참고용이며 원문 대조를 대신하지 않습니다.</span></div>
      </footer>
    </article>`;
  }

  function buildPrintReport() {
    const el = $('#print-report');
    if (!el) return;
    el.innerHTML = reportHTML();
  }

  function openReport() {
    buildPrintReport();
    if (!openReport.baseTitle) openReport.baseTitle = document.title;
    const baseTitle = openReport.baseTitle;
    const site = valueSite();
    document.title = '랜드렌즈 투자가치 리포트' + (site ? ' · ' + site.label : '') + ' · ' + todayText();
    let done = false;
    const restore = () => {
      if (done) return;
      done = true;
      document.title = baseTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    setTimeout(restore, 60000); // 인쇄 창을 닫지 않아도 제목이 남지 않게
    try {
      window.print();
    } catch (e) {
      restore();
      status('이 브라우저에서는 인쇄 창을 열 수 없습니다. Ctrl+P(모바일은 공유 → 인쇄)를 눌러 주세요.', 5000);
      return;
    }
    status('A4 리포트를 열었습니다 · 인쇄 창에서 “PDF로 저장”을 고르세요', 4200);
  }

  /* ── 공공데이터 어댑터 (data.go.kr 키를 나중에 꽂는 자리) ── */
  const DATA_GOV_STORE = 'landlens.datagov.key';
  function initDataGovAdapter() {
    if (window.LANDLENS_DATA_GOV_ADAPTER) return window.LANDLENS_DATA_GOV_ADAPTER;
    const endpoints = {
      aptTrade: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev',
      landTrade: 'https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade',
      onbid: 'https://apis.data.go.kr/B010003/OnbidRlstListService2/getRlstList2',
    };
    const preset = (window.LANDLENS_DATA_GOV_CONFIG && typeof window.LANDLENS_DATA_GOV_CONFIG === 'object')
      ? window.LANDLENS_DATA_GOV_CONFIG : {};
    const config = {
      serviceKey: preset.serviceKey || '',
      endpoints: Object.assign({}, endpoints, preset.endpoints || {}),
      enabled: !!preset.enabled,
    };
    if (!config.serviceKey) { try { config.serviceKey = localStorage.getItem(DATA_GOV_STORE) || ''; } catch (e) { /* 저장소 막힘 */ } }

    const adapter = {
      config,
      status() { return config.serviceKey ? 'configured' : 'not_configured'; },
      configure(opts) {
        opts = opts || {};
        if ('serviceKey' in opts) {
          config.serviceKey = String(opts.serviceKey || '').trim();
          try {
            if (config.serviceKey) localStorage.setItem(DATA_GOV_STORE, config.serviceKey);
            else localStorage.removeItem(DATA_GOV_STORE);
          } catch (e) { /* 저장소 막힘 */ }
        }
        if (opts.endpoints) Object.assign(config.endpoints, opts.endpoints);
        if ('enabled' in opts) config.enabled = !!opts.enabled;
        syncAdapterUI();
        return adapter.status();
      },
      /* 실거래가 조회 자리. 서버(CORS 우회) 경유가 준비되면 이 함수만 채우면 된다. */
      async marketPrice(q) {
        q = q || {};
        if (!config.serviceKey) return { status: 'not_configured', message: 'data.go.kr 인증키가 없습니다.' };
        if (!q.lawdCd || !q.dealYmd) return { status: 'need_query', message: '법정동코드(LAWD_CD)와 거래년월(DEAL_YMD)이 필요합니다.' };
        const url = new URL(config.endpoints.aptTrade);
        url.searchParams.set('serviceKey', config.serviceKey);
        url.searchParams.set('LAWD_CD', q.lawdCd);
        url.searchParams.set('DEAL_YMD', q.dealYmd);
        url.searchParams.set('numOfRows', String(q.numOfRows || 20));
        url.searchParams.set('pageNo', '1');
        try {
          const res = await fetch(url.toString());
          if (!res.ok) return { status: 'http_error', message: 'HTTP ' + res.status };
          return { status: 'ok', raw: await res.text() };
        } catch (e) {
          return { status: 'blocked', message: '브라우저에서 공공데이터 API를 직접 부를 수 없습니다(CORS). 서버 경유가 필요합니다.' };
        }
      },
    };
    window.LANDLENS_DATA_GOV_ADAPTER = adapter;
    return adapter;
  }
  function syncAdapterUI() {
    const a = window.LANDLENS_DATA_GOV_ADAPTER;
    const st = $('#adapter-state');
    if (st && a) {
      const ok = a.status() === 'configured';
      st.className = 'badge ' + (ok ? 'progress' : 'unknown');
      st.textContent = ok ? '키 설정됨 · 호출부 연결 대기' : '미설정';
    }
    const msg = $('#adapter-msg');
    if (msg && a) {
      msg.textContent = a.status() === 'configured'
        ? '인증키를 이 브라우저에 저장했습니다. 실제 실거래가 호출은 서버 경유 함수(marketPrice)를 채운 뒤 동작합니다.'
        : '인증키 없이도 계산기는 그대로 쓸 수 있습니다.';
    }
    const inp = $('#adapter-key');
    if (inp) inp.value = '';
  }

  function analyzeAuction(id) {
    const it = L.auction.items.filter((x) => x.id === id)[0];
    if (!it) return;
    const zone = L.zones[it.zone];
    if (!zone) return;
    const pos = offsetPoint(zone.center, it.offset);
    if (!S.zone.live && S.zoneKey !== it.zone) {
      S.value.site = null;
      loadZone(it.zone);
    }
    primeValue(it);
    S.value.site = {
      lon: pos[0], lat: pos[1],
      label: it.kind + ' · ' + it.address,
      note: '경·공매 시범 샘플 위치 · ' + it.channel + ' ' + it.caseNo + ' · 위치는 구역 중심에서 떨어진 표시용 지점(가상 지번, 필지 경계 아님)',
      source: 'auction',
    };
    setTab('value');
    renderValue();
    drawAnalysisPin();
    if (S.proj) {
      const x = S.proj.x(pos[0]), z = S.proj.z(pos[1]);
      flyTo(new THREE.Vector3(x, 720, z + 820), new THREE.Vector3(x, 0, z), 900);
    }
    status('투자가치 분석으로 이동 · ' + it.kind + ' · ' + it.channel, 4000);
  }

  function handleValueAction(act) {
    const v = S.value;
    if (act === 'print') {
      openReport();
      return;
    }
    if (act === 'goto') {
      const site = valueSite();
      if (!site || !S.proj) return;
      const x = S.proj.x(site.lon), z = S.proj.z(site.lat);
      flyTo(new THREE.Vector3(x, 720, z + 820), new THREE.Vector3(x, 0, z), 900);
      status('분석 지점으로 이동했습니다');
      return;
    }
    if (act === 'zone') {
      v.site = null;
      renderValue();
      drawAnalysisPin();
      resetView();
      return;
    }
    if (act === 'brand-save') {
      const g = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
      const logo = g('br-logo');
      if (logo && !safeLogo(logo)) { status('로고 주소는 https:// 로 시작해야 합니다', 2600); return; }
      saveBrand({ name: g('br-name'), person: g('br-person'), tel: g('br-tel'), logo });
      renderValue();
      status('리포트 발행자 정보를 저장했습니다', 2200);
      return;
    }
    if (act === 'adapter-save') {
      const inp = $('#adapter-key');
      const key = inp ? inp.value.trim() : '';
      const a = initDataGovAdapter();
      a.configure({ serviceKey: key });
      if (!key) status('인증키를 입력하면 저장됩니다', 2200);
      else status('인증키를 이 브라우저에만 저장했습니다', 2600);
      return;
    }
    if (act === 'adapter-clear') {
      const a = initDataGovAdapter();
      a.configure({ serviceKey: '' });
      status('저장한 인증키를 지웠습니다', 2200);
    }
  }

  function onMoneyInput(field, raw) {
    const v = S.value;
    const unit = v.units[field] || 'eok';
    const n = parseMoney(raw);
    v[field] = n == null ? null : Math.round(n * UNIT_FACTOR[unit]);
    if (field === 'market') { v.marketSample = false; v.marketSource = v.market == null ? null : 'input'; v.marketNote = '직접 입력한 비교 시세'; }
    const out = document.getElementById('val-' + field + '-won');
    if (out) out.textContent = v[field] == null ? (String(raw).trim() ? '숫자만 넣을 수 있습니다' : '값 없음') : wonShort(v[field]);
    recalcValue();
  }

  function setMoneyUnit(field, unit) {
    const v = S.value;
    if (v.units[field] === unit) return;
    v.units[field] = unit;
    const inp = document.getElementById('val-' + field);
    if (inp) {
      inp.value = moneyToDisplay(v[field], unit);
      inp.placeholder = unit === 'eok' ? '예: 7.8' : '예: 78000';
    }
    $$('#pane-value [data-for="' + field + '"]').forEach((b) => b.classList.toggle('on', b.dataset.unit === unit));
    const out = document.getElementById('val-' + field + '-won');
    if (out) out.textContent = v[field] == null ? '값 없음' : wonShort(v[field]);
    recalcValue();
  }

  function renderSources() {
    const z = S.zone;
    const el = $('#pane-sources');
    const rows = (z.sources || []).map(([n, u]) => `<tr><td><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a></td></tr>`).join('');
    const counts = z.counts || {};
    el.innerHTML = `
      <div class="card">
        <h3>이 화면의 자료</h3>
        <dl class="kv">
          <dt>기준일</dt><dd>${esc(L.checked)} (계획 근거 ${esc(L.evidenceChecked)})</dd>
          <dt>구역</dt><dd>${esc(z.title)} · ${esc(z.city)}</dd>
          <dt>건물·도로</dt><dd>OSM ${esc(z.fetched)} 추출 · 건물 ${counts.buildings || 0}동, 도로 ${counts.roads || 0}개, 철도 ${counts.rails || 0}구간, 역 ${counts.stations || 0}곳</dd>
          <dt>좌표 기준</dt><dd>${esc(z.centerNote || '미표기')}</dd>
          <dt>원본</dt><dd style="font-size:10.5px">${esc(z.source || '')}</dd>
        </dl>
      </div>
      <div class="card">
        <h3>배지 읽는 법</h3>
        <dl class="kv badge-legend">
          ${Object.keys(INFO).map((k) => `<dt>${infoBadge(k)}</dt><dd>${esc(INFO[k][2])}</dd>`).join('')}
          <dt>${stageBadge('확정')}</dt><dd>계획 원문에 적힌 절차 단계(확정·추진·검토). 정보의 확실성과는 다른 축입니다.</dd>
        </dl>
      </div>
      <div class="card">
        <h3>확인해야 할 한계</h3>
        <ul class="tight">
          ${(z.limits || []).map((t) => `<li>${esc(t)}</li>`).join('')}
          <li>OSM은 지역 커뮤니티 자료입니다. 규제·공적 경계·공시 높이의 근거로 쓰지 않습니다.</li>
          <li>주소 검색은 브이월드·도로명주소(공식)를 먼저 쓰고, 찾지 못하면 공용 지오코더(Nominatim)로 대신합니다. 이때는 필지를 식별하지 못하고 행정동 중심점으로 떨어질 수 있습니다.</li>
          <li>필지 면적은 연속지적도 경계로 계산한 추정값입니다. 토지대장 면적과 다를 수 있습니다.</li>
          <li>계획의 '확정·추진·검토'는 원문에 적힌 절차 단계이며, 개별 필지의 적용 여부는 별도 대조가 필요합니다.</li>
        </ul>
      </div>
      <div class="card">
        <h3>구역 원문</h3>
        <table class="data-table"><tbody>${rows || '<tr><td>원문 링크 없음</td></tr>'}</tbody></table>
      </div>
      <div class="card">
        <h3>라이선스와 귀속</h3>
        <ul class="tight">
          <li>지도 데이터 © <a href="${esc(L.credits.osm[1])}" target="_blank" rel="noopener">OpenStreetMap 기여자</a>, <a href="${esc(L.credits.odbl[1])}" target="_blank" rel="noopener">ODbL 1.0</a>. 변경된 추출물이며 원본 데이터베이스가 아닙니다.</li>
          <li>3D 엔진 <a href="${esc(L.credits.three[1])}" target="_blank" rel="noopener">Three.js r128</a>, MIT 라이선스. 사본 고지는 vendor/LICENSE-three.txt 에 있습니다.</li>
          <li>구조 참고 <a href="${esc(L.credits.ref[1])}" target="_blank" rel="noopener">muzbox1973/osm-real-buildings-3d-town</a> (MIT, © 2026 GPT PARK). 원 코드·데이터를 복제하지 않고 직접 작성했습니다.</li>
        </ul>
      </div>
      <div class="card">
        <h3>투자가치 계산 방식</h3>
        <ul class="tight">
          <li>할인율 = (감정가 − 최저매각가) ÷ 감정가</li>
          <li>시세차익 = 최근 시세 − 최저매각가 · 시세차익률 = 시세차익 ÷ 최근 시세</li>
          <li>가격 여력 점수 = min(시세차익률 ÷ 40, 1) × 60점</li>
          <li>계획 호재 점수 = 가장 가까운 확정·추진 거점의 거리·단계 가중치 × 40점 (1km 안 확정 1.0 · 추진 0.8 / 3km 0.7·0.55 / 5km 0.45·0.35 / 10km 0.2·0.15). 3km 안 확정·추진이 2곳 이상이면 최대 +0.1</li>
          <li>최근 시세칸은 처음에 <b>감정가를 시세로 가정한 시범 입력값</b>으로 채워져 있습니다. 실거래가가 아닙니다.</li>
          <li>낙찰가·수리비·명도비·취득세·양도세·공실 위험은 계산하지 않습니다.</li>
        </ul>
      </div>
      <div class="card">
        <h3>계획 호재 자료의 한계</h3>
        <ul class="tight">
          <li>거리는 분석 지점과 계획 거점 좌표 사이의 대권 직선거리입니다. 도로 이동거리가 아닙니다.</li>
          <li>2040 도시기본계획의 간선도로망은 원문 도면 좌표가 없어 지도·거리에 반영하지 않았습니다.</li>
          <li>확정·추진·검토는 원문에 적힌 절차 단계이고, 개별 필지에 적용되는지는 별도 확인이 필요합니다.</li>
          <li>경·공매 물건과 위치는 시범 샘플입니다. 실제 물건·필지는 법원경매정보·온비드·토지이음에서 확인하십시오.</li>
        </ul>
      </div>
      <p class="foot-note">랜드렌즈 0.4 · 데이터 묶음 생성 ${esc(L.generated)} · 이 화면은 공개 시범판입니다.</p>`;
  }

  function offsetPoint(center, offset) { // [동쪽 m, 북쪽 m]
    const dLat = offset[1] / 110574;
    const dLon = offset[0] / (111320 * Math.cos(rad(center[1])));
    return [center[0] + dLon, center[1] + dLat];
  }

  /* ────────────────────────── 주소 검색 ────────────────────────── */
  const NOMI = 'https://nominatim.openstreetmap.org/search';
  const OVP = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  let lastGeocode = 0;
  let searchAbort = null;

  function loading(on, title, sub) {
    const el = $('#loading');
    el.hidden = !on;
    if (on) {
      $('#loading-title').textContent = title || '주소를 찾고 있습니다';
      $('#loading-sub').textContent = sub || 'OpenStreetMap 응답을 기다리는 중';
    }
  }
  function note(text, isErr) {
    const el = $('#search-note');
    if (!text) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.className = 'search-note' + (isErr ? ' err' : '');
    el.innerHTML = text;
  }

  /* ────────────── 0.4 S2 · 공식 주소 검색·필지(서버 함수 /api/*) ────────────── */
  S.api = { search: false, parcel: false, checked: false };
  S.parcel = null;
  async function detectApi() {
    if (!/^https?:/.test(location.protocol)) { S.api.checked = true; return; }
    try {
      const r = await fetch('api/health', { cache: 'no-store' });
      const j = r.ok ? await r.json() : null;
      const k = (j && j.keys) || {};
      S.api.search = !!((k.JUSO_KEY && k.JUSO_KEY.set) || (k.VWORLD_KEY && k.VWORLD_KEY.set));
      S.api.parcel = !!(k.VWORLD_KEY && k.VWORLD_KEY.set);
      S.api.trade = !!(k.DATA_GO_KR_KEY && k.DATA_GO_KR_KEY.set);
    } catch (e) { /* 정적 서버(로컬 등)에서는 서버 함수가 없다 → 기존 Nominatim 경로 */ }
    S.api.checked = true;
    const src = $('.search-src') || $('#search-src');
    if (src && S.api.search) src.textContent = '도로명주소·브이월드(공식) · OpenStreetMap';
  }
  async function apiGet(path) {
    const r = await fetch(path, { signal: searchAbort ? searchAbort.signal : undefined });
    let j = null;
    try { j = await r.json(); } catch (e) { /* noop */ }
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error && j.error.message) || ('서버 응답 ' + r.status));
    return j;
  }
  async function searchOfficial(q) {
    // 서버(도로명주소 API) + 브라우저(브이월드 JSONP)를 함께 부르고 PNU 기준으로 합친다
    const VW = window.LandLensVWorld;
    const [srv, vw] = await Promise.all([
      apiGet('api/search?q=' + encodeURIComponent(q)).then((j) => j.items || [], () => []),
      S.api.parcel && VW ? VW.search(q).catch(() => []) : Promise.resolve([]),
    ]);
    const map = new Map();
    for (const it of srv.concat(vw)) {
      const k = it.pnu || ('t:' + (it.jibun || it.road));
      const cur = map.get(k);
      if (!cur) { map.set(k, Object.assign({}, it)); continue; }
      ['pnu', 'road', 'jibun', 'building'].forEach((f) => { if (!cur[f] && it[f]) cur[f] = it[f]; });
      if (cur.lon == null && it.lon != null) { cur.lon = it.lon; cur.lat = it.lat; }
    }
    return [...map.values()].slice(0, 12).map((it) => ({
      name: it.building || (it.jibun || it.road).split(' ').slice(-2).join(' '),
      display: [it.road, it.jibun].filter(Boolean).join(' · '),
      road: it.road, jibun: it.jibun, pnu: it.pnu,
      lat: it.lat, lon: it.lon, official: true,
    }));
  }
  /* 필지: 브이월드는 서버(해외 IP)를 막으므로 브라우저 JSONP(vworld.js)로 직접 받는다 */
  async function fetchParcel(q) {
    if (!window.LandLensVWorld) throw new Error('브이월드 모듈을 읽지 못했습니다');
    return window.LandLensVWorld.parcel(Object.assign({ around: true }, q));
  }

  /* 선택 필지(굵은 경계 + 반투명 면) · 주변 필지(가는 선) */
  function drawParcel() {
    for (const o of overlay.children.slice()) if (o.userData.pin === 'parcel') overlay.remove(o);
    if (!S.parcel || !S.proj) return;
    const P = S.proj, g = new THREE.Group();
    g.userData.pin = 'parcel';
    const ph = S.photo; // 사진 저장 중: 굵은 경계·진한 색
    const col = ph ? ph.parcel : 0xffd166, colN = PAL[S.theme].outline;
    // 주변 필지: 선분 묶음 하나로
    const seg = [];
    (S.parcel.neighbors || []).forEach((n) => (n.rings || []).forEach((r) => {
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        seg.push(P.x(a[0]), 0.7, P.z(a[1]), P.x(b[0]), 0.7, P.z(b[1]));
      }
    }));
    if (seg.length) {
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
      g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: colN, transparent: true, opacity: 0.45 })));
    }
    (S.parcel.rings || []).forEach((r) => {
      const pts = r.map((p) => [P.x(p[0]), P.z(p[1])]);
      const fill = flatPolygon(pts, 0.9);
      if (fill) g.add(new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: ph ? 0.34 : 0.28, side: THREE.DoubleSide, depthWrite: false })));
      const edge = ribbon(pts.concat([pts[0]]), ph ? ph.edge : 1.6, 1.0);
      if (edge) g.add(new THREE.Mesh(edge, new THREE.MeshBasicMaterial({ color: ph ? ph.edgeColor : col, side: THREE.DoubleSide })));
      // 경계 벽(낮은 발광 띠) — 건물 사이에서도 보이게
      const wall = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        wall.push(a[0], 0, a[1], b[0], 0, b[1], b[0], 6, b[1], a[0], 0, a[1], b[0], 6, b[1], a[0], 6, a[1]);
      }
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wall), 3));
      g.add(new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
    });
    overlay.add(g);
  }

  /* ── 지도 사진 저장: 사진용 진한 색 · 굵은 필지 경계 · 2~3배 해상도 · 라벨과 출처를 그림에 넣는다 ── */
  const PHOTO_PAL = {
    day: {
      sky: 0xcfd8e2, ground: 0xb2bbc4,
      bKnown: 0xf4ead6, bKnownRoof: 0xae9c7c, bUnknown: 0xd3dce6, bUnknownRoof: 0xa3b3c4,
      roadMajor: 0x46515e, roadMinor: 0x67717d, roadTunnel: 0xa9b0b8,
      rail: 0x5d5290, railSub: 0x245d96, railLight: 0x1f7a62,
      water: 0x7fbad6, park: 0x9fc98c, wood: 0x8fbb7c, grass: 0xbdd5a5, farmland: 0xd2ca93,
      parcel: 0xff922b, edgeColor: 0xd9480f,
    },
    night: {
      roadMajor: 0x5a91c4, roadMinor: 0x3f6d93, roadTunnel: 0x24435f,
      bKnown: 0x5f95d0, bKnownRoof: 0x74b3ee, bUnknown: 0x4f83b6, bUnknownRoof: 0x5f9bd0,
      rail: 0xbcb1e6, railSub: 0x6cc4f5, railLight: 0x55e0bd,
      water: 0x0b2a3e, park: 0x0d3320, wood: 0x0a2a19, grass: 0x0e301d,
      parcel: 0xffd166, edgeColor: 0xffe08a,
    },
  };
  function photoName() {
    const a = (S.parcel && S.parcel.facts && S.parcel.facts.address && S.parcel.facts.address.value)
      || (S.zone && (S.zone.label || S.zone.name)) || '지도';
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    const day = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
    return ('랜드렌즈_' + String(a).replace(/^경기도\s*/, '').replace(/[\\/:*?"<>|]+/g, ' ').trim() + '_' + day).replace(/\s+/g, '_') + '.png';
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function drawLabelsTo(ctx, s, mapRect) {
    const items = labelList.filter((it) => it.el.style.display !== 'none')
      .sort((a, b) => (+a.el.style.zIndex || 0) - (+b.el.style.zIndex || 0));
    for (const it of items) {
      const r = it.el.getBoundingClientRect();
      if (!r.width || r.right < mapRect.left || r.left > mapRect.right) continue;
      const cs = getComputedStyle(it.el);
      const x = (r.left - mapRect.left) * s, y = (r.top - mapRect.top) * s, w = r.width * s, h = r.height * s;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 6 * s;
      roundRect(ctx, x, y, w, h, Math.min(h / 2, (parseFloat(cs.borderTopLeftRadius) || 8) * s));
      const bg = cs.backgroundImage && cs.backgroundImage !== 'none'
        ? (S.theme === 'day' ? '#0b4fc4' : '#3b82f6') : cs.backgroundColor;
      ctx.fillStyle = bg; ctx.fill();
      ctx.restore();
      ctx.fillStyle = cs.color;
      ctx.font = cs.fontWeight + ' ' + (parseFloat(cs.fontSize) * s) + 'px ' + cs.fontFamily;
      ctx.textBaseline = 'middle';
      const padL = (parseFloat(cs.paddingLeft) || 8) * s;
      const txt = it.el.textContent.replace(/\s+/g, ' ').trim();
      ctx.fillText(txt, x + padL, y + h / 2, w - padL * 1.5);
    }
  }
  async function savePhoto(btn) {
    if (!renderer || !scene) return;
    const map = $('#map'), w = map.clientWidth, h = map.clientHeight;
    if (!w || !h) return;
    if (btn) btn.disabled = true;
    status('사진 만드는 중…', 4000);
    await new Promise((r) => setTimeout(r, 30));
    const s = Math.max(1, Math.min(3, Math.max(2, 2400 / w), 4096 / w, 4096 / h));
    const pal = PHOTO_PAL[S.theme] || PHOTO_PAL.day;
    const saved = { pr: renderer.getPixelRatio(), bg: scene.background.getHex(), cols: {} };
    let out = null;
    try {
      Object.keys(pal).forEach((k) => { if (MAT[k]) { saved.cols[k] = MAT[k].color.getHex(); MAT[k].color.setHex(pal[k]); } });
      saved.op = {}; // 녹지·물 같은 면은 사진에서 더 진하게
      AREA_PRIORITY.forEach((k) => { if (MAT[k]) { saved.op[k] = MAT[k].opacity; MAT[k].opacity = Math.min(0.6, MAT[k].opacity * 2.4); } });
      if (pal.sky != null) scene.background.setHex(pal.sky);
      if (scene.fog) { saved.near = scene.fog.near; saved.far = scene.fog.far; scene.fog.near = 1e7; scene.fog.far = 2e7; }
      const camDist = camera.position.distanceTo(controls.target);
      S.photo = { parcel: pal.parcel, edgeColor: pal.edgeColor, edge: clamp(camDist * 0.0042, 2.4, 14) };
      if (S.parcel) drawParcel();
      renderer.setPixelRatio(s);
      renderer.setSize(w, h, false);
      updateLabels();
      renderer.render(scene, camera);
      const foot = Math.round(34 * s);
      out = document.createElement('canvas');
      out.width = renderer.domElement.width; out.height = renderer.domElement.height + foot;
      const ctx = out.getContext('2d');
      ctx.drawImage(renderer.domElement, 0, 0);
      if (S.labels) drawLabelsTo(ctx, out.width / w, map.getBoundingClientRect());
      // 아래 띠: 이름·주소·날짜 + 출처(OSM은 표기 의무)
      const fy = out.height - foot;
      ctx.fillStyle = S.theme === 'day' ? '#ffffff' : '#0b1726';
      ctx.fillRect(0, fy, out.width, foot);
      ctx.fillStyle = S.theme === 'day' ? '#1b2530' : '#e6eef8';
      ctx.textBaseline = 'middle';
      const fs = Math.round(12.5 * s);
      ctx.font = '800 ' + fs + 'px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      const where = (S.parcel && S.parcel.facts && S.parcel.facts.address && S.parcel.facts.address.value) || (S.zone && (S.zone.label || S.zone.name)) || '';
      const d = new Date();
      const left = '랜드렌즈' + (where ? ' · ' + where : '') + ' · ' + d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate();
      ctx.fillText(left, 12 * s, fy + foot / 2, out.width * 0.6);
      ctx.font = '600 ' + Math.round(11 * s) + 'px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      ctx.fillStyle = S.theme === 'day' ? '#4a5868' : '#9db4cc';
      ctx.textAlign = 'right';
      ctx.fillText('지도 © OpenStreetMap 기여자 · 필지 국토교통부', out.width - 12 * s, fy + foot / 2, out.width * 0.38);
      ctx.textAlign = 'left';
    } catch (e) {
      out = null;
      status('사진을 만들지 못했습니다 · ' + (e && e.message || e), 4000);
    } finally {
      Object.keys(saved.cols).forEach((k) => MAT[k].color.setHex(saved.cols[k]));
      Object.keys(saved.op || {}).forEach((k) => { MAT[k].opacity = saved.op[k]; });
      scene.background.setHex(saved.bg);
      if (scene.fog && saved.near != null) { scene.fog.near = saved.near; scene.fog.far = saved.far; }
      S.photo = null;
      if (S.parcel) drawParcel();
      renderer.setPixelRatio(saved.pr);
      resize();
      if (btn) btn.disabled = false;
    }
    if (!out) return;
    const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
    if (!blob) { status('사진을 만들지 못했습니다', 3000); return; }
    const name = photoName();
    const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
    if (file && canShare() && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '랜드렌즈 지도' }); status('사진을 보냈습니다', 2200); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    status('사진 저장 · ' + name + ' (' + out.width + '×' + out.height + ')', 4000);
    S.lastPhoto = { name, w: out.width, h: out.height, bytes: blob.size };
  }

  const STATUS_TXT = { official: '공식 확인', estimated: '추정', unknown: '미확인' };
  function factRow(label, f, fmt) {
    if (!f) return ''; // 이 자료원이 주지 않는 항목은 줄을 만들지 않는다
    const v = f.value == null || f.value === '' ? '<span class="fact-src" style="display:inline">자료 없음</span>' : (fmt ? fmt(f.value) : esc(f.value));
    return `<dt>${label}</dt><dd>${v} ${window.LandLensHeight.badge(f)}<span class="fact-src">${esc(f.source || '')}${f.asOf ? ' · ' + esc(f.asOf) : ''}</span></dd>`;
  }
  /* 보고 있는 필지 링크 보내기: 휴대폰은 공유 창(카톡·문자), PC·막힌 곳은 링크 복사 */
  const canShare = () => !!navigator.share && window.matchMedia('(pointer:coarse)').matches;
  function parcelLink(p) {
    const u = new URL(SITE_URL + '/');
    if (S.embed) { // 사무소 이름이 들어간 화면은 그 이름 그대로 보낸다
      const cur = new URLSearchParams(location.search);
      ['embed', 'brand', 'person', 'tel', 'logo', 'theme', 'search', 'tab'].forEach((k) => { if (cur.get(k)) u.searchParams.set(k, cur.get(k)); });
    }
    u.searchParams.set('pnu', p.pnu);
    return u.toString();
  }
  async function shareParcel(btn) {
    const p = S.parcel;
    if (!p) return;
    const addr = (p.facts && p.facts.address && p.facts.address.value) || '선택한 필지';
    const text = addr + ' 3D 지도', url = parcelLink(p);
    if (canShare()) {
      try { await navigator.share({ title: '랜드렌즈', text, url }); return; } catch (e) {
        if (e.name === 'AbortError') return; // 사용자가 공유 창을 닫음
      }
    }
    try {
      await navigator.clipboard.writeText(text + '\n' + url);
      const old = btn.textContent;
      btn.textContent = '복사했습니다 · 대화창에 붙여 넣으세요';
      setTimeout(() => { btn.textContent = old; }, 2600);
    } catch (e) { window.prompt('아래 링크를 길게 눌러 복사하세요', url); }
  }
  function showParcelCard() {
    const p = S.parcel;
    if (!p) return;
    const F = p.facts || {};
    const m2 = (v) => `${Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} ㎡ <span class="fact-src">약 ${(v / 3.3058).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평</span>`;
    const won = (v) => `${Number(v).toLocaleString('ko-KR')} 원/㎡`;
    const total = F.areaM2 && F.areaM2.value && F.officialPricePerM2 && F.officialPricePerM2.value
      ? `<p class="sub">공시지가 × 면적 ≈ <b>${wonShort(F.areaM2.value * F.officialPricePerM2.value)}</b> (계산값 · 시세 아님)</p>` : '';
    const plans = (p.landUsePlans && p.landUsePlans.items) || [];
    $('#insp-body').innerHTML = `
      <h3>${esc((F.address && F.address.value) || '필지')}</h3>
      <p class="sub">PNU ${esc(p.pnu)}</p>
      <button type="button" class="btn mini share-btn" data-share>${canShare() ? '카톡·문자로 보내기' : '이 땅 링크 복사'}</button>
      <dl class="kv">
        ${factRow('지목', F.landCategory)}
        ${factRow('면적', F.areaM2, m2)}
        ${factRow('용도지역', F.zoning)}
        ${factRow('공시지가', F.officialPricePerM2, won)}
        ${factRow('이용상황', F.landUse)}
        ${factRow('도로접면', F.roadSide)}
        ${factRow('지형', F.terrain)}
      </dl>
      ${total}
      <h4 class="insp-h">토지이용계획 ${plans.length ? `<span class="badge confirm">공식 확인</span>` : `<span class="badge unknown">미확인</span>`}</h4>
      ${plans.length ? `<ul class="lu-list">${plans.slice(0, 18).map((u) => `<li>${esc(u.name)}${u.relation ? ` <span class="fact-src" style="display:inline">${esc(u.relation)}</span>` : ''}</li>`).join('')}</ul>`
        : `<p class="sub">${esc((p.landUsePlans && p.landUsePlans.note) || '목록을 받지 못했습니다.')}</p>`}
      <p class="fact-src">${esc((p.landUsePlans && p.landUsePlans.source) || '')}</p>
      <div id="insp-trade">${S.trade && S.trade.pnu === p.pnu ? tradeBlockHTML(S.trade) : (S.api.trade ? '<p class="sub">주변 실거래가를 불러오는 중…</p>' : '')}</div>
      <div class="warn">${esc(p.disclaimer || '')}</div>
      <div class="srcs"><a class="src" href="${esc(p.links && p.links.eum || 'https://www.eum.go.kr/')}" target="_blank" rel="noopener">토지이음에서 확인</a></div>`;
    $('#inspector').hidden = false;
    $('#insp-body').scrollTop = 0;
    if (S.api.trade && !(S.trade && S.trade.pnu === p.pnu)) loadTrade(p);
    notifyParent('parcel', { pnu: p.pnu, address: F.address && F.address.value, center: p.center });
  }

  /* ── 주변 실거래가 (국토부, 서버 /api/trade) ── */
  function umdOf(addr) { // '경기도 용인시 처인구 원삼면 목신리 산12' → '원삼면 목신리'
    const t = String(addr || '').trim().split(/\s+/);
    let i = 0; t.forEach((w, k) => { if (/(시|군|구|도)$/.test(w)) i = k + 1; });
    const rest = t.slice(i);
    if (rest.length && /^(산)?\d/.test(rest[rest.length - 1])) rest.pop();
    if (rest.length && rest[rest.length - 1] === '산') rest.pop(); // '산 161-1' 처럼 띄어 쓴 경우
    return rest.join(' ');
  }
  async function loadTrade(p) {
    const addr = p.facts && p.facts.address && p.facts.address.value;
    const umd = umdOf(addr), lawd = String(p.pnu || '').slice(0, 5);
    if (!/^\d{5}$/.test(lawd)) return;
    const q = (kind) => apiGet(`api/trade?kind=${kind}&lawd=${lawd}&months=3${umd ? '&umd=' + encodeURIComponent(umd) : ''}`).catch((e) => ({ ok: false, error: e.message }));
    const [apt, land] = await Promise.all([q('apt'), q('land')]);
    if (!S.parcel || S.parcel.pnu !== p.pnu) return; // 그사이 다른 필지를 골랐다
    const F = p.facts || {};
    S.trade = { pnu: p.pnu, umd, lawd, apt, land, areaM2: F.areaM2 && F.areaM2.value, jimok: F.landCategory && F.landCategory.value, label: addr };
    const box = document.getElementById('insp-trade');
    if (box) box.innerHTML = tradeBlockHTML(S.trade);
    renderValueTrade();
  }
  const perPy = (perM2) => perM2 == null ? '' : ` <span class="fact-src" style="display:inline">평당 ${wonShort(perM2 * 3.3058)}</span>`;
  /* 필지 계산용 토지 비교군: 같은 지목·지분 아닌 거래만, 3건 이상일 때만 중앙값 */
  function landComp(T) {
    const R = T && T.land;
    if (!R || R.ok === false || !R.items) return { n: 0, median: null, jimok: '' };
    const jm = String(T.jimok || '').replace(/\(.*\)/, '').trim();
    const rows = R.items.filter((t) => t.perM2 != null && !/지분/.test(t.share || '') && (!jm || t.jimok === jm));
    const med = (a) => { const x = a.slice().sort((p, q) => p - q), h = x.length >> 1; return x.length ? (x.length % 2 ? x[h] : Math.round((x[h - 1] + x[h]) / 2)) : null; };
    const per = rows.map((t) => t.perM2);
    const areaMed = med(rows.map((t) => t.areaM2).filter((v) => v > 0));
    // 규모가 5배 넘게 다르면 ㎡당 가격을 그대로 곱할 수 없다(대규모 필지는 ㎡당 가격이 크게 낮다)
    const sizeOk = !(T.areaM2 && areaMed) || (T.areaM2 / areaMed <= 5 && areaMed / T.areaM2 <= 5);
    return { n: per.length, median: per.length >= 3 && sizeOk ? med(per) : null, jimok: jm, areaMed, sizeOk };
  }
  const ymText = (ms) => { const a = (ms || []).slice().sort(); return a.length ? `${a[0].slice(0, 4)}.${a[0].slice(4)}~${a[a.length - 1].slice(4)}월` : ''; };
  function tradeBlockHTML(T, inValue) {
    const head = `<h4 class="insp-h">주변 실거래가 ${infoBadge('official')}</h4>
      <p class="fact-src">국토교통부 실거래가 · ${esc(T.umd || '같은 시군구')} · ${esc(ymText(T.apt && T.apt.months))} · 해제 거래 제외 · 신고가 기준</p>`;
    const part = (R, kind) => {
      const tx = kind === 'apt' ? '아파트' : '토지';
      if (!R || R.ok === false) return `<p class="sub">${tx} · ${infoBadge('unknown')} ${esc((R && R.error) || '자료 없음')}</p>`;
      if (!R.count) return `<p class="sub">${tx} · 이 동네 최근 3개월 거래 없음</p>`;
      const rows = R.items.slice(0, 3).map((t) => kind === 'apt'
        ? `<li>${esc(t.name)} ${t.areaM2 ? Math.round(t.areaM2) + '㎡' : ''} ${t.floor != null ? t.floor + '층' : ''} · <b>${wonShort(t.priceWon)}</b> <span class="fact-src" style="display:inline">${esc(t.date || '')}</span></li>`
        : `<li>${esc(t.jimok || '')} ${t.areaM2 ? Math.round(t.areaM2).toLocaleString('ko-KR') + '㎡' : ''}${t.share ? ' (' + esc(t.share) + ')' : ''} · <b>${wonShort(t.priceWon)}</b> <span class="fact-src" style="display:inline">${esc(t.date || '')}</span></li>`).join('');
      return `<div class="trade-part"><p><b>${tx} ${R.count}건</b> · ㎡당 중앙값 <b>${wonShort(R.summary.medianPerM2)}</b>${perPy(R.summary.medianPerM2)}</p><ul class="lu-list">${rows}</ul></div>`;
    };
    // 이 필지에 적용한 계산값: 토지 ㎡당 중앙값 × 필지 면적
    const lc = landComp(T);
    const est = lc.median && T.areaM2 ? Math.round(lc.median * T.areaM2) : null;
    const estLine = est ? `<p class="sub">같은 지목(${esc(lc.jimok || '전체')}) 단독 거래 ${lc.n}건 ㎡당 중앙값 ${wonShort(lc.median)} × 이 필지 면적 ≈ <b>${wonShort(est)}</b> ${infoBadge('calc')} <span class="fact-src" style="display:inline">시세 아님 · 위치·도로·규모 차이로 크게 다를 수 있음</span></p>
      <button type="button" class="btn ghost mini" data-trade-use="land">이 값을 투자가치 '비교 시세'로</button>`
      : (T.land && T.land.ok !== false && T.land.count ? `<p class="sub">${infoBadge('unknown')} ${lc.n >= 3 && !lc.sizeOk
          ? `같은 지목 거래(중앙 ${Math.round(lc.areaMed).toLocaleString('ko-KR')}㎡)와 이 필지(${Math.round(T.areaM2).toLocaleString('ko-KR')}㎡)의 규모 차이가 커서`
          : `같은 지목(${esc(lc.jimok || '-')}) 단독 거래가 ${lc.n}건뿐이라`} 이 필지에 적용한 계산값은 만들지 않았습니다.</p>` : '');
    const am = T.apt && T.apt.ok !== false && T.apt.count ? T.apt.items[0] : null;
    const aptBtn = am && inValue ? `<button type="button" class="btn ghost mini" data-trade-use="apt">아파트 ㎡당 중앙값 × 면적으로</button>` : '';
    return head + part(T.apt, 'apt') + part(T.land, 'land') + estLine + aptBtn;
  }
  function useTrade(kind) {
    const T = S.trade; if (!T) return;
    const v = S.value;
    let won = null, note = '';
    if (kind === 'land') {
      const lc = landComp(T), m = lc.median;
      if (m && T.areaM2) { won = Math.round(m * T.areaM2); note = `${lc.jimok || '토지'} ㎡당 ${wonShort(m)}(${lc.n}건) × ${Math.round(T.areaM2).toLocaleString('ko-KR')}㎡`; }
    } else {
      const m = T.apt && T.apt.summary && T.apt.summary.medianPerM2;
      const raw = window.prompt('비교할 아파트 전용면적(㎡)을 넣으세요', '84');
      const a = raw == null ? null : Number(String(raw).replace(/[^\d.]/g, ''));
      if (m && a > 0) { won = Math.round(m * a); note = `아파트 ㎡당 ${wonShort(m)} × ${a}㎡`; }
    }
    if (won == null) { status('실거래 계산값을 만들 수 없습니다', 2400); return; }
    v.market = won; v.marketSample = false; v.marketSource = 'trade'; v.marketNote = note + ' · ' + (T.umd || '');
    v.units.market = unitFor(won);
    if (!v.site && T.label && S.parcel && S.parcel.center) v.site = { lon: S.parcel.center[0], lat: S.parcel.center[1], label: T.label, note: '선택한 필지(연속지적도)', source: 'search' };
    setTab('value');
    renderValue();
    status('비교 시세를 국토부 실거래 계산값으로 채웠습니다', 3000);
  }
  async function selectParcelAt(lon, lat) {
    if (!S.api.parcel || S.busy) return false;
    try {
      status('필지 정보를 받는 중…');
      S.parcel = await fetchParcel({ lon: +lon.toFixed(7), lat: +lat.toFixed(7) });
      drawParcel();
      showParcelCard();
      status(`필지 ${(S.parcel.facts.jibun && S.parcel.facts.jibun.value) || S.parcel.pnu} · 연속지적도(공식)`);
      return true;
    } catch (e) {
      status('필지 정보 없음 · ' + e.message);
      return false;
    }
  }

  async function geocode(q) {
    const gap = 1100 - (Date.now() - lastGeocode);
    if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    lastGeocode = Date.now();
    const url = `${NOMI}?format=jsonv2&limit=6&countrycodes=kr&accept-language=ko&addressdetails=1&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: searchAbort ? searchAbort.signal : undefined });
    if (!res.ok) throw new Error('주소 검색 서버 응답 ' + res.status);
    const js = await res.json();
    return js.map((x) => ({
      name: x.name || '',
      display: x.display_name || '',
      lat: +x.lat, lon: +x.lon,
      type: x.type, addresstype: x.addresstype, category: x.category,
      bbox: x.boundingbox,
    }));
  }

  /* ── 원본 OSM XML(API 0.6) 경로: 작은 반경에서 빠르다 ── */
  function bboxOf(lat, lon, r) {
    const dLat = (r + 60) / 110574;
    const dLon = (r + 60) / (111320 * Math.abs(Math.cos(rad(lat))));
    return [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => v.toFixed(6)).join(',');
  }

  /* 받은 지도를 이 브라우저에 보관(7일): 같은 곳을 다시 열 때 서버가 혼잡해도 바로 뜬다 */
  const MAP_CACHE = 'll-osm-v1', MAP_TTL = 7 * 86400000, MAP_MAX = 12;
  const mapKey = (id) => location.origin + '/__osm-cache/' + encodeURIComponent(id);
  const originTag = (hit) => (hit ? `(이 기기 저장본 ${new Date(hit.at).toLocaleDateString('sv-SE')})` : '(실시간 원본)');
  async function mapCacheGet(id) {
    try {
      const c = await caches.open(MAP_CACHE), res = await c.match(mapKey(id));
      if (!res) return null;
      const at = Number(res.headers.get('X-At'));
      if (!(Date.now() - at < MAP_TTL)) return null; // 오래된 저장본은 새로 받은 것으로 덮어쓴다
      return { text: await res.text(), at };
    } catch (e) { return null; } // 저장소가 막힌 브라우저에서는 늘 새로 받는다
  }
  async function mapCachePut(id, text) {
    try {
      const c = await caches.open(MAP_CACHE);
      await c.put(mapKey(id), new Response(text, { headers: { 'X-At': String(Date.now()) } }));
      const ks = await c.keys();
      for (const k of ks.slice(0, Math.max(0, ks.length - MAP_MAX))) await c.delete(k);
    } catch (e) { /* noop */ }
  }

  async function fetchOsmApi(lat, lon, radius) {
    const url = 'https://api.openstreetmap.org/api/0.6/map?bbox=' + bboxOf(lat, lon, radius);
    const hit = await mapCacheGet(url);
    let text = hit && hit.text;
    if (!text) {
      const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      text = await res.text();
      if (text.indexOf('<osm') < 0) throw new Error('OSM XML 형식이 아닙니다');
    }
    const parsed = parseOsmXml(text, lat, lon, radius);
    if (!hit) mapCachePut(url, text);
    return { parsed, origin: 'OpenStreetMap API 0.6 ' + originTag(hit), url, at: hit && hit.at };
  }

  function parseOsmXml(text, lat0, lon0, radius) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('XML 해석 실패');
    const nodes = new Map();
    doc.querySelectorAll('node').forEach((n) => {
      const la = parseFloat(n.getAttribute('lat')), lo = parseFloat(n.getAttribute('lon'));
      if (isFinite(la) && isFinite(lo)) nodes.set(n.getAttribute('id'), [lo, la]);
    });
    const out = { buildings: [], roads: [], rails: [], stations: [], areas: [] };
    const minArea = radius > 2000 ? 120 : 20;
    const near = (lon, lat) => kmBetween([lon0, lat0], [lon, lat]) <= (radius * 1.12) / 1000;
    const tags = (el) => {
      const t = {};
      const ts = el.getElementsByTagName('tag');
      for (let i = 0; i < ts.length; i++) t[ts[i].getAttribute('k')] = ts[i].getAttribute('v');
      return t;
    };
    const ways = doc.querySelectorAll('way');
    for (let i = 0; i < ways.length; i++) {
      const w = ways[i];
      const t = tags(w);
      const nds = w.getElementsByTagName('nd');
      const pts = [];
      for (let j = 0; j < nds.length; j++) {
        const p = nodes.get(nds[j].getAttribute('ref'));
        if (p) pts.push(p);
      }
      if (pts.length < 2) continue;
      const id = w.getAttribute('id');
      const date = (w.getAttribute('timestamp') || '').slice(0, 10);
      if (t.building && t.building !== 'no') {
        if (pts.length < 4) continue;
        const a = pts[0], b = pts[pts.length - 1];
        if (Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9) continue; // 닫힌 외곽선만
        const ring = pts.slice(0, -1);
        if (ringAreaM2(ring) < minArea) continue;
        if (!near(ring[0][0], ring[0][1])) continue;
        const h = parseFloat(t.height);
        const lv = parseFloat(t['building:levels']);
        out.buildings.push({
          id, name: t.name || '', height: h > 0 ? h : null, levels: lv > 0 ? lv : null,
          kind: t.building, date, ring,
        });
        continue;
      }
      if (t.highway) {
        if (!ROADW[t.highway]) continue;
        out.roads.push({ type: t.highway, name: t.name || '', bridge: !!t.bridge && t.bridge !== 'no', tunnel: !!t.tunnel && t.tunnel !== 'no', pts });
        continue;
      }
      if (t.railway) {
        if (['rail', 'subway', 'light_rail', 'monorail', 'tram'].indexOf(t.railway) < 0) continue;
        if (['yard', 'siding', 'spur', 'crossover'].indexOf(t.service) >= 0) continue;
        const under = (!!t.tunnel && t.tunnel !== 'no') || t.location === 'underground' || parseFloat(t.layer || 0) < 0;
        out.rails.push({ id, name: t.name || '', kind: t.railway, under, bridge: !!t.bridge && t.bridge !== 'no', pts });
        continue;
      }
      const kind = areaKindOf(t);
      if (kind) {
        if (pts.length < 4) continue;
        const a = pts[0], b = pts[pts.length - 1];
        if (Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9) continue;
        const ring = pts.slice(0, -1);
        if (ringAreaM2(ring) < 900) continue;
        out.areas.push({ kind, name: t.name || '', ring });
      }
    }
    doc.querySelectorAll('node').forEach((n) => {
      const t = tags(n);
      if (t.railway !== 'station') return;
      const la = parseFloat(n.getAttribute('lat')), lo = parseFloat(n.getAttribute('lon'));
      if (!isFinite(la) || !isFinite(lo)) return;
      if (!near(lo, la)) return;
      out.stations.push({ id: n.getAttribute('id'), name: t.name || '', lat: la, lon: lo, kind: t.station || 'rail' });
    });
    return finishParsed(out, radius);
  }

  function finishParsed(out, radius) {
    out.areas.sort((a, b) => ringAreaM2(b.ring) - ringAreaM2(a.ring));
    out.areas = out.areas.slice(0, 130);
    if (radius > 2000 && out.buildings.length > 3600) {
      out.buildings.sort((a, b) => ringAreaM2(b.ring) - ringAreaM2(a.ring));
      out.buildings = out.buildings.slice(0, 3600);
    }
    return out;
  }

  async function fetchLive(lat, lon, radius) {
    const tryOverpass = async () => {
      const o = await overpass(overpassQuery(lat, lon, radius));
      return { parsed: finishParsed(parseOverpass(o.js, radius), radius), radius, origin: 'Overpass API ' + originTag(o.hit), url: 'https://overpass-api.de/', at: o.hit && o.hit.at };
    };
    const tryOsm = async (m) => Object.assign(await fetchOsmApi(lat, lon, m), { radius: m });
    // 3 km 는 공개 Overpass 만 줄 수 있어 자주 막힌다 → 실패하면 1 km 지도로 대신 연다
    const chain = radius <= 1500 ? [() => tryOsm(radius), tryOverpass] : [tryOverpass, () => tryOsm(1000)];
    const sub = document.getElementById('loading-sub');
    for (let i = 0; i < chain.length; i++) {
      try { return await chain[i](); } catch (e) { console.warn('[map]', e.message); }
      if (sub && i < chain.length - 1) sub.textContent = radius > 1500 ? '3 km 지도 서버가 혼잡해 1 km 지도로 여는 중' : '다른 지도 서버로 다시 시도하는 중';
    }
    throw new Error('무료 지도 서버가 혼잡합니다. 잠시 뒤 다시 검색해 주세요');
  }

  /* 공개 서버 두 곳에 함께 묻고 먼저 온 정상 응답을 쓴다. 고장 난 서버는 HTTP 200 으로 오류 페이지(HTML)를 주기도 한다 */
  async function overpass(query) {
    const hit = await mapCacheGet(query);
    if (hit) return { js: JSON.parse(hit.text), hit };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 45000);
    const ask = async (url) => {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: ac.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.trimStart()[0] !== '{') throw new Error('서버 오류 페이지');
      const js = JSON.parse(text);
      if (js.remark && /error|timed out|memory/i.test(js.remark)) throw new Error(js.remark.slice(0, 80));
      if (!js.elements || !js.elements.length) throw new Error('빈 응답');
      return { js, text };
    };
    try {
      const got = await new Promise((ok, no) => {
        let left = OVP.length;
        const errs = [];
        OVP.forEach((u) => ask(u).then(ok, (e) => {
          errs.push(u.split('/')[2] + ': ' + (e.name === 'AbortError' ? '응답 시간 초과' : e.message));
          if (!--left) no(new Error(errs.join(' / ')));
        }));
      });
      mapCachePut(query, got.text);
      return { js: got.js, hit: null };
    } finally { clearTimeout(timer); ac.abort(); }
  }

  function overpassQuery(lat, lon, r) {
    const a = `around:${r},${lat.toFixed(6)},${lon.toFixed(6)}`;
    return `[out:json][timeout:70];(
way["building"](${a});
relation["building"]["type"="multipolygon"](${a});
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${a});
way["railway"~"^(rail|subway|light_rail|monorail|tram)$"](${a});
node["railway"="station"](around:${Math.round(r * 1.1)},${lat.toFixed(6)},${lon.toFixed(6)});
way["leisure"~"^(park|garden|playground|pitch|track|stadium)$"](${a});
way["landuse"~"^(forest|grass|farmland|residential|construction|commercial|industrial)$"](${a});
way["natural"~"^(wood|water)$"](${a});
);out geom qt;`;
  }

  function ringAreaM2(ring) {
    const lat0 = ring.reduce((s, p) => s + p[1], 0) / Math.max(1, ring.length);
    const kx = 111320 * Math.abs(Math.cos(rad(lat0))), ky = 110574;
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      s += a[0] * kx * b[1] * ky - b[0] * kx * a[1] * ky;
    }
    return Math.abs(s / 2);
  }

  function parseOverpass(js, radius) {
    const out = { buildings: [], roads: [], rails: [], stations: [], areas: [] };
    const minArea = radius > 2000 ? 120 : 20;
    for (const el of js.elements) {
      const t = el.tags || {};
      if (el.type === 'node') {
        if (t.railway === 'station') {
          out.stations.push({ id: String(el.id), name: t.name || '', lat: el.lat, lon: el.lon, kind: t.station || 'rail' });
        }
        continue;
      }
      if (el.type === 'relation') { // 단지형 건물(multipolygon) 외곽 고리
        if (t.building) joinRings(el.members || []).forEach((ring, i) => {
          if (ringAreaM2(ring) < minArea) return;
          const h = parseFloat(t.height), lv = parseFloat(t['building:levels']);
          out.buildings.push({ id: 'r' + el.id + (i ? '-' + i : ''), name: t.name || '', height: h > 0 ? h : null,
            levels: lv > 0 ? lv : null, kind: t.building || 'yes', date: (el.timestamp || '').slice(0, 10), ring });
        });
        continue;
      }
      const gm = el.geometry;
      if (!gm || gm.length < 2) continue;
      const pts = gm.map((p) => [p.lon, p.lat]);
      if (t.building) {
        if (pts.length < 4) continue;
        const ring = pts.slice(0, -1);
        if (ringAreaM2(ring) < minArea) continue;
        const h = parseFloat(t.height);
        const lv = parseFloat(t['building:levels']);
        out.buildings.push({
          id: String(el.id), name: t.name || '', height: h > 0 ? h : null,
          levels: lv > 0 ? lv : null, kind: t.building || 'yes',
          date: (el.timestamp || '').slice(0, 10), ring,
        });
        continue;
      }
      if (t.highway) {
        out.roads.push({
          type: t.highway, name: t.name || '',
          bridge: t.bridge && t.bridge !== 'no', tunnel: t.tunnel && t.tunnel !== 'no', pts,
        });
        continue;
      }
      if (t.railway) {
        if (['yard', 'siding', 'spur', 'crossover'].indexOf(t.service) >= 0) continue;
        const under = (t.tunnel && t.tunnel !== 'no') || t.location === 'underground' || parseFloat(t.layer || 0) < 0;
        out.rails.push({ id: String(el.id), name: t.name || '', kind: t.railway, under, bridge: t.bridge && t.bridge !== 'no', pts });
        continue;
      }
      const kind = areaKindOf(t);
      if (kind) {
        if (pts.length < 4) continue;
        const ring = pts.slice(0, -1);
        if (ringAreaM2(ring) < 900) continue;
        out.areas.push({ kind, name: t.name || '', ring });
      }
    }
    // 면은 많은 순으로 정리
    out.areas.sort((a, b) => ringAreaM2(b.ring) - ringAreaM2(a.ring));
    out.areas = out.areas.slice(0, 130);
    return out;
  }
  /* relation 외곽(outer) 조각을 이어 닫힌 고리로 */
  function joinRings(members) {
    const segs = members.filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === '') && m.geometry && m.geometry.length > 1)
      .map((m) => m.geometry.map((p) => [p.lon, p.lat]));
    const k = (p) => p[0] + ',' + p[1], rings = [];
    while (segs.length) {
      let cur = segs.shift(), guard = 0;
      while (k(cur[0]) !== k(cur[cur.length - 1]) && guard++ < 500) {
        const end = k(cur[cur.length - 1]);
        const i = segs.findIndex((sg) => k(sg[0]) === end || k(sg[sg.length - 1]) === end);
        if (i < 0) break;
        let sg = segs.splice(i, 1)[0];
        if (k(sg[0]) !== end) sg = sg.slice().reverse();
        cur = cur.concat(sg.slice(1));
      }
      if (cur.length >= 4 && k(cur[0]) === k(cur[cur.length - 1])) rings.push(cur.slice(0, -1));
    }
    return rings;
  }
  function areaKindOf(t) {
    const lei = t.leisure;
    if (lei === 'park' || lei === 'garden') return 'park';
    if (lei === 'playground') return 'playground';
    if (lei === 'pitch') return 'pitch';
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

  async function selectCandidate(idx, keepQuery) {
    const c = S.candidates[idx];
    if (!c) return;
    $$('#candidates .cand').forEach((b, i) => b.classList.toggle('on', i === idx));
    const q = $('#q').value.trim();
    if (!keepQuery) $('#q').value = q;
    await runSearch(c, q);
  }

  function setRadius(m) {
    S.radius = m;
    $$('.seg-btn[data-radius]').forEach((x) => x.classList.toggle('on', Number(x.dataset.radius) === m));
  }
  async function runSearch(cand, query) {
    if (S.busy) return;
    S.busy = true;
    $('#search-btn').disabled = true;
    loading(true, '주변 지도를 만드는 중', `${cand.name || cand.display.split(',')[0]} · 반경 ${(S.radius / 1000).toFixed(0)} km · OpenStreetMap 실시간 조회`);
    note('');
    // 취소했거나 실패하면 지금 떠 있는 지도·필지·반경을 그대로 둔다
    const run = S.run = (S.run || 0) + 1;
    const wanted = S.radius, prevParcel = S.parcel;
    S.undoSearch = () => { S.parcel = prevParcel; if (S.mapRadius) setRadius(S.mapRadius); };
    S.parcel = null;
    let parcel = null;
    try {
      if (cand.official && S.api.parcel && (cand.pnu || cand.lon != null)) {
        try {
          parcel = await fetchParcel(cand.pnu ? { pnu: cand.pnu } : { lon: cand.lon, lat: cand.lat });
          if (parcel.center) { cand.lon = parcel.center[0]; cand.lat = parcel.center[1]; }
        } catch (e) { if (run === S.run) note('<b>필지 정보</b> · ' + esc(e.message), true); }
      }
      if (cand.lon == null) throw new Error('이 주소의 좌표를 찾지 못했습니다(필지 조회 실패)');
      if (run !== S.run) return;
      const live = await fetchLive(cand.lat, cand.lon, wanted);
      if (run !== S.run) return;
      const parsed = live.parsed;
      if (!parsed.buildings.length && !parsed.roads.length) throw new Error('이 지점 주변에서 OSM 건물·도로를 찾지 못했습니다');
      S.parcel = parcel;
      S.mapRadius = live.radius;
      setRadius(live.radius);

      const label = (cand.name || query) + (cand.display ? ' · ' + cand.display : '');
      const center = [cand.lon, cand.lat];
      const zone = {
        key: 'live', live: true,
        city: /화성시/.test(cand.display) ? '화성시' : /용인시/.test(cand.display) ? '용인시' : '범위 밖',
        label: cand.name || query, short: cand.name || query,
        title: cand.name || query,
        center, centerNote: S.parcel ? '연속지적도 필지 중심(공식 경계에서 계산)' : (cand.official ? '브이월드 검색 좌표' : 'Nominatim 지오코딩 결과(필지 경계 아님)'),
        camera: S.radius > 2000 ? 2100 : 800,
        road: query, lot: cand.display,
        limits: [
          S.parcel ? '노란 경계는 국토교통부 연속지적도의 필지 경계입니다. 측량 성과(지적측량)와 다를 수 있습니다.'
            : '주소 검색 결과는 공용 지오코더(Nominatim)가 고른 한 점입니다. 필지 경계·지번을 확정하지 않습니다.',
          '건물 높이는 OSM 높이·층수 태그를 쓰고, 없으면 종류·면적 기준 추정 층수로 세웁니다(추정 표시).',
          '반경 밖 자료는 표시하지 않으며, Overpass 서버 상태에 따라 일부 요소가 빠질 수 있습니다.',
        ],
        sources: [
          ['OpenStreetMap Nominatim · 검색 결과', 'https://nominatim.openstreetmap.org/'],
          [live.origin, live.url || 'https://www.openstreetmap.org/copyright'],
          ['OpenStreetMap 저작권', 'https://www.openstreetmap.org/copyright'],
        ],
        counts: { buildings: parsed.buildings.length, roads: parsed.roads.length, rails: parsed.rails.length, stations: parsed.stations.length, areas: parsed.areas.length, heightTagged: parsed.buildings.filter((b) => b.height || b.levels).length },
        buildings: parsed.buildings, roads: parsed.roads, rails: parsed.rails, stations: parsed.stations, areas: parsed.areas,
        fetched: new Date(live.at || Date.now()).toISOString().slice(0, 10),
        source: live.url + ' · 조회 ' + new Date(live.at || Date.now()).toISOString(),
        extent: (() => {
          const pts = parsed.buildings.flatMap((b) => b.ring);
          if (!pts.length) return null;
          return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
        })(),
      };
      S.target = {
        lon: cand.lon, lat: cand.lat,
        label: label, short: cand.name || query,
        note: S.parcel ? '연속지적도 필지 · PNU ' + S.parcel.pnu : (cand.official ? '브이월드 검색 좌표' : 'Nominatim 지오코딩 결과 · 필지 경계 아님'),
      };
      S.cand = cand; // 반경을 바꿔도 같은 필지를 유지
      S.value.site = null; // 검색하면 투자가치 분석도 그 지점을 따라간다
      applyZone(zone, { keepTarget: true });
      S.zoneKey = null;
      renderPresets();
      status(`${zone.label} · 건물 ${parsed.buildings.length}동 · 반경 ${(S.radius / 1000).toFixed(0)} km · ${live.origin}`);

      if (S.parcel) { drawParcel(); showParcelCard(); }
      // 지번처럼 보이는 검색어는 필지 확인 안내를 남긴다
      if (!S.parcel && /(동|리|가)\s*\d+(-\d+)?/.test(query)) {
        note(`<b>지번 검색 안내</b> · 공용 지오코더는 지번 필지를 찾지 못하고 행정동 중심점을 돌려줄 수 있습니다. 이 지점은 참고 위치이며 필지 경계가 아닙니다. 필지 확인은 <a href="https://www.eum.go.kr/" target="_blank" rel="noopener">토지이음</a>에서 하십시오.`);
      } else if (!/화성시|용인시/.test(cand.display)) {
        note(`<b>범위 안내</b> · 검색 결과가 화성시·용인시 밖입니다. 지도는 그대로 표시하지만, 계획·경공매 목록은 화성·용인 자료입니다.`, false);
      }
      if (live.radius < wanted) note('<b>1 km 지도로 열었습니다.</b> 3 km 지도를 주는 무료 서버가 지금 혼잡합니다. 잠시 뒤 <b>반경 3km</b>를 다시 눌러 주세요.');
    } catch (e) {
      if (run !== S.run) return;
      S.undoSearch();
      note(`<b>지도를 만들지 못했습니다.</b> ${esc(e.message)} · 저장된 프리셋 ${Object.keys(L.zones).length}구역은 그대로 열립니다.`, true);
      status('주변 지도 조회 실패');
    } finally {
      if (run === S.run) {
        S.busy = false;
        $('#search-btn').disabled = false;
        loading(false);
      }
    }
  }

  async function doSearch(q) {
    if (!q) return;
    if (S.busy) return;
    note('');
    $('#candidates').hidden = true;
    if (!S.api.checked) await detectApi();
    loading(true, '주소를 찾고 있습니다', (S.api.search ? '도로명주소·브이월드' : 'Nominatim') + ' · ' + q);
    try {
      searchAbort = new AbortController();
      let found = [];
      if (S.api.search) {
        try { found = await searchOfficial(q); } catch (e) { console.warn('공식 검색 실패, Nominatim으로 대체:', e.message); }
      }
      if (!found.length) found = await geocode(q);
      if (!found.length) {
        loading(false);
        note(`<b>주소를 찾지 못했습니다.</b> 도로명 주소나 동·지번을 함께 넣어 보세요(예: <code>용인시 기흥구 보정동</code>, <code>삼가동 556</code>).`, true);
        return;
      }
      S.candidates = found;
      const box = $('#candidates');
      box.hidden = false;
      box.innerHTML = found.map((c, i) => {
        const label = c.official ? (c.road || c.jibun) + (c.jibun && c.road ? ' (' + c.jibun.split(' ').slice(-2).join(' ') + ')' : '')
          : (c.name ? c.name + ' · ' : '') + c.display.split(',')[0];
        return `<button type="button" class="cand ${i === 0 ? 'on' : ''}" data-idx="${i}" title="${esc(c.display)}">${esc(label)}</button>`;
      }).join('');
      loading(false);
      await selectCandidate(0, true);
    } catch (e) {
      loading(false);
      note(`<b>주소 검색 실패</b> · ${esc(e.message)}. 잠시 뒤 다시 시도하거나 저장된 구역 버튼을 눌러 주세요.`, true);
    } finally {
      searchAbort = null;
    }
  }

  /* ────────────────────────── 이벤트 ────────────────────────── */
  function bind() {
    let suppressSheetClick = false;
    $('#search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      doSearch($('#q').value.trim());
    });
    $('#candidates').addEventListener('click', (e) => {
      const b = e.target.closest('.cand');
      if (b) selectCandidate(Number(b.dataset.idx), true);
    });
    $$('.seg-btn[data-radius]').forEach((b) => b.addEventListener('click', () => {
      if (S.busy) return;
      setRadius(Number(b.dataset.radius));
      if (S.target && S.cand && S.cand.lat === S.target.lat && S.cand.lon === S.target.lon) runSearch(S.cand, $('#q').value.trim() || S.target.short);
      else if (S.target) runSearch({ lat: S.target.lat, lon: S.target.lon, name: S.target.short, display: S.target.label }, $('#q').value.trim() || S.target.short);
      else status(`검색 반경 ${S.radius / 1000} km 로 설정했습니다`);
    }));

    $('#presets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset');
      if (b) loadZone(b.dataset.zone);
    });

    $$('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

    $('#panel-body').addEventListener('input', (e) => {
      const inp = e.target.closest('.money-in');
      if (inp) onMoneyInput(inp.dataset.field, inp.value);
    });
    $('#panel-body').addEventListener('change', (e) => {
      const c = e.target.closest('.chk');
      if (!c) return;
      S.value.checks[c.dataset.check] = c.checked;
      updateValueCard();
    });
    $('#panel-body').addEventListener('click', (e) => {
      const an = e.target.closest('[data-analyze]');
      if (an) { analyzeAuction(an.dataset.analyze); return; }
      const dm = e.target.closest('[data-demo]');
      if (dm) { setDemo(dm.dataset.demo === 'on'); return; }
      const tu = e.target.closest('[data-trade-use]');
      if (tu) { useTrade(tu.dataset.tradeUse); return; }
      const vAct = e.target.closest('[data-val]');
      if (vAct) { handleValueAction(vAct.dataset.val); return; }
      const unitBtn = e.target.closest('#pane-value [data-unit]');
      if (unitBtn) { setMoneyUnit(unitBtn.dataset.for, unitBtn.dataset.unit); return; }
      const kindBtn = e.target.closest('#pane-value [data-kind]');
      if (kindBtn) {
        S.value.kind = kindBtn.dataset.kind;
        $$('#pane-value [data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === S.value.kind));
        recalcValue();
        return;
      }
      const f = e.target.closest('.filter');
      if (f) {
        if (f.dataset.city) S.planCity = f.dataset.city;
        if (f.dataset.year) S.planYear = f.dataset.year;
        renderPlans();
        return;
      }
      const nodeBtn = e.target.closest('[data-node]');
      if (nodeBtn) {
        const n = L.nodes.find((x) => x.id === nodeBtn.dataset.node);
        if (n) lookAtNode(n);
        return;
      }
      if (e.target.closest('#fit-all')) fitNodes();
    });

    $('#ctl-theme').addEventListener('click', () => applyTheme(S.theme === 'day' ? 'night' : 'day'));
    $('#ctl-labels').addEventListener('click', (e) => {
      S.labels = !S.labels;
      e.currentTarget.setAttribute('aria-pressed', String(S.labels));
      status(S.labels ? '라벨 표시' : '라벨 숨김', 1800);
    });
    $('#ctl-xray').addEventListener('click', (e) => {
      S.xray = !S.xray;
      e.currentTarget.setAttribute('aria-pressed', String(S.xray));
      setXray(S.xray);
      status(S.xray ? '지하 구조 투시 · 지상 레이어를 반투명하게 표시' : '투시 해제', 2200);
    });
    $('#ctl-fit').addEventListener('click', fitNodes);
    $('#ctl-reset').addEventListener('click', resetView);
    $('#ctl-photo').addEventListener('click', (e) => savePhoto(e.currentTarget));

    $('#insp-close').addEventListener('click', hideInspector);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideInspector(); });

    const canvas = $('#scene');
    canvas.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', (e) => {
      if (!downPt) return;
      const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
      downPt = null;
      if (moved < 6) pickAt(e.clientX, e.clientY);
    });

    $('#sheet-toggle').addEventListener('click', () => {
      if (suppressSheetClick) { suppressSheetClick = false; return; }
      const p = $('#panel');
      const c = p.classList.toggle('collapsed');
      p.classList.remove('expanded');
      $('#sheet-toggle').setAttribute('aria-expanded', String(!c));
      setTimeout(() => { applyViewShift(); const d = defaultCamera(S.zone); flyTo(d.pos, d.target, 420); }, 240);
    });

    /* 모바일 하단 시트: 손잡이를 끌어 높이를 바꾸고, 살짝 누르면 접기·펴기 */
    const sheet = $('#sheet-toggle');
    const isMobile = () => window.matchMedia('(max-width:900px)').matches;
    const setSheet = (mode) => {
      const p = $('#panel');
      if (!p) return;
      p.classList.remove('collapsed', 'expanded', 'dragging');
      p.style.height = '';
      if (mode === 'collapsed' || mode === 'expanded') p.classList.add(mode);
      sheet.setAttribute('aria-expanded', String(mode !== 'collapsed'));
      setTimeout(() => { applyViewShift(); const d = defaultCamera(S.zone); flyTo(d.pos, d.target, 420); }, 250);
    };
    let drag = null, dragMoved = false;
    const onSheetMove = (e) => {
      if (!drag) return;
      const dy = e.clientY - drag.y0;
      if (!dragMoved && Math.abs(dy) > 6) dragMoved = true;
      if (!dragMoved) return;
      const p = $('#panel');
      if (!p) return;
      p.classList.add('dragging');
      p.classList.remove('collapsed', 'expanded');
      p.style.height = clamp(drag.h0 - dy, 104, window.innerHeight * 0.88) + 'px';
      applyViewShift();
    };
    const endSheetDrag = (e) => {
      window.removeEventListener('pointermove', onSheetMove);
      window.removeEventListener('pointerup', endSheetDrag);
      window.removeEventListener('pointercancel', endSheetDrag);
      if (!drag) return;
      const moved = dragMoved;
      const dy = (e && typeof e.clientY === 'number' ? e.clientY : drag.y0) - drag.y0;
      drag = null;
      if (!moved) return;
      suppressSheetClick = true;
      // 끌어 올리면 크게, 끌어 내리면 손잡이만, 살짝 움직이면 중간 높이
      if (dy < -60) setSheet('expanded');
      else if (dy > 60) setSheet('collapsed');
      else setSheet('half');
    };
    sheet.addEventListener('pointerdown', (e) => {
      if (!isMobile()) return;
      drag = { y0: e.clientY, h0: $('#panel').getBoundingClientRect().height };
      dragMoved = false;
      window.addEventListener('pointermove', onSheetMove);
      window.addEventListener('pointerup', endSheetDrag);
      window.addEventListener('pointercancel', endSheetDrag);
    });

    $('#loading-cancel').addEventListener('click', () => {
      loading(false);
      if (searchAbort) searchAbort.abort();
      if (S.busy && S.undoSearch) { S.run++; S.undoSearch(); }
      S.busy = false;
      $('#search-btn').disabled = false;
    });

    window.addEventListener('hashchange', applyHash);
    window.addEventListener('beforeprint', buildPrintReport); // Ctrl+P 로 바로 인쇄해도 리포트 본문을 채운다
  }

  function setXray(on) {
    const set = (m, base) => {
      if (!m) return;
      m.transparent = on;
      m.opacity = on ? base : 1;
      m.needsUpdate = true;
    };
    ['ground', 'bKnown', 'bKnownRoof', 'bUnknown', 'bUnknownRoof', 'roadMajor', 'roadMinor', 'rail'].forEach((k) => {
      if (!MAT[k]) return;
      const base = k === 'ground' ? 0.16 : k.indexOf('road') === 0 ? 0.28 : k === 'rail' ? 0.5 : 0.22;
      set(MAT[k], base);
    });
    if (MAT.bKnownRoof) MAT.bKnownRoof.opacity = on ? 0.12 : 1;
    if (MAT.bUnknownRoof) MAT.bUnknownRoof.opacity = on ? 0.12 : 1;
    if (MAT.railUnder) {
      MAT.railUnder.transparent = true;
      MAT.railUnder.opacity = on ? 1 : 0.9;
    }
    if (S.grid) S.grid.visible = !on;
    if (S.buildMeshes) S.buildMeshes.forEach((m) => { m.renderOrder = on ? 2 : 0; });
  }

  function setTab(tab) {
    S.tab = tab;
    $$('.tab').forEach((t) => {
      const on = t.dataset.tab === tab;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
    });
    $$('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === tab));
    $('#panel-body').scrollTop = 0;
    if (window.matchMedia('(max-width:900px)').matches) {
      // 모바일 하단 시트는 시트 자체가 스크롤된다 → 탭 줄을 시트 맨 위로 올려 내용이 바로 보이게
      const panel = $('#panel'), tabs = $('#panel .tabs');
      if (panel && tabs) panel.scrollTop = tabs.offsetTop;
    }
    if (tab === 'value' && $('.val-card')) renderValue();
  }

  function applyHash() {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    const z = h.get('z');
    if (z && L.zones[z]) { loadZone(z); return; }
    const q = h.get('q');
    if (q) { $('#q').value = q; doSearch(q); }
  }

  /* ── 임베드 모드: <iframe src=".../?embed=1&pnu=…&brand=…"> ── */
  function notifyParent(type, data) {
    if (!S.embed || window.parent === window) return;
    try { window.parent.postMessage(Object.assign({ source: 'landlens', type: 'landlens:' + type }, data), '*'); } catch (e) { /* noop */ }
  }
  function parseEmbed(any) {
    const p = new URLSearchParams(location.search);
    if (p.get('embed') !== '1' && !any) return null;
    return {
      pnu: /^\d{19}$/.test(p.get('pnu') || '') ? p.get('pnu') : null,
      lon: p.get('lon') != null && isFinite(+p.get('lon')) ? +p.get('lon') : null,
      lat: p.get('lat') != null && isFinite(+p.get('lat')) ? +p.get('lat') : null,
      q: (p.get('q') || '').slice(0, 80),
      brand: (p.get('brand') || '').slice(0, 40), person: (p.get('person') || '').slice(0, 30),
      tel: (p.get('tel') || '').slice(0, 20), logo: p.get('logo') || '',
      search: p.get('search') !== '0',
      tab: ['plans', 'value', 'sources'].includes(p.get('tab')) ? p.get('tab') : null,
      theme: ['day', 'night'].includes(p.get('theme')) ? p.get('theme') : null,
    };
  }
  function applyEmbedChrome() {
    const E = S.embed;
    document.getElementById('app').classList.add('embed');
    if (!E.search) document.getElementById('app').classList.add('embed-nosearch');
    const B = loadBrand();
    const full = new URL(location.origin + location.pathname); // 크게 보기: 위치만 넘긴다
    ['pnu', 'lon', 'lat', 'q'].forEach((k) => { const v = new URLSearchParams(location.search).get(k); if (v) full.searchParams.set(k, v); });
    const bar = document.createElement('div');
    bar.className = 'embed-bar';
    bar.innerHTML = `${B.logo ? `<img src="${esc(B.logo)}" alt="" referrerpolicy="no-referrer">` : ''}
      <span class="eb-name">${B.name ? esc(B.name) : '랜드렌즈'}${B.tel ? ` <a href="tel:${esc(B.tel)}">${esc(B.tel)}</a>` : ''}</span>
      <a class="eb-full" href="${esc(full.toString())}" target="_blank" rel="noopener">LandLens에서 크게 보기 ↗</a>`;
    const brand = document.querySelector('#panel .brand');
    brand.parentNode.insertBefore(bar, brand);
  }
  async function startEmbed() {
    const E = S.embed || parseEmbed(true); // 일반 화면의 ?pnu= · ?lon=&lat= 링크도 같은 경로
    if (E.theme) applyTheme(E.theme, true);
    await detectApi();
    try {
      if (E.pnu || (E.lon != null && E.lat != null)) {
        const p = await fetchParcel(E.pnu ? { pnu: E.pnu } : { lon: E.lon, lat: E.lat });
        const addr = (p.facts && p.facts.address && p.facts.address.value) || ('필지 ' + p.pnu);
        $('#q').value = addr;
        await runSearch({ official: true, pnu: p.pnu, lon: p.center[0], lat: p.center[1], name: addr, display: addr }, addr);
      } else if (E.q) {
        $('#q').value = E.q;
        await doSearch(E.q);
      }
    } catch (e) {
      status('임베드: 위치를 불러오지 못했습니다 · ' + e.message, 5000);
    }
    if (E.tab) setTab(E.tab);
    // 좁은 임베드(휴대폰·작은 iframe): 3D 지도가 먼저 보이게 카드는 닫고 시트는 내린다. 노란 필지를 누르면 다시 열림
    if (S.embed && window.innerWidth < 760) {
      $('#inspector').hidden = true;
      const pn = $('#panel'); pn.classList.remove('expanded'); pn.classList.add('collapsed');
      $('#sheet-toggle').setAttribute('aria-expanded', 'false');
      status('노란 선이 필지 경계입니다 · 눌러서 필지 정보 보기', 5000);
    }
    notifyParent('ready', { pnu: S.parcel && S.parcel.pnu });
  }

  function setDemo(on) {
    S.demo = !!on;
    try { localStorage.setItem('ll-demo', on ? '1' : '0'); } catch (e) { /* noop */ }
    const v = S.value;
    if (on) primeValue();
    else if (v.sample) {
      Object.assign(v, { itemId: null, sample: null, appraisal: null, minPrice: null, site: null });
      if (v.marketSource === 'sample') Object.assign(v, { market: null, marketSample: false, marketSource: null, marketNote: '' });
    }
    renderAuction();
    renderValue();
    drawAnalysisPin();
    status(on ? '데모 모드 · 가짜 경·공매 물건을 표시합니다' : '데모 모드를 껐습니다', 2600);
  }

  /* ────────────────────────── 시작 ────────────────────────── */
  function start() {
    initThree();
    initDataGovAdapter();
    bind();
    $('#inspector').addEventListener('click', (e) => {
      const tu = e.target.closest('[data-trade-use]');
      if (tu) useTrade(tu.dataset.tradeUse);
      const sh = e.target.closest('[data-share]');
      if (sh) shareParcel(sh);
    });
    S.embed = parseEmbed();
    if (S.embed) applyEmbedChrome();
    if (S.demo) primeValue();
    loadZone('hs');
    detectApi();
    applyTheme(S.theme, true); // 기본 화면은 밤(다크 네이비) — 버튼·라벨 상태를 맞춘다
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    const qs = new URLSearchParams(location.search);
    if (S.embed) startEmbed();
    else if (h.get('z') && L.zones[h.get('z')]) loadZone(h.get('z'));
    else if (h.get('q') || qs.get('q')) { const q0 = h.get('q') || qs.get('q'); $('#q').value = q0; doSearch(q0); }
    else if (/^\d{19}$/.test(qs.get('pnu') || '') || (qs.get('lon') && qs.get('lat'))) startEmbed();
    window.__landlens = {
      S, L, camera, controls, scene, loadZone, flyTo, applyTheme, setXray, setTab, doSearch,
      valueSite, valueNumbers, valueSignals, planCatalyst, analyzeAuction, renderValue,
      buildPrintReport, openReport, reportHTML,
      dataGov: window.LANDLENS_DATA_GOV_ADAPTER,
      drawParcel, showParcelCard, selectParcelAt, detectApi, setDemo, useTrade, loadTrade, tradeBlockHTML, umdOf,
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
