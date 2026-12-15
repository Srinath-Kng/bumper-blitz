import { ArenaMap, BoxObstacle, RampDef } from './types';

/**
 * Sunstone Bowl (Expanded) — a vibrant 168 x 168 low-poly battle arena.
 *
 * Features:
 * - Central elevated combat deck with 4 wide access ramps
 * - 2 outer elevated overlook bridges (West & East) with double ramps
 * - 4 quadrant stunt jump ramps (10 ramps total)
 * - 14 mystery box pads across high-value and mid-ring lanes
 * - Interactive boost strips, bounce jump pads, pinball bumpers, and repair pads
 * - Open-ended corner alcoves & cover walls (zero dead-end traps)
 */
export const ARENA_MAP: ArenaMap = {
  name: 'Sunstone Bowl',
  halfWidth: 84,
  halfDepth: 84,
  wallHeight: 5.0,

  decks: [
    // Central combat hub
    {
      id: 'center-deck',
      x: 0,
      y: 0,
      z: 0,
      width: 18,
      height: 3.2,
      depth: 18,
      color: '#f59e0b',
      kind: 'platform',
    },
    // West elevated overlook bridge
    {
      id: 'west-deck',
      x: -54,
      y: 0,
      z: 0,
      width: 14,
      height: 2.8,
      depth: 18,
      color: '#0ea5e9',
      kind: 'platform',
    },
    // East elevated overlook bridge
    {
      id: 'east-deck',
      x: 54,
      y: 0,
      z: 0,
      width: 14,
      height: 2.8,
      depth: 18,
      color: '#0ea5e9',
      kind: 'platform',
    },
  ],

  ramps: [
    // 4 ramps leading onto the central deck (edges at ±9)
    {
      id: 'ramp-north',
      x: 0,
      z: -15.5,
      width: 10,
      length: 13,
      height: 3.2,
      climbDir: '+z',
      color: '#fb923c',
    },
    {
      id: 'ramp-south',
      x: 0,
      z: 15.5,
      width: 10,
      length: 13,
      height: 3.2,
      climbDir: '-z',
      color: '#fb923c',
    },
    {
      id: 'ramp-west',
      x: -15.5,
      z: 0,
      width: 10,
      length: 13,
      height: 3.2,
      climbDir: '+x',
      color: '#fb923c',
    },
    {
      id: 'ramp-east',
      x: 15.5,
      z: 0,
      width: 10,
      length: 13,
      height: 3.2,
      climbDir: '-x',
      color: '#fb923c',
    },
    // 2 ramps for West overlook bridge (z edges at ±9)
    {
      id: 'ramp-west-n',
      x: -54,
      z: -14.5,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '+z',
      color: '#38bdf8',
    },
    {
      id: 'ramp-west-s',
      x: -54,
      z: 14.5,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '-z',
      color: '#38bdf8',
    },
    // 2 ramps for East overlook bridge (z edges at ±9)
    {
      id: 'ramp-east-n',
      x: 54,
      z: -14.5,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '+z',
      color: '#38bdf8',
    },
    {
      id: 'ramp-east-s',
      x: 54,
      z: 14.5,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '-z',
      color: '#38bdf8',
    },
    // 4 stunt jump ramps in opposing quadrants
    {
      id: 'ramp-stunt-nw',
      x: -36,
      z: -32,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '+z',
      color: '#a855f7',
    },
    {
      id: 'ramp-stunt-se',
      x: 36,
      z: 32,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '-z',
      color: '#a855f7',
    },
    {
      id: 'ramp-stunt-ne',
      x: 32,
      z: -36,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '-x',
      color: '#a855f7',
    },
    {
      id: 'ramp-stunt-sw',
      x: -32,
      z: 36,
      width: 9,
      length: 11,
      height: 2.8,
      climbDir: '+x',
      color: '#a855f7',
    },
  ],

  obstacles: [
    // 4 diagonal mid-ring cover pillars
    {
      id: 'pillar-nw',
      x: -24,
      y: 0,
      z: -24,
      width: 5.5,
      height: 4.5,
      depth: 5.5,
      color: '#ec4899',
      kind: 'pillar',
    },
    {
      id: 'pillar-ne',
      x: 24,
      y: 0,
      z: -24,
      width: 5.5,
      height: 4.5,
      depth: 5.5,
      color: '#8b5cf6',
      kind: 'pillar',
    },
    {
      id: 'pillar-sw',
      x: -24,
      y: 0,
      z: 24,
      width: 5.5,
      height: 4.5,
      depth: 5.5,
      color: '#10b981',
      kind: 'pillar',
    },
    {
      id: 'pillar-se',
      x: 24,
      y: 0,
      z: 24,
      width: 5.5,
      height: 4.5,
      depth: 5.5,
      color: '#ec4899',
      kind: 'pillar',
    },

    // Open-ended corner hiding alcoves (wide exits, no dead ends)
    {
      id: 'alcove-nw-a',
      x: -64,
      y: 0,
      z: -56,
      width: 12,
      height: 3.8,
      depth: 3,
      color: '#06b6d4',
      kind: 'alcove',
    },
    {
      id: 'alcove-nw-b',
      x: -56,
      y: 0,
      z: -66,
      width: 3,
      height: 3.8,
      depth: 10,
      color: '#06b6d4',
      kind: 'alcove',
    },
    {
      id: 'alcove-ne-a',
      x: 64,
      y: 0,
      z: -56,
      width: 12,
      height: 3.8,
      depth: 3,
      color: '#14b8a6',
      kind: 'alcove',
    },
    {
      id: 'alcove-ne-b',
      x: 56,
      y: 0,
      z: -66,
      width: 3,
      height: 3.8,
      depth: 10,
      color: '#14b8a6',
      kind: 'alcove',
    },
    {
      id: 'alcove-sw-a',
      x: -64,
      y: 0,
      z: 56,
      width: 12,
      height: 3.8,
      depth: 3,
      color: '#f43f5e',
      kind: 'alcove',
    },
    {
      id: 'alcove-sw-b',
      x: -56,
      y: 0,
      z: 66,
      width: 3,
      height: 3.8,
      depth: 10,
      color: '#f43f5e',
      kind: 'alcove',
    },
    {
      id: 'alcove-se-a',
      x: 64,
      y: 0,
      z: 56,
      width: 12,
      height: 3.8,
      depth: 3,
      color: '#a855f7',
      kind: 'alcove',
    },
    {
      id: 'alcove-se-b',
      x: 56,
      y: 0,
      z: 66,
      width: 3,
      height: 3.8,
      depth: 10,
      color: '#a855f7',
      kind: 'alcove',
    },

    // North & South outer tactical cover walls
    {
      id: 'wall-n',
      x: 0,
      y: 0,
      z: -56,
      width: 22,
      height: 3.4,
      depth: 3.2,
      color: '#3b82f6',
      kind: 'wall',
    },
    {
      id: 'wall-s',
      x: 0,
      y: 0,
      z: 56,
      width: 22,
      height: 3.4,
      depth: 3.2,
      color: '#3b82f6',
      kind: 'wall',
    },
  ],

  // 14 mystery box pads spread across decks, lanes, and corners
  mysteryBoxes: [
    { id: 'box-center-w', x: -4.8, y: 3.2, z: 0 },
    { id: 'box-center-e', x: 4.8, y: 3.2, z: 0 },
    { id: 'box-west-deck', x: -54, y: 2.8, z: 0 },
    { id: 'box-east-deck', x: 54, y: 2.8, z: 0 },
    { id: 'box-mid-n', x: 0, y: 0, z: -36 },
    { id: 'box-mid-s', x: 0, y: 0, z: 36 },
    { id: 'box-mid-w', x: -34, y: 0, z: 0 },
    { id: 'box-mid-e', x: 34, y: 0, z: 0 },
    { id: 'box-nw', x: -66, y: 0, z: -66 },
    { id: 'box-ne', x: 66, y: 0, z: -66 },
    { id: 'box-sw', x: -66, y: 0, z: 66 },
    { id: 'box-se', x: 66, y: 0, z: 66 },
    { id: 'box-outer-n', x: 0, y: 0, z: -72 },
    { id: 'box-outer-s', x: 0, y: 0, z: 72 },
    { id: 'box-lane-nw', x: -28, y: 0, z: -12 },
    { id: 'box-lane-se', x: 28, y: 0, z: 12 },
    { id: 'box-lane-ne', x: 12, y: 0, z: -28 },
    { id: 'box-lane-sw', x: -12, y: 0, z: 28 },
    { id: 'box-wing-nw', x: -25, y: 0, z: -44 },
    { id: 'box-wing-ne', x: 25, y: 0, z: -44 },
    { id: 'box-wing-sw', x: -25, y: 0, z: 44 },
    { id: 'box-wing-se', x: 25, y: 0, z: 44 },
    { id: 'box-outer-w', x: -67, y: 0, z: 0 },
    { id: 'box-outer-e', x: 67, y: 0, z: 0 },
  ],

  // 10 balanced spawn points with clear open lanes
  spawnPoints: [
    { id: 'spawn-0', x: 0, y: 0, z: 44, yaw: 0 },
    { id: 'spawn-1', x: 0, y: 0, z: -44, yaw: Math.PI },
    { id: 'spawn-2', x: 40, y: 0, z: 0, yaw: Math.PI * 0.5 },
    { id: 'spawn-3', x: -40, y: 0, z: 0, yaw: -Math.PI * 0.5 },
    { id: 'spawn-4', x: -36, y: 0, z: 64, yaw: -0.45 },
    { id: 'spawn-5', x: 36, y: 0, z: -64, yaw: Math.PI - 0.45 },
    { id: 'spawn-6', x: 36, y: 0, z: 64, yaw: 0.45 },
    { id: 'spawn-7', x: -36, y: 0, z: -64, yaw: Math.PI + 0.45 },
    { id: 'spawn-8', x: -70, y: 0, z: 28, yaw: -Math.PI * 0.4 },
    { id: 'spawn-9', x: 70, y: 0, z: -28, yaw: Math.PI * 0.6 },
  ],

  // Interactive Boost Strips (instant turbo burst)
  boostPads: [
    { id: 'boost-n', x: 0, y: 0, z: -66, yaw: Math.PI * 0.5, radius: 3.0 },
    { id: 'boost-s', x: 0, y: 0, z: 66, yaw: -Math.PI * 0.5, radius: 3.0 },
    { id: 'boost-w', x: -72, y: 0, z: 0, yaw: 0, radius: 3.0 },
    { id: 'boost-e', x: 72, y: 0, z: 0, yaw: Math.PI, radius: 3.0 },
    { id: 'boost-center-n', x: 0, y: 3.2, z: -5.2, yaw: 0, radius: 2.3 },
    { id: 'boost-center-s', x: 0, y: 3.2, z: 5.2, yaw: Math.PI, radius: 2.3 },
  ],

  // Interactive Bounce Jump Pads (launches kart into the air)
  jumpPads: [
    { id: 'jump-nw', x: -46, y: 0, z: -46, radius: 2.6, launchVy: 17.5 },
    { id: 'jump-ne', x: 46, y: 0, z: -46, radius: 2.6, launchVy: 17.5 },
    { id: 'jump-sw', x: -46, y: 0, z: 46, radius: 2.6, launchVy: 17.5 },
    { id: 'jump-se', x: 46, y: 0, z: 46, radius: 2.6, launchVy: 17.5 },
  ],

  // Interactive Pinball Bumpers (bouncy spring cylinders)
  bumpers: [
    { id: 'bumper-nw', x: -16, y: 0, z: -44, radius: 2.2, height: 2.4, color: '#f43f5e' },
    { id: 'bumper-ne', x: 16, y: 0, z: -44, radius: 2.2, height: 2.4, color: '#f43f5e' },
    { id: 'bumper-sw', x: -16, y: 0, z: 44, radius: 2.2, height: 2.4, color: '#22d3ee' },
    { id: 'bumper-se', x: 16, y: 0, z: 44, radius: 2.2, height: 2.4, color: '#22d3ee' },
  ],

  // Interactive Repair Pads (+25 HP, 12s cooldown)
  healPads: [
    { id: 'heal-n', x: -24, y: 0, z: -64, radius: 2.6 },
    { id: 'heal-s', x: 24, y: 0, z: 64, radius: 2.6 },
  ],
};

/**
 * Computes the height of a ramp at world (x, z), or null if (x, z) is outside the ramp.
 */
export function sampleRampHeight(ramp: RampDef, x: number, z: number): number | null {
  const isZAligned = ramp.climbDir === '+z' || ramp.climbDir === '-z';
  const halfX = (isZAligned ? ramp.width : ramp.length) * 0.5;
  const halfZ = (isZAligned ? ramp.length : ramp.width) * 0.5;

  const dx = x - ramp.x;
  const dz = z - ramp.z;
  if (Math.abs(dx) > halfX || Math.abs(dz) > halfZ) {
    return null;
  }

  let t = 0;
  if (ramp.climbDir === '+z') {
    t = (dz + halfZ) / ramp.length;
  } else if (ramp.climbDir === '-z') {
    t = (halfZ - dz) / ramp.length;
  } else if (ramp.climbDir === '+x') {
    t = (dx + halfX) / ramp.length;
  } else {
    t = (halfX - dx) / ramp.length;
  }

  t = Math.max(0, Math.min(1, t));
  return t * ramp.height;
}

/**
 * Returns the supporting ground/surface elevation beneath a kart at (x, z) given its current Y.
 */
export function getFloorHeightAt(map: ArenaMap, x: number, z: number, currentY: number): number {
  let maxFloor = 0;

  for (const deck of map.decks) {
    const halfW = deck.width * 0.5;
    const halfD = deck.depth * 0.5;
    if (Math.abs(x - deck.x) <= halfW && Math.abs(z - deck.z) <= halfD) {
      const topY = deck.y + deck.height;
      if (currentY >= topY - 0.9) {
        maxFloor = Math.max(maxFloor, topY);
      }
    }
  }

  for (const ramp of map.ramps) {
    const rampY = sampleRampHeight(ramp, x, z);
    if (rampY !== null && currentY >= rampY - 0.95) {
      maxFloor = Math.max(maxFloor, rampY);
    }
  }

  return maxFloor;
}

function resolveCircleVsBox(
  x: number,
  z: number,
  radius: number,
  box: Pick<BoxObstacle, 'x' | 'z' | 'width' | 'depth'>
): { x: number; z: number; collided: boolean } {
  const halfW = box.width * 0.5;
  const halfD = box.depth * 0.5;
  const minX = box.x - halfW;
  const maxX = box.x + halfW;
  const minZ = box.z - halfD;
  const maxZ = box.z + halfD;

  const closestX = Math.max(minX, Math.min(x, maxX));
  const closestZ = Math.max(minZ, Math.min(z, maxZ));

  const dx = x - closestX;
  const dz = z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) {
    return { x, z, collided: false };
  }

  if (distSq < 1e-8) {
    const penLeft = Math.abs(x - minX);
    const penRight = Math.abs(maxX - x);
    const penTop = Math.abs(z - minZ);
    const penBottom = Math.abs(maxZ - z);
    const minPen = Math.min(penLeft, penRight, penTop, penBottom);
    if (minPen === penLeft) return { x: minX - radius, z, collided: true };
    if (minPen === penRight) return { x: maxX + radius, z, collided: true };
    if (minPen === penTop) return { x, z: minZ - radius, collided: true };
    return { x, z: maxZ + radius, collided: true };
  }

  const dist = Math.sqrt(distSq);
  const overlap = radius - dist;
  return {
    x: x + (dx / dist) * overlap,
    z: z + (dz / dist) * overlap,
    collided: true,
  };
}

/**
 * Pushes a kart circle out of arena boundaries, obstacles, bumpers, and lower deck/ramp walls.
 */
export function resolveArenaCollisions(
  map: ArenaMap,
  x: number,
  y: number,
  z: number,
  radius: number
): { x: number; z: number; hitWall: boolean; hitBumperId: string | null; bumperNx: number; bumperNz: number } {
  let nx = x;
  let nz = z;
  let hitWall = false;
  let hitBumperId: string | null = null;
  let bumperNx = 0;
  let bumperNz = 0;

  for (const obs of map.obstacles) {
    if (y >= obs.y + obs.height - 0.25) continue;
    const res = resolveCircleVsBox(nx, nz, radius, obs);
    nx = res.x;
    nz = res.z;
    if (res.collided) hitWall = true;
  }

  for (const deck of map.decks) {
    if (y >= deck.y + deck.height - 0.9) continue;
    const res = resolveCircleVsBox(nx, nz, radius, deck);
    nx = res.x;
    nz = res.z;
    if (res.collided) hitWall = true;
  }

  for (const ramp of map.ramps) {
    const isZAligned = ramp.climbDir === '+z' || ramp.climbDir === '-z';
    const halfX = (isZAligned ? ramp.width : ramp.length) * 0.5;
    const halfZ = (isZAligned ? ramp.length : ramp.width) * 0.5;
    const closestX = Math.max(ramp.x - halfX, Math.min(nx, ramp.x + halfX));
    const closestZ = Math.max(ramp.z - halfZ, Math.min(nz, ramp.z + halfZ));
    const edgeHeight = sampleRampHeight(ramp, closestX, closestZ) ?? 0;

    if (y >= edgeHeight - 0.75) continue;

    const res = resolveCircleVsBox(nx, nz, radius, {
      x: ramp.x,
      z: ramp.z,
      width: halfX * 2,
      depth: halfZ * 2,
    });
    nx = res.x;
    nz = res.z;
    if (res.collided) hitWall = true;
  }

  // Pinball bumpers (cylindrical collision)
  for (const b of map.bumpers) {
    if (y >= b.y + b.height) continue;
    const dx = nx - b.x;
    const dz = nz - b.z;
    const minDist = radius + b.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      const dist = Math.max(0.001, Math.sqrt(distSq));
      const ux = dx / dist;
      const uz = dz / dist;
      nx = b.x + ux * minDist;
      nz = b.z + uz * minDist;
      hitBumperId = b.id;
      bumperNx = ux;
      bumperNz = uz;
    }
  }

  const limitX = map.halfWidth - radius;
  const limitZ = map.halfDepth - radius;
  if (nx < -limitX) {
    nx = -limitX;
    hitWall = true;
  } else if (nx > limitX) {
    nx = limitX;
    hitWall = true;
  }
  if (nz < -limitZ) {
    nz = -limitZ;
    hitWall = true;
  } else if (nz > limitZ) {
    nz = limitZ;
    hitWall = true;
  }

  return { x: nx, z: nz, hitWall, hitBumperId, bumperNx, bumperNz };
}
