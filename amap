"use client";
import React, { useEffect, useRef, useState, useCallback } from "react";
import Script from "next/script";
import { createClient, type User } from "@supabase/supabase-js";
import type * as LeafletType from "leaflet";

/* ---------- 型定義 ---------- */
interface PuddleStat {
  puddle_id: string;
  lat: number;
  lon: number;
  report_count: number;
  avg_discomfort: number | null;
  last_reported_at: string | null;
}

interface LatLon {
  lat: number;
  lon: number;
}

interface WindData {
  lat: number;
  lon: number;
  windSpeed: number;
  windGust: number;
  windDirFrom: number;
  windDirTo: number;
  time: string;
  source: string;
}

interface RouteResult {
  latlngs: [number, number][];
  distance: number;
}

interface RoadSegment {
  lo1: number; la1: number; lo2: number; la2: number;
  x1: number; y1: number; x2: number; y2: number;
  main: boolean;
  s: number;
}

declare global {
  interface Window {
    WindModule?: {
      fetchWind: (lat: number, lon: number, opts?: { force?: boolean }) => Promise<WindData>;
      dirName: (deg: number) => string;
      windLevel: (ms: number) => string;
      windColor: (ms: number) => string;
    };
    RouteModule?: {
      findRoutes: (
        start: { lat: number; lng: number },
        end: { lat: number; lng: number },
        puddles: { lat: number; lng: number }[]
      ) => Promise<{ normal: RouteResult; avoid: RouteResult | null }>;
      fallbackRoutes: (
        start: { lat: number; lng: number },
        end: { lat: number; lng: number }
      ) => Promise<{ normal: RouteResult; avoid: RouteResult; same: boolean }>;
      fetchRoadSegments: (
        b: { south: number; north: number; west: number; east: number },
        timeoutMs?: number
      ) => Promise<{ segs: RoadSegment[]; mx: number; my: number }>;
      paddedBounds: (
        a: { lat: number; lng: number },
        b: { lat: number; lng: number }
      ) => { south: number; north: number; west: number; east: number };
      DEFAULTS: { PUDDLE_RADIUS_M: number; PENALTY_M: number };
    };
  }
}

/* ---------- 設定（index (1).html と共通） ---------- */
const SUPABASE_URL = "https://dhdlvafytdkmfjwdtczx.supabase.co";
const SUPABASE_KEY = "sb_publishable_ALuV-BLdZUX4sRBdfEQdpA_Z182rg3x";
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const Z_DOT = 15, Z_ROAD = 16, Z_CIRCLE = 17, ROAD_MIN_ZOOM = 15;
const HIGH_COUNT = 3;
const INFLUENCE_M = 80;
const ROAD_LEVELS = [
  { min: 0.6, color: "#f6d84a" },
  { min: 2.5, color: "#fb9a1c" },
  { min: 5.0, color: "#e53935" },
];
const COLOR = { high: "#e53935", mid: "#fb9a1c", low: "#1e6fe0" };
const DIR8 = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];
const J_AMEDAS = "https://www.jma.go.jp/bosai/amedas/";

const pLevel = (p: PuddleStat) =>
  p.report_count >= HIGH_COUNT ? "high" : p.report_count >= 1 ? "mid" : "low";
const pSev = (p: PuddleStat) =>
  p.report_count > 0 ? Math.max(1, Number(p.avg_discomfort || 1)) : 1.5;
const circleRadiusM = (p: PuddleStat) => (14 + Math.round(pSev(p)) * 5) * 2.5;
const dir8 = (deg: number) => DIR8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

function dist(p: LatLon, q: LatLon): number {
  const dx = (q.lon - p.lon) * 111320 * Math.cos((p.lat * Math.PI) / 180);
  const dy = (q.lat - p.lat) * 110540;
  return Math.hypot(dx, dy);
}

function distToSeg(x: number, y: number, s: RoadSegment) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len2 = dx * dx + dy * dy;
  let t = len2 ? ((x - s.x1) * dx + (y - s.y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(s.x1 + dx * t - x, s.y1 + dy * t - y);
}

export default function HomePage() {
  /* --- UIステート --- */
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [mode, setMode] = useState<"start" | "goal" | "report">("goal");
  const [displayMode, setDisplayMode] = useState<"auto" | "pin" | "circle" | "road">("auto");
  const [rain, setRain] = useState<number>(0);
  const [wind, setWind] = useState<{ speed: number; dir: number; dirName: string; gust?: number }>({
    speed: 0, dir: 0, dirName: "-",
  });
  const [radarActive, setRadarActive] = useState(false);
  const [status, setStatus] = useState(
    "場所を検索するか、地図をタップして出発地・目的地を設定してください。"
  );
  const [results, setResults] = useState<{
    shortText: string;
    avoidText: string;
    shortMin: number;
    avoidMin: number;
    shortCoords: [number, number][];
    avoidCoords: [number, number][];
    usedFallback: boolean;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<"map" | "route" | "weather">("route");
  const [panelOpen, setPanelOpen] = useState(true);
  const [selectedRoute, setSelectedRoute] = useState<"avoid" | "short">("avoid");
  const [mapStyle, setMapStyle] = useState<"light" | "std">("light");
  const [showHelp, setShowHelp] = useState(false);
  const [hasStart, setHasStart] = useState(false);
  const [hasGoal, setHasGoal] = useState(false);
  const [startLabel, setStartLabel] = useState("");
  const [goalLabel, setGoalLabel] = useState("");
  const [badgeText, setBadgeText] = useState("");

  /* --- 認証ステート (Supabase) --- */
  const [user, setUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMsg, setAuthMsg] = useState("");

  /* --- 報告モーダルステート --- */
  const [modalOpen, setModalOpen] = useState(false);
  const [tempReportLoc, setTempReportLoc] = useState<LatLon | null>(null);
  const [reportWeather, setReportWeather] = useState("雨");
  const [reportWindSpeed, setReportWindSpeed] = useState("");
  const [reportWindDir, setReportWindDir] = useState("");
  const [reportDiscomfort, setReportDiscomfort] = useState(3);
  const [submittingReport, setSubmittingReport] = useState(false);

  /* --- Ref --- */
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const LRef = useRef<typeof LeafletType | null>(null);
  const mapRef = useRef<LeafletType.Map | null>(null);
  const roadLayerRef = useRef<LeafletType.LayerGroup | null>(null);
  const puddleLayerRef = useRef<LeafletType.LayerGroup | null>(null);
  const routeLayerRef = useRef<LeafletType.LayerGroup | null>(null);
  const pinLayerRef = useRef<LeafletType.LayerGroup | null>(null);
  const radarLayerRef = useRef<LeafletType.TileLayer | null>(null);
  const amedasTableRef = useRef<Record<string, { lat: [number, number]; lon: [number, number]; kjName: string }> | null>(null);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const displayModeRef = useRef(displayMode);
  displayModeRef.current = displayMode;
  const userRef = useRef(user);
  userRef.current = user;

  const sPRef = useRef<LatLon | null>(null);
  const gPRef = useRef<LatLon | null>(null);
  const statsRef = useRef<PuddleStat[]>([]);
  const roadsRef = useRef<{ b: { south: number; north: number; west: number; east: number }; segs: RoadSegment[]; mx: number; my: number } | null>(null);
  const roadStateRef = useRef<"idle" | "loading" | "ok" | "ng">("idle");
  const roadFailAtRef = useRef(0);

  /* --- 表示モード計算 & 描画 --- */
  const effMode = useCallback(() => {
    const map = mapRef.current;
    if (!map) return "pin";
    const z = map.getZoom();
    let m: string = displayModeRef.current;
    if (m === "auto") m = z < Z_DOT ? "dot" : z < Z_ROAD ? "road" : z < Z_CIRCLE ? "circle" : "pin";
    if (m === "road" && z < ROAD_MIN_ZOOM) m = "dot";
    if (m === "road" && roadStateRef.current === "ng") m = "circle";
    return m;
  }, []);

  const renderPuddles = useCallback(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const puddleLayer = puddleLayerRef.current;
    const roadLayer = roadLayerRef.current;
    if (!L || !map || !puddleLayer || !roadLayer) return;

    const m = effMode();
    puddleLayer.clearLayers();
    roadLayer.clearLayers();

    if (m === "road" && roadsRef.current) {
      const z = map.getZoom();
      const width = Math.max(3, (z - 12) * 1.2 + 2);
      ROAD_LEVELS.forEach((lv) => {
        const lines: [[number, number], [number, number]][] = [];
        roadsRef.current!.segs.forEach((s) => {
          if (s.s >= lv.min) lines.push([[s.la1, s.lo1], [s.la2, s.lo2]]);
        });
        if (lines.length) {
          L.polyline(lines, {
            color: lv.color, weight: width, opacity: 0.88, lineCap: "round", interactive: false,
          }).addTo(roadLayer);
        }
      });
    }

    const pinIcon = (color: string) =>
      L.divIcon({
        className: "",
        iconSize: [26, 34],
        iconAnchor: [13, 34],
        html: `<svg width="26" height="34" viewBox="0 0 24 32"><path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 20 12 20s12-11 12-20C24 5.4 18.6 0 12 0z" fill="${color}" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="4.5" fill="#fff"/></svg>`,
      });

    statsRef.current.forEach((p) => {
      const c = COLOR[pLevel(p)];
      const tooltip = `報告: ${p.report_count}件` + (p.report_count ? ` / 平均不快感: ${Number(p.avg_discomfort).toFixed(1)}/5` : "");
      if (m === "pin") {
        L.marker([p.lat, p.lon], { icon: pinIcon(c) }).bindTooltip(tooltip).addTo(puddleLayer);
      } else if (m === "circle") {
        L.circle([p.lat, p.lon], {
          radius: circleRadiusM(p), color: c, weight: 1, fillColor: c, fillOpacity: 0.35,
        }).bindTooltip(tooltip).addTo(puddleLayer);
        L.circleMarker([p.lat, p.lon], {
          radius: 3, color: c, fillColor: c, fillOpacity: 1, weight: 1, interactive: false,
        }).addTo(puddleLayer);
      } else {
        L.circleMarker([p.lat, p.lon], {
          radius: m === "dot" ? 5 : 4, color: "#fff", weight: 1.5, fillColor: c, fillOpacity: 0.95,
        }).bindTooltip(tooltip).addTo(puddleLayer);
      }
    });

    const MODE_NAME: Record<string, string> = {
      dot: "点（広域）", road: "道路の色分け", circle: "円形範囲", pin: "ピン表示",
    };
    setBadgeText(`ズーム ${map.getZoom().toFixed(1)} / ${MODE_NAME[m] || m}`);
  }, [effMode]);

  const loadStatsAndRoads = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds().pad(0.3);
    const bounds = { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() };

    const { data, error } = await sb
      .from("puddle_stats")
      .select("puddle_id, lat, lon, report_count, avg_discomfort, last_reported_at")
      .gte("lat", bounds.south).lte("lat", bounds.north)
      .gte("lon", bounds.west).lte("lon", bounds.east)
      .limit(2000);

    if (!error && data) {
      statsRef.current = data.map((r) => ({
        puddle_id: r.puddle_id,
        lat: +r.lat,
        lon: +r.lon,
        report_count: Number(r.report_count) || 0,
        avg_discomfort: r.avg_discomfort,
        last_reported_at: r.last_reported_at,
      }));
    }

    const z = map.getZoom();
    const wantsRoad = displayModeRef.current === "road" || (displayModeRef.current === "auto" && z >= Z_DOT && z < Z_ROAD);
    if (wantsRoad && z >= ROAD_MIN_ZOOM && window.RouteModule) {
      const need = map.getBounds();
      const cached = roadsRef.current;
      const inside = cached &&
        need.getSouth() >= cached.b.south && need.getNorth() <= cached.b.north &&
        need.getWest() >= cached.b.west && need.getEast() <= cached.b.east;
      if (!inside && roadStateRef.current !== "loading" &&
          !(roadStateRef.current === "ng" && Date.now() - roadFailAtRef.current < 30000) &&
          bounds.east - bounds.west <= 0.09) {
        roadStateRef.current = "loading";
        try {
          const r = await window.RouteModule.fetchRoadSegments(bounds, 15000);
          roadsRef.current = { b: bounds, segs: r.segs, mx: r.mx, my: r.my };
          roadStateRef.current = "ok";
        } catch {
          roadsRef.current = null;
          roadStateRef.current = "ng";
          roadFailAtRef.current = Date.now();
        }
      }
    }

    if (roadsRef.current) {
      const near = (INFLUENCE_M / 110000) * 1.5;
      roadsRef.current.segs.forEach((sg) => {
        sg.s = 0;
        const la = Math.min(sg.la1, sg.la2) - near, lb = Math.max(sg.la1, sg.la2) + near;
        const lo = Math.min(sg.lo1, sg.lo2) - near * 1.3, lp = Math.max(sg.lo1, sg.lo2) + near * 1.3;
        statsRef.current.forEach((p) => {
          if (p.lat < la || p.lat > lb || p.lon < lo || p.lon > lp) return;
          const d = distToSeg(p.lon * roadsRef.current!.mx, p.lat * roadsRef.current!.my, sg);
          if (d < INFLUENCE_M) sg.s += pSev(p) * (1 - d / INFLUENCE_M);
        });
      });
    }

    renderPuddles();
  }, [renderPuddles]);

  /* --- 認証監視 --- */
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((_ev, session) => {
      setUser(session?.user ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  /* --- 表示モード変更時に再描画 --- */
  useEffect(() => {
    renderPuddles();
    loadStatsAndRoads();
  }, [displayMode, renderPuddles, loadStatsAndRoads]);

  /* --- パネル開閉時に地図サイズ調整 --- */
  useEffect(() => {
    const t = setTimeout(() => mapRef.current?.invalidateSize(), 220);
    return () => clearTimeout(t);
  }, [panelOpen]);

  /* --- ルート描画 --- */
  useEffect(() => {
    const L = LRef.current;
    const layer = routeLayerRef.current;
    if (!L || !layer) return;
    layer.clearLayers();
    if (!results) return;
    const drawLine = (coords: [number, number][], active: boolean) => {
      if (!coords.length) return;
      L.polyline(
        coords,
        active
          ? { color: "#2F7CF6", weight: 5, opacity: 0.95 }
          : { color: "#8C9BA5", weight: 4, opacity: 0.85, dashArray: "6 6" }
      ).addTo(layer);
    };
    if (selectedRoute === "avoid") {
      drawLine(results.shortCoords, false);
      drawLine(results.avoidCoords, true);
    } else {
      drawLine(results.avoidCoords, false);
      drawLine(results.shortCoords, true);
    }
  }, [results, selectedRoute]);

  const updatePins = () => {
    const L = LRef.current;
    const pinLayer = pinLayerRef.current;
    if (!L || !pinLayer) return;
    pinLayer.clearLayers();
    if (sPRef.current) {
      L.marker([sPRef.current.lat, sPRef.current.lon])
        .bindTooltip("出発", { permanent: true, direction: "top" })
        .addTo(pinLayer);
    }
    if (gPRef.current) {
      L.marker([gPRef.current.lat, gPRef.current.lon])
        .bindTooltip("到着", { permanent: true, direction: "top" })
        .addTo(pinLayer);
    }
    setHasStart(Boolean(sPRef.current));
    setHasGoal(Boolean(gPRef.current));
  };

  const openReportModal = (lat: number, lon: number) => {
    if (!userRef.current) {
      setStatus("水はねの報告にはログインが必要です。");
      setAuthModalOpen(true);
      return;
    }
    setTempReportLoc({ lat, lon });
    setReportWindSpeed("");
    setReportWindDir("");
    setReportDiscomfort(3);
    setModalOpen(true);
    if (window.WindModule) {
      window.WindModule.fetchWind(lat, lon)
        .then((w) => {
          setReportWindSpeed(w.windSpeed.toFixed(1));
          setReportWindDir(dir8(w.windDirFrom));
        })
        .catch(() => {});
    }
  };

  /* --- 地図初期化 --- */
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!mapContainerRef.current || mapRef.current) return;
      const L = (await import("leaflet")).default;
      if (!mounted) return;
      LRef.current = L;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
        iconUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
        shadowUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
      });
      const map = L.map(mapContainerRef.current, { zoomControl: false }).setView([35.6812, 139.7671], 15.5);
      L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
      L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">国土地理院</a>',
      }).addTo(map);

      roadLayerRef.current = L.layerGroup().addTo(map);
      routeLayerRef.current = L.layerGroup().addTo(map);
      puddleLayerRef.current = L.layerGroup().addTo(map);
      pinLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;

      map.on("click", (ev: LeafletType.LeafletMouseEvent) => {
        const { lat, lng } = ev.latlng;
        if (modeRef.current === "report") {
          openReportModal(lat, lng);
          return;
        }
        if (modeRef.current === "start") {
          sPRef.current = { lat, lon: lng };
          setStartLabel("地図上の地点");
        } else {
          gPRef.current = { lat, lon: lng };
          setGoalLabel("地図上の地点");
        }
        updatePins();
        if (modeRef.current === "start" && !gPRef.current) {
          setMode("goal");
          setStatus("地図をタップして目的地を設定してください。");
        }
      });

      let timer: ReturnType<typeof setTimeout>;
      map.on("moveend", () => {
        renderPuddles();
        clearTimeout(timer);
        timer = setTimeout(() => loadStatsAndRoads(), 350);
      });

      await loadStatsAndRoads();
    })();
    return () => {
      mounted = false;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [loadStatsAndRoads, renderPuddles]);

  /* --- アメダス雨量 --- */
  const fetchRain = async (lat: number, lon: number) => {
    if (!amedasTableRef.current) {
      amedasTableRef.current = await (await fetch(J_AMEDAS + "const/amedastable.json")).json();
    }
    const table = amedasTableRef.current!;
    const t = (await (await fetch(J_AMEDAS + "data/latest_time.txt")).text())
      .trim().replace(/[-:T]/g, "").slice(0, 12);
    const m = await (await fetch(`${J_AMEDAS}data/map/${t}00.json`)).json();
    let best: { rain: number; name: string; km: number } | null = null;
    let bd = 1e12;
    for (const id in m) {
      const p = m[id].precipitation1h;
      if (!p || p[0] == null || !table[id]) continue;
      const s = table[id];
      const d = dist({ lat, lon }, { lat: s.lat[0] + s.lat[1] / 60, lon: s.lon[0] + s.lon[1] / 60 });
      if (d < bd) { bd = d; best = { rain: p[0], name: s.kjName, km: d / 1000 }; }
    }
    return best;
  };

  const handleGetRain = async () => {
    if (!mapRef.current) return;
    const c = mapRef.current.getCenter();
    setStatus("気象庁アメダスから雨量を取得中...");
    try {
      const r = await fetchRain(c.lat, c.lng);
      if (r) {
        setRain(r.rain);
        setStatus(`最寄り観測所「${r.name}」(約${r.km.toFixed(1)}km): ${r.rain} mm/h`);
      }
    } catch {
      setStatus("雨量の取得に失敗しました。");
    }
  };

  /* --- 風取得 (wind.js を使用) --- */
  const handleGetWind = async () => {
    if (!mapRef.current || !window.WindModule) {
      setStatus("wind.js が読み込まれていません。public/wind.js を確認してください。");
      return;
    }
    const c = mapRef.current.getCenter();
    setStatus("wind.js から風データを取得中...");
    try {
      const w = await window.WindModule.fetchWind(c.lat, c.lng, { force: true });
      const dName = window.WindModule.dirName(w.windDirFrom);
      setWind({
        speed: w.windSpeed,
        dir: w.windDirFrom,
        dirName: `${dName}(${Math.round(w.windDirFrom)}°)`,
        gust: w.windGust,
      });
      setStatus(`風速 ${w.windSpeed.toFixed(1)} m/s (${window.WindModule.windLevel(w.windSpeed)}) / ${dName}から`);
    } catch {
      setStatus("風データの取得に失敗しました。");
    }
  };

  /* --- 雨雲レーダー --- */
  const handleToggleRadar = async () => {
    const L = LRef.current, map = mapRef.current;
    if (!L || !map) return;
    if (radarLayerRef.current) {
      map.removeLayer(radarLayerRef.current);
      radarLayerRef.current = null;
      setRadarActive(false);
      setStatus("雨雲レーダーをオフにしました。");
    } else {
      try {
        const res = await fetch("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json");
        const times = await res.json();
        radarLayerRef.current = L.tileLayer(
          `https://www.jma.go.jp/bosai/jmatile/data/nowc/${times[0].basetime}/none/${times[0].validtime}/surf/hrpns/{z}/{x}/{y}.png`,
          { maxZoom: 18, opacity: 0.65, attribution: "気象庁 ナウキャスト" }
        ).addTo(map);
        setRadarActive(true);
        setStatus("雨雲レーダーを表示しました。");
      } catch {
        setStatus("雨雲レーダーの取得に失敗しました。");
      }
    }
  };

  /* --- 場所検索 --- */
  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q || !mapRef.current) return;
    setSearching(true);
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (data?.length > 0) {
        const lat = parseFloat(data[0].lat), lon = parseFloat(data[0].lon);
        const title = data[0].display_name.split(",")[0];
        mapRef.current.setView([lat, lon], 16);
        sPRef.current = { lat, lon };
        setStartLabel(title);
        updatePins();
        setMode("goal");
        setStatus(`「${title}」を出発地に設定しました。目的地をタップしてください。`);
      } else {
        setStatus("場所が見つかりませんでした。");
      }
    } catch {
      setStatus("検索中にエラーが発生しました。");
    } finally {
      setSearching(false);
    }
  };

  /* --- ルート検索 (route.js の Overpass + 水たまり回避 + OSRMフォールバック) --- */
  const handleSearchRoute = async () => {
    if (!sPRef.current || !gPRef.current) {
      setStatus("出発地と目的地を指定してください。");
      return;
    }
    if (!window.RouteModule) {
      setStatus("route.js が読み込まれていません。public/route.js を確認してください。");
      return;
    }
    const start = { lat: sPRef.current.lat, lng: sPRef.current.lon };
    const end = { lat: gPRef.current.lat, lng: gPRef.current.lon };
    const fmt = (d: number) => (d >= 1000 ? `${(d / 1000).toFixed(2)} km` : `${Math.round(d)} m`);

    setStatus("Overpass API から道路データを取得し、水たまり回避ルートを計算中...");
    try {
      const b = window.RouteModule.paddedBounds(start, end);
      const { data: pData, error } = await sb
        .from("puddles")
        .select("lat, lon")
        .gte("lat", b.south).lte("lat", b.north)
        .gte("lon", b.west).lte("lon", b.east)
        .limit(5000);
      if (error) throw error;
      const puddles = (pData || []).map((r) => ({ lat: +r.lat, lng: +r.lon }));

      const r = await window.RouteModule.findRoutes(start, end, puddles);
      const shortCoords = r.normal.latlngs;
      const avoidCoords = r.avoid ? r.avoid.latlngs : shortCoords;
      const avoidDist = r.avoid ? r.avoid.distance : r.normal.distance;
      setResults({
        shortText: fmt(r.normal.distance),
        avoidText: fmt(avoidDist),
        shortMin: Math.max(1, Math.round(r.normal.distance / 80)),
        avoidMin: Math.max(1, Math.round(avoidDist / 80)),
        shortCoords,
        avoidCoords,
        usedFallback: false,
      });
      setSelectedRoute("avoid");
      setStatus(`計算完了（周辺の水たまり ${puddles.length} 件を回避計算に反映しました）。`);
    } catch {
      setStatus("道路データの取得に失敗したため、OSRM簡易ルート検索に切り替えています...");
      try {
        const fb = await window.RouteModule.fallbackRoutes(start, end);
        setResults({
          shortText: fmt(fb.normal.distance),
          avoidText: fmt(fb.avoid.distance),
          shortMin: Math.max(1, Math.round(fb.normal.distance / 80)),
          avoidMin: Math.max(1, Math.round(fb.avoid.distance / 80)),
          shortCoords: fb.normal.latlngs,
          avoidCoords: fb.avoid.latlngs,
          usedFallback: true,
        });
        setSelectedRoute("avoid");
        setStatus("※OSRMの簡易ルートを表示しています（水たまり回避は未反映）。");
      } catch {
        setStatus("ルート検索に失敗しました。時間をおいて再度お試しください。");
      }
    }
  };

  /* --- 水たまり登録 & 報告 (Supabase) --- */
  const handleSubmitReport = async () => {
    if (!user || !tempReportLoc) return;
    setSubmittingReport(true);
    try {
      const { data: puddleId, error: regErr } = await sb.rpc("register_puddle", {
        p_lat: +tempReportLoc.lat.toFixed(6),
        p_lon: +tempReportLoc.lon.toFixed(6),
        p_source: "map",
      });
      if (regErr) throw regErr;

      const ws = reportWindSpeed.trim();
      const { error: repErr } = await sb.from("reports").insert({
        puddle_id: puddleId,
        weather: reportWeather,
        wind_speed: ws === "" ? null : Number(ws),
        wind_dir: reportWindDir || null,
        discomfort: reportDiscomfort,
      });
      if (repErr) throw repErr;

      setModalOpen(false);
      setTempReportLoc(null);
      await loadStatsAndRoads();
      setStatus("水はねをSupabaseに保存・報告しました。");
    } catch (e: unknown) {
      setStatus("保存に失敗しました: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSubmittingReport(false);
    }
  };

  /* --- ログイン / ログアウト --- */
  const handleLogin = async () => {
    setAuthMsg("ログイン中...");
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setAuthMsg("メールアドレスまたはパスワードを確認してください。");
    else {
      setPassword("");
      setAuthMsg("");
      setAuthModalOpen(false);
    }
  };

  const handleLogout = async () => {
    await sb.auth.signOut();
    setAuthModalOpen(false);
  };

  const handleSwapPoints = () => {
    if (!sPRef.current || !gPRef.current) return;
    [sPRef.current, gPRef.current] = [gPRef.current, sPRef.current];
    setStartLabel(goalLabel);
    setGoalLabel(startLabel);
    updatePins();
    setResults(null);
    routeLayerRef.current?.clearLayers();
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation || !mapRef.current) return;
    navigator.geolocation.getCurrentPosition((p) => {
      mapRef.current?.setView([p.coords.latitude, p.coords.longitude], 16);
    });
  };

  const arrowDeg = (wind.dir + 180) % 360;
  const arrowColor = window.WindModule ? window.WindModule.windColor(wind.speed) : "#0d8a8a";

  return (
    <div className="app-root">
      {/* 外部モジュール読み込み（public/ に配置） */}
      <Script src="/wind.js" strategy="afterInteractive" />
      <Script src="/route.js" strategy="afterInteractive" />

      <style>{`
        :root {
          --brand: #0d8a8a; --brand-hover: #0a7373; --brand-soft: #edf7f7;
          --surface: #fff; --muted: #f4f7f8; --border: #e5ebef;
          --text: #1f2933; --sub: #64748b; --route-active: #2f7cf6; --route-sub: #8c9ba5;
        }
        * { box-sizing: border-box; }
        body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: var(--text); }
        .app-root { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }
        .topbar { height: 58px; display: flex; align-items: center; justify-content: space-between; padding: 0 18px; border-bottom: 1px solid var(--border); background: #fff; z-index: 1200; }
        .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px; }
        .brand-mark { width: 28px; height: 28px; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; }
        .nav-tabs { display: flex; height: 100%; gap: 6px; }
        .nav-tab { border: none; background: transparent; color: var(--sub); font-size: 13px; font-weight: 600; padding: 0 12px; cursor: pointer; border-bottom: 2.5px solid transparent; }
        .nav-tab.active { color: var(--brand); border-bottom-color: var(--brand); }
        .top-actions { display: flex; align-items: center; gap: 8px; }
        .btn { padding: 8px 12px; font-size: 13px; font-weight: 600; border: 1px solid var(--border); border-radius: 10px; background: #fff; cursor: pointer; }
        .btn.primary { background: var(--brand); color: #fff; border-color: var(--brand); }
        .btn.active-mode { background: var(--brand-soft); color: var(--brand); border-color: var(--brand); }
        .report-cta { border: none; background: var(--brand); color: #fff; font-weight: 700; font-size: 13px; padding: 8px 14px; border-radius: 999px; cursor: pointer; }
        .workspace { flex: 1; min-height: 0; display: flex; }
        .sidebar { width: 356px; border-right: 1px solid var(--border); background: #fff; overflow-y: auto; z-index: 1000; padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; }
        .endpoint-box { background: var(--muted); border: 1px solid var(--border); border-radius: 14px; padding: 8px; display: flex; align-items: center; gap: 6px; }
        .endpoint-list { flex: 1; display: flex; flex-direction: column; gap: 4px; }
        .endpoint-row { border: none; background: transparent; text-align: left; padding: 8px; border-radius: 9px; cursor: pointer; display: flex; align-items: center; gap: 8px; }
        .endpoint-row.active { background: #fff; box-shadow: 0 0 0 1.5px var(--brand); }
        .dot-start { width: 10px; height: 10px; border-radius: 50%; background: var(--route-active); }
        .dot-goal { width: 12px; height: 12px; border-radius: 50%; border: 2.5px solid var(--brand); background: #fff; }
        .route-card { width: 100%; text-align: left; border: 1.5px solid var(--border); background: #fff; border-radius: 14px; padding: 12px 14px; cursor: pointer; }
        .route-card.selected { border-color: var(--brand); background: var(--brand-soft); }
        .info-callout { background: var(--muted); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; font-size: 12.5px; line-height: 1.5; }
        .card-section { background: var(--muted); border: 1px solid var(--border); border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
        .map-stage { flex: 1; position: relative; }
        #map { position: absolute; inset: 0; }
        .map-filter-light .leaflet-tile-pane { filter: saturate(0.45) brightness(1.06) contrast(0.93); }
        .map-top-right { position: absolute; top: 14px; right: 14px; z-index: 850; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
        .map-weather-pill { background: rgba(255,255,255,.94); border: 1px solid var(--border); border-radius: 12px; padding: 6px 10px; font-size: 12px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
        .map-bottom-right { position: absolute; right: 14px; bottom: 26px; z-index: 850; display: flex; flex-direction: column; gap: 8px; }
        .fab-btn { width: 40px; height: 40px; border-radius: 12px; border: 1px solid var(--border); background: #fff; cursor: pointer; font-weight: 700; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(15,23,42,.45); z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 16px; }
        .modal-card { background: #fff; padding: 20px; border-radius: 16px; width: 100%; max-width: 380px; display: flex; flex-direction: column; gap: 10px; }
        .modal-input { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 10px; font-size: 13.5px; }
        @media (max-width: 768px) {
          .workspace { flex-direction: column-reverse; }
          .sidebar { width: 100%; max-height: 46dvh; border-right: none; border-top: 1px solid var(--border); }
        }
      `}</style>

      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">💧</span>
          <span>水ハネ回避マップ</span>
        </div>
        <nav className="nav-tabs">
          <button className={`nav-tab ${activeTab === "map" && panelOpen ? "active" : ""}`} onClick={() => { setActiveTab("map"); setPanelOpen(true); }}>マップ</button>
          <button className={`nav-tab ${activeTab === "route" && panelOpen ? "active" : ""}`} onClick={() => { setActiveTab("route"); setPanelOpen(true); }}>ルート検索</button>
          <button className={`nav-tab ${activeTab === "weather" && panelOpen ? "active" : ""}`} onClick={() => { setActiveTab("weather"); setPanelOpen(true); }}>気象</button>
        </nav>
        <div className="top-actions">
          <button className="btn" onClick={() => setAuthModalOpen(true)}>
            {user ? user.email?.split("@")[0] : "ログイン"}
          </button>
          <button className="report-cta" onClick={() => { setMode("report"); setStatus("地図上の水ハネ箇所をタップしてください。"); }}>
            ＋ 報告
          </button>
        </div>
      </header>

      <div className="workspace">
        {panelOpen && (
          <aside className="sidebar">
            {activeTab === "route" && (
              <>
                <div className="endpoint-box">
                  <div className="endpoint-list">
                    <button className={`endpoint-row ${mode === "start" ? "active" : ""}`} onClick={() => setMode("start")}>
                      <span className="dot-start" />
                      <div><div style={{ fontSize: 11, color: "var(--sub)" }}>出発地</div><b>{hasStart ? startLabel : "地図をタップまたは検索"}</b></div>
                    </button>
                    <button className={`endpoint-row ${mode === "goal" ? "active" : ""}`} onClick={() => setMode("goal")}>
                      <span className="dot-goal" />
                      <div><div style={{ fontSize: 11, color: "var(--sub)" }}>目的地</div><b>{hasGoal ? goalLabel : "地図をタップして設定"}</b></div>
                    </button>
                  </div>
                  <button className="btn" onClick={handleSwapPoints}>⇅</button>
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  <input className="modal-input" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleSearch()} placeholder="出発地を検索（例: 東京駅）" />
                  <button className="btn" onClick={handleSearch} disabled={searching}>{searching ? "..." : "検索"}</button>
                </div>

                <button className="btn primary" onClick={handleSearchRoute}>回避ルートを検索</button>

                {results && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <button className={`route-card ${selectedRoute === "avoid" ? "selected" : ""}`} onClick={() => setSelectedRoute("avoid")}>
                      <div style={{ fontWeight: 700 }}>{results.usedFallback ? "OSRM代替ルート" : "水はね回避ルート"}</div>
                      <div style={{ fontSize: 20, fontWeight: 800 }}>{results.avoidMin}分 <span style={{ fontSize: 13, color: "var(--sub)" }}>({results.avoidText})</span></div>
                    </button>
                    <button className={`route-card ${selectedRoute === "short" ? "selected" : ""}`} onClick={() => setSelectedRoute("short")}>
                      <div style={{ fontWeight: 700 }}>通常（最短）ルート</div>
                      <div style={{ fontSize: 20, fontWeight: 800 }}>{results.shortMin}分 <span style={{ fontSize: 13, color: "var(--sub)" }}>({results.shortText})</span></div>
                    </button>
                  </div>
                )}

                <div className="info-callout">{status}</div>
              </>
            )}

            {activeTab === "map" && (
              <>
                <div className="card-section">
                  <b style={{ fontSize: 13 }}>水たまりの表示方法</b>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    {(["auto", "pin", "circle", "road"] as const).map((dm) => (
                      <button
                        key={dm}
                        className={`btn ${displayMode === dm ? "active-mode" : ""}`}
                        onClick={() => setDisplayMode(dm)}
                      >
                        {dm === "auto" ? "自動" : dm === "pin" ? "ピン" : dm === "circle" ? "円形範囲" : "道路の色分け"}
                      </button>
                    ))}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--sub)" }}>{badgeText}</div>
                </div>

                <div className="card-section">
                  <b style={{ fontSize: 13 }}>地図タップの動作</b>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    <button className={`btn ${mode === "start" ? "active-mode" : ""}`} onClick={() => setMode("start")}>出発地</button>
                    <button className={`btn ${mode === "goal" ? "active-mode" : ""}`} onClick={() => setMode("goal")}>目的地</button>
                    <button className={`btn ${mode === "report" ? "active-mode" : ""}`} onClick={() => setMode("report")}>報告</button>
                  </div>
                </div>

                <div className="card-section">
                  <b style={{ fontSize: 13 }}>地図スタイル</b>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className={`btn ${mapStyle === "light" ? "active-mode" : ""}`} style={{ flex: 1 }} onClick={() => setMapStyle("light")}>淡色風</button>
                    <button className={`btn ${mapStyle === "std" ? "active-mode" : ""}`} style={{ flex: 1 }} onClick={() => setMapStyle("std")}>標準</button>
                  </div>
                </div>
              </>
            )}

            {activeTab === "weather" && (
              <>
                <div className="card-section">
                  <b style={{ fontSize: 13 }}>降水量（アメダス）</b>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>{rain} mm/h</span>
                    <button className="btn primary" onClick={handleGetRain}>雨量を取得</button>
                  </div>
                </div>
                <div className="card-section">
                  <b style={{ fontSize: 13 }}>風向・風速（wind.js）</b>
                  <div style={{ fontSize: 13 }}>
                    風速: <b>{wind.speed.toFixed(1)} m/s</b> / 風向き: <b>{wind.dirName}</b>
                  </div>
                  <button className="btn" onClick={handleGetWind}>風を取得</button>
                </div>
                <div className="card-section">
                  <button className={`btn ${radarActive ? "active-mode" : ""}`} onClick={handleToggleRadar}>
                    雨雲レーダー：{radarActive ? "オン" : "オフ"}
                  </button>
                </div>
              </>
            )}
          </aside>
        )}

        <main className={`map-stage ${mapStyle === "light" ? "map-filter-light" : ""}`}>
          <div id="map" ref={mapContainerRef} />
          <div className="map-top-right">
            <div className="map-weather-pill">
              <span style={{ display: "inline-block", transform: `rotate(${arrowDeg}deg)`, color: arrowColor }}>↑</span>
              <span>{rain}mm/h · {wind.speed.toFixed(1)}m/s</span>
            </div>
          </div>
          <div className="map-bottom-right">
            <button className="fab-btn" onClick={handleLocateMe} title="現在地">◎</button>
            <button className="fab-btn" onClick={() => mapRef.current?.zoomIn()}>+</button>
            <button className="fab-btn" onClick={() => mapRef.current?.zoomOut()}>−</button>
          </div>
        </main>
      </div>

      {/* ログインモーダル */}
      {authModalOpen && (
        <div className="modal-overlay" onClick={() => setAuthModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>ログイン</h3>
            {user ? (
              <>
                <p style={{ margin: 0, fontSize: 13 }}>ログイン中: <b>{user.email}</b></p>
                <button className="btn" onClick={handleLogout}>ログアウト</button>
              </>
            ) : (
              <>
                <input className="modal-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="メールアドレス" />
                <input className="modal-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="パスワード" />
                <button className="btn primary" onClick={handleLogin}>ログイン</button>
                {authMsg && <div style={{ fontSize: 12, color: "#c0392b" }}>{authMsg}</div>}
              </>
            )}
            <button className="btn" onClick={() => setAuthModalOpen(false)}>閉じる</button>
          </div>
        </div>
      )}

      {/* 報告モーダル */}
      {modalOpen && (
        <div className="modal-overlay">
          <div className="modal-card">
            <h3 style={{ margin: 0 }}>水はねを報告する</h3>
            <label style={{ fontSize: 12 }}>天気
              <select className="modal-input" value={reportWeather} onChange={(e) => setReportWeather(e.target.value)}>
                {["晴れ", "曇り", "小雨", "雨", "強い雨"].map((w) => <option key={w}>{w}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12 }}>風速 (m/s)
              <input className="modal-input" type="number" step="0.1" value={reportWindSpeed} onChange={(e) => setReportWindSpeed(e.target.value)} />
            </label>
            <label style={{ fontSize: 12 }}>風向き（吹いてくる方向）
              <select className="modal-input" value={reportWindDir} onChange={(e) => setReportWindDir(e.target.value)}>
                <option value="">わからない</option>
                {DIR8.map((d) => <option key={d}>{d}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12 }}>不快感（1＝少し、5＝とても）
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} className={`btn ${reportDiscomfort === n ? "primary" : ""}`} style={{ flex: 1 }} onClick={() => setReportDiscomfort(n)}>{n}</button>
                ))}
              </div>
            </label>
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => setModalOpen(false)}>キャンセル</button>
              <button className="btn primary" style={{ flex: 1 }} disabled={submittingReport} onClick={handleSubmitReport}>
                {submittingReport ? "送信中..." : "報告する"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
