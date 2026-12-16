"use client";

import { motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import { useT } from "@/lib/i18n";

export function HeroCopy() {
  const t = useT();
  const words = t("hero.title").split(" ");
  return (
    <div>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6 inline-flex items-center gap-2 rounded-full border border-verified/25 bg-verified/8 py-1 pl-1 pr-3 text-xs"
      >
        <span className="rounded-full bg-verified px-2 py-0.5 font-semibold text-primary-foreground">New</span>
        <span className="text-muted-foreground">{t("hero.badge")}</span>
      </motion.div>
      <h1 className="font-display text-[3.4rem] font-semibold leading-[0.92] sm:text-7xl lg:text-[5.6rem]">
        {words.map((w, i) => (
          <span key={`${i}-${w}`}>
            <motion.span
              initial={{ opacity: 0, y: 40, filter: "blur(8px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: 0.1 + i * 0.09, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className={`inline-block ${i === words.length - 1 ? "text-gradient" : ""}`}
            >
              {w}
            </motion.span>
            {i < words.length - 1 ? " " : null}
          </span>
        ))}
      </h1>
      <motion.p
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.55, duration: 0.7 }}
        className="mt-7 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground sm:text-xl"
      >
        {t("hero.sub")}
      </motion.p>
      <motion.ul
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.8 }}
        className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground"
      >
        {[t("hero.p1"), t("hero.p2"), t("hero.p3")].map((p) => (
          <li key={p} className="flex items-center gap-1.5"><ShieldCheck className="size-4 text-verified" /> {p}</li>
        ))}
      </motion.ul>
    </div>
  );
}
