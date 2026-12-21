export let LINES = {};
export const STATIONS = {};
export let STATION_IDS = [];

export const PLAYER_COLORS = [
  { hex: '#2563eb', num: 0x2563eb, label: '青' },
  { hex: '#dc2626', num: 0xdc2626, label: '赤' },
  { hex: '#059669', num: 0x059669, label: '緑' },
  { hex: '#d97706', num: 0xd97706, label: '黄' }
];

export const CARD_DEFS = {
  express:       { name: '急行カード',     desc: 'サイコロを2個振る（2〜12）',       type: 'DICE_2' },
  limited:       { name: '特急カード',     desc: 'サイコロを3個振る（3〜18）',       type: 'DICE_3' },
  uturn:         { name: 'Uターンカード',  desc: '直前の駅へ逆戻りできるようになる', type: 'UTURN' },
  warp_yamanote: { name: '山手線ワープ',   desc: 'JR山手線のどこかの駅へ飛ぶ',       type: 'LINE_WARP', linePrefix: 'jr_yamanote' },
  warp_chuo:     { name: '中央線ワープ',   desc: 'JR中央線のどこかの駅へ飛ぶ',       type: 'LINE_WARP', linePrefix: 'jr_chuo' },
  warp_keio:     { name: '京王線ワープ',   desc: '京王電鉄のどこかの駅へ飛ぶ',       type: 'LINE_WARP', linePrefix: 'keio_' },
  warp_odakyu:   { name: '小田急線ワープ', desc: '小田急電鉄のどこかの駅へ飛ぶ',     type: 'LINE_WARP', linePrefix: 'odakyu_' },
  warp_keikyu:   { name: '京急線ワープ',   desc: '京急電鉄のどこかの駅へ飛ぶ',       type: 'LINE_WARP', linePrefix: 'keikyu_' }
};

const LOCAL_SHOP_POOL = [
  { name: '日高屋 駅前店',         price: 1200, rate: 0.35 },
  { name: 'ドトールコーヒー',       price: 1400, rate: 0.35 },
  { name: '名代 富士そば',         price: 1100, rate: 0.38 },
  { name: 'マツモトキヨシ',         price: 1800, rate: 0.32 },
  { name: '老舗の街中華',           price: 1300, rate: 0.36 },
  { name: '商店街の和菓子処',       price: 1500, rate: 0.34 }
];

const LOCAL_MARKET_POOL = [
  { name: '東急ストア',             price: 2600, rate: 0.30 },
  { name: 'サミットストア',         price: 2500, rate: 0.30 },
  { name: 'ライフ 駅前店',          price: 2400, rate: 0.30 },
  { name: 'オーケーストア',         price: 2800, rate: 0.32 },
  { name: '京王ストア / Odakyu OX', price: 2700, rate: 0.30 },
  { name: 'コメダ珈琲店',           price: 2200, rate: 0.32 }
];

const LOCAL_LANDMARK_POOL = [
  { name: '駅前タワーレジデンス',   price: 4800, rate: 0.25 },
  { name: '駅ビルショッピングモール', price: 5200, rate: 0.26 },
  { name: '都市型フィットネスジム', price: 3800, rate: 0.28 },
  { name: '大型医療モールビル',     price: 4500, rate: 0.25 },
  { name: '駅前シネマコンプレックス', price: 5000, rate: 0.27 }
];

function hashStationId(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  return h;
}

function relaxStationPositions(stationsMap, ids) {
  const SCALE = 1.35;
  const MIN_DIST = 1.55;
  const ITERATIONS = 90;

  ids.forEach(id => {
    stationsMap[id].x *= SCALE;
    stationsMap[id].z *= SCALE;
  });

  for (let iter = 0; iter < ITERATIONS; iter++) {
    const disp = {};
    ids.forEach(id => { disp[id] = { dx: 0, dz: 0 }; });

    for (let i = 0; i < ids.length; i++) {
      const a = stationsMap[ids[i]];
      for (let j = i + 1; j < ids.length; j++) {
        const b = stationsMap[ids[j]];
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dz);
        if (dist < 0.001) {
          dx = 0.01;
          dz = 0.01;
          dist = 0.014;
        }
        if (dist < MIN_DIST) {
          const push = (MIN_DIST - dist) * 0.45;
          const nx = dx / dist;
          const nz = dz / dist;
          disp[a.id].dx -= nx * push;
          disp[a.id].dz -= nz * push;
          disp[b.id].dx += nx * push;
          disp[b.id].dz += nz * push;
        }
      }
    }

    ids.forEach(id => {
      const a = stationsMap[id];
      a.neighbors.forEach(nid => {
        const b = stationsMap[nid];
        if (!b) return;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 3.2) {
          const pull = (dist - 3.2) * 0.06;
          disp[id].dx += (dx / dist) * pull;
          disp[id].dz += (dz / dist) * pull;
        }
      });
    });

    ids.forEach(id => {
      stationsMap[id].x += disp[id].dx;
      stationsMap[id].z += disp[id].dz;
    });
  }
}

export async function loadMasterData() {
  const [linesRes, stationsRes] = await Promise.all([
    fetch('./data/lines.json'),
    fetch('./data/stations.json')
  ]);
  LINES = await linesRes.json();
  const rawStations = await stationsRes.json();

  // 全駅の neighbors を自動で双方向（相互通行）に揃える
  STATION_IDS.forEach(id => {
    STATIONS[id].neighbors.forEach(nid => {
      if (STATIONS[nid] && !STATIONS[nid].neighbors.includes(id)) {
        STATIONS[nid].neighbors.push(id);
      }
    });
  });

  rawStations.forEach(s => {
    const h = hashStationId(s.id);
    const fallbackProps = [
      { ...LOCAL_SHOP_POOL[h % LOCAL_SHOP_POOL.length], owner: null },
      { ...LOCAL_MARKET_POOL[(h >>> 2) % LOCAL_MARKET_POOL.length], owner: null },
      { ...LOCAL_LANDMARK_POOL[(h >>> 4) % LOCAL_LANDMARK_POOL.length], owner: null }
    ];

    // 固有物件が設定されている場合はそれを優先し、3件に満たない分は補完して全駅3物件に統一
    const customList = Array.isArray(s.props) ? s.props.map(p => ({ ...p, owner: null })) : [];
    const generatedProps = [...customList];
    let fbIdx = 0;
    while (generatedProps.length < 3 && fbIdx < fallbackProps.length) {
      const candidate = fallbackProps[fbIdx++];
      if (!generatedProps.some(p => p.name === candidate.name)) {
        generatedProps.push(candidate);
      }
    }

    STATIONS[s.id] = { ...s, properties: generatedProps };
  });
  STATION_IDS = Object.keys(STATIONS);

  relaxStationPositions(STATIONS, STATION_IDS);
}

export function getShortestDistances(startId) {
  const dist = { [startId]: 0 };
  const queue = [startId];
  while (queue.length > 0) {
    const curr = queue.shift();
    for (const next of STATIONS[curr].neighbors) {
      if (dist[next] === undefined) {
        dist[next] = dist[curr] + 1;
        queue.push(next);
      }
    }
  }
  return dist;
}