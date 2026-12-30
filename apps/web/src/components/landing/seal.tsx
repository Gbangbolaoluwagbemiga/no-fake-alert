"use client";

import { useEffect, useMemo, useRef } from "react";
import { useTheme } from "next-themes";
import { sealPaths, sealRadius, sealRings, type Ink } from "@/lib/seal";
import { cn } from "@/lib/utils";

const STROKE: Record<Ink, string> = { verified: "stroke-verified", stellar: "stroke-stellar", foreground: "stroke-foreground/60" };

/** A small still seal. */
export function SealMark({ seed, className }: { seed: string; className?: string }) {
  const paths = useMemo(() => sealPaths(seed), [seed]);
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={cn("fill-none", className)}>
      {paths.map((p, i) => <path key={i} d={p.d} strokeWidth={0.55} className={STROKE[p.ink]} />)}
    </svg>
  );
}

/** The large turning seal. When `broken`, its lines tear apart in strips and turn red. */
export function LiveSeal({ seed, broken, className }: { seed: string; broken: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(0);
  const redraw = useRef<() => void>(() => {});
  const { resolvedTheme } = useTheme();

  useEffect(() => { target.current = broken ? 1 : 0; redraw.current(); }, [broken]);

  useEffect(() => {
    const canvas = ref.current, ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
    const inks: Record<Ink, string> = { verified: color("verified"), stellar: color("stellar"), foreground: color("foreground") };
    const forged = color("forged");
    const alpha: Record<Ink, number> = resolvedTheme === "light" ? { verified: 0.42, stellar: 0.4, foreground: 0.28 } : { verified: 0.5, stellar: 0.5, foreground: 0.26 };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rings = sealRings(seed), size = 0, tear = target.current, raf = 0, last = 0, clock = 0, visible = true;
    const strips = Array.from({ length: 26 }, (_, i) => Math.sin(i * 12.9898) * Math.cos(i * 4.1414));

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      ctx.lineWidth = Math.max(0.7, size / 1100);
      const half = size / 2, R = half * 0.94;
      for (const r of rings) {
        ctx.strokeStyle = tear > 0.35 ? forged : inks[r.ink];
        ctx.globalAlpha = alpha[r.ink];
        // Enough points for the fastest wave in the ring, so curves stay round on a large screen.
        const steps = Math.max(240, r.lobes * r.detail * 12);
        for (let j = 0; j < r.lines; j++) {
          ctx.beginPath();
          for (let i = 0; i <= steps; i++) {
            const a = (i / steps) * Math.PI * 2, q = sealRadius(r, j, a, clock) * R;
            const y = Math.sin(a) * q;
            const strip = Math.min(25, Math.max(0, Math.floor(((y / R + 1) / 2) * 26)));
            ctx.lineTo(half + Math.cos(a) * q + tear * strips[strip]! * R * 0.2, half + y);
          }
          ctx.stroke();
        }
      }
    };
    const frame = (now: number) => {
      raf = 0;
      // 30 frames a second is plenty for a slow turn, and half the work on a cheap phone.
      if (now - last >= 32) {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now; clock += dt; tear += (target.current - tear) * Math.min(1, dt * 9);
        draw();
      }
      if (visible) raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!still && visible && !raf) raf = requestAnimationFrame(frame); };
    redraw.current = () => { if (still) { tear = target.current; draw(); } };

    const resize = new ResizeObserver(([e]) => {
      const box = e!.contentRect.width, dpr = Math.min(devicePixelRatio, 2);
      size = Math.round(box * dpr); canvas.width = size; canvas.height = size;
      rings = sealRings(seed, box < 520 ? 0.6 : 1);
      draw();
    });
    resize.observe(canvas);
    const seen = new IntersectionObserver(([e]) => { visible = e!.isIntersecting; start(); });
    seen.observe(canvas);
    return () => { cancelAnimationFrame(raf); resize.disconnect(); seen.disconnect(); redraw.current = () => {}; };
  }, [seed, resolvedTheme]);

  return <canvas ref={ref} aria-hidden className={cn("aspect-square", className)} />;
}
