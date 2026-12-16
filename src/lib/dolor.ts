/**
 * Módulo Unificado de Dolor (Escala EVA 0-10, Estado Único y Helpers de Sincronización)
 * Issue: GOZS-370 | Epic: GOZS-368 (Lote 1: Backend Cimientos BE-02)
 */

import { crearCacheFresca } from '@/lib/frescura';
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { SupabaseClient } from '@supabase/supabase-js';

export type NivelDolor = 'bajo' | 'medio' | 'alto';
export type EtiquetaNivelDolor = 'leve' | 'moderado' | 'alto';
export type TonoNivelDolor = 'neutral' | 'warning' | 'danger';
export type SeveridadDolor = 'LEVE' | 'MODERADO' | 'AGUDO' | 'CRITICA';
export type EstadoDolor = 'PENDIENTE' | 'ATENDIDO' | 'RESUELTO';
export type SeveridadAlerta = 'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA';

/**
 * Mapeo único de vocabulario visible de dolor (P07):
 * El término "Medio" no se muestra en ninguna superficie de UI.
 * 'bajo' -> 'leve', 'medio' -> 'moderado', 'alto' -> 'alto'.
 */
export function etiquetaNivelDolor(nivel: 'bajo' | 'medio' | 'alto'): 'leve' | 'moderado' | 'alto' {
  switch (nivel) {
    case 'alto':
      return 'alto';
    case 'medio':
      return 'moderado';
    case 'bajo':
    default:
      return 'leve';
  }
}

/**
 * Mapeo único de tono semántico de dolor (P07):
 * 'bajo' ('leve') -> 'neutral', 'medio' ('moderado') -> 'warning', 'alto' -> 'danger'.
 */
export function tonoNivelDolor(nivel: 'bajo' | 'medio' | 'alto'): 'neutral' | 'warning' | 'danger' {
  switch (nivel) {
    case 'alto':
      return 'danger';
    case 'medio':
      return 'warning';
    case 'bajo':
    default:
      return 'neutral';
  }
}

export interface DolorActivo {
  id: string;
  alumno_id: string;
  alumno_nombre?: string | null;
  alumno_email?: string | null;
  ejercicio_id?: string | null;
  ejercicio_nombre?: string | null;
  zona_articular: string;
  eva: number;
  severidad: SeveridadDolor;
  nivel: NivelDolor;
  estado: EstadoDolor;
  momento_aparicion?: string | null;
  es_sintoma_alarma: boolean;
  sintomas_alarma: string[];
  notas_alumno?: string | null;
  notas_profesor?: string | null;
  fecha_reporte: string;
  created_at: string;
  updated_at: string;
}

/** Tiempo durante el que Inicio da por buena su última lectura de `v_dolor_activo`. */
export const MOLESTIAS_FRESCURA_MS = 30_000;

/**
 * Última lectura de `v_dolor_activo` por coach. Al volver a Inicio se muestra al instante y no se
 * repite la consulta si tiene menos de `MOLESTIAS_FRESCURA_MS`; cambiar el estado de una molestia
 * la descarta (ver `actualizarEstadoDolor`).
 */
export const molestiasActivasCache = crearCacheFresca<DolorActivo[]>(MOLESTIAS_FRESCURA_MS);

export interface ActualizarEstadoDolorParams {
  reporteId: string;
  nuevoEstado: EstadoDolor;
  nota?: string | null;
}

/**
 * Deriva el nivel semántico ('bajo' | 'medio' | 'alto') a partir del valor EVA (0-10)
 * y flag de síntoma de alarma (o severidad 'CRITICA').
 * - Síntoma de alarma o EVA 7 a 10: 'alto'
 * - EVA 4 a 6: 'medio'
 * - EVA 0 a 3: 'bajo'
 */
export function nivelDesdeEva(
  eva: number,
  esSintomaAlarma: boolean = false
): NivelDolor {
  if (esSintomaAlarma) return 'alto';
  const num = Math.max(0, Math.min(10, Math.round(Number(eva) || 0)));
  if (num >= 7) return 'alto';
  if (num >= 4) return 'medio';
  return 'bajo';
}

/**
 * Deriva la severidad de base de datos ('LEVE' | 'MODERADO' | 'AGUDO' | 'CRITICA') a partir de EVA (0-10) y síntoma de alarma.
 */
export function derivarSeveridadDesdeEva(
  eva: number,
  esSintomaAlarma: boolean = false
): SeveridadDolor {
  if (esSintomaAlarma) return 'CRITICA';
  const num = Math.max(0, Math.min(10, Math.round(Number(eva) || 0)));
  if (num >= 7) return 'AGUDO';
  if (num >= 4) return 'MODERADO';
  return 'LEVE';
}

/**
 * Deriva el valor EVA estándar a partir de la severidad textual histórica.
 */
export function derivarEvaDesdeSeveridad(severidad: string): number {
  switch (String(severidad).toUpperCase()) {
    case 'CRITICA':
    case 'AGUDO':
      return 8;
    case 'MODERADO':
      return 5;
    case 'LEVE':
    default:
      return 3;
  }
}

/**
 * Deriva la severidad para alertas_entrenador ('BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA').
 * Síntomas de alarma (red flags) fuerzan siempre 'CRITICA'.
 */
export function derivarSeveridadAlerta(
  eva: number,
  esSintomaAlarma: boolean = false
): SeveridadAlerta {
  if (esSintomaAlarma) return 'CRITICA';
  const num = Math.max(0, Math.min(10, Math.round(Number(eva) || 0)));
  if (num >= 7) return 'ALTA';
  if (num >= 4) return 'MEDIA';
  return 'BAJA';
}

/**
 * Valida la transición de estado. Si un caso está RESUELTO y se intenta reabrir
 * a PENDIENTE o ATENDIDO, exige obligatoriamente una nota explicativa.
 */
export function validarTransicionEstadoDolor(
  estadoActual: string,
  nuevoEstado: string,
  nota?: string | null
): void {
  const actual = String(estadoActual || '').toUpperCase();
  const nuevo = String(nuevoEstado || '').toUpperCase();
  const notaLimpia = String(nota || '').trim();

  if (actual === 'RESUELTO' && (nuevo === 'PENDIENTE' || nuevo === 'ATENDIDO')) {
    if (!notaLimpia) {
      throw new Error(
        'Para reabrir un caso de dolor resuelto es obligatorio incluir una nota o motivo explicativo.'
      );
    }
  }
}

/**
 * Sincroniza y calcula los valores correspondientes para alertas_entrenador
 * a partir de un reporte o historial de dolor.
 */
export function sincronizarAlertaConHistorial(caso: Partial<DolorActivo>): {
  severidad: SeveridadAlerta;
  estado: EstadoDolor;
} {
  const eva = caso.eva !== undefined ? caso.eva : derivarEvaDesdeSeveridad(caso.severidad || 'MODERADO');
  const severidad = derivarSeveridadAlerta(eva, Boolean(caso.es_sintoma_alarma));
  const estado: EstadoDolor =
    caso.estado === 'ATENDIDO'
      ? 'ATENDIDO'
      : caso.estado === 'RESUELTO'
      ? 'RESUELTO'
      : 'PENDIENTE';

  return { severidad, estado };
}

/**
 * Helper para invocar la RPC actualizar_estado_dolor en Supabase.
 */
export async function actualizarEstadoDolor(
  params: ActualizarEstadoDolorParams,
  clientParam?: SupabaseClient | any
): Promise<{ ok: boolean; data?: any; error?: string }> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { reporteId, nuevoEstado, nota } = params;

  try {
    const { data, error } = await client.rpc('actualizar_estado_dolor', {
      p_reporte_id: reporteId,
      p_nuevo_estado: nuevoEstado,
      p_nota: nota ?? null,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    // El dato de origen cambió: la próxima lectura de molestias activas va a la base.
    molestiasActivasCache.vaciar();
    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error inesperado al actualizar estado de dolor' };
  }
}

/**
 * Selecciona la molestia activa prioritaria de un alumno desde `v_dolor_activo`.
 * Excluye casos RESUELTO/CERRADO y prioriza PENDIENTE > ATENDIDO, síntomas de alarma,
 * mayor EVA y fecha más reciente. Devuelve `null` si el alumno no tiene dolor activo.
 */
export function seleccionarDolorActivoAlumno(
  molestias: readonly DolorActivo[],
  alumnoId: string
): DolorActivo | null {
  if (!alumnoId || !Array.isArray(molestias) || molestias.length === 0) return null;

  const candidatas = molestias.filter((m) => {
    const idAlumno = m.alumno_id || (m as unknown as { alumnoId?: string }).alumnoId;
    if (idAlumno !== alumnoId) return false;
    const estado = String(m.estado || 'PENDIENTE').toUpperCase();
    return estado !== 'RESUELTO' && estado !== 'CERRADO';
  });

  if (candidatas.length === 0) return null;

  const prioridadEstado = (estado?: string | null) =>
    String(estado || 'PENDIENTE').toUpperCase() === 'PENDIENTE' ? 0 : 1;

  const timestamp = (m: DolorActivo) => {
    const raw = m.fecha_reporte || m.created_at || '';
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? 0 : ms;
  };

  return (
    [...candidatas].sort((a, b) => {
      const diffEstado = prioridadEstado(a.estado) - prioridadEstado(b.estado);
      if (diffEstado !== 0) return diffEstado;

      const alarmaA = Boolean(a.es_sintoma_alarma) || a.severidad === 'CRITICA' ? 1 : 0;
      const alarmaB = Boolean(b.es_sintoma_alarma) || b.severidad === 'CRITICA' ? 1 : 0;
      if (alarmaB !== alarmaA) return alarmaB - alarmaA;

      const evaA = typeof a.eva === 'number' ? a.eva : derivarEvaDesdeSeveridad(a.severidad);
      const evaB = typeof b.eva === 'number' ? b.eva : derivarEvaDesdeSeveridad(b.severidad);
      if (evaB !== evaA) return evaB - evaA;

      return timestamp(b) - timestamp(a);
    })[0] ?? null
  );
}
