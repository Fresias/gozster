// ============================================================================
// GOZSter: CORS compartido de las Edge Functions de alumnos (GOZS-1086, Refs #816)
// Allowlist EXACTA de orígenes, sin comodines. Sin imports: la usan index.ts
// (Deno) y los tests de Vitest (Node).
// ============================================================================

export const ORIGEN_PRODUCCION = "https://gozster.vercel.app";

/**
 * Orígenes permitidos: GOZSTER_ALLOWED_ORIGINS (lista separada por comas) o, si
 * no hay ninguno válido, GOZSTER_ALLOWED_ORIGIN (singular) o el de producción.
 * Las entradas con "*" se descartan: nunca hay comodines.
 */
export function parsearOrigenesPermitidos(plural?: string | null, singular?: string | null): string[] {
  const limpiar = (valor?: string | null) =>
    (valor ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter((o) => o !== "" && !o.includes("*"));
  const lista = limpiar(plural);
  if (lista.length > 0) return lista;
  const uno = limpiar(singular);
  return [uno[0] ?? ORIGEN_PRODUCCION];
}

/**
 * Headers CORS para un request: eco del Origin si está en la lista exacta; si no,
 * el primer origen permitido (nunca refleja el no autorizado). Siempre Vary: Origin.
 */
export function corsHeaders(req: Request, permitidos: readonly string[]): Record<string, string> {
  const origen = req.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origen && permitidos.includes(origen) ? origen : (permitidos[0] ?? ORIGEN_PRODUCCION),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}
