import { etiquetaNivelDolor, nivelDesdeEva, type DolorActivo } from "@/lib/dolor";
import type { EstadoCuota } from "@/lib/estado-cuota";
import { diasCalendarioAr, fechaCorta, textoHaceDias } from "@/lib/fechas-ar";
import { DIAS_SIN_ENTRENAR } from "@/lib/sin-entrenar";

/**
 * «Puesta a punto» de la ficha del alumno: hasta cinco comprobaciones con lo que la ficha ya tiene cargado.
 * Función pura, sin red: no pide nada, ordena lo que ya llegó (ADR-007).
 */

/** `orden`: nada que hacer. `mirar`: conviene revisarlo. `falta`: no está o está vencido. */
export type EstadoPuesta = "orden" | "mirar" | "falta";

/** Cómo se escribe cada estado (también para el lector de pantalla). */
export const TEXTO_ESTADO_PUESTA: Readonly<Record<EstadoPuesta, string>> = {
  orden: "en orden",
  mirar: "para mirar",
  falta: "falta",
};

export type IdLineaPuesta = "cuota" | "rutina" | "semana" | "cuestionario" | "dolor";

/** Panel de la ficha donde se resuelve cada línea (ids de `use-canvas-ficha`). */
export type PanelPuesta = "administracion" | "routine_workbench" | "salud_anamnesis";

export interface LineaPuesta {
  id: IdLineaPuesta;
  estado: EstadoPuesta;
  /** Dice lo mismo que el estado: nunca un «Sin dolor pendiente» al lado de un aviso. */
  rotulo: string;
  /** Dato corto que lo respalda; `null` si no hay nada que agregar. */
  evidencia: string | null;
  panel: PanelPuesta;
  /** Rótulo del botón que lleva a ese panel. */
  accion: string;
}

export interface EntradaPuestaAPunto {
  /**
   * La cuota tal como llegó. `null` = la base no la mandó (quien mira no ve finanzas de este alumno, GOZS-1412):
   * la línea no existe y el contador no la cuenta.
   */
  cuota: { estado: EstadoCuota; vencimiento?: string | null } | null;
  /** Rutina activa (`estado = ACTIVO`); `null` = no tiene. Sin `fechaFin`, vigente sin fecha a la vista. */
  rutina: { fechaFin?: string | null } | null;
  entreno: {
    /** Sesiones de la semana en curso (lunes a domingo, calendario del gimnasio). */
    sesionesSemana: number;
    /** Días de la rutina; `null` = sin objetivo semanal. */
    objetivoSemanal: number | null;
    /** Días calendario desde la última sesión; `null` = no hay ninguna en el último año. */
    diasSinEntrenar: number | null;
    /** El alumno no registró ninguna sesión, nunca. */
    nuncaEntreno: boolean;
    /** Fecha de alta del alumno (`perfiles.created_at`). */
    alta: string | null;
  };
  cuestionario: { respondido: string | null; requerido: boolean };
  dolor: Pick<DolorActivo, "estado" | "eva" | "zona_articular" | "es_sintoma_alarma" | "severidad"> | null;
  hoy: Date;
}

export interface PuestaAPunto {
  lineas: LineaPuesta[];
  enOrden: number;
  total: number;
  /** Lo peor que haya: decide el tono del contador. */
  peor: EstadoPuesta;
  /** «4 de 5 en orden»: cuenta solo las líneas presentes. */
  contador: string;
  /** Una frase llana para el pie del panel. */
  resumen: string;
}

const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();

const CUOTA_PUESTA: Readonly<Record<EstadoCuota, { estado: EstadoPuesta; rotulo: string }>> = {
  AL_DIA: { estado: "orden", rotulo: "Cuota al día" },
  PAGADA: { estado: "orden", rotulo: "Cuota al día" },
  POR_VENCER: { estado: "mirar", rotulo: "Cuota por vencer" },
  VENCIDA: { estado: "falta", rotulo: "Cuota vencida" },
  EN_PAUSA: { estado: "mirar", rotulo: "Membresía en pausa" },
  SIN_PLAN: { estado: "mirar", rotulo: "Sin membresía activa" },
  INACTIVA: { estado: "mirar", rotulo: "Membresía inactiva" },
  BAJA: { estado: "mirar", rotulo: "De baja" },
};

function lineaCuota(cuota: NonNullable<EntradaPuestaAPunto["cuota"]>): LineaPuesta {
  const { estado, rotulo } = CUOTA_PUESTA[cuota.estado];
  const corre = cuota.estado === "AL_DIA" || cuota.estado === "PAGADA" || cuota.estado === "POR_VENCER" || cuota.estado === "VENCIDA";
  const fecha = corre && cuota.vencimiento ? fechaCorta(cuota.vencimiento, "") : "";
  return {
    id: "cuota",
    estado,
    rotulo,
    evidencia: fecha ? `${cuota.estado === "VENCIDA" ? "Venció" : "Vence"} ${fecha}` : null,
    panel: "administracion",
    accion: "Ver membresía",
  };
}

function lineaRutina(rutina: EntradaPuestaAPunto["rutina"], hoy: Date): LineaPuesta {
  const base = { id: "rutina", panel: "routine_workbench", accion: "Ver rutina" } as const;
  if (!rutina) return { ...base, estado: "falta", rotulo: "Sin rutina asignada", evidencia: null };
  const pasados = rutina.fechaFin ? diasCalendarioAr(rutina.fechaFin, hoy) : null;
  if (pasados === null) return { ...base, estado: "orden", rotulo: "Rutina vigente", evidencia: null };
  if (pasados > 0) {
    return { ...base, estado: "mirar", rotulo: "Rutina vencida", evidencia: `Venció ${minuscula(textoHaceDias(pasados))}` };
  }
  const restan = -pasados;
  const vence = restan === 0 ? "Vence hoy" : restan === 1 ? "Vence mañana" : `Vence en ${restan} días`;
  return { ...base, estado: "orden", rotulo: "Rutina vigente", evidencia: vence };
}

function lineaSemana(entreno: EntradaPuestaAPunto["entreno"], hoy: Date): LineaPuesta {
  const { sesionesSemana, objetivoSemanal, diasSinEntrenar, nuncaEntreno, alta } = entreno;
  const base = { id: "semana", panel: "routine_workbench", accion: "Ver registros" } as const;
  if (sesionesSemana > 0) {
    const sesiones = sesionesSemana === 1 ? "sesión" : "sesiones";
    return {
      ...base,
      estado: "orden",
      rotulo: "Entrenó esta semana",
      evidencia: objetivoSemanal ? `${sesionesSemana} de ${objetivoSemanal} sesiones` : `${sesionesSemana} ${sesiones}`,
    };
  }
  if (diasSinEntrenar !== null) {
    const ultimo = `Último entreno ${minuscula(textoHaceDias(Math.max(0, diasSinEntrenar)))}`;
    return diasSinEntrenar > DIAS_SIN_ENTRENAR
      ? { ...base, estado: "mirar", rotulo: "Sin entrenar", evidencia: ultimo }
      : { ...base, estado: "orden", rotulo: `Entrenó en los últimos ${DIAS_SIN_ENTRENAR} días`, evidencia: ultimo };
  }
  if (!nuncaEntreno) return { ...base, estado: "mirar", rotulo: "Sin entrenar", evidencia: "Último entreno hace más de un año" };
  // Sin sesiones: los días se cuentan desde el alta, y sin alta conocida cuenta (como `superaDiasSinEntrenar`).
  const desdeAlta = alta ? diasCalendarioAr(alta, hoy) : null;
  return desdeAlta !== null && desdeAlta <= DIAS_SIN_ENTRENAR
    ? { ...base, estado: "orden", rotulo: "Alta reciente", evidencia: "Todavía no entrenó" }
    : { ...base, estado: "mirar", rotulo: "Sin entrenar", evidencia: "Nunca entrenó" };
}

function lineaCuestionario({ respondido, requerido }: EntradaPuestaAPunto["cuestionario"]): LineaPuesta {
  const base = { id: "cuestionario", panel: "salud_anamnesis", accion: "Ver salud" } as const;
  if (respondido) {
    const fecha = fechaCorta(respondido, "");
    return { ...base, estado: "orden", rotulo: "Cuestionario respondido", evidencia: fecha ? `Respondido ${fecha}` : null };
  }
  return requerido
    ? { ...base, estado: "falta", rotulo: "Cuestionario sin responder", evidencia: "Pedido en el alta" }
    : { ...base, estado: "mirar", rotulo: "Cuestionario sin responder", evidencia: "Opcional" };
}

function lineaDolor(dolor: EntradaPuestaAPunto["dolor"]): LineaPuesta {
  const base = { id: "dolor", panel: "salud_anamnesis", accion: "Ver salud" } as const;
  if (!dolor || dolor.estado === "RESUELTO") {
    return { ...base, estado: "orden", rotulo: "Sin dolor pendiente", evidencia: null };
  }
  const evidencia = [dolor.zona_articular ? mayuscula(dolor.zona_articular) : null, `EVA ${dolor.eva}`].filter(Boolean).join(" · ");
  if (dolor.estado === "ATENDIDO") return { ...base, estado: "orden", rotulo: "Dolor atendido", evidencia };
  const nivel = etiquetaNivelDolor(nivelDesdeEva(dolor.eva, dolor.es_sintoma_alarma || dolor.severidad === "CRITICA"));
  return { ...base, estado: "mirar", rotulo: `Dolor ${nivel} sin atender`, evidencia };
}

function frase(pendientes: LineaPuesta[]): string {
  if (pendientes.length === 0) return "Todo en orden: no hay nada para revisar.";
  if (pendientes.length === 1) return `Lo único para revisar: ${minuscula(pendientes[0]!.rotulo)}.`;
  return `Hay ${pendientes.length} cosas para revisar.`;
}

/**
 * Arma las líneas de «Puesta a punto». Reglas, alineadas con «Para revisar hoy» (`pendientes-hoy.ts`):
 *
 * - **Cuota** (solo si la base la mandó): al día o pagada, en orden; por vencer, en pausa, sin membresía,
 *   inactiva o de baja, para mirar; vencida, falta. El estado llega ya decidido (`use-ficha-finanzas`,
 *   el mismo de la insignia de la cabecera) y se escribe con el vocabulario de `estado-cuota.ts`.
 * - **Rutina**: sin rutina activa, falta («Sin rutina», como en Inicio). La vigencia es UNA sola: la
 *   `fecha_fin` de la rutina activa, que es la que muestra el panel Rutina de la ficha («Vigente · N días»).
 *   No se usa el semáforo por días desde la asignación (`rutina-vigencia.ts`), que es del directorio.
 *   Con la fecha pasada, para mirar; sin fecha de fin, vigente.
 * - **Entrenó esta semana**: para mirar con la misma regla de «Sin entrenar» (`sin-entrenar.ts`): más de
 *   7 días desde la última sesión o, si nunca entrenó, desde el alta. Un alta reciente no cuenta.
 * - **Cuestionario**: respondido, en orden; sin responder, falta si se pidió en el alta (la app no deja
 *   avanzar al alumno) y para mirar si es opcional.
 * - **Dolor**: para mirar solo si está pendiente, como en «Para revisar hoy»; atendido o resuelto, en orden.
 *
 * «Falta» es lo que no está o está vencido; «para mirar», lo que conviene revisar.
 */
export function comprobarPuestaAPunto(entrada: EntradaPuestaAPunto): PuestaAPunto {
  const lineas: LineaPuesta[] = [
    ...(entrada.cuota ? [lineaCuota(entrada.cuota)] : []),
    lineaRutina(entrada.rutina, entrada.hoy),
    lineaSemana(entrada.entreno, entrada.hoy),
    lineaCuestionario(entrada.cuestionario),
    lineaDolor(entrada.dolor),
  ];
  const pendientes = lineas.filter((l) => l.estado !== "orden");
  const total = lineas.length;
  const enOrden = total - pendientes.length;
  return {
    lineas,
    enOrden,
    total,
    peor: pendientes.some((l) => l.estado === "falta") ? "falta" : pendientes.length > 0 ? "mirar" : "orden",
    contador: `${enOrden} de ${total} en orden`,
    resumen: frase(pendientes),
  };
}

/**
 * ¿Hay línea de cuota? Manda el `NULL` de la base, como en `MontoOculto`: `vista_alumnos` proyecta `cuota = NULL`
 * cuando quien mira no ve las finanzas de ESE alumno, y con ese `null` la línea no existe aunque el permiso del
 * cliente diga otra cosa. El permiso de la ficha solo puede ocultar más (lo mismo que el resto de la ficha) y
 * decide cuando la fila no trae la columna (`undefined`: modo demo o un alta que todavía no pasó por el directorio).
 */
export function hayLineaDeCuota(cuotaDeLaBase: string | null | undefined, permisoDeLaFicha: boolean): boolean {
  return cuotaDeLaBase !== null && permisoDeLaFicha;
}
