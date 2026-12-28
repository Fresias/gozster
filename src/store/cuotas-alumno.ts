import { fechaCorta } from "@/lib/fechas-ar";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { fetchFichaAlumnoComercialLazy, type FichaAlumnoComercialLazy } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { Contratacion } from "@/types/database.types";

// Aparte de `use-coach-studio`: baja con la ficha y no suma al JS inicial de Studio.

/**
 * Relee de la base las cuotas, contrataciones y estado de un alumno y los deja en los stores (sin volcado
 * masivo). Si alguna lectura falló devuelve `null` y no toca nada: una lista vacía por error no es «no debe nada».
 */
export async function releerCuotasAlumno(
  alumnoId: string,
  /** La que acaba de devolver la RPC: manda sobre la lectura. */
  confirmada?: Contratacion,
): Promise<FichaAlumnoComercialLazy | null> {
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  const ficha = await fetchFichaAlumnoComercialLazy(alumnoId, supabase);
  if (!ficha || ficha.completa === false) return null;
  const contrataciones = ficha.contrataciones.map((c) => (c.id === confirmada?.id ? confirmada : c));
  const { alumnos } = useCoachStudioStore.getState();
  const alumno = alumnos.find((a) => a.id === alumnoId);
  useCobrosStore.getState().fusionarCobrosAlumno({
    alumnoId,
    cobros: ficha.cobros,
    contrataciones,
    perfiles: alumno ? [alumno] : [],
  });
  useCoachStudioStore.setState((prev) => ({
    contrataciones: [...prev.contrataciones.filter((c) => c.alumno_id !== alumnoId), ...contrataciones],
    ...(ficha.estadosAlumno
      ? { estadosAlumno: [...(prev.estadosAlumno ?? []).filter((e) => e.alumno_id !== alumnoId), ...ficha.estadosAlumno] }
      : {}),
  }));
  return ficha;
}

/** Antes de adelantar un período: que no quede una cuota impaga ni se haya movido el vencimiento que vio el coach. */
export async function revisarAntesDeRenovar(contratacion: Contratacion): Promise<void> {
  const ficha = await releerCuotasAlumno(contratacion.alumno_id);
  if (!ficha) throw new Error("No pudimos revisar las cuotas del alumno. Revisá tu conexión e intentá de nuevo.");
  const vencimientos = ficha.cobros.filter((c) => c.estado !== "PAGADO").map((c) => c.fecha_vencimiento);
  if (vencimientos.length > 0) {
    throw new Error(`Hay una cuota sin pagar que vence el ${fechaCorta(vencimientos.sort()[0])}. Se paga primero: revisá el monto y confirmá.`);
  }
  const enBase = ficha.contrataciones.find((c) => c.id === contratacion.id);
  if (enBase && enBase.fecha_fin.slice(0, 10) !== contratacion.fecha_fin.slice(0, 10)) {
    throw new Error(`El vencimiento ya pasó al ${fechaCorta(enBase.fecha_fin)}. Revisá el historial antes de registrar otro pago.`);
  }
}
