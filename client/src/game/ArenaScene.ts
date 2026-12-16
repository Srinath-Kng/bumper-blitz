import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ArenaMap, RampDef } from '@bumper-blitz/shared';

interface AnimatedMysteryBox {
  id: string;
  mesh: THREE.Group;
  padMat: THREE.MeshStandardMaterial;
  baseY: number;
  phase: number;
  active: boolean;
}

const propTemplateCache = new Map<string, Promise<THREE.Group>>();

/**
 * Loads a GLB prop once and normalizes it to unit bounds [1, 1, 1] centered on X/Z with bottom at Y=0.
 */
function loadNormalizedPropTemplate(url: string, castShadow = false): Promise<THREE.Group> {
  const cacheKey = `${url}:${castShadow ? 's' : 'n'}`;
  let cached = propTemplateCache.get(cacheKey);
  if (!cached) {
    const loader = new GLTFLoader();
    cached = loader.loadAsync(url).then((gltf) => {
      const wrapper = new THREE.Group();
      const raw = gltf.scene;
      raw.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(raw);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const sx = size.x > 0.001 ? 1 / size.x : 1;
      const sy = size.y > 0.001 ? 1 / size.y : 1;
      const sz = size.z > 0.001 ? 1 / size.z : 1;
      raw.scale.set(sx, sy, sz);
      raw.position.set(-center.x * sx, -box.min.y * sy, -center.z * sz);

      raw.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = castShadow;
          obj.receiveShadow = true;
        }
      });

      wrapper.add(raw);
      return wrapper;
    });
    propTemplateCache.set(cacheKey, cached);
  }
  return cached;
}

/**
 * Builds the 3D low-poly Sunstone Bowl arena directly from shared ArenaMap data
 * so visuals and collision geometry always stay 1:1.
 */
export class ArenaScene {
  public readonly group = new THREE.Group();
  private readonly mysteryBoxes: AnimatedMysteryBox[] = [];
  private readonly healCrosses = new Map<string, THREE.Group>();
  private readonly jumpRings: THREE.Mesh[] = [];
  private readonly bumperCaps: THREE.Mesh[] = [];

  constructor(map: ArenaMap, private readonly lowQuality = false) {
    this.buildSkyDome();
    this.buildLighting();
    this.buildFloorAndPerimeter(map);
    this.buildDecks(map);
    this.buildRamps(map);
    this.buildObstacles(map);
    this.buildInteractiveElements(map);
    this.buildSpawnPads(map);
    this.buildMysteryBoxes(map);
    this.buildPerimeterScenery(map);
  }

  private freezeStaticObject(obj: THREE.Object3D): void {
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  }

  private buildPerimeterScenery(map: ArenaMap): void {
    const loader = new GLTFLoader();
    const urls = [
      '/models/decoration-tents.glb',
      '/models/decoration-forest.glb',
      '/models/decoration-empty.glb',
    ];

    Promise.all(urls.map((u) => loader.loadAsync(u)))
      .then((gltfs) => {
        const templates = gltfs.map((g) => {
          const s = g.scene;
          s.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              obj.castShadow = false;
              obj.receiveShadow = true;
            }
          });
          return s;
        });

        // Tile 15x15 decorative stadium rings just outside the arena walls
        const tileScale = 1.5;
        const step = 15;
        const ringOffset = map.halfWidth + 10.5;
        let idx = 0;

        const placeTile = (x: number, z: number, rotY: number) => {
          const tpl = templates[idx % templates.length];
          idx++;
          const clone = tpl.clone(true);
          clone.scale.setScalar(tileScale);
          clone.position.set(x, -0.05, z);
          clone.rotation.y = rotY;
          this.freezeStaticObject(clone);
          this.group.add(clone);
        };

        for (let pos = -75; pos <= 75; pos += step) {
          placeTile(pos, -ringOffset, 0);
          placeTile(pos, ringOffset, Math.PI);
          placeTile(-ringOffset, pos, Math.PI * 0.5);
          placeTile(ringOffset, pos, -Math.PI * 0.5);
        }
      })
      .catch((err) => {
        console.warn('Could not load Kenney stadium decorations:', err);
      });
  }

  private buildSkyDome(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#0c4a6e');
    grad.addColorStop(0.45, '#1d4ed8');
    grad.addColorStop(0.75, '#f97316');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);

    const skyTex = new THREE.CanvasTexture(canvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(210, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })
    );
    this.group.add(dome);
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 1.05);
    this.group.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.85);
    sun.position.set(45, 75, 35);
    sun.castShadow = true;
    const shadowRes = this.lowQuality ? 512 : 1024;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    const d = 96;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.group.add(sun);
  }

  private buildFloorAndPerimeter(map: ArenaMap): void {
    const width = map.halfWidth * 2;
    const depth = map.halfDepth * 2;

    // Procedural checkerboard / grid canvas texture for clear speed perception
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#263549';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillRect(256, 256, 256, 256);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 508, 508);

    const floorTex = new THREE.CanvasTexture(canvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(16, 16);
    floorTex.colorSpace = THREE.SRGBColorSpace;

    const floorGeo = new THREE.PlaneGeometry(width, depth);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.85,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.group.add(floor);

    // Subtle colored lane ring on the arena floor
    const ringGeo = new THREE.RingGeometry(36.5, 40.0, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    this.group.add(ring);

    // Outer stadium walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.65,
      metalness: 0.15,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x7c2d12,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });

    const thickness = 3;
    const wallDefs = [
      { x: 0, z: -map.halfDepth - thickness * 0.5, w: width + thickness * 2, d: thickness },
      { x: 0, z: map.halfDepth + thickness * 0.5, w: width + thickness * 2, d: thickness },
      { x: -map.halfWidth - thickness * 0.5, z: 0, w: thickness, d: depth },
      { x: map.halfWidth + thickness * 0.5, z: 0, w: thickness, d: depth },
    ];

    for (const wd of wallDefs) {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(wd.w, map.wallHeight, wd.d),
        wallMat
      );
      wall.position.set(wd.x, map.wallHeight * 0.5, wd.z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.group.add(wall);

      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(wd.w + 0.1, 0.45, wd.d + 0.1),
        trimMat
      );
      trim.position.set(wd.x, map.wallHeight + 0.22, wd.z);
      this.group.add(trim);
    }

    // 4 Corner Stadium Light Pylons for arena skyline depth
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (map.halfWidth + 2);
        const pz = sz * (map.halfDepth + 2);
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.3, 15, 8), pylonMat);
        tower.position.set(px, 7.5, pz);
        this.group.add(tower);

        const beacon = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.2, 2.6), bulbMat);
        beacon.position.set(px, 15.2, pz);
        this.group.add(beacon);
      }
    }
  }

  private buildDecks(map: ArenaMap): void {
    for (const deck of map.decks) {
      const mat = new THREE.MeshStandardMaterial({
        color: deck.color,
        roughness: 0.55,
        metalness: 0.1,
      });
      // Slight 0.04 inset prevents coplanar z-fighting where ramps meet deck walls
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(deck.width - 0.04, deck.height, deck.depth - 0.04),
        mat
      );
      mesh.position.set(deck.x, deck.y + deck.height * 0.5, deck.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      // Decorative arena crest on top of the central deck
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(4.5, 4.8, 0.12, 8),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 })
      );
      pad.position.set(deck.x, deck.y + deck.height + 0.06, deck.z);
      pad.receiveShadow = true;
      this.group.add(pad);
    }
  }

  private buildRamps(map: ArenaMap): void {
    const stuntWedges: { ramp: RampDef; wedge: THREE.Mesh }[] = [];
    for (const ramp of map.ramps) {
      const wedge = this.createRampWedge(ramp);
      this.group.add(wedge);
      if (ramp.id.startsWith('ramp-stunt-')) {
        stuntWedges.push({ ramp, wedge });
      }
    }

    if (stuntWedges.length > 0) {
      void loadNormalizedPropTemplate('/models/ramp.glb')
        .then((tpl) => {
          for (const { ramp, wedge } of stuntWedges) {
            const clone = tpl.clone(true);
            clone.scale.set(ramp.width, ramp.height, ramp.length);
            clone.position.set(ramp.x, 0, ramp.z);
            clone.rotation.y = wedge.rotation.y;
            this.group.add(clone);
            this.group.remove(wedge);
          }
        })
        .catch((err) => {
          console.warn('Could not load custom stunt ramp model:', err);
        });
    }
  }

  private createRampWedge(ramp: RampDef): THREE.Mesh {
    const hw = ramp.width * 0.5;
    const hl = ramp.length * 0.5;
    const h = ramp.height;

    // Local wedge climbs from z = -hl (y = 0) to z = +hl (y = h)
    // All triangles use outward counter-clockwise (CCW) winding so normals face outward.
    const vertices = new Float32Array([
      // Top sloped face (normal points +Y, -Z)
      -hw, 0, -hl,  -hw, h, hl,   hw, h, hl,
      -hw, 0, -hl,   hw, h, hl,   hw, 0, -hl,

      // High back face (z = +hl, normal points +Z)
      -hw, 0, hl,    hw, 0, hl,   hw, h, hl,
      -hw, 0, hl,    hw, h, hl,  -hw, h, hl,

      // Left side triangle (x = -hw, normal points -X)
      -hw, 0, -hl,  -hw, 0, hl,  -hw, h, hl,

      // Right side triangle (x = +hw, normal points +X)
       hw, 0, -hl,   hw, h, hl,   hw, 0, hl,
    ]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: ramp.color,
      roughness: 0.5,
      metalness: 0.08,
      flatShading: true,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(ramp.x, 0, ramp.z);

    if (ramp.climbDir === '+z') mesh.rotation.y = 0;
    else if (ramp.climbDir === '-z') mesh.rotation.y = Math.PI;
    else if (ramp.climbDir === '+x') mesh.rotation.y = Math.PI * 0.5;
    else mesh.rotation.y = -Math.PI * 0.5;

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildObstacles(map: ArenaMap): void {
    const placeholderGroups: { obs: ArenaMap['obstacles'][number]; holder: THREE.Group }[] = [];

    for (const obs of map.obstacles) {
      const holder = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color: obs.color,
        roughness: 0.55,
        metalness: 0.1,
      });
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(obs.width, obs.height, obs.depth),
        mat
      );
      mesh.position.set(obs.x, obs.y + obs.height * 0.5, obs.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      holder.add(mesh);

      // Contrasting low-poly cap for visual pop
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(obs.width + 0.18, 0.28, obs.depth + 0.18),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 })
      );
      cap.position.set(obs.x, obs.y + obs.height + 0.14, obs.z);
      cap.castShadow = true;
      holder.add(cap);

      this.group.add(holder);
      placeholderGroups.push({ obs, holder });
    }

    // Swap in custom GLB pole obstacles for pillars
    const pillarItems = placeholderGroups.filter((p) => p.obs.kind === 'pillar');
    if (pillarItems.length > 0) {
      void loadNormalizedPropTemplate('/models/pole_obstacle.glb')
        .then((poleTpl) => {
          for (const { obs, holder } of pillarItems) {
            holder.clear();
            // Ground curb plinth keeps collider footprint unmistakable
            const plinth = new THREE.Mesh(
              new THREE.BoxGeometry(obs.width, 0.42, obs.depth),
              new THREE.MeshStandardMaterial({ color: obs.color, roughness: 0.5 })
            );
            plinth.position.set(obs.x, obs.y + 0.21, obs.z);
            plinth.castShadow = true;
            plinth.receiveShadow = true;
            holder.add(plinth);

            const pole = poleTpl.clone(true);
            pole.scale.set(obs.width * 0.88, obs.height + 1.2, obs.depth * 0.88);
            pole.position.set(obs.x, obs.y, obs.z);
            holder.add(pole);
          }
        })
        .catch((err) => console.warn('Could not load pole_obstacle.glb:', err));
    }

    // Swap in segmented concrete_obstacle.glb blocks for walls & corner alcoves
    const concreteItems = placeholderGroups.filter(
      (p) => p.obs.kind === 'wall' || p.obs.kind === 'alcove'
    );
    if (concreteItems.length > 0) {
      void loadNormalizedPropTemplate('/models/concrete_obstacle.glb')
        .then((concreteTpl) => {
          for (const { obs, holder } of concreteItems) {
            holder.clear();
            if (obs.width >= obs.depth * 1.6) {
              const segs = Math.max(2, Math.round(obs.width / 4.5));
              const segW = obs.width / segs;
              for (let i = 0; i < segs; i++) {
                const block = concreteTpl.clone(true);
                block.scale.set(segW, obs.height, obs.depth);
                block.position.set(obs.x - obs.width * 0.5 + segW * (i + 0.5), obs.y, obs.z);
                holder.add(block);
              }
            } else if (obs.depth >= obs.width * 1.6) {
              const segs = Math.max(2, Math.round(obs.depth / 4.5));
              const segD = obs.depth / segs;
              for (let i = 0; i < segs; i++) {
                const block = concreteTpl.clone(true);
                block.scale.set(obs.width, obs.height, segD);
                block.position.set(obs.x, obs.y, obs.z - obs.depth * 0.5 + segD * (i + 0.5));
                holder.add(block);
              }
            } else {
              const block = concreteTpl.clone(true);
              block.scale.set(obs.width, obs.height, obs.depth);
              block.position.set(obs.x, obs.y, obs.z);
              holder.add(block);
            }
          }
        })
        .catch((err) => console.warn('Could not load concrete_obstacle.glb:', err));
    }

    this.buildTrackProps(map);
  }

  /**
   * Adds open CC0 cones along stunt-ramp flanks and tire/debris stacks near perimeter corners.
   */
  private buildTrackProps(map: ArenaMap): void {
    const stuntRamps = map.ramps.filter((r) => r.id.startsWith('ramp-stunt-'));
    if (stuntRamps.length > 0) {
      void loadNormalizedPropTemplate('/models/cone.glb')
        .then((coneTpl) => {
          for (const r of stuntRamps) {
            const halfW = r.width * 0.5 + 0.55;
            const entryOffset = -r.length * 0.5 + 0.5;
            const fwdX = r.climbDir === '+x' ? 1 : r.climbDir === '-x' ? -1 : 0;
            const fwdZ = r.climbDir === '+z' ? 1 : r.climbDir === '-z' ? -1 : 0;
            const sideX = fwdZ !== 0 ? 1 : 0;
            const sideZ = fwdX !== 0 ? 1 : 0;
            for (const s of [-1, 1]) {
              const cone = coneTpl.clone(true);
              cone.scale.set(0.85, 1.05, 0.85);
              cone.position.set(
                r.x + fwdX * entryOffset + sideX * s * halfW,
                0,
                r.z + fwdZ * entryOffset + sideZ * s * halfW
              );
              this.group.add(cone);
            }
          }
        })
        .catch(() => undefined);
    }

    void Promise.all([
      loadNormalizedPropTemplate('/models/debris-tire.glb'),
      loadNormalizedPropTemplate('/models/debris-spoiler-a.glb'),
    ])
      .then(([tireTpl, spoilerTpl]) => {
        const edge = map.halfWidth - 2.2;
        const corners: [number, number][] = [
          [-edge, -edge],
          [edge, -edge],
          [-edge, edge],
          [edge, edge],
        ];
        corners.forEach(([cx, cz], idx) => {
          const stack = tireTpl.clone(true);
          stack.scale.set(2.4, 1.4, 2.4);
          stack.position.set(cx, 0, cz);
          stack.rotation.y = idx * (Math.PI * 0.5);
          this.group.add(stack);

          const spoiler = spoilerTpl.clone(true);
          spoiler.scale.set(1.8, 1.0, 1.4);
          spoiler.position.set(cx * 0.94, 0, cz * 0.99);
          spoiler.rotation.y = idx * 0.8;
          this.group.add(spoiler);
        });
      })
      .catch(() => undefined);
  }

  private buildInteractiveElements(map: ArenaMap): void {
    // 1. Boost Strips (chevron glow pads)
    const boostMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const boostAccent = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
    });
    for (const bp of map.boostPads) {
      const g = new THREE.Group();
      g.position.set(bp.x, bp.y + 0.05, bp.z);
      g.rotation.y = bp.yaw;
      const base = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 4.8), boostMat);
      base.rotation.x = -Math.PI / 2;
      g.add(base);
      for (const cz of [-1.2, 0, 1.2]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.45), boostAccent);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(0, 0.01, cz);
        g.add(bar);
      }
      this.group.add(g);
    }

    // 2. Jump Bounce Pads
    for (const jp of map.jumpPads) {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(jp.radius, jp.radius * 1.1, 0.2, 18),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 })
      );
      base.position.set(jp.x, jp.y + 0.1, jp.z);
      this.group.add(base);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(jp.radius * 0.72, 0.18, 10, 24),
        new THREE.MeshBasicMaterial({ color: 0xa855f7 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(jp.x, jp.y + 0.35, jp.z);
      this.group.add(ring);
      this.jumpRings.push(ring);
    }

    // 3. Pinball Bumpers
    for (const b of map.bumpers) {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(b.radius * 0.88, b.radius, b.height, 16),
        new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.3, metalness: 0.2 })
      );
      body.position.set(b.x, b.y + b.height * 0.5, b.z);
      body.castShadow = true;
      body.receiveShadow = true;
      this.group.add(body);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(b.radius * 1.08, b.radius * 1.08, 0.36, 16),
        new THREE.MeshBasicMaterial({ color: 0xfde047 })
      );
      cap.position.set(b.x, b.y + b.height + 0.18, b.z);
      this.group.add(cap);
      this.bumperCaps.push(cap);
    }

    // 4. Repair Pads (+25 HP)
    for (const hp of map.healPads) {
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(hp.radius, hp.radius * 1.08, 0.14, 16),
        new THREE.MeshStandardMaterial({
          color: 0x0f172a,
          emissive: 0x22c55e,
          emissiveIntensity: 0.35,
        })
      );
      pad.position.set(hp.x, hp.y + 0.07, hp.z);
      this.group.add(pad);

      const cross = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.35, 0.42), mat);
      const h = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.42, 0.42), mat);
      cross.add(v, h);
      cross.position.set(hp.x, hp.y + 1.25, hp.z);
      this.group.add(cross);
      this.healCrosses.set(hp.id, cross);
    }
  }

  public setHealPadActive(id: string, active: boolean): void {
    const cross = this.healCrosses.get(id);
    if (cross) cross.visible = active;
  }

  private buildSpawnPads(map: ArenaMap): void {
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    for (const sp of map.spawnPoints) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.0, 16), padMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(sp.x, sp.y + 0.03, sp.z);
      this.group.add(ring);
    }
  }

  private buildMysteryBoxes(map: ArenaMap): void {
    const qTex = this.createQuestionMarkTexture();
    const boxMat = new THREE.MeshStandardMaterial({
      map: qTex,
      emissive: 0xd97706,
      emissiveIntensity: 0.4,
      roughness: 0.22,
      metalness: 0.2,
    });

    map.mysteryBoxes.forEach((mb, idx) => {
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0xfacc15,
        emissiveIntensity: 0.45,
        roughness: 0.35,
      });
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.5, 0.14, 12), padMat);
      pad.position.set(mb.x, mb.y + 0.07, mb.z);
      pad.receiveShadow = true;
      this.group.add(pad);

      const boxGroup = new THREE.Group();
      // Fallback placeholder while pirate_chest.glb loads
      const cube = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.1, 1.3), boxMat);
      cube.name = 'fallback-cube';
      cube.castShadow = false;
      boxGroup.add(cube);

      const halo = new THREE.Mesh(
        new THREE.RingGeometry(1.05, 1.35, 20),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = -0.65;
      boxGroup.add(halo);

      const baseY = mb.y + 1.15;
      boxGroup.position.set(mb.x, baseY, mb.z);
      this.group.add(boxGroup);

      this.mysteryBoxes.push({
        id: mb.id,
        mesh: boxGroup,
        padMat,
        baseY,
        phase: idx * 0.7,
        active: true,
      });
    });

    // Replace fallback cube with user's 3D pirate_chest.glb model
    void loadNormalizedPropTemplate('/models/pirate_chest.glb')
      .then((chestTpl) => {
        for (const entry of this.mysteryBoxes) {
          const placeholder = entry.mesh.getObjectByName('fallback-cube');
          if (placeholder) entry.mesh.remove(placeholder);
          const chest = chestTpl.clone(true);
          chest.scale.set(1.9, 1.55, 1.75);
          chest.position.set(0, -0.72, 0);
          entry.mesh.add(chest);
        }
      })
      .catch(() => undefined);
  }

  public setMysteryBoxActive(id: string, active: boolean): void {
    const box = this.mysteryBoxes.find((b) => b.id === id);
    if (!box) return;
    if (active && !box.active) {
      box.mesh.scale.setScalar(0.15);
    }
    box.active = active;
    box.mesh.visible = active;
    box.padMat.emissiveIntensity = active ? 0.35 : 0.05;
  }

  private createQuestionMarkTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 128, 128);
    grad.addColorStop(0, '#fde047');
    grad.addColorStop(1, '#f59e0b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 116, 116);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 84px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 64, 68);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public update(elapsedSeconds: number): void {
    for (const box of this.mysteryBoxes) {
      if (!box.active) continue;
      if (box.mesh.scale.x < 1) {
        const nextScale = Math.min(1, box.mesh.scale.x + 0.08);
        box.mesh.scale.setScalar(nextScale);
      }
      box.mesh.rotation.y = elapsedSeconds * 1.6 + box.phase;
      box.mesh.rotation.x = Math.sin(elapsedSeconds * 1.4 + box.phase) * 0.16;
      box.mesh.position.y = box.baseY + Math.sin(elapsedSeconds * 2.6 + box.phase) * 0.22;
    }
    for (let i = 0; i < this.jumpRings.length; i++) {
      this.jumpRings[i].position.y = 0.35 + Math.sin(elapsedSeconds * 5 + i) * 0.14;
    }
    for (let i = 0; i < this.bumperCaps.length; i++) {
      const s = 1 + Math.sin(elapsedSeconds * 6 + i) * 0.04;
      this.bumperCaps[i].scale.set(s, 1, s);
    }
    for (const cross of this.healCrosses.values()) {
      if (cross.visible) {
        cross.rotation.y = elapsedSeconds * 2.0;
      }
    }
  }
}
