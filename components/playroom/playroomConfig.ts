export type WeaponId = 'bat' | 'pistol' | 'sledgehammer' | 'ninja_star';
export type TargetStage = 1 | 2 | 3 | 4;
export type TargetBehavior = 'idle' | 'patrol';

export interface WeaponSpec {
  id: WeaponId;
  hotkey: string;
  name: string;
  shortName: string;
  modelPath: string;
  damage: number;
  hitsToKill: number;
  cooldownMs: number;
  kind: 'melee' | 'projectile';
  range: number;
  projectileSpeed?: number;
  accentHex: string;
  badgeClass: string;
  description: string;
  /** Target largest dimension (meters) when held as FPS viewmodel */
  viewmodelScaleSize: number;
  /** Viewmodel position relative to camera */
  viewmodelPos: [number, number, number];
  /** Viewmodel base Euler rotation (radians) */
  viewmodelRot: [number, number, number];
}

export const TARGET_MAX_HP = 100;

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  bat: {
    id: 'bat',
    hotkey: '1',
    name: 'BASEBALL BAT',
    shortName: 'BAT',
    modelPath: './models/weapons/baseball_bat.glb',
    damage: 10,
    hitsToKill: 10,
    cooldownMs: 360,
    kind: 'melee',
    range: 10.5,
    accentHex: '#f59e0b',
    badgeClass: 'border-amber-500 text-amber-300',
    description: 'Solid ash bat. Light impact per swing — takes 10 hits to wreck the target.',
    viewmodelScaleSize: 0.78,
    viewmodelPos: [0.34, -0.34, -0.52],
    viewmodelRot: [0.22, -0.35, 0.28],
  },
  pistol: {
    id: 'pistol',
    hotkey: '2',
    name: 'PLASMA PISTOL',
    shortName: 'PISTOL',
    modelPath: './models/weapons/blaster_pistol.glb',
    damage: 20,
    hitsToKill: 5,
    cooldownMs: 240,
    kind: 'projectile',
    range: 40,
    projectileSpeed: 42,
    accentHex: '#22d3ee',
    badgeClass: 'border-cyan-400 text-cyan-300',
    description: 'Rapid security blaster. Fires high-velocity bolts — 5 shots to destroy.',
    viewmodelScaleSize: 0.34,
    viewmodelPos: [0.28, -0.22, -0.48],
    viewmodelRot: [0.03, 0.06, 0],
  },
  sledgehammer: {
    id: 'sledgehammer',
    hotkey: '3',
    name: 'SLEDGEHAMMER',
    shortName: 'HAMMER',
    modelPath: './models/weapons/sledgehammer.glb',
    damage: 25,
    hitsToKill: 4,
    cooldownMs: 600,
    kind: 'melee',
    range: 10.5,
    accentHex: '#ef4444',
    badgeClass: 'border-red-500 text-red-300',
    description: 'Heavy demolition maul. Crushing blows — 4 hits to smash through all stages.',
    viewmodelScaleSize: 0.85,
    viewmodelPos: [0.36, -0.36, -0.55],
    viewmodelRot: [0.25, -0.45, 0.22],
  },
  ninja_star: {
    id: 'ninja_star',
    hotkey: '4',
    name: 'NINJA STAR',
    shortName: 'SHURIKEN',
    modelPath: './models/weapons/ninja_star.glb',
    damage: 50,
    hitsToKill: 2,
    cooldownMs: 420,
    kind: 'projectile',
    range: 40,
    projectileSpeed: 28,
    accentHex: '#f43f5e',
    badgeClass: 'border-rose-500 text-rose-300',
    description: 'Razor-edged steel shuriken. Massive lethal impact — only 2 throws to obliterate.',
    viewmodelScaleSize: 0.28,
    viewmodelPos: [0.28, -0.22, -0.46],
    viewmodelRot: [0.38, 0.25, -0.45],
  },
};

export const WEAPON_LIST: WeaponSpec[] = [
  WEAPONS.bat,
  WEAPONS.pistol,
  WEAPONS.sledgehammer,
  WEAPONS.ninja_star,
];

export interface StageConfig {
  stage: TargetStage;
  label: string;
  modelPath: string;
  colorClass: string;
}

export const BUNNY_STAGE_MODELS: StageConfig[] = [
  {
    stage: 1,
    label: 'STAGE 1 // INTACT',
    modelPath: './models/Animatronic_Bunny_Stage_1.glb',
    colorClass: 'text-emerald-400 border-emerald-500/60 bg-emerald-950/50',
  },
  {
    stage: 2,
    label: 'STAGE 2 // DAMAGED',
    modelPath: './models/Animatronic_Bunny_Stage_2.glb',
    colorClass: 'text-amber-400 border-amber-500/60 bg-amber-950/50',
  },
  {
    stage: 3,
    label: 'STAGE 3 // SEVERE',
    modelPath: './models/Animatronic_Bunny_Stage_3.glb',
    colorClass: 'text-orange-400 border-orange-500/60 bg-orange-950/50',
  },
  {
    stage: 4,
    label: 'STAGE 4 // CRITICAL',
    modelPath: './models/Animatronic_Bunny_Stage_4.glb',
    colorClass: 'text-red-400 border-red-500/60 bg-red-950/60',
  },
];

export function getStageForHp(hp: number): TargetStage {
  if (hp > 75) return 1;
  if (hp > 50) return 2;
  if (hp > 25) return 3;
  return 4;
}
