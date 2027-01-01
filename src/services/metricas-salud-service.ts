import { CONSENT_VERSION } from "@/lib/legal/consentimiento-datos";
import { leerMatrizSalud, leerRutinaSalud, type PaginaMatrizSalud, type RutinaSalud } from "@/lib/metricas-salud";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";

/**
 * Métricas · «Lesiones y molestias»: único acceso a `public.metricas_salud_matriz` y
 * `public.metricas_salud_rutina`.
 *
 * - Se llama al entrar a Métricas, nunca en el arranque de Studio (ADR-007).
 * - **Datos de salud:** lo que devuelve vive solo en la memoria de la pantalla. Este servicio no lo guarda
 *   en la Cache API, en `localStorage` ni en un store persistido, y nadie debe hacerlo.
 * - Manda la versión del texto de consentimiento que la app da por vigente: la base solo devuelve a quien
 *   aceptó los datos de salud con ese texto. El parámetro no puede ampliar el resultado.
 * - Quién ve a quién lo decide la base con la sesión (head coach: su organización; coach: sus asignados).
 */

/** Filas por página. La base acepta de 1 a 100. */
export const FILAS_POR_PAGINA_SALUD = 30;

const FALLO_MATRIZ = "No pudimos cargar las lesiones y molestias.";
const FALLO_RUTINA = "No pudimos cargar su rutina.";
const SIN_ACCESO = "No tenés acceso a esta vista.";

/** Error de lectura. `sinAcceso` cuando la base respondió 42501: reintentar no lo arregla. */
export class MetricasSaludError extends Error {
  constructor(
    message: string,
    readonly sinAcceso: boolean,
  ) {
    super(message);
    this.name = "MetricasSaludError";
  }
}

/** Cliente mínimo (en tests se inyecta uno falso). Las dos RPC todavía no están en los tipos generados. */
export interface ClienteMetricasSalud {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}

async function cliente(inyectado?: ClienteMetricasSalud): Promise<ClienteMetricasSalud> {
  return inyectado ?? ((supabaseSiCargado() ?? (await obtenerSupabase())) as unknown as ClienteMetricasSalud);
}

async function llamar(fn: string, args: Record<string, unknown>, fallo: string, inyectado?: ClienteMetricasSalud): Promise<unknown> {
  let respuesta: { data: unknown; error: { code?: string } | null };
  try {
    respuesta = await (await cliente(inyectado)).rpc(fn, args);
  } catch {
    // Sin red o sin el SDK: nunca el error crudo.
    throw new MetricasSaludError(fallo, false);
  }
  if (respuesta.error) {
    const sinAcceso = respuesta.error.code === "42501";
    throw new MetricasSaludError(sinAcceso ? SIN_ACCESO : fallo, sinAcceso);
  }
  return respuesta.data;
}

/** Una página de la matriz, desde la fila `desde` (0 en la primera). */
export async function fetchMatrizSalud(desde = 0, inyectado?: ClienteMetricasSalud): Promise<PaginaMatrizSalud> {
  const data = await llamar(
    "metricas_salud_matriz",
    { p_desde: desde, p_limite: FILAS_POR_PAGINA_SALUD, p_version_consentimiento: CONSENT_VERSION },
    FALLO_MATRIZ,
    inyectado,
  );
  const pagina = leerMatrizSalud(data);
  if (!pagina) throw new MetricasSaludError(FALLO_MATRIZ, false);
  return pagina;
}

/** Los ejercicios de la rutina activa de UN alumno que el catálogo marca para cuidar. Solo para la fila elegida. */
export async function fetchRutinaSalud(alumnoId: string, inyectado?: ClienteMetricasSalud): Promise<RutinaSalud> {
  const data = await llamar(
    "metricas_salud_rutina",
    { p_alumno_id: alumnoId, p_version_consentimiento: CONSENT_VERSION },
    FALLO_RUTINA,
    inyectado,
  );
  const rutina = leerRutinaSalud(data);
  if (!rutina) throw new MetricasSaludError(FALLO_RUTINA, false);
  return rutina;
}
