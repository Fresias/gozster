import type { Perfil } from "@/types/database.types";
import { estaDeBaja } from "@/lib/baja-alumno";
import { superaDiasSinEntrenar } from "@/lib/sin-entrenar";
import type { AlumnoVista, ConteoDirectorio, FiltroDirectorio } from "@/services/vista-alumnos-service";

/**
 * GOZS-1502 · Gestión de alumnos (`/studio/alumnos`). Los filtros viajan en la URL para que «Volver»
 * desde la ficha (GOZS-1490) traiga el listado con los mismos filtros.
 */

/** Días sin entrenar a partir de los cuales un alumno cuenta como inactivo (mismo umbral que «sin entrenar»). */
export const DIAS_INACTIVO = 7;
const DIA_MS = 86_400_000;

/**
 * Lo repite `vista_alumnos` (pestaña `inactivos`): no dado de baja y membresía no activa o sin entrenar
 * 7+ días contados desde max(última sesión, alta) (GOZS-1570).
 */
export function esAlumnoInactivo(
  alumno: Pick<Perfil, "estado_cuenta" | "estado_membresia" | "ultimo_entreno_at"> & { created_at?: string | null },
  ahora: number = Date.now(),
): boolean {
  if (estaDeBaja(alumno)) return false;
  if (alumno.estado_membresia !== "ACTIVA") return true;
  return superaDiasSinEntrenar(alumno, ahora);
}

/** Días enteros desde el último entrenamiento; null si nunca entrenó. */
export function diasSinEntrenar(ultimoEntrenoAt: string | null | undefined, ahora: number = Date.now()): number | null {
  if (!ultimoEntrenoAt) return null;
  const t = Date.parse(ultimoEntrenoAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((ahora - t) / DIA_MS));
}

/**
 * «Por vencer» no tiene filtro propio en la base: `cuota: "pendiente"` trae las que están por vencer y las
 * vencidas. Se pide esa lista y acá se dejan solo las primeras; la cuenta sale de los mismos contadores.
 */
export const filasPorVencer = (filas: AlumnoVista[]): AlumnoVista[] => filas.filter((f) => f.cuota === "PENDIENTE");

/** Sin `debe` (semillas viejas) no se puede separar: no hay cuenta. */
export function cuentaPorVencer(conteo: ConteoDirectorio | null | undefined): number | undefined {
  return conteo?.debe === undefined ? undefined : Math.max(0, conteo.pendiente - conteo.debe);
}

export type EstadoGestion = "activos" | "inactivos" | "bajas";
export type PagoGestion = "al_dia" | "pendiente" | "debe";
export type ModalidadGestion = "FUNCIONAL" | "BOXEO" | "RUTINAS";

export interface FiltroGestion {
  estado: EstadoGestion;
  pago: PagoGestion | null;
  modalidad: ModalidadGestion | null;
  q: string;
}

const ESTADOS: readonly EstadoGestion[] = ["activos", "inactivos", "bajas"];
const PAGOS: readonly PagoGestion[] = ["al_dia", "pendiente", "debe"];
const MODALIDADES: readonly ModalidadGestion[] = ["FUNCIONAL", "BOXEO", "RUTINAS"];

const uno = <T extends string>(lista: readonly T[], valor: string | null | undefined): T | null =>
  valor && (lista as readonly string[]).includes(valor) ? (valor as T) : null;

/** Filtro desde la URL; un valor desconocido se descarta (vuelve al default). */
export function leerFiltroGestion(params: Pick<URLSearchParams, "get">): FiltroGestion {
  return {
    estado: uno(ESTADOS, params.get("estado")) ?? "activos",
    pago: uno(PAGOS, params.get("pago")),
    modalidad: uno(MODALIDADES, params.get("modalidad")),
    q: (params.get("q") ?? "").trim(),
  };
}

/** Query string del filtro, sin claves por defecto (`/studio/alumnos` a secas = Activos sin filtros). */
export function queryFiltroGestion(filtro: FiltroGestion): string {
  const p = new URLSearchParams();
  if (filtro.estado !== "activos") p.set("estado", filtro.estado);
  if (filtro.pago) p.set("pago", filtro.pago);
  if (filtro.modalidad) p.set("modalidad", filtro.modalidad);
  const q = filtro.q.trim();
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Filtro de la RPC `vista_alumnos` / `contar_alumnos`. */
export function filtroDirectorioDeGestion(filtro: FiltroGestion): FiltroDirectorio {
  return {
    pestana: filtro.estado === "bajas" ? "baja" : filtro.estado,
    cuota: filtro.pago,
    actividad: filtro.modalidad,
    q: filtro.q,
  };
}
