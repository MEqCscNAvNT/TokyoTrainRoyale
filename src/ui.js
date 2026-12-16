import * as THREE from 'three';
import { STATIONS, STATION_IDS, PLAYER_COLORS, getShortestDistances } from './config.js';
import { game, calcPlayerAssets } from './state.js';
import { camera, camZoom, stationLabels, panCameraToStation } from './scene3d.js';
import { netManager } from './network.js';

const actionLogs = [];
const moneyDeltas = {};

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
  if (!currP) {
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
  const distToDest = currP ? (getShortestDistances(currP.stationId)[game.destId] ?? '?') : '?';
  document.getElementById('dest-display').textContent = `🎯 目的地: ${STATIONS[game.destId]?.name || '---'} (残${distToDest}マス)`;

  const grid = document.getElementById('players-grid');
  grid.innerHTML = '';
  game.players.forEach((p, idx) => {
    const isActive = idx === game.currentPlayerIdx;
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

export function showAutoBanner(theme, title, desc, durationMs = 2600) {
  return new Promise(resolve => {
    const banner = document.getElementById('event-banner');
    document.getElementById('eb-title').textContent = title;
    document.getElementById('eb-desc').textContent = desc;
    banner.className = theme;

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      banner.removeEventListener('pointerdown', onTap);
      banner.classList.add('hidden');
      resolve();
    };

    const onTap = (e) => {
      e.stopPropagation();
      done();
    };

    const timer = setTimeout(done, durationMs);
    banner.addEventListener('pointerdown', onTap);
  });
}

export function showCutin(sub, main, desc, timeoutSec = 8) {
  return new Promise(resolve => {
    const overlay = document.getElementById('cutin-overlay');
    const hintEl = document.getElementById('cutin-tap-hint');
    document.getElementById('cutin-sub').textContent = sub;
    document.getElementById('cutin-main').textContent = main;
    document.getElementById('cutin-desc').textContent = desc;

    let remain = timeoutSec;
    hintEl.style.display = 'block';
    hintEl.textContent = `▼ タップして次へ（あと ${remain} 秒）`;
    overlay.classList.remove('hidden');

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearInterval(secTimer);
      overlay.removeEventListener('pointerdown', done);
      overlay.classList.add('hidden');
      resolve();
    };

    const secTimer = setInterval(() => {
      remain--;
      if (remain <= 0) done();
      else hintEl.textContent = `▼ タップして次へ（あと ${remain} 秒）`;
    }, 1000);

    overlay.addEventListener('pointerdown', done);
  });
}

export function playTurnOrderRoulette() {
  return new Promise(resolve => {
    const shuffled = [...game.players];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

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
      const tempOrder = [...game.players].sort(() => Math.random() - 0.5);
      mainEl.textContent = `1番手：${tempOrder[0].name}`;
      descEl.textContent = tempOrder.map((p, i) => `${i + 1}番：${p.name}`).join(' → ');
      ticks++;

      if (ticks >= 14) {
        clearInterval(timer);
        shuffled.forEach((p, idx) => { p.idx = idx; });
        game.players = shuffled;
        game.currentPlayerIdx = 0;

        // オンライン時、順番入れ替え後の自分の新インデックスへ localSlot を更新
        if (netManager.isHost()) {
          const hostNewIdx = game.players.findIndex(p => p.slotIndex === 0);
          if (hostNewIdx !== -1) netManager.localSlot = hostNewIdx;
        }
        updateHUD();

        const orderSummary = game.players.map((p, i) => `${i + 1}番手：${p.name}`).join('\n');
        setStatus(`🎲 プレイ順決定：${game.players.map((p, i) => `${i + 1}.${p.name}`).join(' / ')}`);
        await showCutin(
          'TURN ORDER DECIDED!!',
          `🎲 プレイ順が決定しました！`,
          orderSummary,
          8
        );
        resolve();
      }
    }, 85);
  });
}

export function playDestinationRoulette(isFirst = false) {
  return new Promise(resolve => {
    const refPlayer = game.players[Math.floor(Math.random() * game.players.length)];
    const dists = getShortestDistances(refPlayer.stationId);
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
    const chosenId = candidates[Math.floor(Math.random() * candidates.length)];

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
          8
        );
        resolve();
      }
    }, 85);
  });
}

const tempVec = new THREE.Vector3();
const compassEl = document.getElementById('dest-compass');

export function updateLabelsAndCompass() {
  const w = window.innerWidth, h = window.innerHeight;
  const occupiedStations = new Set(game.players.map(p => p.stationId));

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
    label.classList.toggle('candidate', isCand && netManager.isMyControllableTurn());
    if (!isCand) label.textContent = isDest ? `🎯${s.name}` : s.name;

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
      label.style.pointerEvents = (isCand && netManager.isMyControllableTurn()) ? 'auto' : 'none';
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
  }
}