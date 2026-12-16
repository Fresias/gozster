"use client";

import dynamic from "next/dynamic";

/**
 * ADR-007 T07 (GOZS-1545): el reporte de Web Vitals (y la librería `web-vitals`, ~10 KB) baja
 * después de hidratar, fuera del JS inicial. Sus observadores son `buffered`: LCP, CLS, FCP y TTFB
 * del arranque se miden igual aunque se registren unos milisegundos más tarde.
 */
export const WebVitalsDiferido = dynamic(
  () => import("@/components/perf/web-vitals-reporte").then((m) => m.WebVitalsReporte),
  { ssr: false, loading: () => null },
);
