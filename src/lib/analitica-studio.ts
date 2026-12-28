// La analítica de Métricas (retención, sobrecarga progresiva y récords) vive fuera de
// `use-coach-studio`: solo la usa `/studio/metricas` y dentro del store viajaba en el JS inicial de /studio.
import { useCoachStudioStore, type CoachStudioState } from "@/store/use-coach-studio";
import { alumnoTieneActividad, type FiltroActividad } from "@/lib/alumno-actividades";
import { calculateBrzycki1RM, calculateEpley1RM } from "@/lib/formulas-1rm";
import { esAlumno } from "@/lib/es-alumno";

export interface MetricasRetencion {
  cantActivas: number;
  cantSinPlanEntrenamiento: number;
  cantClientesPerdidosMes: number;
}

export interface SobrecargaProgresivaResultado {
  sesion_id: string;
  fecha: string;
  volumen_ejercicio_kg: number;
  peso_max_kg: number;
  hubo_sobrecarga: boolean;
}

export interface RecordHistoricoResultado {
  ejercicio_id: string;
  peso_max_kg: number;
  mejor_1rm_epley: number;
  mejor_1rm_brzycki: number;
}

export interface AlertaSobrecargaProgresiva {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  ejercicioId: string;
  ejercicioNombre: string;
  sesionId: string;
  fecha: string;
  pesoMaxKg: number;
  pesoPrevioKg: number | null;
  deltaPesoKg: number | null;
  volumenEjercicioKg: number;
  volumenPrevioKg: number | null;
  deltaVolumenKg: number | null;
  mejor1rmEpley: number;
  mejor1rmBrzycki: number;
  esNuevoRecord1RM: boolean;
  tipo: "CARGA" | "VOLUMEN" | "RECORD_1RM" | "AMBOS";
}

/**
 * Métricas de retención a partir de las filas que recibe (sin leer el store). La pantalla de
 * Métricas las calcula con las mismas filas en el servidor y en el navegador: si leyera el store,
 * el servidor lo vería vacío y el navegador lleno, y React descartaría el HTML (error 418).
 */
export function calcularMetricasRetencion({
  alumnos,
  planes,
  alumnoActividades,
  contrataciones,
  profesorId,
  actividad = "TODAS",
}: Pick<CoachStudioState, "alumnos" | "planes" | "alumnoActividades" | "contrataciones"> & {
  profesorId?: string | null;
  actividad?: FiltroActividad;
}): MetricasRetencion {
  let alumnosFiltrados = profesorId
    ? alumnos.filter((a) => a.profesor_asignado_id === profesorId)
    : alumnos;

  if (actividad !== "TODAS") {
    alumnosFiltrados = alumnosFiltrados.filter((a) =>
      alumnoTieneActividad({
        alumnoId: a.id,
        actividad,
        alumnoActividades,
        contrataciones,
        planes,
        alumno: a,
      }),
    );
  }

  // cantActivas: es alumno (rol ALUMNO o «También entrena», GOZS-1530) y estado_membresia = 'ACTIVA'
  const activas = alumnosFiltrados.filter(
    (a) =>
      esAlumno(a) &&
      a.estado_membresia === "ACTIVA",
  );

  // cantSinPlanEntrenamiento: activas sin plan con estado = 'ACTIVO'
  const sinPlan = activas.filter((a) => {
    const planActivo = planes.find(
      (p) => p.alumno_id === a.id && p.estado === "ACTIVO",
    );
    return !planActivo;
  });

  // cantClientesPerdidosMes: es alumno (GOZS-1530), estado IN ('INACTIVA', 'BAJA', 'ARCHIVED')
  // y fecha_baja >= inicio de mes actual (PostgreSQL date_trunc('month', now()))
  const now = new Date();
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const perdidosMes = alumnosFiltrados.filter((a) => {
    if (!esAlumno(a)) return false;
    const isBaja =
      a.estado_membresia === "INACTIVA" ||
      a.estado_membresia === "BAJA";
    if (!isBaja) return false;
    if (!a.fecha_baja) return true;
    const fechaBaja = new Date(a.fecha_baja);
    return fechaBaja >= startOfMonth;
  });

  return {
    cantActivas: activas.length,
    cantSinPlanEntrenamiento: sinPlan.length,
    cantClientesPerdidosMes: perdidosMes.length,
  };
}

export function obtenerMetricasRetencion(
  profesorId?: string | null,
  actividad?: FiltroActividad,
) {
  const { alumnos, planes, filtroActividad, alumnoActividades, contrataciones } = useCoachStudioStore.getState();
  return calcularMetricasRetencion({
    alumnos,
    planes,
    alumnoActividades,
    contrataciones,
    profesorId,
    actividad: actividad ?? filtroActividad ?? "TODAS",
  });
}

export function detectarSobrecargaProgresiva(alumnoId: string, ejercicioId: string) {
  const { historialCargas } = useCoachStudioStore.getState();
  const alumnoHistorial = historialCargas[alumnoId] ?? [];

  const metricasPorSesion: {
    sesion_id: string;
    fecha: string;
    volumen_ejercicio_kg: number;
    peso_max_kg: number;
  }[] = [];

  for (const entry of alumnoHistorial) {
    const seriesValidas = entry.series.filter(
      (s) =>
        s.ejercicio_id === ejercicioId &&
        s.completada &&
        s.peso_kg > 0 &&
        s.reps_hechas > 0,
    );
    if (seriesValidas.length > 0) {
      const volumen = seriesValidas.reduce(
        (sum, s) => sum + s.peso_kg * s.reps_hechas,
        0,
      );
      const pesoMax = Math.max(...seriesValidas.map((s) => s.peso_kg));
      metricasPorSesion.push({
        sesion_id: entry.sesion.id,
        fecha: entry.sesion.fecha,
        volumen_ejercicio_kg: Math.round(volumen * 100) / 100,
        peso_max_kg: Math.round(pesoMax * 100) / 100,
      });
    }
  }

  // Ordenar cronológicamente ascendente para calcular LAG
  metricasPorSesion.sort(
    (a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime(),
  );

  const resultado: SobrecargaProgresivaResultado[] = [];

  for (let i = 0; i < metricasPorSesion.length; i++) {
    const actual = metricasPorSesion[i]!;
    if (i === 0) {
      resultado.push({
        ...actual,
        hubo_sobrecarga: false,
      });
    } else {
      const previo = metricasPorSesion[i - 1]!;
      const huboSobrecarga =
        actual.peso_max_kg > previo.peso_max_kg ||
        actual.volumen_ejercicio_kg > previo.volumen_ejercicio_kg;
      resultado.push({
        ...actual,
        hubo_sobrecarga: huboSobrecarga,
      });
    }
  }

  // Devolver ordenado DESC por fecha como la RPC de Supabase
  return resultado.sort(
    (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
  );
}

export function obtenerRecordsHistoricos(alumnoId: string, ejercicioId?: string | null) {
  const { historialCargas } = useCoachStudioStore.getState();
  const alumnoHistorial = historialCargas[alumnoId] ?? [];

  const seriesPorEjercicio: Record<
    string,
    { peso_kg: number; reps_hechas: number }[]
  > = {};

  for (const entry of alumnoHistorial) {
    for (const serie of entry.series) {
      if (
        serie.completada &&
        serie.peso_kg > 0 &&
        serie.reps_hechas > 0 &&
        (!ejercicioId || serie.ejercicio_id === ejercicioId)
      ) {
        if (!seriesPorEjercicio[serie.ejercicio_id]) {
          seriesPorEjercicio[serie.ejercicio_id] = [];
        }
        seriesPorEjercicio[serie.ejercicio_id]!.push({
          peso_kg: serie.peso_kg,
          reps_hechas: serie.reps_hechas,
        });
      }
    }
  }

  const records: RecordHistoricoResultado[] = [];

  for (const [ejId, series] of Object.entries(seriesPorEjercicio)) {
    const pesoMax = Math.max(...series.map((s) => s.peso_kg));
    const epleyVals = series.map((s) => calculateEpley1RM(s.peso_kg, s.reps_hechas));
    const brzyckiVals = series.map((s) => calculateBrzycki1RM(s.peso_kg, s.reps_hechas));

    records.push({
      ejercicio_id: ejId,
      peso_max_kg: Math.round(pesoMax * 100) / 100,
      mejor_1rm_epley: Math.round(Math.max(...epleyVals) * 100) / 100,
      mejor_1rm_brzycki: Math.round(Math.max(...brzyckiVals) * 100) / 100,
    });
  }

  return records;
}

export function getAlertasSobrecargaProgresiva(profesorId?: string | null) {
  const { alumnos, ejercicios } = useCoachStudioStore.getState();
  const alumnosFiltrados = profesorId
    ? alumnos.filter((a) => a.profesor_asignado_id === profesorId)
    : alumnos;

  const alertas: AlertaSobrecargaProgresiva[] = [];

  for (const alumno of alumnosFiltrados) {
    for (const ejercicio of ejercicios) {
      const sobrecargas = detectarSobrecargaProgresiva(alumno.id, ejercicio.id);
      const records = obtenerRecordsHistoricos(alumno.id, ejercicio.id);
      const recordEj = records.find((r) => r.ejercicio_id === ejercicio.id);

      // Recorrer las sobrecargas cronológicas ascendente para hallar previos
      const sobrecargasAsc = [...sobrecargas].sort(
        (a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime(),
      );

      for (let i = 0; i < sobrecargasAsc.length; i++) {
        const actual = sobrecargasAsc[i]!;
        if (!actual.hubo_sobrecarga) continue;

        const previo = i > 0 ? sobrecargasAsc[i - 1]! : null;
        const deltaPeso = previo ? Math.round((actual.peso_max_kg - previo.peso_max_kg) * 100) / 100 : null;
        const deltaVolumen = previo ? Math.round((actual.volumen_ejercicio_kg - previo.volumen_ejercicio_kg) * 100) / 100 : null;

        const esRecord = recordEj ? actual.peso_max_kg >= recordEj.peso_max_kg : false;

        const sesionEntry = (useCoachStudioStore.getState().historialCargas[alumno.id] ?? []).find(
          (e) => e.sesion.id === actual.sesion_id,
        );
        const seriesEj = sesionEntry
          ? sesionEntry.series.filter((s) => s.ejercicio_id === ejercicio.id && s.completada)
          : [];
        const epleyVals = seriesEj.map((s) => calculateEpley1RM(s.peso_kg, s.reps_hechas));
        const brzyckiVals = seriesEj.map((s) => calculateBrzycki1RM(s.peso_kg, s.reps_hechas));

        const mejor1rmEpley = epleyVals.length > 0 ? Math.round(Math.max(...epleyVals) * 100) / 100 : actual.peso_max_kg;
        const mejor1rmBrzycki = brzyckiVals.length > 0 ? Math.round(Math.max(...brzyckiVals) * 100) / 100 : actual.peso_max_kg;

        let tipo: "CARGA" | "VOLUMEN" | "RECORD_1RM" | "AMBOS" = "CARGA";
        if (esRecord) {
          tipo = "RECORD_1RM";
        } else if ((deltaPeso ?? 0) > 0 && (deltaVolumen ?? 0) > 0) {
          tipo = "AMBOS";
        } else if ((deltaPeso ?? 0) > 0) {
          tipo = "CARGA";
        } else {
          tipo = "VOLUMEN";
        }

        alertas.push({
          id: `alerta-${alumno.id}-${ejercicio.id}-${actual.sesion_id}`,
          alumnoId: alumno.id,
          alumnoNombre: alumno.nombre_completo,
          ejercicioId: ejercicio.id,
          ejercicioNombre: ejercicio.nombre,
          sesionId: actual.sesion_id,
          fecha: actual.fecha,
          pesoMaxKg: actual.peso_max_kg,
          pesoPrevioKg: previo ? previo.peso_max_kg : null,
          deltaPesoKg: deltaPeso,
          volumenEjercicioKg: actual.volumen_ejercicio_kg,
          volumenPrevioKg: previo ? previo.volumen_ejercicio_kg : null,
          deltaVolumenKg: deltaVolumen,
          mejor1rmEpley,
          mejor1rmBrzycki,
          esNuevoRecord1RM: esRecord,
          tipo,
        });
      }
    }
  }

  return alertas.sort(
    (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
  );
}
