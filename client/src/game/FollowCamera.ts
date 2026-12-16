import * as THREE from 'three';
import { ARENA_MAP, KartState } from '@bumper-blitz/shared';

/**
 * Smooth third-person arcade chase camera with wall clamping,
 * speed-reactive FOV, and explosion screen-shake.
 */
export class FollowCamera {
  private readonly currentPos = new THREE.Vector3(0, 8, 16);
  private readonly currentLook = new THREE.Vector3(0, 1, 0);
  private initialized = false;
  private shakeIntensity = 0;

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.2, Math.max(this.shakeIntensity, amount));
  }

  public update(camera: THREE.PerspectiveCamera, kart: KartState, dt: number): void {
    const sinY = Math.sin(kart.yaw);
    const cosY = Math.cos(kart.yaw);

    const followDist = 8.4 + (kart.boostTimer > 0 ? 0.9 : 0);
    const followHeight = 4.6;

    const maxBoundX = ARENA_MAP.halfWidth - 2.0;
    const maxBoundZ = ARENA_MAP.halfDepth - 2.0;

    const desiredX = THREE.MathUtils.clamp(kart.x + sinY * followDist, -maxBoundX, maxBoundX);
    const desiredZ = THREE.MathUtils.clamp(kart.z + cosY * followDist, -maxBoundZ, maxBoundZ);
    let desiredY = kart.y + followHeight;

    for (const obs of ARENA_MAP.obstacles) {
      const halfW = obs.width * 0.5 + 1.2;
      const halfD = obs.depth * 0.5 + 1.2;
      if (Math.abs(desiredX - obs.x) < halfW && Math.abs(desiredZ - obs.z) < halfD) {
        desiredY = Math.max(desiredY, obs.y + obs.height + 2.4);
      }
    }

    const desiredPos = new THREE.Vector3(desiredX, desiredY, desiredZ);
    const desiredLook = new THREE.Vector3(
      kart.x - sinY * 4.2,
      kart.y + 1.4,
      kart.z - cosY * 4.2
    );

    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(desiredLook);
      this.initialized = true;
    } else {
      const posLerp = 1 - Math.exp(-8.5 * dt);
      const lookLerp = 1 - Math.exp(-12.5 * dt);
      this.currentPos.lerp(desiredPos, posLerp);
      this.currentLook.lerp(desiredLook, lookLerp);
    }

    camera.position.copy(this.currentPos);
    if (this.shakeIntensity > 0.01) {
      camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      camera.position.y += (Math.random() - 0.5) * this.shakeIntensity * 0.7;
      this.shakeIntensity *= Math.exp(-9 * dt);
    } else {
      this.shakeIntensity = 0;
    }

    camera.lookAt(this.currentLook);

    const speedRatio = Math.min(1, Math.abs(kart.speed) / 24);
    const portraitBoost = camera.aspect < 1 ? Math.min(22, (1 - camera.aspect) * 40) : 0;
    const targetFov = 60 + portraitBoost + speedRatio * 9 + (kart.boostTimer > 0 ? 5 : 0);
    if (Math.abs(targetFov - camera.fov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }
  }

  public snapTo(kart: KartState): void {
    this.initialized = false;
    const sinY = Math.sin(kart.yaw);
    const cosY = Math.cos(kart.yaw);
    this.currentPos.set(
      THREE.MathUtils.clamp(kart.x + sinY * 8.4, -(ARENA_MAP.halfWidth - 2), ARENA_MAP.halfWidth - 2),
      kart.y + 4.6,
      THREE.MathUtils.clamp(kart.z + cosY * 8.4, -(ARENA_MAP.halfDepth - 2), ARENA_MAP.halfDepth - 2)
    );
    this.currentLook.set(kart.x - sinY * 4.2, kart.y + 1.4, kart.z - cosY * 4.2);
  }
}
