import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { esSensacionSparring } from "@/lib/sparring";
import { toOutcome, type OfflineSyncEvent, type SendOutcome } from "@/store/use-offline-queue";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GOZS-1705: reenvía un sparring que quedó en la cola offline (`SPARRING_BOX`). Upsert por reserva:
 * reenviarlo no duplica. Vive aparte de `use-offline-queue.ts` y la cola lo carga con `import()`
 * para no sumar al JS inicial de Studio (ADR-007).
 */
export async function enviarSparringPendiente(ev: OfflineSyncEvent): Promise<SendOutcome> {
  const { reservaId, alumnoId, fecha, rounds, sensacion } = ev.payload;
  if (
    typeof reservaId !== "string" || !UUID.test(reservaId) ||
    typeof alumnoId !== "string" || !UUID.test(alumnoId) ||
    typeof fecha !== "string" || !Number.isInteger(rounds) || !esSensacionSparring(sensacion)
  ) {
    return { status: "rejected", motivo: "invalid_payload", tabla: "sparring_box" };
  }
  const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
  if (!supabase) return { status: "retry" };
  const { error } = await supabase
    .from("sparring_box")
    .upsert(
      { reserva_id: reservaId, alumno_id: alumnoId, fecha, rounds: rounds as number, sensacion },
      { onConflict: "reserva_id" },
    );
  return toOutcome(error, "sparring_box");
}
