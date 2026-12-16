/* LandLens · 건물 높이·층수 판정과 정보 상태(공식 확인 / 추정 / 미확인)
 *
 * 층수 기본값·아파트 판별 규칙은 muzbox1973/osm-real-buildings-3d-town 의
 * osmFloors / bLetter / footFrame / 아파트 판별 블록(index.html L261-275, L302-307, L1013-1015)을 옮겨 고쳤다.
 *   MIT License · Copyright (c) 2026 GPT PARK (https://gptparkai.com/) — 전문은 NOTICE.md
 *
 * 정보 상태 규칙 (AGENTS.md §3)
 *   official  : 정부·공공기관 자료 원문 값(건축물대장 등). 이 파일은 아직 공식 자료를 받지 않으므로 official을 만들지 않는다.
 *   estimated : OSM 커뮤니티 태그, 또는 종류·면적 기준 추정
 *   unknown   : 값 없음
 */
(function () {
  'use strict';

  const APT_RE = /아파트|apt|단지|자이|래미안|푸르지오|힐스테이트|e\s*편한|이편한|아이파크|캐슬|더샵|센트레빌|엘스|주공|위브|sk\s*뷰|꿈에그린|하이츠|맨션|팰리스|써밋|아크로|디에이치|롯데캐슬|베라체|더힐|포레|호반|우미|린|한신|제일풍경채|금강|반도|유보라|예미지|모아미래도|시티프라디움|리슈빌|센트럴|레이크/i;
  const FAC_RE = /상가|관리|경로당|도서관|체육관|어린이집|유치원|주민|센터|교회|빌딩|주차|경비|커뮤니티|복지|학교|마트|은행|우체국|파출소|지구대|정자|창고/;
  const BLK_RE = /^(제?\s*\d{1,4}\s*동?|[a-z]\s*동|\d+-\d+|\d+동\s*\(.*\))$/i;

  /* OSM building 값 → 종류 문자 */
  function letter(v) {
    if (v === 'apartments') return 'a';
    if (/^(commercial|retail|office|hotel|supermarket|kiosk)$/.test(v)) return 'c';
    if (/^(school|university|college|kindergarten)$/.test(v)) return 's';
    if (v === 'hospital') return 'h';
    if (/^(industrial|warehouse|factory|manufacture)$/.test(v)) return 'i';
    if (/^(house|detached|semidetached_house|terrace|bungalow|farm)$/.test(v)) return 'd';
    if (/^(residential|dormitory)$/.test(v)) return 'v';
    if (/^(church|temple|chapel|religious)$/.test(v)) return 'g';
    if (v === 'parking') return 'p';
    return 'y';
  }
  const KIND_KO = { a: '아파트', c: '상업·업무', s: '학교', h: '병원', i: '공장·창고', d: '단독주택', v: '주거', g: '종교', p: '주차', y: '기타' };

  /* 종류·면적 기준 기본 층수 (원본 osmFloors) */
  function defaultFloors(t, ar) {
    return t === 'a' ? 15 : t === 'c' ? (ar > 2500 ? 5 : 4) : t === 's' ? 4 : t === 'h' ? 7 : t === 'i' ? 2
      : t === 'd' ? 2 : t === 'v' ? 4 : t === 'g' ? 2 : t === 'p' ? 3 : ar < 100 ? 1 : ar < 400 ? 2 : 3;
  }
  const floorH = (t) => (t === 'a' ? 2.9 : t === 'i' ? 4.5 : 3.3);

  function area(ring) {
    let s = 0;
    for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; s += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(s / 2);
  }
  /* 가장 긴 변 방향 기준 반폭(mu)·반길이(mv) */
  function frame(ring) {
    let cx = 0, cz = 0;
    ring.forEach(([x, z]) => { cx += x; cz += z; });
    cx /= ring.length; cz /= ring.length;
    let best = 0, ang = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L > best) { best = L; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); }
    }
    const ux = Math.cos(ang), uz = Math.sin(ang);
    let mu = 0, mv = 0;
    ring.forEach(([x, z]) => { const dx = x - cx, dz = z - cz; mu = Math.max(mu, Math.abs(dx * ux + dz * uz)); mv = Math.max(mv, Math.abs(-dx * uz + dz * ux)); });
    return { cx, cz, mu, mv };
  }
  function pip(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * 건물 목록 전체의 높이를 판정한다.
   * @param {Array<{b:object, ring:number[][]}>} items  b: 원본 건물 레코드, ring: 로컬 미터 좌표
   * @param {Array<{kind:string,name:string,ring:number[][]}>} areasXY  로컬 좌표로 바꾼 면(주거지 경계 판별용)
   * @returns 각 item에 { t, ar, floors:Fact, height:Fact, h } 를 붙인다
   */
  function assess(items, areasXY) {
    items.forEach((it) => {
      it.t = letter(it.b.kind || 'yes');
      it.ar = area(it.ring);
      it.f = frame(it.ring);
    });
    const cand = (it) => !it.b.height && !it.b.levels && (it.t === 'y' || it.t === 'v');
    const nm = (it) => (it.b.name || '').trim();

    // 1) 주거지(landuse=residential) 안의 단지 판별
    const res = (areasXY || []).filter((a) => a.kind === 'residential').map((a) => ({ a, ar: area(a.ring), list: [] }));
    if (res.length) {
      items.forEach((it) => { for (const r of res) if (pip(it.f.cx, it.f.cz, r.a.ring)) { r.list.push(it); break; } });
      res.forEach((r) => {
        const big = r.list.filter((it) => it.ar >= 350 && it.ar <= 4000);
        const known = r.list.some((it) => it.t === 'a' || (it.b.levels || 0) >= 8 || (it.b.height || 0) >= 24);
        const complex = APT_RE.test(r.a.name || '') || known || (r.ar > 8000 && big.length >= 4 && big.length >= r.list.length * 0.5);
        if (!complex) return;
        r.list.forEach((it) => { if (cand(it) && it.ar >= 250 && !FAC_RE.test(nm(it))) { it.t = 'a'; it.why = '아파트 단지 안 동'; } });
      });
    }
    // 2) 이름(101동, 단지명)·판상형 모양
    items.forEach((it) => {
      if (!cand(it) || FAC_RE.test(nm(it))) return;
      if (it.ar >= 250 && (BLK_RE.test(nm(it)) || APT_RE.test(nm(it)))) { it.t = 'a'; it.why = '동 번호·단지 이름'; return; }
      const w = 2 * Math.min(it.f.mu, it.f.mv), l = 2 * Math.max(it.f.mu, it.f.mv);
      if (w >= 10 && w <= 22 && l >= 35 && l / w >= 2.2 && it.ar >= 0.75 * w * l) { it.t = 'a'; it.why = '판상형 아파트 동 모양'; }
    });

    // 3) 높이·층수 Fact
    items.forEach((it) => {
      const b = it.b;
      const osmSrc = 'OpenStreetMap 커뮤니티 태그';
      it.floors = b.levels
        ? { value: b.levels, status: 'estimated', source: osmSrc + ' (building:levels)', asOf: b.date || undefined }
        : { value: null, status: 'unknown', source: '층수 자료 없음' };
      if (b.height) {
        it.height = { value: b.height, status: 'estimated', source: osmSrc + ' (height)', asOf: b.date || undefined };
      } else if (b.levels) {
        it.height = { value: +(b.levels * floorH(it.t)).toFixed(1), status: 'estimated', source: `층수 태그 × 층고 ${floorH(it.t)} m` };
      } else {
        const fl = defaultFloors(it.t, it.ar);
        it.height = {
          value: +(fl * floorH(it.t)).toFixed(1), status: 'estimated',
          source: `LandLens 추정 · ${KIND_KO[it.t]} 기본 ${fl}층${it.why ? ' (' + it.why + ')' : ''}`,
          note: '화면 표시용 추정입니다. 실제 층수는 건축물대장으로 확인하세요.',
        };
      }
      it.h = Math.min(Math.max(it.height.value, 2.5), 480);
      it.tagged = !!(b.height || b.levels);
    });
    return items;
  }

  const STATUS_KO = { official: '공식 확인', estimated: '추정', unknown: '미확인' };
  const STATUS_CLS = { official: 'confirm', estimated: 'progress', unknown: 'unknown' };
  function badge(fact) {
    const s = fact && fact.status || 'unknown';
    return `<span class="badge ${STATUS_CLS[s]}" title="${String(fact && fact.source || '').replace(/"/g, '&quot;')}">${STATUS_KO[s]}</span>`;
  }

  window.LandLensHeight = { assess, badge, letter, defaultFloors, KIND_KO, STATUS_KO };
})();
