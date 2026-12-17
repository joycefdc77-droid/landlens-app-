/* LandLens · 브이월드 브라우저 클라이언트 (JSONP)
 * 브이월드는 해외·클라우드 서버 IP를 막고 CORS 헤더도 주지 않아, 브라우저에서 JSONP(callback=)로 부른다.
 * 키는 /api/vworld-config 에서 받는다(등록 도메인에서만 동작하는 브라우저용 키).
 * 반환 모양은 서버 함수 /api/parcel 과 같다 → app.js 의 필지 카드가 그대로 쓴다.
 */
(function () {
  'use strict';
  const BASE = 'https://api.vworld.kr/req/';
  let cfg = null, cfgP = null, seq = 0;

  function config() {
    if (cfg) return Promise.resolve(cfg);
    if (!cfgP) cfgP = fetch('api/vworld-config', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { if (!j.ok) throw new Error(j.error && j.error.message || '브이월드 설정 없음'); cfg = j; return j; })
      .catch((e) => { cfgP = null; throw e; });
    return cfgP;
  }

  function jsonp(url, ms = 15000) {
    return new Promise((resolve, reject) => {
      const cb = '__llvw' + Date.now().toString(36) + (seq++);
      const sc = document.createElement('script');
      const done = (fn, v) => { clearTimeout(tm); try { delete window[cb]; } catch (e) { window[cb] = undefined; } sc.remove(); fn(v); };
      const tm = setTimeout(() => done(reject, new Error('브이월드 응답 시간 초과')), ms);
      window[cb] = (data) => done(resolve, data);
      sc.onerror = () => done(reject, new Error('브이월드에 연결하지 못했습니다'));
      sc.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.appendChild(sc);
    });
  }

  async function call(op, params) {
    const c = await config();
    const qs = Object.entries(params).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    const j = await jsonp(`${BASE}${op}?${qs}&format=json&errorformat=json&key=${encodeURIComponent(c.key)}&domain=${encodeURIComponent(c.domain)}`);
    const r = j && j.response;
    if (!r) throw new Error('브이월드 응답 형식 오류');
    if (r.status === 'NOT_FOUND') return null;
    if (r.status !== 'OK') throw new Error('브이월드: ' + ((r.error && (r.error.text || r.error.code)) || r.status));
    return r;
  }

  async function features(layer, filter, size = 1) {
    const r = await call('data', Object.assign({ service: 'data', version: '2.0', request: 'GetFeature', data: layer, size, page: 1, geometry: 'true', attribute: 'true', crs: 'EPSG:4326' }, filter));
    return (r && r.result && r.result.featureCollection && r.result.featureCollection.features) || [];
  }

  const r7 = (v) => Math.round(v * 1e7) / 1e7;
  function outerRings(g) {
    if (!g) return [];
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.map((p) => (p[0] || []).map(([x, y]) => [r7(x), r7(y)])).filter((r) => r.length >= 4);
  }
  function centroid(rings) {
    let sx = 0, sy = 0, n = 0;
    rings.forEach((r) => r.forEach(([x, y]) => { sx += x; sy += y; n++; }));
    return n ? [sx / n, sy / n] : null;
  }
  function areaM2(rings) {
    let tot = 0;
    rings.forEach((r) => {
      const lat0 = r.reduce((s, p) => s + p[1], 0) / r.length, kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
      let s = 0;
      for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * kx * b[1] * ky - b[0] * kx * a[1] * ky; }
      tot += Math.abs(s / 2);
    });
    return Math.round(tot * 10) / 10;
  }
  const off = (value, source, asOf) => (value == null || value === '' ? { value: null, status: 'unknown', source }
    : Object.assign({ value, status: 'official', source }, asOf ? { asOf } : {}));
  const strProp = (p, names) => { for (const n of names) for (const k of [n, n.toUpperCase(), n.toLowerCase()]) if (p[k]) return String(p[k]); return ''; };

  /* 용도지역: 도시·관리·농림·자연환경보전 4개 레이어 중 그 점을 포함하는 것 */
  const ZONE_LAYERS = ['LT_C_UQ111', 'LT_C_UQ112', 'LT_C_UQ113', 'LT_C_UQ114'];
  async function zoningAt(lon, lat) {
    const out = [];
    await Promise.all(ZONE_LAYERS.map(async (layer) => {
      try {
        const fs = await features(layer, { geomFilter: `POINT(${lon} ${lat})`, geometry: 'false' }, 5);
        fs.forEach((f) => { const nm = strProp(f.properties || {}, ['uname', 'prposAreaNm', 'dgm_nm']); if (nm) out.push(nm); });
      } catch (e) { /* 레이어별 실패는 무시 */ }
    }));
    return [...new Set(out)];
  }

  const JIMOK = { 전: '전', 답: '답', 과: '과수원', 목: '목장용지', 임: '임야', 광: '광천지', 염: '염전', 대: '대', 장: '공장용지', 학: '학교용지', 차: '주차장', 주: '주유소용지', 창: '창고용지', 도: '도로', 철: '철도용지', 제: '제방', 천: '하천', 구: '구거', 유: '유지', 양: '양어장', 수: '수도용지', 공: '공원', 체: '체육용지', 원: '유원지', 종: '종교용지', 사: '사적지', 묘: '묘지', 잡: '잡종지' };
  const SRC_CB = '국토교통부 연속지적도(브이월드 LP_PA_CBND_BUBUN)';
  const SRC_UQ = '국토교통부 용도지역(브이월드 LT_C_UQ111~114)';

  /** @param {{pnu?:string, lon?:number, lat?:number, around?:boolean}} q */
  async function parcel(q) {
    const filter = q.pnu ? { attrFilter: `pnu:=:${q.pnu}` } : { geomFilter: `POINT(${q.lon} ${q.lat})` };
    const fs = await features('LP_PA_CBND_BUBUN', filter, 1);
    if (!fs.length) throw new Error('해당 위치·지번의 필지를 찾지 못했습니다');
    const f = fs[0], p = f.properties || {};
    const pnu = String(p.pnu || q.pnu || '');
    const rings = outerRings(f.geometry), center = centroid(rings);
    const jibun = String(p.jibun || '');
    const cat = (jibun.match(/([가-힣]+)\s*$/) || [])[1] || '';     // '967-2701임' → '임'(임야)
    const lot = jibun.replace(/\s*[가-힣]+\s*$/, '');
    const gosi = p.gosi_year ? `${p.gosi_year}년 ${String(p.gosi_month || '1').replace(/^0/, '')}월 기준` : undefined;

    const [zones, around] = await Promise.all([
      center ? zoningAt(center[0], center[1]) : [],
      q.around && center ? (() => {
        const dLon = 150 / (111320 * Math.cos((center[1] * Math.PI) / 180)), dLat = 150 / 110574;
        return features('LP_PA_CBND_BUBUN', { geomFilter: `BOX(${center[0] - dLon},${center[1] - dLat},${center[0] + dLon},${center[1] + dLat})`, attribute: 'true' }, 1000).catch(() => []);
      })() : [],
    ]);

    const area = rings.length ? areaM2(rings) : null;
    return {
      ok: true, pnu, center, rings, via: 'browser-jsonp',
      facts: {
        address: off(p.addr || null, SRC_CB),
        jibun: off(lot || null, SRC_CB),
        landCategory: off(cat ? (JIMOK[cat] && JIMOK[cat] !== cat ? `${JIMOK[cat]}(${cat})` : cat) : null, SRC_CB + ' 지번 표기'),
        areaM2: area ? { value: area, status: 'estimated', source: '연속지적도 경계로 계산 (토지대장 면적과 다를 수 있음)' } : { value: null, status: 'unknown', source: '경계 없음' },
        zoning: off(zones.join(' · ') || null, SRC_UQ),
        officialPricePerM2: p.jiga ? off(+p.jiga, SRC_CB + ' 개별공시지가', gosi) : { value: null, status: 'unknown', source: '개별공시지가 미공시 (새로 나뉜 필지 등은 다음 공시 전까지 비어 있음)' },
      },
      landUsePlans: {
        status: zones.length ? 'official' : 'unknown', source: SRC_UQ,
        items: zones.map((z) => ({ name: z, relation: '포함' })),
        note: '용도지역만 표시합니다. 지구·구역 등 전체 토지이용계획은 토지이음에서 확인하세요.',
      },
      neighbors: around.filter((g) => (g.properties || {}).pnu !== pnu).slice(0, 800)
        .map((g) => ({ pnu: (g.properties || {}).pnu, jibun: (g.properties || {}).jibun, rings: outerRings(g.geometry) })),
      disclaimer: '공공데이터를 그대로 옮긴 참고 정보입니다. 거래·인허가 전 토지이용계획확인원(토지이음)과 등기부·토지대장을 확인하세요.',
      links: { eum: 'https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?isNoScr=script&mode=search&pnu=' + pnu },
    };
  }

  /* 주소 검색: 지번(parcel)·도로명(road) */
  async function search(qtext) {
    const run = async (category) => {
      const r = await call('search', { service: 'search', request: 'search', version: '2.0', crs: 'EPSG:4326', size: 10, page: 1, type: 'address', category, query: qtext }).catch(() => null);
      const items = (r && r.result && r.result.items) || [];
      return items.map((it) => {
        const a = it.address || {};
        return { pnu: category === 'parcel' && /^\d{19}$/.test(String(it.id || '')) ? String(it.id) : null,
          road: a.road || '', jibun: a.parcel || '', building: a.bldnm || '', lon: it.point ? +it.point.x : null, lat: it.point ? +it.point.y : null };
      });
    };
    const [a, b] = await Promise.all([run('parcel'), run('road')]);
    return a.concat(b);
  }

  window.LandLensVWorld = { config, parcel, search, zoningAt };
})();
