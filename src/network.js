import { STATIONS } from './config.js';
import { game } from './state.js';

class TrainStarWebRTCManager {
  constructor() {
    this.peer = null;
    this.role = null;       // 'host' | 'guest' | null
    this.localSlot = 0;     // 不変のスロット番号 (ホストは常に0、ゲストは1..3)
    this.roomCode = '';
    this.active = false;
    this.isMatchLocked = false;

    this.hostConns = new Map(); // slotIndex (1..3) -> DataConnection
    this.guestConn = null;
    this.lobbyHeartbeatTimer = null;

    // 全体カットインの「全員タップ待ち」管理（ホストのみ使用）
    this.pendingAck = null; // { syncId, ackedSlots: Set, resolve, timer }

    // 4スロットのロビー状態
    this.lobbySlots = [
      { slot: 0, type: 'human', name: 'プレイヤー1', connected: true },
      { slot: 1, type: 'off',   name: 'CPU(Lv.1)',   connected: false },
      { slot: 2, type: 'off',   name: 'CPU(Lv.2)',   connected: false },
      { slot: 3, type: 'off',   name: 'CPU(Lv.1)',   connected: false }
    ];
    this.maxTurns = 10;

    // コールバック
    this.onLobbyUpdated = null;
    this.onStartMatch = null;
    this.onRemoteState = null;
    this.onRemoteEvent = null;
    this.onGuestAction = null;
    this.onDisconnectNotice = null;
    this.onActivePlayerDisconnected = null;
  }

  isOnline() {
    return this.active;
  }

  isHost() {
    return this.active && this.role === 'host';
  }

  isGuest() {
    return this.active && this.role === 'guest';
  }

  // 現在の手番が自分の操作対象か（順番シャッフル後も slotIndex で一貫判定）
  isMyControllableTurn() {
    const currP = game.players[game.currentPlayerIdx];
    if (!currP) return false;
    if (!this.isOnline()) {
      return currP.type === 'HUMAN';
    }
    return currP.type === 'HUMAN' && currP.slotIndex === this.localSlot;
  }

  // 現在オンライン接続中の人間スロット一覧（ホスト自身含む）
  getConnectedHumanSlots() {
    if (!this.isOnline()) return [0];
    const slots = [0];
    for (const [slotIdx, conn] of this.hostConns.entries()) {
      if (conn && conn.open) slots.push(slotIdx);
    }
    return slots;
  }

  enterRoom(roomCode, myName, onStatus, onJoinedLobby, onError) {
    this.cleanup();
    this.roomCode = roomCode;
    const hostPeerId = `tokyo-train-star-${roomCode}-host`;

    if (typeof window.Peer === 'undefined') {
      onError('PeerJSライブラリの読み込みに失敗しました。通信環境を確認してください。');
      return;
    }

    onStatus(`ルーム ${roomCode} を確認中...`);

    const hostPeer = new window.Peer(hostPeerId, { debug: 0 });
    this.peer = hostPeer;

    hostPeer.on('open', () => {
      this.role = 'host';
      this.localSlot = 0;
      this.active = true;
      this.isMatchLocked = false;

      this.lobbySlots = [
        { slot: 0, type: 'human', name: myName || 'プレイヤー1', connected: true },
        { slot: 1, type: 'cpu_1', name: 'CPU(Lv.1)', connected: false },
        { slot: 2, type: 'off',   name: 'CPU(Lv.2)', connected: false },
        { slot: 3, type: 'off',   name: 'CPU(Lv.1)', connected: false }
      ];

      hostPeer.on('connection', (conn) => this.handleHostIncomingConnection(conn));

      this.lobbyHeartbeatTimer = setInterval(() => {
        if (this.isHost() && game.phase === 'LOBBY') {
          this.broadcastLobbyState();
        }
      }, 900);

      onJoinedLobby('host', 0, roomCode);
    });

    hostPeer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        hostPeer.destroy();
        this.role = 'guest';
        onStatus(`ホストへ接続中... (ルーム ${roomCode})`);

        const guestPeer = new window.Peer({ debug: 0 });
        this.peer = guestPeer;

        guestPeer.on('open', () => {
          const conn = guestPeer.connect(hostPeerId, {
            reliable: true,
            serialization: 'json'
          });
          this.guestConn = conn;
          this.setupGuestConnection(conn, roomCode, myName, onStatus, onJoinedLobby, onError);
        });

        guestPeer.on('error', (gErr) => {
          onError(`接続エラー: ${gErr.type || '通信に失敗しました'}`);
        });
      } else {
        onError(`接続エラー: ${err.type || '時間をおいて再試行してください'}`);
      }
    });
  }

  handleHostIncomingConnection(conn) {
    let assignedSlot = -1;

    const tryAssign = (guestName) => {
      if (assignedSlot !== -1) return;

      if (this.isMatchLocked) {
        conn.send({ t: 'reject', reason: 'このルームはすでに対戦開始済みです。' });
        setTimeout(() => { try { conn.close(); } catch (e) {} }, 200);
        return;
      }

      let openSlot = this.lobbySlots.findIndex((s, idx) => idx > 0 && s.type === 'off');
      if (openSlot === -1) {
        openSlot = this.lobbySlots.findIndex((s, idx) => idx > 0 && s.type.startsWith('cpu'));
      }

      if (openSlot === -1) {
        conn.send({ t: 'reject', reason: 'ルームが満員です（最大4人まで）。' });
        setTimeout(() => { try { conn.close(); } catch (e) {} }, 200);
        return;
      }

      assignedSlot = openSlot;
      this.hostConns.set(assignedSlot, conn);
      this.lobbySlots[assignedSlot] = {
        slot: assignedSlot,
        type: 'human',
        name: guestName || `プレイヤー${assignedSlot + 1}`,
        connected: true
      };

      conn.send({
        t: 'assign',
        slotIndex: assignedSlot,
        slots: this.lobbySlots,
        maxTurns: this.maxTurns
      });
      this.broadcastLobbyState();
      if (this.onLobbyUpdated) this.onLobbyUpdated();
    };

    conn.on('open', () => {
      tryAssign(null);
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'hello') {
        tryAssign(msg.name);
        if (assignedSlot !== -1) {
          if (msg.name) this.lobbySlots[assignedSlot].name = msg.name;
          conn.send({
            t: 'assign',
            slotIndex: assignedSlot,
            slots: this.lobbySlots,
            maxTurns: this.maxTurns
          });
          this.broadcastLobbyState();
          if (this.onLobbyUpdated) this.onLobbyUpdated();
        }
      } else if (msg.t === 'rename' && assignedSlot !== -1) {
        this.lobbySlots[assignedSlot].name = msg.name || `プレイヤー${assignedSlot + 1}`;
        this.broadcastLobbyState();
        if (this.onLobbyUpdated) this.onLobbyUpdated();
      } else if (msg.t === 'ack' && assignedSlot !== -1) {
        this.receiveCutinAck(msg.syncId, assignedSlot);
      } else if (msg.t === 'act' && assignedSlot !== -1) {
        if (this.onGuestAction) {
          this.onGuestAction({ ...msg.payload, senderSlot: assignedSlot });
        }
      }
    });

    const handleLeave = () => {
      if (assignedSlot === -1) return;
      if (this.hostConns.get(assignedSlot) === conn) {
        this.hostConns.delete(assignedSlot);
      }

      if (game.phase === 'LOBBY') {
        this.lobbySlots[assignedSlot] = {
          slot: assignedSlot,
          type: 'off',
          name: 'CPU(Lv.1)',
          connected: false
        };
        this.broadcastLobbyState();
        if (this.onLobbyUpdated) this.onLobbyUpdated();
      } else {
        // カットイン確認待ち中なら、切断者を除外して完了チェック
        this._checkPendingAckComplete();

        // 対戦中に切断した場合は slotIndex で検索し CPU Lv.2 へ自動引き継ぎ
        const p = game.players.find(pl => pl.slotIndex === assignedSlot);
        if (p && p.type === 'HUMAN') {
          p.type = 'CPU_2';
          p.name = `${p.name}(CPU代打)`;
          if (this.onDisconnectNotice) {
            this.onDisconnectNotice(`${p.name} が切断したためCPUが引き継ぎます`);
          }
          this.broadcastGameState();

          const currP = game.players[game.currentPlayerIdx];
          if (currP && currP.slotIndex === assignedSlot && this.onActivePlayerDisconnected) {
            this.onActivePlayerDisconnected(currP);
          }
        }
      }
    };

    conn.on('close', handleLeave);
    conn.on('error', handleLeave);
  }

  setupGuestConnection(conn, roomCode, myName, onStatus, onJoinedLobby, onError) {
    let joined = false;
    let helloTimer = null;

    conn.on('open', () => {
      onStatus('ホストにスロット割り当てを要求中...');
      conn.send({ t: 'hello', name: myName });
      helloTimer = setInterval(() => {
        if (!joined && conn.open) conn.send({ t: 'hello', name: myName });
        else clearInterval(helloTimer);
      }, 350);
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'reject') {
        clearInterval(helloTimer);
        onError(msg.reason || '入室できませんでした');
        this.cleanup();
        return;
      }

      if (msg.t === 'assign') {
        clearInterval(helloTimer);
        this.localSlot = msg.slotIndex;
        this.active = true;
        if (msg.slots) this.lobbySlots = msg.slots;
        if (msg.maxTurns) this.maxTurns = msg.maxTurns;
        if (!joined) {
          joined = true;
          onJoinedLobby('guest', this.localSlot, roomCode);
        }
        if (this.onLobbyUpdated) this.onLobbyUpdated();
      } else if (msg.t === 'lobby') {
        if (msg.slots) this.lobbySlots = msg.slots;
        if (msg.maxTurns) this.maxTurns = msg.maxTurns;
        if (this.onLobbyUpdated) this.onLobbyUpdated();
      } else if (msg.t === 'start') {
        if (msg.slots) this.lobbySlots = msg.slots;
        if (msg.maxTurns) this.maxTurns = msg.maxTurns;
        if (game.phase === 'LOBBY' && this.onStartMatch) {
          this.onStartMatch();
        }
      } else if (msg.t === 'st') {
        if (game.phase === 'LOBBY' && this.onStartMatch) {
          this.onStartMatch();
        }
        if (this.onRemoteState) this.onRemoteState(msg.state);
      } else if (msg.t === 'ev') {
        if (this.onRemoteEvent) this.onRemoteEvent(msg.event);
      }
    });

    const handleHostLost = () => {
      clearInterval(helloTimer);
      if (!joined) {
        onError('ホストとの接続が切れました。ルーム番号を確認してください。');
        this.cleanup();
      } else if (this.active) {
        this.active = false;
        if (this.onDisconnectNotice) {
          this.onDisconnectNotice('ホスト（1P）との通信が切断されました');
        }
      }
    };

    conn.on('close', handleHostLost);
    conn.on('error', handleHostLost);
  }

  broadcast(payload) {
    if (!this.isHost()) return;
    for (const conn of this.hostConns.values()) {
      if (conn && conn.open) {
        conn.send(payload);
      }
    }
  }

  broadcastLobbyState() {
    this.broadcast({
      t: 'lobby',
      slots: this.lobbySlots,
      maxTurns: this.maxTurns
    });
  }

  broadcastStartMatch() {
    this.isMatchLocked = true;
    const payload = { t: 'start', slots: this.lobbySlots, maxTurns: this.maxTurns };
    this.broadcast(payload);
    setTimeout(() => { if (this.isHost()) this.broadcast(payload); }, 120);
  }

  sendGuestRename(newName) {
    if (this.isGuest() && this.guestConn && this.guestConn.open) {
      this.guestConn.send({ t: 'rename', name: newName });
    }
  }

  sendPlayerAction(payload) {
    if (this.isGuest() && this.guestConn && this.guestConn.open) {
      this.guestConn.send({ t: 'act', payload });
    }
  }

  // カットインの確認タップ通知（ホストは自身を記録、ゲストはホストへ送信）
  sendCutinAck(syncId) {
    if (!syncId) return;
    if (this.isGuest() && this.guestConn && this.guestConn.open) {
      this.guestConn.send({ t: 'ack', syncId });
    } else if (this.isHost() || !this.isOnline()) {
      this.receiveCutinAck(syncId, 0);
    }
  }

  // ホスト側：全員のタップ完了またはタイムアウトまで待機するバリアPromiseを作成
  beginCutinAckBarrier(syncId, timeoutSec = 8) {
    if (this.pendingAck) {
      clearTimeout(this.pendingAck.timer);
      this.pendingAck.resolve();
      this.pendingAck = null;
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._finishPendingAck();
      }, (timeoutSec + 0.5) * 1000);

      this.pendingAck = {
        syncId,
        ackedSlots: new Set(),
        resolve,
        timer
      };
    });
  }

  receiveCutinAck(syncId, slotIdx) {
    if (!this.pendingAck || this.pendingAck.syncId !== syncId) return;
    this.pendingAck.ackedSlots.add(slotIdx);
    this._checkPendingAckComplete();
  }

  _checkPendingAckComplete() {
    if (!this.pendingAck) return;
    const requiredSlots = this.getConnectedHumanSlots();
    const allAcked = requiredSlots.every(s => this.pendingAck.ackedSlots.has(s));
    if (allAcked) {
      this._finishPendingAck();
    }
  }

  _finishPendingAck() {
    if (!this.pendingAck) return;
    const { syncId, resolve, timer } = this.pendingAck;
    clearTimeout(timer);
    this.pendingAck = null;
    if (this.isHost()) {
      this.broadcastEvent({ kind: 'CUTIN_DONE', syncId });
    }
    resolve();
  }

  broadcastGameState() {
    if (!this.isHost()) return;
    const propOwners = {};
    Object.values(STATIONS).forEach(st => {
      propOwners[st.id] = st.properties.map(pr => pr.owner);
    });

    const state = {
      phase: game.phase,
      turn: game.turn,
      maxTurns: game.maxTurns,
      currentPlayerIdx: game.currentPlayerIdx,
      destId: game.destId,
      devilOwnerIdx: game.devilOwnerIdx,
      remainingSteps: game.remainingSteps,
      candidateStations: game.candidateStations || [],
      players: game.players.map(p => ({
        idx: p.idx,
        slotIndex: p.slotIndex,
        name: p.name,
        type: p.type,
        stationId: p.stationId,
        money: p.money,
        cards: p.cards || []
      })),
      propOwners
    };
    this.broadcast({ t: 'st', state });
  }

  broadcastEvent(event) {
    if (!this.isHost()) return;
    this.broadcast({ t: 'ev', event });
  }

  cleanup() {
    clearInterval(this.lobbyHeartbeatTimer);
    this.lobbyHeartbeatTimer = null;
    if (this.pendingAck) {
      clearTimeout(this.pendingAck.timer);
      this.pendingAck.resolve();
      this.pendingAck = null;
    }
    this.active = false;
    this.role = null;
    this.localSlot = 0;
    this.isMatchLocked = false;

    for (const conn of this.hostConns.values()) {
      try { conn.close(); } catch (e) {}
    }
    this.hostConns.clear();

    if (this.guestConn) {
      try { this.guestConn.close(); } catch (e) {}
      this.guestConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (e) {}
      this.peer = null;
    }
  }
}

export const netManager = new TrainStarWebRTCManager();