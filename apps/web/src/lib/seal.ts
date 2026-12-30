/**
 * A proof's seal: an engraved rosette like the ones printed on banknotes, drawn from the proof's
 * own bytes (a transaction hash, or the bank's signature). The same bytes always give the same
 * seal, so two proofs never share one. It's an identity mark, not a security check.
 */
export type Ink = "verified" | "stellar" | "foreground";
export interface Ring { inner: number; outer: number; lobes: number; detail: number; mix: number; lines: number; spin: number; ink: Ink }

/** 32-bit FNV-1a, stepped per value, so any string can seed a seal. */
function numbers(seed: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  return (min: number, max: number) => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = (h + 0x9e3779b9) >>> 0;
    return min + (((h ^ (h >>> 13)) >>> 0) % 10_000) / 10_000 * (max - min);
  };
}

export function sealRings(seed: string, density = 1): Ring[] {
  const n = numbers(seed);
  const int = (a: number, b: number) => Math.floor(n(a, b + 1));
  const lines = (count: number) => Math.max(4, Math.round(count * density));
  const lobes = int(7, 13);
  return [
    { inner: 0.86, outer: 1, lobes: int(28, 44), detail: 2, mix: 0.12, lines: lines(8), spin: 0.10, ink: "foreground" },
    { inner: 0.44, outer: 0.9, lobes, detail: int(2, 4), mix: n(0.2, 0.42), lines: lines(26), spin: -0.16, ink: "verified" },
    { inner: 0.24, outer: 0.6, lobes: int(5, 9), detail: int(2, 3), mix: n(0.15, 0.4), lines: lines(18), spin: 0.22, ink: "stellar" },
    { inner: 0.05, outer: 0.3, lobes: int(3, 6), detail: 2, mix: n(0.1, 0.35), lines: lines(12), spin: -0.3, ink: "verified" },
  ];
}

/** Radius (0 to 1) of line `j` of a ring at angle `a`; `t` turns the ring slowly. */
export function sealRadius(r: Ring, j: number, a: number, t = 0) {
  const phase = (j / r.lines) * Math.PI * 2;
  const wave = (1 - r.mix) * Math.sin(r.lobes * a + phase + t * r.spin) + r.mix * Math.sin(r.lobes * r.detail * a - phase + t * r.spin * 2);
  return (r.inner + r.outer) / 2 + ((r.outer - r.inner) / 2) * wave;
}

/** One SVG path per ring, in a 100 × 100 box, for small still seals. */
export function sealPaths(seed: string, density = 0.4) {
  return sealRings(seed, density).map((r) => {
    let d = "";
    const steps = r.lobes * 10;
    for (let j = 0; j < r.lines; j++) {
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2, q = sealRadius(r, j, a) * 48;
        d += `${i ? "L" : "M"}${(50 + Math.cos(a) * q).toFixed(1)} ${(50 + Math.sin(a) * q).toFixed(1)}`;
      }
      d += "Z";
    }
    return { d, ink: r.ink };
  });
}

/** A closed path around one ring of petals, `lines` interwoven waves deep, centred in a 32 × 32 box. */
export function rosette(lobes: number, lines: number, inner: number, outer: number) {
  const ring: Ring = { inner, outer, lobes, detail: 1, mix: 0, lines, spin: 0, ink: "verified" };
  const steps = lobes * 28;
  let d = "";
  for (let j = 0; j < lines; j++) {
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2, q = sealRadius(ring, j, a) * 16;
      d += `${i ? "L" : "M"}${(16 + Math.cos(a) * q).toFixed(2)} ${(16 + Math.sin(a) * q).toFixed(2)}`;
    }
    d += "Z";
  }
  return d;
}
