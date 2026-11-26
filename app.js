/* 랜드렌즈 0.2 · 3D 실건물 지도 + 2030·2040 계획 + 경·공매 패널
   자료: 지도 © OpenStreetMap 기여자 (ODbL 1.0) · Three.js r128 (MIT)
   참고 구현: muzbox1973/osm-real-buildings-3d-town (MIT, © 2026 GPT PARK) — 구조만 참고해 직접 작성 */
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
  function stageBadge(stage) {
    const map = { '확정': ['confirm', '확정'], '추진': ['progress', '추진'], '검토': ['check', '검토'] };
    const [cls, label] = map[stage] || ['unknown', stage || '미확인'];
    return `<span class="badge ${cls}">${esc(label)}</span>`;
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
    theme: 'day',
    labels: true,
    xray: false,
    planYear: 'all',
    planCity: 'city',
    tab: 'plans',
    candidates: [],
    pick: [],
    busy: false,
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
    },
    night: {
      sky: 0x0b1220, ground: 0x121a27, sheet: 0x1a2434, grid: 0x1e2a3e, grid2: 0x1a2436,
      bKnown: 0x2b3648, bKnownRoof: 0x232d3d, bUnknown: 0x273141, bUnknownRoof: 0x1f2836,
      roadMajor: 0x3f4e64, roadMinor: 0x2f3c4f, roadTunnel: 0x24303f,
      rail: 0x9d8fc4, railSub: 0x5b9bf0, railLight: 0x46c9a5, railUnder: 0x6d63a0,
      water: 0x123246, park: 0x1a2f22, wood: 0x16291d, grass: 0x1b271d, farmland: 0x20261a,
      residential: 0x1c2635, commercial: 0x241f2b, industrial: 0x202833, construction: 0x2a2419,
      school: 0x1d2a2a, hospital: 0x2b2026, parking: 0x1f2836, playground: 0x2a2418,
      pitch: 0x1b2c20, stadium: 0x222a33, track: 0x2b2320,
      outline: 0x5b9dff, axis: 0x5f6f88, cone: 0xff6b5e,
      sun: 0.45, hemi: 0.35, fogNearMul: 2.2, fogFarMul: 30,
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
    scene.background = new THREE.Color(PAL.day.sky);
    scene.fog = new THREE.Fog(PAL.day.sky, 2200, 26000);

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
    d.forEach((b) => {
      const ring = toXY(b.ring);
      if (ring.length < 3) return;
      let h = b.height;
      let estimated = false;
      if (!h) {
        if (b.levels && b.levels > 0) h = Math.min(b.levels * 3.3, 220);
        else { h = 6; estimated = true; }
      }
      h = clamp(h, 2.5, 480);
      const geo = extrudeBuilding(ring, h, 0);
      if (!geo) return;
      const parts = splitGroups(geo);
      const known = !!b.height;
      const roofB = known ? bKnownRoof : bUnkRoof;
      const sideB = known ? bKnown : bUnk;
      parts.roof.forEach((arr) => pushArr(roofB, arr));
      parts.side.forEach((arr) => pushArr(sideB, arr));
      let cx = 0, cz = 0, bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
      ring.forEach(([x, z]) => { cx += x; cz += z; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); });
      cx /= ring.length; cz /= ring.length;
      note(bx0, bz0); note(bx1, bz1);
      const item = { b, cx, cz, bbox: [bx0, bx1, bz0, bz1], h, estimated, ring };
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
      const sheet = new THREE.Mesh(sheetGeo, mat('sheet', { side: THREE.DoubleSide }));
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
    Object.keys(areas).forEach((k) => add(areas[k], k, { transparent: true, opacity: 0.78, depthWrite: false }));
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

    applyTheme(S.theme, true);
    updateLegendTheme();
  }

  /* ────────────────────────── 검색 지점 핀 ────────────────────────── */
  function drawTarget() {
    // 기존 핀·라벨 제거
    for (const o of overlay.children.slice()) if (o.userData.pin) overlay.remove(o);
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
    g.userData.pin = true;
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

  /* ────────────────────────── 테마 ────────────────────────── */
  function applyTheme(theme, silent) {
    S.theme = theme;
    const p = PAL[theme];
    document.getElementById('app').dataset.theme = theme;
    if (!scene) return;
    scene.background.setHex(p.sky);
    if (scene.fog) { scene.fog.color.setHex(p.sky); }

    Object.keys(MAT).forEach((k) => {
      if (p[k] != null) MAT[k].color.setHex(p[k]);
    });
    if (S.grid) {
      S.grid.material.color.setHex(p.grid);
      S.grid.material.opacity = theme === 'night' ? 0.35 : 0.55;
    }
    if (S.extentLine) S.extentLine.material.color.setHex(p.outline);
    axisLines.forEach((l) => l.material.color.setHex(p.axis));
    if (scene.getObjectByName('hemi')) scene.getObjectByName('hemi').intensity = p.hemi;
    if (scene.getObjectByName('sun')) scene.getObjectByName('sun').intensity = p.sun;
    // 핀·비콘은 다시 그린다
    if (overlay) {
      for (const o of overlay.children.slice()) if (o.userData.pin) overlay.remove(o);
      if (S.target) drawTarget();
    }
    if (!silent) status(theme === 'night' ? '밤 화면' : '낮 화면');
    document.getElementById('ctl-theme').setAttribute('aria-pressed', theme === 'night' ? 'true' : 'false');
    $('#ctl-theme span').textContent = theme === 'night' ? '낮' : '밤';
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
    const b = it.b;
    const heightLine = b.height
      ? `${b.height} m <span class="badge confirm">높이 태그</span>`
      : (b.levels ? `${b.levels}층 × 3.3 m ≈ ${it.h.toFixed(0)} m <span class="badge neutral">층수 태그</span>`
        : `${it.h.toFixed(0)} m <span class="badge unknown">높이 미표기 · 표시 높이</span>`);
    const ll = lonLatOf(it.cx, it.cz);
    $('#insp-body').innerHTML = `
      <h3>${esc(b.name || '이름 미표기 건물')}</h3>
      <p class="sub">OSM way ${esc(b.id)} · 최근 편집 ${esc(b.date || '미표기')}</p>
      <dl class="kv">
        <dt>높이</dt><dd>${heightLine}</dd>
        <dt>건물 종류</dt><dd>${esc(b.kind || '미표기')}</dd>
        <dt>중심 좌표</dt><dd>${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}</dd>
      </dl>
      <div class="warn">커뮤니티(OSM) 자료입니다. 공적 확인 높이·건축물대장 값이 아니며, 규제·경계 판단의 근거로 쓰지 않습니다.</div>
      <div class="srcs"><a class="src" href="https://www.openstreetmap.org/way/${esc(b.id)}" target="_blank" rel="noopener">OSM에서 보기</a></div>`;
    $('#inspector').hidden = false;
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
    if (c && c.heightTagged != null) badges.push(`<span class="badge neutral">높이 태그 ${c.heightTagged}동</span>`);
    if (z.live) badges.push(`<span class="badge progress">실시간 검색</span>`);
    const addr = S.target
      ? `<p class="zone-addr"><span class="k">검색 지점</span>${esc(S.target.label)}</p>
         <p class="zone-addr"><span class="k">좌표</span>${S.target.lat.toFixed(6)}, ${S.target.lon.toFixed(6)} · 반경 ${(S.radius / 1000).toFixed(0)} km</p>`
      : `<p class="zone-addr"><span class="k">도로명</span>${esc(z.road || '미표기')}</p>
         <p class="zone-addr"><span class="k">지번</span>${esc(z.lot || '미표기')}</p>`;
    el.innerHTML = `
      <div class="zone-title">
        <h2>${esc(z.title)}</h2><span class="city">${esc(z.city)}</span>
      </div>
      <div class="zone-badges">${badges.join('')}</div>
      ${addr}
      ${z.change ? `<div class="zone-change"><b>주소 변경</b> · ${esc(z.change.text)}${(z.change.sources || []).map(([n, u]) => ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</div>` : ''}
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
            <p class="meta">${esc(n.coordNote)}</p>
            <button class="go" data-node="${esc(n.id)}">지도에서 보기 →</button>
            ${srcLinks(n.sources)}
          </div>
        </article>`;
      }).join('');

    el.innerHTML = `
      ${city ? `<div class="filters" role="group" aria-label="지역 필터">
        <button class="filter ${S.planCity === 'city' ? 'on' : ''}" data-city="city">${city === 'hs' ? '화성' : '용인'} 계획</button>
        <button class="filter ${S.planCity !== 'city' ? 'on' : ''}" data-city="all">두 시 전체</button>
      </div>` : ''}
      <div class="filters" role="group" aria-label="목표연도 필터">
        ${years.map((y) => `<button class="filter ${String(S.planYear) === String(y) ? 'on' : ''}" data-year="${y}">${y === 'all' ? '전체 연도' : y}</button>`).join('')}
      </div>
      <div class="section-head"><h3>2030·2040 계획·고시</h3><span class="note">기준일 ${esc(L.evidenceChecked)}</span></div>
      ${planCards || '<p class="foot-note">이 연도의 계획 기록이 없습니다.</p>'}
      <div class="section-head" style="margin-top:14px"><h3>개발 거점과 거리</h3><span class="note">${esc(refLabel())} 기준 · 직선거리</span></div>
      ${nodeCards}
      <p class="foot-note">거리는 두 좌표 사이의 대권 직선거리입니다. 도로 이동거리·통행시간이 아닙니다. 지도 위 축선은 거점을 잇는 표시용 직선이며, 계획 도로·철도·경계의 실제 선형은 원문 도면을 확보하지 못해 그리지 않았습니다.</p>
      <button class="btn ghost" id="fit-all" style="width:100%;margin-top:6px">네 거점을 한 화면에 보기</button>`;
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
          <span class="badge sample">시범 샘플 데이터</span>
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
        ${srcLinks([['원문 검색 · ' + (it.channel === '온비드 공매' ? '온비드' : '법원경매정보'),
          it.channel === '온비드 공매' ? 'https://www.onbid.co.kr/' : 'https://www.courtauction.go.kr/']])}
      </article>`;
    }).join('');

    el.innerHTML = `
      <div class="auction-notice"><b>시범 샘플 데이터입니다.</b> ${esc(L.auction.notice)}</div>
      <div class="section-head"><h3>공식 조회</h3><span class="note">실제 물건은 아래에서</span></div>
      <div class="official-links">
        ${L.auction.official.map(([n, u]) => `<a class="src" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}
      </div>
      <div class="section-head" style="margin-top:14px"><h3>주변 경·공매 후보(샘플)</h3><span class="note">${esc(refLabel())} 가까운 순</span></div>
      ${cards}
      <p class="foot-note">최저매각가율은 회차별 80% 체감을 가정해 만든 샘플 값입니다. 실제 최저매각가·유찰 횟수·권리관계는 법원 매각물건명세서와 온비드 공고문으로 확인해야 하며, 이 화면은 권리분석이나 수익률을 계산하지 않습니다.</p>`;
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
        <h3>확인해야 할 한계</h3>
        <ul class="tight">
          ${(z.limits || []).map((t) => `<li>${esc(t)}</li>`).join('')}
          <li>OSM은 지역 커뮤니티 자료입니다. 규제·공적 경계·공시 높이의 근거로 쓰지 않습니다.</li>
          <li>주소 검색은 공용 지오코더(Nominatim) 결과입니다. 필지 경계를 식별하지 않으며, 지번 검색은 행정동 중심점으로 떨어질 수 있습니다.</li>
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
      <p class="foot-note">랜드렌즈 0.2 · 데이터 묶음 생성 ${esc(L.generated)} · 이 화면은 비공개 시범판이며 외부 배포 전 검토가 필요합니다.</p>`;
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

  async function fetchOsmApi(lat, lon, radius) {
    const url = 'https://api.openstreetmap.org/api/0.6/map?bbox=' + bboxOf(lat, lon, radius);
    const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(75000) : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.indexOf('<osm') < 0) throw new Error('OSM XML 형식이 아닙니다');
    const parsed = parseOsmXml(text, lat, lon, radius);
    return { parsed, origin: 'OpenStreetMap API 0.6 (실시간 원본)', url };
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
    const errs = [];
    const tryOverpass = async () => {
      const js = await overpass(overpassQuery(lat, lon, radius));
      return { parsed: finishParsed(parseOverpass(js, radius), radius), origin: 'Overpass API (실시간)', url: 'https://overpass-api.de/' };
    };
    const tryOsm = async () => fetchOsmApi(lat, lon, radius);
    const chain = radius <= 1500 ? [tryOsm, tryOverpass] : [tryOverpass];
    for (const fn of chain) {
      try { return await fn(); } catch (e) { errs.push(e.message); }
      const sub = document.getElementById('loading-sub');
      if (sub) sub.textContent = '다른 지도 서버로 다시 시도하는 중 · ' + (errs[0] || '');
    }
    if (radius > 1500) errs.push('반경 3 km는 Overpass 서버가 혼잡하면 실패할 수 있습니다');
    throw new Error(errs.join(' / '));
  }

  async function overpass(query) {
    let last = '';
    for (const url of OVP) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 70000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: ac.signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const js = await res.json();
        if (js.elements && js.elements.length) return js;
        if (js.remark && /error|timed out|memory/i.test(js.remark)) throw new Error(js.remark.slice(0, 80));
        if (js.elements) return js;
        throw new Error('빈 응답');
      } catch (e) {
        last = url.split('/')[2] + ': ' + (e.name === 'AbortError' ? '응답 시간 초과' : e.message);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error('Overpass 서버가 응답하지 않습니다 (' + last + ')');
  }

  function overpassQuery(lat, lon, r) {
    const a = `around:${r},${lat.toFixed(6)},${lon.toFixed(6)}`;
    return `[out:json][timeout:70];(
way["building"](${a});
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

  async function runSearch(cand, query) {
    if (S.busy) return;
    S.busy = true;
    $('#search-btn').disabled = true;
    loading(true, '주변 지도를 만드는 중', `${cand.name || cand.display.split(',')[0]} · 반경 ${(S.radius / 1000).toFixed(0)} km · OpenStreetMap 실시간 조회`);
    note('');
    try {
      const live = await fetchLive(cand.lat, cand.lon, S.radius);
      const parsed = live.parsed;
      if (!parsed.buildings.length && !parsed.roads.length) throw new Error('이 지점 주변에서 OSM 건물·도로를 찾지 못했습니다');

      const label = (cand.name || query) + (cand.display ? ' · ' + cand.display : '');
      const center = [cand.lon, cand.lat];
      const zone = {
        key: 'live', live: true,
        city: /화성시/.test(cand.display) ? '화성시' : /용인시/.test(cand.display) ? '용인시' : '범위 밖',
        label: cand.name || query, short: cand.name || query,
        title: cand.name || query,
        center, centerNote: 'Nominatim 지오코딩 결과(필지 경계 아님)',
        camera: S.radius > 2000 ? 2100 : 800,
        road: query, lot: cand.display,
        limits: [
          '주소 검색 결과는 공용 지오코더(Nominatim)가 고른 한 점입니다. 필지 경계·지번을 확정하지 않습니다.',
          '건물 높이는 OSM height 태그가 있는 값만 사용하고, 없으면 시각화용 기본 높이(6 m)로 표시합니다.',
          '반경 밖 자료는 표시하지 않으며, Overpass 서버 상태에 따라 일부 요소가 빠질 수 있습니다.',
        ],
        sources: [
          ['OpenStreetMap Nominatim · 검색 결과', 'https://nominatim.openstreetmap.org/'],
          [live.origin, live.url || 'https://www.openstreetmap.org/copyright'],
          ['OpenStreetMap 저작권', 'https://www.openstreetmap.org/copyright'],
        ],
        counts: { buildings: parsed.buildings.length, roads: parsed.roads.length, rails: parsed.rails.length, stations: parsed.stations.length, areas: parsed.areas.length, heightTagged: parsed.buildings.filter((b) => b.height).length },
        buildings: parsed.buildings, roads: parsed.roads, rails: parsed.rails, stations: parsed.stations, areas: parsed.areas,
        fetched: new Date().toISOString().slice(0, 10),
        source: live.url + ' · 실시간 조회 ' + new Date().toISOString(),
        extent: (() => {
          const pts = parsed.buildings.flatMap((b) => b.ring);
          if (!pts.length) return null;
          return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
        })(),
      };
      S.target = {
        lon: cand.lon, lat: cand.lat,
        label: label, short: cand.name || query,
        note: 'Nominatim 지오코딩 결과 · 필지 경계 아님',
      };
      applyZone(zone, { keepTarget: true });
      S.zoneKey = null;
      renderPresets();
      status(`${zone.label} · 건물 ${parsed.buildings.length}동 · 반경 ${(S.radius / 1000).toFixed(0)} km · ${live.origin}`);

      // 지번처럼 보이는 검색어는 필지 확인 안내를 남긴다
      if (/(동|리|가)\s*\d+(-\d+)?/.test(query)) {
        note(`<b>지번 검색 안내</b> · 공용 지오코더는 지번 필지를 찾지 못하고 행정동 중심점을 돌려줄 수 있습니다. 이 지점은 참고 위치이며 필지 경계가 아닙니다. 필지 확인은 <a href="https://www.eum.go.kr/" target="_blank" rel="noopener">토지이음</a>에서 하십시오.`);
      } else if (!/화성시|용인시/.test(cand.display)) {
        note(`<b>범위 안내</b> · 검색 결과가 화성시·용인시 밖입니다. 지도는 그대로 표시하지만, 계획·경공매 목록은 화성·용인 자료입니다.`, false);
      }
    } catch (e) {
      note(`<b>지도를 만들지 못했습니다.</b> ${esc(e.message)} · 저장된 네 구역(동탄역·용인시청·플랫폼시티·반도체 클러스터)은 그대로 열립니다.`, true);
      status('주변 지도 조회 실패');
    } finally {
      S.busy = false;
      $('#search-btn').disabled = false;
      loading(false);
    }
  }

  async function doSearch(q) {
    if (!q) return;
    if (S.busy) return;
    note('');
    $('#candidates').hidden = true;
    loading(true, '주소를 찾고 있습니다', 'Nominatim · ' + q);
    try {
      searchAbort = new AbortController();
      const found = await geocode(q);
      if (!found.length) {
        loading(false);
        note(`<b>주소를 찾지 못했습니다.</b> 도로명 주소나 동·지번을 함께 넣어 보세요(예: <code>용인시 기흥구 보정동</code>, <code>삼가동 556</code>).`, true);
        return;
      }
      S.candidates = found;
      const box = $('#candidates');
      box.hidden = false;
      box.innerHTML = found.map((c, i) => {
        const label = (c.name ? c.name + ' · ' : '') + c.display.split(',')[0];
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
    $('#search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      doSearch($('#q').value.trim());
    });
    $('#candidates').addEventListener('click', (e) => {
      const b = e.target.closest('.cand');
      if (b) selectCandidate(Number(b.dataset.idx), true);
    });
    $$('.seg-btn').forEach((b) => b.addEventListener('click', () => {
      S.radius = Number(b.dataset.radius);
      $$('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      if (S.target) runSearch({ lat: S.target.lat, lon: S.target.lon, name: S.target.short, display: S.target.label }, $('#q').value.trim() || S.target.short);
      else status(`검색 반경 ${S.radius / 1000} km 로 설정했습니다`);
    }));

    $('#presets').addEventListener('click', (e) => {
      const b = e.target.closest('.preset');
      if (b) loadZone(b.dataset.zone);
    });

    $$('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

    $('#panel-body').addEventListener('click', (e) => {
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
      const p = $('#panel');
      const c = p.classList.toggle('collapsed');
      $('#sheet-toggle').setAttribute('aria-expanded', String(!c));
      setTimeout(() => { applyViewShift(); const d = defaultCamera(S.zone); flyTo(d.pos, d.target, 420); }, 240);
    });

    $('#loading-cancel').addEventListener('click', () => {
      loading(false);
      if (searchAbort) searchAbort.abort();
      S.busy = false;
      $('#search-btn').disabled = false;
    });

    window.addEventListener('hashchange', applyHash);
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
  }

  function applyHash() {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    const z = h.get('z');
    if (z && L.zones[z]) { loadZone(z); return; }
    const q = h.get('q');
    if (q) { $('#q').value = q; doSearch(q); }
  }

  /* ────────────────────────── 시작 ────────────────────────── */
  function start() {
    initThree();
    bind();
    loadZone('hs');
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (h.get('z') && L.zones[h.get('z')]) loadZone(h.get('z'));
    else if (h.get('q')) { $('#q').value = h.get('q'); doSearch(h.get('q')); }
    window.__landlens = { S, L, camera, controls, scene, loadZone, flyTo, applyTheme, setXray, setTab, doSearch };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
