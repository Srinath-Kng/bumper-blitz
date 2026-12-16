import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BoulderSnapshot,
  CarePackageSnapshot,
  CombatEvent,
  DecoySnapshot,
  FakeBoxSnapshot,
  HazardSnapshot,
  MineSnapshot,
  ProjectileSnapshot,
  TrapMarkerSnapshot,
  TurretSnapshot,
} from '@bumper-blitz/shared';
import { AudioEngine } from './AudioEngine';

interface ExplosionEffect {
  group: THREE.Group;
  ring: THREE.Mesh;
  core: THREE.Mesh;
  sparks: { mesh: THREE.Mesh; vx: number; vy: number; vz: number }[];
  age: number;
  maxAge: number;
}

interface Particle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  grow: number;
}

/**
 * Renders multi-part low-poly 3D projectiles, spiked mines, kart drift/exhaust
 * particle trails, and radial explosion VFX.
 */
export class WeaponFX {
  public readonly group = new THREE.Group();
  private readonly projectileMeshes = new Map<string, THREE.Group>();
  private readonly mineMeshes = new Map<string, THREE.Group>();
  private readonly hazardMeshes = new Map<string, THREE.Group>();
  private readonly turretMeshes = new Map<string, THREE.Group>();
  private readonly decoyMeshes = new Map<string, THREE.Group>();
  private readonly carePackageMeshes = new Map<string, THREE.Group>();
  private readonly trapMeshes = new Map<string, THREE.Group>();
  private readonly boulderMeshes = new Map<string, THREE.Group>();
  private readonly fakeBoxMeshes = new Map<string, THREE.Group>();
  private readonly loadedModels = new Map<string, THREE.Group>();
  private readonly explosions: ExplosionEffect[] = [];
  private readonly particles: Particle[] = [];
  private readonly smokeGeo = new THREE.DodecahedronGeometry(0.24, 0);
  private trailTimer = 0;

  public onExplosionNearCamera?: (x: number, y: number, z: number, radius: number) => void;

  constructor() {
    this.preloadModels();
  }

  private preloadModels(): void {
    const loader = new GLTFLoader();
    const specs: {
      key: string;
      url: string;
      rotX?: number;
      rotY?: number;
      targetSize: number;
      groundY?: boolean;
      tintHex?: number;
    }[] = [
      { key: 'chest', url: '/models/pirate_chest.glb', targetSize: 1.75, groundY: true },
      { key: 'machine_gun', url: '/models/weapons/ammo_machinegun.glb', rotX: -Math.PI / 2, targetSize: 0.85 },
      { key: 'bullet', url: '/models/weapons/weapon-ammo-bullet.glb', rotY: Math.PI, targetSize: 0.95 },
      { key: 'rocket', url: '/models/weapons/ammo_rocket.glb', rotY: Math.PI, targetSize: 1.65 },
      { key: 'homing_rocket', url: '/models/weapons/ammo_rocketModern.glb', rotY: Math.PI, targetSize: 1.7 },
      { key: 'cannon_ball', url: '/models/weapons/cannon-ball.glb', targetSize: 0.95 },
      { key: 'grenuke', url: '/models/weapons/grenade.glb', targetSize: 0.95 },
      { key: 'snowball', url: '/models/weapons/detail-crystal.glb', rotX: -Math.PI / 2, targetSize: 0.95, tintHex: 0x7dd3fc },
      { key: 'bomb', url: '/models/weapons/bomb.glb', targetSize: 1.15, groundY: true },
      { key: 'turret', url: '/models/weapons/weapon-turret.glb', rotY: Math.PI, targetSize: 1.35, groundY: true },
    ];

    for (const s of specs) {
      void loader
        .loadAsync(s.url)
        .then((gltf) => {
          const wrapper = new THREE.Group();
          const raw = gltf.scene;
          if (s.rotX) raw.rotation.x = s.rotX;
          if (s.rotY) raw.rotation.y = s.rotY;
          raw.updateMatrixWorld(true);

          const box = new THREE.Box3().setFromObject(raw);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          const maxDim = Math.max(size.x, size.y, size.z, 0.001);
          const scale = s.targetSize / maxDim;
          raw.scale.setScalar(scale);
          raw.position.set(
            -center.x * scale,
            s.groundY ? -box.min.y * scale : -center.y * scale,
            -center.z * scale
          );

          raw.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = false;
              if (s.tintHex !== undefined) {
                const mat = (m.material as THREE.MeshStandardMaterial).clone();
                mat.color.setHex(s.tintHex);
                if ('emissive' in mat) {
                  mat.emissive.setHex(0x38bdf8);
                  mat.emissiveIntensity = 0.45;
                }
                m.material = mat;
              }
            }
          });

          wrapper.add(raw);
          this.loadedModels.set(s.key, wrapper);
        })
        .catch(() => undefined);
    }
  }

  public emitKartTrails(
    karts: { x: number; y: number; z: number; yaw: number; speed: number; driftDir: number; boostTimer: number; alive: boolean; characterId?: string; dodgeTimer?: number }[],
    dt: number
  ): void {
    this.trailTimer += dt;
    if (this.trailTimer < 0.04) return;
    this.trailTimer = 0;

    for (const k of karts) {
      if (!k.alive) continue;
      const fx = -Math.sin(k.yaw);
      const fz = -Math.cos(k.yaw);
      const rx = Math.cos(k.yaw);
      const rz = -Math.sin(k.yaw);

      if ((k.dodgeTimer ?? 0) > 0) {
        this.spawnParticle(
          k.x + (Math.random() - 0.5) * 1.4,
          k.y + 0.5,
          k.z + (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 2.5,
          1.8,
          (Math.random() - 0.5) * 2.5,
          Math.random() < 0.5 ? 0xf472b6 : 0xfacc15,
          0.95,
          0.3
        );
      }

      if (k.driftDir !== 0 && Math.abs(k.speed) > 6) {
        const isIlakiya = k.characterId === 'ilakiya';
        const isSakthi = k.characterId === 'sakthi';
        const color = isIlakiya
          ? (Math.random() < 0.5 ? 0xf472b6 : 0xfacc15)
          : isSakthi
            ? 0xa5b4fc
            : 0xe2e8f0;
        for (const side of [-0.9, 0.9]) {
          this.spawnParticle(
            k.x - fx * 0.95 + rx * side,
            k.y + 0.18,
            k.z - fz * 0.95 + rz * side,
            (Math.random() - 0.5) * 1.5,
            1.4 + Math.random() * 0.8,
            (Math.random() - 0.5) * 1.5,
            color,
            isIlakiya ? 0.65 : isSakthi ? 0.55 : 0.38,
            isIlakiya ? 0.5 : 1.6
          );
        }
      } else if (k.boostTimer > 0) {
        this.spawnParticle(
          k.x - fx * 1.5,
          k.y + 0.5,
          k.z - fz * 1.5,
          -fx * 3 + (Math.random() - 0.5),
          0.9,
          -fz * 3 + (Math.random() - 0.5),
          0xf97316,
          0.26,
          0.4
        );
      }
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    maxAge: number,
    grow: number
  ): void {
    if (this.particles.length > 75) return;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
    });
    const mesh = new THREE.Mesh(this.smokeGeo, mat);
    mesh.position.set(x, y, z);
    this.group.add(mesh);
    this.particles.push({ mesh, vx, vy, vz, age: 0, maxAge, grow });
  }

  public sync(
    projectiles: ProjectileSnapshot[],
    mines: MineSnapshot[],
    events: CombatEvent[],
    dt: number,
    elapsed: number,
    audio: AudioEngine,
    localPlayerId: string | null,
    hazards: HazardSnapshot[] = [],
    turrets: TurretSnapshot[] = [],
    decoys: DecoySnapshot[] = [],
    carePackages: CarePackageSnapshot[] = [],
    traps: TrapMarkerSnapshot[] = [],
    boulders: BoulderSnapshot[] = [],
    localPos: { x: number; z: number } = { x: 0, z: 0 },
    localCharacterId = '',
    fakeBoxes: FakeBoxSnapshot[] = []
  ): void {
    // 1. Sync projectiles
    const activeProjIds = new Set<string>();
    for (const p of projectiles) {
      activeProjIds.add(p.id);
      let mesh = this.projectileMeshes.get(p.id);
      if (!mesh) {
        mesh = this.createProjectileMesh(p.kind);
        this.projectileMeshes.set(p.id, mesh);
        this.group.add(mesh);
        if (p.ownerId === localPlayerId) {
          const sfxKind =
            p.kind === 'machine_gun'
              ? 'mg'
              : p.kind === 'bullet'
                ? 'bullet'
                : p.kind === 'cannon_ball'
                  ? 'cannon'
                  : p.kind === 'grenuke'
                    ? 'grenuke'
                    : p.kind === 'snowball'
                      ? 'snowball'
                      : p.kind === 'homing_rocket'
                        ? 'homing'
                        : 'rocket';
          audio.playFireSound(sfxKind);
        }
      }
      mesh.position.set(p.x, p.y, p.z);
      // Forward is -Z in local space
      mesh.rotation.y = Math.atan2(-p.vx, -p.vz);
      if (p.kind !== 'machine_gun' && p.kind !== 'bullet') {
        mesh.rotation.z = elapsed * 8;
        if (Math.random() < 0.45) {
          const trailColor =
            p.kind === 'snowball'
              ? 0x7dd3fc
              : p.kind === 'grenuke'
                ? 0x4ade80
                : p.kind === 'homing_rocket'
                  ? 0x38bdf8
                  : 0xfdba74;
          this.spawnParticle(
            p.x,
            p.y,
            p.z,
            (Math.random() - 0.5) * 1.2,
            0.6,
            (Math.random() - 0.5) * 1.2,
            trailColor,
            0.28,
            1.1
          );
        }
      }
    }
    for (const [id, mesh] of this.projectileMeshes.entries()) {
      if (!activeProjIds.has(id)) {
        this.group.remove(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    // 2. Sync mines
    const activeMineIds = new Set<string>();
    for (const m of mines) {
      activeMineIds.add(m.id);
      let mesh = this.mineMeshes.get(m.id);
      if (!mesh) {
        mesh = this.createMineMesh();
        this.mineMeshes.set(m.id, mesh);
        this.group.add(mesh);
        if (m.ownerId === localPlayerId) {
          audio.playFireSound('mine');
        }
      }
      mesh.position.set(m.x, m.y + 0.25, m.z);
      mesh.rotation.y = elapsed * 2.0;
      const beacon = mesh.getObjectByName('beacon') as THREE.Mesh | undefined;
      if (beacon) {
        const mat = beacon.material as THREE.MeshBasicMaterial;
        const pulse = Math.sin(elapsed * 14) > 0;
        mat.color.setHex(m.armed ? (pulse ? 0xef4444 : 0xfacc15) : 0x64748b);
      }
    }
    for (const [id, mesh] of this.mineMeshes.entries()) {
      if (!activeMineIds.has(id)) {
        this.group.remove(mesh);
        this.mineMeshes.delete(id);
      }
    }

    // 2b. Sync ability hazards (oil slick & cryo trap)
    const activeHazIds = new Set<string>();
    for (const h of hazards) {
      activeHazIds.add(h.id);
      let mesh = this.hazardMeshes.get(h.id);
      if (!mesh) {
        mesh = this.createHazardMesh(h.kind);
        this.hazardMeshes.set(h.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(h.x, h.y + 0.08, h.z);
    }
    for (const [id, mesh] of this.hazardMeshes.entries()) {
      if (!activeHazIds.has(id)) {
        this.group.remove(mesh);
        this.hazardMeshes.delete(id);
      }
    }

    // 2c. Sync mini-turrets
    const activeTurretIds = new Set<string>();
    for (const t of turrets) {
      activeTurretIds.add(t.id);
      let mesh = this.turretMeshes.get(t.id);
      if (!mesh) {
        mesh = this.createTurretMesh();
        this.turretMeshes.set(t.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(t.x, t.y, t.z);
      mesh.rotation.y = t.yaw;
    }
    for (const [id, mesh] of this.turretMeshes.entries()) {
      if (!activeTurretIds.has(id)) {
        this.group.remove(mesh);
        this.turretMeshes.delete(id);
      }
    }

    // 2d. Sync decoy karts
    const activeDecoyIds = new Set<string>();
    for (const d of decoys) {
      activeDecoyIds.add(d.id);
      let mesh = this.decoyMeshes.get(d.id);
      if (!mesh) {
        mesh = this.createDecoyMesh();
        this.decoyMeshes.set(d.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(d.x, d.y, d.z);
      mesh.rotation.y = d.yaw;
    }
    for (const [id, mesh] of this.decoyMeshes.entries()) {
      if (!activeDecoyIds.has(id)) {
        this.group.remove(mesh);
        this.decoyMeshes.delete(id);
      }
    }

    // 2e. Sync Srinivasan Care Package gift boxes
    const activePkgIds = new Set<string>();
    for (const pkg of carePackages) {
      activePkgIds.add(pkg.id);
      let mesh = this.carePackageMeshes.get(pkg.id);
      if (!mesh) {
        mesh = this.createCarePackageMesh();
        this.carePackageMeshes.set(pkg.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(pkg.x, pkg.y + 0.95 + Math.sin(elapsed * 3.2) * 0.16, pkg.z);
      mesh.rotation.y = elapsed * 1.5;
    }
    for (const [id, mesh] of this.carePackageMeshes.entries()) {
      if (!activePkgIds.has(id)) {
        this.group.remove(mesh);
        this.carePackageMeshes.delete(id);
      }
    }

    // 2f. Sync Girish Tic-Tac-Traps (enemies can only see within 6u)
    const activeTrapIds = new Set<string>();
    for (const tr of traps) {
      activeTrapIds.add(tr.id);
      let mesh = this.trapMeshes.get(tr.id);
      if (!mesh) {
        mesh = this.createTrapMesh(tr.mark);
        this.trapMeshes.set(tr.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(tr.x, tr.y + 0.08, tr.z);
      const dist = Math.hypot(tr.x - localPos.x, tr.z - localPos.z);
      // Keerthana Passive Clear Sight spots hidden traps anywhere
      mesh.visible =
        tr.ownerId === localPlayerId || localCharacterId === 'keerthana' || dist <= 6.0;
    }
    for (const [id, mesh] of this.trapMeshes.entries()) {
      if (!activeTrapIds.has(id)) {
        this.group.remove(mesh);
        this.trapMeshes.delete(id);
      }
    }

    // 2g. Sync Harish Rock Solid boulders
    const activeBoulderIds = new Set<string>();
    for (const b of boulders) {
      activeBoulderIds.add(b.id);
      let mesh = this.boulderMeshes.get(b.id);
      if (!mesh) {
        mesh = this.createBoulderMesh();
        this.boulderMeshes.set(b.id, mesh);
        this.group.add(mesh);
      }
      mesh.position.set(b.x, b.y + 1.15, b.z);
      const hpScale = 0.72 + (b.hp / 3) * 0.28;
      mesh.scale.setScalar(hpScale);
    }
    for (const [id, mesh] of this.boulderMeshes.entries()) {
      if (!activeBoulderIds.has(id)) {
        this.group.remove(mesh);
        this.boulderMeshes.delete(id);
      }
    }

    // 2h. Sync Fake Lootboxes (pirate_chest decoys with subtle red danger glint for owner)
    const activeFakeIds = new Set<string>();
    for (const fb of fakeBoxes) {
      activeFakeIds.add(fb.id);
      let mesh = this.fakeBoxMeshes.get(fb.id);
      if (!mesh) {
        mesh = this.createFakeBoxMesh(fb.ownerId === localPlayerId);
        this.fakeBoxMeshes.set(fb.id, mesh);
        this.group.add(mesh);
        if (fb.ownerId === localPlayerId) {
          audio.playFireSound('mine');
        }
      }
      mesh.position.set(fb.x, fb.y + 1.05 + Math.sin(elapsed * 2.5) * 0.18, fb.z);
      mesh.rotation.y = elapsed * 1.6;
    }
    for (const [id, mesh] of this.fakeBoxMeshes.entries()) {
      if (!activeFakeIds.has(id)) {
        this.group.remove(mesh);
        this.fakeBoxMeshes.delete(id);
      }
    }

    // 3. Handle combat events
    for (const ev of events) {
      if (ev.type === 'explosion') {
        this.spawnExplosion(ev.x, ev.y, ev.z, ev.color, ev.radius);
        this.onExplosionNearCamera?.(ev.x, ev.y, ev.z, ev.radius);
        audio.playExplosion(ev.radius);
      } else if (ev.type === 'hit') {
        if (ev.attackerId === localPlayerId) {
          audio.playHitConfirm();
        }
      } else if (ev.type === 'kill') {
        if (ev.killerId === localPlayerId) {
          audio.playKillFanfare();
        }
      } else if (ev.type === 'pickup' && ev.playerId === localPlayerId) {
        audio.playPickupChime();
      } else if (ev.type === 'sfx') {
        if (ev.kind === 'squeak') audio.playSqueakyHorn();
        else if (ev.kind === 'laugh') audio.playCartoonLaugh();
        else if (ev.kind === 'airhorn') {
          audio.playAirHorn();
          this.onExplosionNearCamera?.(ev.x, ev.y, ev.z, 10);
        } else if (ev.kind === 'heart') audio.playHeartHorn();
        else if (ev.kind === 'cheer') audio.playCheerChime();
        else if (ev.kind === 'ping') audio.playRadarPing();
      }
    }

    // 4. Animate particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      const t = Math.min(1, pt.age / pt.maxAge);
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y += pt.vy * dt;
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.scale.setScalar(0.6 + t * pt.grow);
      const mat = pt.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.72 * (1 - t);
      if (pt.age >= pt.maxAge) {
        this.group.remove(pt.mesh);
        mat.dispose();
        this.particles.splice(i, 1);
      }
    }

    // 4. Animate active explosions
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.age += dt;
      const t = Math.min(1, ex.age / ex.maxAge);

      ex.ring.scale.setScalar(0.3 + t * 1.4);
      (ex.ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - t);

      ex.core.scale.setScalar(0.5 + t * 1.8);
      (ex.core.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - t);

      for (const s of ex.sparks) {
        s.mesh.position.x += s.vx * dt;
        s.mesh.position.y += s.vy * dt;
        s.mesh.position.z += s.vz * dt;
        s.vy -= 18 * dt;
        s.mesh.scale.setScalar(Math.max(0.05, 1 - t));
      }

      if (ex.age >= ex.maxAge) {
        this.group.remove(ex.group);
        this.explosions.splice(i, 1);
      }
    }
  }

  private createProjectileMesh(kind: ProjectileSnapshot['kind']): THREE.Group {
    const g = new THREE.Group();
    const glbTpl = this.loadedModels.get(kind);

    if (glbTpl) {
      g.add(glbTpl.clone(true));
      if (kind === 'rocket' || kind === 'homing_rocket') {
        const flameGeo = new THREE.ConeGeometry(0.18, 0.65, 8);
        flameGeo.rotateX(Math.PI / 2);
        const flame = new THREE.Mesh(
          flameGeo,
          new THREE.MeshBasicMaterial({ color: kind === 'homing_rocket' ? 0x38bdf8 : 0xfacc15 })
        );
        flame.position.z = 0.9;
        g.add(flame);
      } else if (kind === 'grenuke') {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.55, 0.06, 8, 16),
          new THREE.MeshBasicMaterial({ color: 0x4ade80 })
        );
        g.add(ring);
      }
      return g;
    }

    if (kind === 'machine_gun' || kind === 'bullet') {
      const bolt = new THREE.Mesh(
        new THREE.BoxGeometry(kind === 'bullet' ? 0.22 : 0.16, kind === 'bullet' ? 0.22 : 0.16, kind === 'bullet' ? 1.15 : 0.75),
        new THREE.MeshBasicMaterial({ color: kind === 'bullet' ? 0xfde047 : 0xfacc15 })
      );
      g.add(bolt);
      return g;
    }

    if (kind === 'cannon_ball') {
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(0.46, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.75 })
      );
      const fuse = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xf97316 })
      );
      fuse.position.set(0, 0.42, 0.15);
      g.add(ball, fuse);
      return g;
    }

    if (kind === 'grenuke') {
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.48, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x22c55e, emissiveIntensity: 0.45, roughness: 0.3 })
      );
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.48, 0.08, 8, 16),
        new THREE.MeshBasicMaterial({ color: 0xef4444 })
      );
      g.add(body, band);
      return g;
    }

    if (kind === 'snowball') {
      const ball = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.42, 1),
        new THREE.MeshStandardMaterial({ color: 0xe0f2fe, emissive: 0x38bdf8, emissiveIntensity: 0.45, roughness: 0.2 })
      );
      g.add(ball);
      return g;
    }

    const isHoming = kind === 'homing_rocket';
    const bodyColor = isHoming ? 0x1e293b : 0xf8fafc;
    const tipColor = isHoming ? 0xef4444 : 0xf97316;

    // Cylindrical fuselage along Z (rotated from Y)
    const bodyGeo = new THREE.CylinderGeometry(0.2, 0.22, 1.05, 10);
    bodyGeo.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(
      bodyGeo,
      new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.35, metalness: 0.25 })
    );
    g.add(body);

    // Pointed nose cone facing -Z
    const noseGeo = new THREE.ConeGeometry(0.22, 0.52, 10);
    noseGeo.rotateX(-Math.PI / 2);
    const nose = new THREE.Mesh(
      noseGeo,
      new THREE.MeshStandardMaterial({
        color: tipColor,
        emissive: tipColor,
        emissiveIntensity: 0.35,
        roughness: 0.3,
      })
    );
    nose.position.z = -0.78;
    g.add(nose);

    // 4 tail fins at +Z
    const finMat = new THREE.MeshStandardMaterial({ color: tipColor, roughness: 0.4 });
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.32), finMat);
      fin.position.z = 0.4;
      const angle = (i * Math.PI) / 2;
      fin.rotation.z = angle;
      fin.position.x = Math.sin(angle) * 0.24;
      fin.position.y = Math.cos(angle) * 0.24;
      g.add(fin);
    }

    // Seeker ring for homing missile
    if (isHoming) {
      const seeker = new THREE.Mesh(
        new THREE.TorusGeometry(0.26, 0.05, 8, 16),
        new THREE.MeshBasicMaterial({ color: 0xfacc15 })
      );
      seeker.position.z = -0.35;
      g.add(seeker);
    }

    // Thruster flame cone at +Z
    const flameGeo = new THREE.ConeGeometry(0.18, 0.65, 8);
    flameGeo.rotateX(Math.PI / 2);
    const flame = new THREE.Mesh(
      flameGeo,
      new THREE.MeshBasicMaterial({ color: isHoming ? 0x38bdf8 : 0xfacc15 })
    );
    flame.position.z = 0.82;
    g.add(flame);

    return g;
  }

  private createMineMesh(): THREE.Group {
    const g = new THREE.Group();
    const bombTpl = this.loadedModels.get('bomb');
    if (bombTpl) {
      const bomb = bombTpl.clone(true);
      bomb.position.y = -0.25;
      g.add(bomb);
    } else {
      const core = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.55, 0),
        new THREE.MeshStandardMaterial({ color: 0x312e81, roughness: 0.45, metalness: 0.35 })
      );
      g.add(core);
    }

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    beacon.name = 'beacon';
    beacon.position.y = 0.78;
    g.add(beacon);

    return g;
  }

  private spawnExplosion(x: number, y: number, z: number, colorHex: string, radius: number): void {
    const exGroup = new THREE.Group();
    exGroup.position.set(x, y, z);

    const color = new THREE.Color(colorHex);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.35, radius * 0.95, 24),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    exGroup.add(ring);

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(Math.min(2.6, radius * 0.42), 12, 10),
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.75,
      })
    );
    exGroup.add(core);

    if (radius >= 15) {
      const bombTpl = this.loadedModels.get('bomb');
      if (bombTpl) {
        const warhead = bombTpl.clone(true);
        warhead.scale.setScalar(2.4);
        exGroup.add(warhead);
      }
    }

    const sparks: ExplosionEffect['sparks'] = [];
    const sparkGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    const sparkMat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < 6; i++) {
      const sm = new THREE.Mesh(sparkGeo, sparkMat);
      const ang = (i / 6) * Math.PI * 2;
      exGroup.add(sm);
      sparks.push({
        mesh: sm,
        vx: Math.cos(ang) * (4 + radius * 1.4),
        vy: 5 + Math.random() * 4,
        vz: Math.sin(ang) * (4 + radius * 1.4),
      });
    }

    this.group.add(exGroup);
    this.explosions.push({
      group: exGroup,
      ring,
      core,
      sparks,
      age: 0,
      maxAge: 0.45,
    });
  }

  private createHazardMesh(kind: HazardSnapshot['kind']): THREE.Group {
    const g = new THREE.Group();
    const isOil = kind === 'oil_slick';
    const puddle = new THREE.Mesh(
      new THREE.CylinderGeometry(1.75, 1.85, 0.08, 16),
      new THREE.MeshBasicMaterial({
        color: isOil ? 0x3b0764 : 0x22d3ee,
        transparent: true,
        opacity: 0.78,
      })
    );
    g.add(puddle);
    return g;
  }

  private createTurretMesh(): THREE.Group {
    const g = new THREE.Group();
    const turretTpl = this.loadedModels.get('turret');
    if (turretTpl) {
      g.add(turretTpl.clone(true));
      return g;
    }
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.75, 0.7, 10),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 })
    );
    base.position.y = 0.35;
    g.add(base);

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.45, 0.7),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
    );
    head.position.y = 0.85;
    g.add(head);

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.9, 8),
      new THREE.MeshStandardMaterial({ color: 0x0f172a })
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.85, -0.55);
    g.add(barrel);
    return g;
  }

  private createDecoyMesh(): THREE.Group {
    const g = new THREE.Group();
    const holoMat = new THREE.MeshBasicMaterial({
      color: 0xec4899,
      wireframe: true,
      transparent: true,
      opacity: 0.75,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.65, 2.3), holoMat);
    hull.position.y = 0.6;
    g.add(hull);
    return g;
  }

  private createCarePackageMesh(): THREE.Group {
    const g = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.15, 1.15),
      new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.45 })
    );
    g.add(box);
    const ribbonMat = new THREE.MeshBasicMaterial({ color: 0x14b8a6 });
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 0.22), ribbonMat);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.2, 1.2), ribbonMat);
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf472b6 }));
    bow.position.y = 0.68;
    g.add(r1, r2, bow);
    return g;
  }

  private createTrapMesh(mark: 'X' | 'O'): THREE.Group {
    const g = new THREE.Group();
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 10;
    ctx.stroke();

    ctx.fillStyle = mark === 'X' ? '#ef4444' : '#0284c7';
    ctx.font = 'bold 82px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(mark, 64, 68);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(2.3, 2.3),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })
    );
    disc.rotation.x = -Math.PI / 2;
    g.add(disc);
    return g;
  }

  private createBoulderMesh(): THREE.Group {
    const g = new THREE.Group();
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.85, 0),
      new THREE.MeshStandardMaterial({ color: 0xc2a378, roughness: 0.9, flatShading: true })
    );
    rock.castShadow = true;
    rock.receiveShadow = true;
    g.add(rock);
    return g;
  }

  private createFakeBoxMesh(isOwner: boolean): THREE.Group {
    const g = new THREE.Group();
    const chestTpl = this.loadedModels.get('chest');
    if (chestTpl) {
      const chest = chestTpl.clone(true);
      chest.position.set(0, -0.68, 0);
      g.add(chest);
    } else {
      const cube = new THREE.Mesh(
        new THREE.BoxGeometry(1.3, 1.0, 1.3),
        new THREE.MeshStandardMaterial({ color: 0xd97706, emissive: 0xb45309, emissiveIntensity: 0.35 })
      );
      g.add(cube);
    }
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.0, 1.32, 18),
      new THREE.MeshBasicMaterial({
        color: isOwner ? 0xef4444 : 0xfacc15,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isOwner ? 0.75 : 0.45,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.62;
    g.add(ring);
    return g;
  }

  public clear(): void {
    for (const m of this.projectileMeshes.values()) this.group.remove(m);
    for (const m of this.mineMeshes.values()) this.group.remove(m);
    for (const m of this.hazardMeshes.values()) this.group.remove(m);
    for (const m of this.turretMeshes.values()) this.group.remove(m);
    for (const m of this.decoyMeshes.values()) this.group.remove(m);
    for (const m of this.carePackageMeshes.values()) this.group.remove(m);
    for (const m of this.trapMeshes.values()) this.group.remove(m);
    for (const m of this.boulderMeshes.values()) this.group.remove(m);
    for (const m of this.fakeBoxMeshes.values()) this.group.remove(m);
    for (const e of this.explosions) this.group.remove(e.group);
    for (const pt of this.particles) {
      this.group.remove(pt.mesh);
      (pt.mesh.material as THREE.MeshBasicMaterial).dispose();
    }
    this.projectileMeshes.clear();
    this.mineMeshes.clear();
    this.hazardMeshes.clear();
    this.turretMeshes.clear();
    this.decoyMeshes.clear();
    this.carePackageMeshes.clear();
    this.trapMeshes.clear();
    this.boulderMeshes.clear();
    this.fakeBoxMeshes.clear();
    this.explosions.length = 0;
    this.particles.length = 0;
  }
}
