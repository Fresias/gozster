import type { PlanMembresiaConVigencia } from "@/lib/planes";
import type { CobroItem } from "@/store/use-cobros-store";
import type { Contratacion } from "@/types/database.types";

/**
 * Qué paga «Registrar pago» en la ficha:
 * - `CUOTA`: una cuota que ya existe y está impaga (`registrar_pago`, por su id);
 * - `RENOVACION`: el alumno no debe nada y se adelanta el período que vence en `fecha_fin`
 *   (`renovar_contratacion` crea esa cuota y la paga).
 */
export type PagoFicha =
  | { tipo: "CUOTA"; cuota: CobroItem; vence: string; monto: number; montoLista?: number; concepto: string; dia: number }
  | {
      tipo: "RENOVACION";
      contratacion: Contratacion;
      vence: string;
      monto: number;
      montoLista?: number;
      concepto: string | null;
      dia: number;
    };

const porVencimiento = (a: { fechaVencimiento: string }, b: { fechaVencimiento: string }) =>
  a.fechaVencimiento.localeCompare(b.fechaVencimiento);

/** Cuotas sin pagar, de la más vieja a la más nueva. */
export function cuotasImpagas(cobros: readonly CobroItem[]): CobroItem[] {
  return cobros.filter((c) => c.estado !== "PAGADO").sort(porVencimiento);
}

/** La cuota impaga más vieja del alumno, de cualquiera de sus actividades; si no debe nada, la renovación que vence antes. */
export function elegirPagoFicha(
  cobros: readonly CobroItem[],
  contrataciones: readonly Contratacion[],
  planes: readonly PlanMembresiaConVigencia[],
): PagoFicha | null {
  const cuota = cuotasImpagas(cobros)[0];
  if (cuota) {
    return {
      tipo: "CUOTA",
      cuota,
      vence: cuota.fechaVencimiento.slice(0, 10),
      monto: cuota.monto,
      montoLista: cuota.montoLista,
      concepto: cuota.servicioNombre,
      dia: cuota.diaVencimiento,
    };
  }
  const activas = contrataciones.filter((c) => c.estado !== "EN_PAUSA");
  const contratacion = [...(activas.length > 0 ? activas : contrataciones)].sort((a, b) =>
    a.fecha_fin.localeCompare(b.fecha_fin),
  )[0];
  if (!contratacion) return null;
  const ultima = cobros.filter((c) => c.contratacionId === contratacion.id).sort(porVencimiento).at(-1);
  const plan = planes.find((p) => p.id === contratacion.plan_membresia_id);
  const pactado = contratacion.precio_pactado == null ? undefined : Number(contratacion.precio_pactado);
  return {
    tipo: "RENOVACION",
    contratacion,
    vence: contratacion.fecha_fin.slice(0, 10),
    monto: pactado ?? ultima?.montoLista ?? ultima?.monto ?? plan?.precio ?? 0,
    montoLista: pactado,
    concepto: ultima?.servicioNombre ?? plan?.nombre ?? null,
    dia: contratacion.dia_vencimiento,
  };
}
