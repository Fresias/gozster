import type { ActividadPlanOpcion } from "@/lib/planes";

/** Textos de la pantalla Cobros: fuera de `planes.ts` para no viajar en el chunk inicial de /studio. */

export const AVISO_VIGENCIA_FUTURA =
  "Los aumentos o cambios de precio solo aplican a partir de la fecha de vigencia futura. No alteran pagos ya cobrados ni cuotas vencidas.";

export function formatearDuracionPlan(duracionMeses: number): string {
  switch (duracionMeses) {
    case 1:
      return "Mensual (1 mes)";
    case 3:
      return "Trimestral (3 meses)";
    case 6:
      return "Semestral (6 meses)";
    case 12:
      return "Anual (12 meses)";
    default:
      return `${duracionMeses} meses`;
  }
}

export function formatearActividadPlan(actividad?: ActividadPlanOpcion): string {
  switch (actividad) {
    case "FUNCIONAL":
      return "Funcional";
    case "BOXEO":
      return "Boxeo";
    case "RUTINAS":
      return "Rutinas Online";
    case "FUNCIONAL_BOXEO":
      return "Funcional + Boxeo";
    default:
      return "General";
  }
}
