"use client";
import { LoadError } from "@/components/app/load-error";

/** One bad reply must not replace the whole site: the header stays, and the visitor can retry. */
export default function PageError({ reset }: { reset: () => void }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-24 sm:px-6">
      <h1 className="font-display text-3xl font-bold">This page hit a problem</h1>
      <LoadError className="mt-6" what="this page" detail="Nothing was sent or changed by this error. Try again, or open another page from the menu." onRetry={reset} />
    </div>
  );
}
