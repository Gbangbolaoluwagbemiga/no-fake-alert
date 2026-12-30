"use client";

import { motion } from "motion/react";
import { useT } from "@/lib/i18n";

export function HeroCopy() {
  const t = useT();
  return (
    <div>
      <p className="mb-5 text-sm font-semibold text-verified">{t("hero.badge")}</p>
      <h1 className="font-display text-[2.6rem] font-semibold leading-[0.98] sm:text-6xl lg:text-[4.6rem]">
        <motion.span initial={{ y: 24 }} animate={{ y: 0 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }} className="block">{t("hero.title")}</motion.span>{" "}
        <motion.span initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.6, ease: [0.16, 1, 0.3, 1] }} className="text-gradient block">{t("hero.question")}</motion.span>
      </h1>
      <p className="mt-5 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-xl">{t("hero.sub")}</p>
    </div>
  );
}
