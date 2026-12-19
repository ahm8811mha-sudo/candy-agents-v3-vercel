"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

export type OrvantaTheme = "light" | "dark";

const STORAGE_KEY = "orvanta-theme";
const EVENT_NAME = "orvanta-theme-change";

function readTheme(): OrvantaTheme {
  if (typeof document === "undefined") return "light";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || document.documentElement.classList.contains("dark")) return "dark";
  return "light";
}

export function applyOrvantaTheme(next: OrvantaTheme) {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  el.setAttribute("data-theme", next);
  el.classList.toggle("dark", next === "dark");
  el.style.colorScheme = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // ignore storage errors in private mode
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: next }));
}

export default function ThemeToggle({
  className,
  compact = false,
  lang = "ar",
}: {
  className?: string;
  compact?: boolean;
  lang?: "ar" | "en";
}) {
  const [theme, setTheme] = useState<OrvantaTheme>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setTheme(readTheme());
    setMounted(true);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<OrvantaTheme>).detail;
      setTheme(detail === "dark" ? "dark" : readTheme());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const val = e.newValue === "dark" ? "dark" : "light";
        applyOrvantaTheme(val);
        setTheme(val);
      }
    };
    window.addEventListener(EVENT_NAME, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const isDark = mounted ? theme === "dark" : false;
  const toggle = () => {
    const next: OrvantaTheme = isDark ? "light" : "dark";
    applyOrvantaTheme(next);
    setTheme(next);
  };

  const label = lang === "en"
    ? isDark ? "Dark" : "Light"
    : isDark ? "داكن" : "مضيء";

  const ariaLabel = lang === "en"
    ? isDark ? "Switch to Spatial Light theme" : "Switch to VisionOS Dark theme"
    : isDark ? "التبديل إلى الوضع الزجاجي المضيء" : "التبديل إلى الوضع الزجاجي الداكن";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={ariaLabel}
      aria-pressed={isDark}
      data-testid="orvanta-theme-toggle"
      className={cn(
        "inline-flex items-center gap-2 rounded-full border transition-all duration-200 cursor-pointer select-none",
        "border-slate-300/80 bg-white/80 text-slate-800 shadow-sm hover:bg-white",
        "dark:border-white/20 dark:bg-white/10 dark:text-slate-100 dark:hover:bg-white/15 backdrop-blur-xl",
        compact ? "h-9 px-3 text-xs font-semibold" : "h-9 px-3.5 text-xs font-semibold",
        className
      )}
    >
      <span
        className={cn(
          "flex h-5 w-5 items-center justify-center rounded-full transition-colors",
          isDark
            ? "bg-cyan-400/20 text-cyan-300"
            : "bg-amber-400/20 text-amber-600"
        )}
      >
        {isDark ? <Moon size={12} aria-hidden /> : <Sun size={12} aria-hidden />}
      </span>
      {!compact ? <span>{label}</span> : null}
    </button>
  );
}
