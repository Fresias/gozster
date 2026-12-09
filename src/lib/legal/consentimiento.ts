/**
 * Versión vigente del texto de `docs/legal/consentimiento-datos.md` (GOZS-1117, Ley 25.326).
 * Subirla obliga a todo alumno a aceptar de nuevo.
 */
export const CONSENT_VERSION = "2026-12-v1";

export interface ConsentimientoLocal {
  version: string | null;
  aceptaTratamiento: boolean;
  aceptaDatosSalud: boolean;
}

/** Hay consentimiento vigente si aceptó el tratamiento para la versión actual del texto. */
export function esConsentimientoVigente(c: ConsentimientoLocal): boolean {
  return c.version === CONSENT_VERSION && c.aceptaTratamiento;
}

/** Los datos de salud solo se tratan si aceptó tratamiento y datos de salud para la versión actual. */
export function aceptaDatosSaludVigente(c: ConsentimientoLocal): boolean {
  return esConsentimientoVigente(c) && c.aceptaDatosSalud;
}
