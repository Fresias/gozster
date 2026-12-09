/**
 * Consentimiento expreso para el tratamiento de datos (GOZS-1117, Ley 25.326 arts. 6, 7 y 12).
 *
 * Cambiar `CONSENT_VERSION` obliga a todos los alumnos a aceptar de nuevo: el gate de la
 * Athlete App solo da por vigente un registro de la versión actual.
 */
export const CONSENT_VERSION = "2026-12-v1";

/** Ruta pública con el texto completo (fuera del matcher del middleware de auth). */
export const RUTA_PRIVACIDAD = "/legal/privacidad";

export interface RegistroConsentimiento {
  /** UUID generado en el cliente: hace idempotente el reintento offline. */
  id: string;
  version: string;
  aceptaTratamiento: boolean;
  aceptaDatosSalud: boolean;
  /** Momento real de la aceptación (se conserva al sincronizar tras estar offline). */
  aceptadoAt: string;
  userAgent: string | null;
}

export interface FilaConsentimiento {
  id: string;
  version: string;
  acepta_tratamiento: boolean;
  acepta_datos_salud: boolean;
  aceptado_at: string;
  user_agent: string | null;
  revocado_at: string | null;
}

/** Un registro habilita la app solo si es de la versión vigente y acepta el tratamiento. */
export function consentimientoVigente(
  registro: Pick<RegistroConsentimiento, "version" | "aceptaTratamiento"> | null | undefined,
  version: string = CONSENT_VERSION,
): boolean {
  return Boolean(registro && registro.version === version && registro.aceptaTratamiento);
}

/** Los datos de salud (molestias) solo se registran con consentimiento vigente que los incluya. */
export function puedeRegistrarDatosSalud(
  registro: Pick<RegistroConsentimiento, "version" | "aceptaTratamiento" | "aceptaDatosSalud"> | null | undefined,
): boolean {
  return consentimientoVigente(registro) && Boolean(registro?.aceptaDatosSalud);
}

/** Fila del servidor → registro local. Una fila revocada no habilita nada. */
export function registroDesdeFila(fila: FilaConsentimiento | null | undefined): RegistroConsentimiento | null {
  if (!fila || fila.revocado_at) return null;
  return {
    id: fila.id,
    version: fila.version,
    aceptaTratamiento: fila.acepta_tratamiento,
    aceptaDatosSalud: fila.acepta_datos_salud,
    aceptadoAt: fila.aceptado_at,
    userAgent: fila.user_agent,
  };
}

export function filaDesdeRegistro(registro: RegistroConsentimiento, userId: string) {
  return {
    id: registro.id,
    user_id: userId,
    version: registro.version,
    acepta_tratamiento: registro.aceptaTratamiento,
    acepta_datos_salud: registro.aceptaDatosSalud,
    aceptado_at: registro.aceptadoAt,
    user_agent: registro.userAgent,
  };
}
