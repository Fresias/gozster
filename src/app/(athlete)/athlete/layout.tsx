import * as React from "react";
import localFont from "next/font/local";
import { AthleteShell } from "@/components/athlete/athlete-shell";
import { AthleteSessionNavigator } from "@/components/athlete/athlete-session-navigator";
import { FondoGenerativo } from "@/components/athlete/fondo-generativo";
import { OnboardingAlumno } from "@/components/athlete/onboarding-alumno";
import { ConsentimientoDatosGate } from "@/components/athlete/consentimiento-datos-gate";
import { CuestionarioInicialGate } from "@/components/athlete/cuestionario-inicial-gate";
import { AthleteSwShell } from "@/components/athlete/athlete-sw-shell";
import "./athlete-v7.css";

const archivo = localFont({
  src: "./fonts/archivo-latin.woff2",
  weight: "100 900",
  variable: "--a-f-display",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

const geist = localFont({
  src: "./fonts/geist-latin.woff2",
  weight: "100 900",
  variable: "--a-f-sans",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin.woff2",
  weight: "600 700",
  variable: "--a-f-mono",
  display: "swap",
});

export default function AthleteAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div
      className={`theme-athlete ${archivo.variable} ${geist.variable} ${geistMono.variable}`}
      data-v7=""
      data-motion="base"
      style={{ isolation: "isolate" }}
    >
      <FondoGenerativo />
      {/* Consentimiento Ley 25.326 (GOZS-1118) antes del onboarding (GOZS-145) y para alumnos existentes.
          Después, el cuestionario inicial si el coach lo pidió en el alta (GOZS-1495). */}
      <ConsentimientoDatosGate>
        <OnboardingAlumno />
        <CuestionarioInicialGate />
      </ConsentimientoDatosGate>
      <AthleteSessionNavigator />
      <AthleteSwShell />
      <AthleteShell>{children}</AthleteShell>
    </div>
  );
}
