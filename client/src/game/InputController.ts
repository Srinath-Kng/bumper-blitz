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
  private readonly activeSteerPointers = new Map<number, 'left' | 'right'>();
  private readonly buttonPointers = new Map<string, Set<number>>();

  public onReset?: () => void;
  public onToggleMute?: () => void;

  constructor() {
    this.isTouchDevice =
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearAllInputs);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAllInputs();
    });
    window.addEventListener('touchstart', this.handleFirstTouch, { passive: true });
    this.bindTouchControls();
  }

  private clearAllInputs = (): void => {
    this.keys.clear();
    this.activeSteerPointers.clear();
    this.buttonPointers.clear();
    this.touchLeft = false;
    this.touchRight = false;
    this.touchGas = false;
    this.touchRev = false;
    this.touchDrift = false;
    this.touchFire = false;
    this.touchAbility = false;
    document.querySelectorAll('#touch-controls .touch-btn.active').forEach((el) => {
      el.classList.remove('active');
    });
  };

  private handleFirstTouch = (): void => {
    if (!this.isTouchDevice) {
      this.isTouchDevice = true;
      this.syncTouchVisibility();
    }
  };

  public setInMatch(active: boolean): void {
    this.inMatch = active;
    if (!active) {
      this.clearAllInputs();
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

    // Unified sliding steer pad on .touch-left so thumbs can slide L <-> R without dropping input
    const steerZone = document.querySelector('#touch-controls .touch-left') as HTMLElement | null;
    const btnLeft = document.getElementById('btn-left');
    const btnRight = document.getElementById('btn-right');

    const syncSteerState = () => {
      let left = false;
      let right = false;
      for (const dir of this.activeSteerPointers.values()) {
        if (dir === 'left') left = true;
        if (dir === 'right') right = true;
      }
      this.touchLeft = left;
      this.touchRight = right;
      btnLeft?.classList.toggle('active', left);
      btnRight?.classList.toggle('active', right);
    };

    const resolveSteerDir = (clientX: number): 'left' | 'right' => {
      if (btnLeft && btnRight) {
        const lRect = btnLeft.getBoundingClientRect();
        const rRect = btnRight.getBoundingClientRect();
        const midX = (lRect.right + rRect.left) * 0.5;
        return clientX < midX ? 'left' : 'right';
      }
      if (steerZone) {
        const zRect = steerZone.getBoundingClientRect();
        return clientX < zRect.left + zRect.width * 0.5 ? 'left' : 'right';
      }
      return 'left';
    };

    if (steerZone) {
      steerZone.addEventListener(
        'pointerdown',
        (ev: PointerEvent) => {
          ev.preventDefault();
          try {
            steerZone.setPointerCapture(ev.pointerId);
          } catch {
            // ignore unsupported capture
          }
          this.activeSteerPointers.set(ev.pointerId, resolveSteerDir(ev.clientX));
          syncSteerState();
        },
        { passive: false }
      );
      steerZone.addEventListener(
        'pointermove',
        (ev: PointerEvent) => {
          if (!this.activeSteerPointers.has(ev.pointerId)) return;
          ev.preventDefault();
          const next = resolveSteerDir(ev.clientX);
          if (this.activeSteerPointers.get(ev.pointerId) !== next) {
            this.activeSteerPointers.set(ev.pointerId, next);
            syncSteerState();
          }
        },
        { passive: false }
      );
      const endSteer = (ev: PointerEvent) => {
        if (!this.activeSteerPointers.has(ev.pointerId)) return;
        ev.preventDefault();
        this.activeSteerPointers.delete(ev.pointerId);
        syncSteerState();
      };
      steerZone.addEventListener('pointerup', endSteer, { passive: false });
      steerZone.addEventListener('pointercancel', endSteer, { passive: false });
      steerZone.addEventListener('contextmenu', (ev) => ev.preventDefault());
    }

    const wireHold = (id: string, setFlag: (active: boolean) => void, latch?: () => void): void => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const pointers = new Set<number>();
      this.buttonPointers.set(id, pointers);

      const start = (ev: PointerEvent) => {
        ev.preventDefault();
        try {
          btn.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        const wasEmpty = pointers.size === 0;
        pointers.add(ev.pointerId);
        btn.classList.add('active');
        setFlag(true);
        if (wasEmpty) latch?.();
      };
      const end = (ev: PointerEvent) => {
        ev.preventDefault();
        pointers.delete(ev.pointerId);
        if (pointers.size === 0) {
          btn.classList.remove('active');
          setFlag(false);
        }
      };
      btn.addEventListener('pointerdown', start, { passive: false });
      btn.addEventListener('pointerup', end, { passive: false });
      btn.addEventListener('pointercancel', end, { passive: false });
      btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
    };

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
