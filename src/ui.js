import * as THREE from 'three';
import { STATIONS, STATION_IDS, PLAYER_COLORS, getShortestDistances, formatCalendar, isLastThreeTurns, getGoalBonus } from './config.js';
import { game, calcPlayerAssets } from './state.js';
import { camera, camTarget, camZoom, stationLabels, panCameraToStation } from './scene3d.js';
import { netManager } from './network.js';

const actionLogs = [];
const moneyDeltas = {};
let activeBannerCloser = null;
let activeCutinCtrl = null;

// ラベル描画負荷削減用キャッシュ
let cachedDestId = null;
let cachedDestDists = null;
let lastLabelStateKey = '';
let lastSortKey = '';
let sortedLabelItems = [];
const labelCache = {};
let compassVisibleCache = false;
let compassTextCache = '';
let compassPosCache = '';

function getCachedDestDists(destId) {
  if (!destId || !STATIONS[destId]) return null;
  if (cachedDestId !== destId) {
    cachedDestId = destId;
    cachedDestDists = getShortestDistances(destId);
  }
  return cachedDestDists;
}

export function invalidateLabelCache() {
  lastLabelStateKey = '';
  lastSortKey = '';
}

export function setStatus(text, recordLog = true) {
  const el = document.getElementById('status-msg');
  if (el && el.textContent !== text) el.textContent = text;
  if (recordLog && text) {
    const cal = formatCalendar(game.turn, game.maxTurns);
    actionLogs.unshift(`[${cal.year}年${cal.month}月] ${text}`);
    if (actionLogs.length > 12) actionLogs.pop();
  }
}

export function openLogModal() {
  const list = document.getElementById('log-list');
  list.innerHTML = '';
  if (actionLogs.length === 0) {
    list.innerHTML = '<div style="text-align:center; color:#64748b;">まだ履歴がありません</div>';
  } else {
    actionLogs.forEach(line => {
      const div = document.createElement('div');
      div.style.cssText = 'background:#f8fafc; padding:8px 10px; border-radius:8px; border:1px solid #e2e8f0;';
      div.textContent = line;
      list.appendChild(div);
    });
  }
  document.getElementById('log-modal').classList.remove('hidden');
}

export function notifyMoneyChange(playerIdx, delta) {
  if (!delta) return;
  if (moneyDeltas[playerIdx]?.timer) clearTimeout(moneyDeltas[playerIdx].timer);
  moneyDeltas[playerIdx] = {
    amount: delta,
    timer: setTimeout(() => {
      delete moneyDeltas[playerIdx];
      updateHUD();
    }, 3200)
  };
  updateHUD();
}

export function updateActionGuide() {
  const guideEl = document.getElementById('action-guide');
  const currP = game.players[game.currentPlayerIdx];
  if (!currP || game.phase === 'LOBBY' || game.phase === 'INTRO') {
    guideEl.classList.add('hidden');
    return;
  }

  if (!netManager.isMyControllableTurn()) {
    guideEl.textContent = `⏳ ${currP.name} の操作中...`;
    guideEl.classList.remove('hidden');
    return;
  }

  if (game.phase === 'IDLE') {
    guideEl.textContent = '👉 「🎲 サイコロ」または「🃏 カード」を選んで進もう！';
    guideEl.classList.remove('hidden');
  } else if (game.phase === 'DICE_SHUFFLE') {
    guideEl.textContent = '👉 画面のどこかをタップしてサイコロを転がそう！';
    guideEl.classList.remove('hidden');
  } else if (game.phase === 'SELECT_BRANCH') {
    guideEl.textContent = '👉 緑色に光っている駅をタップして進む方向を選ぼう！';
    guideEl.classList.remove('hidden');
  } else {
    guideEl.classList.add('hidden');
  }
}

export function updateWorldStatusBar() {
  const bar = document.getElementById('world-status-bar');
  if (!bar) return;
  const pills = [];
  if (game.phase !== 'LOBBY' && isLastThreeTurns(game.turn, game.maxTurns)) {
    const bonus = getGoalBonus(game.turn, game.maxTurns);
    pills.push(`<span class="ws-pill fever">🔥 ラストスパート！ゴール ${bonus.toLocaleString()}万</span>`);
  }
  if (game.activeBoom) {
    pills.push(`<span class="ws-pill boom">${game.activeBoom.title}（残${game.activeBoom.turnsLeft}T）</span>`);
  }
  if (game.activeDisaster) {
    pills.push(`<span class="ws-pill disaster">${game.activeDisaster.title}（残${game.activeDisaster.turnsLeft}T）</span>`);
  }
  if (pills.length === 0) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
  } else {
    bar.classList.remove('hidden');
    bar.innerHTML = pills.join('');
  }
}

export function updateHUD() {
  const cal = formatCalendar(game.turn, game.maxTurns);
  document.getElementById('turn-display').textContent = `${cal.year}年${cal.month}月 ${cal.season.label} (${game.turn}/${game.maxTurns})`;
  const currP = game.players[game.currentPlayerIdx];
  const destDists = getCachedDestDists(game.destId);
  const distToDest = (currP && destDists) ? (destDists[currP.stationId] ?? '?') : '?';
  const destName = STATIONS[game.destId]?.name || '抽選中...';
  document.getElementById('dest-display').textContent = `🎯 目的地: ${destName}${destDists ? ` (残${distToDest}マス)` : ''}`;

  updateWorldStatusBar();

  const grid = document.getElementById('players-grid');
  grid.innerHTML = '';
  game.players.forEach((p, idx) => {
    const isActive = idx === game.currentPlayerIdx && game.phase !== 'INTRO' && game.phase !== 'LOBBY';
    const hasDevil = idx === game.devilOwnerIdx;
    const stName = STATIONS[p.stationId]?.name || '新宿';
    const pDist = destDists ? (destDists[p.stationId] ?? null) : null;

    let distText = '🎯 抽選中...';
    let distStyle = '';
    if (pDist === 0) {
      distText = '🏁 ゴール到着！';
      distStyle = 'color:#dc2626; font-weight:900;';
    } else if (pDist !== null) {
      distText = `🎯 あと ${pDist}マス`;
      if (pDist <= 6) distStyle = 'color:#dc2626; font-weight:900;';
      else if (pDist <= 12) distStyle = 'color:#d97706; font-weight:900;';
    }

    const deltaObj = moneyDeltas[idx];
    const deltaHtml = deltaObj
      ? `<span class="delta-pill ${deltaObj.amount > 0 ? 'plus' : 'minus'}">${deltaObj.amount > 0 ? '+' : ''}${deltaObj.amount.toLocaleString()}万</span>`
      : '';

    const card = document.createElement('div');
    card.className = `p-card ${isActive ? 'active' : ''}`;
    card.style.borderLeftColor = PLAYER_COLORS[idx].hex;
    card.title = `現在: ${stName}（タップで移動）`;
    card.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      panCameraToStation(p.stationId, true);
    });
    card.addEventListener('click', (e) => e.stopPropagation());

    const moneyColor = p.money < 0 ? '#dc2626' : '#0f172a';
    card.innerHTML = `
      <div>
        <div class="p-name">${idx + 1}番手: ${p.name} ${hasDevil ? '😈' : ''}</div>
        <div class="p-sub" style="${distStyle}">${distText}</div>
      </div>
      <div style="text-align:right;">
        <div class="p-money" style="color:${moneyColor};">${p.money.toLocaleString()}万${deltaHtml}</div>
        <div class="p-total">総:${calcPlayerAssets(idx).toLocaleString()}万</div>
      </div>
    `;
    grid.appendChild(card);
  });

  const controls = document.getElementById('turn-controls');
  if (currP) {
    document.getElementById('btn-cards').textContent = `🃏 カード (${currP.cards.length})`;
  }
  if (netManager.isMyControllableTurn() && game.phase === 'IDLE') {
    controls.style.opacity = '1';
    controls.style.pointerEvents = 'auto';
  } else {
    controls.style.opacity = '0.45';
    controls.style.pointerEvents = 'none';
  }

  updateActionGuide();
}

export function showAutoBanner(theme, title, desc, durationMs = 2500) {
  if (activeBannerCloser) activeBannerCloser();
  return new Promise(resolve => {
    const banner = document.getElementById('event-banner');
    document.getElementById('eb-title').textContent = title;
    document.getElementById('eb-desc').textContent = desc;
    banner.className = theme;

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (activeBannerCloser === done) activeBannerCloser = null;
      clearTimeout(timer);
      banner.removeEventListener('pointerdown', onTap);
      banner.classList.add('hidden');
      resolve();
    };
    activeBannerCloser = done;

    const onTap = (e) => {
      e.stopPropagation();
      done();
    };

    const timer = setTimeout(done, durationMs);
    banner.addEventListener('pointerdown', onTap);
  });
}

export function closeCutinBySyncId(syncId) {
  if (activeCutinCtrl && (!syncId || activeCutinCtrl.syncId === syncId)) {
    activeCutinCtrl.forceClose();
  }
}

export function showCutin(sub, main, desc, timeoutSec = 8, syncId = null, waitForAll = false) {
  if (activeCutinCtrl) activeCutinCtrl.forceClose();

  return new Promise(resolve => {
    const overlay = document.getElementById('cutin-overlay');
    const hintEl = document.getElementById('cutin-tap-hint');
    document.getElementById('cutin-sub').textContent = sub;
    document.getElementById('cutin-main').textContent = main;
    document.getElementById('cutin-desc').textContent = desc;

    let remain = timeoutSec;
    let tapped = false;
    let finished = false;

    const updateHint = () => {
      if (tapped && waitForAll) {
        hintEl.textContent = `✅ 確認済み！他のプレイヤーを待っています…（あと ${remain} 秒）`;
      } else {
        hintEl.textContent = `▼ タップして次へ（あと ${remain} 秒）`;
      }
    };

    hintEl.style.display = 'block';
    updateHint();
    overlay.classList.remove('hidden');

    const closeNow = () => {
      if (finished) return;
      finished = true;
      if (activeCutinCtrl && activeCutinCtrl.syncId === syncId) activeCutinCtrl = null;
      clearInterval(secTimer);
      overlay.removeEventListener('pointerdown', onTap);
      overlay.classList.add('hidden');
      resolve();
    };

    const onTap = (e) => {
      e.stopPropagation();
      if (tapped) return;
      tapped = true;
      if (syncId) netManager.sendCutinAck(syncId);
      if (waitForAll) {
        updateHint();
      } else {
        closeNow();
      }
    };

    activeCutinCtrl = { syncId, forceClose: closeNow };

    const secTimer = setInterval(() => {
      remain--;
      if (remain <= 0) {
        if (syncId && !tapped) netManager.sendCutinAck(syncId);
        closeNow();
      } else {
        updateHint();
      }
    }, 1000);

    overlay.addEventListener('pointerdown', onTap);
  });
}

export function animateTurnOrderRoulette(orderedNames, syncId = null, waitForAll = false) {
  return new Promise(resolve => {
    const overlay = document.getElementById('cutin-overlay');
    const subEl = document.getElementById('cutin-sub');
    const mainEl = document.getElementById('cutin-main');
    const descEl = document.getElementById('cutin-desc');
    const hintEl = document.getElementById('cutin-tap-hint');

    subEl.textContent = 'TURN ORDER';
    descEl.textContent = 'プレイ順番を抽選中...';
    hintEl.style.display = 'none';
    overlay.classList.remove('hidden');

    let ticks = 0;
    const timer = setInterval(async () => {
      const tempOrder = [...orderedNames].sort(() => Math.random() - 0.5);
      mainEl.textContent = `1番手：${tempOrder[0]}`;
      descEl.textContent = tempOrder.map((n, i) => `${i + 1}番：${n}`).join(' → ');
      ticks++;

      if (ticks >= 14) {
        clearInterval(timer);
        updateHUD();
        const orderSummary = orderedNames.map((n, i) => `${i + 1}番手：${n}`).join('\n');
        setStatus(`🎲 プレイ順決定：${orderedNames.map((n, i) => `${i + 1}.${n}`).join(' / ')}`);
        await showCutin(
          'TURN ORDER DECIDED!!',
          '🎲 プレイ順が決定しました！',
          orderSummary,
          8,
          syncId,
          waitForAll
        );
        resolve();
      }
    }, 80);
  });
}

export function pickNextDestinationId() {
  const refPlayer = game.players[Math.floor(Math.random() * game.players.length)];
  const dists = getShortestDistances(refPlayer ? refPlayer.stationId : 'shinjuku');
  const occupiedIds = new Set(game.players.map(pl => pl.stationId));

  let candidates = STATION_IDS.filter(id =>
    id !== game.destId &&
    !occupiedIds.has(id) &&
    dists[id] >= 8 &&
    dists[id] <= 18
  );
  if (candidates.length === 0) {
    candidates = STATION_IDS.filter(id => id !== game.destId && !occupiedIds.has(id));
  }
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function animateDestinationRoulette(chosenId, isFirst = false, syncId = null, waitForAll = false) {
  return new Promise(resolve => {
    const overlay = document.getElementById('cutin-overlay');
    const subEl = document.getElementById('cutin-sub');
    const mainEl = document.getElementById('cutin-main');
    const descEl = document.getElementById('cutin-desc');
    const hintEl = document.getElementById('cutin-tap-hint');

    subEl.textContent = isFirst ? 'FIRST DESTINATION' : 'NEXT DESTINATION';
    descEl.textContent = '目的地を抽選中...';
    hintEl.style.display = 'none';
    overlay.classList.remove('hidden');

    let ticks = 0;
    const timer = setInterval(async () => {
      const randId = STATION_IDS[Math.floor(Math.random() * STATION_IDS.length)];
      mainEl.textContent = `🚃 ${STATIONS[randId].name}駅`;
      ticks++;
      if (ticks >= 14) {
        clearInterval(timer);
        game.destId = chosenId;
        panCameraToStation(chosenId, true);
        updateHUD();
        setStatus(`🎯 新しい目的地は「${STATIONS[chosenId].name}駅」に決定！`);
        await showCutin(
          isFirst ? 'FIRST DESTINATION' : 'NEXT DESTINATION',
          `🎯 ${STATIONS[chosenId].name}駅 に決定！`,
          `出目ピッタリで到着するとボーナス ${getGoalBonus(game.turn, game.maxTurns).toLocaleString()}万円！`,
          8,
          syncId,
          waitForAll
        );
        resolve();
      }
    }, 80);
  });
}

const tempVec = new THREE.Vector3();
const compassEl = document.getElementById('dest-compass');
const OFFSETS_MOBILE = [
  { dx: 0,  dy: -8 },
  { dx: 0,  dy: 26 },
  { dx: 36, dy: 8 },
  { dx: -36, dy: 8 }
];
const OFFSETS_DESKTOP = [
  { dx: 0,  dy: -10 },
  { dx: 0,  dy: 36 },
  { dx: 52, dy: 10 },
  { dx: -52, dy: 10 }
];

function hideLabel(id, label) {
  const cache = labelCache[id];
  if (!cache || cache.visible !== false) {
    label.style.display = 'none';
    labelCache[id] = { visible: false };
  }
}

export function updateLabelsAndCompass(force = false) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const myTurn = netManager.isMyControllableTurn();
  const occupiedStr = game.players.map(p => p.stationId).join(',');
  const candStr = game.candidateStations.join(',');

  // カメラ位置・ズーム・ゲーム状態が完全に同じなら212駅のDOM更新を丸ごとスキップ（発熱対策）
  const stateKey = `${camTarget.x.toFixed(2)}|${camTarget.z.toFixed(2)}|${camZoom.toFixed(2)}|${w}x${h}|${game.destId}|${game.phase}|${occupiedStr}|${candStr}|${myTurn ? 1 : 0}`;
  if (!force && stateKey === lastLabelStateKey) return;
  lastLabelStateKey = stateKey;

  const isDesktop = w >= 768;
  const charW = isDesktop ? 15 : 11;
  const padW = isDesktop ? 22 : 14;
  const estH = isDesktop ? 28 : 21;
  const offsets = isDesktop ? OFFSETS_DESKTOP : OFFSETS_MOBILE;
  const zoomHideNonS = isDesktop ? 2.35 : 2.0;
  const zoomHideB = isDesktop ? 1.55 : 1.35;

  const sortKey = `${game.destId}|${occupiedStr}|${candStr}`;
  if (sortKey !== lastSortKey || sortedLabelItems.length === 0) {
    lastSortKey = sortKey;
    const occupiedSet = new Set(game.players.map(p => p.stationId));
    const candSet = new Set(game.candidateStations);
    sortedLabelItems = STATION_IDS.map(id => {
      const s = STATIONS[id];
      const isDest = id === game.destId;
      const isCand = candSet.has(id);
      const isOccupied = occupiedSet.has(id);
      let priority = s.rank === 'S' ? 30 : s.rank === 'A' ? 20 : 10;
      if (isOccupied) priority += 40;
      if (isDest) priority += 80;
      if (isCand) priority += 100;
      return { id, s, isDest, isCand, isOccupied, priority };
    }).sort((a, b) => b.priority - a.priority);
  }

  const destDists = game.candidateStations.length > 0 ? getCachedDestDists(game.destId) : null;
  const placedRects = [];

  for (let i = 0; i < sortedLabelItems.length; i++) {
    const { id, s, isDest, isCand, isOccupied } = sortedLabelItems[i];
    const label = stationLabels[id];
    if (!label) continue;

    if (camZoom > zoomHideNonS && s.rank !== 'S' && !isDest && !isCand && !isOccupied) {
      hideLabel(id, label);
      continue;
    }
    if (camZoom > zoomHideB && s.rank === 'B' && !isDest && !isCand && !isOccupied) {
      hideLabel(id, label);
      continue;
    }

    tempVec.set(s.x, 0.35, s.z);
    tempVec.project(camera);
    const baseX = Math.round((tempVec.x * 0.5 + 0.5) * w);
    const baseY = Math.round((-tempVec.y * 0.5 + 0.5) * h);

    if (baseX < -100 || baseX > w + 100 || baseY < -60 || baseY > h + 60) {
      hideLabel(id, label);
      continue;
    }

    const showCand = isCand && myTurn;
    const text = showCand
      ? `${s.name} (残${destDists ? (destDists[id] ?? '?') : '?'})`
      : (isDest ? `🎯${s.name}` : s.name);

    const estW = text.length * charW + padW;
    let chosenPos = null;

    for (let k = 0; k < offsets.length; k++) {
      const cx = baseX + offsets[k].dx;
      const cy = baseY + offsets[k].dy;
      const rect = {
        left: cx - estW / 2,
        right: cx + estW / 2,
        top: cy - estH,
        bottom: cy
      };
      let collides = false;
      for (let r = 0; r < placedRects.length; r++) {
        const pr = placedRects[r];
        if (!(rect.right < pr.left || rect.left > pr.right || rect.bottom < pr.top || rect.top > pr.bottom)) {
          collides = true;
          break;
        }
      }
      if (!collides) {
        chosenPos = { cx, cy, rect };
        break;
      }
    }

    if (chosenPos || isDest || isCand) {
      const finalX = chosenPos ? chosenPos.cx : baseX;
      const finalY = chosenPos ? chosenPos.cy : baseY - (isDesktop ? 10 : 8);
      if (chosenPos) placedRects.push(chosenPos.rect);

      const isDimmed = myTurn && game.phase === 'SELECT_BRANCH' && !isCand && !isDest;
      const prev = labelCache[id];
      const pe = showCand ? 'auto' : 'none';
      if (!prev || !prev.visible) label.style.display = 'block';
      if (!prev || prev.dest !== isDest) label.classList.toggle('dest', isDest);
      if (!prev || prev.cand !== showCand) label.classList.toggle('candidate', showCand);
      if (!prev || prev.dimmed !== isDimmed) label.classList.toggle('dimmed', isDimmed);
      if (!prev || prev.text !== text) label.textContent = text;
      if (!prev || prev.pe !== pe) label.style.pointerEvents = pe;
      if (!prev || prev.x !== finalX || prev.y !== finalY) {
        label.style.transform = `translate3d(${finalX}px, ${finalY}px, 0) translate(-50%, -100%)`;
      }
      labelCache[id] = { visible: true, dest: isDest, cand: showCand, dimmed: isDimmed, text, pe, x: finalX, y: finalY };
    } else {
      hideLabel(id, label);
    }
  }

  // 画面外目的地コンパス
  const destSt = STATIONS[game.destId];
  if (destSt && game.phase !== 'LOBBY') {
    tempVec.set(destSt.x, 1.0, destSt.z);
    tempVec.project(camera);
    const sx = (tempVec.x * 0.5 + 0.5) * w;
    const sy = (-tempVec.y * 0.5 + 0.5) * h;

    const marginX = isDesktop ? 95 : 75;
    const marginYTop = isDesktop ? 155 : 140;
    const marginYBot = isDesktop ? 150 : 130;
    const isOffscreen = sx < marginX || sx > w - marginX || sy < marginYTop || sy > h - marginYBot;

    if (isOffscreen) {
      const angle = Math.atan2(sy - h / 2, sx - w / 2);
      const clampedX = Math.round(Math.max(marginX, Math.min(w - marginX, sx)));
      const clampedY = Math.round(Math.max(marginYTop, Math.min(h - marginYBot, sy)));

      let arrow = '➡';
      if (angle >= -Math.PI * 0.75 && angle < -Math.PI * 0.25) arrow = '⬆';
      else if (angle >= Math.PI * 0.25 && angle < Math.PI * 0.75) arrow = '⬇';
      else if (Math.abs(angle) >= Math.PI * 0.75) arrow = '⬅';

      const cText = `${arrow} 🎯${destSt.name}`;
      const cPos = `${clampedX},${clampedY}`;
      if (!compassVisibleCache) {
        compassEl.classList.remove('hidden');
        compassVisibleCache = true;
      }
      if (compassPosCache !== cPos) {
        compassEl.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0) translate(-50%, -50%)`;
        compassPosCache = cPos;
      }
      if (compassTextCache !== cText) {
        compassEl.textContent = cText;
        compassTextCache = cText;
      }
    } else if (compassVisibleCache) {
      compassEl.classList.add('hidden');
      compassVisibleCache = false;
    }
  } else if (compassVisibleCache) {
    compassEl.classList.add('hidden');
    compassVisibleCache = false;
  }
}　
