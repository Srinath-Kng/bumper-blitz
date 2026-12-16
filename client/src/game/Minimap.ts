import { ARENA_MAP, MysteryBoxState, WorldKartSnapshot } from '@bumper-blitz/shared';

/**
 * Draws a crisp 2D tactical radar showing arena geometry, active mystery boxes,
 * opponents, and the local player's position + heading.
 */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staticCanvas: HTMLCanvasElement;
  private readonly size: number;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.size = canvas.width;
    this.ctx = canvas.getContext('2d')!;
    this.staticCanvas = document.createElement('canvas');
    this.staticCanvas.width = this.size;
    this.staticCanvas.height = this.size;
    this.bakeStaticLayer();
  }

  private bakeStaticLayer(): void {
    const ctx = this.staticCanvas.getContext('2d')!;
    const s = this.size;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(0, 0, s, s);

    const scale = (s - 16) / (ARENA_MAP.halfWidth * 2);

    for (const d of ARENA_MAP.decks) {
      const [cx, cz] = this.toMapCoord(d.x, d.z);
      ctx.fillStyle = d.color === '#f59e0b' ? 'rgba(245, 158, 11, 0.38)' : 'rgba(14, 165, 233, 0.32)';
      ctx.fillRect(
        cx - (d.width * scale) / 2,
        cz - (d.depth * scale) / 2,
        d.width * scale,
        d.depth * scale
      );
    }

    ctx.fillStyle = '#a855f7';
    for (const jp of ARENA_MAP.jumpPads) {
      const [jx, jz] = this.toMapCoord(jp.x, jp.z);
      ctx.beginPath();
      ctx.arc(jx, jz, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f43f5e';
    for (const b of ARENA_MAP.bumpers) {
      const [bx, bz] = this.toMapCoord(b.x, b.z);
      ctx.beginPath();
      ctx.arc(bx, bz, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    for (const obs of ARENA_MAP.obstacles) {
      const [ox, oz] = this.toMapCoord(obs.x, obs.z);
      ctx.fillRect(
        ox - (obs.width * scale) / 2,
        oz - (obs.depth * scale) / 2,
        obs.width * scale,
        obs.depth * scale
      );
    }
  }

  private toMapCoord(x: number, z: number): [number, number] {
    const pad = 8;
    const usable = this.size - pad * 2;
    const nx = (x + ARENA_MAP.halfWidth) / (ARENA_MAP.halfWidth * 2);
    const nz = (z + ARENA_MAP.halfDepth) / (ARENA_MAP.halfDepth * 2);
    return [pad + nx * usable, pad + nz * usable];
  }

  public render(
    localKart: { x: number; z: number; yaw: number; alive: boolean },
    allKarts: WorldKartSnapshot[],
    localId: string | null,
    boxes: MysteryBoxState[]
  ): void {
    const ctx = this.ctx;
    const s = this.size;
    ctx.clearRect(0, 0, s, s);
    ctx.drawImage(this.staticCanvas, 0, 0);

    // Active mystery boxes
    const activeSet = new Set(boxes.filter((b) => b.active).map((b) => b.id));
    ctx.fillStyle = '#facc15';
    for (const mb of ARENA_MAP.mysteryBoxes) {
      if (!activeSet.has(mb.id)) continue;
      const [bx, bz] = this.toMapCoord(mb.x, mb.z);
      ctx.fillRect(bx - 2, bz - 2, 4, 4);
    }

    // Opponent dots
    for (const k of allKarts) {
      if (k.id === localId || !k.alive) continue;
      const [kx, kz] = this.toMapCoord(k.x, k.z);
      ctx.beginPath();
      ctx.arc(kx, kz, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = k.color;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Local player directional arrow (forward = (-sin(yaw), -cos(yaw)))
    if (localKart.alive) {
      const [px, pz] = this.toMapCoord(localKart.x, localKart.z);
      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate(-localKart.yaw);
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(4.5, 4.5);
      ctx.lineTo(0, 2);
      ctx.lineTo(-4.5, 4.5);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
  }
}
