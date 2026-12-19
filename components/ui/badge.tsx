import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
  {
    variants: {
      variant: {
        default: "bg-slate-900/10 text-slate-800 dark:bg-white/10 dark:text-slate-100",
        blue: "bg-blue-500/12 text-blue-700 border border-blue-500/20 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/25",
        emerald: "bg-emerald-500/12 text-emerald-700 border border-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/25",
        amber: "bg-amber-500/15 text-amber-800 border border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/25",
        rose: "bg-rose-500/12 text-rose-700 border border-rose-500/20 dark:bg-rose-400/15 dark:text-rose-300 dark:border-rose-400/25",
        glass: "border border-white/80 bg-white/75 text-slate-700 backdrop-blur-md dark:border-white/15 dark:bg-white/10 dark:text-slate-200",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
