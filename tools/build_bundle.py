#!/usr/bin/env python3
"""LandLens 0.3 · 정적 실행물이 바로 읽는 data/bundle.js 를 만든다.

입력
  data/maps.json           0.1에서 검증한 두 구역 OSM 추출(건물·도로)
  data/supplement.json     두 구역의 철도·역·면 보강
  data/zones.json          신규 두 구역(플랫폼시티·반도체 클러스터) OSM 추출
  data/evidence.json       계획·고시 근거 레코드
  data/axes.json           거점·축
  data/places.json         구역 표시 정보
  data/auction-samples.json 경·공매 시범 샘플

출력
  data/bundle.js           window.LANDLENS = {...}

실행: python3 tools/build_bundle.py
"""
import datetime as dt
import json
import os
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
KST = dt.timezone(dt.timedelta(hours=9))


def load(name):
    return json.loads((DATA / name).read_text(encoding='utf-8'))


def ring_area(ring):
    lat0 = sum(p[1] for p in ring) / max(1, len(ring))
    import math
    kx = 111320 * abs(math.cos(math.radians(lat0)))
    ky = 110574
    s = 0.0
    for i in range(len(ring)):
        x1, y1 = ring[i][0] * kx, ring[i][1] * ky
        x2, y2 = ring[(i + 1) % len(ring)][0] * kx, ring[(i + 1) % len(ring)][1] * ky
        s += x1 * y2 - x2 * y1
    return abs(s / 2)


PRIORITY = {'water': 0, 'park': 1, 'wood': 2, 'pitch': 3, 'playground': 3, 'stadium': 3,
            'school': 4, 'hospital': 5, 'track': 5, 'construction': 6, 'commercial': 7,
            'residential': 8, 'grass': 9, 'farmland': 10, 'parking': 11, 'industrial': 12}


def trim_areas(areas, limit=110, min_m2=2000):
    keep = []
    for a in areas:
        m2 = ring_area(a['ring'])
        if m2 < min_m2:
            continue
        keep.append((m2, a))
    keep.sort(key=lambda t: (PRIORITY.get(t[1]['kind'], 20), -t[0]))
    keep = keep[:limit]
    out = []
    for _, a in keep:
        out.append({'kind': a['kind'], 'name': a.get('name', ''),
                    'ring': [[round(p[0], 6), round(p[1], 6)] for p in a['ring']]})
    return out


def extent_of(items):
    w = s = 1e9
    e = n = -1e9
    for it in items:
        for lon, lat in it:
            w = min(w, lon); e = max(e, lon); s = min(s, lat); n = max(n, lat)
    return [round(w, 7), round(s, 7), round(e, 7), round(n, 7)]


def main():
    maps = load('maps.json')
    supp = load('supplement.json')['zones']
    zones = load('zones.json')['zones']
    evidence = load('evidence.json')
    axes = load('axes.json')
    places = load('places.json')
    auction = load('auction-samples.json')

    out_zones = {}
    for key, meta in places['zones'].items():
        if meta['dataFrom'] == 'maps':
            src = maps[key]
            buildings = [{'id': b['id'], 'name': b.get('name') or '', 'height': b.get('height'),
                          'levels': b.get('levels'), 'kind': b.get('kind') or 'yes',
                          'date': b.get('date') or '', 'ring': b['ring']} for b in src['buildings']]
            roads = [{'type': r[4], 'name': '', 'pts': [[r[0], r[1]], [r[2], r[3]]]} for r in src['roads']]
            sup = supp.get(key, {})
            rails = sup.get('rails', [])
            stations = sup.get('stations', [])
            areas = trim_areas(sup.get('areas', []))
            extent = src['box']
            fetched = src['fetched']
            source = src['source']
            extra = {'rawSHA256': src.get('rawSHA256')}
        else:
            src = zones[key]
            buildings = [{'id': b['id'], 'name': b.get('name') or '', 'height': b.get('height'),
                          'levels': b.get('levels'), 'kind': b.get('kind') or 'yes',
                          'date': b.get('date') or '', 'ring': b['ring']} for b in src['buildings']]
            roads = src['roads']
            rails = src.get('rails', [])
            stations = src.get('stations', [])
            areas = trim_areas(src.get('areas', []))
            c = src['center']
            d = src['radius'] / 110574.0
            extent = [round(c[0] - d, 6), round(c[1] - d, 6), round(c[0] + d, 6), round(c[1] + d, 6)]
            fetched = src['fetched']
            source = src['source']
            extra = {'radius': src['radius'], 'center': src['center']}

        counts = {'buildings': len(buildings), 'roads': len(roads), 'rails': len(rails),
                  'stations': len(stations), 'areas': len(areas),
                  'heightTagged': sum(1 for b in buildings if b.get('height'))}
        z = {
            'key': key, 'city': meta['city'], 'label': meta['label'], 'short': meta['short'],
            'title': meta['title'], 'order': meta['order'],
            'center': meta['center'], 'centerNote': meta['centerNote'], 'camera': meta['camera'],
            'road': meta['road'], 'lot': meta['lot'], 'change': meta.get('change'),
            'limits': meta['limits'], 'sources': meta['sources'],
            'extent': extent, 'fetched': fetched, 'source': source,
            'license': 'https://opendatacommons.org/licenses/odbl/1-0/',
            'counts': counts, 'buildings': buildings, 'roads': roads,
            'rails': rails, 'stations': stations, 'areas': areas,
        }
        z.update(extra)
        out_zones[key] = z

    plans = []
    node_map = {'문화복지행정타운 공공청사 15호': 'yi-cityhall',
                '용인 도시기본계획(안)': 'gi-platform',
                '동탄2 유보지 → C32·C33 주상복합·의료복합 용지': 'hs-medical',
                '동탄2 의료복합단지 · (가칭)고려대학교 동탄병원': 'hs-medical'}
    for i, p in enumerate(evidence['plans']):
        plans.append({
            'id': f'plan-{i + 1}', 'city': p['city'], 'year': p['year'], 'stage': p['stage'],
            'event': p['event'], 'date': p['date'], 'name': p['name'], 'scope': p['scope'],
            'ref': p['ref'], 'detail': p['detail'], 'sources': p['sources'],
            'mentionedLocation': p.get('mentionedLocation'),
            'mapNode': node_map.get(p['name']),
        })

    bundle = {
        'version': '0.3',
        'checked': places['checked'],
        'generated': dt.datetime.now(KST).strftime('%Y-%m-%d %H:%M KST'),
        'zones': out_zones,
        'plans': plans,
        'nodes': axes['nodes'],
        'axes': axes['axes'],
        'axesNote': axes['note'],
        'auction': auction,
        'evidenceChecked': evidence['checked'],
        'credits': {
            'osm': ['OpenStreetMap 기여자', 'https://www.openstreetmap.org/copyright'],
            'odbl': ['ODbL 1.0', 'https://opendatacommons.org/licenses/odbl/1-0/'],
            'three': ['Three.js r128 (MIT)', 'https://github.com/mrdoob/three.js'],
            'ref': ['참고 구현: muzbox1973/osm-real-buildings-3d-town (MIT, GPT PARK)',
                    'https://github.com/muzbox1973/osm-real-buildings-3d-town'],
        },
    }

    body = json.dumps(bundle, ensure_ascii=False, separators=(',', ':'))
    text = ('/* LandLens 0.3 데이터 묶음 — tools/build_bundle.py 가 생성합니다. 직접 고치지 마십시오.\n'
            '   지도 데이터 © OpenStreetMap 기여자, ODbL 1.0. 추출일 ' + places['checked'] + '. */\n'
            'window.LANDLENS=' + body + ';\n')
    path = DATA / 'bundle.js'
    with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False, encoding='utf-8') as tmp:
        tmp.write(text)
    os.replace(tmp.name, path)
    print(f'bundle.js {os.path.getsize(path)//1024} KiB · 구역 {len(out_zones)} · 계획 {len(plans)} · '
          f'거점 {len(axes["nodes"])} · 샘플 {len(auction["items"])}')
    for k, z in out_zones.items():
        print('  ', k, z['label'], z['counts'])


if __name__ == '__main__':
    main()
