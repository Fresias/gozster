import { normalizarDias, normalizarHora, type DiasEntreno } from "@/lib/dias-entreno";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { useDiasEntrenoStore } from "@/store/use-dias-entreno-store";
import { toOutcome, type OfflineSyncEvent, type SendOutcome } from "@/store/use-offline-queue";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLA = "alumno_dias_entreno";
/** La tabla todavía no está desplegada: no se reintenta (frenaría el resto de la cola, series incluidas). */
const SIN_TABLA = new Set(["42P01", "PGRST205"]);

/**
 * Envía un guardado de días que quedó en la cola offline (`GUARDAR_DIAS_ENTRENO`).
 *
 * Idempotente: el evento lleva el estado entero (días y hora, o ninguno) y la fila es una por alumno,
 * así que reenviarlo deja lo mismo (upsert por `alumno_id`; sin días, borra la fila). La organización
 * la pone la base y la RLS solo deja escribir la fila propia.
 *
 * Vive aparte de `use-offline-queue.ts` y la cola lo carga con `import()`: Studio comparte esa cola y
 * no tiene por qué bajar esto (ADR-007).
 */
export async function enviarDiasEntrenoPendiente(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const { alumnoId, dias: diasCrudos, hora: horaCruda } = ev.payload;
  const dias = normalizarDias(diasCrudos);
  const quitar = Array.isArray(diasCrudos) && diasCrudos.length === 0;
  const hora = normalizarHora(horaCruda);
  const alumno = typeof alumnoId === "string" && UUID.test(alumnoId) ? alumnoId : null;
  const valor: DiasEntreno | null = !quitar && dias.length > 0 && hora ? { dias, hora } : null;
  const avisar = (resultado: "guardado" | "rechazado") => {
    if (alumno) useDiasEntrenoStore.getState().registrarEnvio(ev.id, alumno, valor, resultado);
  };

  if (!alumno || (!quitar && !valor)) {
    avisar("rechazado");
    return { status: "rejected", motivo: "invalid_payload", tabla: TABLA };
  }
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };

  const { error } = valor
    ? await supabase.from(TABLA).upsert({ alumno_id: alumno, dias: valor.dias, hora: valor.hora }, { onConflict: "alumno_id" })
    : await supabase.from(TABLA).delete().eq("alumno_id", alumno);

  if (error && SIN_TABLA.has(error.code ?? "")) {
    avisar("rechazado");
    return { status: "rejected", error, motivo: "no_desplegada", tabla: TABLA };
  }
  const salida = toOutcome(error, TABLA);
  if (salida.status === "ok") avisar("guardado");
  else if (salida.status === "rejected") avisar("rechazado");
  return salida;
}
