// Guardas de plausibilidad en registro de series (peso/reps/RPE) en app móvil (GOZS-200 / GH #794).
// Previene que typos (200 en vez de 20, 1e3, comas, etc.) contaminen volumen, 1RM, récords y alertas.

import { calcular1RMSerie, estimarPesoParaReps } from "@/lib/strength-metrics";

export type ZonaPlausibilidad = "salto_grande" | "typo";

export interface EntradaSerieRaw {
  peso: string | number;
  reps: string | number;
  rpe?: string | number | null;
}

export interface EntradaNormalizada {
  valido: boolean;
  peso?: number;
  reps?: number;
  rpe?: number | null;
  error?: string;
}

export type ResultadoPlausibilidad =
  | { estado: "valido"; peso: number; reps: number; rpe: number | null }
  | { estado: "bloqueado"; error: string }
  | {
      estado: "requiere_confirmacion";
      peso: number;
      reps: number;
      rpe: number | null;
      ultimoPeso: number;
      encabezado?: string;
      mensaje: string;
      zona: ZonaPlausibilidad;
      esAtipicaAlConfirmar: boolean;
    };

export interface EvaluacionPlausibilidadParams extends EntradaSerieRaw {
  historialPesos?: number[];
  ultimoPeso?: number | null;
  rmHistorico?: number | null;
  rpeObjetivo?: number | null;
  musculos?: string[] | string | null;
  nombreEjercicio?: string;
}

// Normaliza y valida formato de peso, reps y RPE (rechaza notación científica, negativos, etc.)
export function normalizarEntradaSerie(
  peso: string | number,
  reps: string | number,
  rpe?: string | number | null,
): EntradaNormalizada {
  const parseNum = (val: string | number, permitirDecimal: boolean): number | null => {
    if (typeof val === "number") return isNaN(val) || !Number.isFinite(val) ? null : val;
    if (typeof val !== "string") return null;
    const s = val.trim();
    if (!s || /[eE]/.test(s)) return null;
    const norm = s.replace(",", ".");
    const re = permitirDecimal ? /^-?\d+(\.\d+)?$/ : /^-?\d+$/;
    if (!re.test(norm)) return null;
    const n = Number(norm);
    return Number.isFinite(n) ? n : null;
  };

  const p = parseNum(peso, true);
  if (p === null || p < 0) return { valido: false, error: "Peso inválido (no se permite negativo, vacío ni notación científica)" };

  const r = parseNum(reps, false);
  if (r === null || r < 0 || r > 100) return { valido: false, error: "Las repeticiones deben ser un número entero entre 0 y 100" };

  let rp: number | null = null;
  if (rpe !== undefined && rpe !== null && String(rpe).trim() !== "") {
    rp = parseNum(rpe, true);
    if (rp === null || rp < 1 || rp > 10) return { valido: false, error: "El RPE debe estar entre 1 y 10" };
  }

  return { valido: true, peso: p, reps: r, rpe: rp };
}

export function calcularMediana(valores: number[]): number {
  if (!valores.length) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  const mid = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 !== 0 ? ordenados[mid]! : (ordenados[mid - 1]! + ordenados[mid]!) / 2;
}

const GRUPOS_PEQUENOS = [
  { clave: "bicep", etiqueta: "bíceps" },
  { clave: "hombro", etiqueta: "hombro" },
  { clave: "deltoid", etiqueta: "hombro" },
  { clave: "antebrazo", etiqueta: "antebrazo" },
];

// GOZS-1616: decide el PRIMER músculo principal (los demás asisten: tríceps y deltoides en un press de banca).
// El nombre del ejercicio es solo el respaldo cuando no hay músculos cargados.
function grupoMuscularPequeno(musculos?: string[] | string | null, nombre?: string): string | null {
  const lista = Array.isArray(musculos) ? musculos : (musculos ?? "").split(",");
  const texto = (lista.find((m) => m.trim()) ?? nombre ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return GRUPOS_PEQUENOS.find((g) => texto.includes(g.clave))?.etiqueta ?? null;
}

export function esGrupoMuscularPequeno(musculos?: string[] | string | null, nombre?: string): boolean {
  return grupoMuscularPequeno(musculos, nombre) !== null;
}

function formatearPesoMensaje(peso: number): string {
  return String(Number(peso.toFixed(2))).replace(".", ",");
}

// Función pura principal: evalúa topes duros, 3 zonas por 1RM histórico y atipicidad.
export function evaluarPlausibilidadSerie(params: EvaluacionPlausibilidadParams): ResultadoPlausibilidad {
  const norm = normalizarEntradaSerie(params.peso, params.reps, params.rpe);
  if (!norm.valido) return { estado: "bloqueado", error: norm.error! };
  const { peso: p, reps: r, rpe: rp } = norm as { peso: number; reps: number; rpe: number | null };

  const historial = (params.historialPesos ?? []).filter((w) => w >= 0);
  const rmHistorico =
    typeof params.rmHistorico === "number" && Number.isFinite(params.rmHistorico) && params.rmHistorico > 0
      ? params.rmHistorico
      : null;

  // Evaluación en 3 zonas basada en 1RM histórico (GH #794)
  if (rmHistorico !== null) {
    // Tope duro alineado al CHECK de DB (<= 1000 kg) para que typos ×10 como 750 kg × 10 caigan en Zona 3 con "¡EPA!" y no bloqueen en 500 kg.
    if (p > 1000) {
      return { estado: "bloqueado", error: `El peso (${formatearPesoMensaje(p)} kg) supera el tope máximo de 1000 kg.` };
    }
    const repsBase = Math.max(1, r);
    const rmSerie = calcular1RMSerie(p, r);
    const estimadoRedondeado = estimarPesoParaReps(rmHistorico, repsBase, {
      rpeObjetivo: params.rpeObjetivo,
    });
    const pesoEstimadoParaReps =
      estimadoRedondeado > 0 ? estimadoRedondeado : rmHistorico / (1 + repsBase / 30);

    const ratioRm = rmSerie / rmHistorico;
    const ratioPeso = pesoEstimadoParaReps > 0 ? p / pesoEstimadoParaReps : 0;
    const deltaPeso = p - pesoEstimadoParaReps;
    const ult = params.ultimoPeso ?? historial[historial.length - 1] ?? pesoEstimadoParaReps;
    const mensaje = `${formatearPesoMensaje(p)}kg x ${r}, ¿Lo confirmás como marca real?`;

    // Zona 3 — Typo evidente (ratio 1RM >= 2.0, typo ×10 o typo ×0.1) -> confirma con atipica = true
    const esZona3 =
      ratioRm >= 2.0 ||
      (pesoEstimadoParaReps > 0 && ratioPeso >= 8.5) ||
      (p > 0 && pesoEstimadoParaReps > 0 && ratioPeso <= 0.15);
    if (esZona3) {
      return {
        estado: "requiere_confirmacion",
        peso: p,
        reps: r,
        rpe: rp,
        ultimoPeso: ult,
        encabezado: "¡EPA! ¿Se te escapó un número?",
        mensaje,
        zona: "typo",
        esAtipicaAlConfirmar: true,
      };
    }

    // Zona 2 — Salto grande (1.30 < ratio 1RM < 2.0 y delta >= 10 kg) -> confirma con atipica = false + PR
    const esZona2 = ratioRm > 1.3 && ratioRm < 2.0 && deltaPeso >= 10;
    if (esZona2) {
      return {
        estado: "requiere_confirmacion",
        peso: p,
        reps: r,
        rpe: rp,
        ultimoPeso: ult,
        mensaje,
        zona: "salto_grande",
        esAtipicaAlConfirmar: false,
      };
    }

    // Zona 1 — PR normal / plausible -> guarda directo sin cartel
    return { estado: "valido", peso: p, reps: r, rpe: rp };
  }

  if (p > 500) return { estado: "bloqueado", error: `El peso (${formatearPesoMensaje(p)} kg) supera el tope máximo de 500 kg.` };

  if (historial.length === 0) {
    const grupo = grupoMuscularPequeno(params.musculos, params.nombreEjercicio);
    if (grupo && p > 60) {
      return { estado: "bloqueado", error: `El peso (${formatearPesoMensaje(p)} kg) supera el tope de 60 kg para ${grupo}.` };
    }
    return { estado: "valido", peso: p, reps: r, rpe: rp };
  }

  const med = calcularMediana(historial.slice(-10));
  const ult = params.ultimoPeso ?? historial[historial.length - 1] ?? med;
  if (med > 0) {
    const ratio = p / med;
    const esTypo = ratio > 2.5 || (p > 0 && Math.abs(ratio - 0.1) <= 0.03) || (ratio >= 8.5 && ratio <= 11.5);
    if (esTypo) {
      return {
        estado: "requiere_confirmacion",
        peso: p,
        reps: r,
        rpe: rp,
        ultimoPeso: ult,
        encabezado: "¡EPA! ¿Se te escapó un número?",
        mensaje: `¿Seguro? Tu último fue ${formatearPesoMensaje(ult)} kg`,
        zona: "typo",
        esAtipicaAlConfirmar: true,
      };
    }
  }

  return { estado: "valido", peso: p, reps: r, rpe: rp };
}
