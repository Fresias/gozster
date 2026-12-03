export interface VolumeBlock {
  series: number;
  reps: number;
  peso: number;
}

export type SetType = 'WARMUP' | 'NORMAL' | 'FAILURE' | 'DROPSET' | 'W' | 'N' | 'F' | 'D';

/**
 * Estimación de 1RM con fórmula de Epley:
 * 1RM = Peso * (1 + Reps / 30)
 */
export function calculateEpley1RM(peso: number, reps: number): number {
  if (!Number.isFinite(peso) || !Number.isFinite(reps) || peso <= 0 || reps <= 0) {
    return 0;
  }
  return peso * (1 + reps / 30);
}

/**
 * Estimación de 1RM con fórmula de Brzycki:
 * 1RM = Peso / (1.0278 - 0.0278 * Reps)
 */
export function calculateBrzycki1RM(peso: number, reps: number): number {
  if (!Number.isFinite(peso) || !Number.isFinite(reps) || peso <= 0 || reps <= 0) {
    return 0;
  }
  const denominator = 1.0278 - 0.0278 * reps;
  if (denominator <= 0) {
    return 0;
  }
  return peso / denominator;
}

export interface SerieReferencia1RM {
  peso_kg: number;
  reps_hechas: number;
  set_type?: string | null;
  atipica?: boolean;
  completada?: boolean;
}

export interface Historial1RMInput {
  ultimaVez?: {
    series?: ReadonlyArray<SerieReferencia1RM>;
    sesiones?: ReadonlyArray<{ series: ReadonlyArray<SerieReferencia1RM> }>;
  } | null;
  marcas?: {
    frontera?: ReadonlyArray<{ peso_kg: number; reps_hechas: number }>;
  } | null;
  series?: ReadonlyArray<SerieReferencia1RM>;
}

export interface OpcionesEstimarPeso {
  rpeObjetivo?: number | null;
  pasoKg?: number;
}

/**
 * 1RM real de una serie (GH #794):
 * - Si reps === 1, devuelve el peso exacto (100 kg × 1 = 100 kg, sin desvío de Epley).
 * - Si reps > 1, aplica Epley: peso * (1 + reps / 30).
 */
export function calcular1RMSerie(pesoKg: number, reps: number): number {
  if (!Number.isFinite(pesoKg) || !Number.isFinite(reps) || pesoKg <= 0 || reps < 1) {
    return 0;
  }
  if (reps === 1) {
    return pesoKg;
  }
  return calculateEpley1RM(pesoKg, reps);
}

function esWarmupTipo(setType?: string | null): boolean {
  const t = (setType ?? "").toUpperCase();
  return t === "W" || t === "WARMUP";
}

/**
 * Calcula el máximo 1RM histórico de un ejercicio a partir de `ultimaVez`, `marcas` y series válidas.
 * Excluye calentamiento (W/WARMUP), series atípicas, no completadas, peso <= 0 o reps < 1.
 * Devuelve null si no hay registros previos válidos.
 */
export function calcular1RMHistorico(input: Historial1RMInput | null | undefined): number | null {
  if (!input) return null;
  let max1RM = 0;

  const evaluarSerie = (s: SerieReferencia1RM) => {
    if (s.completada === false || s.atipica || esWarmupTipo(s.set_type)) return;
    if (!Number.isFinite(s.peso_kg) || !Number.isFinite(s.reps_hechas)) return;
    if (s.peso_kg <= 0 || s.reps_hechas < 1) return;
    const rm = calcular1RMSerie(s.peso_kg, s.reps_hechas);
    if (rm > max1RM) max1RM = rm;
  };

  if (input.ultimaVez?.series) {
    for (const s of input.ultimaVez.series) evaluarSerie(s);
  }
  if (input.ultimaVez?.sesiones) {
    for (const sesion of input.ultimaVez.sesiones) {
      for (const s of sesion.series) evaluarSerie(s);
    }
  }
  if (input.marcas?.frontera) {
    for (const f of input.marcas.frontera) {
      evaluarSerie({ peso_kg: f.peso_kg, reps_hechas: f.reps_hechas });
    }
  }
  if (input.series) {
    for (const s of input.series) evaluarSerie(s);
  }

  return max1RM > 0 ? max1RM : null;
}

/**
 * Función inversa de Epley con ajuste opcional por RPE objetivo (GH #794):
 * - Solo cuando `rpeObjetivo` es un número explícito en [1, 10]: rir = max(0, 10 - rpeObjetivo).
 * - Si `rpeObjetivo` es null/undefined: rir = 0 (repsEfectivas = targetReps).
 * - Si repsEfectivas <= 1 -> oneRepMaxKg; si > 1 -> oneRepMaxKg / (1 + repsEfectivas / 30).
 * - Redondeo práctico: pasoKg si se provee; si no, 2.5 kg para >= 20 kg, 1 kg para [10, 20) kg y 0.5 kg para < 10 kg.
 */
export function estimarPesoParaReps(
  oneRepMaxKg: number,
  targetReps: number,
  opciones?: OpcionesEstimarPeso,
): number {
  if (!Number.isFinite(oneRepMaxKg) || oneRepMaxKg <= 0 || !Number.isFinite(targetReps) || targetReps < 1) {
    return 0;
  }

  const rpe = opciones?.rpeObjetivo;
  const rir =
    typeof rpe === "number" && Number.isFinite(rpe) && rpe >= 1 && rpe <= 10
      ? Math.max(0, 10 - rpe)
      : 0;
  const repsEfectivas = targetReps + rir;
  const pesoBruto = repsEfectivas <= 1 ? oneRepMaxKg : oneRepMaxKg / (1 + repsEfectivas / 30);

  const pasoExplicito = opciones?.pasoKg;
  const paso =
    typeof pasoExplicito === "number" && Number.isFinite(pasoExplicito) && pasoExplicito > 0
      ? pasoExplicito
      : pesoBruto >= 20
        ? 2.5
        : pesoBruto >= 10
          ? 1
          : 0.5;

  const redondeado = Math.max(0, Math.round(pesoBruto / paso) * paso);
  return Math.round(redondeado * 100) / 100;
}

/**
 * Cálculo de volumen total de un bloque:
 * Volumen = Series * Reps * Peso
 */
export function calculateBlockVolume(
  series: number,
  reps: number,
  peso: number,
): number {
  if (
    !Number.isFinite(series) ||
    !Number.isFinite(reps) ||
    !Number.isFinite(peso) ||
    series <= 0 ||
    reps <= 0 ||
    peso <= 0
  ) {
    return 0;
  }
  return series * reps * peso;
}

/**
 * Cálculo de tonelaje total semanal / por sesión:
 * Tonelaje = Σ (Series * Reps * Peso)
 */
export function calculateTotalTonnage(blocks: readonly VolumeBlock[]): number {
  return blocks.reduce(
    (sum, block) =>
      sum + calculateBlockVolume(block.series, block.reps, block.peso),
    0,
  );
}

/**
 * Hevy Double Volume (Volumen Efectivo):
 * Suma estrictamente peso * reps excluyendo series de calentamiento ('WARMUP' o 'W').
 */
export function calculateEffectiveVolume(
  sets: readonly {
    peso_kg: number;
    reps_hechas: number;
    set_type?: string;
    completada?: boolean;
  }[],
): number {
  return sets.reduce((acc, s) => {
    // Si completada está definida y es false, ignorar
    if (s.completada === false) return acc;
    // Excluir series de calentamiento
    const type = (s.set_type || 'NORMAL').toUpperCase();
    if (type === 'WARMUP' || type === 'W') return acc;
    if (s.peso_kg <= 0 || s.reps_hechas <= 0) return acc;
    return acc + s.peso_kg * s.reps_hechas;
  }, 0);
}

export const calcularVolumenEfectivo = calculateEffectiveVolume;

export interface WarmupSetProgression {
  setNumber: number;
  peso_kg: number;
  reps: number;
  percentage: number;
  descripcion: string;
  set_type: 'WARMUP';
}

/**
 * Hevy WarmupCalculator:
 * A partir del peso de trabajo programado (ej. 100 kg), calcula automáticamente 4 series progresivas:
 * - Serie 1: Barra sola (20 kg) × 10 reps
 * - Serie 2: 50% × 5 reps
 * - Serie 3: 75% × 3 reps
 * - Serie 4: 90% × 1 rep (activación del SNC)
 */
export function calculateWarmupSets(
  targetWeightKg: number,
  barWeightKg: number = 20,
): WarmupSetProgression[] {
  if (targetWeightKg <= barWeightKg) {
    return [
      {
        setNumber: 1,
        peso_kg: barWeightKg,
        reps: 10,
        percentage: 0,
        descripcion: 'Barra sola (movilidad y técnica)',
        set_type: 'WARMUP',
      },
    ];
  }

  const roundToQuarter = (val: number) => Math.max(barWeightKg, Math.round(val / 2.5) * 2.5);

  return [
    {
      setNumber: 1,
      peso_kg: barWeightKg,
      reps: 10,
      percentage: 0,
      descripcion: 'Barra sola (activación articular)',
      set_type: 'WARMUP',
    },
    {
      setNumber: 2,
      peso_kg: roundToQuarter(targetWeightKg * 0.5),
      reps: 5,
      percentage: 50,
      descripcion: '50% (aproximación inicial)',
      set_type: 'WARMUP',
    },
    {
      setNumber: 3,
      peso_kg: roundToQuarter(targetWeightKg * 0.75),
      reps: 3,
      percentage: 75,
      descripcion: '75% (activación motora)',
      set_type: 'WARMUP',
    },
    {
      setNumber: 4,
      peso_kg: roundToQuarter(targetWeightKg * 0.9),
      reps: 1,
      percentage: 90,
      descripcion: '90% (potenciación SNC previa a series efectivas)',
      set_type: 'WARMUP',
    },
  ];
}

export interface PlateCount {
  weight: number;
  count: number;
}

export type BarbellWeightKg = 20 | 15 | 10;

export interface BarbellOption {
  id: string;
  name: string;
  shortName: string;
  weightKg: BarbellWeightKg;
  description: string;
}

export const BARBELL_OPTIONS: readonly BarbellOption[] = [
  {
    id: 'olympic-20',
    name: 'Olímpica estándar (20 kg)',
    shortName: 'Olímpica 20 kg',
    weightKg: 20,
    description: 'Barra olímpica masculina estándar (2.2 m / 20 kg)',
  },
  {
    id: 'semi-15',
    name: 'Semi-olímpica / Femenina (15 kg)',
    shortName: 'Semi-olímpica 15 kg',
    weightKg: 15,
    description: 'Barra semi-olímpica o técnica femenina (2.0 m / 15 kg)',
  },
  {
    id: 'short-10',
    name: 'Barra corta / Estándar común (10 kg)',
    shortName: 'Barra corta 10 kg',
    weightKg: 10,
    description: 'Barra recta estándar de gimnasio comercial (10 kg)',
  },
] as const;

/**
 * Normaliza y asienta el peso total efectivo real levantado en la barra:
 * Peso Total = Peso Barra + 2 * Peso Por Lado
 *
 * Evita registrar falsos PRs o distorsión de tonelaje cuando un atleta entrena
 * con barras más livianas (ej. tirar 30 kg por lado en barra de 10 kg equivale
 * a 70 kg totales, lo cual no debe distorsionar récords respecto a una barra de 20 kg).
 */
export function calculateEffectiveTotalWeight(
  barWeightKg: number,
  perSideWeightKg: number,
): number {
  if (barWeightKg < 0 || perSideWeightKg < 0) return 0;
  return Math.round((barWeightKg + 2 * perSideWeightKg) * 100) / 100;
}

export interface PlateCalculatorResult {
  barWeightKg: number;
  totalWeightKg: number;
  perSideWeightKg: number;
  platesPerSide: PlateCount[];
  remainderKg: number;
}

/**
 * Hevy PlateCalculator:
 * Desglosa visualmente qué discos exactos colocar por lado en la barra activa (20, 15 o 10 kg)
 * Opciones estándar de discos: 25, 20, 15, 10, 5, 2.5, 1.25 kg.
 */
export function calculateBarbellPlates(
  totalWeightKg: number,
  barWeightKg: number = 20,
  availablePlates: number[] = [25, 20, 15, 10, 5, 2.5, 1.25],
): PlateCalculatorResult {
  const safeBarWeight = Math.max(0, barWeightKg);
  const target = Math.max(safeBarWeight, totalWeightKg);
  let perSideNeeded = Math.round(((target - safeBarWeight) / 2) * 100) / 100;
  const sortedPlates = [...availablePlates].sort((a, b) => b - a);

  const platesPerSide: PlateCount[] = [];
  let currentNeeded = perSideNeeded;

  for (const plate of sortedPlates) {
    if (currentNeeded >= plate) {
      const count = Math.floor(currentNeeded / plate);
      platesPerSide.push({ weight: plate, count });
      currentNeeded = Math.round((currentNeeded - count * plate) * 100) / 100;
    }
  }

  return {
    barWeightKg: safeBarWeight,
    totalWeightKg: target,
    perSideWeightKg: perSideNeeded,
    platesPerSide,
    remainderKg: currentNeeded,
  };
}

export interface HealthScoreResult {
  score: number;
  status: 'GREEN' | 'YELLOW' | 'RED';
  colorClass: string;
  badgeLabel: string;
}

/**
 * GOZSter Semáforo de Salud del Alumno (SH in [0, 100]):
 * SH = 0.40 * AdherenciaEntreno + 0.30 * FrecuenciaSemanal + 0.20 * InteraccionChat + 0.10 * EstadoCuota
 * - Verde (SH >= 75): Alumno constante, rutinas registradas en los últimos 4 días.
 * - Amarillo (50 <= SH < 75): 5-7 días sin entrenar o cuota por vencer en menos de 5 días.
 * - Rojo (SH < 50): Más de 8 días de inactividad o cuota vencida.
 */
export function calculateStudentHealthScore(params: {
  adherencia: number; // 0 - 100
  frecuencia: number; // 0 - 100
  interaccionChat: number; // 0 - 100
  estadoCuota: number; // 0 - 100 (100 = al día, 50 = por vencer, 0 = vencida)
}): HealthScoreResult {
  const clamp = (v: number) => Math.max(0, Math.min(100, v));

  const adh = clamp(params.adherencia);
  const freq = clamp(params.frecuencia);
  const chat = clamp(params.interaccionChat);
  const cuota = clamp(params.estadoCuota);

  const rawScore = 0.4 * adh + 0.3 * freq + 0.2 * chat + 0.1 * cuota;
  const score = Math.round(rawScore * 10) / 10;

  if (score >= 75) {
    return {
      score,
      status: 'GREEN',
      colorClass: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
      badgeLabel: 'Excelente Adherencia',
    };
  }

  if (score >= 50) {
    return {
      score,
      status: 'YELLOW',
      colorClass: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
      badgeLabel: 'Atención Requerida',
    };
  }

  return {
    score,
    status: 'RED',
    colorClass: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
    badgeLabel: 'Riesgo de Deserción',
  };
}

/**
 * Generador de enlace WhatsApp 1-Clic con copy predefinido dinámico para reactivación de alumnos:
 */
export function generateWhatsAppReactivationUrl(params: {
  phone?: string | null;
  studentName: string;
  daysInactive?: number;
  routineName?: string;
  coachName?: string;
}): string {
  const cleanPhone = (params.phone || '').replace(/\D/g, '');
  const coach = params.coachName || 'tu Coach';
  const routine = params.routineName ? ` de "${params.routineName}"` : '';
  const days = params.daysInactive || 7;

  const message = `Hola ${params.studentName}! Te escribe ${coach} de GOZSter. Vi que pasaron ${days} días desde tu última sesión${routine}. ¿Cómo viene esa semana? ¿Querés que adaptemos la carga o los días para retomarlo con todo hoy?`;

  const encodedMsg = encodeURIComponent(message);
  if (cleanPhone) {
    return `https://wa.me/${cleanPhone}?text=${encodedMsg}`;
  }
  return `https://wa.me/?text=${encodedMsg}`;
}

export type WhatsAppTemplateType = 'cuota' | 'inactividad' | 'record';

/**
 * Templates de WhatsApp en tono de profesor argentino (Fat-Finger Friendly):
 * - Cuota: "Hola [Nombre]! Che, cómo andás? Te aviso que se te vence la cuota estos días. Te paso el alias así quedás al día?"
 * - Inactividad: "Hola crack! Cómo va? Che, vi que hace unos días no te das una vuelta por el gym. Venís bien con los tiempos o querés que ajustemos la rutina?"
 * - Récord: "Hola [Nombre]! Tremendo el récord que clavaste en [Ejercicio], felicitaciones fiera! A seguir metiéndole 💪"
 */
export function generateWhatsAppArgentinoUrl(params: {
  phone?: string | null;
  studentName: string;
  type: WhatsAppTemplateType;
  exerciseName?: string;
}): { url: string; message: string } {
  const cleanPhone = (params.phone || '').replace(/\D/g, '');
  let message = '';

  switch (params.type) {
    case 'cuota':
      message = `Hola ${params.studentName}! Che, cómo andás? Te aviso que se te vence la cuota estos días. Te paso el alias así quedás al día?`;
      break;
    case 'inactividad':
      message = `Hola crack! Cómo va? Che, vi que hace unos días no te das una vuelta por el gym. Venís bien con los tiempos o querés que ajustemos la rutina?`;
      break;
    case 'record':
      message = `Hola ${params.studentName}! Tremendo el récord que clavaste en ${params.exerciseName || 'tu levantamiento'}, felicitaciones fiera! A seguir metiéndole 💪`;
      break;
  }

  const encodedMsg = encodeURIComponent(message);
  const url = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodedMsg}`
    : `https://wa.me/?text=${encodedMsg}`;

  return { url, message };
}

// Re-exportación de cálculo de progresión de cargas y 1RM derivado (GOZS-371)
export {
  estimar1RM,
  calcularProgresion,
  esSerieEfectiva,
  esSerieCalentamiento,
  type ProgresionEjercicio,
  type ResultadoProgresion,
  type TendenciaCarga,
  type TopSetInfo,
  type EjercicioExcluido,
  type OpcionesProgresion,
} from './progresion';

// Re-exportación de utilidades de RPE piramidal y series (GOZS-418)
export {
  parsePyramidRpeSteps,
  parseTargetRpe,
  validarRpeObjetivo,
  parsePyramidSeriesCount,
} from './routine-helpers';



