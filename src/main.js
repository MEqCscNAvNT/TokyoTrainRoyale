import * as THREE from 'three';
import { STATIONS, PLAYER_COLORS, CARD_DEFS, INITIAL_MONEY, loadMasterData } from './config.js';
import { game, calcPlayerAssets } from './state.js';
import {
  isMobileDevice, scene, camera, renderer, CAM_OFFSET_Y, CAM_OFFSET_Z, camTarget, camDesiredTarget, camZoom,
  buildMapMeshes, destGroup, destMarker, playerMeshes, devilMesh, createTrainMesh,
  rebuildPropertyBuildings, panCameraToStation, setCamZoom, setupCameraControls
} from './scene3d.js';
import {
  diceAnim, startSpectatorDiceShuffle, playSpectatorDiceRoll, stopAndRollDice, forceHideDice, updateDiceAnimation
} from './dice3d.js';
import {
  setStatus, updateHUD, openLogModal, notifyMoneyChange, showAutoBanner, showCutin,
  closeCutinBySyncId, animateTurnOrderRoulette, animateDestinationRoulette,
  invalidateLabelCache, updateLabelsAndCompass
} from './ui.js';
import {
  startTurn, rollDice, applyConfirmedDiceTotal, chooseBranch, useCard, endTurn,
  triggerStationEvent, executeBuyProperty, openStationModal, syncWorldVisuals,
  runSyncedTurnOrderRoulette, runSyncedDestinationRoulette, resumeTurnAsCpu
} from './gameLoop.js';
import { netManager } from './network.js';
import { sfx } from './sound.js';

// モード切替タブ
const tabOffline = document.getElementById('tab-offline');
const tabOnline = document.getElementById('tab-online');
const panelOffline = document.getElementById('panel-offline');
const panelOnline = document.getElementById('panel-online');

const switchModeTab = (mode) => {
  if (mode === 'ONLINE') {
    tabOnline.classList.add('active');
    tabOffline.classList.remove('active');
    panelOnline.classList.remove('hidden');
    panelOffline.classList.add('hidden');
  } else {
    tabOffline.classList.add('active');
    tabOnline.classList.remove('active');
    panelOffline.classList.remove('hidden');
    panelOnline.classList.add('hidden');
  }
};
tabOffline.addEventListener('click', () => {
  sfx.init();
  sfx.click();
  netManager.cleanup();
  resetOnlineEntryUI();
  switchModeTab('OFFLINE');
});
tabOnline.addEventListener('click', () => {
  sfx.init();
  sfx.click();
  switchModeTab('ONLINE');
});

// 4桁ルーム番号生成＆招待URL検出
const inputRoomCode = document.getElementById('input-room-code');
function generateRandomRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

const urlParams = new URLSearchParams(window.location.search);
const inviteCode = (urlParams.get('room') || '').replace(/\D/g, '').slice(0, 4);
if (inviteCode.length === 4) {
  switchModeTab('ONLINE');
  inputRoomCode.value = inviteCode;
  document.getElementById('online-my-name').value = 'プレイヤー2';
} else {
  inputRoomCode.value = generateRandomRoomCode();
}

inputRoomCode.addEventListener('input', () => {
  inputRoomCode.value = inputRoomCode.value.replace(/\D/g, '').slice(0, 4);
});
document.getElementById('btn-random-room').addEventListener('click', () => {
  sfx.init();
  sfx.click();
  inputRoomCode.value = generateRandomRoomCode();
});

// オフラインロビーUI初期化
const lobbySlotsEl = document.getElementById('lobby-slots');
for (let i = 0; i < 4; i++) {
  const row = document.createElement('div');
  row.className = 'slot-row';
  const defaultName = i === 0 ? 'プレイヤー1' : `CPU(Lv.${i === 2 ? 2 : 1})`;
  row.innerHTML = `
    <span class="slot-dot" style="background:${PLAYER_COLORS[i].hex};"></span>
    <input type="text" class="name-input" id="slot-name-${i}" maxlength="10" value="${defaultName}" placeholder="プレイヤー${i + 1}" />
    <select id="slot-type-${i}">
      ${i === 0 ? '<option value="HUMAN" selected>人間 (操作)</option>' : ''}
      <option value="CPU_1" ${i === 1 ? 'selected' : ''}>CPU Lv.1</option>
      <option value="CPU_2" ${i === 2 ? 'selected' : ''}>CPU Lv.2</option>
      <option value="CPU_3">CPU Lv.3</option>
      ${i >= 1 ? `<option value="NONE" ${i >= 3 ? 'selected' : ''}>なし</option>` : ''}
    </select>
  `;

  const typeSelect = row.querySelector(`#slot-type-${i}`);
  const nameInput = row.querySelector(`#slot-name-${i}`);
  const syncInputState = () => {
    const val = typeSelect.value;
    nameInput.disabled = val === 'NONE';
    if (val === 'HUMAN' && nameInput.value.startsWith('CPU')) {
      nameInput.value = `プレイヤー${i + 1}`;
    } else if (val.startsWith('CPU_') && nameInput.value.startsWith('プレイヤー')) {
      nameInput.value = `CPU(${val.replace('CPU_', 'Lv.')})`;
    }
  };
  typeSelect.addEventListener('change', syncInputState);
  syncInputState();
  lobbySlotsEl.appendChild(row);
}

// オフラインゲーム開始
document.getElementById('btn-start-game').addEventListener('click', async () => {
  sfx.init();
  sfx.click();
  game.maxTurns = parseInt(document.getElementById('opt-turns').value, 10);
  game.turn = 1;
  game.players = [];
  game.destId = null;
  game.devilOwnerIdx = -1;
  game.activeBoom = null;
  game.activeDisaster = null;
  game.phase = 'INTRO';
  syncWorldVisuals();
  const initialWarps = ['warp_yamanote', 'warp_keio', 'warp_odakyu', 'warp_keikyu', 'warp_chuo'];

  for (let i = 0; i < 4; i++) {
    const val = document.getElementById(`slot-type-${i}`).value;
    if (val === 'NONE') continue;
    const rawName = document.getElementById(`slot-name-${i}`).value.trim();
    const fallbackName = val === 'HUMAN' ? `プレイヤー${i + 1}` : `CPU(${val.replace('CPU_', 'Lv.')})`;
    const randomWarp = initialWarps[Math.floor(Math.random() * initialWarps.length)];

    game.players.push({
      idx: game.players.length,
      slotIndex: i,
      name: rawName || fallbackName,
      type: val,
      stationId: 'shinjuku',
      money: INITIAL_MONEY,
      cards: ['express', 'exact_move', randomWarp, 'uturn']
    });
  }

  document.getElementById('lobby-modal').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  updateHUD();

  await runSyncedTurnOrderRoulette();
  while (playerMeshes.length < game.players.length) {
    playerMeshes.push(createTrainMesh(PLAYER_COLORS[playerMeshes.length].num));
  }

  await runSyncedDestinationRoulette(true);
  startTurn();
});

// ================= PeerJS オンライン対戦ロビー =================
const entryStatusBox = document.getElementById('entry-status-box');
const entryStatusText = document.getElementById('entry-status-text');
const btnOnlineEntry = document.getElementById('btn-online-entry');
const btnOnlineCancel = document.getElementById('btn-online-cancel');

function resetOnlineEntryUI() {
  entryStatusBox.classList.add('hidden');
  btnOnlineEntry.disabled = false;
  btnOnlineCancel.classList.add('hidden');
  document.getElementById('online-entry-box').classList.remove('hidden');
  document.getElementById('online-room-box').classList.add('hidden');
  document.getElementById('room-badge').classList.add('hidden');
}

function renderOnlineLobbyMembers() {
  const listEl = document.getElementById('online-member-list');
  listEl.innerHTML = '';

  netManager.lobbySlots.forEach((slotObj, idx) => {
    const row = document.createElement('div');
    row.className = 'slot-row';
    const isMe = idx === netManager.localSlot;

    if (slotObj.type === 'human') {
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="slot-dot" style="background:${PLAYER_COLORS[idx].hex};"></span>
          <span style="font-weight:900; font-size:13px;">${idx + 1}P: ${slotObj.name} ${isMe ? '(あなた)' : ''}</span>
        </div>
        <span style="font-size:12px; font-weight:bold; color:${idx === 0 ? '#d97706' : '#059669'};">
          ${idx === 0 ? '👑 ホスト' : '✅ 参加中'}
        </span>
      `;
    } else if (netManager.isHost()) {
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="slot-dot" style="background:${PLAYER_COLORS[idx].hex}; opacity:0.5;"></span>
          <span style="font-size:13px; color:#64748b; font-weight:bold;">${idx + 1}P 空き枠</span>
        </div>
        <select data-slot="${idx}">
          <option value="off" ${slotObj.type === 'off' ? 'selected' : ''}>なし (募集中)</option>
          <option value="cpu_1" ${slotObj.type === 'cpu_1' ? 'selected' : ''}>CPU Lv.1</option>
          <option value="cpu_2" ${slotObj.type === 'cpu_2' ? 'selected' : ''}>CPU Lv.2</option>
          <option value="cpu_3" ${slotObj.type === 'cpu_3' ? 'selected' : ''}>CPU Lv.3</option>
        </select>
      `;
      row.querySelector('select').addEventListener('change', (e) => {
        const val = e.target.value;
        netManager.lobbySlots[idx].type = val;
        netManager.lobbySlots[idx].name = val === 'off' ? 'CPU(Lv.1)' : `CPU(${val.replace('cpu_', 'Lv.')})`;
        netManager.broadcastLobbyState();
        renderOnlineLobbyMembers();
      });
    } else {
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="slot-dot" style="background:${PLAYER_COLORS[idx].hex}; opacity:0.4;"></span>
          <span style="font-size:13px; color:#64748b;">${idx + 1}P: ${slotObj.type === 'off' ? '募集中...' : slotObj.name}</span>
        </div>
      `;
    }
    listEl.appendChild(row);
  });

  const activeCount = netManager.lobbySlots.filter(s => s.type !== 'off').length;
  const startBtn = document.getElementById('btn-start-online');
  if (netManager.isHost()) {
    startBtn.disabled = activeCount < 2;
    startBtn.textContent = activeCount < 2 ? 'あと1人(またはCPU)追加してください' : `${activeCount}人で出発進行！`;
  }
}

document.getElementById('online-my-name').addEventListener('input', (e) => {
  const name = e.target.value.trim() || `プレイヤー${netManager.localSlot + 1}`;
  if (netManager.isHost()) {
    netManager.lobbySlots[0].name = name;
    netManager.broadcastLobbyState();
    renderOnlineLobbyMembers();
  } else if (netManager.isGuest()) {
    netManager.sendGuestRename(name);
  }
});

document.getElementById('online-turns').addEventListener('change', (e) => {
  if (netManager.isHost()) {
    netManager.maxTurns = parseInt(e.target.value, 10);
    netManager.broadcastLobbyState();
  }
});

btnOnlineEntry.addEventListener('click', () => {
  sfx.init();
  sfx.click();
  const code = inputRoomCode.value.replace(/\D/g, '');
  if (code.length !== 4) {
    entryStatusBox.classList.remove('hidden');
    entryStatusText.textContent = '4桁の数字を入力してください';
    return;
  }

  const myName = document.getElementById('online-my-name').value.trim() || 'プレイヤー1';
  btnOnlineEntry.disabled = true;
  btnOnlineCancel.classList.remove('hidden');
  entryStatusBox.classList.remove('hidden');

  netManager.enterRoom(
    code,
    myName,
    (statusMsg) => { entryStatusText.textContent = statusMsg; },
    (role, slotIdx, roomCode) => {
      sfx.coin();
      entryStatusBox.classList.add('hidden');
      btnOnlineCancel.classList.add('hidden');
      document.getElementById('online-entry-box').classList.add('hidden');
      document.getElementById('online-room-box').classList.remove('hidden');
      document.getElementById('display-room-code').textContent = roomCode;
      document.getElementById('room-badge').textContent = `ROOM: ${roomCode} (${slotIdx + 1}P)`;
      document.getElementById('room-badge').classList.remove('hidden');

      if (role === 'guest') {
        document.getElementById('online-turns-row').classList.add('hidden');
        document.getElementById('btn-start-online').classList.add('hidden');
        document.getElementById('guest-wait-msg').classList.remove('hidden');
      } else {
        document.getElementById('online-turns-row').classList.remove('hidden');
        document.getElementById('btn-start-online').classList.remove('hidden');
        document.getElementById('guest-wait-msg').classList.add('hidden');
      }
      renderOnlineLobbyMembers();
    },
    (errMsg) => {
      entryStatusText.textContent = errMsg;
      btnOnlineEntry.disabled = false;
    }
  );
});

btnOnlineCancel.addEventListener('click', () => {
  sfx.init();
  sfx.click();
  netManager.cleanup();
  resetOnlineEntryUI();
});

document.getElementById('btn-leave-room').addEventListener('click', () => {
  sfx.init();
  sfx.click();
  netManager.cleanup();
  resetOnlineEntryUI();
});

document.getElementById('btn-copy-invite').addEventListener('click', (e) => {
  sfx.init();
  sfx.click();
  const url = `${location.origin}${location.pathname}?room=${netManager.roomCode}`;
  navigator.clipboard?.writeText(url);
  const orig = e.currentTarget.textContent;
  e.currentTarget.textContent = '✅ コピー完了！';
  setTimeout(() => { e.currentTarget.textContent = orig; }, 1600);
});

// ================= ネットワークコールバック結線 =================
netManager.onLobbyUpdated = () => {
  renderOnlineLobbyMembers();
};

netManager.onStartMatch = () => {
  game.phase = 'INTRO';
  game.destId = null;
  game.activeBoom = null;
  game.activeDisaster = null;
  syncWorldVisuals();
  document.getElementById('lobby-modal').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  invalidateLabelCache();
};

netManager.onRemoteState = (st) => {
  const prevPhase = game.phase;
  const isLocalDiceController = diceAnim.isController && (diceAnim.state === 'SHUFFLING' || diceAnim.state === 'ROLLING');

  if (st.phase === 'MOVING' && diceAnim.state !== 'HIDDEN') {
    forceHideDice();
  }

  if (isLocalDiceController && (st.phase === 'IDLE' || st.phase === 'DICE_SHUFFLE' || st.phase === 'ROLLING')) {
    game.phase = diceAnim.state === 'SHUFFLING' ? 'DICE_SHUFFLE' : 'ROLLING';
  } else {
    game.phase = st.phase;
  }

  game.turn = st.turn;
  game.maxTurns = st.maxTurns;
  game.currentPlayerIdx = st.currentPlayerIdx;
  game.destId = st.destId;
  game.devilOwnerIdx = st.devilOwnerIdx;
  game.remainingSteps = st.remainingSteps;
  game.candidateStations = st.candidateStations || [];
  game.activeBoom = st.activeBoom || null;
  game.activeDisaster = st.activeDisaster || null;
  game.players = st.players || [];
  syncWorldVisuals();

  while (playerMeshes.length < game.players.length) {
    playerMeshes.push(createTrainMesh(PLAYER_COLORS[playerMeshes.length].num));
  }

  if (st.propOwners) {
    Object.entries(st.propOwners).forEach(([sid, ownersArr]) => {
      if (STATIONS[sid] && Array.isArray(ownersArr)) {
        ownersArr.forEach((o, i) => {
          if (STATIONS[sid].properties[i]) STATIONS[sid].properties[i].owner = o;
        });
      }
    });
    rebuildPropertyBuildings();
  }

  if (game.phase !== 'STATION_ACTION') {
    document.getElementById('station-modal').classList.add('hidden');
  }
  if (game.phase !== 'IDLE') {
    document.getElementById('card-modal').classList.add('hidden');
    document.getElementById('pick-dice-modal').classList.add('hidden');
  }

  updateHUD();

  const currP = game.players[game.currentPlayerIdx];
  if (currP && currP.slotIndex === netManager.localSlot && game.phase === 'STATION_ACTION' && prevPhase !== 'STATION_ACTION') {
    openStationModal(currP, STATIONS[currP.stationId]);
  }

  if (game.phase === 'GAME_OVER') {
    const ranking = game.players.map((p, idx) => ({
      name: p.name, color: PLAYER_COLORS[idx].hex, total: calcPlayerAssets(idx)
    })).sort((a, b) => b.total - a.total);
    const list = document.getElementById('result-list');
    list.innerHTML = '';
    ranking.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'prop-item';
      row.innerHTML = `<span style="font-weight:900; color:${r.color};">${i + 1}位：${r.name}</span><span style="font-weight:900; font-size:16px;">${r.total.toLocaleString()}万円</span>`;
      list.appendChild(row);
    });
    document.getElementById('result-modal').classList.remove('hidden');
  }
};

netManager.onRemoteEvent = async (ev) => {
  if (ev.kind === 'SFX') {
    sfx.playByName(ev.name);
    return;
  }
  if (ev.kind === 'PAN') {
    panCameraToStation(ev.stationId, !!ev.force);
    return;
  }
  if (ev.kind === 'CUTIN_DONE') {
    closeCutinBySyncId(ev.syncId);
    return;
  }
  if (ev.kind === 'DICE_SYNC') {
    if (ev.focusStation) panCameraToStation(ev.focusStation, true);
    if (ev.state === 'HIDDEN') {
      forceHideDice();
      return;
    }
    if (ev.actorSlot === netManager.localSlot) return;
    if (ev.state === 'SHUFFLING') {
      startSpectatorDiceShuffle(ev.count || 1, ev.actorName || '');
    } else if (ev.state === 'ROLLING') {
      playSpectatorDiceRoll(ev.count || 1, ev.rolls || [1], ev.total || 1, ev.actorName || '');
    }
    return;
  }
  if (ev.deltaMap) {
    Object.entries(ev.deltaMap).forEach(([idx, val]) => notifyMoneyChange(Number(idx), val));
  }
  if (ev.focusStation) {
    panCameraToStation(ev.focusStation, true);
  }
  if (ev.kind === 'STATUS') {
    setStatus(ev.text, true);
  } else if (ev.kind === 'STATUS_NOLOG') {
    setStatus(ev.text, false);
  } else if (ev.kind === 'BANNER') {
    setStatus(ev.desc);
    await showAutoBanner(ev.theme, ev.title, ev.desc, ev.durationMs || 2400);
  } else if (ev.kind === 'CUTIN_SYNC') {
    setStatus(ev.main);
    await showCutin(ev.sub, ev.main, ev.desc, ev.timeoutSec || 8, ev.syncId, !!ev.waitForAll);
  } else if (ev.kind === 'ROULETTE_ORDER') {
    await animateTurnOrderRoulette(ev.orderedNames || [], ev.syncId, !!ev.waitForAll);
  } else if (ev.kind === 'ROULETTE_DEST') {
    await animateDestinationRoulette(ev.chosenId, !!ev.isFirst, ev.syncId, !!ev.waitForAll);
  }
};

netManager.onGuestAction = async (act) => {
  const currP = game.players[game.currentPlayerIdx];
  if (!currP || currP.slotIndex !== act.senderSlot) return;

  if (act.type === 'BEGIN_DICE' && (game.phase === 'IDLE' || game.phase === 'DICE_SHUFFLE')) {
    if (typeof act.cardIdx === 'number' && act.cardIdx >= 0 && act.cardIdx < currP.cards.length) {
      currP.cards.splice(act.cardIdx, 1);
    }
    const count = Math.max(1, Math.min(3, act.count || 1));
    const hasForced = Array.isArray(act.forcedRolls) && act.forcedRolls.length > 0;
    const isImmediate = !!act.autoRollImmediate || hasForced;
    if (!hasForced && game.activeDisaster?.kind === 'SNOW') {
      const gst = STATIONS[currP.stationId];
      if (gst && gst.x <= (game.activeDisaster.areaWestX ?? -25)) {
        const shIdx = currP.cards.indexOf('disaster_shield');
        if (shIdx !== -1) {
          currP.cards.splice(shIdx, 1);
          sfx.shield();
          const sMsg = `🛡️ ${currP.name} は振替・防災カードで雪の減速を回避した！`;
          setStatus(sMsg);
          showAutoBanner('news', '🛡️ 防災カード発動！', sMsg, 1800);
          netManager.broadcastEvent({ kind: 'SFX', name: 'shield' });
          netManager.broadcastEvent({ kind: 'BANNER', theme: 'news', title: '🛡️ 防災カード発動！', desc: sMsg, durationMs: 1800 });
        }
      }
    }
    game.phase = isImmediate ? 'ROLLING' : 'DICE_SHUFFLE';
    panCameraToStation(currP.stationId, true);

    const msg = hasForced
      ? `🎯 ${currP.name} が「${act.cardName || '1〜6指定カード'}」で「${act.forcedRolls[0]}」を指定！`
      : act.cardName
        ? `🃏 ${currP.name} が「${act.cardName}」を使用！サイコロ×${count}を選択中...`
        : `🎲 ${currP.name} がサイコロを選択中...`;
    setStatus(msg);
    updateHUD();
    if (!isImmediate) {
      startSpectatorDiceShuffle(count, currP.name);
      netManager.broadcastEvent({
        kind: 'DICE_SYNC',
        state: 'SHUFFLING',
        count,
        actorSlot: currP.slotIndex,
        actorName: currP.name,
        focusStation: currP.stationId
      }, act.senderSlot);
    }

    netManager.broadcastGameState();
    netManager.broadcastEvent({ kind: 'STATUS', text: msg, focusStation: currP.stationId });
  } else if (act.type === 'DICE_ROLLING' && (game.phase === 'DICE_SHUFFLE' || game.phase === 'IDLE' || game.phase === 'ROLLING')) {
    const count = Math.max(1, Math.min(3, act.count || 1));
    const rolls = Array.isArray(act.rolls) && act.rolls.length > 0 ? act.rolls : [1];
    const total = Number(act.total) || rolls.reduce((a, b) => a + b, 0);
    game.phase = 'ROLLING';
    playSpectatorDiceRoll(count, rolls, total, currP.name);
    netManager.broadcastGameState();
    netManager.broadcastEvent({
      kind: 'DICE_SYNC',
      state: 'ROLLING',
      count,
      rolls,
      total,
      actorSlot: currP.slotIndex,
      actorName: currP.name
    }, act.senderSlot);
  } else if (act.type === 'DICE_RESULT' && (game.phase === 'DICE_SHUFFLE' || game.phase === 'ROLLING' || game.phase === 'IDLE')) {
    if (typeof act.total === 'number') {
      applyConfirmedDiceTotal(act.total);
    }
  } else if (act.type === 'CHOOSE_BRANCH' && game.phase === 'SELECT_BRANCH') {
    chooseBranch(act.stationId);
  } else if (act.type === 'USE_CARD' && game.phase === 'IDLE') {
    const cKey = currP.cards.splice(act.cardIdx, 1)[0];
    if (cKey) await useCard(currP, CARD_DEFS[cKey]);
  } else if (act.type === 'BUY_PROP' && game.phase === 'STATION_ACTION') {
    await executeBuyProperty(currP.idx, act.propIdx);
  } else if (act.type === 'STATION_EVENT' && game.phase === 'STATION_ACTION') {
    game.phase = 'EVENT_RESOLVING';
    await triggerStationEvent(currP);
    endTurn();
  } else if (act.type === 'END_TURN' && game.phase === 'STATION_ACTION') {
    endTurn();
  }
};

netManager.onDisconnectNotice = (msg) => {
  setStatus(`⚠️ ${msg}`);
  showAutoBanner('devil', '⚠️ 通信通知', msg, 3200);
};

netManager.onActivePlayerDisconnected = (cpuPlayer) => {
  resumeTurnAsCpu(cpuPlayer);
};

// ホスト：オンライン対戦開始ボタン
document.getElementById('btn-start-online').addEventListener('click', async () => {
  if (!netManager.isHost()) return;
  sfx.init();
  sfx.click();
  game.maxTurns = netManager.maxTurns;
  game.turn = 1;
  game.players = [];
  game.destId = null;
  game.devilOwnerIdx = -1;
  game.activeBoom = null;
  game.activeDisaster = null;
  game.phase = 'INTRO';
  syncWorldVisuals();
  const initialWarps = ['warp_yamanote', 'warp_keio', 'warp_odakyu', 'warp_keikyu', 'warp_chuo'];

  netManager.lobbySlots.forEach((slotObj) => {
    if (slotObj.type === 'off') return;
    const randomWarp = initialWarps[Math.floor(Math.random() * initialWarps.length)];
    game.players.push({
      idx: game.players.length,
      slotIndex: slotObj.slot,
      name: slotObj.name,
      type: slotObj.type === 'human' ? 'HUMAN' : slotObj.type.toUpperCase(),
      stationId: 'shinjuku',
      money: INITIAL_MONEY,
      cards: ['express', 'exact_move', randomWarp, 'uturn']
    });
  });

  document.getElementById('lobby-modal').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  invalidateLabelCache();

  netManager.broadcastStartMatch();
  netManager.broadcastGameState();

  await runSyncedTurnOrderRoulette();
  while (playerMeshes.length < game.players.length) {
    playerMeshes.push(createTrainMesh(PLAYER_COLORS[playerMeshes.length].num));
  }

  await runSyncedDestinationRoulette(true);
  startTurn();
});

// ================= 共通UI操作イベント =================
const btnRoll = document.getElementById('btn-roll');
btnRoll.addEventListener('pointerdown', (e) => e.stopPropagation());
btnRoll.addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.init();
  sfx.click();
  if (game.phase === 'IDLE' && netManager.isMyControllableTurn()) {
    rollDice(1);
  }
});

// サイコロシャッフル中の画面タップ（操作者本人のみ反応）
window.addEventListener('pointerdown', (e) => {
  sfx.init();
  if (e.target && e.target.closest && e.target.closest('button')) return;
  if (netManager.isMyControllableTurn() && diceAnim.isController && diceAnim.state === 'SHUFFLING') {
    stopAndRollDice(updateHUD);
  }
});

// 効果音ミュート切替ボタン
const btnSound = document.getElementById('btn-sound');
btnSound.addEventListener('pointerdown', (e) => e.stopPropagation());
btnSound.addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.init();
  const muted = sfx.toggleMute();
  btnSound.textContent = muted ? '🔇' : '🔊';
  if (!muted) sfx.click();
});

document.getElementById('announcer-bar').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.init();
  sfx.click();
  openLogModal();
});
document.getElementById('btn-log-close').addEventListener('click', () => {
  sfx.click();
  document.getElementById('log-modal').classList.add('hidden');
});

document.getElementById('btn-focus').addEventListener('click', () => {
  sfx.init();
  sfx.click();
  const p = game.players[game.currentPlayerIdx];
  if (p) { setCamZoom(1.0); panCameraToStation(p.stationId, true); }
});
const focusDestFn = () => {
  sfx.init();
  sfx.click();
  if (game.destId) { setCamZoom(1.05); panCameraToStation(game.destId, true); }
};
document.getElementById('btn-focus-dest').addEventListener('click', focusDestFn);
document.getElementById('dest-display').addEventListener('click', focusDestFn);
document.getElementById('dest-compass').addEventListener('click', focusDestFn);

// 駅イベント
document.getElementById('btn-station-gacha').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (game.isStationEventLocked || game.phase !== 'STATION_ACTION') return;
  sfx.init();
  sfx.click();
  game.isStationEventLocked = true;
  game.phase = 'EVENT_RESOLVING';

  const gachaBtn = document.getElementById('btn-station-gacha');
  gachaBtn.disabled = true;
  gachaBtn.style.opacity = '0.5';

  document.getElementById('station-modal').classList.add('hidden');

  if (netManager.isGuest()) {
    netManager.sendPlayerAction({ type: 'STATION_EVENT' });
    return;
  }

  const p = game.players[game.currentPlayerIdx];
  await triggerStationEvent(p);
  endTurn();
});

document.getElementById('btn-station-done').addEventListener('click', (e) => {
  e.stopPropagation();
  if (game.isStationEventLocked) return;
  sfx.init();
  sfx.click();
  game.isStationEventLocked = true;
  document.getElementById('station-modal').classList.add('hidden');
  endTurn();
});

// カードモーダル＆1〜6指定ピッカー
let pendingPickCardIdx = -1;
const btnCards = document.getElementById('btn-cards');
btnCards.addEventListener('pointerdown', (e) => e.stopPropagation());
btnCards.addEventListener('click', (e) => {
  e.stopPropagation();
  if (game.phase !== 'IDLE' || !netManager.isMyControllableTurn()) return;
  sfx.init();
  sfx.click();
  const p = game.players[game.currentPlayerIdx];
  const isTyphoon = game.activeDisaster?.kind === 'TYPHOON';
  const list = document.getElementById('card-list');
  list.innerHTML = '';
  if (p.cards.length === 0) {
    list.innerHTML = '<div style="text-align:center; color:#64748b; font-size:13px;">カードを持っていません</div>';
  } else {
    p.cards.forEach((cKey, idx) => {
      const def = CARD_DEFS[cKey];
      if (!def) return;
      const isPassive = def.type === 'PASSIVE_SHIELD';
      const blockedByTyphoon = isTyphoon && (def.type === 'DICE_2' || def.type === 'DICE_3' || def.type === 'LINE_WARP');
      const btnText = isPassive ? '自動防御' : blockedByTyphoon ? '台風停止' : '使用';
      const row = document.createElement('div');
      row.className = 'prop-item';
      row.innerHTML = `
        <div>
          <div class="prop-name">${def.name}</div>
          <div class="prop-meta">${def.desc}</div>
        </div>
        <button class="prop-buy-btn" ${(isPassive || blockedByTyphoon) ? 'disabled' : ''}>${btnText}</button>
      `;
      const useBtn = row.querySelector('button');
      if (!isPassive && !blockedByTyphoon) {
        useBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        useBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          sfx.click();
          if (def.type === 'PICK_DICE') {
            pendingPickCardIdx = idx;
            document.getElementById('card-modal').classList.add('hidden');
            document.getElementById('pick-dice-modal').classList.remove('hidden');
            return;
          }
          const isDiceCard = def.type === 'DICE_2' || def.type === 'DICE_3';
          if (!netManager.isGuest() || isDiceCard) {
            p.cards.splice(idx, 1);
          }
          document.getElementById('card-modal').classList.add('hidden');
          await useCard(p, def, idx);
        });
      }
      list.appendChild(row);
    });
  }
  document.getElementById('card-modal').classList.remove('hidden');
});
document.getElementById('btn-card-close').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.click();
  document.getElementById('card-modal').classList.add('hidden');
});

document.querySelectorAll('.pick-dice-btn').forEach(btn => {
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (pendingPickCardIdx < 0 || game.phase !== 'IDLE' || !netManager.isMyControllableTurn()) return;
    sfx.init();
    sfx.click();
    const val = parseInt(btn.dataset.val, 10);
    const p = game.players[game.currentPlayerIdx];
    const idx = pendingPickCardIdx;
    pendingPickCardIdx = -1;
    p.cards.splice(idx, 1);
    document.getElementById('pick-dice-modal').classList.add('hidden');
    await useCard(p, CARD_DEFS.exact_move, idx, { pickedVal: val });
  });
});
document.getElementById('btn-pick-dice-cancel').addEventListener('click', (e) => {
  e.stopPropagation();
  sfx.click();
  pendingPickCardIdx = -1;
  document.getElementById('pick-dice-modal').classList.add('hidden');
});

// 描画ループ（スマホは30fps制限・バックグラウンド停止・Vector3使い回しで発熱低減）
const MIN_FRAME_MS = isMobileDevice ? 33 : 0;
const tempTrainPos = new THREE.Vector3();
let lastRenderTime = 0;

function animate(time) {
  requestAnimationFrame(animate);
  if (document.hidden) return;
  if (MIN_FRAME_MS > 0 && time - lastRenderTime < MIN_FRAME_MS) return;
  lastRenderTime = time;

  const t = time * 0.001;
  const camLerp = isMobileDevice ? 0.24 : 0.14;
  const trainLerp = isMobileDevice ? 0.45 : 0.28;

  if (camTarget.distanceToSquared(camDesiredTarget) > 0.0001) {
    camTarget.lerp(camDesiredTarget, camLerp);
  } else {
    camTarget.copy(camDesiredTarget);
  }
  camera.position.set(camTarget.x, CAM_OFFSET_Y * camZoom, camTarget.z + CAM_OFFSET_Z * camZoom);
  camera.lookAt(camTarget);

  updateDiceAnimation(t);

  const destSt = STATIONS[game.destId];
  if (destSt) {
    destGroup.visible = true;
    destGroup.position.set(destSt.x, 0, destSt.z);
    destMarker.position.y = 1.4 + Math.sin(t * 4) * 0.25;
    destMarker.rotation.y = t * 2;
  } else {
    destGroup.visible = false;
  }

  for (let idx = 0; idx < game.players.length; idx++) {
    const p = game.players[idx];
    const mesh = playerMeshes[idx];
    const st = STATIONS[p.stationId];
    if (mesh && st) {
      const offset = (idx - 1.5) * 0.22;
      tempTrainPos.set(st.x + offset, 0.12, st.z + offset * 0.5);
      if (mesh.position.distanceToSquared(tempTrainPos) > 0.0001) {
        mesh.position.lerp(tempTrainPos, trainLerp);
      } else {
        mesh.position.copy(tempTrainPos);
      }
    }
  }

  if (game.devilOwnerIdx >= 0 && playerMeshes[game.devilOwnerIdx]) {
    devilMesh.visible = true;
    const pm = playerMeshes[game.devilOwnerIdx].position;
    devilMesh.position.set(pm.x, 1.1 + Math.sin(t * 5) * 0.1, pm.z);
    devilMesh.rotation.y = t * 3;
  } else {
    devilMesh.visible = false;
  }

  updateLabelsAndCompass();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  invalidateLabelCache();
  updateLabelsAndCompass(true);
});

// 初期化実行
await loadMasterData();
buildMapMeshes(chooseBranch);
setupCameraControls();
requestAnimationFrame(animate);
