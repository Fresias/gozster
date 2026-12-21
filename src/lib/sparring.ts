import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database, SparringBox } from "@/types/database.types";

/** GOZS-1705: sensación del sparring, escala 1..5. */
export type SensacionSparring = 1 | 2 | 3 | 4 | 5;

export const SENSACIONES_SPARRING: readonly SensacionSparring[] = [1, 2, 3, 4, 5];

export const ETIQUETA_SENSACION_SPARRING: Record<SensacionSparring, string> = {
  1: "Muy mal",
  2: "Mal",
  3: "Normal",
  4: "Bien",
  5: "Muy bien",
};

/** Mismo rango que el CHECK de `sparring_box.rounds`. */
export const MIN_ROUNDS_SPARRING = 1;
export const MAX_ROUNDS_SPARRING = 30;

export interface SparringRegistro {
  reserva_id: string;
  fecha: string;
  rounds: number;
  sensacion: SensacionSparring;
}

export type ValidacionSparring =
  | { ok: true; rounds: number; sensacion: SensacionSparring }
  | { ok: false; error: string };

/** Valida en el borde: un campo vacío no es 0 y los rounds son enteros dentro del rango del CHECK. */
export function validarSparring(roundsTexto: string, sensacion: number | null): ValidacionSparring {
  const limpio = roundsTexto.trim();
  if (limpio === "") return { ok: false, error: "Indicá cuántos rounds hiciste." };
  if (!/^\d+$/.test(limpio)) return { ok: false, error: "Los rounds van en números enteros." };
  const rounds = Number(limpio);
  if (rounds < MIN_ROUNDS_SPARRING || rounds > MAX_ROUNDS_SPARRING) {
    return { ok: false, error: `Los rounds van de ${MIN_ROUNDS_SPARRING} a ${MAX_ROUNDS_SPARRING}.` };
  }
  if (!esSensacionSparring(sensacion)) return { ok: false, error: "Elegí cómo te sentiste (1 a 5)." };
  return { ok: true, rounds, sensacion };
}

export function esSensacionSparring(v: unknown): v is SensacionSparring {
  return v === 1 || v === 2 || v === 3 || v === 4 || v === 5;
}

function aRegistro(fila: Pick<SparringBox, "reserva_id" | "fecha" | "rounds" | "sensacion">): SparringRegistro | null {
  if (!esSensacionSparring(fila.sensacion)) return null;
  return { reserva_id: fila.reserva_id, fecha: fila.fecha, rounds: fila.rounds, sensacion: fila.sensacion };
}

/**
 * Sparrings de un alumno, del más reciente al más antiguo. RLS decide quién los ve: el propio alumno,
 * su entrenador (solo lectura) o un admin.
 */
export async function listarSparringsAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<SparringRegistro[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client
    .from("sparring_box")
    .select("reserva_id, fecha, rounds, sensacion")
    .eq("alumno_id", alumnoId)
    .order("fecha", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map(aRegistro).filter((r): r is SparringRegistro => r !== null);
}

/**
 * Registra o edita el sparring de una reserva. Idempotente sobre `reserva_id`. `alumno_id` y `fecha`
 * los vuelve a fijar el trigger desde la reserva y la clase.
 */
export async function guardarSparring(
  params: { reservaId: string; alumnoId: string; fecha: string; rounds: number; sensacion: SensacionSparring },
  clientParam?: SupabaseClient<Database>,
): Promise<void> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { error } = await client.from("sparring_box").upsert(
    {
      reserva_id: params.reservaId,
      alumno_id: params.alumnoId,
      fecha: params.fecha,
      rounds: params.rounds,
      sensacion: params.sensacion,
    },
    { onConflict: "reserva_id" },
  );
  if (error) throw error;
}
