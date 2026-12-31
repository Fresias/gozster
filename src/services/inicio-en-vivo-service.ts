import { leerSeriesSesion, tipoDescarte, type AvisoActividad, type SeriesSesionEnVivo } from "@/lib/inicio-en-vivo";
import { actualizarSnapshotStudioLocal } from "@/lib/studio-snapshot-cache";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";

// Inicio · «Entrenando ahora» y «Actividad»: lo que NO viaja en el arranque. Los bloques llegan en `sync_studio`;
// acá están las series de una sesión (al desplegarla) y el descarte de un aviso. La pantalla lo carga con
// `import()`, no con el JS inicial de Studio (ADR-007 T03).

interface ErrorRemoto {
  code?: string;
  message: string;
}

/**
 * Lo que este servicio usa del cliente de Supabase. Las dos RPC (20261231266000) todavía no están en los tipos
 * generados (`types/database.types.ts`): mismo criterio que `pagos-informados-service.ts`.
 */
export interface ClienteInicioEnVivo {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: ErrorRemoto | null }>;
}

async function cliente(c?: ClienteInicioEnVivo): Promise<ClienteInicioEnVivo> {
  return c ?? ((supabaseSiCargado() ?? (await obtenerSupabase())) as unknown as ClienteInicioEnVivo);
}

function comoError(error: ErrorRemoto): Error {
  return Object.assign(new Error(error.message), { code: error.code });
}

/**
 * `sesion_en_vivo_series`: los ejercicios de una sesión en curso con sus series. La base decide si quien pide
 * puede verla (head coach, su organización; coach, sus asignados) y responde P0002 si la sesión ya no está en curso.
 */
export async function leerSeriesSesionEnVivo(sesionId: string, c?: ClienteInicioEnVivo): Promise<SeriesSesionEnVivo> {
  const { data, error } = await (await cliente(c)).rpc("sesion_en_vivo_series", { p_sesion_id: sesionId });
  if (error) throw comoError(error);
  const series = leerSeriesSesion(data);
  if (!series) throw new Error("Respuesta inesperada de sesion_en_vivo_series");
  return series;
}

/**
 * `descartar_actividad`: oculta el aviso solo para quien llama. No toca la sesión ni el pago. La persona, la
 * organización y la fecha las pone la base.
 */
export async function descartarAvisoActividad(
  aviso: Pick<AvisoActividad, "tipo" | "refId">,
  c?: ClienteInicioEnVivo,
): Promise<void> {
  const { error } = await (await cliente(c)).rpc("descartar_actividad", {
    p_tipo: tipoDescarte(aviso.tipo),
    p_id: aviso.refId,
  });
  if (error) throw comoError(error);
}

/**
 * Saca el aviso de la copia local de la cuenta (la que se purga al salir), así no reaparece al recargar antes de
 * que llegue el próximo `sync_studio`. El bloque queda sin versión y ese viaje lo vuelve a traer.
 */
export function quitarAvisoDeLaCopiaLocal(userId: string | null | undefined, avisoId: string): Promise<boolean> {
  return actualizarSnapshotStudioLocal(userId, (actual) => {
    const avisos = actual.inicio?.actividad?.avisos;
    if (!avisos) return actual;
    const quedan = avisos.filter((a) => !(typeof a === "object" && a !== null && (a as { id?: unknown }).id === avisoId));
    if (quedan.length === avisos.length) return actual;
    return { ...actual, inicio: { ...actual.inicio, actividad: { avisos: quedan } } };
  });
}
