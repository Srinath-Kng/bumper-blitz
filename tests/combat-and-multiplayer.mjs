import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');

// Bundle shared TypeScript cleanly for Node assertions
const built = esbuild.buildSync({
  entryPoints: ['shared/src/index.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
});
const sharedMod = { exports: {} };
new Function('exports', 'module', built.outputFiles[0].text)(sharedMod.exports, sharedMod);
const S = sharedMod.exports;

const neutral = { seq: 0, throttle: 0, steer: 0, drift: false, fire: false, ability: false };

function stepTicks(sim, count, inputs = new Map()) {
  for (let i = 0; i < count; i++) {
    sim.step(S.PHYSICS_FIXED_DT, inputs);
  }
}

console.log('--- Running Shared Simulation Combat Tests ---');

// Test 1: Mystery box pickup, non-overwrite when holding power, & 8s respawn
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const p1 = sim.addParticipant({ id: 'p1', name: 'A', color: '#ef4444', isBot: false });
  const box1 = S.ARENA_MAP.mysteryBoxes[4]; // box-mid-n (0, 0, -36)
  const box2 = S.ARENA_MAP.mysteryBoxes[5]; // box-mid-s (0, 0, 36)
  p1.kart.x = box1.x;
  p1.kart.y = box1.y;
  p1.kart.z = box1.z;
  p1.kart.spawnProtection = 0;

  stepTicks(sim, 1);
  const firstWeapon = p1.kart.equippedWeapon;
  const firstAmmo = p1.kart.weaponAmmo;
  assert.ok(firstWeapon !== null && firstAmmo > 0, 'Picking up mystery box 1 should grant a weapon');

  // Drive straight onto box2 while still holding firstWeapon -> must NOT overwrite or consume box2
  p1.kart.x = box2.x;
  p1.kart.y = box2.y;
  p1.kart.z = box2.z;
  stepTicks(sim, 1);
  assert.equal(p1.kart.equippedWeapon, firstWeapon, 'Held weapon must NOT be overwritten by second box');
  assert.equal(p1.kart.weaponAmmo, firstAmmo, 'Held ammo must remain unchanged');
  const snapWhileHolding = sim.getSnapshot();
  assert.equal(snapWhileHolding.boxes.find((b) => b.id === box1.id).active, false, 'Box 1 should deactivate');
  assert.equal(snapWhileHolding.boxes.find((b) => b.id === box2.id).active, true, 'Box 2 must stay active when hovered past');

  // Move away & advance 8.1 seconds -> box1 respawns
  p1.kart.x = 0;
  p1.kart.z = 0;
  stepTicks(sim, Math.ceil(8.1 * S.PHYSICS_TICK_HZ));
  const snapAfterRespawn = sim.getSnapshot();
  assert.equal(snapAfterRespawn.boxes.find((b) => b.id === box1.id).active, true, 'Box 1 should respawn after 8s');
  console.log('PASS: Mystery box pickup, hover-past non-overwrite rule, & 8s respawn');
}

// Test 2: Rockets hit, shield absorbs, opponent dies & respawns after 3s
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const attacker = sim.addParticipant({ id: 'att', name: 'Attacker', color: '#ef4444', isBot: false });
  const victim = sim.addParticipant({ id: 'vic', name: 'Victim', color: '#38bdf8', isBot: false });

  // Place facing each other in open lane, clear spawn protection
  attacker.kart.x = -12; attacker.kart.y = 0; attacker.kart.z = 30; attacker.kart.yaw = 0;
  attacker.kart.spawnProtection = 0;
  victim.kart.x = -12; victim.kart.y = 0; victim.kart.z = 18; victim.kart.yaw = Math.PI;
  victim.kart.spawnProtection = 0;
  victim.kart.shield = 20;

  // Fire 1st rocket (110 full dmg: 20 shield + 90 HP -> 10 HP left)
  attacker.kart.equippedWeapon = 'rocket';
  attacker.kart.weaponAmmo = 1;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['att', { ...neutral, fire: true }]]));
  stepTicks(sim, 30);
  assert.equal(victim.kart.shield, 0, 'Shield should absorb first 20 dmg');
  assert.equal(victim.kart.health, 10, 'Victim should have 10 HP after 1st full-damage rocket');

  // Fire 2nd rocket -> elimination!
  attacker.kart.equippedWeapon = 'rocket';
  attacker.kart.weaponAmmo = 1;
  attacker.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['att', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['att', { ...neutral, fire: true }]]));
  stepTicks(sim, 30);

  assert.equal(victim.kart.alive, false, 'Victim should die after 2 rockets');
  assert.equal(attacker.kart.kills, 1, 'Attacker should earn 1 elimination');
  assert.equal(victim.kart.deaths, 1, 'Victim should have 1 death');

  // Advance 3.1s -> victim respawns with spawn protection
  stepTicks(sim, Math.ceil(3.1 * S.PHYSICS_TICK_HZ));
  assert.equal(victim.kart.alive, true, 'Victim should respawn after 3s');
  assert.equal(victim.kart.health, 100, 'Respawned kart should have full HP');
  assert.ok(victim.kart.spawnProtection > 0, 'Respawned kart should have spawn protection');

  // Verify spawn protection blocks damage
  const hpBefore = victim.kart.health;
  attacker.kart.x = victim.kart.x;
  attacker.kart.z = victim.kart.z + 6;
  attacker.kart.yaw = 0;
  attacker.kart.equippedWeapon = 'shockwave';
  attacker.kart.weaponAmmo = 1;
  attacker.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['att', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['att', { ...neutral, fire: true }]]));
  assert.equal(victim.kart.health, hpBefore, 'Spawn protection must block shockwave damage');
  console.log('PASS: Rocket hit, shield absorption, elimination, 3s respawn, and spawn protection');
}

// Test 3: Homing missile steers off-axis & Mine kills enemy
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const a = sim.addParticipant({ id: 'a', name: 'A', color: '#ef4444', isBot: false });
  const b = sim.addParticipant({ id: 'b', name: 'B', color: '#22c55e', isBot: false });
  a.kart.x = 0; a.kart.y = 0; a.kart.z = 32; a.kart.yaw = 0; a.kart.spawnProtection = 0;
  b.kart.x = 6; b.kart.y = 0; b.kart.z = 22; b.kart.yaw = 0; b.kart.spawnProtection = 0;

  a.kart.equippedWeapon = 'homing_rocket';
  a.kart.weaponAmmo = 1;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['a', { ...neutral, fire: true }]]));
  stepTicks(sim, 40);
  assert.ok(b.kart.health < 100, 'Homing missile should curve and hit off-axis opponent');

  // Mine test
  b.kart.health = 50;
  a.kart.x = -12; a.kart.z = 30; a.kart.yaw = 0;
  a.kart.equippedWeapon = 'mine'; a.kart.weaponAmmo = 1; a.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['a', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['a', { ...neutral, fire: true }]]));
  stepTicks(sim, 35); // arm mine (0.45s)
  b.kart.x = -12; b.kart.z = 32.1; // drive onto mine behind a
  stepTicks(sim, 5);
  assert.equal(b.kart.alive, false, 'Armed mine should eliminate 50 HP opponent');
  console.log('PASS: Homing missile steering & proximity mine kill');
}

console.log('--- Running Multiplayer Server Integration Tests ---');
const PORT = 3021;
const URL = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Server start timeout')), 8000);
  server.stdout.on('data', (d) => {
    if (d.toString().includes('listening')) {
      clearTimeout(timeout);
      resolve();
    }
  });
  server.stderr.on('data', (d) => console.error('[server err]', d.toString()));
});

const clients = [];
const connectClient = () =>
  new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'] });
    s.on('connect', () => {
      clients.push(s);
      resolve(s);
    });
    s.on('connect_error', reject);
  });
const emitAck = (sock, ev, data) => new Promise((resolve) => sock.emit(ev, data, resolve));

try {
  // 10-player cap & 11th player rejection
  const host = await connectClient();
  const hostRes = await emitAck(host, 'createPrivateRoom', { playerName: 'Host' });
  assert.equal(hostRes.ok, true);
  const code = hostRes.roomState.roomCode;

  for (let i = 2; i <= 10; i++) {
    const c = await connectClient();
    const res = await emitAck(c, 'joinRoom', { roomCode: code, playerName: `P${i}` });
    assert.equal(res.ok, true, `Player ${i} should join`);
  }

  const p11 = await connectClient();
  const r11 = await emitAck(p11, 'joinRoom', { roomCode: code, playerName: 'P11' });
  assert.equal(r11.ok, false);
  assert.equal(r11.reason, 'ROOM_FULL');
  console.log('PASS: Multiplayer 10-player cap & 11th player ROOM_FULL rejection');

  // Bot + Start Match + worldState broadcast includes boxes/projectiles/karts
  const room2Host = await connectClient();
  const r2 = await emitAck(room2Host, 'createPrivateRoom', { playerName: 'SoloHost' });
  assert.equal(r2.ok, true);
  room2Host.emit('addBot');
  await new Promise((r) => setTimeout(r, 100));

  const worldSnap = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('worldState timeout')), 4000);
    room2Host.on('worldState', (snap) => {
      if (snap.karts.length === 2 && snap.boxes.length === 24) {
        clearTimeout(t);
        resolve(snap);
      }
    });
    room2Host.emit('startMatch');
  });

  assert.equal(worldSnap.karts.length, 2, 'Room should have host + 1 AI bot');
  assert.equal(worldSnap.boxes.length, 24, 'World snapshot should include all 24 mystery boxes');
  console.log('PASS: Multiplayer host + AI bot match start & full worldState sync');

  // Test duplicate character selection sync in lobby
  const c1 = await connectClient();
  const c2 = await connectClient();
  const r3 = await emitAck(c1, 'createPrivateRoom', { playerName: 'A', characterId: 'srinath' });
  const r4 = await emitAck(c2, 'joinRoom', { roomCode: r3.roomState.roomCode, playerName: 'B', characterId: 'srinath' });
  assert.equal(r4.ok, true);
  assert.equal(r4.roomState.players.every((p) => p.characterId === 'srinath'), true, 'Duplicate character picks allowed');

  const updatedRoom = await new Promise((resolve) => {
    c1.once('roomState', resolve);
    c2.emit('selectCharacter', { characterId: 'keerthana' });
  });
  assert.equal(updatedRoom.players.find((p) => p.id === r4.playerId).characterId, 'keerthana', 'Lobby reflects character switch');
  console.log('PASS: 15-character lobby sync & duplicate picks');
} finally {
  for (const c of clients) c.disconnect();
  server.kill();
}

// Test 15 characters roster, kart-only models, & signature abilities
{
  const fs = await import('node:fs');
  assert.equal(S.CHARACTERS.length, 15, 'Must have exactly 15 characters');
  const ids = new Set(S.CHARACTERS.map((c) => c.id));
  assert.equal(ids.size, 15, 'All 15 character IDs must be unique');
  for (const c of S.CHARACTERS) {
    assert.ok(!/motorcycle|truck/i.test(c.modelUrl), `${c.name} must use a kart model, not ${c.modelUrl}`);
    if (!c.modelUrl.startsWith('procedural:')) {
      assert.ok(fs.existsSync(`client/public${c.modelUrl}`), `Model file missing: client/public${c.modelUrl}`);
    }
    assert.ok(c.avatarUrl && fs.existsSync(`client/public${c.avatarUrl}`), `Avatar file missing: client/public${c.avatarUrl}`);
  }

  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const sriV = sim.addParticipant({ id: 'sriv', name: 'Srinivasan', characterId: 'srinivasan', isBot: false });
  const target = sim.addParticipant({ id: 'ric', name: 'Ric', characterId: 'ricochet', isBot: false });
  sriV.kart.x = -10; sriV.kart.z = 26; sriV.kart.spawnProtection = 0;
  target.kart.x = -10; target.kart.z = 16; target.kart.yaw = Math.PI; target.kart.spawnProtection = 0;

  // Ricochet Twin Blaster fires 2 bolts forward toward Srinivasan
  sim.step(S.PHYSICS_FIXED_DT, new Map([['ric', { ...neutral, ability: true }]]));
  stepTicks(sim, 30);
  assert.ok(sriV.kart.health < sriV.kart.maxHealth, 'Ricochet Twin Blaster should hit opponent');

  console.log('PASS: 15-character roster & Ricochet ability verified');
}

// Test Girish, Nagaraj, Mano, and Harish signature abilities & passives
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const gir = sim.addParticipant({ id: 'gir', name: 'Girish', characterId: 'girish', isBot: false });
  const nag = sim.addParticipant({ id: 'nag', name: 'Nagaraj', characterId: 'nagaraj', isBot: false });
  const man = sim.addParticipant({ id: 'man', name: 'Mano', characterId: 'mano', isBot: false });
  const har = sim.addParticipant({ id: 'har', name: 'Harish', characterId: 'harish', isBot: false });

  // 1. Girish Tic-Tac-Trap: alternating X/O, max 3 active, slip + 2-in-a-row spin-out
  gir.kart.x = -30; gir.kart.z = 30; gir.kart.yaw = 0; gir.kart.spawnProtection = 0;
  for (let t = 0; t < 4; t++) {
    gir.kart.abilityCooldown = 0;
    gir.kart.x = -30 + t * 5;
    sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, ability: false }]]));
    sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, ability: true }]]));
  }
  const traps = sim.getSnapshot(false).traps;
  assert.equal(traps.length, 3, 'Max 3 Tic-Tac-Traps active at once');
  assert.equal(traps[0].mark, 'O', 'Oldest X removed when 4th O placed');

  // Arm & trip 2 traps in a row with Harish
  stepTicks(sim, 25);
  har.kart.x = traps[0].x; har.kart.z = traps[0].z; har.kart.spawnProtection = 0;
  stepTicks(sim, 1);
  assert.ok(har.kart.slipTimer > 1.2, '1st trap disables steering (slipTimer)');
  assert.equal(har.kart.health, har.kart.maxHealth, 'Trap deals no damage');

  har.kart.x = traps[1].x; har.kart.z = traps[1].z;
  stepTicks(sim, 1);
  assert.ok(har.kart.stunTimer > 0.3, 'Hitting 2 traps in a row triggers 0.5s spin-out');

  // 2. Mano Open Hand cleanses Harish & grants shield (max 2 others) + boost
  man.kart.x = har.kart.x + 4; man.kart.z = har.kart.z;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['man', { ...neutral, ability: true }]]));
  assert.equal(har.kart.slipTimer, 0, 'Open Hand cleanses slipTimer');
  assert.equal(har.kart.stunTimer, 0, 'Open Hand cleanses stunTimer');
  assert.ok(har.kart.boostTimer > 1.5, 'Open Hand gives cleansed kart 2s speed boost');
  assert.ok(man.kart.shield >= 20 && man.kart.shield <= 40, 'Mano receives shield charge capped at 2');

  // 3. Nagaraj Air Horn stuns enemy in 12u cone & deflects incoming rocket
  nag.kart.x = 0; nag.kart.z = 36; nag.kart.yaw = 0;
  gir.kart.x = 0; gir.kart.z = 28; gir.kart.yaw = Math.PI;
  gir.kart.equippedWeapon = 'rocket'; gir.kart.weaponAmmo = 1; gir.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, fire: true }]]));
  stepTicks(sim, 2);
  sim.step(S.PHYSICS_FIXED_DT, new Map([['nag', { ...neutral, ability: true }]]));
  assert.ok(gir.kart.stunTimer > 0.3, 'Air Horn stuns enemy in 12u forward cone');
  const deflected = sim.getSnapshot(false).projectiles.find((p) => p.ownerId === 'nag');
  assert.ok(deflected && deflected.vz < 0, 'Air Horn knocks incoming rocket off course');

  // 4. Harish Rock Solid boulder blocks 3 hits + Got Your Back reduces rear dmg by 35%
  man.kart.x = -60; man.kart.z = -60; nag.kart.x = -60; nag.kart.z = 60;
  har.kart.x = 0; har.kart.z = 42; har.kart.yaw = 0; har.kart.vx = 0; har.kart.vz = 0; har.kart.speed = 0;
  har.kart.abilityCooldown = 0; har.kart.boostTimer = 0;
  har.kart.health = har.kart.maxHealth; har.kart.shield = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['har', { ...neutral, ability: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['har', { ...neutral, ability: true }]]));
  assert.equal(sim.getSnapshot(false).boulders.length, 1, 'Rock Solid spawns 1 boulder');

  // Fire 3 rockets from behind into the boulder -> boulder absorbs all 3 and crumbles
  gir.kart.x = 0; gir.kart.z = 52; gir.kart.yaw = 0;
  gir.kart.stunTimer = 0; gir.kart.slipTimer = 0; gir.kart.vx = 0; gir.kart.vz = 0; gir.kart.speed = 0;
  for (let r = 0; r < 3; r++) {
    gir.kart.equippedWeapon = 'rocket'; gir.kart.weaponAmmo = 1; gir.fireCooldown = 0;
    sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, fire: false }]]));
    sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, fire: true }]]));
    stepTicks(sim, 15);
  }
  assert.equal(sim.getSnapshot(false).boulders.length, 0, 'Boulder crumbles after absorbing 3 hits');
  assert.equal(har.kart.health, har.kart.maxHealth, 'Boulder protected Harish from all 3 rockets');

  // Now hit Harish directly from behind -> Got Your Back reduces 110 dmg by 35% (72 dmg)
  gir.kart.equippedWeapon = 'rocket'; gir.kart.weaponAmmo = 1; gir.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['gir', { ...neutral, fire: true }]]));
  stepTicks(sim, 20);
  const expectedRearDmg = Math.round(S.WEAPON_META.rocket.damage * 0.65);
  assert.equal(har.kart.health, har.kart.maxHealth - expectedRearDmg, 'Got Your Back reduces rear damage by 35%');

  console.log('PASS: Girish, Nagaraj, Mano, & Harish abilities and passives verified');
}

// Test Harini & Keerthana abilities and passives
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const harini = sim.addParticipant({ id: 'hni', name: 'Harini', characterId: 'harini', isBot: false });
  const keer = sim.addParticipant({ id: 'kee', name: 'Keerthana', characterId: 'keerthana', isBot: false });

  // 1. Harini Good Vibes passive: +10 shield on mystery box pickup
  const box = S.ARENA_MAP.mysteryBoxes[4];
  harini.kart.x = box.x; harini.kart.y = box.y; harini.kart.z = box.z;
  harini.kart.spawnProtection = 0;
  stepTicks(sim, 1);
  assert.equal(harini.kart.shield, 10, 'Harini Good Vibes grants +10 shield on ? box pickup');

  // Harini Thumbs Up clears slow/slip, heals +15 HP, & gives 2.5s speed boost
  harini.kart.health = 70;
  harini.kart.slowTimer = 2.0;
  harini.kart.slipTimer = 1.5;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['hni', { ...neutral, ability: true }]]));
  assert.equal(harini.kart.slowTimer, 0, 'Thumbs Up clears slow');
  assert.equal(harini.kart.slipTimer, 0, 'Thumbs Up clears slip');
  assert.equal(harini.kart.health, 85, 'Thumbs Up heals +15 HP');
  assert.ok(harini.kart.boostTimer > 2.2, 'Thumbs Up grants 2.5s speed burst');

  // 2. Keerthana Command Ping marks enemy within 32u (+25% dmg) & refunds 50% CD on elimination
  keer.kart.x = 0; keer.kart.z = 40; keer.kart.yaw = 0; keer.kart.spawnProtection = 0;
  harini.kart.x = 0; harini.kart.z = 26; harini.kart.shield = 0; harini.kart.health = 40;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['kee', { ...neutral, ability: true }]]));
  assert.ok(harini.kart.markedTimer > 3.5, 'Command Ping marks nearby opponent for 4s');
  const cdAfterPing = keer.kart.abilityCooldown;

  // Rocket deals 45 * 1.25 = 56 dmg -> eliminates 40 HP marked Harini and halves Keerthana's cooldown!
  keer.kart.equippedWeapon = 'rocket'; keer.kart.weaponAmmo = 1; keer.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['kee', { ...neutral, fire: true }]]));
  stepTicks(sim, 25);
  assert.equal(harini.kart.alive, false, 'Marked target eliminated by boosted rocket damage');
  assert.ok(keer.kart.abilityCooldown < cdAfterPing * 0.6, 'Eliminating marked target refunds 50% Command Ping cooldown');
  console.log('PASS: Harini & Keerthana abilities and passives verified');
}

  // Test interactive arena elements (boost, jump, bumper, heal) & bot unsticking
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const p = sim.addParticipant({ id: 'p', name: 'Driver', characterId: 'srinath', isBot: false });
  p.kart.health = 50;

  // Boost pad
  const bp = S.ARENA_MAP.boostPads[0];
  p.kart.x = bp.x; p.kart.y = bp.y; p.kart.z = bp.z;
  stepTicks(sim, 1);
  assert.ok(p.kart.boostTimer > 0 && p.kart.boostMultiplier > 1, 'Boost pad should trigger turbo boost');

  // Jump pad
  const jp = S.ARENA_MAP.jumpPads[0];
  p.kart.x = jp.x; p.kart.y = jp.y; p.kart.z = jp.z;
  stepTicks(sim, 1);
  assert.ok(p.kart.vy > 10 && p.kart.grounded === false, 'Jump pad should launch kart airborne');

  // Heal pad
  const hp = S.ARENA_MAP.healPads[0];
  p.kart.x = hp.x; p.kart.y = hp.y; p.kart.z = hp.z; p.kart.vy = 0; p.kart.grounded = true;
  stepTicks(sim, 1);
  assert.equal(p.kart.health, 75, 'Repair pad should restore +25 HP');

  // Bot wedged against center-deck corner escapes within 3 seconds
  const bot = sim.addParticipant({ id: 'b1', name: 'Bot', characterId: 'sakthi', isBot: true });
  bot.kart.x = 7.5; bot.kart.y = 0; bot.kart.z = 10.5; bot.kart.yaw = 0.78; bot.kart.speed = 0;
  const startX = bot.kart.x;
  const startZ = bot.kart.z;
  stepTicks(sim, 180);
  const movedDist = Math.hypot(bot.kart.x - startX, bot.kart.z - startZ);
  assert.ok(movedDist > 6, `Wedged bot should unstick and escape (moved ${movedDist.toFixed(2)}u)`);
  console.log('PASS: Interactive boost/jump/heal pads & bot wall-escape verified');
}

// Test Srinath ("The Everyman") Underdog passive rules
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const sri = sim.addParticipant({ id: 'sri', name: 'Srinath', characterId: 'srinath', isBot: false });
  const p1 = sim.addParticipant({ id: 'p1', name: 'L1', characterId: 'volt', isBot: false });
  const p2 = sim.addParticipant({ id: 'p2', name: 'L2', characterId: 'nova', isBot: false });
  const p3 = sim.addParticipant({ id: 'p3', name: 'L3', characterId: 'viper', isBot: false });

  p1.kart.kills = 3; p2.kart.kills = 2; p3.kart.kills = 1; sri.kart.kills = 0;
  stepTicks(sim, 1);
  assert.equal(sri.kart.underdogTier, 1, 'Trailing by 3 kills in 4th place activates Underdog Tier 1 (+10%)');

  p1.kart.kills = 6;
  stepTicks(sim, 1);
  assert.equal(sri.kart.underdogTier, 2, 'Trailing by 6 kills in 4th place activates Underdog Tier 2 (+20%)');

  // Verify 2s respawn on Tier 2
  sri.kart.health = 10; sri.kart.spawnProtection = 0;
  p1.kart.x = sri.kart.x; p1.kart.z = sri.kart.z + 4; p1.kart.yaw = 0;
  p1.kart.equippedWeapon = 'rocket'; p1.kart.weaponAmmo = 1;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  stepTicks(sim, 15);
  assert.equal(sri.kart.alive, false);
  assert.ok(sri.kart.respawnTimer <= 2.0 && sri.kart.respawnTimer > 1.2, 'Tier 2 Underdog respawns in 2s instead of 3s');

  // Reaching top 3 immediately disables Underdog bonus
  sri.kart.kills = 3; // Now tied/above p2(2), p3(1) -> rank 2 (top 3)
  stepTicks(sim, 1);
  assert.equal(sri.kart.underdogTier, 0, 'Underdog disappears immediately upon reaching top 3');
  console.log('PASS: Srinath Underdog passive (+10%, +20%, 2s respawn, top-3 cutoff) verified');
}

// Test Srinivasan, Sakthi, and Ilakiya signature abilities & passives
{
  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const sriV = sim.addParticipant({ id: 'sriv', name: 'Srinivasan', characterId: 'srinivasan', isBot: false });
  const sak = sim.addParticipant({ id: 'sak', name: 'Sakthi', characterId: 'sakthi', isBot: false });
  const ila = sim.addParticipant({ id: 'ila', name: 'Ilakiya', characterId: 'ilakiya', isBot: false });

  // 1. Srinivasan Care Package: another player opens -> Good Karma shield when HP < 50%
  sriV.kart.x = -20; sriV.kart.z = 30; sriV.kart.yaw = 0; sriV.kart.health = 40;
  sak.kart.x = -20; sak.kart.z = 36; sak.kart.spawnProtection = 0;
  ila.kart.x = 30; ila.kart.z = 30; ila.kart.spawnProtection = 0;

  sim.step(S.PHYSICS_FIXED_DT, new Map([['sriv', { ...neutral, ability: true }]]));
  assert.equal(sim.getSnapshot(false).carePackages.length, 1, 'Care Package dropped');
  sak.kart.x = -20; sak.kart.z = 32.4; // Sakthi drives through gift box behind Srinivasan
  stepTicks(sim, 1);
  assert.ok(sak.kart.equippedWeapon !== null, 'Opener receives random pickup from Care Package');
  assert.equal(sriV.kart.shield, 25, 'Good Karma grants +25 shield when Srinivasan is below 50% HP');

  // Unclaimed Care Package refunds half cooldown (7.5s) after 10s
  sriV.kart.abilityCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['sriv', { ...neutral, ability: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['sriv', { ...neutral, ability: true }]]));
  const cdBeforeExpire = sriV.kart.abilityCooldown;
  stepTicks(sim, Math.ceil(6.0 * S.PHYSICS_TICK_HZ)); // let 6s pass, still active
  assert.equal(sim.getSnapshot(false).carePackages.length, 1);
  stepTicks(sim, Math.ceil(4.2 * S.PHYSICS_TICK_HZ)); // expires at 10s
  assert.equal(sim.getSnapshot(false).carePackages.length, 0);
  assert.ok(sriV.kart.abilityCooldown < cdBeforeExpire - 10, 'Unclaimed Care Package refunds half cooldown');

  // 2. Sakthi Mind Games reverses target steering for 2s + 6s immunity afterwards
  sak.kart.x = 0; sak.kart.z = 36; sak.kart.yaw = 0; sak.kart.abilityCooldown = 0;
  ila.kart.x = 0; ila.kart.z = 22; ila.kart.yaw = 0; ila.kart.spawnProtection = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['sak', { ...neutral, ability: true }]]));
  assert.ok(ila.kart.reversedControlsTimer > 1.8, 'Mind Games reverses target steering for 2s');
  assert.ok(ila.kart.mindGamesImmuneTimer > 7.5, 'Mind Games applies 6s post-hit immunity');

  // Verify steering actually reverses (input.steer = +1 turns right -> negative yaw delta)
  const yawBefore = ila.kart.yaw;
  stepTicks(sim, 10, new Map([['ila', { ...neutral, throttle: 1, steer: 1 }]]));
  assert.ok(ila.kart.yaw < yawBefore, 'Reversed controls turn right when steering left');

  // 3. Ilakiya Pirouette sidesteps ~8u and dodges a direct rocket (clear other karts from lane)
  sriV.kart.x = 60; sriV.kart.z = 60;
  ila.kart.x = -12; ila.kart.z = 30; ila.kart.yaw = 0; ila.kart.vx = 0; ila.kart.vz = 0; ila.kart.speed = 0;
  ila.kart.abilityCooldown = 0;
  ila.kart.reversedControlsTimer = 0;
  const xBefore = ila.kart.x;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['ila', { ...neutral, steer: 1, ability: true }]]));
  assert.ok(Math.abs(ila.kart.x - xBefore) > 6.5, 'Pirouette sidesteps ~8 units');
  assert.ok(ila.kart.dodgeTimer > 0.5, 'Pirouette grants 0.6s dodge frames');

  // Rocket fired straight through Ilakiya while dodgeTimer > 0 passes through cleanly
  sak.kart.x = ila.kart.x; sak.kart.z = ila.kart.z + 4; sak.kart.yaw = 0;
  sak.kart.equippedWeapon = 'rocket'; sak.kart.weaponAmmo = 1; sak.fireCooldown = 0;
  const hpBeforeDodge = ila.kart.health;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['sak', { ...neutral, fire: true }]]));
  stepTicks(sim, 12);
  assert.equal(ila.kart.health, hpBeforeDodge, 'Rocket passes harmlessly through Ilakiya during Pirouette dodge frames');
  console.log('PASS: Srinivasan Care Package, Sakthi Mind Games, & Ilakiya Pirouette verified');
}

// Test 13: New Chest Powers (Nuke, Snowball, Invincibility, Spikey, Fake Lootbox, Bullets, Cannon Balls, Grenuke) & 15 Avatars
{
  assert.equal(S.ARENA_MAP.mysteryBoxes.length, 24, 'Arena has 24 Pirate Loot Chest spawns');
  for (const c of S.CHARACTERS) {
    assert.ok(c.avatarUrl && c.avatarUrl.startsWith('/avatars/'), `${c.id} has avatarUrl`);
  }

  const sim = new S.SimulationWorld(S.ARENA_MAP);
  const p1 = sim.addParticipant({ id: 'p1', name: 'P1', characterId: 'srinath', isBot: false });
  const p2 = sim.addParticipant({ id: 'p2', name: 'P2', characterId: 'titan', isBot: false });

  // Snowball freeze
  p1.kart.x = -12; p1.kart.y = 0; p1.kart.z = 30; p1.kart.yaw = 0; p1.kart.spawnProtection = 0;
  p2.kart.x = -12; p2.kart.y = 0; p2.kart.z = 22; p2.kart.yaw = 0; p2.kart.spawnProtection = 0;
  p1.kart.equippedWeapon = 'snowball_launcher'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  stepTicks(sim, 20);
  assert.ok(p2.kart.frozenTimer > 1.2, 'Snowball Launcher freezes target');

  // Nuke full-damage area wipe
  p2.kart.frozenTimer = 0;
  p1.kart.equippedWeapon = 'nuke'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  assert.equal(p2.kart.alive, false, 'Nuke eliminates opponent inside 22u blast');

  // Respawn p2 & test Invincibility immunity + ramming KO
  stepTicks(sim, Math.ceil(3.2 * S.PHYSICS_TICK_HZ));
  p2.kart.spawnProtection = 0;
  p2.kart.invincibleTimer = 5.0;
  p1.kart.x = -12; p1.kart.z = 30; p1.kart.spawnProtection = 0;
  p2.kart.x = -12; p2.kart.z = 28.5; // overlapping collision
  p1.kart.equippedWeapon = 'bullets'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  assert.equal(p2.kart.health, p2.kart.maxHealth, 'Invincibility blocks incoming bullet damage');
  assert.equal(p1.kart.alive, false, 'Invincible kart eliminates enemy on contact ram');

  // Spikey-Go-Round & Fake Lootbox
  stepTicks(sim, Math.ceil(3.2 * S.PHYSICS_TICK_HZ));
  p1.kart.spawnProtection = 0; p2.kart.spawnProtection = 0; p2.kart.invincibleTimer = 0;
  p1.kart.x = 0; p1.kart.z = 34; p1.kart.yaw = 0;
  p1.kart.equippedWeapon = 'fake_lootbox'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  assert.equal(sim.getSnapshot(false).fakeBoxes.length, 1, 'Fake Lootbox spawns decoy chest');
  stepTicks(sim, 35); // arm 0.45s
  p2.kart.x = 0; p2.kart.z = 36.2; p2.kart.y = 0;
  stepTicks(sim, 3);
  assert.ok(p2.kart.health < p2.kart.maxHealth, 'Enemy triggering Fake Lootbox takes heavy blast damage');

  // Cannon Balls 3-shot burst & Lob-Grenuke arc
  p1.kart.equippedWeapon = 'cannon_balls'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  assert.equal(sim.getSnapshot(false).projectiles.filter((pr) => pr.kind === 'cannon_ball').length, 3, 'Cannon Balls fires 3-ball spread');

  p1.kart.equippedWeapon = 'lob_grenuke'; p1.kart.weaponAmmo = 1; p1.fireCooldown = 0;
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: false }]]));
  sim.step(S.PHYSICS_FIXED_DT, new Map([['p1', { ...neutral, fire: true }]]));
  assert.ok(sim.getSnapshot(false).projectiles.some((pr) => pr.kind === 'grenuke'), 'Lob-Grenuke spawns arcing projectile');

  // Head-on kart collision must separate & bounce, never pass through
  const colSim = new S.SimulationWorld(S.ARENA_MAP);
  const c1 = colSim.addParticipant({ id: 'c1', name: 'C1', characterId: 'srinath', isBot: false });
  const c2 = colSim.addParticipant({ id: 'c2', name: 'C2', characterId: 'viper', isBot: false });
  c1.kart.x = 0; c1.kart.y = 0; c1.kart.z = 36; c1.kart.yaw = 0; c1.kart.vx = 0; c1.kart.vz = -18; c1.kart.speed = 18;
  c2.kart.x = 0; c2.kart.y = 0; c2.kart.z = 30; c2.kart.yaw = Math.PI; c2.kart.vx = 0; c2.kart.vz = 18; c2.kart.speed = 18;
  stepTicks(colSim, 25, new Map([['c1', { ...neutral, throttle: 1 }], ['c2', { ...neutral, throttle: 1 }]]));
  assert.ok(c1.kart.z > c2.kart.z + S.KART_RADIUS * 1.8, 'Head-on karts must bounce/separate cleanly and never pass through');

  const pushed = S.resolveKartVsKartsClient(
    { ...c1.kart, x: 0, z: 30.8, vx: 0, vz: -15 },
    [{ ...c2.kart, x: 0, z: 30, vx: 0, vz: 15, alive: true }],
    S.ARENA_MAP
  );
  assert.ok(pushed.z >= 30 + S.KART_RADIUS * 2 - 0.05 && pushed.vz > 0, 'Client prediction collision deflects kart outward');

  console.log('PASS: All new Loot Chest powers, 24 chests, 15 avatars, & kart bumper collision verified');
}
