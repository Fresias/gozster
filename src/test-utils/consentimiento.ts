import { useAthleteStore } from "@/store/use-athlete-store";
import { CONSENT_VERSION } from "@/lib/consentimiento";

/**
 * Precondición de specs de molestias (GOZS-1117): el alumno aceptó tratamiento y datos de salud.
 * Sin esto, la hoja "Tengo una molestia" y `reportarMolestia` no registran nada.
 */
export function conConsentimientoSalud() {
  useAthleteStore.setState({
    consentimientoDatos: {
      id: "00000000-0000-4000-8000-00000000c0a5",
      version: CONSENT_VERSION,
      aceptaTratamiento: true,
      aceptaDatosSalud: true,
      aceptadoAt: "2026-12-01T12:00:00.000Z",
      userAgent: null,
    },
    consentimientoPendiente: null,
  });
}
