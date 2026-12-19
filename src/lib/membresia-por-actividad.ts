import type { Contratacion } from "@/types/database.types";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { vencimientoVisible, type CobroItem } from "@/store/use-cobros-store";

export interface MembresiaActividad {
  /** id de la contratación */
  id: string;
  /** FUNCIONAL | BOXEO | RUTINAS; si la contratación no tiene actividad, el id del plan o «PLAN». */
  actividad: string;
  nombre: string;
  /** Fecha ISO (YYYY-MM-DD…) del próximo vencimiento de esa suscripción, o null. */
  vencimientoIso: string | null;
}

const NOMBRE_ACTIVIDAD: Record<string, string> = {
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  RUTINAS: "Rutinas Online",
};

/**
 * GOZS-1586: una fila por suscripción (no hay combos). El vencimiento sale de la cuota de esa
 * contratación con la misma regla de Cobros (GOZS-1423): la cuota impaga más vieja y, si no debe
 * nada, la vigencia de la última pagada. Sin cuotas, la `fecha_fin` de la contratación.
 */
export function derivarMembresiaPorActividad(
  contrataciones: readonly Contratacion[],
  cobros: readonly CobroItem[],
  planes: readonly PlanMembresiaConVigencia[],
): MembresiaActividad[] {
  return contrataciones.map((c) => {
    const plan = c.plan_membresia_id ? planes.find((p) => p.id === c.plan_membresia_id) : undefined;
    const actividad =
      c.actividad ??
      (c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS" ? "RUTINAS" : null);
    const nombre = (actividad && NOMBRE_ACTIVIDAD[actividad]) || plan?.nombre || "Plan";

    const cuotas = cobros.filter((cb) => cb.contratacionId === c.id);
    const impaga = cuotas
      .filter((cb) => cb.estado !== "PAGADO" && cb.fechaVencimiento)
      .sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento))[0];
    const ultimaPagada = cuotas
      .filter((cb) => cb.estado === "PAGADO")
      .sort((a, b) => b.fechaVencimiento.localeCompare(a.fechaVencimiento))[0];
    const cuota = impaga ?? ultimaPagada;
    const vencimientoIso = (cuota ? vencimientoVisible(cuota) : null) || c.fecha_fin || null;

    return { id: c.id, actividad: actividad ?? c.plan_membresia_id ?? "PLAN", nombre, vencimientoIso };
  });
}
