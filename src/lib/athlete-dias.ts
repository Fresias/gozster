import { claveDia, semanaEnCurso } from "@/lib/clases";

export interface DiaRutinaItem {
  id: string;
  nombre: string;
  orden: number;
  plan_id?: string;
  /** GOZS-1711: se hace cuando el alumno quiere; no forma parte de la secuencia semanal. */
  repetible?: boolean;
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
 * `(series − 1) × descanso` + 60 s de transición. Sin detalle de ejercicios estima 8 min por ejercicio según
 * `fallbackCantidad` (o 0 si tampoco hay cantidad).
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

export type EstadoDiaRutina = "DONE" | "TODAY" | "NEXT" | "PENDING_SKIPPED" | "PENDING" | "REPEATABLE";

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
  /** Solo en repetibles: sesiones de este día en la semana en curso. */
  vecesSemana?: number;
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

/** Secuencia semanal: los días NO repetibles, por `orden` (GOZS-1711). */
export function diasDeSecuencia<T extends Pick<DiaRutinaItem, "orden" | "repetible">>(dias: readonly T[]): T[] {
  return dias.filter((d) => !d.repetible).sort((a, b) => a.orden - b.orden);
}

/** Sesiones de la semana en curso, una por `id` (la misma sesión puede llegar del teléfono y del servidor). */
function sesionesUnicasDeLaSemana(
  sesiones: readonly RegistroSesionSimple[],
  fechaReferencia: Date,
): RegistroSesionSimple[] {
  const ids = new Set<string>();
  return sesiones.filter((s) => {
    if (!esFechaEnSemanaActual(s.fecha, fechaReferencia)) return false;
    if (!s.id) return true;
    if (ids.has(s.id)) return false;
    ids.add(s.id);
    return true;
  });
}

export interface ProgresoSemana {
  /** X: días de la secuencia hechos + sesiones de repetibles de la semana (cada repetición suma), con tope N. */
  hechos: number;
  /** N: todos los días del plan. */
  total: number;
  /** Semana completa: X ≥ N. */
  completa: boolean;
  /** Todos los días del plan son repetibles: no hay «te toca», el alumno elige. */
  soloRepetibles: boolean;
  /** Sesiones de días repetibles esta semana, contando cada repetición. */
  sesionesRepetibles: number;
}

/**
 * GOZS-1711: ÚNICO lugar donde se decide qué cuenta como progreso semanal (Inicio y cierre del día).
 * Regla A (decisión de Gabriel, GOZS-1707): cada sesión de un repetible suma; X = días de la secuencia
 * hechos + sesiones de repetibles de la semana, con tope N; la semana está completa cuando X ≥ N.
 */
export function calcularProgresoSemana(
  dias: readonly DiaRutinaItem[],
  sesiones: readonly RegistroSesionSimple[],
  fechaReferencia: Date = new Date(),
): ProgresoSemana {
  const semana = sesionesUnicasDeLaSemana(sesiones, fechaReferencia);
  const hechosSet = new Set(semana.map((s) => s.dia_id));
  const repetibles = new Set(dias.filter((d) => d.repetible).map((d) => d.id));
  const secuencia = diasDeSecuencia(dias);
  const total = dias.length;
  const secuenciaHecha = secuencia.filter((d) => hechosSet.has(d.id)).length;
  const sesionesRepetibles = semana.filter((s) => repetibles.has(s.dia_id)).length;
  const hechos = Math.min(total, secuenciaHecha + sesionesRepetibles);
  return {
    hechos,
    total,
    completa: total > 0 && hechos >= total,
    soloRepetibles: total > 0 && secuencia.length === 0,
    sesionesRepetibles,
  };
}

/** «2/3». */
export function formatearProgresoSemana({ hechos, total }: ProgresoSemana): string {
  return `${hechos}/${total}`;
}

/** Progreso para el cierre del día: incluye la sesión que se cierra aunque todavía no esté en la lista. */
export function calcularProgresoAlCerrar(
  dias: readonly DiaRutinaItem[] | null | undefined,
  sesiones: readonly RegistroSesionSimple[] | null | undefined,
  sesionActual: { id: string; dia_id?: string | null },
  fechaReferencia: Date = new Date(),
): ProgresoSemana | undefined {
  if (!dias || dias.length === 0) return undefined;
  const lista = [...(sesiones ?? [])];
  if (sesionActual.dia_id && !lista.some((s) => s.id === sesionActual.id)) {
    lista.push({ id: sesionActual.id, dia_id: sesionActual.dia_id, fecha: fechaReferencia.toISOString() });
  }
  return calcularProgresoSemana(dias, lista, fechaReferencia);
}

/** «Repetible · cuando quieras» o «Repetible · 2× esta semana». */
export function subtituloRepetible(vecesSemana: number): string {
  return `Repetible · ${vecesSemana > 0 ? `${vecesSemana}× esta semana` : "cuando quieras"}`;
}

/**
 * Función pura: determina el día natural que "Te toca hoy".
 * Es el primer día de la secuencia (sin repetibles) que no registra ninguna sesión esta semana.
 */
export function calcularTeTocaHoy(
  dias: DiaRutinaItem[],
  diaIdsHechosEstaSemana: Set<string> | string[],
): DiaRutinaItem | null {
  const hechosSet = diaIdsHechosEstaSemana instanceof Set
    ? diaIdsHechosEstaSemana
    : new Set(diaIdsHechosEstaSemana);

  return diasDeSecuencia(dias).find((d) => !hechosSet.has(d.id)) ?? null;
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
  /** X, N y repetibles de la semana (`diasHechosCount`, `totalDias` y `semanaCompleta` salen de acá). */
  progreso: ProgresoSemana;
  /** Todos los días del plan son repetibles: no hay «te toca», el alumno elige. */
  soloRepetibles: boolean;
}

/**
 * Calcula los estados de cada día de la rutina para la semana actual:
 * - DONE: día hecho esta semana.
 * - TODAY: día que se entrena hoy (el natural "Te toca hoy", o el elegido manualmente si hubo cambio).
 * - NEXT: día natural siguiente cuando el alumno ya entrenó hoy o la semana está completa ("Próximo día").
 * - PENDING_SKIPPED: el día natural que tocaba y fue salteado temporalmente ("Pendiente · te toca el próximo").
 * - PENDING: pendiente normal.
 * - REPEATABLE: día repetible (GOZS-1711); nunca queda DONE, ni es "te toca"; sus sesiones suman a X (regla A).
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
      progreso: calcularProgresoSemana([], []),
      soloRepetibles: false,
    };
  }

  const progreso = calcularProgresoSemana(dias, sesionesSemana, fechaReferencia);
  const repetibles = new Set(dias.filter((d) => d.repetible).map((d) => d.id));
  const vecesPorRepetible = new Map<string, number>();
  for (const s of sesionesUnicasDeLaSemana(sesionesSemana, fechaReferencia)) {
    if (repetibles.has(s.dia_id)) vecesPorRepetible.set(s.dia_id, (vecesPorRepetible.get(s.dia_id) ?? 0) + 1);
  }
  // Los repetibles no participan de la secuencia: hacer uno hoy no convierte «Te toca hoy» en «Próximo».
  const sesionesValidas = sesionesSemana.filter(
    (s) => esFechaEnSemanaActual(s.fecha, fechaReferencia) && !repetibles.has(s.dia_id),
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
    ? ordenados.find((d) => d.id === diaElegidoHoyId && !d.repetible)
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

    if (dia.repetible) {
      const vecesSemana = vecesPorRepetible.get(dia.id) ?? 0;
      return {
        ...dia,
        ejerciciosCount,
        duracionMinutos,
        estado: "REPEATABLE" as const,
        subtitulo: subtituloRepetible(vecesSemana),
        esSiguiente: false,
        vecesSemana,
      };
    }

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
      // Ya entrenó hoy o la semana está completa (sin cambio manual): es "Próximo", no "Te toca hoy".
      const esProximo = !cambioValido && (yaEntrenoHoy || progreso.completa);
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

  const tiempo = (s: RegistroSesionSimple) => new Date(s.fecha ?? 0).getTime();
  const ultimaSesionHoy = sesionesHoy.reduce<RegistroSesionSimple | null>(
    (ult, s) => (!ult || tiempo(s) >= tiempo(ult) ? s : ult),
    null,
  );
  const diaHechoHoy = ultimaSesionHoy
    ? (ordenados.find((d) => d.id === ultimaSesionHoy.dia_id) ?? null)
    : null;
  // Con la secuencia terminada, el próximo es el primero de la secuencia (aunque falten repetibles para X ≥ N).
  const diaProximo = diaTeTocaHoy ?? diasDeSecuencia(ordenados)[0] ?? null;

  return {
    diasConEstado,
    diaTeTocaHoy,
    diaActivoHoy,
    cambioDeDia: cambioValido,
    diasHechosCount: progreso.hechos,
    totalDias: progreso.total,
    yaEntrenoHoy,
    semanaCompleta: progreso.completa,
    diaHechoHoy,
    diaProximo,
    progreso,
    soloRepetibles: progreso.soloRepetibles,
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

/**
 * GOZS-1846: la racha está en riesgo cuando sigue viva (≥ 1 semana) pero todavía no hay sesión en la
 * semana en curso. Devuelve el cierre de esa semana (domingo) o `null` si no hay riesgo.
 */
export function rachaEnRiesgo(
  fechasSesiones: Array<string | Date | null | undefined>,
  hoy: Date = new Date(),
): { cierra: Date } | null {
  if (calcularRachaSemanas(fechasSesiones, hoy) < 1) return null;
  const semana = semanaEnCurso(hoy);
  const entrenoEstaSemana = fechasSesiones.some((raw) => {
    if (!raw) return false;
    const d = typeof raw === "string" ? new Date(raw) : raw;
    return !Number.isNaN(d.getTime()) && d >= semana.inicio && d <= semana.fin;
  });
  return entrenoEstaSemana ? null : { cierra: semana.fin };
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
