import { CHARACTERS, getCharacterById, WEAPON_META, WeaponType } from '@bumper-blitz/shared';
import { CharacterSelectUI } from './CharacterSelect';

export type MenuTab = 'landing' | 'play' | 'characters' | 'guide';

interface PowerInfo {
  badge: string;
  bestFor?: string;
  basicTactics?: string;
  tip: string;
}

const WEAPON_TIPS: Record<WeaponType, PowerInfo> = {
  machine_gun: {
    badge: '22 DMG × 12 · CHASE',
    bestFor: 'The chase',
    basicTactics: 'Stay behind your opponent and keep them in front of you.',
    tip: 'Works best when staying directly behind a kart in open lanes rather than sharp turns—follow their direction first, then fire.',
  },
  bullets: {
    badge: '45 DMG × 4 · STRAIGHT',
    bestFor: 'Straight & narrow passages',
    basicTactics: 'Shoot when the opponent has little room to dodge.',
    tip: 'Travels fast and straight. Wait until a rival enters a narrow chicane or bridge ramp where their path is predictable.',
  },
  rocket: {
    badge: '110 DMG · FULL KO',
    bestFor: 'Medium & longer distance',
    basicTactics: "Target your opponent's trajectory, not just their current position.",
    tip: 'Full lethal blast on impact! Lead moving karts slightly ahead of their trajectory so rocket and target meet cleanly.',
  },
  cannon_balls: {
    badge: '105 DMG × 3 FAN · CROWD',
    bestFor: "When it's crowded",
    basicTactics: 'Use when multiple karts are close together.',
    tip: 'Wait for multi-kart brawls around Loot Chests or narrow passages, then unleash the wide 3-ball heavy volley.',
  },
  nuke: {
    badge: '160 DMG · 22U WIPE',
    bestFor: 'A large group of opponents',
    basicTactics: 'Activate when the area is full of players.',
    tip: 'Massive 22-unit blast radius. Move toward the biggest arena cluster before triggering so you maximize eliminations.',
  },
  lob_grenuke: {
    badge: '135 DMG · 9.5U ARC',
    bestFor: 'Space control',
    basicTactics: 'Throw where you expect opponents to pass.',
    tip: 'Arcs forward with a short fuse. Forces opponents to swerve off safe lines or eat a devastating delayed blast.',
  },
  snowball_launcher: {
    badge: '45 DMG + 1.8S FREEZE',
    bestFor: 'Stopping an opponent',
    basicTactics: 'Take advantage of the short freeze to continue the attack.',
    tip: 'Temporarily freezes fast-weaving karts in ice—use the window to ram, drop a trap, or line up a second shot.',
  },
  mine: {
    badge: '115 DMG × 2 · FULL KO',
    bestFor: 'Turns & passages',
    basicTactics: 'Place them in places where players naturally pass by.',
    tip: 'Drop behind you near Loot Chests, narrow passages, and inside bends rather than wide open ground where foes spot them early.',
  },
  spikey_go_round: {
    badge: '60 DMG / HIT · 6S ORBIT',
    bestFor: 'Close combat',
    basicTactics: 'Approach other karts instead of running away.',
    tip: 'Turns close proximity into an advantage—charge into brawling groups while orbiting blades shred everyone nearby.',
  },
  invincibility: {
    badge: 'IMMUNE + 120 RAM KO · 6.5S',
    bestFor: 'Aggressive attack',
    basicTactics: 'Use protection to enter a dangerous fight.',
    tip: "Don't waste protection running away! Dive straight through missiles and slam into enemies for instant ramming KOs.",
  },
  fake_lootbox: {
    badge: '120 DMG · DECOY CHEST',
    bestFor: 'Traps',
    basicTactics: 'Place it where players expect the real box.',
    tip: 'Drop on routes leading to real Loot Chests, busy combat lanes, or right past blind turns so rushing rivals trigger the trap.',
  },
  homing_rocket: {
    badge: '95 DMG · SEEKER',
    tip: 'Curves around pillars to lock onto nearby rivals—fire down long lanes to force evasive dodges.',
  },
  shield: {
    badge: '+60 SHIELD · DEFENSE',
    tip: 'Projects an energy dome absorbing up to 60 incoming weapon & explosion damage.',
  },
  speed_boost: {
    badge: '+38% SPD · 2.2S',
    tip: 'Triggers instant turbo flame surge—escape homing missiles or cross Sunstone Bowl fast.',
  },
  shockwave: {
    badge: '65 DMG · 8U AOE',
    tip: 'Radial pink pulse blasting nearby karts away and cracking close-range brawlers.',
  },
};

/**
 * Coordinates the animated landing page, navigation tabs, 15-character ability
 * showcase, and Rules & Powers guide while staying synced with CharacterSelectUI.
 */
export class ShowcasePagesUI {
  private readonly tabs: NodeListOf<HTMLButtonElement>;
  private readonly panels: Record<MenuTab, HTMLElement>;
  private readonly rosterGrid: HTMLElement;
  private readonly powersGrid: HTMLElement;
  private readonly tacticsBody: HTMLElement | null;
  private readonly heroAvatarEl: HTMLImageElement;
  private readonly heroNameEl: HTMLElement;
  private readonly heroTitleEl: HTMLElement;
  private readonly heroAbilityEl: HTMLElement;
  private currentFilter: 'all' | 'active' | 'passive' = 'all';

  constructor(private readonly charSelect: CharacterSelectUI) {
    this.tabs = document.querySelectorAll<HTMLButtonElement>('.nav-tab');
    this.panels = {
      landing: document.getElementById('tab-landing')!,
      play: document.getElementById('tab-play')!,
      characters: document.getElementById('tab-characters')!,
      guide: document.getElementById('tab-guide')!,
    };
    this.rosterGrid = document.getElementById('roster-showcase-grid')!;
    this.powersGrid = document.getElementById('powers-showcase-grid')!;
    this.tacticsBody = document.getElementById('tactics-table-body');
    this.heroAvatarEl = document.getElementById('hero-driver-avatar') as HTMLImageElement;
    this.heroNameEl = document.getElementById('hero-driver-name')!;
    this.heroTitleEl = document.getElementById('hero-driver-title')!;
    this.heroAbilityEl = document.getElementById('hero-driver-ability')!;

    this.tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab as MenuTab;
        if (target) this.switchTab(target);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentFilter = (btn.dataset.filter as 'all' | 'active' | 'passive') || 'all';
        this.renderRoster();
      });
    });

    document.getElementById('btn-hero-play')?.addEventListener('click', () => this.switchTab('play'));
    document.getElementById('btn-hero-chars')?.addEventListener('click', () => this.switchTab('characters'));
    document.getElementById('btn-hero-guide')?.addEventListener('click', () => this.switchTab('guide'));
    document.getElementById('btn-hero-swap-driver')?.addEventListener('click', () => this.switchTab('play'));

    this.renderRoster();
    this.renderPowers();
    this.syncSelectedCharacter(this.charSelect.selectedId);
  }

  public switchTab(tab: MenuTab): void {
    this.tabs.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    (Object.keys(this.panels) as MenuTab[]).forEach((key) => {
      this.panels[key].classList.toggle('hidden', key !== tab);
    });
  }

  public syncSelectedCharacter(charId: string): void {
    const c = getCharacterById(charId);
    if (c.avatarUrl) {
      this.heroAvatarEl.src = c.avatarUrl;
      this.heroAvatarEl.alt = c.name;
      this.heroAvatarEl.classList.remove('hidden');
    } else {
      this.heroAvatarEl.classList.add('hidden');
    }
    this.heroNameEl.textContent = c.name;
    this.heroNameEl.style.color = c.bodyColor;
    this.heroTitleEl.textContent = c.title;
    this.heroAbilityEl.textContent =
      c.ability.kind === 'passive'
        ? `${c.ability.name} · Passive`
        : `${c.ability.name} · Active [E] (${c.ability.cooldown}s)`;

    for (const card of this.rosterGrid.querySelectorAll<HTMLElement>('.roster-card')) {
      const isSelected = card.dataset.charId === c.id;
      card.classList.toggle('selected', isSelected);
      const btn = card.querySelector<HTMLButtonElement>('.pick-driver-btn');
      if (btn) {
        btn.textContent = isSelected ? 'Selected ✓' : 'Pick Driver';
      }
    }
  }

  private renderRoster(): void {
    this.rosterGrid.innerHTML = '';
    const filtered = CHARACTERS.filter(
      (c) => this.currentFilter === 'all' || c.ability.kind === this.currentFilter
    );

    for (const c of filtered) {
      const card = document.createElement('article');
      const isSelected = c.id === this.charSelect.selectedId;
      card.className = isSelected ? 'roster-card selected' : 'roster-card';
      card.dataset.charId = c.id;
      card.style.setProperty('--accent', c.bodyColor);

      const abilBadge =
        c.ability.kind === 'passive'
          ? `PASSIVE${c.ability.cooldown > 0 ? ` · ${c.ability.cooldown}s` : ''}`
          : `ACTIVE [E] · ${c.ability.cooldown}s`;

      const badgeVisual = c.avatarUrl
        ? `<img class="roster-avatar" src="${c.avatarUrl}" alt="${c.name}" style="border-color:${c.bodyColor}" />`
        : `<span class="roster-monogram" style="background:${c.bodyColor}22;border-color:${c.bodyColor};color:${c.bodyColor}">${c.name.slice(0, 2).toUpperCase()}</span>`;

      card.innerHTML = `
        <div class="roster-card-top">
          <div class="roster-identity">
            ${badgeVisual}
            <div>
              <h3 class="roster-name">${c.name}</h3>
              <div class="roster-title">${c.title}</div>
            </div>
          </div>
          <span class="tag ${c.ability.kind === 'active' ? 'tag-active' : 'tag-passive'}">${abilBadge}</span>
        </div>
        <div class="roster-stats">
          <div class="mini-stat"><span>SPD</span><div class="mini-track"><div style="width:${c.bars.speed * 10}%"></div></div><b>${c.bars.speed}</b></div>
          <div class="mini-stat"><span>ACC</span><div class="mini-track"><div style="width:${c.bars.acceleration * 10}%"></div></div><b>${c.bars.acceleration}</b></div>
          <div class="mini-stat"><span>HND</span><div class="mini-track"><div style="width:${c.bars.handling * 10}%"></div></div><b>${c.bars.handling}</b></div>
          <div class="mini-stat"><span>HP</span><div class="mini-track hp"><div style="width:${c.bars.health * 10}%"></div></div><b>${c.bars.health}</b></div>
        </div>
        <div class="roster-ability">
          <div class="roster-abil-name">${c.ability.name}</div>
          <p>${c.ability.description}</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm pick-driver-btn">
          ${isSelected ? 'Selected ✓' : 'Pick Driver'}
        </button>
      `;

      card.querySelector('.pick-driver-btn')?.addEventListener('click', () => {
        this.charSelect.select(c.id, true);
        this.syncSelectedCharacter(c.id);
        this.switchTab('play');
      });

      this.rosterGrid.appendChild(card);
    }
  }

  private renderPowers(): void {
    this.powersGrid.innerHTML = '';
    if (this.tacticsBody) this.tacticsBody.innerHTML = '';

    const displayOrder: WeaponType[] = [
      'machine_gun',
      'bullets',
      'rocket',
      'cannon_balls',
      'nuke',
      'lob_grenuke',
      'snowball_launcher',
      'mine',
      'spikey_go_round',
      'invincibility',
      'fake_lootbox',
      'homing_rocket',
      'shield',
      'speed_boost',
      'shockwave',
    ];

    for (const key of displayOrder) {
      const meta = WEAPON_META[key];
      const extra = WEAPON_TIPS[key];

      if (this.tacticsBody && extra.bestFor && extra.basicTactics) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><span class="power-dot" style="background:${meta.color}"></span><strong>${meta.label}</strong></td>
          <td>${extra.bestFor}</td>
          <td>${extra.basicTactics}</td>
        `;
        this.tacticsBody.appendChild(tr);
      }

      const card = document.createElement('article');
      card.className = 'power-info-card';
      card.style.borderColor = `${meta.color}66`;
      card.innerHTML = `
        <div class="power-info-head">
          <span class="power-dot" style="background:${meta.color};box-shadow:0 0 12px ${meta.color}"></span>
          <strong>${meta.label}</strong>
          <span class="tag" style="color:${meta.color};border:1px solid ${meta.color}55">${extra.badge}</span>
        </div>
        <p>${extra.tip}</p>
      `;
      this.powersGrid.appendChild(card);
    }
  }
}
