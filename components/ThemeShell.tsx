"use client";

import type { ReactNode } from "react";

/**
 * Unified Orvanta wrapper. Theme mode ("light" | "dark") lives on
 * document.documentElement[data-theme] and .dark so Spatial Light &
 * VisionOS Dark apply seamlessly across public and office surfaces.
 */
export default function ThemeShell({ children }: { children: ReactNode }) {
  return (
    <div data-brand="orvanta" className="app-shell">
      <div className="app-view">
        {children}
      </div>
    </div>
  );
}
