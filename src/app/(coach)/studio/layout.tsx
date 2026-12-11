import * as React from "react";
import localFont from "next/font/local";
import { StudioShell } from "@/components/coach/studio-shell";
import { StudioDatos } from "@/components/coach/studio-datos-servidor";
import { VIDRIO_POR_ENTORNO } from "@/components/coach/glass/interruptor";
import "./studio-v3.css";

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
      <StudioShell isLiveMode>
        {/* GOZS-1299: el dataset se pide una vez; el layout no lo espera (lo esperan las secciones que lo usan). */}
        <StudioDatos>{children}</StudioDatos>
      </StudioShell>
    </div>
  );
}
