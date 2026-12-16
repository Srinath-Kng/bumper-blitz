import { PlayerInput } from '@bumper-blitz/shared';

/**
 * Captures keyboard (WASD / Arrows / Shift / Space) and mobile touch controls.
 */
export class InputController {
  private readonly keys = new Set<string>();
  private seq = 0;

  private touchLeft = false;
  private touchRight = false;
  private touchGas = false;
  private touchRev = false;
  private touchDrift = false;
  private touchFire = false;
  private touchAbility = false;
  private fireLatch = false;
  private abilityLatch = false;

  private isTouchDevice: boolean;
  private inMatch = false;

  public onReset?: () => void;
  public onToggleMute?: () => void;

  constructor() {
    this.isTouchDevice =
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('touchstart', this.handleFirstTouch, { passive: true });
    this.bindTouchControls();
  }

  private handleFirstTouch = (): void => {
    if (!this.isTouchDevice) {
      this.isTouchDevice = true;
      this.syncTouchVisibility();
    }
  };

  public setInMatch(active: boolean): void {
    this.inMatch = active;
    if (!active) {
      this.touchLeft = false;
      this.touchRight = false;
      this.touchGas = false;
      this.touchRev = false;
      this.touchDrift = false;
      this.touchFire = false;
      this.touchAbility = false;
    }
    this.syncTouchVisibility();
  }

  private syncTouchVisibility(): void {
    const touchPanel = document.getElementById('touch-controls');
    if (touchPanel) {
      touchPanel.classList.toggle('hidden', !(this.isTouchDevice && this.inMatch));
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    if (!e.repeat) {
      if (code === 'KeyR') this.onReset?.();
      if (code === 'KeyM') this.onToggleMute?.();
      if (code === 'Space') this.fireLatch = true;
      if (code === 'KeyE' || code === 'KeyQ') this.abilityLatch = true;
    }
    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private bindTouchControls(): void {
    this.syncTouchVisibility();

    const wireHold = (id: string, setFlag: (active: boolean) => void, latch?: () => void): void => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const start = (ev: Event) => {
        ev.preventDefault();
        btn.classList.add('active');
        setFlag(true);
        latch?.();
      };
      const end = (ev: Event) => {
        ev.preventDefault();
        btn.classList.remove('active');
        setFlag(false);
      };
      btn.addEventListener('pointerdown', start, { passive: false });
      btn.addEventListener('pointerup', end, { passive: false });
      btn.addEventListener('pointercancel', end, { passive: false });
      btn.addEventListener('pointerleave', end, { passive: false });
      btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
    };

    wireHold('btn-left', (v) => (this.touchLeft = v));
    wireHold('btn-right', (v) => (this.touchRight = v));
    wireHold('btn-gas', (v) => (this.touchGas = v));
    wireHold('btn-rev', (v) => (this.touchRev = v));
    wireHold('btn-drift', (v) => (this.touchDrift = v));
    wireHold(
      'btn-fire',
      (v) => (this.touchFire = v),
      () => (this.fireLatch = true)
    );
    wireHold(
      'btn-ability',
      (v) => (this.touchAbility = v),
      () => (this.abilityLatch = true)
    );
  }

  public sample(): PlayerInput {
    const forward =
      this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchGas;
    const backward =
      this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchRev;
    const left =
      this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchLeft;
    const right =
      this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchRight;

    const throttle = (forward ? 1 : 0) - (backward ? 1 : 0);
    const steer = (left ? 1 : 0) - (right ? 1 : 0);

    const firePressed = this.keys.has('Space') || this.touchFire || this.fireLatch;
    this.fireLatch = false;

    const abilityPressed =
      this.keys.has('KeyE') ||
      this.keys.has('KeyQ') ||
      this.touchAbility ||
      this.abilityLatch;
    this.abilityLatch = false;

    return {
      seq: ++this.seq,
      throttle,
      steer,
      drift:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.touchDrift,
      fire: firePressed,
      ability: abilityPressed,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('touchstart', this.handleFirstTouch);
  }
}
