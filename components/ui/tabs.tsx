"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export function TabsList({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white/65 p-1 backdrop-blur-md dark:border-white/15 dark:bg-white/[0.06]",
        className
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  active,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      type="button"
      className={cn(
        "inline-flex items-center justify-center rounded-full px-4 py-1.5 text-xs font-semibold transition-all cursor-pointer",
        active
          ? "bg-slate-950 text-white shadow-sm dark:bg-white dark:text-slate-950"
          : "text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white",
        className
      )}
      {...props}
    />
  );
}
