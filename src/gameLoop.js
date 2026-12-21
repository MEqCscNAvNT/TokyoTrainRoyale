import { STATIONS, STATION_IDS, PLAYER_COLORS, CARD_DEFS, getShortestDistances } from './config.js';
import { game, calcPlayerAssets } from './state.js';
import { rebuildPropertyBuildings, panCameraToStation } from './scene3d.js';
import { diceAnim, startDiceShuffle, forceHideDice } from './dice3d.js';
import {
  setStatus, updateHUD, notifyMoneyChange, showAutoBanner, showCutin,
  closeCutinBySyncId, pickNextDestinationId, animateTurnOrderRoulette, animateDestinationRoulette
} from './ui.js';
import { netManager } from './network.js';
import { sfx } from './sound.js';

const DEVIL_EVENTS = [
  { text: '駅ナカ高級スイーツを爆買いした！', min: 800, max: 1400 },
  { text: '終電を逃してタクシーで長距離移動した！', min: 1000, max: 1600 },
  { text: 'ICカードのオートチャージを上限まで使い切った！', min: 800, max: 1200 },
  { text: '満員電車の遅延で特急券を買い直した！', min: 900, max: 1500 }
];

const PLUS_STATION_EVENTS = [
  { title: '商店街の福引きで大当たり！', amount: 1500 },
  { title: '駅前観光キャンペーンの臨時収入！', amount: 2500 },
  { title: '落とし物を届けてお礼をもらった！', amount: 1000 },
  { title: 'ご当地グルメ取材の謝礼を受け取った！', amount: 2000 }
];

const MINUS_STATION_EVENTS = [
  { title: '人混みでスリに遭ってしまった…', amount: 1200 },
  { title: '急な通り雨で高級傘と着替えを買った…', amount: 800 },
  { title: '駅前の高級居酒屋でついつい豪遊した…', amount: 1800 },
  { title: '乗り過ごしで逆方向の特急に乗ってしまった…', amount: 1000 }
];

let syncSeq = 0;
function nextSyncId(prefix) {
  return `${prefix}_${Date.now()}_${++syncSeq}`;
}

function emitSound(name) {
  sfx.playByName(name);
  if (netManager.isHost()) {
    netManager.broadcastEvent({ kind: 'SFX', name });
  }
}

export function syncBanner(theme, title, desc, durationMs = 2400, deltaMap = null) {
  if (deltaMap) {
    Object.entries(deltaMap).forEach(([idx, val]) => notifyMoneyChange(Number(idx), val));
  }
  netManager.broadcastGameState();
  netManager.broadcastEvent({ kind: 'BANNER', theme, title, desc, durationMs, deltaMap });
  return showAutoBanner(theme, title, desc, durationMs);
}

export async function syncCutinWaitAll(sub, main, desc, timeoutSec = 8, deltaMap = null, focusStation = null) {
  if (deltaMap) {
    Object.entries(deltaMap).forEach(([idx, val]) => notifyMoneyChange(Number(idx), val));
  }
  if (focusStation) panCameraToStation(focusStation, true);

  const isMulti = netManager.isHost() && netManager.getConnectedHumanSlots().length > 1;
  const syncId = nextSyncId('cutin');

  netManager.broadcastGameState();
  if (netManager.isHost()) {
    netManager.broadcastEvent({
      kind: 'CUTIN_SYNC', syncId, sub, main, desc, timeoutSec, deltaMap, focusStation, waitForAll: isMulti
    });
  }

  if (!isMulti) {
    await showCutin(sub, main, desc, timeoutSec, null, false);
    return;
  }

  const barrier = netManager.beginCutinAckBarrier(syncId, timeoutSec);
  const localShow = showCutin(sub, main, desc, timeoutSec, syncId, true);
  await barrier;
  closeCutinBySyncId(syncId);
  await localShow;
}

export async function runSyncedTurnOrderRoulette() {
  const shuffled = [...game.players];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  shuffled.forEach((p, idx) => { p.idx = idx; });
  game.players = shuffled;
  game.currentPlayerIdx = 0;

  const orderedNames = game.players.map(p => p.name);
  const isMulti = netManager.isHost() && netManager.getConnectedHumanSlots().length > 1;
  const syncId = nextSyncId('order');

  netManager.broadcastGameState();
  if (netManager.isHost()) {
    netManager.broadcastEvent({
      kind: 'ROULETTE_ORDER', syncId, orderedNames, waitForAll: isMulti
    });
  }

  if (!isMulti) {
    await animateTurnOrderRoulette(orderedNames, null, false);
    return;
  }

  const barrier = netManager.beginCutinAckBarrier(syncId, 10);
  const localAnim = animateTurnOrderRoulette(orderedNames, syncId, true);
  await barrier;
  closeCutinBySyncId(syncId);
  await localAnim;
}

export async function runSyncedDestinationRoulette(isFirst = false) {
  const chosenId = pickNextDestinationId();
  const isMulti = netManager.isHost() && netManager.getConnectedHumanSlots().length > 1;
  const syncId = nextSyncId('dest');

  if (netManager.isHost()) {
    netManager.broadcastEvent({
      kind: 'ROULETTE_DEST', syncId, chosenId, isFirst, waitForAll: isMulti
    });
  }

  if (!isMulti) {
    await animateDestinationRoulette(chosenId, isFirst, null, false);
    netManager.broadcastGameState();
    return;
  }

  const barrier = netManager.beginCutinAckBarrier(syncId, 10);
  const localAnim = animateDestinationRoulette(chosenId, isFirst, syncId, true);
  await barrier;
  closeCutinBySyncId(syncId);
  await localAnim;
  game.destId = chosenId;
  netManager.broadcastGameState();
}

export function startTurn() {
  const p = game.players[game.currentPlayerIdx];
  game.phase = 'IDLE';
  game.prevStationId = null;
  game.candidateStations = [];
  panCameraToStation(p.stationId, true);
  updateHUD();

  const distToDest = getShortestDistances(p.stationId)[game.destId];
  const devilNote = game.devilOwnerIdx === p.idx ? ' ※😈憑依中！' : '';
  const statusText = `${p.name}の番（現在:${STATIONS[p.stationId].name} ／ 目的地 ${STATIONS[game.destId].name} まであと${distToDest}マス${devilNote}）`;
  setStatus(statusText);

  netManager.broadcastGameState();
  netManager.broadcastEvent({ kind: 'STATUS', text: statusText, focusStation: p.stationId });

  if (p.type !== 'HUMAN') {
    setTimeout(() => runCpuTurn(p), 850);
  }
}

export function resumeTurnAsCpu(cpu) {
  if (netManager.isGuest()) return;
  if (game.phase === 'IDLE' || game.phase === 'DICE_SHUFFLE' || game.phase === 'ROLLING') {
    forceHideDice();
    netManager.broadcastEvent({ kind: 'DICE_SYNC', state: 'HIDDEN' });
    setTimeout(() => runCpuTurn(cpu), 600);
  } else if (game.phase === 'SELECT_BRANCH') {
    const chosen = chooseCpuBranch(cpu, game.candidateStations, game.remainingSteps);
    chooseBranch(chosen);
  } else if (game.phase === 'STATION_ACTION') {
    runCpuStationAction(cpu, STATIONS[cpu.stationId]);
  }
}

// サイコロ開始（全員の画面へ同じ3Dサイコロ・出目・効果音を同期）
export function rollDice(count, cardIdx = -1, cardName = '') {
  const p = game.players[game.currentPlayerIdx];
  if (!p) return;
  const isCpu = p.type !== 'HUMAN';

  game.phase = 'DICE_SHUFFLE';
  panCameraToStation(p.stationId, true);

  if (netManager.isGuest()) {
    // ゲスト操作時：ホストへ開始通知（ホストが他の全プレイヤーへ DICE_SYNC SHUFFLING を中継）
    netManager.sendPlayerAction({ type: 'BEGIN_DICE', count, cardIdx, cardName });
  } else if (netManager.isHost()) {
    const msg = cardName
      ? `🃏 ${p.name} が「${cardName}」を使用！サイコロ×${count}を振ります！`
      : `🎲 ${p.name} がサイコロを選択中...`;
    setStatus(msg);
    netManager.broadcastGameState();
    netManager.broadcastEvent({ kind: 'STATUS', text: msg, focusStation: p.stationId });
    netManager.broadcastEvent({
      kind: 'DICE_SYNC',
      state: 'SHUFFLING',
      count,
      actorSlot: p.slotIndex,
      actorName: p.name,
      focusStation: p.stationId
    });
  } else if (cardName) {
    setStatus(`🃏 ${p.name} が「${cardName}」を使用！サイコロ×${count}を振ります！`);
  }

  updateHUD();
  startDiceShuffle(
    count,
    (total) => {
      if (netManager.isGuest()) {
        netManager.sendPlayerAction({ type: 'DICE_RESULT', total });
        return;
      }
      applyConfirmedDiceTotal(total);
    },
    {
      isController: !isCpu,
      isCpuOnHost: isCpu,
      actorName: p.name,
      onRollStarted: ({ count: c, rolls, total }) => {
        if (netManager.isGuest()) {
          netManager.sendPlayerAction({ type: 'DICE_ROLLING', count: c, rolls, total });
        } else if (netManager.isHost()) {
          netManager.broadcastEvent({
            kind: 'DICE_SYNC',
            state: 'ROLLING',
            count: c,
            rolls,
            total,
            actorSlot: p.slotIndex,
            actorName: p.name
          });
        }
      }
    }
  );
}

export function applyConfirmedDiceTotal(total) {
  if (netManager.isGuest()) return;
  if (diceAnim.state !== 'HIDDEN') {
    forceHideDice();
    netManager.broadcastEvent({ kind: 'DICE_SYNC', state: 'HIDDEN' });
  }
  const p = game.players[game.currentPlayerIdx];
  const msg = `🎲 ${p.name} は「${total}」を出した！移動開始！`;
  setStatus(msg);
  netManager.broadcastEvent({ kind: 'STATUS', text: msg, focusStation: p.stationId });
  game.remainingSteps = total;
  game.phase = 'MOVING';
  netManager.broadcastGameState();
  stepMove();
}

function stepMove() {
  const p = game.players[game.currentPlayerIdx];
  if (game.remainingSteps <= 0) {
    onArriveStation();
    return;
  }

  const currSt = STATIONS[p.stationId];
  let nextCandidates = currSt.neighbors.filter(id => id !== game.prevStationId);
  if (nextCandidates.length === 0) nextCandidates = currSt.neighbors;

  if (nextCandidates.length === 1) {
    advanceOneStep(nextCandidates[0]);
  } else {
    if (p.type === 'HUMAN') {
      game.phase = 'SELECT_BRANCH';
      game.candidateStations = nextCandidates;
      const msg = `分岐点（${currSt.name}）！${p.name} が進む駅を選択中...（残り ${game.remainingSteps} マス）`;
      setStatus(msg);
      updateHUD();
      netManager.broadcastGameState();
      netManager.broadcastEvent({ kind: 'STATUS', text: msg, focusStation: p.stationId });
    } else {
      const chosen = chooseCpuBranch(p, nextCandidates, game.remainingSteps);
      advanceOneStep(chosen);
    }
  }
}

export function chooseBranch(stationId) {
  if (netManager.isGuest()) {
    netManager.sendPlayerAction({ type: 'CHOOSE_BRANCH', stationId });
    return;
  }
  emitSound('click');
  game.candidateStations = [];
  game.phase = 'MOVING';
  advanceOneStep(stationId);
}

async function advanceOneStep(nextId) {
  const p = game.players[game.currentPlayerIdx];
  game.prevStationId = p.stationId;
  p.stationId = nextId;
  game.remainingSteps--;
  emitSound('trainStep');
  panCameraToStation(nextId, false);
  const moveMsg = `🚃 ${p.name} 移動中…（${STATIONS[nextId].name} ／ 残り ${game.remainingSteps} マス）`;
  setStatus(moveMsg, false);
  netManager.broadcastGameState();
  netManager.broadcastEvent({ kind: 'STATUS_NOLOG', text: moveMsg });
  netManager.broadcastEvent({ kind: 'PAN', stationId: nextId, force: false });

  if (game.devilOwnerIdx === p.idx) {
    const victim = game.players.find(other => other.idx !== p.idx && other.stationId === nextId);
    if (victim) {
      game.devilOwnerIdx = victim.idx;
      updateHUD();
      emitSound('devil');
      const msg = `😈 ${p.name} が ${STATIONS[nextId].name}駅で ${victim.name} にデビルをなすりつけた！`;
      setStatus(msg);
      await syncBanner('devil', '😈 デビルなすりつけ！', msg, 2400);
    }
  } else if (game.devilOwnerIdx >= 0) {
    const devilHolder = game.players[game.devilOwnerIdx];
    if (devilHolder && devilHolder.stationId === nextId) {
      game.devilOwnerIdx = p.idx;
      updateHUD();
      emitSound('devil');
      const msg = `😈 ${STATIONS[nextId].name}駅で ${devilHolder.name} とすれ違い、${p.name} にデビルが移った！`;
      setStatus(msg);
      await syncBanner('devil', '😈 満員電車デビル憑依！', msg, 2400);
    }
  }

  updateHUD();
  setTimeout(stepMove, 260);
}

async function onArriveStation() {
  const p = game.players[game.currentPlayerIdx];
  const st = STATIONS[p.stationId];
  panCameraToStation(p.stationId, true);
  emitSound('arriveStation');
  setStatus(`🚉 ${p.name} が ${st.name}駅 に到着しました！`);
  netManager.broadcastEvent({ kind: 'PAN', stationId: p.stationId, force: true });

  if (p.stationId === game.destId) {
    const bonus = 8000;
    p.money += bonus;

    const dists = getShortestDistances(game.destId);
    let maxDist = -1, farthesIdx = 0;
    game.players.forEach(pl => {
      const d = dists[pl.stationId] ?? 0;
      if (d >= maxDist) { maxDist = d; farthesIdx = pl.idx; }
    });
    game.devilOwnerIdx = farthesIdx;
    updateHUD();
    emitSound('fanfare');

    setStatus(`🎉 ${p.name} が目的地 ${st.name} に一番乗り！（＋8,000万円）😈は ${game.players[farthesIdx].name} へ！`);
    await syncCutinWaitAll(
      'GOAL BONUS!!',
      `🎉 ${p.name} が目的地 ${st.name} に一番乗り！`,
      `到着ボーナス ＋${bonus.toLocaleString()}万円！\n一番遠い ${game.players[farthesIdx].name} に😈が憑依！`,
      8,
      { [p.idx]: bonus },
      p.stationId
    );

    await runSyncedDestinationRoulette(false);
    panCameraToStation(p.stationId, true);
    netManager.broadcastEvent({ kind: 'PAN', stationId: p.stationId, force: true });
  }

  game.phase = 'STATION_ACTION';
  netManager.broadcastGameState();

  if (p.type === 'HUMAN') {
    if (netManager.isMyControllableTurn()) {
      openStationModal(p, st);
    } else {
      const waitMsg = `🏢 ${p.name} が ${st.name}駅 で行動を選択中...`;
      setStatus(waitMsg);
      netManager.broadcastEvent({ kind: 'STATUS', text: waitMsg });
    }
  } else {
    runCpuStationAction(p, st);
  }
}

export async function triggerStationEvent(player) {
  const r = Math.random();
  if (r < 0.40) {
    const ev = PLUS_STATION_EVENTS[Math.floor(Math.random() * PLUS_STATION_EVENTS.length)];
    player.money += ev.amount;
    emitSound('plusEvent');
    const msg = `✨ ${player.name}：${ev.title}（＋${ev.amount.toLocaleString()}万円）`;
    setStatus(msg);
    await syncBanner('plus', `✨ 臨時収入 ＋${ev.amount.toLocaleString()}万円！`, `${player.name}：${ev.title}`, 2500, { [player.idx]: ev.amount });
  } else if (r < 0.70) {
    const ev = MINUS_STATION_EVENTS[Math.floor(Math.random() * MINUS_STATION_EVENTS.length)];
    player.money -= ev.amount;
    emitSound('minusEvent');
    const msg = `💀 ${player.name}：${ev.title}（−${ev.amount.toLocaleString()}万円）`;
    setStatus(msg);
    await syncBanner('minus', `💀 ハプニング −${ev.amount.toLocaleString()}万円…`, `${player.name}：${ev.title}`, 2500, { [player.idx]: -ev.amount });
  } else {
    const cardKeys = Object.keys(CARD_DEFS);
    const cardKey = cardKeys[Math.floor(Math.random() * cardKeys.length)];
    const cardDef = CARD_DEFS[cardKey];
    player.cards.push(cardKey);
    updateHUD();
    emitSound('plusEvent');
    const msg = `🃏 ${player.name}：「${cardDef.name}」を手に入れた！`;
    setStatus(msg);
    await syncBanner('plus', `🃏 「${cardDef.name}」獲得！`, `${player.name}：${cardDef.desc}`, 2400);
  }
}

async function checkStationMonopoly(st, ownerIdx) {
  const isMono = st.properties.every(pr => pr.owner === ownerIdx);
  if (isMono) {
    document.getElementById('station-modal').classList.add('hidden');
    emitSound('fanfare');
    const msg = `🎊 ${game.players[ownerIdx].name} が ${st.name}駅 を独占！（決算収益2倍）`;
    setStatus(msg);
    await syncBanner('gold', `🎊 ${st.name}駅 独占達成！`, `${game.players[ownerIdx].name} が全物件を制覇！決算収益が2倍になります！`, 2600);
  }
  return isMono;
}

export async function executeBuyProperty(playerIdx, propIdx) {
  const p = game.players[playerIdx];
  const st = STATIONS[p.stationId];
  const prop = st.properties[propIdx];
  if (!prop || prop.owner !== null || p.money < prop.price) return false;

  p.money -= prop.price;
  prop.owner = p.idx;
  emitSound('coin');
  notifyMoneyChange(p.idx, -prop.price);
  const msg = `🏢 ${p.name} が ${st.name}の「${prop.name}」を購入！（−${prop.price.toLocaleString()}万円）`;
  setStatus(msg);
  rebuildPropertyBuildings();
  updateHUD();
  netManager.broadcastGameState();
  netManager.broadcastEvent({ kind: 'STATUS', text: msg, deltaMap: { [p.idx]: -prop.price } });
  return await checkStationMonopoly(st, p.idx);
}

export function openStationModal(p, st) {
  game.phase = 'STATION_ACTION';
  game.isStationEventLocked = false;
  const gachaBtn = document.getElementById('btn-station-gacha');
  gachaBtn.disabled = false;
  gachaBtn.style.opacity = '1';

  setStatus(`🏢 ${st.name}駅：物件を購入するか、駅イベントを引いてください`, false);
  document.getElementById('st-modal-title').textContent = `${st.name}駅 に到着！`;
  document.getElementById('st-modal-sub').textContent = `所持金: ${p.money.toLocaleString()}万円（駅独占で決算収益2倍！）`;

  const list = document.getElementById('st-prop-list');
  list.innerHTML = '';
  st.properties.forEach((prop, propIdx) => {
    const item = document.createElement('div');
    item.className = 'prop-item';
    const ownerText = prop.owner === null ? '未所有' : `${game.players[prop.owner].name} 所有`;
    const canBuy = prop.owner === null && p.money >= prop.price;
    item.innerHTML = `
      <div>
        <div class="prop-name">${prop.name}</div>
        <div class="prop-meta">価格:${prop.price}万 / 収益率:${Math.round(prop.rate * 100)}% (${ownerText})</div>
      </div>
      <button class="prop-buy-btn" ${canBuy ? '' : 'disabled'}>${prop.owner === null ? '購入' : '買収済'}</button>
    `;
    item.querySelector('button').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (game.isStationEventLocked) return;
      if (netManager.isGuest()) {
        sfx.coin();
        p.money -= prop.price;
        prop.owner = p.idx;
        netManager.sendPlayerAction({ type: 'BUY_PROP', propIdx });
        const becameMono = st.properties.every(pr => pr.owner === p.idx);
        if (becameMono) {
          document.getElementById('station-modal').classList.add('hidden');
          setTimeout(() => {
            if (game.phase === 'STATION_ACTION' && netManager.isMyControllableTurn()) {
              openStationModal(p, st);
            }
          }, 2650);
        } else {
          openStationModal(p, st);
        }
        return;
      }
      await executeBuyProperty(p.idx, propIdx);
      if (game.phase === 'STATION_ACTION') {
        openStationModal(p, st);
      }
    });
    list.appendChild(item);
  });

  document.getElementById('station-modal').classList.remove('hidden');
}

export async function useCard(p, def, cardIdx = -1) {
  if (def.type === 'DICE_2') {
    rollDice(2, cardIdx, def.name);
    return;
  }
  if (def.type === 'DICE_3') {
    rollDice(3, cardIdx, def.name);
    return;
  }

  if (netManager.isGuest()) {
    netManager.sendPlayerAction({ type: 'USE_CARD', cardIdx });
    return;
  }

  if (def.type === 'UTURN') {
    game.prevStationId = null;
    emitSound('warp');
    const msg = `🔄 ${p.name} はUターンカードを使用！直前の駅へ逆戻りできます`;
    setStatus(msg);
    updateHUD();
    await syncBanner('plus', '🔄 Uターンカード発動！', msg, 1800);
  } else if (def.type === 'LINE_WARP') {
    const targets = STATION_IDS.filter(id =>
      id !== p.stationId && STATIONS[id].lines.some(l => l.startsWith(def.linePrefix))
    );
    const dest = targets[Math.floor(Math.random() * targets.length)] || 'shinjuku';
    p.stationId = dest;
    game.prevStationId = null;
    emitSound('warp');
    panCameraToStation(dest, true);
    const msg = `🚀 ${p.name} は「${def.name}」で ${STATIONS[dest].name}駅 へワープした！`;
    setStatus(msg);
    updateHUD();
    netManager.broadcastEvent({ kind: 'PAN', stationId: dest, force: true });
    await syncBanner('plus', `🚀 ${def.name}発動！`, `${p.name} が ${STATIONS[dest].name}駅 へ移動しました！`, 2200);
  }
}

async function runCpuTurn(cpu) {
  const dist = getShortestDistances(cpu.stationId)[game.destId];
  if (cpu.type !== 'CPU_1' && dist >= 8) {
    const destLines = STATIONS[game.destId]?.lines || [];
    const warpIdx = cpu.cards.findIndex(c => {
      const def = CARD_DEFS[c];
      return def?.type === 'LINE_WARP' && destLines.some(l => l.startsWith(def.linePrefix));
    });
    if (warpIdx !== -1) {
      const cKey = cpu.cards.splice(warpIdx, 1)[0];
      await useCard(cpu, CARD_DEFS[cKey]);
      rollDice(1);
      return;
    }

    const expIdx = cpu.cards.findIndex(c => c === 'express' || c === 'limited');
    if (expIdx !== -1) {
      const cKey = cpu.cards.splice(expIdx, 1)[0];
      useCard(cpu, CARD_DEFS[cKey]);
      return;
    }
  }
  rollDice(1);
}

function chooseCpuBranch(cpu, candidates, stepsLeft) {
  const dists = getShortestDistances(game.destId);
  if (cpu.type === 'CPU_1' && Math.random() < 0.5) {
    return candidates[Math.floor(Math.random() * candidates.length)];
  }
  const exact = candidates.find(cid => dists[cid] === stepsLeft - 1);
  if (exact) return exact;
  candidates.sort((a, b) => (dists[a] ?? 99) - (dists[b] ?? 99));
  return candidates[0];
}

async function runCpuStationAction(cpu, st) {
  const buyableIdx = st.properties.findIndex(pr => pr.owner === null && cpu.money >= pr.price);
  if (buyableIdx !== -1 && (cpu.type !== 'CPU_1' || Math.random() < 0.7)) {
    await executeBuyProperty(cpu.idx, buyableIdx);
    setTimeout(endTurn, 900);
  } else {
    await triggerStationEvent(cpu);
    endTurn();
  }
}

export async function endTurn() {
  if (netManager.isGuest()) {
    netManager.sendPlayerAction({ type: 'END_TURN' });
    return;
  }

  const p = game.players[game.currentPlayerIdx];
  if (game.devilOwnerIdx === p.idx) {
    panCameraToStation(p.stationId, true);
    netManager.broadcastEvent({ kind: 'PAN', stationId: p.stationId, force: true });
    emitSound('devil');
    if (p.money <= 0) {
      const msg = `😈 満員電車デビルが空振り！（${p.name} は所持金0円）`;
      setStatus(msg);
      await syncBanner('devil', '😈 デビル空振り！', `${p.name} はお金を持っていなかったため被害なし！`, 2400);
    } else {
      const ev = DEVIL_EVENTS[Math.floor(Math.random() * DEVIL_EVENTS.length)];
      const rawPenalty = Math.round((ev.min + Math.random() * (ev.max - ev.min)) / 100) * 100;
      const penalty = Math.min(p.money, rawPenalty);
      p.money -= penalty;
      const msg = `😈 デビル悪行（${p.name}）：${ev.text}（−${penalty.toLocaleString()}万円）`;
      setStatus(msg);
      await syncBanner('devil', `😈 デビル悪行 −${penalty.toLocaleString()}万円！`, `${p.name}：${ev.text}`, 2600, { [p.idx]: -penalty });
    }
  }

  game.currentPlayerIdx++;
  if (game.currentPlayerIdx >= game.players.length) {
    game.currentPlayerIdx = 0;
    if (game.turn % 3 === 0) {
      const gains = applyDividend();
      const deltaMap = {};
      gains.forEach((g, idx) => { deltaMap[idx] = g; });
      updateHUD();
      emitSound('fanfare');
      const summary = game.players.map((pl, idx) => `${pl.name}:＋${gains[idx].toLocaleString()}万`).join(' ／ ');
      setStatus(`💰 ${game.turn}ターン目 中間決算！（${summary}）`);
      await syncCutinWaitAll(
        'SETTLEMENT BONUS!!',
        `💰 ${game.turn}ターン目 中間決算！`,
        `物件収益が振り込まれました！（独占駅は2倍）\n${summary}`,
        8,
        deltaMap
      );
    }
    game.turn++;
    if (game.turn > game.maxTurns) {
      finishGame();
      return;
    }
  }
  setTimeout(startTurn, 450);
}

function applyDividend() {
  const gains = game.players.map(() => 0);
  STATION_IDS.forEach(id => {
    const st = STATIONS[id];
    const owners = st.properties.map(pr => pr.owner);
    const isMonopoly = owners[0] !== null && owners.every(o => o === owners[0]);
    st.properties.forEach(pr => {
      if (pr.owner !== null) {
        const mult = isMonopoly ? 2 : 1;
        const income = Math.round(pr.price * pr.rate * mult);
        game.players[pr.owner].money += income;
        gains[pr.owner] += income;
      }
    });
  });
  return gains;
}

function finishGame() {
  applyDividend();
  game.phase = 'GAME_OVER';
  emitSound('fanfare');
  netManager.broadcastGameState();

  const ranking = game.players.map((p, idx) => ({
    name: p.name, color: PLAYER_COLORS[idx].hex, total: calcPlayerAssets(idx)
  })).sort((a, b) => b.total - a.total);

  const list = document.getElementById('result-list');
  list.innerHTML = '';
  ranking.forEach((r, i) => {
    const row = document.createElement('div');
    row.className = 'prop-item';
    row.innerHTML = `
      <span style="font-weight:900; color:${r.color};">${i + 1}位：${r.name}</span>
      <span style="font-weight:900; font-size:16px;">${r.total.toLocaleString()}万円</span>
    `;
    list.appendChild(row);
  });
  document.getElementById('result-modal').classList.remove('hidden');
}
