/* =====================================================
 * route.js ― ルート検索モジュール(画面に依存しない部分)
 * もとのコード：谷口さんの「水たまり回避ルート(無料地図版)」
 *   (道路データの取得・道路ネットワーク作成・ダイクストラ法・水たまり回避の考え方は、そのまま使っています)
 *
 * 使い方:
 *   const puddles = [{lat, lng}, ...];                       // 水たまりの位置
 *   const r = await RouteModule.findRoutes(start, end, puddles);
 *   r.normal = { latlngs, distance }                          // 通常ルート(最短)
 *   r.avoid  = { latlngs, distance } または null              // 水たまり回避ルート
 *   (start, end は {lat, lng}、latlngs は [[lat,lng], ...]、distance は m)
 *
 *   const roads = await RouteModule.fetchRoadSegments(bounds);   // 道路の線分(色分け表示用)
 *   const fb = await RouteModule.fallbackRoutes(start, end);     // 道路データが取れないときの簡易ルート
 * ===================================================== */
(function (global) {
  "use strict";

  // ----- 設定 -----
  const DEFAULTS = {
    PUDDLE_RADIUS_M: 15,       // 水たまりの影響半径(m)
    PENALTY_M: 500,            // 水たまりの近くを通る道に足す、追加コスト(m)
    MAX_DISTANCE_M: 2500,      // 出発地と目的地の直線距離の上限(m)
    FETCH_TIMEOUT_MS: 25000    // 道路データ取得の待ち時間(ms)
  };

  const ENDPOINT_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
  ];
  const ENDPOINTS = [].concat(
    ENDPOINT_URLS.map(url => ({ url, method: "GET" })),
    ENDPOINT_URLS.map(url => ({ url, method: "POST" }))
  );

  // ----- 道路データの取得(Overpass API。取得先を順番に試す)-----
  async function fetchOverpass(query, timeoutMs) {
    let lastError = null;
    const failures = [];
    for (const item of ENDPOINTS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const options = { method: item.method, signal: controller.signal };
        let url = item.url;
        if (item.method === "GET") {
          url += "?data=" + encodeURIComponent(query);
        } else {
          options.headers = { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" };
          options.body = "data=" + encodeURIComponent(query);
        }
        const response = await fetch(url, options);
        if (!response.ok) throw new Error("道路データ取得エラー（HTTP " + response.status + "）");
        const data = await response.json();
        if (!data.elements || !data.elements.length) {
          throw new Error("この範囲の道路データが見つかりませんでした。");
        }
        return data;
      } catch (err) {
        lastError = err;
        let host = item.url;
        try { host = new URL(item.url).hostname; } catch (e) { /* そのまま */ }
        failures.push(host + "(" + item.method + "): " +
          (err.name === "AbortError" ? "タイムアウト" : (err.message || "通信エラー")));
      } finally {
        clearTimeout(timer);
      }
    }
    const details = lastError && lastError.name === "AbortError"
      ? "道路データの取得がタイムアウトしました。"
      : "道路データの取得先すべてに接続できませんでした。";
    throw new Error(details +
      "\n通信環境や提供サーバーの混雑が原因の可能性があります。少し待ってから再試行してください。" +
      "\n確認した取得先: " + failures.join(" / "));
  }

  // ----- 距離の計算 -----
  function haversine(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  // 点pと線分a-bの距離(m)
  function pointSegmentDistanceMeters(p, a, b) {
    const lat0 = p.lat * Math.PI / 180;
    const scaleX = 111320 * Math.cos(lat0), scaleY = 110540;
    const ax = (a.lng - p.lng) * scaleX, ay = (a.lat - p.lat) * scaleY;
    const bx = (b.lng - p.lng) * scaleX, by = (b.lat - p.lat) * scaleY;
    const dx = bx - ax, dy = by - ay, denom = dx * dx + dy * dy;
    const t = denom === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom));
    return Math.hypot(ax + t * dx, ay + t * dy);
  }

  // 水たまりの近くを通る道に、追加コストを付ける関数を作る
  function makePenalty(puddles, radius, penalty) {
    return function (a, b) {
      const latMin = Math.min(a.lat, b.lat) - 0.0003, latMax = Math.max(a.lat, b.lat) + 0.0003;
      const lngMin = Math.min(a.lng, b.lng) - 0.0004, lngMax = Math.max(a.lng, b.lng) + 0.0004;
      for (const p of puddles) {
        if (p.lat < latMin || p.lat > latMax || p.lng < lngMin || p.lng > lngMax) continue;   // 遠いものは計算しない
        if (pointSegmentDistanceMeters(p, a, b) <= radius) return penalty;
      }
      return 0;
    };
  }

  // 出発地と目的地を含む範囲(少し広げる)
  function paddedBounds(a, b, ratio) {
    ratio = ratio == null ? 0.25 : ratio;
    const s = Math.min(a.lat, b.lat), n = Math.max(a.lat, b.lat);
    const w = Math.min(a.lng, b.lng), e = Math.max(a.lng, b.lng);
    const dy = Math.max((n - s) * ratio, 0.002), dx = Math.max((e - w) * ratio, 0.002);
    return { south: s - dy, north: n + dy, west: w - dx, east: e + dx };
  }

  function graphQuery(b) {
    const bbox = b.south + "," + b.west + "," + b.north + "," + b.east;
    return "[out:json][timeout:25];(" +
      'way["highway"~"^(footway|path|pedestrian|steps|residential|living_street|service|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|track|cycleway)"](' +
      bbox + ");>;);out body;";
  }

  // ----- 道路データからグラフ(道路ネットワーク)を作る -----
  function makeGraph(osmData) {
    const nodes = new Map(), edges = new Map();
    const addNode = (id, lat, lon) => {
      if (!nodes.has(String(id))) nodes.set(String(id), { id: String(id), lat, lng: lon });
      if (!edges.has(String(id))) edges.set(String(id), []);
    };
    for (const el of osmData.elements) {
      if (el.type === "node") addNode(el.id, el.lat, el.lon);
    }
    for (const el of osmData.elements) {
      if (el.type !== "way" || !el.nodes || !el.tags) continue;
      if (!el.tags.highway || (el.tags.highway === "footway" && el.tags.access === "no")) continue;
      const isOneWay = el.tags.oneway === "yes" || el.tags.junction === "roundabout";
      const ids = el.nodes.map(String);
      for (let i = 0; i < ids.length - 1; i++) {
        const a = nodes.get(ids[i]), b = nodes.get(ids[i + 1]);
        if (!a || !b) continue;
        const distance = haversine(a, b);
        if (!Number.isFinite(distance) || distance <= 0) continue;
        edges.get(ids[i]).push({ to: ids[i + 1], distance });
        if (!isOneWay) edges.get(ids[i + 1]).push({ to: ids[i], distance });
      }
    }
    return { nodes, edges };
  }

  // 最も近い道路の点を探す
  function nearestNode(point, nodes) {
    let best = null, bestD = Infinity;
    for (const node of nodes.values()) {
      const d = haversine(point, node);
      if (d < bestD) { bestD = d; best = node; }
    }
    return best ? { node: best, distance: bestD } : null;
  }

  // ----- 優先度付きキュー -----
  class MinHeap {
    constructor() { this.a = []; }
    push(item) {
      const a = this.a;
      a.push(item);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p].priority <= item.priority) break;
        a[i] = a[p];
        i = p;
      }
      a[i] = item;
    }
    pop() {
      const a = this.a;
      if (!a.length) return null;
      const top = a[0], last = a.pop();
      if (a.length) {
        let i = 0;
        while (true) {
          let c = i * 2 + 1;
          if (c >= a.length) break;
          if (c + 1 < a.length && a[c + 1].priority < a[c].priority) c++;
          if (a[c].priority >= last.priority) break;
          a[i] = a[c];
          i = c;
        }
        a[i] = last;
      }
      return top;
    }
    get size() { return this.a.length; }
  }

  // ----- ダイクストラ法(最短経路)。penalty を渡すと、水たまり回避の計算になる -----
  function dijkstra(g, sourceId, targetId, penalty) {
    const dist = new Map([[sourceId, 0]]), prev = new Map(), heap = new MinHeap();
    heap.push({ id: sourceId, priority: 0 });
    while (heap.size) {
      const current = heap.pop();
      if (current.priority !== dist.get(current.id)) continue;
      if (current.id === targetId) break;
      const from = g.nodes.get(current.id);
      for (const edge of (g.edges.get(current.id) || [])) {
        const to = g.nodes.get(edge.to);
        const next = current.priority + edge.distance + (penalty ? penalty(from, to) : 0);
        if (next < (dist.has(edge.to) ? dist.get(edge.to) : Infinity)) {
          dist.set(edge.to, next);
          prev.set(edge.to, current.id);
          heap.push({ id: edge.to, priority: next });
        }
      }
    }
    if (!dist.has(targetId)) return null;
    const path = [];
    let id = targetId;
    while (id !== undefined) {
      path.push(g.nodes.get(id));
      if (id === sourceId) break;
      id = prev.get(id);
    }
    if (!path.length || path[path.length - 1].id !== sourceId) return null;
    path.reverse();
    let realDistance = 0;
    for (let i = 0; i < path.length - 1; i++) realDistance += haversine(path[i], path[i + 1]);
    return { path, distance: realDistance };
  }

  // ----- ルート検索(通常ルートと、水たまり回避ルート)-----
  async function findRoutes(start, end, puddles, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const straight = haversine(start, end);
    if (straight > o.MAX_DISTANCE_M) {
      throw new Error("出発地と目的地の直線距離が上限（" + (o.MAX_DISTANCE_M / 1000).toFixed(1) +
        " km）を超えています。\n近い場所を選んでください。");
    }
    const data = await fetchOverpass(graphQuery(paddedBounds(start, end)), o.FETCH_TIMEOUT_MS);
    const g = makeGraph(data);
    if (!g.nodes.size) throw new Error("道路ネットワークを作成できませんでした。");
    const s = nearestNode(start, g.nodes), t = nearestNode(end, g.nodes);
    if (!s || !t) throw new Error("出発地または目的地に近い道路が見つかりませんでした。");
    if (s.distance > 180 || t.distance > 180) {
      throw new Error("出発地または目的地の近くに道路がありません。\n道路に近い場所を選び直してください。");
    }
    const normal = dijkstra(g, s.node.id, t.node.id, null);
    if (!normal) throw new Error("道路がつながっていないため、通常ルートを見つけられませんでした。");
    const penalty = makePenalty(puddles || [], o.PUDDLE_RADIUS_M, o.PENALTY_M);
    const avoid = dijkstra(g, s.node.id, t.node.id, penalty);
    const snap = s.distance + t.distance;
    const pack = r => ({
      latlngs: [[start.lat, start.lng]].concat(r.path.map(n => [n.lat, n.lng]), [[end.lat, end.lng]]),
      distance: r.distance + snap
    });
    return { normal: pack(normal), avoid: avoid ? pack(avoid) : null };
  }

  // ----- 道路の線分(道路の色分け表示用)-----
  async function fetchRoadSegments(b, timeoutMs) {
    const bbox = b.south + "," + b.west + "," + b.north + "," + b.east;
    const q = '[out:json][timeout:25];way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|living_street)$"](' +
      bbox + ");out geom;";
    const data = await fetchOverpass(q, timeoutMs || 15000);
    const lat0 = (b.south + b.north) / 2;
    const mx = 111320 * Math.cos(lat0 * Math.PI / 180), my = 110540;
    const segs = [];
    data.elements.forEach(w => {
      if (!w.geometry || !w.tags) return;
      const main = /trunk|primary|secondary/.test(w.tags.highway || "");
      for (let i = 0; i < w.geometry.length - 1; i++) {
        const a = w.geometry[i], c = w.geometry[i + 1];
        segs.push({ lo1: a.lon, la1: a.lat, lo2: c.lon, la2: c.lat,
          x1: a.lon * mx, y1: a.lat * my, x2: c.lon * mx, y2: c.lat * my, main, s: 0 });
      }
    });
    if (!segs.length) throw new Error("道路データがありません");
    return { segs, mx, my };
  }

  // ----- 簡易ルート検索(道路データが取れないときの代わり。水たまりは避けません)-----
  async function fallbackRoutes(start, end) {
    const coords = start.lng + "," + start.lat + ";" + end.lng + "," + end.lat;
    const url = "https://router.project-osrm.org/route/v1/driving/" + coords +
      "?overview=full&geometries=geojson&alternatives=true&steps=false";
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error("簡易ルートAPI HTTP " + response.status);
    const result = await response.json();
    if (result.code !== "Ok" || !result.routes || !result.routes.length) {
      throw new Error("簡易ルートが見つかりませんでした。");
    }
    const toLatLngs = r => r.geometry.coordinates.map(c => [c[1], c[0]]);
    const a = result.routes[0];
    const b = result.routes.find((r, i) => i > 0 &&
      JSON.stringify(r.geometry.coordinates) !== JSON.stringify(a.geometry.coordinates)) || a;
    return {
      normal: { latlngs: toLatLngs(a), distance: a.distance },
      avoid: { latlngs: toLatLngs(b), distance: b.distance },
      same: b === a
    };
  }

  global.RouteModule = {
    findRoutes, fetchRoadSegments, fallbackRoutes, paddedBounds, haversine, DEFAULTS
  };
})(typeof window !== "undefined" ? window : globalThis);
