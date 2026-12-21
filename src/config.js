export let LINES = {};
export const STATIONS = {};
export let STATION_IDS = [];

export const INITIAL_MONEY = 25000;
export const BASE_GOAL_BONUS = 15000;

export const PLAYER_COLORS = [
  { hex: '#2563eb', num: 0x2563eb, label: '青' },
  { hex: '#dc2626', num: 0xdc2626, label: '赤' },
  { hex: '#059669', num: 0x059669, label: '緑' },
  { hex: '#d97706', num: 0xd97706, label: '黄' }
];

export const CARD_DEFS = {
  express:         { name: '急行カード',       desc: 'サイコロを2個振る（2〜12）',                       type: 'DICE_2' },
  limited:         { name: '特急カード',       desc: 'サイコロを3個振る（3〜18）',                       type: 'DICE_3' },
  exact_move:      { name: '1〜6指定カード',   desc: '1〜6の好きなマス数を選んで進める（雪も無視）',     type: 'PICK_DICE' },
  uturn:           { name: 'Uターンカード',    desc: '直前の駅へ逆戻りできるようになる',                 type: 'UTURN' },
  disaster_shield: { name: '振替・防災カード', desc: '天災の減速・運休・修繕費を1回自動で無効化する',    type: 'PASSIVE_SHIELD' },
  warp_yamanote:   { name: '山手線ワープ',     desc: 'JR山手線のどこかの駅へ飛ぶ',                       type: 'LINE_WARP', linePrefix: 'jr_yamanote' },
  warp_chuo:       { name: '中央線ワープ',     desc: 'JR中央線のどこかの駅へ飛ぶ',                       type: 'LINE_WARP', linePrefix: 'jr_chuo' },
  warp_keio:       { name: '京王線ワープ',     desc: '京王電鉄のどこかの駅へ飛ぶ',                       type: 'LINE_WARP', linePrefix: 'keio_' },
  warp_odakyu:     { name: '小田急線ワープ',   desc: '小田急電鉄のどこかの駅へ飛ぶ',                     type: 'LINE_WARP', linePrefix: 'odakyu_' },
  warp_keikyu:     { name: '京急線ワープ',     desc: '京急電鉄のどこかの駅へ飛ぶ',                       type: 'LINE_WARP', linePrefix: 'keikyu_' }
};

export const SEASON_THEMES = {
  spring: { key: 'spring', label: '🌸春', sky: 0xbae6fd, ground: 0xbbf7d0, plate: 0xe2e8f0, bodyBg: '#bae6fd' },
  summer: { key: 'summer', label: '🌻夏', sky: 0x7dd3fc, ground: 0x86efac, plate: 0xe2e8f0, bodyBg: '#7dd3fc' },
  autumn: { key: 'autumn', label: '🍁秋', sky: 0xe0f2fe, ground: 0xfde68a, plate: 0xe7e5e4, bodyBg: '#e0f2fe' },
  winter: { key: 'winter', label: '⛄冬', sky: 0xcbd5e1, ground: 0xe2e8f0, plate: 0xf1f5f9, bodyBg: '#cbd5e1' }
};

export function formatCalendar(turn, maxTurns = 12) {
  const safeTurn = Math.max(1, turn || 1);
  const year = Math.floor((safeTurn - 1) / 12) + 1;
  const month = ((safeTurn - 1 + 3) % 12) + 1; // 4月スタート: 4,5,...,12,1,2,3
  let season = SEASON_THEMES.spring;
  if (month >= 7 && month <= 9) season = SEASON_THEMES.summer;
  else if (month >= 10 && month <= 12) season = SEASON_THEMES.autumn;
  else if (month >= 1 && month <= 3) season = SEASON_THEMES.winter;

  const durationLabel =
    maxTurns === 6 ? '半年' :
    maxTurns % 12 === 0 ? `${maxTurns / 12}年` : `${maxTurns}T`;

  return {
    year,
    month,
    season,
    durationLabel,
    shortText: `${year}年目 ${month}月 ${season.label}`
  };
}

export function isLastThreeTurns(turn, maxTurns) {
  return maxTurns > 0 && turn > 0 && (maxTurns - turn + 1) <= 3;
}

export function getGoalBonus(turn, maxTurns) {
  return isLastThreeTurns(turn, maxTurns) ? BASE_GOAL_BONUS * 2 : BASE_GOAL_BONUS;
}

export async function loadMasterData() {
  const [linesRes, stationsRes] = await Promise.all([
    fetch('./data/lines.json'),
    fetch('./data/stations.json')
  ]);
  LINES = await linesRes.json();
  const rawStations = await stationsRes.json();

  rawStations.forEach(s => {
    const generatedProps = s.props ? s.props.map(p => ({ ...p, owner: null })) : [
      { name: `${s.name}駅前商店`, price: 1000, rate: 0.45, owner: null },
      { name: `${s.name}駅前スーパー`, price: 1400, rate: 0.44, owner: null },
      { name: `${s.name}駅前レジデンス`, price: 1800, rate: 0.42, owner: null }
    ];
    STATIONS[s.id] = {
      ...s,
      lines: Array.isArray(s.lines) ? [...s.lines] : [],
      neighbors: Array.isArray(s.neighbors) ? [...s.neighbors] : [],
      properties: generatedProps
    };
  });
  STATION_IDS = Object.keys(STATIONS);

  // 再発防止：全駅の neighbors を自動で双方向（相互通行）に補完
  STATION_IDS.forEach(id => {
    STATIONS[id].neighbors.forEach(nid => {
      if (STATIONS[nid] && !STATIONS[nid].neighbors.includes(id)) {
        STATIONS[nid].neighbors.push(id);
      }
    });
  });
}

export function getStationTotalPrice(st) {
  if (!st || !Array.isArray(st.properties)) return 0;
  return st.properties.reduce((sum, pr) => sum + (pr.price || 0), 0);
}

export function getShortestDistances(startId) {
  if (!startId || !STATIONS[startId]) return {};
  const dist = { [startId]: 0 };
  const queue = [startId];
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    for (const next of STATIONS[curr].neighbors) {
      if (STATIONS[next] && dist[next] === undefined) {
        dist[next] = dist[curr] + 1;
        queue.push(next);
      }
    }
  }
  return dist;
}
