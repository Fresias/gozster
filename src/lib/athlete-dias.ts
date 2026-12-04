import { claveDia, semanaEnCurso } from "@/lib/clases";

export interface DiaRutinaItem {
  id: string;
  nombre: string;
  orden: number;
  plan_id?: string;
  ejerciciosCount?: number;
  duracionMinutos?: number;
}

export interface EjercicioDuracion {
  series: number | null;
  descanso_segundos: number | null;
}

const SEGUNDOS_POR_SERIE = 35;
const SEGUNDOS_TRANSICION = 60;
const DESCANSO_DEFAULT_SEGUNDOS = 90;

/**
 * Duración estimada (min, múltiplo de 5) de un día: por ejercicio `series × 35 s` +
 * `(series − 1) × descanso` + 60 s de transición. Sin detalle de ejercicios devuelve `fallbackPorEjercicio`
 * minutos por ejercicio (o 0 si tampoco hay cantidad).
 */
export function estimarDuracionDiaMinutos(
  ejercicios: EjercicioDuracion[] | null | undefined,
  fallbackCantidad = 0,
): number {
  const redondear = (min: number) => Math.max(5, Math.round(min / 5) * 5);
  if (!ejercicios || ejercicios.length === 0) {
    return fallbackCantidad > 0 ? redondear(fallbackCantidad * 8) : 0;
  }
  const segundos = ejercicios.reduce((acc, e) => {
    const series = Math.max(1, e.series ?? 3);
    const descanso = e.descanso_segundos ?? DESCANSO_DEFAULT_SEGUNDOS;
    return acc + series * SEGUNDOS_POR_SERIE + (series - 1) * descanso + SEGUNDOS_TRANSICION;
  }, 0);
  return redondear(segundos / 60);
}

export type EstadoDiaRutina = "DONE" | "TODAY" | "NEXT" | "PENDING_SKIPPED" | "PENDING";

export function formatearConteoEjercicios(cantidad: number): string {
  return `${cantidad} ${cantidad === 1 ? "ejercicio" : "ejercicios"}`;
}

export function formatearResumenDia(ejerciciosCount: number, duracionMinutos: number): string {
  return `${formatearConteoEjercicios(ejerciciosCount)} · ~${duracionMinutos} min`;
}

export interface DiaConEstado extends DiaRutinaItem {
  estado: EstadoDiaRutina;
  subtitulo: string;
  esSiguiente: boolean;
  ejerciciosCount: number;
  duracionMinutos: number;
  hechoHoy?: boolean;
}

export interface RegistroSesionSimple {
  id?: string;
  dia_id: string;
  fecha?: string;
}

/**
 * Comprueba si una fecha en formato ISO o string pertenece a la semana en curso (semana ISO, hora local AR).
 */
export function esFechaEnSemanaActual(
  fechaStr?: string | Date | null,
  fechaReferencia: Date = new Date(),
): boolean {
  if (!fechaStr) return true; // Si no hay fecha explícita, se asume sesión de la semana activa
  const f = typeof fechaStr === "string" ? new Date(fechaStr) : fechaStr;
  if (isNaN(f.getTime())) return true;
  const { inicio, fin } = semanaEnCurso(fechaReferencia);
  return f.getTime() >= inicio.getTime() && f.getTime() <= fin.getTime();
}

/**
 * ¿`fechaStr` cae en el mismo día calendario del gimnasio (AR) que `fechaReferencia`?
 * Fechas nulas, vacías o inválidas devuelven `false`.
 */
export function esMismoDiaLocal(
  fechaStr?: string | Date | null,
  fechaReferencia: Date = new Date(),
): boolean {
  if (!fechaStr) return false;
  const f = typeof fechaStr === "string" ? new Date(fechaStr) : fechaStr;
  if (isNaN(f.getTime())) return false;
  return claveDia(f) === claveDia(fechaReferencia);
}

/**
 * Función pura: determina el día natural que "Te toca hoy".
 * Es el primer día en orden ascendente que no registra ninguna sesión esta semana.
 */
export function calcularTeTocaHoy(
  dias: DiaRutinaItem[],
  diaIdsHechosEstaSemana: Set<string> | string[],
): DiaRutinaItem | null {
  const hechosSet = diaIdsHechosEstaSemana instanceof Set
    ? diaIdsHechosEstaSemana
    : new Set(diaIdsHechosEstaSemana);

  const ordenados = [...dias].sort((a, b) => a.orden - b.orden);
  return ordenados.find((d) => !hechosSet.has(d.id)) ?? null;
}

export interface CalcularEstadosDiasParams {
  dias: DiaRutinaItem[];
  sesionesSemana: RegistroSesionSimple[];
  diaElegidoHoyId?: string | null;
  /** Clave "YYYY-MM-DD" (AR) del día en que se eligió `diaElegidoHoyId`; si difiere de hoy, se ignora. */
  diaElegidoFecha?: string | null;
  fechaReferencia?: Date;
}

export interface CalcularEstadosDiasResult {
  diasConEstado: DiaConEstado[];
  diaTeTocaHoy: DiaRutinaItem | null;
  diaActivoHoy: DiaRutinaItem | null;
  cambioDeDia: boolean;
  diasHechosCount: number;
  totalDias: number;
  yaEntrenoHoy: boolean;
  semanaCompleta: boolean;
  diaHechoHoy: DiaRutinaItem | null;
  diaProximo: DiaRutinaItem | null;
}

/**
 * Calcula los estados de cada día de la rutina para la semana actual:
 * - DONE: día hecho esta semana.
 * - TODAY: día que se entrena hoy (el natural "Te toca hoy", o el elegido manualmente si hubo cambio).
 * - NEXT: día natural siguiente cuando el alumno ya entrenó hoy ("Próximo día").
 * - PENDING_SKIPPED: el día natural que tocaba y fue salteado temporalmente ("Pendiente · te toca el próximo").
 * - PENDING: pendiente normal.
 */
export function calcularEstadosDias({
  dias,
  sesionesSemana,
  diaElegidoHoyId,
  diaElegidoFecha,
  fechaReferencia = new Date(),
}: CalcularEstadosDiasParams): CalcularEstadosDiasResult {
  if (!dias || dias.length === 0) {
    return {
      diasConEstado: [],
      diaTeTocaHoy: null,
      diaActivoHoy: null,
      cambioDeDia: false,
      diasHechosCount: 0,
      totalDias: 0,
      yaEntrenoHoy: false,
      semanaCompleta: false,
      diaHechoHoy: null,
      diaProximo: null,
    };
  }

  // Filtrar sesiones válidas de esta semana
  const sesionesValidas = sesionesSemana.filter((s) =>
    esFechaEnSemanaActual(s.fecha, fechaReferencia)
  );

  const hechosSet = new Set<string>(sesionesValidas.map((s) => s.dia_id));
  const sesionesHoy = sesionesValidas.filter((s) => esMismoDiaLocal(s.fecha, fechaReferencia));
  const hechosHoySet = new Set<string>(sesionesHoy.map((s) => s.dia_id));
  const yaEntrenoHoy = sesionesHoy.length > 0;
  const ordenados = [...dias].sort((a, b) => a.orden - b.orden);

  // Día que naturalmente le toca (primer día sin sesión)
  const diaTeTocaHoy = calcularTeTocaHoy(ordenados, hechosSet);

  // Determinar si hay un cambio manual válido (el día elegido existe y no está hecho)
  const eleccionVigente = !diaElegidoFecha || diaElegidoFecha === claveDia(fechaReferencia);
  const diaElegido = diaElegidoHoyId && eleccionVigente
    ? ordenados.find((d) => d.id === diaElegidoHoyId)
    : null;

  const cambioValido = Boolean(
    diaElegido &&
    !hechosSet.has(diaElegido.id) &&
    diaTeTocaHoy &&
    diaElegido.id !== diaTeTocaHoy.id,
  );

  const diaActivoHoy = cambioValido ? (diaElegido ?? null) : diaTeTocaHoy;

  const diasConEstado: DiaConEstado[] = ordenados.map((dia) => {
    const isDone = hechosSet.has(dia.id);
    const ejerciciosCount = dia.ejerciciosCount ?? 6;
    const duracionMinutos = dia.duracionMinutos ?? estimarDuracionDiaMinutos(null, ejerciciosCount);

    if (isDone) {
      return {
        ...dia,
        ejerciciosCount,
        duracionMinutos,
        estado: "DONE" as const,
        subtitulo: hechosHoySet.has(dia.id)
          ? "Hecho hoy"
          : `Hecho esta semana · ${formatearConteoEjercicios(ejerciciosCount)}`,
        esSiguiente: false,
        hechoHoy: hechosHoySet.has(dia.id),
      };
    }

    if (diaActivoHoy && dia.id === diaActivoHoy.id) {
      // Ya entrenó hoy (sin cambio manual): el siguiente día es "Próximo", no "Te toca hoy".
      const esProximo = !cambioValido && yaEntrenoHoy;
      return {
        ...dia,
        ejerciciosCount,
        duracionMinutos,
        estado: esProximo ? ("NEXT" as const) : ("TODAY" as const),
        subtitulo: cambioValido ? "Hoy" : esProximo ? "Próximo día" : "Te toca hoy",
        esSiguiente: true,
      };
    }

    // Si hubo cambio manual, el día que originalmente le tocaba queda marcado como salteado
    if (cambioValido && diaTeTocaHoy && dia.id === diaTeTocaHoy.id) {
      return {
        ...dia,
        ejerciciosCount,
        duracionMinutos,
        estado: "PENDING_SKIPPED" as const,
        subtitulo: "Pendiente · te toca el próximo",
        esSiguiente: false,
      };
    }

    return {
      ...dia,
      ejerciciosCount,
      duracionMinutos,
      estado: "PENDING" as const,
      subtitulo: formatearResumenDia(ejerciciosCount, duracionMinutos),
      esSiguiente: false,
    };
  });

  const diasHechosCount = diasConEstado.filter((d) => d.estado === "DONE").length;
  const semanaCompleta = ordenados.length > 0 && diasHechosCount === ordenados.length;
  const tiempo = (s: RegistroSesionSimple) => new Date(s.fecha ?? 0).getTime();
  const ultimaSesionHoy = sesionesHoy.reduce<RegistroSesionSimple | null>(
    (ult, s) => (!ult || tiempo(s) >= tiempo(ult) ? s : ult),
    null,
  );
  const diaHechoHoy = ultimaSesionHoy
    ? (ordenados.find((d) => d.id === ultimaSesionHoy.dia_id) ?? null)
    : null;
  const diaProximo = diaTeTocaHoy ?? (semanaCompleta ? (ordenados[0] ?? null) : null);

  return {
    diasConEstado,
    diaTeTocaHoy,
    diaActivoHoy,
    cambioDeDia: cambioValido,
    diasHechosCount,
    totalDias: ordenados.length,
    yaEntrenoHoy,
    semanaCompleta,
    diaHechoHoy,
    diaProximo,
  };
}

export interface UltimoDiaRealizadoInfo {
  dia: DiaRutinaItem;
  fechaIso: string;
  tiempoRelativo: string;
  fechaLegible: string;
}

/**
 * Formatea la fecha de la última sesión en tiempo relativo ('Hoy', 'Ayer', 'Hace X días')
 * y fecha legible en español ('24 oct').
 */
export function formatearFechaUltimoEntrenamiento(
  fechaStr: string,
  fechaReferencia: Date = new Date(),
): { tiempoRelativo: string; fechaLegible: string } {
  const f = new Date(fechaStr);
  if (isNaN(f.getTime())) {
    return { tiempoRelativo: '', fechaLegible: '' };
  }

  const fDate = new Date(f.getFullYear(), f.getMonth(), f.getDate());
  const refDate = new Date(
    fechaReferencia.getFullYear(),
    fechaReferencia.getMonth(),
    fechaReferencia.getDate(),
  );
  const diffMs = refDate.getTime() - fDate.getTime();
  const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

  let tiempoRelativo = '';
  if (diffDias === 0) {
    tiempoRelativo = 'Hoy';
  } else if (diffDias === 1) {
    tiempoRelativo = 'Ayer';
  } else if (diffDias > 1 && diffDias < 7) {
    tiempoRelativo = `Hace ${diffDias} días`;
  } else if (diffDias >= 7 && diffDias < 14) {
    tiempoRelativo = 'Hace 1 semana';
  } else if (diffDias >= 14) {
    tiempoRelativo = `Hace ${Math.floor(diffDias / 7)} semanas`;
  } else {
    tiempoRelativo = 'Recientemente';
  }

  const opciones: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  };
  const fechaLegible = f.toLocaleDateString('es-AR', opciones);

  return { tiempoRelativo, fechaLegible };
}

/**
 * Determina el último día de rutina que el atleta completó en base a su historial de sesiones.
 * Devuelve null si no registra sesiones previas.
 */
export function calcularUltimoDiaRealizado(
  dias: DiaRutinaItem[],
  sesiones: RegistroSesionSimple[],
  fechaReferencia: Date = new Date(),
): UltimoDiaRealizadoInfo | null {
  if (!dias || dias.length === 0 || !sesiones || sesiones.length === 0) {
    return null;
  }

  // Filtrar sesiones con fecha válida y dia_id presente en la lista de días
  const validas = sesiones
    .filter((s): s is RegistroSesionSimple & { fecha: string } => Boolean(s.fecha && dias.some((d) => d.id === s.dia_id)))
    .sort(
      (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
    );

  const ultima = validas[0];
  if (!ultima) {
    return null;
  }

  const diaEncontrado = dias.find((d) => d.id === ultima.dia_id);
  if (!diaEncontrado) return null;

  const { tiempoRelativo, fechaLegible } = formatearFechaUltimoEntrenamiento(
    ultima.fecha,
    fechaReferencia,
  );

  return {
    dia: diaEncontrado,
    fechaIso: ultima.fecha,
    tiempoRelativo,
    fechaLegible,
  };
}

/** Semana real del plan (1-based, hora local) desde `fecha_inicio` por bloques de 7 días corridos, sin tope por `fecha_fin`. */
export function calcularSemanaPlan(
  fechaInicio: string,
  fechaFin: string | null,
  hoy: Date = new Date(),
): { actual: number; total: number | null } {
  if (!fechaInicio) {
    return { actual: 1, total: null };
  }
  const DIA_MS = 86_400_000;
  const dia = (s: string) => {
    const [y = 0, m = 1, d = 1] = s.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const hoyUtc = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const inicio = dia(fechaInicio);
  if (Number.isNaN(inicio)) {
    return { actual: 1, total: null };
  }
  const total = fechaFin ? Math.max(1, Math.ceil((dia(fechaFin) - inicio + DIA_MS) / (7 * DIA_MS))) : null;
  const actual = Math.max(1, Math.floor((hoyUtc - inicio) / (7 * DIA_MS)) + 1);
  return { actual, total };
}

/**
 * Devuelve la fecha ISO más reciente entre varias fuentes posibles de entrenamiento.
 */
export function obtenerUltimaFechaEntreno(
  fechas: Array<string | null | undefined>,
): string | null {
  let mejorMs = -Infinity;
  let mejorIso: string | null = null;
  for (const f of fechas) {
    if (!f) continue;
    const ms = Date.parse(f);
    if (!Number.isNaN(ms) && ms > mejorMs) {
      mejorMs = ms;
      mejorIso = f;
    }
  }
  return mejorIso;
}

/**
 * Calcula la racha consecutiva de semanas con al menos 1 sesión (hora local del gimnasio).
 * Si la semana en curso aún no tiene sesiones, continúa desde la semana anterior cerrada.
 */
export function calcularRachaSemanas(
  fechasSesiones: Array<string | Date | null | undefined>,
  hoy: Date = new Date(),
): number {
  const semanasConEntreno = new Set<number>();
  for (const raw of fechasSesiones) {
    if (!raw) continue;
    const d = typeof raw === "string" ? new Date(raw) : raw;
    if (Number.isNaN(d.getTime())) continue;
    semanasConEntreno.add(semanaEnCurso(d).inicio.getTime());
  }
  if (semanasConEntreno.size === 0) return 0;

  const actualInicio = semanaEnCurso(hoy).inicio.getTime();
  const prevInicio = semanaEnCurso(new Date(actualInicio - 3 * 86_400_000)).inicio.getTime();

  let cursor = semanasConEntreno.has(actualInicio)
    ? actualInicio
    : semanasConEntreno.has(prevInicio)
      ? prevInicio
      : null;

  if (cursor === null) return 0;

  let racha = 0;
  while (semanasConEntreno.has(cursor)) {
    racha += 1;
    cursor = semanaEnCurso(new Date(cursor - 3 * 86_400_000)).inicio.getTime();
  }
  return racha;
}

/** Etiqueta del día: antepone `Día {orden} ·` salvo que el coach ya nombró el día "Día N" o "Día N: ...". */
export function etiquetaDia(dia: { orden: number; nombre: string }): string {
  const nombreLimpio = (dia.nombre ?? "").trim();
  if (!nombreLimpio || /^d[ií]a\s*\d+$/i.test(nombreLimpio)) {
    return `Día ${dia.orden}`;
  }
  if (/^d[ií]a\s*\d+\s*[:·.\-–]/i.test(nombreLimpio)) {
    return nombreLimpio;
  }
  return `Día ${dia.orden} · ${nombreLimpio}`;
}

/**
 * Helper defensivo para extraer el primer nombre de un alumno.
 * Si nombreCompleto es null, undefined, vacío o sólo espacios, retorna fallback (por defecto "Hola").
 * Si se especifica un fallback distinto (ej: "" o "Atleta"), retorna ese valor.
 */
export function primerNombre(
  nombreCompleto?: string | null,
  fallback: string = "Hola"
): string {
  if (!nombreCompleto || typeof nombreCompleto !== "string") {
    return fallback;
  }
  const limpio = nombreCompleto.trim();
  if (!limpio) {
    return fallback;
  }
  const primer = limpio.split(/\s+/)[0];
  return primer || fallback;
}

/**
 * Saludo defensivo para la cabecera del alumno:
 * - Si tiene nombre: "Hola, {primerNombre}"
 * - Si no tiene nombre o está vacío: "Hola"
 */
export function saludoAlumno(nombreCompleto?: string | null): string {
  const nombre = primerNombre(nombreCompleto, "");
  return nombre ? `Hola, ${nombre}` : "Hola";
}
