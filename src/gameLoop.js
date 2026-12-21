import {
  LINES, STATIONS, STATION_IDS, PLAYER_COLORS, CARD_DEFS,
  getShortestDistances, getStationTotalPrice, formatCalendar, isLastThreeTurns, getGoalBonus
} from './config.js';
import { game, calcPlayerAssets } from './state.js';
import {
  rebuildPropertyBuildings, panCameraToStation, applySeasonTheme, updateSuspendedLineVisuals
} from './scene3d.js';
import { diceAnim, startDiceShuffle, forceHideDice } from './dice3d.js';
import {
  setStatus, updateHUD, notifyMoneyChange, showAutoBanner, showCutin,
  closeCutinBySyncId, pickNextDestinationId, animateTurnOrderRoulette, animateDestinationRoulette
} from './ui.js';
import { netManager } from './network.js';
import { sfx } from './sound.js';

const DEVIL_EVENTS = [
  { text: '駅ナカ高級スイーツを爆買いした！', min: 1500, max: 2600 },
  { text: '終電を逃してタクシーで長距離移動した！', min: 1800, max: 2800 },
  { text: 'ICカードのオートチャージを上限まで使い切った！', min: 1500, max: 2200 },
  { text: '満員電車の遅延で特急券を買い直した！', min: 1600, max: 2500 }
];

const PLUS_STATION_EVENTS = [
  { title: '商店街の福引きで大当たり！', amount: 2500 },
  { title: '駅前観光キャンペーンの臨時収入！', amount: 4000 },
  { title: '落とし物を届けてお礼をもらった！', amount: 2000 },
  { title: 'ご当地グルメ取材の謝礼を受け取った！', amount: 3500 },
  { title: 'SNSの駅前紹介投稿がバズった！', amount: 5000 }
];

const MINUS_STATION_EVENTS = [
  { title: '人混みでスリに遭ってしまった…', amount: 2000 },
  { title: '急な通り雨で高級傘と着替えを買った…', amount: 1500 },
  { title: '駅前の高級居酒屋でついつい豪遊した…', amount: 3000 },
  { title: '乗り過ごしで逆方向の特急に乗ってしまった…', amount: 1800 }
];

const EVENT_CARD_POOL = [
  'express', 'express',
  'limited',
  'exact_move', 'exact_move',
  'disaster_shield', 'disaster_shield',
  'uturn',
  'warp_yamanote', 'warp_chuo', 'warp_keio', 'warp_odakyu', 'warp_keikyu'
];

const SUSPEND_CANDIDATE_LINES = [
  'jr_yamanote', 'jr_chuo', 'jr_keihintohoku', 'keio_main', 'odakyu_odawara', 'keikyu_main'
];

const RAIN_LINES = ['keikyu_airport', 'keikyu_main', 'jr_nambu'];
const WEST_SNOW_X = -25;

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

export function syncWorldVisuals() {
  const cal = formatCalendar(game.turn, game.maxTurns);
  applySeasonTheme(cal.season.key);
  const suspendedId = game.activeDisaster?.kind === 'SUSPEND_LINE'
    ? (game.activeDisaster.lineIds?.[0] || null)
    : null;
  updateSuspendedLineVisuals(suspendedId);
}

function tryConsumeShield(player) {
  const sIdx = player.cards.indexOf('disaster_shield');
  if (sIdx !== -1) {
    player.cards.splice(sIdx, 1);
    return true;
  }
  return false;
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

// 季節・ニュース速報（ブーム＆天災）・ラスト3ターン突入チェック（毎ターン開始時、1番手前のみ）
async function runRoundNewsIfNeeded() {
  if (game.currentPlayerIdx !== 0) return;

  // 1. 既存ブーム・天災の残りターン減算（ターン1以外）
  if (game.turn > 1) {
    if (game.activeBoom) {
      game.activeBoom.turnsLeft--;
      if (game.activeBoom.turnsLeft <= 0) game.activeBoom = null;
    }
    if (game.activeDisaster) {
      game.activeDisaster.turnsLeft--;
      if (game.activeDisaster.turnsLeft <= 0) game.activeDisaster = null;
    }
  }
  syncWorldVisuals();

  const cal = formatCalendar(game.turn, game.maxTurns);
  const isFeverStart = isLastThreeTurns(game.turn, game.maxTurns) && (game.maxTurns - game.turn + 1 === 3);

  // 2. 季節連動ニュースの判定（初回ターンはテンポ優先でスキップ）
  let news = null;
  if (game.turn > 1) {
    if (cal.month === 5) {
      news = {
        sub: '🌸 SPRING BOOM NEWS',
        main: '🌸 新生活・お花見ブーム！',
        desc: 'JR山手線・京王井の頭線の物件収益が\n次の決算まで 1.5倍 になります！（2ターン）',
        boom: {
          id: 'hanami', title: '🌸 山手・井の頭 1.5倍',
          desc: '山手線・井の頭線の収益1.5倍', lineIds: ['jr_yamanote', 'keio_ino'],
          mult: 1.5, turnsLeft: 2
        }
      };
    } else if ((game.maxTurns === 6 && cal.month === 7) || (game.maxTurns !== 6 && cal.month === 8)) {
      const r = Math.random();
      if (r < 0.34) {
        news = {
          sub: '🌀 TYPHOON ALERT',
          main: '🌀 巨大台風が東京に接近！',
          desc: '1ターンの間、急行・特急・ワープカードが使えません。\n羽田空港駅に止まると修繕費 −3,000万円（※防災カードで回避可）',
          disaster: {
            id: 'typhoon', title: '🌀 台風（カード制限中）',
            desc: '急行・特急・ワープ不可／羽田修繕費あり', kind: 'TYPHOON',
            lineIds: [], turnsLeft: 1
          }
        };
      } else if (r < 0.67) {
        news = {
          sub: '🌧 HEAVY RAIN ALERT',
          main: '🌧 ゲリラ豪雨・河川増水！',
          desc: '京急本線・空港線・JR南武線の収益が次の決算まで半減！\n該当路線に止まると足止め費 −2,000万円（※防災カードで回避可）',
          disaster: {
            id: 'rain', title: '🌧 豪雨（京急・南武注意）',
            desc: '京急・南武の収益半減＆停車費', kind: 'RAIN',
            lineIds: [...RAIN_LINES], turnsLeft: game.maxTurns === 6 ? 3 : 2
          }
        };
      } else {
        news = {
          sub: '☀ HEATWAVE ALERT',
          main: '☀ 猛暑・電力ひっ迫！',
          desc: '次の決算で、都心SS・S駅（総額4.2億以上）の収益 −25%！\n代わりに郊外B駅（総額9,000万未満）の収益 ＋20%！',
          disaster: {
            id: 'heatwave', title: '☀ 猛暑（都心-25%／郊外+20%）',
            desc: 'SS/S駅 -25%・郊外B駅 +20%', kind: 'HEATWAVE',
            lineIds: [], turnsLeft: game.maxTurns === 6 ? 3 : 2
          }
        };
      }
    } else if (cal.month === 11) {
      if (Math.random() < 0.5) {
        news = {
          sub: '🍁 AUTUMN BOOM NEWS',
          main: '🍁 紅葉・行楽ブーム到来！',
          desc: 'JR中央線・青梅線・京王高尾線・相模原線の物件収益が\n次の決算まで 1.5倍 になります！（2ターン）',
          boom: {
            id: 'autumn', title: '🍁 中央・高尾等 1.5倍',
            desc: '中央・青梅・高尾・相模原 1.5倍',
            lineIds: ['jr_chuo', 'jr_ome', 'keio_takao', 'keio_sagamihara'],
            mult: 1.5, turnsLeft: 2
          }
        };
      } else {
        const lineId = SUSPEND_CANDIDATE_LINES[Math.floor(Math.random() * SUSPEND_CANDIDATE_LINES.length)];
        const lineName = LINES[lineId]?.name || lineId;
        news = {
          sub: '⚡ SERVICE SUSPENDED',
          main: `⚡ ${lineName} 運転見合わせ！`,
          desc: `信号トラブルのため、1ターンだけ ${lineName} 単独区間は\n迂回が必要になります（赤い線路が目印／防災カードで通過可）。`,
          disaster: {
            id: 'suspend', title: `⚡ ${lineName} 見合わせ`,
            desc: `${lineName} 単独区間は迂回`, kind: 'SUSPEND_LINE',
            lineIds: [lineId], turnsLeft: 1
          }
        };
      }
    } else if (cal.month === 2) {
      if (Math.random() < 0.55) {
        news = {
          sub: '☃ HEAVY SNOW ALERT',
          main: '☃ 多摩・西東京で記録的大雪！',
          desc: '2ターンの間、西東京・多摩エリアから出発すると\nサイコロの出目が最大3マスになります（※防災カードで無効）。',
          disaster: {
            id: 'snow', title: '☃ 西東京大雪（最大3マス）',
            desc: '多摩エリア出発で最大3マス', kind: 'SNOW',
            lineIds: [], areaWestX: WEST_SNOW_X, turnsLeft: 2
          }
        };
      } else {
        // 都市型地震・インフラ点検 → 復興ブーム 1.3倍
        const deltaMap = {};
        const lines = [];
        let worstIdx = -1, worstLoss = 0;

        game.players.forEach(p => {
          let owned = 0;
          STATION_IDS.forEach(sid => {
            STATIONS[sid].properties.forEach(pr => {
              if (pr.owner === p.idx) owned++;
            });
          });
          if (owned === 0) {
            lines.push(`${p.name}: 被害なし`);
            return;
          }
          const rawFee = Math.min(6000, owned * 600);
          if (tryConsumeShield(p)) {
            lines.push(`${p.name}: 🛡️防災カードで回避！`);
          } else {
            p.money -= rawFee;
            deltaMap[p.idx] = -rawFee;
            lines.push(`${p.name}: 点検費 −${rawFee.toLocaleString()}万`);
            if (rawFee > worstLoss) { worstLoss = rawFee; worstIdx = p.idx; }
          }
        });

        // 最も負担が大きかったプレイヤーへ防災カードを1枚支給
        let reliefNote = '';
        if (worstIdx >= 0) {
          game.players[worstIdx].cards.push('disaster_shield');
          reliefNote = `\n（お見舞い：${game.players[worstIdx].name} に防災カード配布）`;
        }

        news = {
          sub: '🏗 INFRASTRUCTURE CHECK & RECOVERY',
          main: '🏗 都市型地震・インフラ点検！',
          desc: `所有物件の点検費が発生（上限6,000万）。\n${lines.join(' ／ ')}${reliefNote}\n✨ 復興ブームで次の決算は全物件 1.3倍！`,
          deltaMap,
          boom: {
            id: 'recovery', title: '✨ 復興ブーム 全物件1.3倍',
            desc: '全物件の収益1.3倍', lineIds: ['ALL'], mult: 1.3, turnsLeft: 2
          }
        };
      }
    }
  }

  if (news || isFeverStart) {
    game.phase = 'INTRO';
    netManager.broadcastGameState();
  }

  if (news) {
    if (news.boom) game.activeBoom = news.boom;
    if (news.disaster) game.activeDisaster = news.disaster;
    syncWorldVisuals();
    updateHUD();
    emitSound('newsAlert');
    setStatus(`📰 ${news.main}`);
    await syncCutinWaitAll(news.sub, news.main, news.desc, 8, news.deltaMap || null);
  }

  if (isFeverStart) {
    emitSound('fanfare');
    const bonus = getGoalBonus(game.turn, game.maxTurns);
    setStatus(`🔥 ラスト3ターン突入！ゴールボーナス2倍（${bonus.toLocaleString()}万円）！`);
    await syncCutinWaitAll(
      'FINAL SPURT!!',
      '🔥 ラスト3ターン突入！',
      `ここから最終ターンまで\nゴール到着ボーナスが 2倍（${bonus.toLocaleString()}万円）になります！`,
      7
    );
  }
}

export async function startTurn() {
  const p = game.players[game.currentPlayerIdx];
  if (!p) return;

  if (game.currentPlayerIdx === 0) {
    await runRoundNewsIfNeeded();
  }

  game.phase = 'IDLE';
  game.prevStationId = null;
  game.candidateStations = [];
  syncWorldVisuals();
  panCameraToStation(p.stationId, true);
  updateHUD();

  const cal = formatCalendar(game.turn, game.maxTurns);
  const distToDest = getShortestDistances(p.stationId)[game.destId];
  const devilNote = game.devilOwnerIdx === p.idx ? ' ※😈憑依中！' : '';
  const statusText = `${cal.year}年${cal.month}月：${p.name}の番（目的地 ${STATIONS[game.destId]?.name || ''} まであと${distToDest}マス${devilNote}）`;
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

// サイコロ開始（1〜6指定・雪減速・全画面同期対応）
export function rollDice(count, cardIdx = -1, cardName = '', options = {}) {
  const p = game.players[game.currentPlayerIdx];
  if (!p) return;
  const isCpu = p.type !== 'HUMAN';
  const forcedRolls = Array.isArray(options.forcedRolls) && options.forcedRolls.length > 0
    ? options.forcedRolls
    : null;
  const autoRollImmediate = !!options.autoRollImmediate || !!forcedRolls;

  // 記録的大雪による減速判定（1〜6指定カードは雪を無視！）
  let maxDie = Number(options.maxDie) || 6;
  if (!forcedRolls && maxDie === 6 && game.activeDisaster?.kind === 'SNOW') {
    const st = STATIONS[p.stationId];
    if (st && st.x <= (game.activeDisaster.areaWestX ?? WEST_SNOW_X)) {
      if (!netManager.isGuest() && tryConsumeShield(p)) {
        emitSound('shield');
        const sMsg = `🛡️ ${p.name} は振替・防災カードで雪の減速を回避した！`;
        setStatus(sMsg);
        netManager.broadcastEvent({ kind: 'BANNER', theme: 'news', title: '🛡️ 防災カード発動！', desc: sMsg, durationMs: 1800 });
        showAutoBanner('news', '🛡️ 防災カード発動！', sMsg, 1800);
      } else if (!netManager.isGuest() || !p.cards.includes('disaster_shield')) {
        maxDie = 3;
      }
    }
  }

  game.phase = 'DICE_SHUFFLE';
  panCameraToStation(p.stationId, true);

  if (netManager.isGuest()) {
    netManager.sendPlayerAction({
      type: 'BEGIN_DICE',
      count,
      cardIdx,
      cardName,
      forcedRolls,
      maxDie,
      autoRollImmediate
    });
  } else if (netManager.isHost()) {
    const msg = forcedRolls
      ? `🎯 ${p.name} が「${cardName}」で「${forcedRolls[0]}」を指定！`
      : cardName
        ? `🃏 ${p.name} が「${cardName}」を使用！サイコロ×${count}を振ります！`
        : maxDie < 6
          ? `☃ 大雪で減速！${p.name} がサイコロ（最大${maxDie}）を選択中...`
          : `🎲 ${p.name} がサイコロを選択中...`;
    setStatus(msg);
    netManager.broadcastGameState();
    netManager.broadcastEvent({ kind: 'STATUS', text: msg, focusStation: p.stationId });
    if (!autoRollImmediate) {
      netManager.broadcastEvent({
        kind: 'DICE_SYNC',
        state: 'SHUFFLING',
        count,
        actorSlot: p.slotIndex,
        actorName: p.name,
        focusStation: p.stationId
      });
    }
  } else if (cardName) {
    setStatus(forcedRolls ? `🎯 ${p.name} が「${cardName}」で「${forcedRolls[0]}」を指定！` : `🃏 ${p.name} が「${cardName}」を使用！`);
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
      forcedRolls,
      maxDie,
      autoRollImmediate,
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

function filterSuspendedCandidates(player, currSt, candidates) {
  if (game.activeDisaster?.kind !== 'SUSPEND_LINE') return candidates;
  const suspendedId = game.activeDisaster.lineIds?.[0];
  if (!suspendedId) return candidates;
  // 現在の駅が運転見合わせ路線のみなら脱出を許可（閉じ込め防止）
  if (currSt.lines.length <= 1 && currSt.lines[0] === suspendedId) return candidates;

  const open = candidates.filter(nid => {
    const nextSt = STATIONS[nid];
    if (!nextSt) return false;
    const common = currSt.lines.filter(l => nextSt.lines.includes(l));
    return !(common.length > 0 && common.every(l => l === suspendedId));
  });

  if (open.length === 0) return candidates; // 詰み防止フォールバック
  if (open.length < candidates.length) {
    if (player.cards.includes('disaster_shield')) {
      return candidates; // 防災・振替カード所持中は全候補から選べる
    }
  }
  return open;
}

function stepMove() {
  const p = game.players[game.currentPlayerIdx];
  if (game.remainingSteps <= 0) {
    onArriveStation();
    return;
  }

  const currSt = STATIONS[p.stationId];
  let nextCandidates = currSt.neighbors.filter(id => id !== game.prevStationId);
  if (nextCandidates.length === 0) nextCandidates = [...currSt.neighbors];
  nextCandidates = filterSuspendedCandidates(p, currSt, nextCandidates);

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
  // 運転見合わせ区間へ振替カードで強行突破した場合は1枚消費
  const p = game.players[game.currentPlayerIdx];
  if (p && game.activeDisaster?.kind === 'SUSPEND_LINE') {
    const suspendedId = game.activeDisaster.lineIds?.[0];
    const currSt = STATIONS[p.stationId];
    const nextSt = STATIONS[stationId];
    if (currSt && nextSt && suspendedId) {
      const common = currSt.lines.filter(l => nextSt.lines.includes(l));
      const isOnlySuspended = common.length > 0 && common.every(l => l === suspendedId);
      const isEscapeOnly = currSt.lines.length <= 1 && currSt.lines[0] === suspendedId;
      if (isOnlySuspended && !isEscapeOnly && tryConsumeShield(p)) {
        emitSound('shield');
        const msg = `🛡️ ${p.name} は振替・防災カードで見合わせ区間を通過！`;
        setStatus(msg);
        netManager.broadcastEvent({ kind: 'BANNER', theme: 'news', title: '🛡️ 振替輸送発動！', desc: msg, durationMs: 1800 });
        showAutoBanner('news', '🛡️ 振替輸送発動！', msg, 1800);
      }
    }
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

  // 1. 豪雨・台風の停車ペナルティ（1ターン1回・防災カードで回避可）
  if (game.activeDisaster?.kind === 'RAIN' && st.lines.some(l => RAIN_LINES.includes(l))) {
    if (tryConsumeShield(p)) {
      emitSound('shield');
      await syncBanner('news', '🛡️ 防災カードで回避！', `${p.name} は豪雨の足止め費を無効化しました！`, 2000);
    } else {
      const fee = Math.min(Math.max(0, p.money), 2000);
      if (fee > 0) {
        p.money -= fee;
        emitSound('minusEvent');
        await syncBanner('minus', `🌧 豪雨足止め −${fee.toLocaleString()}万円`, `${p.name}：${st.name}駅周辺で増水による足止め費が発生`, 2200, { [p.idx]: -fee });
      }
    }
  } else if (game.activeDisaster?.kind === 'TYPHOON' && st.id.startsWith('haneda_')) {
    if (tryConsumeShield(p)) {
      emitSound('shield');
      await syncBanner('news', '🛡️ 防災カードで回避！', `${p.name} は羽田空港の台風修繕費を無効化しました！`, 2000);
    } else {
      const fee = Math.min(Math.max(0, p.money), 3000);
      if (fee > 0) {
        p.money -= fee;
        emitSound('minusEvent');
        await syncBanner('minus', `🌀 台風修繕費 −${fee.toLocaleString()}万円`, `${p.name}：羽田空港の設備点検費が発生`, 2200, { [p.idx]: -fee });
      }
    }
  }

  // 2. 目的地ゴール判定＆次の目的地抽選
  if (p.stationId === game.destId) {
    const bonus = getGoalBonus(game.turn, game.maxTurns);
    const feverTag = isLastThreeTurns(game.turn, game.maxTurns) ? '（🔥ラスト2倍！）' : '';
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

    setStatus(`🎉 ${p.name} が目的地 ${st.name} に一番乗り！（＋${bonus.toLocaleString()}万円）😈は ${game.players[farthesIdx].name} へ！`);
    await syncCutinWaitAll(
      'GOAL BONUS!!',
      `🎉 ${p.name} が目的地 ${st.name} に一番乗り！`,
      `到着ボーナス ＋${bonus.toLocaleString()}万円${feverTag}！\n一番遠い ${game.players[farthesIdx].name} に😈が憑依！`,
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
      const waitMsg = `🏢 ${p.name} が ${st.name}駅 で物件購入・駅イベントを選択中...`;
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
    await syncBanner('plus', `✨ 臨時収入 ＋${ev.amount.toLocaleString()}万円！`, `${player.name}：${ev.title}`, 2400, { [player.idx]: ev.amount });
  } else if (r < 0.65) {
    const ev = MINUS_STATION_EVENTS[Math.floor(Math.random() * MINUS_STATION_EVENTS.length)];
    player.money -= ev.amount;
    emitSound('minusEvent');
    const msg = `💀 ${player.name}：${ev.title}（−${ev.amount.toLocaleString()}万円）`;
    setStatus(msg);
    await syncBanner('minus', `💀 ハプニング −${ev.amount.toLocaleString()}万円…`, `${player.name}：${ev.title}`, 2400, { [player.idx]: -ev.amount });
  } else {
    const cardKey = EVENT_CARD_POOL[Math.floor(Math.random() * EVENT_CARD_POOL.length)];
    const cardDef = CARD_DEFS[cardKey];
    player.cards.push(cardKey);
    updateHUD();
    emitSound('plusEvent');
    const msg = `🃏 ${player.name}：「${cardDef.name}」を手に入れた！`;
    setStatus(msg);
    await syncBanner('plus', `🃏 「${cardDef.name}」獲得！`, `${player.name}：${cardDef.desc}`, 2300);
  }
}

async function checkStationMonopoly(st, ownerIdx) {
  const isMono = st.properties.every(pr => pr.owner === ownerIdx);
  if (isMono) {
    document.getElementById('station-modal').classList.add('hidden');
    emitSound('fanfare');
    const msg = `🎊 ${game.players[ownerIdx].name} が ${st.name}駅 を独占！（決算収益2倍）`;
    setStatus(msg);
    await syncBanner('gold', `🎊 ${st.name}駅 独占達成！`, `${game.players[ownerIdx].name} が全物件を制覇！決算収益が2倍になります！`, 2500);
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
        <div class="prop-meta">価格:${prop.price.toLocaleString()}万 / 収益率:${Math.round(prop.rate * 100)}% (${ownerText})</div>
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
          }, 2600);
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

export async function useCard(p, def, cardIdx = -1, extra = {}) {
  if (def.type === 'DICE_2') {
    rollDice(2, cardIdx, def.name);
    return;
  }
  if (def.type === 'DICE_3') {
    rollDice(3, cardIdx, def.name);
    return;
  }
  if (def.type === 'PICK_DICE') {
    const val = Math.max(1, Math.min(6, Number(extra.pickedVal) || 1));
    rollDice(1, cardIdx, def.name, { forcedRolls: [val], autoRollImmediate: true });
    return;
  }
  if (def.type === 'PASSIVE_SHIELD') return;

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
  const isTyphoon = game.activeDisaster?.kind === 'TYPHOON';

  // 1〜6指定カード：ゴール圏内なら高確率でピッタリ到着を狙う
  if (dist >= 1 && dist <= 6 && (cpu.type !== 'CPU_1' || Math.random() < 0.6)) {
    const exactIdx = cpu.cards.indexOf('exact_move');
    if (exactIdx !== -1) {
      cpu.cards.splice(exactIdx, 1);
      useCard(cpu, CARD_DEFS.exact_move, -1, { pickedVal: dist });
      return;
    }
  }

  if (!isTyphoon && cpu.type !== 'CPU_1' && dist >= 8) {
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
      await syncBanner('devil', '😈 デビル空振り！', `${p.name} はお金を持っていなかったため被害なし！`, 2200);
    } else {
      const ev = DEVIL_EVENTS[Math.floor(Math.random() * DEVIL_EVENTS.length)];
      const rawPenalty = Math.round((ev.min + Math.random() * (ev.max - ev.min)) / 100) * 100;
      const penalty = Math.min(p.money, rawPenalty);
      p.money -= penalty;
      const msg = `😈 デビル悪行（${p.name}）：${ev.text}（−${penalty.toLocaleString()}万円）`;
      setStatus(msg);
      await syncBanner('devil', `😈 デビル悪行 −${penalty.toLocaleString()}万円！`, `${p.name}：${ev.text}`, 2400, { [p.idx]: -penalty });
    }
  }

  game.currentPlayerIdx++;
  if (game.currentPlayerIdx >= game.players.length) {
    game.currentPlayerIdx = 0;

    // 決算は案①：6・9・12月は小配当(0.30倍)、3月は年度末本決算(1.0倍)
    const cal = formatCalendar(game.turn, game.maxTurns);
    const isFinalTurn = game.turn >= game.maxTurns;
    const isAnnual = cal.month === 3;
    const isQuarter = cal.month === 6 || cal.month === 9 || cal.month === 12;

    if (isAnnual || isQuarter || isFinalTurn) {
      const baseMult = isAnnual ? 1.0 : 0.30;
      const gains = applyDividend(baseMult);
      const deltaMap = {};
      gains.forEach((g, idx) => { deltaMap[idx] = g; });
      updateHUD();
      emitSound('fanfare');

      const summary = game.players.map((pl, idx) => `${pl.name}:＋${gains[idx].toLocaleString()}万`).join(' ／ ');
      const title = isFinalTurn
        ? (isAnnual ? `🏁 ${cal.year}年目 年度末・最終決算！` : `🏁 最終決算！（${cal.year}年${cal.month}月）`)
        : isAnnual
          ? `💰 ${cal.year}年目 本決算！（3月）`
          : `💰 四半期配当！（${cal.year}年${cal.month}月）`;
      const modNote = getDividendModNote();
      const desc = `収益倍率：${isAnnual ? '100%（本決算）' : '30%（小配当）'} ／ 独占駅はさらに2倍！${modNote}\n${summary}`;

      setStatus(`${title}（${summary}）`);
      await syncCutinWaitAll(
        isAnnual ? 'ANNUAL SETTLEMENT!!' : 'QUARTERLY DIVIDEND',
        title,
        desc,
        8,
        deltaMap
      );
    }

    if (isFinalTurn) {
      finishGame();
      return;
    }
    game.turn++;
  }
  setTimeout(startTurn, 400);
}

function getDividendModNote() {
  const notes = [];
  if (game.activeBoom) notes.push(`【${game.activeBoom.title}】`);
  if (game.activeDisaster?.kind === 'RAIN') notes.push('【豪雨:京急/南武半減】');
  if (game.activeDisaster?.kind === 'HEATWAVE') notes.push('【猛暑:都心-25%/郊外+20%】');
  return notes.length > 0 ? `\n${notes.join(' ')}` : '';
}

function applyDividend(baseMult = 1.0) {
  const gains = game.players.map(() => 0);
  const boom = game.activeBoom;
  const dis = game.activeDisaster;

  STATION_IDS.forEach(id => {
    const st = STATIONS[id];
    const owners = st.properties.map(pr => pr.owner);
    const isMonopoly = owners[0] !== null && owners.every(o => o === owners[0]);
    const stTotal = getStationTotalPrice(st);

    let eventMult = 1.0;
    if (boom && (boom.lineIds.includes('ALL') || st.lines.some(l => boom.lineIds.includes(l)))) {
      eventMult *= boom.mult;
    }
    if (dis?.kind === 'RAIN' && st.lines.some(l => RAIN_LINES.includes(l))) {
      eventMult *= 0.5;
    } else if (dis?.kind === 'HEATWAVE') {
      if (stTotal >= 42000) eventMult *= 0.75;
      else if (stTotal < 9000) eventMult *= 1.20;
    }

    st.properties.forEach(pr => {
      if (pr.owner !== null) {
        const monoMult = isMonopoly ? 2 : 1;
        const income = Math.round(pr.price * pr.rate * monoMult * baseMult * eventMult);
        game.players[pr.owner].money += income;
        gains[pr.owner] += income;
      }
    });
  });
  return gains;
}

// 最終決算は endTurn() 側で1回のみ実施済み（二重決算防止）
function finishGame() {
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
