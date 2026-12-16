import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRIFT_CHARGE_TIME_TIER1, DRIFT_CHARGE_TIME_TIER2, KartState } from '@bumper-blitz/shared';

export interface KartAppearance {
  bodyColor: string;
  accentColor: string;
  helmetColor: string;
  label?: string;
  modelUrl?: string;
}

const DEFAULT_KART_GLB = '/models/modular_go-kart.glb';
const modelTemplateCache = new Map<string, Promise<THREE.Group>>();

function loadKartTemplate(url: string): Promise<THREE.Group> {
  let cached = modelTemplateCache.get(url);
  if (!cached) {
    const loader = new GLTFLoader();
    cached = loader.loadAsync(url).then((gltf) => {
      const wrapper = new THREE.Group();
      const raw = gltf.scene;

      // Align model forward nose to -Z in local kart coordinates
      if (url.endsWith('/pink.glb')) {
        // pink.glb MOD_GoKart.mo has a baked +25 deg yaw with nose along +X
        raw.rotation.y = (115 * Math.PI) / 180;
      } else {
        // Sketchfab & Kenney vehicle exports face +Z; rotate 180 deg so front faces -Z
        raw.rotation.y = Math.PI;
      }
      raw.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(raw);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const targetLength = 2.55;
      const scale = size.z > 0.01 ? targetLength / size.z : 1;
      raw.scale.setScalar(scale);
      raw.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);

      raw.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });

      wrapper.add(raw);
      return wrapper;
    });
    modelTemplateCache.set(url, cached);
  }
  return cached;
}

/**
 * Kart + driver mesh that loads `/models/modular_go-kart.glb` (with procedural
 * sculpted fallback while loading) and adds player color underglow, animated
 * driver helmet, boost flames, drift sparks, shield bubble, and floating HP/name.
 * Faces -Z in local space to match physics yaw = 0.
 */
export class KartMesh {
  public readonly root = new THREE.Group();
  private readonly bodyTilt = new THREE.Group();
  private readonly fallbackGroup = new THREE.Group();
  private readonly glbSlot = new THREE.Group();
  private readonly driverGroup = new THREE.Group();
  private readonly boostFlames: THREE.Mesh[] = [];
  private readonly driftGlowMat: THREE.MeshBasicMaterial;
  private readonly driftSparkLeft: THREE.Mesh;
  private readonly driftSparkRight: THREE.Mesh;
  private readonly shieldBubble: THREE.Mesh;
  private readonly swirlRing: THREE.Mesh;
  private readonly targetRing: THREE.Mesh;
  private readonly spikeyGroup: THREE.Group;
  private readonly frozenBlock: THREE.Mesh;
  private readonly invStarGroup: THREE.Group;
  private readonly underglowMat: THREE.MeshBasicMaterial;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly torsoMat: THREE.MeshStandardMaterial;
  private readonly helmetMat: THREE.MeshStandardMaterial;
  private glbMeshes: THREE.Mesh[] = [];
  private glbWheels: THREE.Object3D[] = [];
  private currentModelUrl = '';
  private nameSprite: THREE.Sprite | null = null;
  private hpFillMesh: THREE.Mesh | null = null;
  private hpBgMesh: THREE.Mesh | null = null;
  private hitFlashTimer = 0;
  private lastEmissiveHex = -1;
  private lastEmissiveInt = -1;
  private lastCloaked: boolean | null = null;
  private readonly isLocal: boolean;

  constructor(
    appearance: KartAppearance = {
      bodyColor: '#ef4444',
      accentColor: '#facc15',
      helmetColor: '#38bdf8',
    },
    isLocal = false
  ) {
    this.isLocal = isLocal;
    this.root.add(this.bodyTilt);
    this.bodyTilt.add(this.fallbackGroup);
    this.bodyTilt.add(this.glbSlot);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: appearance.bodyColor,
      roughness: 0.35,
      metalness: 0.2,
    });

    // Player identification underglow ring under kart
    this.underglowMat = new THREE.MeshBasicMaterial({
      color: appearance.bodyColor,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const underglow = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.38, 24), this.underglowMat);
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.y = 0.05;
    this.root.add(underglow);

    // Lightweight procedural fallback visible only until GLB resolves
    const fallbackBody = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 2.3), this.bodyMat);
    fallbackBody.position.set(0, 0.45, 0);
    fallbackBody.castShadow = true;
    this.fallbackGroup.add(fallbackBody);

    // Driver helmet seated in cockpit so each player has a clear character silhouette
    this.driverGroup.position.set(0, 0.62, 0.16);
    this.bodyTilt.add(this.driverGroup);

    this.torsoMat = new THREE.MeshStandardMaterial({
      color: appearance.bodyColor,
      roughness: 0.35,
    });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.2, 6, 10), this.torsoMat);
    torso.position.set(0, 0.18, 0);
    torso.castShadow = true;
    this.driverGroup.add(torso);

    this.helmetMat = new THREE.MeshStandardMaterial({
      color: appearance.helmetColor,
      roughness: 0.22,
      metalness: 0.2,
    });
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), this.helmetMat);
    helmet.position.set(0, 0.54, -0.02);
    helmet.castShadow = true;
    this.driverGroup.add(helmet);

    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 });
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.27, 0.27, 0.13, 14, 1, false, -Math.PI * 0.35, Math.PI * 0.7),
      visorMat
    );
    visor.rotation.y = Math.PI;
    visor.position.set(0, 0.54, -0.04);
    this.driverGroup.add(visor);

    // Twin turbo flame cones at rear
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    for (const sx of [-0.3, 0.3]) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.8, 8), flameMat);
      flame.rotation.x = Math.PI / 2;
      flame.position.set(sx, 0.46, 1.55);
      flame.visible = false;
      this.bodyTilt.add(flame);
      this.boostFlames.push(flame);
    }

    // Drift spark indicators at rear tires
    this.driftGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const sparkGeo = new THREE.OctahedronGeometry(0.22, 0);
    this.driftSparkLeft = new THREE.Mesh(sparkGeo, this.driftGlowMat);
    this.driftSparkLeft.position.set(-0.92, 0.24, 1.02);
    this.driftSparkLeft.visible = false;
    this.root.add(this.driftSparkLeft);

    this.driftSparkRight = new THREE.Mesh(sparkGeo, this.driftGlowMat);
    this.driftSparkRight.position.set(0.92, 0.24, 1.02);
    this.driftSparkRight.visible = false;
    this.root.add(this.driftSparkRight);

    // Translucent energy shield sphere
    const shieldGeo = new THREE.SphereGeometry(1.78, 18, 14);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.25,
      wireframe: true,
    });
    this.shieldBubble = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldBubble.position.set(0, 0.85, 0);
    this.shieldBubble.visible = false;
    this.root.add(this.shieldBubble);

    // Hypnotic swirl indicator above kart when Mind Games reverses steering
    this.swirlRing = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.38, 0.07, 24, 6, 2, 3),
      new THREE.MeshBasicMaterial({ color: 0xc084fc })
    );
    this.swirlRing.rotation.x = Math.PI / 2;
    this.swirlRing.position.set(0, 2.25, 0);
    this.swirlRing.visible = false;
    this.root.add(this.swirlRing);

    // Keerthana Command Ping Target Lock ring
    this.targetRing = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 1.8, 16),
      new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide })
    );
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.position.set(0, 0.14, 0);
    this.targetRing.visible = false;
    this.root.add(this.targetRing);

    // Spikey-Go-Round orbiting melee spike ring
    this.spikeyGroup = new THREE.Group();
    const spikeRingMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xf97316,
      emissiveIntensity: 0.35,
      metalness: 0.7,
      roughness: 0.25,
    });
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 6), spikeRingMat);
      spike.position.set(Math.cos(a) * 2.25, 0.65, Math.sin(a) * 2.25);
      spike.rotation.z = -Math.PI / 2;
      spike.rotation.y = -a;
      this.spikeyGroup.add(spike);
    }
    this.spikeyGroup.visible = false;
    this.root.add(this.spikeyGroup);

    // Frozen crystal block for Snowball Launcher freeze
    this.frozenBlock = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.5, 2.9),
      new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.48,
      })
    );
    this.frozenBlock.position.set(0, 0.8, 0);
    this.frozenBlock.visible = false;
    this.root.add(this.frozenBlock);

    // Invincibility spinning star emblem above kart
    this.invStarGroup = new THREE.Group();
    this.invStarGroup.position.set(0, 2.35, 0);
    this.invStarGroup.visible = false;
    this.root.add(this.invStarGroup);

    // Swap in CC0 saw.glb blades for Spikey-Go-Round & star.glb for Invincibility
    void loadKartTemplate('/models/weapons/saw.glb')
      .then((sawTpl) => {
        this.spikeyGroup.clear();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI * 2) / 6;
          const saw = sawTpl.clone(true);
          saw.scale.setScalar(0.15);
          saw.rotation.x = Math.PI / 2;
          saw.position.set(Math.cos(a) * 2.25, 0.55, Math.sin(a) * 2.25);
          this.spikeyGroup.add(saw);
        }
      })
      .catch(() => undefined);

    void loadKartTemplate('/models/weapons/star.glb')
      .then((starTpl) => {
        const star = starTpl.clone(true);
        star.scale.setScalar(0.22);
        this.invStarGroup.add(star);
      })
      .catch(() => undefined);

    if (appearance.label) {
      this.setLabel(appearance.label);
      this.createFloatingHealthBar();
    }

    const modelUrl = appearance.modelUrl || DEFAULT_KART_GLB;
    this.loadModel(modelUrl);
  }

  public setAppearance(appearance: Pick<KartAppearance, 'bodyColor' | 'helmetColor' | 'modelUrl'>): void {
    this.setBodyColor(appearance.bodyColor);
    this.helmetMat.color.set(appearance.helmetColor);
    const nextUrl = appearance.modelUrl || DEFAULT_KART_GLB;
    if (nextUrl !== this.currentModelUrl) {
      this.loadModel(nextUrl);
    }
  }

  private loadModel(modelUrl: string): void {
    this.currentModelUrl = modelUrl;
    this.driverGroup.visible =
      modelUrl === DEFAULT_KART_GLB || modelUrl === '/models/pink.glb';

    if (modelUrl === 'procedural:srinath') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildSrinathHatchback());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:srinivasan') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildSrinivasanKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:sakthi') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildSakthiLowrider());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:ilakiya') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildIlakiyaShowstopper());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:girish') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildGirishKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:nagaraj') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildNagarajKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:mano') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildManoKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:harish') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildHarishKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:harini') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildHariniKart());
      this.fallbackGroup.visible = false;
      return;
    }
    if (modelUrl === 'procedural:keerthana') {
      this.glbSlot.clear();
      this.glbMeshes = [];
      this.glbWheels = [];
      this.glbSlot.add(this.buildKeerthanaKart());
      this.fallbackGroup.visible = false;
      return;
    }

    void loadKartTemplate(modelUrl)
      .then((template) => {
        if (this.currentModelUrl !== modelUrl) return;
        this.glbSlot.clear();
        const clone = template.clone(true);
        this.glbMeshes = [];
        this.glbWheels = [];
        clone.traverse((obj) => {
          if (
            obj.name.startsWith('wheel-') ||
            (obj.name.startsWith('VisualTire') && obj.name !== 'VisualTires')
          ) {
            this.glbWheels.push(obj);
          }
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            if (Array.isArray(m.material)) {
              m.material = m.material.map((mat) => mat.clone());
            } else if (m.material) {
              m.material = m.material.clone();
            }
            this.glbMeshes.push(m);
          }
        });
        this.glbSlot.add(clone);
        this.fallbackGroup.visible = false;
      })
      .catch((err) => {
        console.warn(`Could not load ${modelUrl}, using fallback kart:`, err);
      });
  }

  /**
   * Custom low-poly cream & white city hatchback for Srinath ("The Everyman"),
   * complete with rolled-sleeve side trim stripe, dashboard digital-watch LCD,
   * and Srinath driver with glasses & white rolled-sleeve shirt.
   */
  private buildSrinathHatchback(): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xebe3cf, roughness: 0.5 });
    const cuffMat = new THREE.MeshStandardMaterial({ color: 0xd6ccb4, roughness: 0.55 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.15,
      metalness: 0.3,
      transparent: true,
      opacity: 0.58,
    });

    // Lower cream body
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.44, 2.42), creamMat);
    lower.position.set(0, 0.46, 0);
    lower.castShadow = true;
    lower.receiveShadow = true;
    g.add(lower);

    // Rolled-sleeve-style layered trim stripe along both doors
    for (const sx of [-0.79, 0.79]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 1.55), whiteMat);
      band.position.set(sx, 0.52, 0.05);
      g.add(band);

      const cuffFold = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.42), cuffMat);
      cuffFold.position.set(sx, 0.54, 0.42);
      g.add(cuffFold);
    }

    // White hood & upper hatchback cabin (sunroof open so driver & watch dash show!)
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.12, 0.72), whiteMat);
    hood.position.set(0, 0.72, -0.82);
    hood.castShadow = true;
    g.add(hood);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.1, 0.86), whiteMat);
    roof.position.set(0, 1.24, 0.46);
    roof.castShadow = true;
    g.add(roof);

    // Rear hatchback pillars & tailgate
    const hatchBack = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.54, 0.24), whiteMat);
    hatchBack.position.set(0, 0.96, 1.02);
    hatchBack.rotation.x = 0.22;
    hatchBack.castShadow = true;
    g.add(hatchBack);

    // Front windshield frame
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.46, 0.08), glassMat);
    windshield.position.set(0, 0.96, -0.36);
    windshield.rotation.x = -0.42;
    g.add(windshield);

    // Modest headlights & taillights
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    for (const sx of [-0.52, 0.52]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.06), headMat);
      hl.position.set(sx, 0.52, -1.22);
      g.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.06), tailMat);
      tl.position.set(sx, 0.54, 1.22);
      g.add(tl);
    }

    // Tiny digital-watch display on the dashboard
    const watchCanvas = document.createElement('canvas');
    watchCanvas.width = 128;
    watchCanvas.height = 64;
    const wCtx = watchCanvas.getContext('2d')!;
    wCtx.fillStyle = '#0f172a';
    wCtx.fillRect(0, 0, 128, 64);
    wCtx.fillStyle = '#365314';
    wCtx.fillRect(10, 10, 108, 44);
    wCtx.fillStyle = '#bef264';
    wCtx.font = 'bold 28px monospace';
    wCtx.textAlign = 'center';
    wCtx.textBaseline = 'middle';
    wCtx.fillText('10:02', 64, 34);

    const watchTex = new THREE.CanvasTexture(watchCanvas);
    watchTex.colorSpace = THREE.SRGBColorSpace;
    const watchBezel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.1), darkMat);
    watchBezel.position.set(0, 0.86, -0.25);
    g.add(watchBezel);

    const watchFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.26, 0.13),
      new THREE.MeshBasicMaterial({ map: watchTex })
    );
    watchFace.position.set(0, 0.86, -0.19);
    g.add(watchFace);

    // Driver: Srinath (white shirt, dark curly hair, black square glasses, wrist watch)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });

    const shirt = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.2, 6, 10), whiteMat);
    shirt.position.set(0, 0.82, 0.15);
    g.add(shirt);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), skinMat);
    head.position.set(0, 1.16, 0.14);
    g.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 1.2, 0.15);
    g.add(hair);

    // Glasses frames
    for (const gx of [-0.085, 0.085]) {
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.04), darkMat);
      lens.position.set(gx, 1.17, -0.07);
      g.add(lens);
    }

    // 4 modest city-car wheels
    const hubMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.4 });
    const wheelOffsets: [number, number][] = [
      [-0.82, -0.78],
      [0.82, -0.78],
      [-0.82, 0.78],
      [0.82, 0.78],
    ];
    for (const [wx, wz] of wheelOffsets) {
      const wg = new THREE.Group();
      wg.position.set(wx, 0.28, wz);
      const tireGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.22, 14);
      tireGeo.rotateZ(Math.PI / 2);
      wg.add(new THREE.Mesh(tireGeo, darkMat));
      const capGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.24, 10);
      capGeo.rotateZ(Math.PI / 2);
      wg.add(new THREE.Mesh(capGeo, hubMat));
      g.add(wg);
      this.glbWheels.push(wg);
    }

    for (const m of g.children) {
      if ((m as THREE.Mesh).isMesh) {
        this.glbMeshes.push(m as THREE.Mesh);
      }
    }
    return g;
  }

  /**
   * Cozy chocolate-brown rounded kart with teal airplane hood decal & silver chrome trim
   * for Srinivasan ("The Gentle Heart").
   */
  private buildSrinivasanKart(): THREE.Group {
    const g = new THREE.Group();
    const brownMat = new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.45 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.8 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    // Rounded friendly chocolate body
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.74, 1.05, 8, 14), brownMat);
    hull.rotation.x = Math.PI / 2;
    hull.scale.set(1.05, 1, 0.55);
    hull.position.set(0, 0.5, 0);
    hull.castShadow = true;
    g.add(hull);

    // Silver chrome front & rear bumpers + side trim
    for (const sz of [-1.24, 1.24]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.38, 10), chromeMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 0.36, sz);
      g.add(bar);
    }
    for (const sx of [-0.78, 0.78]) {
      const trim = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.45, 8), chromeMat);
      trim.rotation.x = Math.PI / 2;
      trim.position.set(sx, 0.48, 0);
      g.add(trim);
    }

    // Teal airplane hood decal
    const planeCanvas = document.createElement('canvas');
    planeCanvas.width = 128;
    planeCanvas.height = 128;
    const pCtx = planeCanvas.getContext('2d')!;
    pCtx.fillStyle = '#0d9488';
    pCtx.fillRect(0, 0, 128, 128);
    pCtx.fillStyle = '#f8fafc';
    pCtx.beginPath();
    pCtx.moveTo(64, 18);
    pCtx.lineTo(74, 52);
    pCtx.lineTo(112, 72);
    pCtx.lineTo(112, 84);
    pCtx.lineTo(74, 72);
    pCtx.lineTo(74, 96);
    pCtx.lineTo(88, 108);
    pCtx.lineTo(64, 102);
    pCtx.lineTo(40, 108);
    pCtx.lineTo(54, 96);
    pCtx.lineTo(54, 72);
    pCtx.lineTo(16, 84);
    pCtx.lineTo(16, 72);
    pCtx.lineTo(54, 52);
    pCtx.closePath();
    pCtx.fill();

    const planeTex = new THREE.CanvasTexture(planeCanvas);
    planeTex.colorSpace = THREE.SRGBColorSpace;
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.66, 0.66),
      new THREE.MeshBasicMaterial({ map: planeTex })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(0, 0.91, -0.58);
    g.add(decal);

    // Srinivasan driver (brown shirt, silver chain, glasses, hair)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.22, 6, 10), brownMat);
    torso.position.set(0, 0.96, 0.16);
    g.add(torso);

    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 6, 14), chromeMat);
    chain.rotation.x = Math.PI / 2 + 0.3;
    chain.position.set(0, 1.12, 0.12);
    g.add(chain);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), skinMat);
    head.position.set(0, 1.32, 0.14);
    g.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
    hair.position.set(0, 1.36, 0.15);
    g.add(hair);

    for (const gx of [-0.085, 0.085]) {
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.04), darkMat);
      lens.position.set(gx, 1.33, -0.07);
      g.add(lens);
    }

    this.addWheelsToGroup(g, darkMat, chromeMat, 0.34);
    this.collectMeshes(g);
    return g;
  }

  /**
   * Low-slung deep indigo lowrider cruiser with white accents for Sakthi ("The Puppeteer").
   */
  private buildSakthiLowrider(): THREE.Group {
    const g = new THREE.Group();
    const indigoMat = new THREE.MeshStandardMaterial({ color: 0x312e81, roughness: 0.3, metalness: 0.3 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.8 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 });

    // Wide low-slung body sitting close to the ground
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.34, 2.58), indigoMat);
    body.position.set(0, 0.34, 0);
    body.castShadow = true;
    g.add(body);

    // Crisp white lowrider stripes & trim
    for (const sx of [-0.5, 0.5]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 2.52), whiteMat);
      stripe.position.set(sx, 0.52, 0);
      g.add(stripe);
    }
    for (const sx of [-0.87, 0.87]) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 2.2), whiteMat);
      skirt.position.set(sx, 0.28, 0);
      g.add(skirt);
    }

    // Laid-back rear backrest
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.42, 0.22), whiteMat);
    seat.position.set(0, 0.66, 0.55);
    seat.rotation.x = 0.28;
    g.add(seat);

    // Sakthi driver in white tee
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.22, 6, 10), whiteMat);
    torso.position.set(0, 0.7, 0.25);
    torso.rotation.x = 0.16;
    g.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.05, 0.28);
    g.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), hairMat);
    hair.position.set(0, 1.1, 0.29);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, chromeMat, 0.29);
    this.collectMeshes(g);
    return g;
  }

  /**
   * Sleek black kart with pink heart hood decal, gold trim, and glowing runway strips
   * for Ilakiya ("The Showstopper").
   */
  private buildIlakiyaShowstopper(): THREE.Group {
    const g = new THREE.Group();
    const blackMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.35 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.25, metalness: 0.7 });
    const pinkGlowMat = new THREE.MeshBasicMaterial({ color: 0xf472b6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.75 });

    // Sleek tapered chassis
    const shape = new THREE.Shape();
    shape.moveTo(-0.48, -1.32);
    shape.lineTo(0.48, -1.32);
    shape.lineTo(0.82, -0.5);
    shape.lineTo(0.84, 0.85);
    shape.lineTo(0.64, 1.18);
    shape.lineTo(-0.64, 1.18);
    shape.lineTo(-0.84, 0.85);
    shape.lineTo(-0.82, -0.5);
    shape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.3,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    hullGeo.rotateX(Math.PI / 2);
    const hull = new THREE.Mesh(hullGeo, blackMat);
    hull.position.set(0, 0.58, 0);
    hull.castShadow = true;
    g.add(hull);

    // Gold front bumper & rear wing
    const bumper = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.15, 10), goldMat);
    bumper.rotation.z = Math.PI / 2;
    bumper.position.set(0, 0.36, -1.34);
    g.add(bumper);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.09, 0.38), goldMat);
    wing.position.set(0, 1.04, 1.04);
    g.add(wing);

    // Glowing pink runway light strips along both sides
    for (const sx of [-0.88, 0.88]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 1.65), pinkGlowMat);
      strip.position.set(sx, 0.42, 0.1);
      g.add(strip);
    }

    // Pink heart hood decal
    const heartCanvas = document.createElement('canvas');
    heartCanvas.width = 128;
    heartCanvas.height = 128;
    const hCtx = heartCanvas.getContext('2d')!;
    hCtx.fillStyle = '#0f172a';
    hCtx.fillRect(0, 0, 128, 128);
    hCtx.fillStyle = '#f472b6';
    hCtx.beginPath();
    hCtx.moveTo(64, 102);
    hCtx.bezierCurveTo(18, 72, 14, 34, 42, 26);
    hCtx.bezierCurveTo(56, 22, 64, 36, 64, 42);
    hCtx.bezierCurveTo(64, 36, 72, 22, 86, 26);
    hCtx.bezierCurveTo(114, 34, 110, 72, 64, 102);
    hCtx.fill();

    const heartTex = new THREE.CanvasTexture(heartCanvas);
    heartTex.colorSpace = THREE.SRGBColorSpace;
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.68),
      new THREE.MeshBasicMaterial({ map: heartTex })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(0, 0.66, -0.68);
    g.add(decal);

    // Ilakiya driver (black tee with pink heart, dark hair)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x9b6236, roughness: 0.6 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.2, 6, 10), blackMat);
    torso.position.set(0, 0.86, 0.14);
    g.add(torso);

    const heartBadge = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), pinkGlowMat);
    heartBadge.position.set(0, 0.88, -0.05);
    g.add(heartBadge);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.2, 0.14);
    g.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), hairMat);
    hair.position.set(0, 1.24, 0.2);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, goldMat, 0.32);
    this.collectMeshes(g);
    return g;
  }

  /** White kart with black X-and-O tic-tac-toe pattern & chunky watch gauge for Girish. */
  private buildGirishKart(): THREE.Group {
    const g = new THREE.Group();
    const xoCanvas = document.createElement('canvas');
    xoCanvas.width = 128;
    xoCanvas.height = 128;
    const ctx = xoCanvas.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 5;
    for (let gx = 0; gx < 2; gx++) {
      for (let gy = 0; gy < 2; gy++) {
        const cx = gx * 64 + 32;
        const cy = gy * 64 + 32;
        if ((gx + gy) % 2 === 0) {
          ctx.beginPath();
          ctx.moveTo(cx - 14, cy - 14);
          ctx.lineTo(cx + 14, cy + 14);
          ctx.moveTo(cx + 14, cy - 14);
          ctx.lineTo(cx - 14, cy + 14);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, 14, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    const xoTex = new THREE.CanvasTexture(xoCanvas);
    xoTex.wrapS = THREE.RepeatWrapping;
    xoTex.wrapT = THREE.RepeatWrapping;
    xoTex.repeat.set(2, 2);
    xoTex.colorSpace = THREE.SRGBColorSpace;

    const xoMat = new THREE.MeshStandardMaterial({ map: xoTex, roughness: 0.45 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.44, 2.38), xoMat);
    body.position.set(0, 0.48, 0);
    body.castShadow = true;
    g.add(body);

    // Chunky black watch-style gauge on dashboard
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.12, 12), darkMat);
    gauge.rotation.x = Math.PI / 2;
    gauge.position.set(0, 0.82, -0.35);
    g.add(gauge);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.22, 6, 10), xoMat);
    torso.position.set(0, 0.88, 0.14);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.24, 0.14);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
    hair.position.set(0, 1.28, 0.15);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, whiteMat, 0.32);
    this.collectMeshes(g);
    return g;
  }

  /** Chunky tan kart with white horizontal stripes & big front air horn for Nagaraj. */
  private buildNagarajKart(): THREE.Group {
    const g = new THREE.Group();
    const tanMat = new THREE.MeshStandardMaterial({ color: 0xb47b56, roughness: 0.5 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.8 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.35 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.54, 2.48), tanMat);
    body.position.set(0, 0.52, 0);
    body.castShadow = true;
    g.add(body);

    // White horizontal stripes copied from his tee
    for (const sz of [-0.7, -0.1, 0.5, 1.0]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.08, 0.14), whiteMat);
      stripe.position.set(0, 0.56, sz);
      g.add(stripe);
    }

    // Big air horn mounted on front hood
    const hornCone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.52, 12), chromeMat);
    hornCone.rotation.x = Math.PI / 2;
    hornCone.position.set(0, 0.9, -0.95);
    g.add(hornCone);
    const hornBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.28), redMat);
    hornBase.position.set(0, 0.86, -0.66);
    g.add(hornBase);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.28, 6, 10), tanMat);
    torso.position.set(0, 1.02, 0.16);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), skinMat);
    head.position.set(0, 1.4, 0.15);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 1.44, 0.16);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, chromeMat, 0.36);
    this.collectMeshes(g);
    return g;
  }

  /** Cream kart with tea-leaf green trim, hood leaf ornament, & open-arms side emblems for Mano. */
  private buildManoKart(): THREE.Group {
    const g = new THREE.Group();
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e1, roughness: 0.45 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.38 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.46, 2.38), creamMat);
    body.position.set(0, 0.48, 0);
    body.castShadow = true;
    g.add(body);

    // Tea-leaf green trim & hood leaf ornament
    for (const sx of [-0.81, 0.81]) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 2.15), leafMat);
      trim.position.set(sx, 0.48, 0);
      g.add(trim);
      // Open-arms V emblem on side
      const armA = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.42), leafMat);
      armA.rotation.x = 0.45;
      armA.position.set(sx * 1.02, 0.6, -0.15);
      const armB = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.42), leafMat);
      armB.rotation.x = -0.45;
      armB.position.set(sx * 1.02, 0.6, 0.15);
      g.add(armA, armB);
    }

    const leafOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), leafMat);
    leafOrb.scale.set(0.7, 0.45, 1.4);
    leafOrb.position.set(0, 0.8, -0.82);
    g.add(leafOrb);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.22, 6, 10), creamMat);
    torso.position.set(0, 0.88, 0.14);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.24, 0.14);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 1.28, 0.15);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, leafMat, 0.33);
    this.collectMeshes(g);
    return g;
  }

  /** Sky-blue sturdy kart with sandstone-tan rocky bumpers & side armor for Harish. */
  private buildHarishKart(): THREE.Group {
    const g = new THREE.Group();
    const skyMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.42 });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xc2a378, roughness: 0.85, flatShading: true });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.5, 2.44), skyMat);
    body.position.set(0, 0.5, 0);
    body.castShadow = true;
    g.add(body);

    // Sandstone-tan rocky bumpers & side armor blocks
    for (const sz of [-1.26, 1.26]) {
      const bumper = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), rockMat);
      bumper.scale.set(2.4, 0.65, 0.55);
      bumper.position.set(0, 0.42, sz);
      g.add(bumper);
    }
    for (const sx of [-0.9, 0.9]) {
      const plate = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), rockMat);
      plate.scale.set(0.45, 0.7, 2.4);
      plate.position.set(sx, 0.48, 0);
      g.add(plate);
    }

    const skinMat = new THREE.MeshStandardMaterial({ color: 0x7c4a22, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.24, 6, 10), skyMat);
    torso.position.set(0, 0.94, 0.14);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), skinMat);
    head.position.set(0, 1.3, 0.14);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hair.position.set(0, 1.34, 0.15);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, rockMat, 0.35);
    this.collectMeshes(g);
    return g;
  }

  /** Blush-pink upbeat kart with neon-gold thumbs-up hood badge & mint trim for Harini. */
  private buildHariniKart(): THREE.Group {
    const g = new THREE.Group();
    const blushMat = new THREE.MeshStandardMaterial({ color: 0xf4a6b8, roughness: 0.38 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xfde047, roughness: 0.3 });
    const mintMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 1.0, 8, 14), blushMat);
    hull.rotation.x = Math.PI / 2;
    hull.scale.set(1.04, 1, 0.52);
    hull.position.set(0, 0.48, 0);
    hull.castShadow = true;
    g.add(hull);

    // Neon mint side strips & gold rear wing
    for (const sx of [-0.76, 0.76]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 1.55), mintMat);
      strip.position.set(sx, 0.44, 0.05);
      g.add(strip);
    }
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.1, 0.34), goldMat);
    wing.position.set(0, 0.98, 1.0);
    g.add(wing);

    // Thumbs-up hood decal
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 128;
    thumbCanvas.height = 128;
    const tCtx = thumbCanvas.getContext('2d')!;
    tCtx.fillStyle = '#fde047';
    tCtx.beginPath();
    tCtx.arc(64, 64, 56, 0, Math.PI * 2);
    tCtx.fill();
    tCtx.fillStyle = '#0f172a';
    tCtx.font = 'bold 72px sans-serif';
    tCtx.textAlign = 'center';
    tCtx.textBaseline = 'middle';
    tCtx.fillText('👍', 64, 68);
    const thumbTex = new THREE.CanvasTexture(thumbCanvas);
    thumbTex.colorSpace = THREE.SRGBColorSpace;
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.62),
      new THREE.MeshBasicMaterial({ map: thumbTex, transparent: true })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(0, 0.87, -0.58);
    g.add(decal);

    // Harini driver (blush-pink tee, dark long hair)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x9b6236, roughness: 0.6 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.2, 6, 10), blushMat);
    torso.position.set(0, 0.92, 0.15);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.26, 0.14);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), hairMat);
    hair.position.set(0, 1.3, 0.2);
    g.add(hair);

    this.addWheelsToGroup(g, darkMat, goldMat, 0.33);
    this.collectMeshes(g);
    return g;
  }

  /** Denim-blue CDA Lead kart with white eyelet trim, white ribbon wing bow, & command antenna for Keerthana. */
  private buildKeerthanaKart(): THREE.Group {
    const g = new THREE.Group();
    const denimMat = new THREE.MeshStandardMaterial({ color: 0x3b6998, roughness: 0.4 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.28, metalness: 0.6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.44, 2.4), denimMat);
    body.position.set(0, 0.46, 0);
    body.castShadow = true;
    g.add(body);

    // White eyelet-lace side trim & hood stripe
    for (const sx of [-0.8, 0.8]) {
      const lace = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 2.1), whiteMat);
      lace.position.set(sx, 0.5, 0);
      g.add(lace);
    }
    const hoodTrim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.9), whiteMat);
    hoodTrim.position.set(0, 0.7, -0.68);
    g.add(hoodTrim);

    // White ribbon bow on rear spoiler + gold command antenna
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.09, 0.34), whiteMat);
    wing.position.set(0, 1.0, 1.02);
    g.add(wing);
    for (const bx of [-0.18, 0.18]) {
      const loop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.18), whiteMat);
      loop.rotation.z = bx > 0 ? -0.35 : 0.35;
      loop.position.set(bx, 1.12, 1.02);
      g.add(loop);
    }

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.48, 8), goldMat);
    antenna.position.set(0.55, 0.92, -0.5);
    g.add(antenna);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), new THREE.MeshBasicMaterial({ color: 0x60a5fa }));
    beacon.position.set(0.55, 1.18, -0.5);
    g.add(beacon);

    // Keerthana driver (white eyelet blouse, denim blue straps, dark hair with white bow)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x9b6236, roughness: 0.6 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.2, 6, 10), whiteMat);
    torso.position.set(0, 0.86, 0.14);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
    head.position.set(0, 1.2, 0.14);
    g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), hairMat);
    hair.position.set(0, 1.24, 0.2);
    g.add(hair);
    const hairBow = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.1), whiteMat);
    hairBow.position.set(0, 1.38, 0.34);
    g.add(hairBow);

    this.addWheelsToGroup(g, darkMat, whiteMat, 0.33);
    this.collectMeshes(g);
    return g;
  }

  private addWheelsToGroup(
    g: THREE.Group,
    tireMat: THREE.Material,
    hubMat: THREE.Material,
    radius: number
  ): void {
    const offsets: [number, number][] = [
      [-0.86, -0.8],
      [0.86, -0.8],
      [-0.88, 0.8],
      [0.88, 0.8],
    ];
    for (const [wx, wz] of offsets) {
      const wg = new THREE.Group();
      wg.position.set(wx, radius, wz);
      const tireGeo = new THREE.CylinderGeometry(radius, radius, 0.24, 14);
      tireGeo.rotateZ(Math.PI / 2);
      wg.add(new THREE.Mesh(tireGeo, tireMat));
      const capGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, 0.26, 10);
      capGeo.rotateZ(Math.PI / 2);
      wg.add(new THREE.Mesh(capGeo, hubMat));
      g.add(wg);
      this.glbWheels.push(wg);
    }
  }

  private collectMeshes(g: THREE.Group): void {
    g.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        this.glbMeshes.push(obj as THREE.Mesh);
      }
    });
  }

  public triggerHitFlash(): void {
    this.hitFlashTimer = 0.16;
  }

  private createFloatingHealthBar(): void {
    const bg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
    );
    bg.position.set(0, 2.05, 0);
    this.root.add(bg);
    this.hpBgMesh = bg;

    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
    );
    fill.position.set(0, 2.05, 0.01);
    this.root.add(fill);
    this.hpFillMesh = fill;
  }

  public setBodyColor(color: string): void {
    this.bodyMat.color.set(color);
    this.torsoMat.color.set(color);
    this.underglowMat.color.set(color);
  }

  public setLabel(text: string): void {
    if (this.nameSprite) {
      this.root.remove(this.nameSprite);
      this.nameSprite.material.map?.dispose();
      this.nameSprite.material.dispose();
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.roundRect(12, 10, 232, 44, 14);
    ctx.fill();
    ctx.font = 'bold 26px sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 14), 128, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    this.nameSprite = new THREE.Sprite(mat);
    this.nameSprite.position.set(0, 2.48, 0);
    this.nameSprite.scale.set(2.8, 0.7, 1);
    this.root.add(this.nameSprite);
  }

  public syncFromState(
    state: KartState,
    elapsedSeconds: number,
    cameraPos?: THREE.Vector3,
    dt = 0.016
  ): void {
    this.root.visible = state.alive;
    if (!state.alive) return;

    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = state.yaw;

    // Hit flash, stealth cloak, overcharge, & cryo/oil slow visual feedback
    const flashing = this.hitFlashTimer > 0;
    if (flashing) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    }
    const cloaked = state.invisibleTimer > 0;
    if (!this.isLocal && cloaked) {
      this.root.visible = false;
      return;
    }

    const emissiveHex = flashing
      ? 0xffffff
      : state.overchargeTimer > 0
        ? 0xf97316
        : state.slowTimer > 0
          ? 0x06b6d4
          : 0x000000;
    const emissiveInt = flashing ? 0.75 : state.overchargeTimer > 0 || state.slowTimer > 0 ? 0.35 : 0;

    if (
      emissiveHex !== this.lastEmissiveHex ||
      emissiveInt !== this.lastEmissiveInt ||
      cloaked !== this.lastCloaked
    ) {
      this.lastEmissiveHex = emissiveHex;
      this.lastEmissiveInt = emissiveInt;
      this.lastCloaked = cloaked;
      this.bodyMat.emissive.setHex(emissiveHex);
      this.bodyMat.emissiveIntensity = emissiveInt;
      for (const m of this.glbMeshes) {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && 'emissive' in mat) {
          mat.emissive.setHex(emissiveHex);
          mat.emissiveIntensity = emissiveInt;
          mat.transparent = cloaked;
          mat.opacity = cloaked ? 0.45 : 1;
        }
      }
    }

    // Subtle suspension bounce (or Sakthi lazy lowrider hydraulic bounce on idle)
    const isSakthi = state.characterId === 'sakthi';
    const engineVib =
      isSakthi && Math.abs(state.speed) < 3
        ? Math.sin(elapsedSeconds * 4.2) * 0.045
        : Math.sin(elapsedSeconds * 32) * (Math.abs(state.speed) > 1 ? 0.014 : 0.005);
    this.bodyTilt.position.y = engineVib;

    // Pirouette spin when dodging OR drift slip angle
    if (state.dodgeTimer > 0) {
      this.bodyTilt.rotation.y += dt * 16;
    } else {
      const driftSlipYaw = state.driftDir * 0.24;
      this.bodyTilt.rotation.y += (driftSlipYaw - this.bodyTilt.rotation.y) * 0.2;
    }
    this.bodyTilt.rotation.z = -state.steerVisual * 0.1;
    this.bodyTilt.rotation.x = state.grounded
      ? THREE.MathUtils.clamp(-state.speed * 0.0025, -0.05, 0.05)
      : THREE.MathUtils.clamp(state.vy * 0.032, -0.25, 0.25);

    this.driverGroup.rotation.z = -state.steerVisual * 0.28;
    this.driverGroup.rotation.y = state.steerVisual * 0.18;

    // Spin wheels on Kenney kart models
    for (const w of this.glbWheels) {
      w.rotation.x = state.wheelSpin;
    }

    // Boost flame pulse
    const boosting = state.boostTimer > 0;
    for (const flame of this.boostFlames) {
      flame.visible = boosting;
      if (boosting) {
        const flicker = 0.85 + Math.sin(elapsedSeconds * 48) * 0.3;
        flame.scale.set(1, flicker, 1);
      }
    }

    // Drift spark color tiers (blue -> yellow -> orange)
    const drifting = state.driftDir !== 0;
    this.driftSparkLeft.visible = drifting;
    this.driftSparkRight.visible = drifting;
    if (drifting) {
      if (state.driftCharge >= DRIFT_CHARGE_TIME_TIER2) {
        this.driftGlowMat.color.setHex(0xf97316);
      } else if (state.driftCharge >= DRIFT_CHARGE_TIME_TIER1) {
        this.driftGlowMat.color.setHex(0xfacc15);
      } else {
        this.driftGlowMat.color.setHex(0x38bdf8);
      }
      const pulse = 0.8 + Math.sin(elapsedSeconds * 36) * 0.35;
      this.driftSparkLeft.scale.setScalar(pulse);
      this.driftSparkRight.scale.setScalar(pulse);
    }

    // Shield bubble, spawn protection & Invincibility star aura
    this.shieldBubble.visible = state.shield > 0 || state.spawnProtection > 0 || state.invincibleTimer > 0;
    if (this.shieldBubble.visible) {
      this.shieldBubble.rotation.y = elapsedSeconds * (state.invincibleTimer > 0 ? 5.5 : 1.8);
      const shieldMat = this.shieldBubble.material as THREE.MeshBasicMaterial;
      if (state.invincibleTimer > 0) {
        const hue = (elapsedSeconds * 1.4) % 1;
        shieldMat.color.setHSL(hue, 1.0, 0.6);
      } else {
        shieldMat.color.setHex(state.spawnProtection > 0 ? 0xfacc15 : 0x38bdf8);
      }
    }

    // Invincibility hovering star spin
    this.invStarGroup.visible = state.invincibleTimer > 0;
    if (this.invStarGroup.visible) {
      this.invStarGroup.rotation.y = elapsedSeconds * 4.5;
    }

    // Spikey-Go-Round orbiting blade ring
    this.spikeyGroup.visible = state.spikeyTimer > 0;
    if (this.spikeyGroup.visible) {
      this.spikeyGroup.rotation.y = elapsedSeconds * 7.5;
    }

    // Snowball freeze crystal block
    this.frozenBlock.visible = state.frozenTimer > 0;

    // Hypnotic swirl indicator when Mind Games reverses steering
    this.swirlRing.visible = state.reversedControlsTimer > 0;
    if (this.swirlRing.visible) {
      this.swirlRing.rotation.z = elapsedSeconds * 6;
    }

    // Keerthana Command Ping target lock ring
    this.targetRing.visible = state.markedTimer > 0;
    if (this.targetRing.visible) {
      const pulse = 0.95 + Math.sin(elapsedSeconds * 12) * 0.12;
      this.targetRing.scale.setScalar(pulse);
    }

    // Billboard opponent health bar toward camera
    if (this.hpFillMesh && this.hpBgMesh) {
      const ratio = Math.max(0, Math.min(1, state.health / Math.max(1, state.maxHealth)));
      this.hpFillMesh.scale.x = Math.max(0.001, ratio);
      (this.hpFillMesh.material as THREE.MeshBasicMaterial).color.setHex(
        ratio > 0.5 ? 0x22c55e : ratio > 0.25 ? 0xfacc15 : 0xef4444
      );
      if (cameraPos) {
        this.hpBgMesh.lookAt(cameraPos);
        this.hpFillMesh.lookAt(cameraPos);
      }
    }
  }
}
