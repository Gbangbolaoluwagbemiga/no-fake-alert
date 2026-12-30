"use client";

import Link from "next/link";
import { ArrowRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VIDEO_URL } from "@/lib/config";
import { useT } from "@/lib/i18n";
import { LiveAlert } from "./live-alert";

export function Hero() {
  const t = useT();
  return (
    <section className="relative overflow-hidden">
      <div className="mx-auto grid max-w-7xl items-center gap-x-6 gap-y-14 px-4 min-[480px]:max-lg:gap-y-24 pb-20 pt-12 sm:px-6 lg:min-h-[min(820px,calc(100svh-4rem))] lg:grid-cols-[1.08fr_1fr] lg:py-16">
        <div className="relative z-10">
          <h1 className="max-w-[9.5em] text-balance font-display text-[2.75rem] min-[380px]:text-[3.1rem] font-medium leading-[0.96] sm:text-7xl lg:max-w-[7em] xl:text-[5.6rem]">{t("hero.title")}</h1>
          <p className="mt-7 max-w-[30rem] text-pretty text-lg leading-relaxed text-muted-foreground">{t("hero.sub")}</p>
          <div className="mt-9 flex flex-wrap items-center gap-2 sm:gap-3">
            <Button asChild size="lg" className="h-12 gap-2 px-3.5 text-sm min-[380px]:px-4 min-[380px]:text-[15px] sm:px-6 sm:text-base"><Link href="/platforms">Try the live demo <ArrowRight /></Link></Button>
            <Button asChild size="lg" variant="ghost" className="h-12 gap-1.5 px-2 text-sm min-[380px]:text-[15px] sm:px-4 sm:text-base"><a href={VIDEO_URL} target="_blank" rel="noreferrer"><Play className="size-4" /> Watch the video</a></Button>
          </div>
        </div>
        <LiveAlert />
      </div>
    </section>
  );
}
