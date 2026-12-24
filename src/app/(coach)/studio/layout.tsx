import * as React from "react";
import localFont from "next/font/local";
import { StudioShell } from "@/components/coach/studio-shell";
import { StudioLocalFirstProvider } from "@/components/coach/studio-local-first-provider";
import { StudioSwShell } from "@/components/coach/studio-sw-shell";
import { SCRIPT_CLIC_TEMPRANO } from "@/components/coach/glass/clic-temprano";
import { VIDRIO_POR_ENTORNO } from "@/components/coach/glass/interruptor";
import { SCRIPT_PREPINTADO_STUDIO } from "@/lib/studio-prepintado";
import "./studio-v3.css";
import { SUFIJO_PESTANA_STUDIO } from "@/lib/secciones-studio";

export const metadata = {
  title: { template: `%s | ${SUFIJO_PESTANA_STUDIO}`, default: SUFIJO_PESTANA_STUDIO },
};

/**
 * ADR-007 T06 (GOZS-1544): sella el armazón de `/studio/**` como estático en Next.js 16.5.
 * 0 llamadas a Supabase en SSR del layout; los datos del coach hidratan en cliente desde
 * `gozs-studio-snapshot-v1` (< 80 ms) y revalidan en background vía `sync_studio`.
 */
export const ensureStatic = "shell";

// Las mismas tres fuentes locales que usa athlete (no se mueven ni se duplican).
const archivo = localFont({
  src: "../../(athlete)/athlete/fonts/archivo-latin.woff2",
  weight: "100 900",
  variable: "--s-f-display",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

const geist = localFont({
  src: "../../(athlete)/athlete/fonts/geist-latin.woff2",
  weight: "100 900",
  variable: "--s-f-sans",
  display: "swap",
});

const geistMono = localFont({
  src: "../../(athlete)/athlete/fonts/geist-mono-latin.woff2",
  weight: "100 900",
  variable: "--s-f-mono",
  display: "swap",
});

/**
 * GOZS-1596: la marca de Studio en <html> (13-transiciones-vista.css) desde el HTML. `StudioShell` la pone al
 * hidratar, pero la sección que llega por streaming (Ranking) se revela antes, con su propia transición de
 * vista: sin la marca se veía el fundido del navegador, también con «reducir movimiento».
 */
const SCRIPT_MARCA_STUDIO = 'document.documentElement.setAttribute("data-studio-v3","");';

export default function CoachStudioLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div
      className={`theme-studio ${archivo.variable} ${geist.variable} ${geistMono.variable}`}
      data-motion="base"
      data-v3=""
      data-glass={VIDRIO_POR_ENTORNO ? "on" : "off"}
    >
      {/* GOZS-1554: el proveedor va por encima del armazón. Adentro quedaba bajo el `key={pathname}` de
          `<main>` y se remontaba en cada cambio de sección: perdía los datos, releía la Cache API y
          volvía a pedir `sync_studio`. */}
      <StudioLocalFirstProvider>
        <StudioShell isLiveMode>{children}</StudioShell>
      </StudioLocalFirstProvider>
      {/* GOZS-1560 (T10b): corre al parsear el HTML, antes del JS: pinta en `#gozs-prepintado` la
          última vista del Inicio de esta cuenta (si la cookie y el día coinciden). */}
      <script dangerouslySetInnerHTML={{ __html: SCRIPT_MARCA_STUDIO + SCRIPT_PREPINTADO_STUDIO + (VIDRIO_POR_ENTORNO ? SCRIPT_CLIC_TEMPRANO : "") }} />
      <StudioSwShell />
    </div>
  );
}
