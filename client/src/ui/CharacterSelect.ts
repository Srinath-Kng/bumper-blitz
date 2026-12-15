import { CHARACTERS, CharacterDef, getCharacterById } from '@bumper-blitz/shared';
import { CharacterPreview } from '../game/CharacterPreview';

/**
 * Manages the 15-character selection roster, stat bars, ability card,
 * and 3D turntable preview inside the menu/lobby modal.
 */
export class CharacterSelectUI {
  private readonly gridEl: HTMLElement;
  private readonly avatarEl: HTMLImageElement;
  private readonly nameEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly abilityBadgeEl: HTMLElement;
  private readonly abilityNameEl: HTMLElement;
  private readonly abilityDescEl: HTMLElement;
  private readonly barSpeedEl: HTMLElement;
  private readonly barAccelEl: HTMLElement;
  private readonly barHandEl: HTMLElement;
  private readonly barHpEl: HTMLElement;

  public selectedId: string = CHARACTERS[0].id;
  public onSelect?: (characterId: string) => void;

  constructor(private readonly preview: CharacterPreview) {
    this.gridEl = document.getElementById('char-grid')!;
    this.avatarEl = document.getElementById('char-select-avatar') as HTMLImageElement;
    this.nameEl = document.getElementById('char-name')!;
    this.titleEl = document.getElementById('char-title')!;
    this.abilityBadgeEl = document.getElementById('char-ability-badge')!;
    this.abilityNameEl = document.getElementById('char-ability-name')!;
    this.abilityDescEl = document.getElementById('char-ability-desc')!;
    this.barSpeedEl = document.getElementById('bar-speed')!;
    this.barAccelEl = document.getElementById('bar-accel')!;
    this.barHandEl = document.getElementById('bar-handling')!;
    this.barHpEl = document.getElementById('bar-health')!;

    this.buildGrid();
    this.select(this.selectedId, false);
  }

  private buildGrid(): void {
    this.gridEl.innerHTML = '';
    for (const c of CHARACTERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-chip';
      btn.dataset.charId = c.id;
      const thumb = c.avatarUrl
        ? `<img class="char-chip-avatar" src="${c.avatarUrl}" alt="${c.name}" />`
        : `<span class="char-swatch" style="background:${c.bodyColor}"></span>`;
      btn.innerHTML = `${thumb}<span>${c.name}</span>`;
      btn.addEventListener('click', () => this.select(c.id, true));
      this.gridEl.appendChild(btn);
    }
  }

  public select(id: string, notify = true): void {
    const charDef: CharacterDef = getCharacterById(id);
    this.selectedId = charDef.id;

    for (const el of this.gridEl.querySelectorAll<HTMLElement>('.char-chip')) {
      el.classList.toggle('selected', el.dataset.charId === charDef.id);
    }

    this.nameEl.textContent = charDef.name;
    this.nameEl.style.color = charDef.bodyColor;
    this.titleEl.textContent = charDef.title;
    if (charDef.avatarUrl) {
      this.avatarEl.src = charDef.avatarUrl;
      this.avatarEl.alt = charDef.name;
      this.avatarEl.classList.remove('hidden');
    } else {
      this.avatarEl.classList.add('hidden');
    }

    this.barSpeedEl.style.width = `${charDef.bars.speed * 10}%`;
    this.barAccelEl.style.width = `${charDef.bars.acceleration * 10}%`;
    this.barHandEl.style.width = `${charDef.bars.handling * 10}%`;
    this.barHpEl.style.width = `${charDef.bars.health * 10}%`;

    this.abilityBadgeEl.textContent =
      charDef.ability.kind === 'passive'
        ? `PASSIVE · ${charDef.ability.cooldown}s CD`
        : `ACTIVE [E] · ${charDef.ability.cooldown}s CD`;
    this.abilityNameEl.textContent = charDef.ability.name;
    this.abilityDescEl.textContent = charDef.ability.description;

    this.preview.setCharacter(charDef);
    if (notify) {
      this.onSelect?.(charDef.id);
    }
  }
}
