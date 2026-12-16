import * as THREE from 'three';
import { LINES, STATIONS, STATION_IDS, PLAYER_COLORS } from './config.js';
import { game } from './state.js';

export const container = document.getElementById('canvas-container');
export const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbae6fd);

export const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 350);
export const CAM_OFFSET_Y = 22;
export const CAM_OFFSET_Z = 15;
export const camTarget = new THREE.Vector3(-5, 0, 1);
export const camDesiredTarget = new THREE.Vector3(-5, 0, 1);
export let camZoom = 1.0;

camera.position.set(camTarget.x, CAM_OFFSET_Y * camZoom, camTarget.z + CAM_OFFSET_Z * camZoom);
camera.lookAt(camTarget);

export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.95));
const dirLight = new THREE.DirectionalLight(0xfffbeb, 0.85);
dirLight.position.set(18, 42, 22);
dirLight.castShadow = true;
scene.add(dirLight);

// 広域210駅（1.35倍スケール）対応ジオラマ大地（千葉・埼玉・神奈川まで含む関東平野ベース）
const ground = new THREE.Mesh(
  new THREE.BoxGeometry(150, 1, 110),
  new THREE.MeshStandardMaterial({ color: 0xa7f3d0, roughness: 0.85 })
);
ground.position.set(-20, -0.55, 2);
ground.receiveShadow = true;
scene.add(ground);

// 山手線内・都心エリアプレート
const cityPlate = new THREE.Mesh(
  new THREE.CylinderGeometry(14.5, 15.0, 0.12, 36),
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 })
);
cityPlate.position.set(3.5, 0.01, -1.5);
cityPlate.receiveShadow = true;
scene.add(cityPlate);

// 東京湾（千葉・総武線側を陸地として残し、東京駅〜品川〜羽田の南東側だけを海にする）
const bayGroup = new THREE.Group();
const waterMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.25 });

// 1. 東京湾奥部（新橋・品川・羽田の東側〜千葉の西岸の間）
const innerBay = new THREE.Mesh(new THREE.BoxGeometry(22, 0.16, 36), waterMat);
innerBay.position.set(22, -0.02, 18);
innerBay.rotation.y = 0.28; // 東京湾の海岸線に合わせて少し傾ける
bayGroup.add(innerBay);

// 2. 東京湾南部（羽田空港のさらに南東側へ広がる海）
const southBay = new THREE.Mesh(new THREE.BoxGeometry(55, 0.16, 34), waterMat);
southBay.position.set(26, -0.02, 42);
bayGroup.add(southBay);

scene.add(bayGroup);

// 荒川（北千住〜平井・新小岩付近を流れる川）
const arakawa = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 34), waterMat);
arakawa.position.set(24.5, 0.0, -8);
arakawa.rotation.y = -0.22;
scene.add(arakawa);

// 多摩川（羽田〜六郷土手〜登戸〜立川付近の都県境を流れる川）
const tamagawa = new THREE.Mesh(new THREE.BoxGeometry(68, 0.14, 1.0), waterMat);
tamagawa.position.set(-24, 0.0, 15.5);
tamagawa.rotation.y = -0.36;
scene.add(tamagawa);

// 皇居緑地
const parkMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(2.6, 2.8, 0.22, 20),
  new THREE.MeshStandardMaterial({ color: 0x22c55e })
);
parkMesh.position.set(6.5, 0.04, 0.5);
scene.add(parkMesh);

// 高尾山
const takaoMountain = new THREE.Mesh(
  new THREE.ConeGeometry(4.2, 3.4, 12),
  new THREE.MeshStandardMaterial({ color: 0x16a34a })
);
takaoMountain.position.set(-76, 1.6, 2.0);
scene.add(takaoMountain);

export const stationLabels = {};
const buildingGroup = new THREE.Group();
scene.add(buildingGroup);

export function buildMapMeshes(onSelectBranch) {
  const labelsLayer = document.getElementById('labels-layer');
  const drawnEdges = new Set();

  STATION_IDS.forEach(id => {
    const s1 = STATIONS[id];
    s1.neighbors.forEach(nid => {
      if (!STATIONS[nid]) return;
      const key = [id, nid].sort().join('--');
      if (drawnEdges.has(key)) return;
      drawnEdges.add(key);

      const s2 = STATIONS[nid];
      const commonLine = s1.lines.find(l => s2.lines.includes(l)) || s1.lines[0];
      const hexStr = LINES[commonLine]?.color || '#64748b';
      const color = parseInt(hexStr.replace('#', '0x'), 16);

      const dx = s2.x - s1.x;
      const dz = s2.z - s1.z;
      const len = Math.hypot(dx, dz);
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.20, 0.11, len),
        new THREE.MeshStandardMaterial({ color })
      );
      rail.position.set((s1.x + s2.x) / 2, 0.08, (s1.z + s2.z) / 2);
      rail.rotation.y = Math.atan2(dx, dz);
      scene.add(rail);
    });
  });

  STATION_IDS.forEach(id => {
    const s = STATIONS[id];
    const isMajor = s.rank === 'S' || s.rank === 'A';
    const radius = s.rank === 'S' ? 0.48 : s.rank === 'A' ? 0.36 : 0.25;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius * 1.1, 0.22, 20),
      new THREE.MeshStandardMaterial({ color: isMajor ? 0xffffff : 0xf1f5f9 })
    );
    mesh.position.set(s.x, 0.13, s.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.035, 8, 20),
      new THREE.MeshBasicMaterial({ color: isMajor ? 0xd97706 : 0x64748b })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(s.x, 0.24, s.z);
    scene.add(rim);

    const label = document.createElement('div');
    label.className = `station-label ${isMajor ? 'major' : ''}`;
    label.textContent = s.name;
    label.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (game.phase === 'SELECT_BRANCH' && game.candidateStations.includes(id)) {
        onSelectBranch(id);
      }
    });
    labelsLayer.appendChild(label);
    stationLabels[id] = label;
  });
}

// 目的地マーカー
export const destGroup = new THREE.Group();
export const destMarker = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.65, 0),
  new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0xef4444, emissiveIntensity: 0.5 })
);
destMarker.position.y = 1.5;
destGroup.add(destMarker);

const destBeam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.16, 0.48, 3.6, 16),
  new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.38 })
);
destBeam.position.y = 1.8;
destGroup.add(destBeam);
scene.add(destGroup);

export function rebuildPropertyBuildings() {
  while (buildingGroup.children.length > 0) buildingGroup.remove(buildingGroup.children[0]);
  STATION_IDS.forEach(id => {
    const s = STATIONS[id];
    s.properties.forEach((prop, idx) => {
      if (prop.owner === null) return;
      const color = PLAYER_COLORS[prop.owner].num;
      const h = 0.55 + (prop.price / 3000) * 0.45;
      const bMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, h, 0.26),
        new THREE.MeshStandardMaterial({ color })
      );
      const angle = (idx * Math.PI * 0.65) + 0.4;
      bMesh.position.set(s.x + Math.cos(angle) * 0.62, h / 2 + 0.05, s.z + Math.sin(angle) * 0.62);
      bMesh.castShadow = true;
      buildingGroup.add(bMesh);
    });
  });
}

export const playerMeshes = [];
export const devilMesh = new THREE.Mesh(
  new THREE.ConeGeometry(0.35, 0.8, 8),
  new THREE.MeshStandardMaterial({ color: 0x7e22ce, emissive: 0x6b21a8 })
);
devilMesh.visible = false;
scene.add(devilMesh);

export function createTrainMesh(colorHex) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.42, 0.80),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.3 })
  );
  body.position.y = 0.35;
  body.castShadow = true;
  g.add(body);
  scene.add(g);
  return g;
}

export function panCameraToStation(stationId, force = false) {
  const s = STATIONS[stationId];
  if (!s) return;
  const dist = Math.hypot(s.x - camDesiredTarget.x, s.z - camDesiredTarget.z);
  if (force || dist > 7.5) {
    camDesiredTarget.set(s.x, 0, s.z);
  }
}

export function setCamZoom(val) {
  camZoom = Math.max(0.55, Math.min(3.2, val));
}

export function setupCameraControls() {
  let isDragging = false, lastX = 0, lastY = 0;
  let pinchDist = 0;

  container.addEventListener('pointerdown', (e) => {
    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const scale = 0.032 * camZoom;
    camDesiredTarget.x = Math.max(-78, Math.min(38, camDesiredTarget.x - dx * scale));
    camDesiredTarget.z = Math.max(-34, Math.min(34, camDesiredTarget.z - dy * scale));
  });
  window.addEventListener('pointerup', () => { isDragging = false; });
  container.addEventListener('wheel', (e) => {
    setCamZoom(camZoom + e.deltaY * 0.0012);
  }, { passive: true });
  container.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      if (pinchDist > 0) setCamZoom(camZoom - (d - pinchDist) * 0.004);
      pinchDist = d;
    }
  }, { passive: true });
  container.addEventListener('touchend', () => { pinchDist = 0; });
}