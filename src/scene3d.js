import * as THREE from 'three';
import { LINES, STATIONS, STATION_IDS, PLAYER_COLORS, SEASON_THEMES } from './config.js';
import { game } from './state.js';

export const isMobileDevice =
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(hover: none)').matches);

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

export const renderer = new THREE.WebGLRenderer({
  antialias: !isMobileDevice,
  powerPreference: isMobileDevice ? 'low-power' : 'default'
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.25 : 2));
renderer.shadowMap.enabled = !isMobileDevice;
container.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.95));
const dirLight = new THREE.DirectionalLight(0xfffbeb, 0.85);
dirLight.position.set(18, 42, 22);
dirLight.castShadow = !isMobileDevice;
if (!isMobileDevice) {
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.near = 5;
  dirLight.shadow.camera.far = 140;
  const d = 65;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
}
scene.add(dirLight);

// 広域212駅対応ジオラマ大地（軽量 Lambert マテリアル）
const ground = new THREE.Mesh(
  new THREE.BoxGeometry(150, 1, 110),
  new THREE.MeshLambertMaterial({ color: 0xa7f3d0 })
);
ground.position.set(-20, -0.55, 2);
ground.receiveShadow = !isMobileDevice;
scene.add(ground);

// 山手線内・都心エリアプレート
const cityPlate = new THREE.Mesh(
  new THREE.CylinderGeometry(14.5, 15.0, 0.12, isMobileDevice ? 24 : 36),
  new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
);
cityPlate.position.set(3.5, 0.01, -1.5);
cityPlate.receiveShadow = !isMobileDevice;
scene.add(cityPlate);

// 東京湾・荒川・多摩川
const bayGroup = new THREE.Group();
const waterMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });

const innerBay = new THREE.Mesh(new THREE.BoxGeometry(22, 0.16, 36), waterMat);
innerBay.position.set(22, -0.02, 18);
innerBay.rotation.y = 0.28;
bayGroup.add(innerBay);

const southBay = new THREE.Mesh(new THREE.BoxGeometry(55, 0.16, 34), waterMat);
southBay.position.set(26, -0.02, 42);
bayGroup.add(southBay);
scene.add(bayGroup);

const arakawa = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 34), waterMat);
arakawa.position.set(24.5, 0.0, -8);
arakawa.rotation.y = -0.22;
scene.add(arakawa);

const tamagawa = new THREE.Mesh(new THREE.BoxGeometry(68, 0.14, 1.0), waterMat);
tamagawa.position.set(-24, 0.0, 15.5);
tamagawa.rotation.y = -0.36;
scene.add(tamagawa);

// 皇居緑地・高尾山
const parkMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(2.6, 2.8, 0.22, 16),
  new THREE.MeshLambertMaterial({ color: 0x22c55e })
);
parkMesh.position.set(6.5, 0.04, 0.5);
scene.add(parkMesh);

const takaoMountain = new THREE.Mesh(
  new THREE.ConeGeometry(4.2, 3.4, 10),
  new THREE.MeshLambertMaterial({ color: 0x16a34a })
);
takaoMountain.position.set(-76, 1.6, 2.0);
scene.add(takaoMountain);

export const stationLabels = {};
const buildingGroup = new THREE.Group();
const railEdges = [];
const suspendedRailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
let currentSeasonKey = 'spring';
let currentSuspendedLineId = null;
scene.add(buildingGroup);

// 建物用共有ジオメトリ・マテリアル（再構築時のメモリリーク防止）
const sharedBuildingGeo = new THREE.BoxGeometry(0.26, 1, 0.26);
const sharedBuildingMats = PLAYER_COLORS.map(c => new THREE.MeshLambertMaterial({ color: c.num }));

export function buildMapMeshes(onSelectBranch) {
  const labelsLayer = document.getElementById('labels-layer');
  const drawnEdges = new Set();

  // 線路用共有ジオメトリ＆色別マテリアル
  const railGeo = new THREE.BoxGeometry(0.20, 0.11, 1);
  const railMats = {};
  const getRailMat = (colorHex) => {
    if (!railMats[colorHex]) {
      railMats[colorHex] = new THREE.MeshLambertMaterial({ color: colorHex });
    }
    return railMats[colorHex];
  };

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
      const commonLines = s1.lines.filter(l => s2.lines.includes(l));
      const origMat = getRailMat(color);
      const rail = new THREE.Mesh(railGeo, origMat);
      rail.scale.z = len;
      rail.position.set((s1.x + s2.x) / 2, 0.08, (s1.z + s2.z) / 2);
      rail.rotation.y = Math.atan2(dx, dz);
      rail.userData = { origMat, commonLines };
      scene.add(rail);
      railEdges.push(rail);
    });
  });

  // 駅ノード用共有ジオメトリ・マテリアル
  const seg = isMobileDevice ? 12 : 18;
  const stationGeos = {
    S: new THREE.CylinderGeometry(0.48, 0.528, 0.22, seg),
    A: new THREE.CylinderGeometry(0.36, 0.396, 0.22, seg),
    B: new THREE.CylinderGeometry(0.25, 0.275, 0.22, seg)
  };
  const rimGeos = {
    S: new THREE.TorusGeometry(0.48, 0.035, 6, seg),
    A: new THREE.TorusGeometry(0.36, 0.035, 6, seg),
    B: new THREE.TorusGeometry(0.25, 0.035, 6, seg)
  };
  const stMatMajor = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const stMatMinor = new THREE.MeshLambertMaterial({ color: 0xf1f5f9 });
  const rimMatMajor = new THREE.MeshBasicMaterial({ color: 0xd97706 });
  const rimMatMinor = new THREE.MeshBasicMaterial({ color: 0x64748b });

  STATION_IDS.forEach(id => {
    const s = STATIONS[id];
    const isMajor = s.rank === 'S' || s.rank === 'A';
    const rKey = s.rank === 'S' ? 'S' : s.rank === 'A' ? 'A' : 'B';

    const mesh = new THREE.Mesh(stationGeos[rKey], isMajor ? stMatMajor : stMatMinor);
    mesh.position.set(s.x, 0.13, s.z);
    mesh.castShadow = !isMobileDevice;
    mesh.receiveShadow = !isMobileDevice;
    scene.add(mesh);

    const rim = new THREE.Mesh(rimGeos[rKey], isMajor ? rimMatMajor : rimMatMinor);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(s.x, 0.24, s.z);
    scene.add(rim);

    const label = document.createElement('div');
    label.className = `station-label ${isMajor ? 'major' : ''}`;
    label.textContent = s.name;
    label.style.display = 'none';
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
destGroup.visible = false;
export const destMarker = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.65, 0),
  new THREE.MeshLambertMaterial({ color: 0xdc2626, emissive: 0xef4444, emissiveIntensity: 0.45 })
);
destMarker.position.y = 1.5;
destGroup.add(destMarker);

const destBeam = new THREE.Mesh(
  new THREE.CylinderGeometry(0.16, 0.48, 3.6, 12),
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
      const mat = sharedBuildingMats[prop.owner] || sharedBuildingMats[0];
      const h = Math.min(3.4, 0.42 + Math.sqrt(prop.price / 1000) * 0.40);
      const bMesh = new THREE.Mesh(sharedBuildingGeo, mat);
      bMesh.scale.y = h;
      const angle = (idx * Math.PI * 0.65) + 0.4;
      bMesh.position.set(s.x + Math.cos(angle) * 0.62, h / 2 + 0.05, s.z + Math.sin(angle) * 0.62);
      bMesh.castShadow = !isMobileDevice;
      buildingGroup.add(bMesh);
    });
  });
}

export const playerMeshes = [];
export const devilMesh = new THREE.Mesh(
  new THREE.ConeGeometry(0.35, 0.8, 8),
  new THREE.MeshLambertMaterial({ color: 0x7e22ce, emissive: 0x6b21a8 })
);
devilMesh.visible = false;
scene.add(devilMesh);

const sharedTrainGeo = new THREE.BoxGeometry(0.46, 0.42, 0.80);
export function createTrainMesh(colorHex) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    sharedTrainGeo,
    new THREE.MeshLambertMaterial({ color: colorHex })
  );
  body.position.y = 0.35;
  body.castShadow = !isMobileDevice;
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

export function applySeasonTheme(seasonKey) {
  const theme = SEASON_THEMES[seasonKey] || SEASON_THEMES.spring;
  if (currentSeasonKey === theme.key) return;
  currentSeasonKey = theme.key;
  scene.background.setHex(theme.sky);
  ground.material.color.setHex(theme.ground);
  cityPlate.material.color.setHex(theme.plate);
  document.body.style.background = theme.bodyBg;
}

export function updateSuspendedLineVisuals(suspendedLineId) {
  const nextId = suspendedLineId || null;
  if (currentSuspendedLineId === nextId) return;
  currentSuspendedLineId = nextId;
  for (let i = 0; i < railEdges.length; i++) {
    const rail = railEdges[i];
    const cl = rail.userData.commonLines;
    const isBlocked = !!nextId && cl.length > 0 && cl.every(l => l === nextId);
    rail.material = isBlocked ? suspendedRailMat : rail.userData.origMat;
    rail.position.y = isBlocked ? 0.13 : 0.08;
  }
}
