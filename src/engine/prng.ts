/**
 * Deterministic PRNG (Mulberry32) seeded via FNV-1a 32-bit string hash.
 * Guarantees bit-for-bit identical simulation outputs for identical Scenario + Seed.
 */

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function fnv1aHex(input: string): string {
  // Dual-lane 64-bit-equivalent deterministic hex fingerprint (fast even for 100k rows)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export class SeededRandom {
  private state: number;
  public readonly seedString: string;

  constructor(seed: string) {
    this.seedString = seed;
    const hashed = fnv1a32(seed || 'simulated-universe-default-seed');
    this.state = hashed === 0 ? 0x6d2b79f5 : hashed;
  }

  /** Returns float in [0, 1) */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns integer in [min, max] inclusive */
  int(min: number, max: number): number {
    if (max <= min) return min;
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Returns float in [min, max) rounded to decimals */
  float(min: number, max: number, decimals = 2): number {
    const factor = Math.pow(10, decimals);
    const val = min + this.next() * (max - min);
    return Math.round(val * factor) / factor;
  }

  bool(probability = 0.5): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  /** Deterministic Fisher-Yates shuffle returning a new array */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /** Pick weighted index */
  weightedIndex(weights: readonly number[]): number {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += Math.max(0, weights[i]);
    if (total <= 0) return 0;
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= Math.max(0, weights[i]);
      if (r <= 0) return i;
    }
    return weights.length - 1;
  }
}

/**
 * Exact integer micro-unit helpers (1 unit = 10,000 micro-units = 0.0001 currency)
 * Prevents IEEE-754 floating-point drift in independent financial validation.
 */
export const MICRO_SCALE = 10000;

export function toMicros(value: number): number {
  return Math.round(value * MICRO_SCALE);
}

export function fromMicros(micros: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round((micros / MICRO_SCALE) * factor) / factor;
}

export function toCents(value: number): number {
  return Math.round(value * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/** Compute deterministic fingerprint over rows & columns without massive string allocation */
export function computeDatasetFingerprint(
  columns: readonly string[],
  rows: readonly Record<string, string | number | boolean | null>[]
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  const mixString = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  };

  mixString(columns.join('|'));
  mixString(`#${rows.length}#`);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < columns.length; c++) {
      const v = row[columns[c]];
      mixString(v === null || v === undefined ? '\x00' : String(v));
      h1 ^= 31;
      h1 = Math.imul(h1, 0x01000193);
    }
  }

  return (
    'su_' +
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}
