import { STATIONS, STATION_IDS } from './config.js';

export const game = {
  maxTurns: 12,
  turn: 1,
  players: [],
  currentPlayerIdx: 0,
  destId: null,
  devilOwnerIdx: -1,
  phase: 'LOBBY',
  remainingSteps: 0,
  prevStationId: null,
  candidateStations: [],
  isStationEventLocked: false,
  activeBoom: null,      // { id, title, desc, lineIds, mult, turnsLeft }
  activeDisaster: null   // { id, title, desc, kind, lineIds, areaWestX, turnsLeft }
};

export function calcPlayerAssets(pIdx) {
  const p = game.players[pIdx];
  if (!p) return 0;
  let propVal = 0;
  STATION_IDS.forEach(id => {
    STATIONS[id].properties.forEach(pr => {
      if (pr.owner === pIdx) propVal += pr.price;
    });
  });
  return p.money + propVal;
}
