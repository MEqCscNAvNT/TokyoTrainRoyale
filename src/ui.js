import * as THREE from 'three';
import { STATIONS, STATION_IDS, PLAYER_COLORS, getShortestDistances } from './config.js';
import { game, calcPlayerAssets } from './state.js';
import { camera, camZoom, stationLabels, panCameraToStation } from './scene3d.js';
import { netManager } from './network.js';

const actionLogs = [];
const moneyDeltas = {};
let activeBannerCloser = null;
let activeCutinCtrl = null; // { syncId, forceClose }

export function setStatus(text, recordLog = true) {
  document.getElementById('status-msg').textContent = text;
  if (recordLog && text) {
    actionLogs.unshift(`[${game.turn}T] ${text}`);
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

export function updateHUD() {
  document.getElementById('turn-display').textContent = `${game.turn} / ${game.maxTurns} ターン`;
  const currP = game.players[game.currentPlayerIdx];
  const distToDest = (currP && game.destId && STATIONS[game.destId])
    ? (getShortestDistances(currP.stationId)[game.destId] ?? '?')
    : '?';
  const destName = STATIONS[game.destId]?.name || '抽選中...';
  document.getElementById('dest-display').textContent = `🎯 目的地: ${destName}${STATIONS[game.destId] ? ` (残${distToDest}マス)` : ''}`;

  const grid = document.getElementById('players-grid');
  grid.innerHTML = '';
  game.players.forEach((p, idx) => {
    const isActive = idx === game.currentPlayerIdx && game.phase !== 'INTRO' && game.phase !== 'LOBBY';
    const hasDevil = idx === game.devilOwnerIdx;
    const deltaObj = moneyDeltas[idx];
    const deltaHtml = deltaObj
      ? `<span class="delta-pill ${deltaObj.amount > 0 ? 'plus' : 'minus'}">${deltaObj.amount > 0 ? '+' : ''}${deltaObj.amount.toLocaleString()}万</span>`
      : '';

    const card = document.createElement('div');
    card.className = `p-card ${isActive ? 'active' : ''}`;
    card.style.borderLeftColor = PLAYER_COLORS[idx].hex;
    const moneyColor = p.money < 0 ? '#dc2626' : '#0f172a';
    card.innerHTML = `
      <div>
        <div style="font-weight:900;">${idx + 1}番手: ${p.name} ${hasDevil ? '😈' : ''}</div>
        <div style="color:#64748b; font-size:10px;">現在: ${STATIONS[p.stationId]?.name || '新宿'}</div>
      </div>
      <div style="text-align:right;">
        <div class="p-money" style="color:${moneyColor};">${p.money.toLocaleString()}万${deltaHtml}</div>
        <div style="font-size:10px; color:#b45309; font-weight:bold;">総:${calcPlayerAssets(idx).toLocaleString()}万</div>
      </div>
    `;
    grid.appendChild(card);
  });

  const controls = document.getElementById('turn-controls');
  if (netManager.isMyControllableTurn() && (game.phase === 'IDLE' || game.phase === 'DICE_SHUFFLE')) {
    controls.style.opacity = '1';
    controls.style.pointerEvents = 'auto';
    document.getElementById('btn-cards').textContent = `🃏 カード (${currP.cards.length})`;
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

// 外部（ホストからの CUTIN_DONE 通知）でカットインを強制クローズする
export function closeCutinBySyncId(syncId) {
  if (activeCutinCtrl && (!syncId || activeCutinCtrl.syncId === syncId)) {
    activeCutinCtrl.forceClose();
  }
}

// 全体イベント用カットイン
// waitForAll=true（オンライン時）の場合は、自分がタップしてもホストから全員完了通知が来るか時間切れまで待機表示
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

// 順番決めルーレット演出（全員同時再生用：結果配列 orderedNames を受け取って再生）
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

// 目的地抽選ロジック（ホスト・オフライン専用）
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

// 目的地ルーレット演出（全員同時再生用：確定済みの chosenId を受け取って再生）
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
          '出目ピッタリで到着するとボーナス 8,000万円！',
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

export function updateLabelsAndCompass() {
  const w = window.innerWidth, h = window.innerHeight;
  const occupiedStations = new Set(game.players.map(p => p.stationId));
  const myTurn = netManager.isMyControllableTurn();
  const destDists = (game.candidateStations.length > 0 && game.destId && STATIONS[game.destId])
    ? getShortestDistances(game.destId)
    : null;

  const items = STATION_IDS.map(id => {
    const s = STATIONS[id];
    const isDest = id === game.destId;
    const isCand = game.candidateStations.includes(id);
    const isOccupied = occupiedStations.has(id);
    let priority = s.rank === 'S' ? 30 : s.rank === 'A' ? 20 : 10;
    if (isOccupied) priority += 40;
    if (isDest) priority += 80;
    if (isCand) priority += 100;
    return { id, s, isDest, isCand, isOccupied, priority };
  }).sort((a, b) => b.priority - a.priority);

  const placedRects = [];
  const OFFSETS = [
    { dx: 0,  dy: -8 },
    { dx: 0,  dy: 26 },
    { dx: 34, dy: 8 },
    { dx: -34, dy: 8 }
  ];

  for (const item of items) {
    const { id, s, isDest, isCand, isOccupied } = item;
    const label = stationLabels[id];
    if (!label) continue;

    label.classList.toggle('dest', isDest);
    label.classList.toggle('candidate', isCand && myTurn);
    if (isCand && myTurn) {
      const d = destDists ? (destDists[id] ?? '?') : '?';
      label.textContent = `${s.name} (残${d})`;
    } else {
      label.textContent = isDest ? `🎯${s.name}` : s.name;
    }

    if (camZoom > 2.0 && s.rank !== 'S' && !isDest && !isCand && !isOccupied) {
      label.style.opacity = '0';
      label.style.pointerEvents = 'none';
      continue;
    }
    if (camZoom > 1.35 && s.rank === 'B' && !isDest && !isCand && !isOccupied) {
      label.style.opacity = '0';
      label.style.pointerEvents = 'none';
      continue;
    }

    tempVec.set(s.x, 0.35, s.z);
    tempVec.project(camera);
    const baseX = (tempVec.x * 0.5 + 0.5) * w;
    const baseY = (-tempVec.y * 0.5 + 0.5) * h;

    if (baseX < -80 || baseX > w + 80 || baseY < -50 || baseY > h + 50) {
      label.style.opacity = '0';
      continue;
    }

    const estW = label.textContent.length * 11 + 14;
    const estH = 20;
    let chosenPos = null;

    for (const off of OFFSETS) {
      const cx = baseX + off.dx;
      const cy = baseY + off.dy;
      const rect = {
        left: cx - estW / 2,
        right: cx + estW / 2,
        top: cy - estH,
        bottom: cy
      };

      const collides = placedRects.some(r =>
        !(rect.right < r.left || rect.left > r.right || rect.bottom < r.top || rect.top > r.bottom)
      );

      if (!collides) {
        chosenPos = { cx, cy, rect };
        break;
      }
    }

    if (chosenPos || isDest || isCand) {
      const finalX = chosenPos ? chosenPos.cx : baseX;
      const finalY = chosenPos ? chosenPos.cy : baseY - 8;
      if (chosenPos) placedRects.push(chosenPos.rect);

      label.style.opacity = '1';
      label.style.pointerEvents = (isCand && myTurn) ? 'auto' : 'none';
      label.style.left = `${finalX}px`;
      label.style.top = `${finalY}px`;
    } else {
      label.style.opacity = '0';
      label.style.pointerEvents = 'none';
    }
  }

  const destSt = STATIONS[game.destId];
  if (destSt && game.phase !== 'LOBBY') {
    tempVec.set(destSt.x, 1.0, destSt.z);
    tempVec.project(camera);
    const sx = (tempVec.x * 0.5 + 0.5) * w;
    const sy = (-tempVec.y * 0.5 + 0.5) * h;

    const marginX = 75, marginYTop = 140, marginYBot = 130;
    const isOffscreen = sx < marginX || sx > w - marginX || sy < marginYTop || sy > h - marginYBot;

    if (isOffscreen) {
      compassEl.classList.remove('hidden');
      const angle = Math.atan2(sy - h / 2, sx - w / 2);
      const clampedX = Math.max(marginX, Math.min(w - marginX, sx));
      const clampedY = Math.max(marginYTop, Math.min(h - marginYBot, sy));

      let arrow = '➡';
      if (angle >= -Math.PI * 0.75 && angle < -Math.PI * 0.25) arrow = '⬆';
      else if (angle >= Math.PI * 0.25 && angle < Math.PI * 0.75) arrow = '⬇';
      else if (Math.abs(angle) >= Math.PI * 0.75) arrow = '⬅';

      compassEl.style.left = `${clampedX}px`;
      compassEl.style.top = `${clampedY}px`;
      compassEl.textContent = `${arrow} 🎯${destSt.name}`;
    } else {
      compassEl.classList.add('hidden');
    }
  } else {
    compassEl.classList.add('hidden');
  }
}