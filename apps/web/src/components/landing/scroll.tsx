"use client";

import { useRef } from "react";
import { motion, useInView, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { cn } from "@/lib/utils";

const EASE = [0.16, 1, 0.3, 1] as const;

/** Uncovers its content from the bottom edge the first time it scrolls into view. */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  // The outer box is watched and the inner one moves: a clipped element may never count as in view.
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, margin: "0px 0px -12% 0px" });
  const still = useReducedMotion();
  const shown = seen || still;
  return (
    <div ref={ref} className={className}>
      <motion.div initial={false} animate={shown ? { y: 0, clipPath: "inset(-15% -5% -20% -5%)" } : { y: 56, clipPath: "inset(-15% -5% 100% -5%)" }} transition={{ duration: shown && !still ? 0.9 : 0, delay: shown && !still ? delay : 0, ease: EASE }}>
        {children}
      </motion.div>
    </div>
  );
}

/** Turns with the page, like a wheel rolling along it. The round clip stops its square corners from widening the page. */
export function Roll({ children, className, turn = 200 }: { children: React.ReactNode; className?: string; turn?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const rotate = useSpring(useTransform(scrollYProgress, [0, 1], still ? [0, 0] : [-turn / 2, turn / 2]), { stiffness: 90, damping: 24 });
  return <div ref={ref} className={cn("shrink-0 overflow-hidden rounded-full", className)}><motion.div style={{ rotate }}>{children}</motion.div></div>;
}
