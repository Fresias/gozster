import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database, PlanMembresia } from "@/types/database.types";
import type { ActividadPlanOpcion } from "@/lib/planes";
import { inferirActividadPlan } from "@/store/use-cobros-store";

/**
 * GOZS-1584: escrituras de `planes_membresia` en modo real. Vive fuera del store y se importa
 * on demand (solo al guardar un plan) para no sumar peso al chunk inicial de /studio (GOZS-1585).
 */

type PlanInsert = Database["public"]["Tables"]["planes_membresia"]["Insert"];
type PlanUpdate = Database["public"]["Tables"]["planes_membresia"]["Update"];

const ETIQUETA_ACTIVIDAD_PLAN: Record<ActividadPlanOpcion, string> = {
  FUNCIONAL: "Funcional",
  BOXEO: "Boxeo",
  RUTINAS: "Rutinas",
  FUNCIONAL_BOXEO: "Funcional + Boxeo",
};

/**
 * GOZS-1584: como la actividad se deduce del nombre, el nombre guardado tiene que nombrarla.
 * Si el elegido no la deduce (p. ej. "x2" para Boxeo), se antepone la actividad: "Boxeo x2".
 */
export function nombrePlanConActividad(
  nombre: string,
  actividad: ActividadPlanOpcion,
  cantidadActividades: number,
): string {
  const limpio = nombre.trim();
  if (inferirActividadPlan({ nombre: limpio, cantidad_actividades: cantidadActividades }) === actividad) {
    return limpio;
  }
  return `${ETIQUETA_ACTIVIDAD_PLAN[actividad]} ${limpio}`.trim();
}

const cliente = async () => supabaseSiCargado() ?? (await obtenerSupabase());

/** Inserta el plan y devuelve la fila guardada; lanza con el detalle si la base lo rechaza. */
export async function insertarPlanMembresia(plan: PlanInsert): Promise<PlanMembresia> {
  const { data, error } = await (await cliente()).from("planes_membresia").insert(plan).select("*").single();
  if (error || !data) throw new Error(error?.message ?? "la base no devolvió el plan");
  return data as PlanMembresia;
}

/**
 * Actualiza el plan. Si cambia el precio, lo agrega al historial append-only
 * (`planes_membresia_precios`, vigencia futura) antes de tocar `planes_membresia`.
 */
export async function actualizarPlanMembresia(
  planId: string,
  cambios: PlanUpdate,
  nuevoPrecio: { precio: number; vigente_desde: string } | null,
): Promise<void> {
  const supabase = await cliente();
  if (nuevoPrecio) {
    const { error } = await supabase
      .from("planes_membresia_precios")
      .insert({ plan_membresia_id: planId, ...nuevoPrecio });
    if (error) throw new Error(error.message);
  }
  const { error } = await supabase.from("planes_membresia").update(cambios).eq("id", planId);
  if (error) throw new Error(error.message);
}

/** Un precio del historial que todavía no rige. */
export interface PrecioProgramado {
  /** Vacío en modo demo: no hay fila en la base. */
  id: string;
  plan_membresia_id: string;
  precio: number;
  vigente_desde: string;
}

/** Precios con fecha posterior a `hoy` (día de Argentina, `YYYY-MM-DD`), del más cercano al más lejano. */
export async function leerPreciosProgramados(hoy: string): Promise<PrecioProgramado[]> {
  const { data, error } = await (await cliente())
    .from("planes_membresia_precios")
    .select("id, plan_membresia_id, precio, vigente_desde")
    .gt("vigente_desde", hoy)
    .order("vigente_desde");
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({ ...p, precio: Number(p.precio) }));
}

/** Saca un precio que todavía no rige. Lanza el error de la base tal cual: su código dice si es de negocio. */
export async function cancelarPrecioProgramado(precioId: string): Promise<void> {
  const { error } = await (await cliente()).rpc("cancelar_precio_programado", { p_precio_id: precioId });
  // Sin la migración 20261231245000 la base todavía no sabe cancelar.
  if (error?.code === "PGRST202") {
    throw new Error("Todavía no se puede cancelar un precio desde acá. Avisale a quien administra GOZSter.");
  }
  if (error) throw error;
}

/** Un cambio proporcional: `arancel × lista_despues ÷ lista_antes` da `exacto` y, redondeado, `queda`. */
export interface CuentaArancel {
  arancel: number;
  lista_antes: number;
  lista_despues: number;
  exacto: number;
  queda: number;
}

/** Qué pasa con quienes ya tienen el plan si cambia su precio (`impacto_precio_plan`). */
export interface ImpactoPrecioPlan {
  cambian: number;
  de_otros: number;
  especiales_de_otros: number;
  /** Alumnos propios que hoy pagan algo distinto al precio del plan. Sin `calculado`, su arancel no cambia. */
  especiales: Array<{
    alumno: string;
    arancel: number | null;
    nuevo: number | null;
    calculado: boolean;
    /** Vacía si no hubo cuenta: beca de $0 o sin precio anterior. */
    cuenta: CuentaArancel[];
  }>;
  /** En pausa o de baja: no pagan ahora; si vuelven, es al precio de ese momento. */
  inactivos: number;
}

/** `null` si la base todavía no aplica los precios sola (sin la migración 20261231242000). */
export async function leerImpactoPrecioPlan(planId: string, precio: number, desde: string): Promise<ImpactoPrecioPlan | null> {
  const { data, error } = await (await cliente()).rpc("impacto_precio_plan", {
    p_plan_id: planId,
    p_precio: precio,
    p_desde: desde,
  });
  if (error?.code === "PGRST202") return null;
  if (error || !data) throw new Error(error?.message ?? "sin respuesta");
  return data as unknown as ImpactoPrecioPlan;
}
