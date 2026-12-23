/* =====================================================
 * wind.js  ― 風モジュール(画面に依存しないデータ部分)
 * 他メンバーのモジュールは、このファイルの関数と WindData だけを使えばOK。
 *
 * WindData = {
 *   lat, lon,        // 緯度・経度
 *   windSpeed,       // 風速 (m/s)
 *   windGust,        // 最大瞬間風速 (m/s)
 *   windDirFrom,     // 風が「吹いてくる」方位 (度, 0=北, 90=東)  ← 気象の標準
 *   windDirTo,       // 風が「吹いていく」方位 (度) = (windDirFrom + 180) % 360
 *   time,            // 観測/予測時刻 (ISO文字列, 日本時間)
 *   source           // データ元
 * }
 *
 * 使い方:
 *   const w = await WindModule.fetchWind(35.9, 139.65);
 *   const list = await WindModule.fetchWindMany([{lat:35.9, lon:139.65}, ...]);
 * ===================================================== */
(function (global) {
  "use strict";

  const API = "https://api.open-meteo.com/v1/forecast";
  const CACHE_MS = 10 * 60 * 1000;      // 同じ場所は10分間キャッシュ(API節約)
  const cache = new Map();

  function cacheKey(lat, lon) {         // 約1km単位でまとめる
    return lat.toFixed(2) + "," + lon.toFixed(2);
  }

  function toWindData(lat, lon, c) {
    return {
      lat, lon,
      windSpeed: c.wind_speed_10m,
      windGust: c.wind_gusts_10m,
      windDirFrom: c.wind_direction_10m,
      windDirTo: (c.wind_direction_10m + 180) % 360,
      time: c.time,
      source: "Open-Meteo"
    };
  }

  /** 1地点の風を取得 */
  async function fetchWind(lat, lon, options) {
    const force = options && options.force;   // true ならキャッシュを使わず最新を取得
    const key = cacheKey(lat, lon);
    const hit = cache.get(key);
    if (!force && hit && Date.now() - hit.t < CACHE_MS) return { ...hit.v, lat, lon };

    const url = API + `?latitude=${lat}&longitude=${lon}`
      + "&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m"
      + "&wind_speed_unit=ms&timezone=Asia%2FTokyo";
    const res = await fetch(url);
    if (!res.ok) throw new Error("風データの取得に失敗しました (" + res.status + ")");
    const data = toWindData(lat, lon, (await res.json()).current);
    cache.set(key, { t: Date.now(), v: data });
    return data;
  }

  /** 複数地点の風をまとめて取得 points = [{lat, lon}, ...] (ルート沿い・危険地点用) */
  async function fetchWindMany(points) {
    if (!points.length) return [];
    const url = API
      + `?latitude=${points.map(p => p.lat).join(",")}`
      + `&longitude=${points.map(p => p.lon).join(",")}`
      + "&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m"
      + "&wind_speed_unit=ms&timezone=Asia%2FTokyo";
    const res = await fetch(url);
    if (!res.ok) throw new Error("風データの取得に失敗しました (" + res.status + ")");
    const json = await res.json();
    const arr = Array.isArray(json) ? json : [json];   // 1地点のときは配列にならない
    return arr.map((j, i) => toWindData(points[i].lat, points[i].lon, j.current));
  }

  /** 風向き(度)→ 16方位の名前 */
  function dirName(deg) {
    const n = ["北","北北東","北東","東北東","東","東南東","南東","南南東",
               "南","南南西","南西","西南西","西","西北西","北西","北北西"];
    return n[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  }

  /** 風速(m/s)→ 体感の目安 */
  function windLevel(ms) {
    if (ms < 0.3) return "静穏";
    if (ms < 3.4) return "弱い風";
    if (ms < 8.0) return "やや強い風";
    if (ms < 13.9) return "強い風";
    return "非常に強い風";
  }

  /** 風速に応じた色 */
  function windColor(ms) {
    if (ms < 3.4) return "#1e88e5";
    if (ms < 8.0) return "#fb8c00";
    return "#e53935";
  }

  /**
   * 歩く向き(routeBearing, 度)に対する風の成分を計算する。ルート比較用。
   *   headwind  : 向かい風の強さ(m/s)。マイナスなら追い風
   *   crosswind : 横風の強さ(m/s)。プラスなら右から、マイナスなら左から
   */
  function windAlongRoute(wind, routeBearing) {
    const rad = (wind.windDirFrom - routeBearing) * Math.PI / 180;
    return {
      headwind: wind.windSpeed * Math.cos(rad),
      crosswind: wind.windSpeed * Math.sin(rad)
    };
  }

  /** 2点間の進行方位(度, 北=0) */
  function bearing(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180;
    const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
    const x = Math.cos(lat1 * r) * Math.sin(lat2 * r)
            - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }

  global.WindModule = {
    fetchWind, fetchWindMany, dirName, windLevel, windColor, windAlongRoute, bearing
  };
})(typeof window !== "undefined" ? window : globalThis);
