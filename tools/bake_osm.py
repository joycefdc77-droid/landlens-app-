#!/usr/bin/env python3
"""LandLens 0.2 · OpenStreetMap 원본(API 0.6 map)에서 구역별 3D 지도 데이터를 추출한다.

사용 예
  python3 tools/bake_osm.py full gi 37.2730290 127.0812559 1200      # 플랫폼시티 일대 신규 구역
  python3 tools/bake_osm.py supplement hs 37.19986205 127.0954914 1600   # 기존 0.1 구역에 철도·역·면 보강

- full       : 건물·도로·철도·역·면(공원/녹지/물) 전부를 data/zones.json 에 기록
- supplement : 건물·도로는 0.1의 data/maps.json 을 쓰고, 철도·역·면만 data/supplement.json 에 기록

자료 출처는 https://api.openstreetmap.org/api/0.6/map (OpenStreetMap, ODbL 1.0).
건물 높이는 OSM height 태그가 있는 값만 저장한다(없으면 null, 추정값을 만들지 않는다).
"""
import json
import os
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
UA = 'LandLens/0.2 static prototype OSM extract (ODbL)'
KST = timezone(timedelta(hours=9))

HW = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
      'living_street', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link',
      'tertiary_link', 'pedestrian'}
RAIL = {'rail', 'subway', 'light_rail', 'monorail', 'narrow_gauge', 'tram'}

KIND = {'park': 'park', 'garden': 'park', 'playground': 'playground', 'pitch': 'pitch',
        'track': 'track', 'stadium': 'stadium', 'golf_course': 'grass'}


def fetch(box):
    url = 'https://api.openstreetmap.org/api/0.6/map?bbox=' + ','.join(f'{v:.6f}' for v in box)
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read(), url


def num(v):
    m = re.fullmatch(r'(-?\d+(?:\.\d+)?)\s*m?', str(v or '').strip())
    return float(m.group(1)) if m else None


def area_kind(t):
    if t.get('leisure') in KIND:
        return KIND[t['leisure']]
    lu = t.get('landuse')
    if lu == 'forest' or t.get('natural') == 'wood':
        return 'wood'
    if t.get('natural') == 'water' or t.get('waterway') == 'riverbank':
        return 'water'
    if lu in ('grass', 'meadow', 'cemetery', 'recreation_ground') or t.get('natural') in ('scrub', 'grassland'):
        return 'grass'
    if lu == 'farmland':
        return 'farmland'
    if lu == 'residential':
        return 'residential'
    if lu == 'construction':
        return 'construction'
    if lu in ('commercial', 'retail'):
        return 'commercial'
    if lu == 'industrial':
        return 'industrial'
    if lu == 'school' or t.get('amenity') in ('school', 'university', 'college'):
        return 'school'
    if t.get('amenity') == 'hospital':
        return 'hospital'
    if t.get('amenity') == 'parking':
        return 'parking'
    return None


def ring_area_m2(pts):
    """근사 면적(m^2): 위도 보정 평면에서 신발끈 공식."""
    if len(pts) < 3:
        return 0.0
    lat0 = sum(p[1] for p in pts) / len(pts)
    kx = 111320 * abs(__import__('math').cos(__import__('math').radians(lat0)))
    ky = 110574
    xs = [p[0] * kx for p in pts]
    ys = [p[1] * ky for p in pts]
    s = 0.0
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        s += xs[i] * ys[j] - xs[j] * ys[i]
    return abs(s / 2)


def extract(raw, box, full):
    doc = ET.fromstring(raw)
    nodes = {}
    for n in doc.findall('node'):
        try:
            nodes[n.get('id')] = (float(n.get('lon')), float(n.get('lat')), n)
        except (TypeError, ValueError):
            continue
    west, south, east, north = box
    inside = lambda p: west - 1e-6 <= p[0] <= east + 1e-6 and south - 1e-6 <= p[1] <= north + 1e-6
    buildings, roads, rails, stations, areas = [], [], [], [], []
    for w in doc.findall('way'):
        t = {a.get('k'): a.get('v') for a in w.findall('tag')}
        pts = []
        for nd in w.findall('nd'):
            n = nodes.get(nd.get('ref'))
            if n:
                pts.append((round(n[0], 7), round(n[1], 7)))
        if len(pts) < 2:
            continue
        if t.get('building') and t.get('building') != 'no' and full:
            if len(pts) < 4 or pts[0] != pts[-1]:
                continue
            ring = pts[:-1]
            if len(ring) < 3 or not all(inside(p) for p in ring):
                continue
            if ring_area_m2(ring) < 12:
                continue
            h = num(t.get('height'))
            lv = num(t.get('building:levels'))
            buildings.append({
                'id': w.get('id'), 'version': w.get('version', '1'),
                'date': (w.get('timestamp') or '')[:10], 'name': t.get('name', ''),
                'height': round(h, 1) if h and h > 0 else None,
                'levels': int(lv) if lv and lv > 0 else None,
                'kind': t.get('building', 'yes'), 'ring': ring,
            })
            continue
        if t.get('highway') in HW and full:
            if not any(inside(p) for p in pts):
                continue
            roads.append({'id': w.get('id'), 'type': t['highway'], 'name': t.get('name', ''),
                          'bridge': t.get('bridge') not in (None, 'no'),
                          'tunnel': t.get('tunnel') not in (None, 'no'),
                          'pts': pts})
            continue
        if t.get('railway') in RAIL:
            if t.get('service') in ('yard', 'siding', 'spur', 'crossover'):
                continue
            if not any(inside(p) for p in pts):
                continue
            under = (t.get('tunnel') not in (None, 'no')) or t.get('location') == 'underground' or (
                t.get('railway') == 'subway' and (num(t.get('layer')) or 0) < 0)
            rails.append({'id': w.get('id'), 'name': t.get('name', ''), 'kind': t['railway'],
                          'under': bool(under), 'bridge': t.get('bridge') not in (None, 'no'),
                          'pts': pts})
            continue
        k = area_kind(t)
        if k:
            if len(pts) < 4 or pts[0] != pts[-1]:
                continue
            ring = pts[:-1]
            if len(ring) < 3 or not any(inside(p) for p in ring):
                continue
            if ring_area_m2(ring) < 600:
                continue
            areas.append({'kind': k, 'name': t.get('name', ''), 'ring': ring})
    for nid, (lon, lat, n) in nodes.items():
        t = {a.get('k'): a.get('v') for a in n.findall('tag')}
        if t.get('railway') == 'station' and inside((lon, lat)):
            stations.append({'id': nid, 'name': t.get('name', ''), 'lat': round(lat, 7), 'lon': round(lon, 7),
                             'kind': t.get('station') or ('subway' if t.get('subway') == 'yes' else 'rail')})
    return buildings, roads, rails, stations, areas


def main():
    if len(sys.argv) < 6:
        raise SystemExit(__doc__)
    mode, zone = sys.argv[1], sys.argv[2]
    lat, lon, r = float(sys.argv[3]), float(sys.argv[4]), int(sys.argv[5])
    if mode not in ('full', 'supplement'):
        raise SystemExit('mode 는 full 또는 supplement')
    dlat = r / 110574.0
    dlon = r / (111320.0 * abs(__import__('math').cos(__import__('math').radians(lat))))
    box = (lon - dlon, lat - dlat, lon + dlon, lat + dlat)
    t0 = time.time()
    raw, url = fetch(box)
    buildings, roads, rails, stations, areas = extract(raw, box, mode == 'full')
    today = datetime.now(KST).strftime('%Y-%m-%d')
    print(f'{zone}: XML {len(raw)//1024} KiB → 건물 {len(buildings)}, 도로 {len(roads)}, '
          f'철도 {len(rails)}, 역 {len(stations)}, 면 {len(areas)}  ({time.time()-t0:.0f}s)')
    print('  box', [round(v, 5) for v in box])
    if mode == 'full':
        path = os.path.join(DATA, 'zones.json')
        doc = json.load(open(path)) if os.path.exists(path) else {'checked': None, 'zones': {}}
        doc['checked'] = today
        doc['zones'][zone] = {'center': [round(lon, 7), round(lat, 7)], 'radius': r, 'fetched': today,
                              'source': url, 'license': 'https://opendatacommons.org/licenses/odbl/1-0/',
                              'buildings': buildings, 'roads': roads,
                              'rails': rails, 'stations': stations, 'areas': areas}
    else:
        path = os.path.join(DATA, 'supplement.json')
        doc = json.load(open(path)) if os.path.exists(path) else {'checked': None, 'zones': {}}
        doc['checked'] = today
        doc['zones'][zone] = {'radius': r, 'fetched': today, 'source': url,
                              'license': 'https://opendatacommons.org/licenses/odbl/1-0/',
                              'rails': rails, 'stations': stations, 'areas': areas}
    json.dump(doc, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    print('saved', path, os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    main()
