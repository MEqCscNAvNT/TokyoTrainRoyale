import { STATIONS, STATION_IDS } from './config.js';

export const game = {
  maxTurns: 10,
  turn: 1,
  players: [],
  currentPlayerIdx: 0,
  destId: 'haneda',
  devilOwnerIdx: -1,
  phase: 'LOBBY',
  remainingSteps: 0,
  prevStationId: null,
  candidateStations: [],
  isStationEventLocked: false
};

export function calcPlayerAssets(pIdx) {
  const p = game.players[pIdx];
  let propVal = 0;
  STATION_IDS.forEach(id => {
    STATIONS[id].properties.forEach(pr => {
      if (pr.owner === pIdx) propVal += pr.price;
    });
  });
  return p.money + propVal;
}