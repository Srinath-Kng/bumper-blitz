import * as THREE from 'three';
import { CharacterDef } from '@bumper-blitz/shared';
import { KartMesh } from './KartMesh';

/**
 * Live 3D rotating turntable preview of the currently selected character & kart.
 */
export class CharacterPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private currentMesh: KartMesh | null = null;
  private currentCharId = '';
  private poseTimer = 0;
  private active = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(canvas.width, canvas.height, false);

    this.camera = new THREE.PerspectiveCamera(42, canvas.width / canvas.height, 0.1, 40);
    this.camera.position.set(0, 2.25, 4.35);
    this.camera.lookAt(0, 0.55, 0);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 1.3);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfffbeb, 1.7);
    key.position.set(3, 5, 4);
    this.scene.add(key);

    // Turntable pedestal
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.7, 0.16, 24),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x0284c7,
        emissiveIntensity: 0.25,
        roughness: 0.4,
      })
    );
    pedestal.position.y = -0.08;
    this.scene.add(pedestal);
  }

  public setCharacter(charDef: CharacterDef): void {
    if (this.currentCharId === charDef.id) return;
    this.currentCharId = charDef.id;

    if (this.currentMesh) {
      this.scene.remove(this.currentMesh.root);
    }

    this.currentMesh = new KartMesh({
      bodyColor: charDef.bodyColor,
      accentColor: charDef.accentColor,
      helmetColor: charDef.helmetColor,
      modelUrl: charDef.modelUrl,
    });
    this.poseTimer = charDef.id === 'ilakiya' ? 0.9 : 0;
    this.scene.add(this.currentMesh.root);
  }

  public setActive(active: boolean): void {
    this.active = active;
  }

  public render(elapsed: number): void {
    if (!this.active) return;
    if (this.currentMesh) {
      // Quick catwalk spin entrance for Ilakiya
      if (this.poseTimer > 0) {
        this.poseTimer = Math.max(0, this.poseTimer - 0.016);
        this.currentMesh.root.rotation.y = elapsed * 0.75 + this.poseTimer * 7.0;
      } else {
        this.currentMesh.root.rotation.y = elapsed * 0.75;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }
}
