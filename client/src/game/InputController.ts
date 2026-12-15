import { PlayerInput } from '@bumper-blitz/shared';

/**
 * Captures keyboard (WASD / Arrows / Shift / Space) and optional mobile touch controls.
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

  public onReset?: () => void;
  public onToggleMute?: () => void;

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.bindTouchControls();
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
    const touchPanel = document.getElementById('touch-controls');
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (touchPanel && isTouch) {
      touchPanel.classList.remove('hidden');
    }

    const wireHold = (id: string, setFlag: (active: boolean) => void): void => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const start = (ev: Event) => {
        ev.preventDefault();
        setFlag(true);
      };
      const end = (ev: Event) => {
        ev.preventDefault();
        setFlag(false);
      };
      btn.addEventListener('touchstart', start, { passive: false });
      btn.addEventListener('touchend', end, { passive: false });
      btn.addEventListener('touchcancel', end, { passive: false });
      btn.addEventListener('mousedown', start);
      btn.addEventListener('mouseup', end);
      btn.addEventListener('mouseleave', end);
    };

    wireHold('btn-left', (v) => (this.touchLeft = v));
    wireHold('btn-right', (v) => (this.touchRight = v));
    wireHold('btn-gas', (v) => (this.touchGas = v));
    wireHold('btn-rev', (v) => (this.touchRev = v));
    wireHold('btn-drift', (v) => (this.touchDrift = v));
    wireHold('btn-fire', (v) => (this.touchFire = v));
    wireHold('btn-ability', (v) => (this.touchAbility = v));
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
  }
}
