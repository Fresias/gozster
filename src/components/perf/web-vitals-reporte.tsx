"use client";

import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/env";
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { crearReporteWebVitals, type MetricaVitals } from "@/lib/web-vitals-reporte";

// GOZS-1436 (T-03): LCP, INP, TTFB y CLS de usuarios reales a `web_vitals` (muestreo 100 %).
// Va directo a PostgREST (cross-origin POST): el service worker solo atiende GET del mismo origen,
// así que no lo intercepta. El cliente de Supabase se crea recién con la primera métrica de Studio
// o Athlete; en las páginas públicas no se toca.
const reporte = crearReporteWebVitals({
  fetch: (...args) => fetch(...args),
  supabaseUrl: SUPABASE_URL,
  anonKey: SUPABASE_ANON_KEY,
  buildSha: process.env.NEXT_PUBLIC_GIT_COMMIT_SHA ?? "",
  obtenerToken: async () => (await (await obtenerClienteNavegador()).auth.getSession()).data.session?.access_token ?? null,
  estaOnline: () => navigator.onLine !== false,
});

function alReportar(metrica: MetricaVitals) {
  void reporte.registrar(metrica, window.location.href);
}

export function WebVitalsReporte() {
  useReportWebVitals(alReportar);

  useEffect(() => {
    const alOcultar = () => {
      if (document.visibilityState === "hidden") reporte.enviar();
    };
    document.addEventListener("visibilitychange", alOcultar);
    window.addEventListener("pagehide", reporte.enviar);
    return () => {
      document.removeEventListener("visibilitychange", alOcultar);
      window.removeEventListener("pagehide", reporte.enviar);
    };
  }, []);

  return null;
}
