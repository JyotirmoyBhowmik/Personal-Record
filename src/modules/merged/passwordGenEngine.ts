/**
 * Pure client-side CSPRNG Password & Passphrase Generator Engine.
 * Uses WebCrypto `crypto.getRandomValues` with rejection sampling (zero modulo bias)
 * and computes exact Shannon pool/wordlist bit entropy. Never calls any network API.
 */

export const PASSPHRASE_WORD_LIST: readonly string[] = [
  'acorn', 'amber', 'anchor', 'apple', 'apron', 'arch', 'arrow', 'atlas',
  'badge', 'baker', 'bamboo', 'barrel', 'basalt', 'beacon', 'breeze', 'bridge',
  'bronze', 'bucket', 'cabin', 'cactus', 'canyon', 'canvas', 'cedar', 'chalice',
  'cipher', 'citrus', 'clover', 'cobalt', 'comet', 'copper', 'coral', 'crater',
  'crown', 'crystal', 'cypress', 'dagger', 'delta', 'desert', 'dolphin', 'dragon',
  'eagle', 'ember', 'emerald', 'engine', 'falcon', 'fender', 'fern', 'fjord',
  'flame', 'flint', 'forest', 'fossil', 'fossil', 'fountain', 'frost', 'galaxy',
  'garnet', 'gazelle', 'gecko', 'glacier', 'granite', 'harbor', 'harvest', 'hazel',
  'helmet', 'horizon', 'husky', 'island', 'ivory', 'jacket', 'jasper', 'jigsaw',
  'jungle', 'kernel', 'kettle', 'krypton', 'ladder', 'lagoon', 'lantern', 'larch',
  'laurel', 'lemon', 'leopard', 'lichen', 'linden', 'lotus', 'magnet', 'mango',
  'maple', 'marble', 'meadow', 'meteor', 'mirror', 'monarch', 'mosaic', 'nebula',
  'nickel', 'nimbus', 'nutmeg', 'obsidian', 'olive', 'omega', 'onyx', 'orchid',
  'osprey', 'otter', 'paddle', 'panther', 'paper', 'parchment', 'pebble', 'pepper',
  'phoenix', 'pillar', 'pine', 'planet', 'plasma', 'plume', 'pocket', 'polar',
  'prism', 'quartz', 'quiver', 'radish', 'raven', 'redwood', 'ribbon', 'ridge',
];

const UNIQUE_WORD_LIST = Array.from(new Set(PASSPHRASE_WORD_LIST));

function randomIndex(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  while (true) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % maxExclusive;
  }
}

export interface PasswordOptions {
  mode: 'password' | 'passphrase';
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
  wordCount: number;
  separator: '-' | '_' | '.' | ' ';
  capitalizeWords: boolean;
}

export interface GeneratedPasswordResult {
  value: string;
  entropyBits: number;
  strengthLabel: 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
}

export function estimateStrengthLabel(entropyBits: number): GeneratedPasswordResult['strengthLabel'] {
  if (entropyBits >= 110) return 'Very Strong';
  if (entropyBits >= 75) return 'Strong';
  if (entropyBits >= 50) return 'Fair';
  return 'Weak';
}

export function generateBrowserSecret(opts: PasswordOptions): GeneratedPasswordResult {
  if (opts.mode === 'passphrase') {
    const count = Math.min(12, Math.max(3, Math.round(opts.wordCount || 5)));
    const words: string[] = [];
    for (let i = 0; i < count; i++) {
      let w = UNIQUE_WORD_LIST[randomIndex(UNIQUE_WORD_LIST.length)];
      if (opts.capitalizeWords) {
        w = w.charAt(0).toUpperCase() + w.slice(1);
      }
      words.push(w);
    }
    const entropyBits = Math.floor(count * Math.log2(UNIQUE_WORD_LIST.length));
    return {
      value: words.join(opts.separator || '-'),
      entropyBits,
      strengthLabel: estimateStrengthLabel(entropyBits),
    };
  }

  let pool = '';
  if (opts.uppercase) pool += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (opts.lowercase) pool += 'abcdefghijkmnopqrstuvwxyz';
  if (opts.digits) pool += '23456789';
  if (opts.symbols) pool += '!@#$%^&*()-_=+[]{}';
  if (!pool) pool = 'abcdefghijkmnopqrstuvwxyz23456789';

  const len = Math.min(128, Math.max(8, Math.round(opts.length || 20)));
  const chars: string[] = [];
  for (let i = 0; i < len; i++) {
    chars.push(pool[randomIndex(pool.length)]);
  }
  const entropyBits = Math.floor(len * Math.log2(pool.length));
  return {
    value: chars.join(''),
    entropyBits,
    strengthLabel: estimateStrengthLabel(entropyBits),
  };
}
