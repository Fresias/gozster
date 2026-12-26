import { etiquetaNivelDolor, nivelDesdeEva, tonoNivelDolor } from "@/lib/dolor";
import { diasCalendarioAr, textoHaceDias } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";

/**
 * «Para revisar hoy» de Inicio: cuatro motivos en una sola lista.
 *
 * Criterio con varios motivos: cada filtro cuenta a todos los alumnos que tienen ese motivo, y «Todo»
 * cuenta personas, una vez cada una, con el motivo más prioritario (dolor, cuota vencida, sin rutina, sin
 * entrenar); los demás van escritos en la misma fila («también sin rutina»). Por eso la suma de los
 * filtros puede dar más que «Todo».
 *
 * Orden dentro de cada motivo: dolor por nivel y EVA; cuota, la que venció hace más; sin entrenar, quien
 * lleva más días.
 */
export const TIPOS_PENDIENTE = ["dolor", "cuota", "sin_rutina", "sin_entrenar"] as const;
export type TipoPendiente = (typeof TIPOS_PENDIENTE)[number];

export const ROTULO_PENDIENTE: Readonly<Record<TipoPendiente, string>> = {
  dolor: "Dolor",
  cuota: "Cuota vencida",
  sin_rutina: "Sin rutina",
  sin_entrenar: "Sin entrenar",
};

const TAMBIEN: Readonly<Record<TipoPendiente, string>> = {
  dolor: "con dolor",
  cuota: "cuota vencida",
  sin_rutina: "sin rutina",
  sin_entrenar: "sin entrenar",
};

export interface MolestiaPendiente {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  zona: string;
  eva: number;
  esAlarma: boolean;
  fecha?: string;
}

export interface CuotaPendiente {
  alumnoId: string;
  alumnoNombre: string;
  /** Solo si la cuota está leída: sin ella no se escribe un monto. */
  monto?: number | null;
  fechaVencimiento?: string | null;
}

export interface AlumnoPendiente {
  alumnoId: string;
  alumnoNombre: string;
  ultimoEntreno?: string | null;
}

export interface Pendiente {
  clave: string;
  tipo: TipoPendiente;
  alumnoId: string;
  alumnoNombre: string;
  insignia: string;
  tono: "danger" | "warning" | "neutral";
  detalle: string;
  /** GOZS-1742: días desde el vencimiento (cuota) o desde el último entreno (sin entrenar); null, sin dato. */
  dias?: number | null;
}

export interface PendientesHoy {
  todo: Pendiente[];
  porTipo: Record<TipoPendiente, Pendiente[]>;
}

/** Molestias de la base que siguen pendientes, en la forma de «Para revisar». */
export function molestiasPendientes(
  dolores: readonly {
    id: string;
    alumno_id?: string | null;
    alumno_nombre?: string | null;
    zona_articular?: string | null;
    eva?: number | null;
    estado?: string | null;
    severidad?: string | null;
    fecha_reporte?: string | null;
  }[],
): MolestiaPendiente[] {
  return dolores
    .filter((m) => !m.estado || String(m.estado).toUpperCase() === "PENDIENTE")
    .map((m) => ({
      id: m.id,
      // Sin alumno, cada reporte cuenta por separado.
      alumnoId: m.alumno_id || m.id,
      alumnoNombre: m.alumno_nombre || "Alumno",
      zona: m.zona_articular || "Articular",
      eva: typeof m.eva === "number" ? m.eva : 5,
      esAlarma: Boolean((m as { es_sintoma_alarma?: boolean }).es_sintoma_alarma || m.severidad === "CRITICA"),
      fecha: m.fecha_reporte ?? undefined,
    }));
}

const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const mayusculaInicial = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();

/** «hoy», «ayer», «hace 5 días»; una fecha que no es ISO se escribe como llegó. */
function hace(fecha: string | null | undefined): string | null {
  if (!fecha) return null;
  const dias = diasCalendarioAr(fecha);
  return dias === null ? fecha : minuscula(textoHaceDias(Math.max(0, dias)));
}

function detalleCuota(c: CuotaPendiente): string {
  const dias = c.fechaVencimiento ? diasCalendarioAr(c.fechaVencimiento) : null;
  const vencio = dias !== null && dias >= 0 ? `venció ${minuscula(textoHaceDias(dias))}` : null;
  const partes = [typeof c.monto === "number" && c.monto > 0 ? formatearDinero(c.monto) : null, vencio].filter(Boolean);
  return partes.length > 0 ? mayusculaInicial(partes.join(" · ")) : "Tiene una cuota sin pagar";
}

/** Deja una fila por alumno: la primera, que ya viene ordenada por prioridad. */
function unaPorAlumno(filas: Pendiente[]): Pendiente[] {
  const vistos = new Set<string>();
  return filas.filter((f) => !vistos.has(f.alumnoId) && Boolean(vistos.add(f.alumnoId)));
}

const antiguedad = (fecha: string | null | undefined): number => (fecha ? diasCalendarioAr(fecha) : null) ?? -1;

export function armarPendientes(entrada: {
  molestias: readonly MolestiaPendiente[];
  cuotas: readonly CuotaPendiente[];
  sinRutina: readonly AlumnoPendiente[];
  sinEntrenar: readonly AlumnoPendiente[];
}): PendientesHoy {
  const peso = { alto: 2, medio: 1, bajo: 0 } as const;
  const dolor = entrada.molestias
    .map((m) => ({ m, nivel: nivelDesdeEva(m.eva, m.esAlarma) }))
    .sort((a, b) => peso[b.nivel] - peso[a.nivel] || b.m.eva - a.m.eva)
    .map(({ m, nivel }): Pendiente => ({
      clave: `dolor-${m.id}`,
      tipo: "dolor",
      alumnoId: m.alumnoId,
      alumnoNombre: m.alumnoNombre,
      insignia: `Dolor ${etiquetaNivelDolor(nivel)}`,
      tono: tonoNivelDolor(nivel),
      detalle: [mayuscula(m.zona), `EVA ${m.eva}`, hace(m.fecha)].filter(Boolean).join(" · "),
    }));
  const cuota = [...entrada.cuotas]
    .sort((a, b) => antiguedad(b.fechaVencimiento) - antiguedad(a.fechaVencimiento))
    .map((c): Pendiente => ({
      clave: `cuota-${c.alumnoId}`,
      tipo: "cuota",
      alumnoId: c.alumnoId,
      alumnoNombre: c.alumnoNombre,
      insignia: "Cuota vencida",
      tono: "danger",
      detalle: detalleCuota(c),
      dias: c.fechaVencimiento ? Math.max(0, diasCalendarioAr(c.fechaVencimiento) ?? 0) : null,
    }));
  const sinRutina = entrada.sinRutina.map((a): Pendiente => ({
    clave: `sin_rutina-${a.alumnoId}`,
    tipo: "sin_rutina",
    alumnoId: a.alumnoId,
    alumnoNombre: a.alumnoNombre,
    insignia: "Sin rutina",
    tono: "neutral",
    detalle: "No tiene una rutina asignada",
  }));
  // Quien nunca entrenó va primero.
  const sinEntrenar = [...entrada.sinEntrenar]
    .sort((a, b) => (b.ultimoEntreno ? antiguedad(b.ultimoEntreno) : Infinity) - (a.ultimoEntreno ? antiguedad(a.ultimoEntreno) : Infinity) || 0)
    .map((a): Pendiente => ({
      clave: `sin_entrenar-${a.alumnoId}`,
      tipo: "sin_entrenar",
      alumnoId: a.alumnoId,
      alumnoNombre: a.alumnoNombre,
      insignia: "Sin entrenar",
      tono: "neutral",
      detalle: a.ultimoEntreno ? `Último entreno ${hace(a.ultimoEntreno)}` : "Nunca entrenó",
      dias: a.ultimoEntreno ? Math.max(0, diasCalendarioAr(a.ultimoEntreno) ?? 0) : null,
    }));

  const porTipo: PendientesHoy["porTipo"] = {
    dolor: unaPorAlumno(dolor),
    cuota: unaPorAlumno(cuota),
    sin_rutina: unaPorAlumno(sinRutina),
    sin_entrenar: unaPorAlumno(sinEntrenar),
  };
  const motivos = new Map<string, TipoPendiente[]>();
  for (const tipo of TIPOS_PENDIENTE)
    for (const f of porTipo[tipo]) motivos.set(f.alumnoId, [...(motivos.get(f.alumnoId) ?? []), tipo]);
  const todo = unaPorAlumno(TIPOS_PENDIENTE.flatMap((t) => porTipo[t])).map((f) => {
    const otros = (motivos.get(f.alumnoId) ?? []).filter((t) => t !== f.tipo);
    return otros.length > 0 ? { ...f, detalle: `${f.detalle} · también ${otros.map((t) => TAMBIEN[t]).join(" y ")}` } : f;
  });
  return { todo, porTipo };
}
