import * as THREE from 'three';
import { scene, camTarget } from './scene3d.js';
import { game } from './state.js';

function createDiceFaceTexture(num) {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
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

const diceMaterials = [3, 4, 1, 6, 2, 5].map(n => new THREE.MeshStandardMaterial({ map: createDiceFaceTexture(n) }));
const diceMeshes = [0, 1, 2].map(() => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), diceMaterials);
  m.castShadow = true;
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

export const diceAnim = { state: 'HIDDEN', count: 1, rolls: [], total: 0, onComplete: null };

function setLabelsVisible(visible) {
  const layer = document.getElementById('labels-layer');
  if (layer) layer.style.opacity = visible ? '1' : '0';
}

export function startDiceShuffle(count, onComplete) {
  game.phase = 'DICE_SHUFFLE';
  const rolls = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const r = Math.floor(Math.random() * 6) + 1;
    rolls.push(r);
    total += r;
  }

  diceAnim.state = 'SHUFFLING';
  diceAnim.count = count;
  diceAnim.rolls = rolls;
  diceAnim.total = total;
  diceAnim.onComplete = onComplete;

  setLabelsVisible(false);
  for (let i = 0; i < 3; i++) diceMeshes[i].visible = i < count;

  const overlay = document.getElementById('dice-overlay');
  const badge = document.getElementById('dice-result-badge');
  overlay.style.opacity = '1';

  const p = game.players[game.currentPlayerIdx];
  if (p.type === 'HUMAN') {
    badge.textContent = count > 1 ? `👆 画面タップで転がす！（サイコロ×${count}）` : `👆 画面タップでサイコロを転がす！`;
  } else {
    badge.textContent = `🎲 ${p.name} サイコロ回転中...`;
    setTimeout(() => {
      if (diceAnim.state === 'SHUFFLING') stopAndRollDice();
    }, 700);
  }
}

export function stopAndRollDice(onHudUpdate) {
  if (diceAnim.state !== 'SHUFFLING') return;
  diceAnim.state = 'ROLLING';
  game.phase = 'ROLLING';
  if (onHudUpdate) onHudUpdate();

  const badge = document.getElementById('dice-result-badge');
  badge.textContent = '🎲 コロコロ...';

  setTimeout(() => {
    diceAnim.state = 'STOPPED';
    for (let i = 0; i < diceAnim.count; i++) {
      const rot = DICE_TARGET_ROT[diceAnim.rolls[i]];
      diceMeshes[i].rotation.set(rot.x, rot.y, rot.z);
    }
    badge.textContent = diceAnim.count > 1
      ? `🎲 [${diceAnim.rolls.join(' + ')}] ＝ ${diceAnim.total}！`
      : `🎲 出目：${diceAnim.total}！`;
  }, 450);

  setTimeout(() => {
    diceAnim.state = 'HIDDEN';
    for (let i = 0; i < 3; i++) diceMeshes[i].visible = false;
    document.getElementById('dice-overlay').style.opacity = '0';
    setLabelsVisible(true);
    if (diceAnim.onComplete) diceAnim.onComplete(diceAnim.total);
  }, 1250);
}

export function updateDiceAnimation(t) {
  const activeDiceCount = diceAnim.count;
  for (let i = 0; i < activeDiceCount; i++) {
    const m = diceMeshes[i];
    if (!m.visible) continue;
    const offsetX = (i - (activeDiceCount - 1) / 2) * 2.1;
    const bounceY = diceAnim.state === 'ROLLING' ? Math.abs(Math.sin(t * 16 + i)) * 1.4 : 0;
    m.position.set(camTarget.x + offsetX, 5.2 + bounceY, camTarget.z + 1.2);
    if (diceAnim.state === 'SHUFFLING' || diceAnim.state === 'ROLLING') {
      const speedMult = diceAnim.state === 'SHUFFLING' ? 1.4 : 1.0;
      m.rotation.x += (0.28 + i * 0.03) * speedMult;
      m.rotation.y += 0.35 * speedMult;
      m.rotation.z += 0.21 * speedMult;
    }
  }
}