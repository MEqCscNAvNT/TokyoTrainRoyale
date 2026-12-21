import * as THREE from 'three';
import { scene, camTarget, camZoom, isMobileDevice } from './scene3d.js';
import { game } from './state.js';
import { sfx } from './sound.js';

function createDiceFaceTexture(num) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 120, 120);

  const pips = {
    1: [[64, 64]],
    2: [[36, 36], [92, 92]],
    3: [[34, 34], [64, 64], [94, 94]],
    4: [[36, 36], [92, 36], [36, 92], [92, 92]],
    5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
    6: [[36, 32], [92, 32], [36, 64], [92, 64], [36, 96], [92, 96]]
  };
  ctx.fillStyle = num === 1 ? '#dc2626' : '#0f172a';
  const r = num === 1 ? 18 : 12;
  pips[num].forEach(([px, py]) => {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  });
  return new THREE.CanvasTexture(canvas);
}

const diceMaterials = [3, 4, 1, 6, 2, 5].map(
  n => new THREE.MeshLambertMaterial({ map: createDiceFaceTexture(n) })
);
const diceGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const diceMeshes = [0, 1, 2].map(() => {
  const m = new THREE.Mesh(diceGeo, diceMaterials);
  m.castShadow = !isMobileDevice;
  m.visible = false;
  scene.add(m);
  return m;
});

const DICE_TARGET_ROT = {
  1: { x: 0.45, y: 0, z: 0 },
  2: { x: -Math.PI / 2 + 0.45, y: 0, z: 0 },
  3: { x: 0.45, y: 0, z: Math.PI / 2 },
  4: { x: 0.45, y: 0, z: -Math.PI / 2 },
  5: { x: Math.PI / 2 + 0.45, y: 0, z: 0 },
  6: { x: Math.PI + 0.45, y: 0, z: 0 }
};

export const diceAnim = {
  state: 'HIDDEN', // 'HIDDEN' | 'SHUFFLING' | 'ROLLING' | 'STOPPED'
  count: 1,
  rolls: [],
  total: 0,
  isController: false,
  actorName: '',
  onComplete: null,
  onRollStarted: null
};

let cpuTimer = null;
let rollStopTimer = null;
let rollHideTimer = null;

function clearDiceTimers() {
  if (cpuTimer) { clearTimeout(cpuTimer); cpuTimer = null; }
  if (rollStopTimer) { clearTimeout(rollStopTimer); rollStopTimer = null; }
  if (rollHideTimer) { clearTimeout(rollHideTimer); rollHideTimer = null; }
}

function setLabelsVisible(visible) {
  const layer = document.getElementById('labels-layer');
  if (layer) layer.style.opacity = visible ? '1' : '0';
}

function _runRollSequence(notifyComplete) {
  const badge = document.getElementById('dice-result-badge');
  badge.textContent = diceAnim.actorName
    ? `🎲 ${diceAnim.actorName}：コロコロ...`
    : '🎲 コロコロ...';

  rollStopTimer = setTimeout(() => {
    rollStopTimer = null;
    diceAnim.state = 'STOPPED';
    for (let i = 0; i < diceAnim.count; i++) {
      const val = diceAnim.rolls[i] || 1;
      const rot = DICE_TARGET_ROT[val] || DICE_TARGET_ROT[1];
      diceMeshes[i].rotation.set(rot.x, rot.y, rot.z);
    }
    badge.textContent = diceAnim.count > 1
      ? `🎲 [${diceAnim.rolls.join(' + ')}] ＝ ${diceAnim.total}！`
      : `🎲 出目：${diceAnim.total}！`;
  }, 450);

  rollHideTimer = setTimeout(() => {
    rollHideTimer = null;
    const cb = notifyComplete ? diceAnim.onComplete : null;
    const resultTotal = diceAnim.total;
    forceHideDice();
    if (cb) cb(resultTotal);
  }, 1250);
}

// 1. 操作者本人（またはホスト上のCPU）用：シャッフル開始
export function startDiceShuffle(count, onComplete, options = {}) {
  clearDiceTimers();
  const isController = !!options.isController;
  const isCpuOnHost = !!options.isCpuOnHost;
  const actorName = options.actorName || game.players[game.currentPlayerIdx]?.name || '';
  const forcedRolls = Array.isArray(options.forcedRolls) && options.forcedRolls.length > 0
    ? options.forcedRolls
    : null;
  const maxDie = Math.max(1, Math.min(6, Number(options.maxDie) || 6));
  const autoRollImmediate = !!options.autoRollImmediate;

  game.phase = 'DICE_SHUFFLE';
  const rolls = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const r = forcedRolls
      ? Math.max(1, Math.min(6, Number(forcedRolls[i]) || 1))
      : (Math.floor(Math.random() * maxDie) + 1);
    rolls.push(r);
    total += r;
  }

  diceAnim.state = 'SHUFFLING';
  diceAnim.count = count;
  diceAnim.rolls = rolls;
  diceAnim.total = total;
  diceAnim.isController = isController;
  diceAnim.actorName = actorName;
  diceAnim.onComplete = onComplete;
  diceAnim.onRollStarted = options.onRollStarted || null;

  setLabelsVisible(false);
  for (let i = 0; i < 3; i++) diceMeshes[i].visible = i < count;

  const overlay = document.getElementById('dice-overlay');
  const badge = document.getElementById('dice-result-badge');
  overlay.style.opacity = '1';

  if (autoRollImmediate) {
    stopAndRollDice();
    return;
  }

  const snowNote = maxDie < 6 ? `【☃雪で最大${maxDie}】` : '';
  if (isController) {
    badge.textContent = count > 1
      ? `👆 タップで転がす！（サイコロ×${count}）${snowNote}`
      : `👆 タップでサイコロを転がす！${snowNote}`;
  } else {
    badge.textContent = count > 1
      ? `🎲 ${actorName} サイコロ×${count}回転中...${snowNote}`
      : `🎲 ${actorName} サイコロ回転中...${snowNote}`;
    if (isCpuOnHost) {
      cpuTimer = setTimeout(() => {
        cpuTimer = null;
        if (diceAnim.state === 'SHUFFLING') stopAndRollDice();
      }, 700);
    }
  }
}

// 2. 操作者本人（またはホスト上のCPU）用：タップで転がして出目確定
export function stopAndRollDice(onHudUpdate) {
  if (diceAnim.state !== 'SHUFFLING') return;
  clearDiceTimers();

  diceAnim.state = 'ROLLING';
  game.phase = 'ROLLING';
  sfx.diceRoll();
  if (onHudUpdate) onHudUpdate();

  if (diceAnim.onRollStarted) {
    diceAnim.onRollStarted({
      count: diceAnim.count,
      rolls: [...diceAnim.rolls],
      total: diceAnim.total
    });
  }

  _runRollSequence(true);
}

// 3. 観戦側用：他プレイヤーのサイコロシャッフルを画面に同期表示
export function startSpectatorDiceShuffle(count, actorName = '') {
  clearDiceTimers();
  diceAnim.state = 'SHUFFLING';
  diceAnim.count = Math.max(1, Math.min(3, count || 1));
  diceAnim.rolls = [];
  diceAnim.total = 0;
  diceAnim.isController = false;
  diceAnim.actorName = actorName;
  diceAnim.onComplete = null;
  diceAnim.onRollStarted = null;

  setLabelsVisible(false);
  for (let i = 0; i < 3; i++) diceMeshes[i].visible = i < diceAnim.count;

  const overlay = document.getElementById('dice-overlay');
  const badge = document.getElementById('dice-result-badge');
  overlay.style.opacity = '1';
  badge.textContent = diceAnim.count > 1
    ? `🎲 ${actorName} がサイコロ×${diceAnim.count}を選択中...`
    : `🎲 ${actorName} がサイコロを選択中...`;
}

// 4. 観戦側用：確定した出目でサイコロを転がして全員同じ目で止める
export function playSpectatorDiceRoll(count, rolls, total, actorName = '') {
  clearDiceTimers();
  diceAnim.state = 'ROLLING';
  diceAnim.count = Math.max(1, Math.min(3, count || 1));
  diceAnim.rolls = Array.isArray(rolls) && rolls.length > 0 ? rolls : [1];
  diceAnim.total = Number(total) || diceAnim.rolls.reduce((a, b) => a + b, 0);
  diceAnim.isController = false;
  diceAnim.actorName = actorName;
  diceAnim.onComplete = null;
  diceAnim.onRollStarted = null;

  setLabelsVisible(false);
  for (let i = 0; i < 3; i++) diceMeshes[i].visible = i < diceAnim.count;
  document.getElementById('dice-overlay').style.opacity = '1';

  sfx.diceRoll();
  _runRollSequence(false);
}

// 5. 強制非表示（移動開始時・切断リカバリー時）
export function forceHideDice() {
  clearDiceTimers();
  diceAnim.state = 'HIDDEN';
  diceAnim.isController = false;
  diceAnim.onComplete = null;
  diceAnim.onRollStarted = null;
  for (let i = 0; i < 3; i++) diceMeshes[i].visible = false;
  const overlay = document.getElementById('dice-overlay');
  if (overlay) overlay.style.opacity = '0';
  setLabelsVisible(true);
}

export function updateDiceAnimation(t) {
  if (diceAnim.state === 'HIDDEN') return;
  const activeDiceCount = diceAnim.count;
  const s = Math.max(0.75, Math.min(2.3, camZoom));
  const stepRot = isMobileDevice ? 2.0 : 1.0; // 30fpsでも回転速度を合わせる

  for (let i = 0; i < activeDiceCount; i++) {
    const m = diceMeshes[i];
    if (!m.visible) continue;
    m.scale.setScalar(s);
    const offsetX = (i - (activeDiceCount - 1) / 2) * 2.1 * s;
    const bounceY = diceAnim.state === 'ROLLING' ? Math.abs(Math.sin(t * 16 + i)) * 1.4 * s : 0;
    m.position.set(camTarget.x + offsetX, 5.2 * s + bounceY, camTarget.z + 1.2 * s);
    if (diceAnim.state === 'SHUFFLING' || diceAnim.state === 'ROLLING') {
      const speedMult = (diceAnim.state === 'SHUFFLING' ? 1.4 : 1.0) * stepRot;
      m.rotation.x += (0.28 + i * 0.03) * speedMult;
      m.rotation.y += 0.35 * speedMult;
      m.rotation.z += 0.21 * speedMult;
    }
  }
}
