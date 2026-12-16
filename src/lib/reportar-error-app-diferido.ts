import type { reportarErrorApp as ReportarErrorApp } from "@/lib/reportar-error-app";

/**
 * ADR-007 T07 (GOZS-1545): los límites de error y la cola offline reportan a `errores_app` solo
 * cuando algo falla; el reportero (y el cliente de Supabase que usa) baja recién ahí, fuera del
 * JS inicial. Misma firma y mismo resultado que `reportarErrorApp`.
 */
export function reportarErrorAppDiferido(
  ...args: Parameters<typeof ReportarErrorApp>
): ReturnType<typeof ReportarErrorApp> {
  return import("@/lib/reportar-error-app").then(
    (m) => m.reportarErrorApp(...args),
    () => false,
  );
}
