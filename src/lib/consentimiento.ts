/** Versión vigente del texto de `docs/legal/consentimiento-datos.md` (GOZS-1117, Ley 25.326). */
export const CONSENT_VERSION = "2026-12-v1";

/** Fila mínima de `consentimientos_datos` que el gate necesita para decidir. */
export interface ConsentimientoFila {
  version: string;
  acepta_tratamiento: boolean;
  acepta_datos_salud: boolean;
  aceptado_at: string;
  revocado_at: string | null;
}

/** Devuelve la fila vigente para `version` (la más reciente, no revocada, con tratamiento aceptado). */
export function filaVigente(
  filas: readonly ConsentimientoFila[],
  version: string = CONSENT_VERSION,
): ConsentimientoFila | null {
  const vigentes = filas
    .filter((f) => f.version === version && f.acepta_tratamiento && !f.revocado_at)
    .sort((a, b) => Date.parse(b.aceptado_at) - Date.parse(a.aceptado_at));
  return vigentes[0] ?? null;
}
