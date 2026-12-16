import * as THREE from 'three';
import {
  ARENA_MAP,
  CHARACTERS,
  CombatEvent,
  createKartState,
  DEFAULT_KART_STATS,
  DRIFT_CHARGE_TIME_TIER2,
  getCharacterById,
  JoinRoomAck,
  KartState,
  PHYSICS_FIXED_DT,
  PlayerInput,
  resolveKartVsKartsClient,
  RoomStateSnapshot,
  SimulationWorld,
  stepKartPhysics,
  WEAPON_META,
  WorldKartSnapshot,
  WorldStateSnapshot,
} from '@bumper-blitz/shared';
import { ArenaScene } from './game/ArenaScene';
import { AudioEngine } from './game/AudioEngine';
import { CharacterPreview } from './game/CharacterPreview';
import { FollowCamera } from './game/FollowCamera';
import { InputController } from './game/InputController';
import { KartMesh } from './game/KartMesh';
import { Minimap } from './game/Minimap';
import { RemoteKartInterpolator } from './game/RemoteKartInterpolator';
import { WeaponFX } from './game/WeaponFX';
import { NetworkClient } from './net/NetworkClient';
import { CharacterSelectUI } from './ui/CharacterSelect';
import { ShowcasePagesUI } from './ui/ShowcasePages';

type PlayMode = 'menu' | 'solo' | 'multiplayer';

const SERVER_URL = (
  import.meta.env.VITE_SERVER_URL || 'http://localhost:3001'
).replace(/\/+$/, '');

// DOM Elements
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const charPreviewCanvas = document.getElementById('char-preview-canvas') as HTMLCanvasElement;
const speedEl = document.getElementById('speed-value')!;
const driftFillEl = document.getElementById('drift-fill')!;
const powerNameEl = document.getElementById('power-name')!;
const abilityHudLabelEl = document.getElementById('ability-hud-label')!;
const abilityHudStatusEl = document.getElementById('ability-hud-status')!;
const hpTextEl = document.getElementById('hp-text')!;
const hpFillEl = document.getElementById('hp-fill')!;
const shieldRowEl = document.getElementById('shield-row')!;
const shieldTextEl = document.getElementById('shield-text')!;
const killsPillEl = document.getElementById('kills-pill')!;
const killFeedEl = document.getElementById('kill-feed')!;
const matchTimerEl = document.getElementById('match-timer')!;
const streakBannerEl = document.getElementById('streak-banner')!;
const hitMarkerEl = document.getElementById('hit-marker')!;
const leaderboardCardEl = document.getElementById('leaderboard-card')!;
const leaderboardRowsEl = document.getElementById('leaderboard-rows')!;
const respawnBannerEl = document.getElementById('respawn-banner')!;
const respawnTimerEl = document.getElementById('respawn-timer')!;
const modeBadgeEl = document.getElementById('mode-badge')!;
const hudDriverAvatarEl = document.getElementById('hud-driver-avatar') as HTMLImageElement | null;
const roomPillEl = document.getElementById('room-pill')!;
const roomPillTextEl = document.getElementById('room-pill-text')!;
const serverStatusEl = document.getElementById('server-status')!;

const matchOverOverlay = document.getElementById('match-over-overlay')!;
const winnerHeadingEl = document.getElementById('winner-heading')!;
const winnerSubtitleEl = document.getElementById('winner-subtitle')!;
const finalStandingsEl = document.getElementById('final-standings')!;
const btnPlayAgain = document.getElementById('btn-play-again') as HTMLButtonElement;

const menuOverlay = document.getElementById('menu-overlay')!;
const viewHome = document.getElementById('view-home')!;
const viewLobby = document.getElementById('view-lobby')!;
const inputName = document.getElementById('input-name') as HTMLInputElement;
const inputRoomCode = document.getElementById('input-room-code') as HTMLInputElement;
const errorBanner = document.getElementById('error-banner')!;
const errorText = document.getElementById('error-text')!;
const errorActions = document.getElementById('error-actions')!;

const lobbyCodeEl = document.getElementById('lobby-code')!;
const lobbyStatusEl = document.getElementById('lobby-status')!;
const playerListEl = document.getElementById('player-list')!;
const btnReady = document.getElementById('btn-ready') as HTMLButtonElement;
const btnStartMatch = document.getElementById('btn-start-match') as HTMLButtonElement;
const hostBotControls = document.getElementById('host-bot-controls')!;

// Three.js Setup
const isMobileDevice =
  window.matchMedia('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0 ||
  window.innerWidth < 820;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isMobileDevice,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(isMobileDevice ? 1 : Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = isMobileDevice ? THREE.BasicShadowMap : THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c4a6e);
scene.fog = new THREE.Fog(0x1e293b, 95, 220);

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  300
);

const arenaScene = new ArenaScene(ARENA_MAP, isMobileDevice);
scene.add(arenaScene.group);

const weaponFX = new WeaponFX();
scene.add(weaponFX.group);

const minimap = new Minimap(minimapCanvas);
const charPreview = new CharacterPreview(charPreviewCanvas);
const charSelect = new CharacterSelectUI(charPreview);
const showcase = new ShowcasePagesUI(charSelect);

const spawn = ARENA_MAP.spawnPoints[0];
let localKart: KartState = createKartState(
  'local-player',
  spawn.x,
  spawn.y,
  spawn.z,
  spawn.yaw,
  DEFAULT_KART_STATS
);

const localKartMesh = new KartMesh(undefined, true);
scene.add(localKartMesh.root);

const remoteMeshes = new Map<string, KartMesh>();
const interpolator = new RemoteKartInterpolator();

const followCamera = new FollowCamera();
followCamera.snapTo(localKart);

weaponFX.onExplosionNearCamera = (x, y, z, radius) => {
  const dist = Math.hypot(x - localKart.x, y - localKart.y, z - localKart.z);
  if (dist < 24) {
    const strength = Math.max(0.15, (1 - dist / 24) * (0.35 + radius * 0.12));
    followCamera.addShake(strength);
  }
};

const inputController = new InputController();
const audioEngine = new AudioEngine();
const net = new NetworkClient();

charSelect.onSelect = (charId) => {
  showcase.syncSelectedCharacter(charId);
  if (net.roomState && net.roomState.phase !== 'playing') {
    net.selectCharacter(charId);
  }
};

// Mode State
let mode: PlayMode = 'menu';
let isReady = false;
let soloSim: SimulationWorld | null = null;
let soloFinished = false;
let currentStreak = 0;
let firstBloodClaimed = false;
let prevAbilityCd = 0;
let prevInvTimer = 0;
let prevSpikeyTimer = 0;
let prevFrozenTimer = 0;
const pendingInputs: PlayerInput[] = [];
const visualErrorOffset = new THREE.Vector3(0, 0, 0);
const pendingServerEvents: CombatEvent[] = [];
let latestSnapshot: WorldStateSnapshot | null = null;

async function checkServerHealth(): Promise<void> {
  try {
    const res = await fetch(`${SERVER_URL}/health`, { method: 'GET' });
    if (res.ok) {
      serverStatusEl.textContent = 'Server Online';
      serverStatusEl.className = 'server-pill online';
      return;
    }
  } catch {
    // ignore
  }
  serverStatusEl.textContent = 'Server Offline';
  serverStatusEl.className = 'server-pill offline';
}
void checkServerHealth();
setInterval(() => {
  if (mode === 'menu') void checkServerHealth();
}, 4000);

const unlockAudioOnce = () => {
  audioEngine.unlock();
  window.removeEventListener('keydown', unlockAudioOnce);
  window.removeEventListener('pointerdown', unlockAudioOnce);
};
window.addEventListener('keydown', unlockAudioOnce);
window.addEventListener('pointerdown', unlockAudioOnce);

menuOverlay.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  audioEngine.unlock();
  if (target.closest('.nav-tab')) {
    audioEngine.playUiTab();
  } else if (target.closest('.btn, .char-chip, .filter-pill')) {
    audioEngine.playUiClick();
  }
});

const hudMuteBtn = document.getElementById('btn-hud-mute') as HTMLButtonElement | null;
const menuMuteBtn = document.getElementById('btn-menu-mute') as HTMLButtonElement | null;
const hudFsBtn = document.getElementById('btn-hud-fs') as HTMLButtonElement | null;

function syncMuteUI(muted: boolean): void {
  const label = muted ? 'SFX: OFF' : 'SFX: ON';
  if (hudMuteBtn) hudMuteBtn.textContent = label;
  if (menuMuteBtn) menuMuteBtn.textContent = label;
}

inputController.onToggleMute = () => {
  syncMuteUI(audioEngine.toggleMute());
};
hudMuteBtn?.addEventListener('click', () => {
  audioEngine.unlock();
  syncMuteUI(audioEngine.toggleMute());
});
menuMuteBtn?.addEventListener('click', () => {
  audioEngine.unlock();
  syncMuteUI(audioEngine.toggleMute());
});
if (hudFsBtn) {
  if (!document.documentElement.requestFullscreen) {
    hudFsBtn.classList.add('hidden');
  } else {
    hudFsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else {
        void document.exitFullscreen().catch(() => {});
      }
    });
  }
}

const syncViewportSize = () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
};

window.addEventListener('resize', syncViewportSize);
window.addEventListener('orientationchange', () => {
  setTimeout(syncViewportSize, 120);
});

// Prevent mobile Safari/Android accidental pinch-zoom or double-tap zoom
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
let lastTouchEndAt = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const target = e.target as HTMLElement | null;
    if (target && !target.closest('#touch-controls') && target.closest('button, a, input, textarea, select')) {
      return;
    }
    const now = performance.now();
    if (now - lastTouchEndAt <= 320) {
      e.preventDefault();
    }
    lastTouchEndAt = now;
  },
  { passive: false }
);
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  },
  { passive: false }
);

function showError(message: string, showRoomFullActions: boolean): void {
  errorText.textContent = message;
  errorBanner.classList.remove('hidden');
  errorActions.classList.toggle('hidden', !showRoomFullActions);
}

function clearError(): void {
  errorBanner.classList.add('hidden');
  errorActions.classList.add('hidden');
}

function clearRemoteKarts(): void {
  for (const mesh of remoteMeshes.values()) {
    scene.remove(mesh.root);
  }
  remoteMeshes.clear();
  interpolator.clear();
}

function showStreak(text: string): void {
  streakBannerEl.textContent = text;
  streakBannerEl.classList.remove('hidden');
  setTimeout(() => streakBannerEl.classList.add('hidden'), 2400);
}

function flashHitMarker(): void {
  hitMarkerEl.classList.remove('hidden');
  setTimeout(() => hitMarkerEl.classList.add('hidden'), 180);
}

function processCombatEvents(events: CombatEvent[], localId: string): void {
  for (const ev of events) {
    if (ev.type === 'hit') {
      if (ev.targetId === localId) {
        localKartMesh.triggerHitFlash();
        followCamera.addShake(0.45);
      } else {
        remoteMeshes.get(ev.targetId)?.triggerHitFlash();
        if (ev.attackerId === localId) {
          flashHitMarker();
        }
      }
    } else if (ev.type === 'kill') {
      pushKillFeed(ev);
      if (ev.victimId === localId) {
        currentStreak = 0;
      } else if (ev.killerId === localId) {
        currentStreak += 1;
        if (!firstBloodClaimed) {
          firstBloodClaimed = true;
          showStreak('FIRST BLOOD!');
        } else if (currentStreak === 2) {
          showStreak('DOUBLE BLITZ!');
        } else if (currentStreak === 3) {
          showStreak('TRIPLE THREAT!');
        } else if (currentStreak >= 4) {
          showStreak(`UNSTOPPABLE (${currentStreak})!`);
        }
      } else {
        firstBloodClaimed = true;
      }
    }
  }
}

function pushKillFeed(ev: Extract<CombatEvent, { type: 'kill' }>): void {
  const item = document.createElement('div');
  item.className = 'kill-item';
  const weaponLabel = ev.weapon === 'ability' ? 'Ability' : WEAPON_META[ev.weapon].label;
  item.textContent = `${ev.killerName} [${weaponLabel}] ➔ ${ev.victimName}`;
  killFeedEl.prepend(item);
  while (killFeedEl.children.length > 4) {
    killFeedEl.lastElementChild?.remove();
  }
  setTimeout(() => item.remove(), 5500);
}

let lastLeaderboardSig = '';

function renderLeaderboard(karts: WorldKartSnapshot[], localId: string | null): void {
  leaderboardCardEl.classList.remove('hidden');
  const sorted = [...karts].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const sig = sorted
    .slice(0, 6)
    .map((k) => `${k.id}:${k.name}:${k.kills}:${k.deaths}`)
    .join('|') + `|me:${localId}`;
  if (sig === lastLeaderboardSig) return;
  lastLeaderboardSig = sig;
  leaderboardRowsEl.innerHTML = '';
  for (let i = 0; i < Math.min(6, sorted.length); i++) {
    const k = sorted[i];
    const row = document.createElement('div');
    row.className = k.id === localId ? 'lb-row me' : 'lb-row';

    const left = document.createElement('div');
    left.className = 'lb-left';
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = k.color;
    const label = document.createElement('span');
    label.textContent = `${i + 1}. ${k.name}`;
    left.append(dot, label);

    const score = document.createElement('span');
    score.className = 'lb-score';
    score.textContent = `${k.kills}`;

    row.append(left, score);
    leaderboardRowsEl.appendChild(row);
  }
}

function showMatchOver(karts: WorldKartSnapshot[], canRestart: boolean): void {
  const sorted = [...karts].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const top = sorted[0];
  winnerHeadingEl.textContent = top ? `${top.name.toUpperCase()} WINS!` : 'MATCH COMPLETE!';
  winnerSubtitleEl.textContent = top
    ? `${top.kills} Eliminations · Sunstone Bowl Champion`
    : 'Final Arena Standings';

  finalStandingsEl.innerHTML = '';
  sorted.forEach((k, idx) => {
    const row = document.createElement('div');
    row.className = idx === 0 ? 'standing-row rank-1' : 'standing-row';
    const medal = idx === 0 ? '🏆 ' : idx === 1 ? '🥈 ' : idx === 2 ? '🥉 ' : `${idx + 1}. `;
    row.innerHTML = `<span>${medal}${k.name}</span><strong>${k.kills} K · ${k.deaths} D</strong>`;
    finalStandingsEl.appendChild(row);
  });

  btnPlayAgain.classList.toggle('hidden', !canRestart);
  matchOverOverlay.classList.remove('hidden');
  inputController.setInMatch(false);
}

function showHomeMenu(): void {
  mode = 'menu';
  inputController.setInMatch(false);
  soloSim = null;
  soloFinished = false;
  isReady = false;
  currentStreak = 0;
  firstBloodClaimed = false;
  latestSnapshot = null;
  pendingInputs.length = 0;
  pendingServerEvents.length = 0;
  visualErrorOffset.set(0, 0, 0);
  clearRemoteKarts();
  weaponFX.clear();
  for (const mb of ARENA_MAP.mysteryBoxes) {
    arenaScene.setMysteryBoxActive(mb.id, true);
  }
  matchOverOverlay.classList.add('hidden');
  respawnBannerEl.classList.add('hidden');
  leaderboardCardEl.classList.add('hidden');
  menuOverlay.classList.remove('hidden');
  charPreview.setActive(true);
  showcase.switchTab('play');
  viewHome.classList.remove('hidden');
  viewLobby.classList.add('hidden');
  roomPillEl.classList.add('hidden');
  killFeedEl.innerHTML = '';
  matchTimerEl.textContent = '03:00';
  matchTimerEl.classList.remove('urgent');
  void checkServerHealth();
}

function renderLobby(state: RoomStateSnapshot): void {
  const inMatch = state.phase === 'playing' || state.phase === 'finished';
  menuOverlay.classList.toggle('hidden', inMatch);
  charPreview.setActive(!inMatch);
  if (!inMatch) {
    showcase.switchTab('play');
  }
  viewHome.classList.add('hidden');
  viewLobby.classList.remove('hidden');

  lobbyCodeEl.textContent = state.roomCode;
  roomPillEl.classList.remove('hidden');
  roomPillTextEl.textContent = `ROOM ${state.roomCode} · ${state.players.length}/${state.maxPlayers}`;

  if (state.phase === 'countdown') {
    lobbyStatusEl.textContent = `Match starting in ${state.countdownSeconds}s...`;
  } else if (state.phase === 'playing') {
    lobbyStatusEl.textContent = 'Match in progress!';
    inputController.setInMatch(true);
    if (mode !== 'multiplayer') {
      mode = 'multiplayer';
      currentStreak = 0;
      firstBloodClaimed = false;
      lastLeaderboardSig = '';
      matchOverOverlay.classList.add('hidden');
      modeBadgeEl.textContent = `SUNSTONE BOWL · ROOM ${state.roomCode}`;
      const myChar = getCharacterById(charSelect.selectedId);
      localKartMesh.setAppearance(myChar);
      if (hudDriverAvatarEl) {
        if (myChar.avatarUrl) {
          hudDriverAvatarEl.src = myChar.avatarUrl;
          hudDriverAvatarEl.alt = myChar.name;
          hudDriverAvatarEl.classList.remove('hidden');
        } else {
          hudDriverAvatarEl.classList.add('hidden');
        }
      }
    }
  } else if (state.phase === 'finished') {
    const amHost = state.hostId === net.playerId;
    if (latestSnapshot) {
      showMatchOver(latestSnapshot.karts, amHost);
    }
  } else {
    const needed = Math.max(0, 2 - state.players.filter((p) => !p.isBot && p.ready).length);
    lobbyStatusEl.textContent =
      needed > 0
        ? `Players (${state.players.length}/${state.maxPlayers}) — Ready up (${needed} more for auto-countdown) or Host can Start`
        : `Players (${state.players.length}/${state.maxPlayers}) — Starting...`;
  }

  playerListEl.innerHTML = '';
  for (const p of state.players) {
    const li = document.createElement('li');
    li.className = 'player-row';

    const charDef = getCharacterById(p.characterId);
    const left = document.createElement('div');
    left.className = 'player-left';
    if (charDef.avatarUrl) {
      const av = document.createElement('img');
      av.className = 'lobby-avatar';
      av.src = charDef.avatarUrl;
      av.alt = charDef.name;
      left.appendChild(av);
    } else {
      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.background = charDef.bodyColor;
      left.appendChild(dot);
    }
    const nameSpan = document.createElement('span');
    nameSpan.textContent = `${p.id === net.playerId ? `${p.name} (You)` : p.name} · ${charDef.name}`;
    left.appendChild(nameSpan);

    const right = document.createElement('div');
    if (p.isHost) {
      const hostTag = document.createElement('span');
      hostTag.className = 'tag';
      hostTag.textContent = 'HOST';
      right.appendChild(hostTag);
    }
    if (p.isBot) {
      const botTag = document.createElement('span');
      botTag.className = 'tag';
      botTag.textContent = 'BOT';
      right.appendChild(botTag);
    } else {
      const readyTag = document.createElement('span');
      readyTag.className = p.ready ? 'tag tag-ready' : 'tag';
      readyTag.textContent = p.connected ? (p.ready ? 'READY' : 'WAIT') : 'RECONNECTING';
      right.appendChild(readyTag);
    }

    li.append(left, right);
    playerListEl.appendChild(li);
  }

  const amHost = state.hostId === net.playerId;
  btnStartMatch.classList.toggle('hidden', !amHost);
  hostBotControls.classList.toggle('hidden', !amHost);
  btnReady.textContent = isReady ? 'Unready' : 'Ready Up';
}

function handleJoinResult(res: JoinRoomAck): void {
  if (!res.ok) {
    showError(res.message || 'Unable to join room.', res.reason === 'ROOM_FULL');
    return;
  }
  clearError();
  isReady = false;
  pendingInputs.length = 0;
  if (res.roomState) {
    renderLobby(res.roomState);
  }
}

// Network Events
net.onRoomState = (state) => {
  renderLobby(state);
};

net.onWorldState = (snapshot: WorldStateSnapshot) => {
  if (mode !== 'multiplayer') return;
  latestSnapshot = snapshot;
  for (const ev of snapshot.events) {
    pendingServerEvents.push(ev);
  }
  processCombatEvents(snapshot.events, net.playerId ?? '');

  for (const b of snapshot.boxes) {
    arenaScene.setMysteryBoxActive(b.id, b.active);
  }
  for (const hp of snapshot.healPads) {
    arenaScene.setHealPadActive(hp.id, hp.active);
  }

  renderLeaderboard(snapshot.karts, net.playerId);
  interpolator.pushSnapshot(snapshot.serverTime, snapshot.karts, net.playerId);

  const serverLocal = snapshot.karts.find((k) => k.id === net.playerId);
  if (serverLocal) {
    const charDef = getCharacterById(serverLocal.characterId);
    localKartMesh.setAppearance(charDef);

    const prevX = localKart.x + visualErrorOffset.x;
    const prevY = localKart.y + visualErrorOffset.y;
    const prevZ = localKart.z + visualErrorOffset.z;

    let reconciled: KartState = { ...serverLocal };
    while (pendingInputs.length > 0 && pendingInputs[0].seq <= serverLocal.lastAckSeq) {
      pendingInputs.shift();
    }

    if (reconciled.alive) {
      for (const inp of pendingInputs) {
        reconciled = stepKartPhysics(
          reconciled,
          inp,
          PHYSICS_FIXED_DT,
          charDef.stats,
          ARENA_MAP
        );
      }
    } else {
      pendingInputs.length = 0;
    }

    localKart = reconciled;

    const errX = prevX - reconciled.x;
    const errY = prevY - reconciled.y;
    const errZ = prevZ - reconciled.z;
    const errSq = errX * errX + errY * errY + errZ * errZ;
    if (!reconciled.alive || errSq > 36 || errSq < 0.0025) {
      visualErrorOffset.set(0, 0, 0);
    } else {
      visualErrorOffset.set(errX, errY, errZ);
    }
  }
};

function startSoloMatch(): void {
  clearError();
  clearRemoteKarts();
  weaponFX.clear();
  killFeedEl.innerHTML = '';
  matchOverOverlay.classList.add('hidden');
  charPreview.setActive(false);

  mode = 'solo';
  inputController.setInMatch(true);
  soloFinished = false;
  currentStreak = 0;
  firstBloodClaimed = false;
  lastLeaderboardSig = '';
  const myChar = getCharacterById(charSelect.selectedId);
  modeBadgeEl.textContent = `SUNSTONE BOWL · ${myChar.name.toUpperCase()}`;
  if (hudDriverAvatarEl) {
    if (myChar.avatarUrl) {
      hudDriverAvatarEl.src = myChar.avatarUrl;
      hudDriverAvatarEl.alt = myChar.name;
      hudDriverAvatarEl.classList.remove('hidden');
    } else {
      hudDriverAvatarEl.classList.add('hidden');
    }
  }
  roomPillEl.classList.remove('hidden');
  roomPillTextEl.textContent = 'SOLO VS 4 BOTS';
  menuOverlay.classList.add('hidden');

  soloSim = new SimulationWorld(ARENA_MAP);
  const playerName = (inputName.value || 'Racer').trim().slice(0, 16) || 'Racer';
  const me = soloSim.addParticipant({
    id: 'local-player',
    name: playerName,
    characterId: myChar.id,
    isBot: false,
  });

  // Give bots varied characters from the 15-character roster
  const botChars = CHARACTERS.filter((c) => c.id !== myChar.id);
  for (let i = 0; i < 4; i++) {
    const bc = botChars[(i * 3) % botChars.length];
    soloSim.addParticipant({
      id: `solo-bot-${i + 1}`,
      name: `${bc.name} (Bot)`,
      characterId: bc.id,
      isBot: true,
    });
  }

  localKart = me.kart;
  localKartMesh.setAppearance(myChar);
  followCamera.snapTo(localKart);
}

// Button Handlers
document.getElementById('btn-quick-play')!.addEventListener('click', async () => {
  clearError();
  try {
    const res = await net.quickPlay(inputName.value, charSelect.selectedId);
    handleJoinResult(res);
  } catch {
    showError('Server offline. Start both client & server with: npm run dev (or play Solo Arena below).', false);
  }
});

document.getElementById('btn-create-private')!.addEventListener('click', async () => {
  clearError();
  try {
    const res = await net.createPrivateRoom(inputName.value, charSelect.selectedId);
    handleJoinResult(res);
  } catch {
    showError('Server offline. Start both client & server with: npm run dev (or play Solo Arena below).', false);
  }
});

document.getElementById('btn-join-code')!.addEventListener('click', async () => {
  clearError();
  const code = inputRoomCode.value.trim().toUpperCase();
  if (!code) {
    showError('Enter a room code first.', false);
    return;
  }
  try {
    const res = await net.joinRoom(code, inputName.value, charSelect.selectedId);
    handleJoinResult(res);
  } catch {
    showError('Server offline. Start both client & server with: npm run dev.', false);
  }
});

document.getElementById('btn-error-create')!.addEventListener('click', async () => {
  clearError();
  const res = await net.createPrivateRoom(inputName.value, charSelect.selectedId);
  handleJoinResult(res);
});

document.getElementById('btn-error-quick')!.addEventListener('click', async () => {
  clearError();
  const res = await net.quickPlay(inputName.value, charSelect.selectedId);
  handleJoinResult(res);
});

document.getElementById('btn-solo-practice')!.addEventListener('click', startSoloMatch);
document.getElementById('btn-hero-solo')?.addEventListener('click', startSoloMatch);

btnPlayAgain.addEventListener('click', () => {
  if (mode === 'solo') {
    startSoloMatch();
  } else if (mode === 'multiplayer') {
    net.playAgain();
  }
});

btnReady.addEventListener('click', () => {
  isReady = !isReady;
  net.setReady(isReady);
  btnReady.textContent = isReady ? 'Unready' : 'Ready Up';
});

btnStartMatch.addEventListener('click', () => {
  net.startMatch();
});

document.getElementById('btn-add-bot')!.addEventListener('click', () => net.addBot());
document.getElementById('btn-remove-bot')!.addEventListener('click', () => net.removeBot());

document.getElementById('btn-copy-link')!.addEventListener('click', async () => {
  const code = net.roomState?.roomCode;
  if (!code) return;
  const url = `${window.location.origin}?room=${code}`;
  await navigator.clipboard.writeText(url).catch(() => {});
  const btn = document.getElementById('btn-copy-link')!;
  btn.textContent = 'Copied!';
  setTimeout(() => (btn.textContent = 'Copy Invite Link'), 1400);
});

const leaveToMenu = () => {
  net.leaveRoom();
  showHomeMenu();
};
document.getElementById('btn-leave-lobby')!.addEventListener('click', leaveToMenu);
document.getElementById('btn-leave-match')!.addEventListener('click', leaveToMenu);
document.getElementById('btn-match-menu')!.addEventListener('click', leaveToMenu);

// Auto-fill room code from ?room=CODE invite URL
const urlParams = new URLSearchParams(window.location.search);
const inviteRoom = urlParams.get('room');
if (inviteRoom) {
  inputRoomCode.value = inviteRoom.toUpperCase();
  showcase.switchTab('play');
}

function syncRemoteMeshes(sampled: WorldKartSnapshot[], elapsed: number, dt: number): void {
  const seen = new Set<string>();
  for (const rk of sampled) {
    seen.add(rk.id);
    const charDef = getCharacterById(rk.characterId);
    let mesh = remoteMeshes.get(rk.id);
    if (!mesh) {
      mesh = new KartMesh({
        bodyColor: charDef.bodyColor,
        accentColor: charDef.accentColor,
        helmetColor: charDef.helmetColor,
        label: rk.name,
        modelUrl: charDef.modelUrl,
      });
      remoteMeshes.set(rk.id, mesh);
      scene.add(mesh.root);
    } else {
      mesh.setAppearance(charDef);
    }
    mesh.syncFromState(rk, elapsed, camera.position, dt);
  }

  for (const [id, mesh] of remoteMeshes.entries()) {
    if (!seen.has(id)) {
      scene.remove(mesh.root);
      remoteMeshes.delete(id);
    }
  }
}

function updateHUD(kart: KartState, timeRemaining: number): void {
  const kmh = Math.round(Math.abs(kart.speed) * 2.5);
  speedEl.textContent = String(kmh);

  const driftPct = Math.min(100, (kart.driftCharge / DRIFT_CHARGE_TIME_TIER2) * 100);
  driftFillEl.style.width = `${driftPct.toFixed(0)}%`;

  hpTextEl.textContent = `${Math.ceil(kart.health)}/${kart.maxHealth}`;
  const hpPct = Math.max(0, Math.min(100, (kart.health / Math.max(1, kart.maxHealth)) * 100));
  hpFillEl.style.width = `${hpPct.toFixed(0)}%`;

  shieldRowEl.classList.toggle('hidden', kart.shield <= 0);
  shieldTextEl.textContent = String(Math.ceil(kart.shield));

  killsPillEl.textContent = `KILLS: ${kart.kills}`;

  const secs = Math.max(0, Math.ceil(timeRemaining));
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  matchTimerEl.textContent = `${mm}:${ss}`;
  matchTimerEl.classList.toggle('urgent', secs > 0 && secs <= 15);

  respawnBannerEl.classList.toggle('hidden', kart.alive);
  if (!kart.alive) {
    respawnTimerEl.textContent = String(Math.max(1, Math.ceil(kart.respawnTimer)));
  }

  if (kart.equippedWeapon) {
    const meta = WEAPON_META[kart.equippedWeapon];
    powerNameEl.textContent = `${meta.label} (${kart.weaponAmmo})`;
    powerNameEl.style.color = meta.color;
  } else {
    powerNameEl.textContent = 'Drive into ? Box';
    powerNameEl.style.color = '#f8fafc';
  }

  const charDef = getCharacterById(kart.characterId);
    abilityHudLabelEl.textContent =
      charDef.ability.kind === 'passive'
        ? `PASSIVE · ${charDef.ability.name.toUpperCase()}`
        : `ABILITY [E] · ${charDef.ability.name.toUpperCase()}`;

  if (kart.characterId === 'srinivasan' && prevAbilityCd <= 0 && kart.abilityCooldown > 10) {
    audioEngine.playHeartHorn();
  }
  prevAbilityCd = kart.abilityCooldown;

  if (kart.invincibleTimer > 0 && prevInvTimer <= 0) {
    audioEngine.playFireSound('invincible');
  }
  prevInvTimer = kart.invincibleTimer;

  if (kart.spikeyTimer > 0 && prevSpikeyTimer <= 0) {
    audioEngine.playFireSound('spikey');
  }
  prevSpikeyTimer = kart.spikeyTimer;

  if (kart.frozenTimer > 0 && prevFrozenTimer <= 0) {
    audioEngine.playFreezeSound();
  }
  prevFrozenTimer = kart.frozenTimer;

  if (kart.invincibleTimer > 0) {
    abilityHudStatusEl.textContent = `INVINCIBLE (${kart.invincibleTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#fde047';
  } else if (kart.frozenTimer > 0) {
    abilityHudStatusEl.textContent = `FROZEN (${kart.frozenTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#38bdf8';
  } else if (kart.spikeyTimer > 0) {
    abilityHudStatusEl.textContent = `SPIKEY RING (${kart.spikeyTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#fb923c';
  } else if (kart.stunTimer > 0) {
    abilityHudStatusEl.textContent = `STUNNED (${kart.stunTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#ef4444';
  } else if (kart.slipTimer > 0) {
    abilityHudStatusEl.textContent = `SLIPPED (${kart.slipTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#f97316';
  } else if (kart.reversedControlsTimer > 0) {
    abilityHudStatusEl.textContent = `CONFUSED (${kart.reversedControlsTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#c084fc';
  } else if (kart.markedTimer > 0) {
    abilityHudStatusEl.textContent = `MARKED (${kart.markedTimer.toFixed(1)}s)`;
    abilityHudStatusEl.style.color = '#f87171';
  } else if (kart.forgiveUpgradeTimer > 0) {
    abilityHudStatusEl.textContent = `NEXT BOX UPGRADED`;
    abilityHudStatusEl.style.color = '#4ade80';
  } else if (charDef.ability.id === 'underdog') {
    if (kart.underdogTier === 2) {
      abilityHudStatusEl.textContent = '+20% SPD/RLD · 2s RSP';
      abilityHudStatusEl.style.color = '#facc15';
    } else if (kart.underdogTier === 1) {
      abilityHudStatusEl.textContent = '+10% SPD/RLD';
      abilityHudStatusEl.style.color = '#38bdf8';
    } else {
      abilityHudStatusEl.textContent = 'INACTIVE (TOP 3 / <3)';
      abilityHudStatusEl.style.color = '#94a3b8';
    }
  } else if (kart.abilityCooldown > 0) {
    abilityHudStatusEl.textContent = `${kart.abilityCooldown.toFixed(1)}s`;
    abilityHudStatusEl.style.color = '#fbbf24';
  } else if (kart.characterId === 'ilakiya' && kart.styleStacks > 0) {
    abilityHudStatusEl.textContent = `READY · STYLE ×${kart.styleStacks}`;
    abilityHudStatusEl.style.color = '#f472b6';
  } else {
    abilityHudStatusEl.textContent = charDef.ability.kind === 'passive' ? 'ACTIVE' : 'READY';
    abilityHudStatusEl.style.color = '#4ade80';
  }
}

let lastTime = performance.now();
let accumulator = 0;
let minimapAccum = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);

  const frameDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  minimapAccum += frameDt;
  const shouldDrawMinimap = minimapAccum >= 0.05;
  if (shouldDrawMinimap) minimapAccum = 0;
  const elapsed = now / 1000;

  if (mode === 'solo' && soloSim) {
    if (!soloFinished) {
      accumulator += frameDt;
      while (accumulator >= PHYSICS_FIXED_DT) {
        const input = inputController.sample();
        const map = new Map<string, PlayerInput>([['local-player', input]]);
        soloSim.step(PHYSICS_FIXED_DT, map);
        accumulator -= PHYSICS_FIXED_DT;
      }
    }

    const snap = soloSim.getSnapshot(true);
    for (const b of snap.boxes) {
      arenaScene.setMysteryBoxActive(b.id, b.active);
    }
    for (const hp of snap.healPads) {
      arenaScene.setHealPadActive(hp.id, hp.active);
    }
    processCombatEvents(snap.events, 'local-player');

    const me = snap.karts.find((k) => k.id === 'local-player');
    if (me) {
      localKart = me;
      localKartMesh.syncFromState(localKart, elapsed, undefined, frameDt);
      followCamera.update(camera, localKart, frameDt);
      audioEngine.update(localKart);
      updateHUD(localKart, snap.matchTimeRemaining);
    }

    const opponents = snap.karts.filter((k) => k.id !== 'local-player');
    syncRemoteMeshes(opponents, elapsed, frameDt);
    renderLeaderboard(snap.karts, 'local-player');
    if (shouldDrawMinimap) {
      minimap.render(localKart, snap.karts, 'local-player', snap.boxes);
    }

    weaponFX.emitKartTrails(snap.karts, frameDt);
    weaponFX.sync(
      snap.projectiles,
      snap.mines,
      snap.events,
      frameDt,
      elapsed,
      audioEngine,
      'local-player',
      snap.hazards,
      snap.turrets,
      snap.decoys,
      snap.carePackages,
      snap.traps,
      snap.boulders,
      { x: localKart.x, z: localKart.z },
      localKart.characterId,
      snap.fakeBoxes
    );

    if (snap.matchTimeRemaining <= 0 && !soloFinished) {
      soloFinished = true;
      showMatchOver(snap.karts, true);
    }
  } else if (mode === 'multiplayer') {
    const isPlaying = net.roomState?.phase === 'playing';
    const localStats = getCharacterById(localKart.characterId).stats;
    const sampledRemotes = interpolator.sampleAll();
    if (isPlaying) {
      accumulator += frameDt;
      while (accumulator >= PHYSICS_FIXED_DT) {
        const input = inputController.sample();
        if (localKart.alive) {
          localKart = stepKartPhysics(
            localKart,
            input,
            PHYSICS_FIXED_DT,
            localStats,
            ARENA_MAP
          );
          localKart = resolveKartVsKartsClient(localKart, sampledRemotes, ARENA_MAP);
          pendingInputs.push(input);
          if (pendingInputs.length > 120) pendingInputs.shift();
        }
        net.sendInput(input);
        accumulator -= PHYSICS_FIXED_DT;
      }
    }

    const decay = Math.exp(-16 * frameDt);
    visualErrorOffset.multiplyScalar(decay);

    const renderState: KartState = {
      ...localKart,
      x: localKart.x + visualErrorOffset.x,
      y: localKart.y + visualErrorOffset.y,
      z: localKart.z + visualErrorOffset.z,
    };

    localKartMesh.syncFromState(renderState, elapsed, undefined, frameDt);
    followCamera.update(camera, renderState, frameDt);
    audioEngine.update(renderState);
    updateHUD(localKart, latestSnapshot?.matchTimeRemaining ?? 180);

    syncRemoteMeshes(sampledRemotes, elapsed, frameDt);

    const allKarts: WorldKartSnapshot[] = [
      {
        ...renderState,
        name: inputName.value || 'You',
        color: getCharacterById(renderState.characterId).bodyColor,
        isBot: false,
        lastAckSeq: 0,
      },
      ...sampledRemotes,
    ];
    if (shouldDrawMinimap) {
      minimap.render(renderState, allKarts, net.playerId, latestSnapshot?.boxes ?? []);
    }
    weaponFX.emitKartTrails(allKarts, frameDt);

    const eventsToPlay = pendingServerEvents.splice(0, pendingServerEvents.length);
    weaponFX.sync(
      latestSnapshot?.projectiles ?? [],
      latestSnapshot?.mines ?? [],
      eventsToPlay,
      frameDt,
      elapsed,
      audioEngine,
      net.playerId,
      latestSnapshot?.hazards ?? [],
      latestSnapshot?.turrets ?? [],
      latestSnapshot?.decoys ?? [],
      latestSnapshot?.carePackages ?? [],
      latestSnapshot?.traps ?? [],
      latestSnapshot?.boulders ?? [],
      { x: localKart.x, z: localKart.z },
      localKart.characterId,
      latestSnapshot?.fakeBoxes ?? []
    );
  } else {
    camera.position.set(Math.sin(elapsed * 0.2) * 44, 24, Math.cos(elapsed * 0.2) * 44);
    camera.lookAt(0, 2, 0);
    charPreview.render(elapsed);
  }

  arenaScene.update(elapsed);
  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
