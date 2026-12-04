"use client";

import * as React from "react";
import { useTheme } from "@/components/ui/theme-toggle";
import { Moon, Sun } from "@/components/athlete/icons";

export const ATHLETE_THEME_COLOR_LIGHT = "#FAFAFA";
export const ATHLETE_THEME_COLOR_DARK = "#09090B";

/** Sincroniza `<meta name="theme-color">` con el tema activo de Athlete App (GOZS-1105). */
export function syncThemeColorMeta(isDark: boolean, doc: Document = document): void {
  const color = isDark ? ATHLETE_THEME_COLOR_DARK : ATHLETE_THEME_COLOR_LIGHT;
  const metas = doc.querySelectorAll('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas.forEach((meta) => meta.setAttribute("content", color));
    return;
  }
  const meta = doc.createElement("meta");
  meta.setAttribute("name", "theme-color");
  meta.setAttribute("content", color);
  doc.head.appendChild(meta);
}

/**
 * Botón táctil de cambio de tema para Athlete App v7.
 * Reutiliza `useTheme()` de `@/components/ui/theme-toggle` sin modificar componentes compartidos.
 */
export function AthleteThemeButton() {
  const { theme, toggleTheme, mounted } = useTheme();
  const isDark = mounted ? theme === "dark" : true;

  React.useEffect(() => {
    if (!mounted) return;
    syncThemeColorMeta(isDark);
  }, [mounted, isDark]);

  return (
    <button
      type="button"
      onClick={toggleTheme}
      data-testid="theme-toggle"
      data-theme={isDark ? "dark" : "light"}
      aria-label={isDark ? "Usar tema claro" : "Usar tema oscuro"}
      className="a-icon-btn"
    >
      {isDark ? (
        <Moon width={18} height={18} className="a-i" />
      ) : (
        <Sun width={18} height={18} className="a-i" />
      )}
    </button>
  );
}
