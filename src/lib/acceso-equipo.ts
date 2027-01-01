/**
 * Equipo · acceso por persona (ADR-008 §2.5 a §2.7): reglas puras del panel de acceso.
 *
 * Tres niveles por persona: coach sin finanzas, coach con finanzas (solo lectura, con o sin fecha de
 * fin) y head coach. Acá vive solo lo que la pantalla necesita para dibujar: qué nivel tiene alguien,
 * qué nivel está bloqueado para quien mira y por qué, y la frase «Fulano ve 14 de los 52 alumnos».
 * La base decide siempre (`cambiar_rol_miembro`, `fijar_ve_finanzas_coach`): un nivel bloqueado acá
 * es el mismo rechazo que devolvería la RPC, con su mismo texto.
 */
import { fechaCivilAr } from "@/lib/fechas-ar";

export type NivelAcceso = "coach" | "finanzas" | "head";

/**
 * Lista cerrada de duraciones (en días) para «Coach con finanzas». Es el espejo de `c_dias` en
 * `fijar_ve_finanzas_coach`: la base rechaza cualquier otro valor y calcula ella la fecha.
 */
export const DIAS_VE_FINANZAS = [30] as const;
export type DiasVeFinanzas = (typeof DIAS_VE_FINANZAS)[number];

/** Lo que el panel necesita saber de una persona del equipo. */
export interface PersonaAcceso {
  perfilId: string;
  nombre: string;
  rol: "HEAD_COACH" | "COACH";
  /** Finanzas vigentes hoy (un permiso vencido llega en `false`). */
  veFinanzas: boolean;
  /** Último día con finanzas (`YYYY-MM-DD`); sin valor = sin fecha de fin. */
  veFinanzasHasta?: string | null;
  /** Asignados como titular (el dato de siempre). */
  alumnos: number;
  /** Alumnos de la organización asignados como titular o apoyo. */
  alumnosAsignados?: number | null;
}

export function nivelDe(m: Pick<PersonaAcceso, "rol" | "veFinanzas">): NivelAcceso {
  if (m.rol === "HEAD_COACH") return "head";
  return m.veFinanzas ? "finanzas" : "coach";
}

/** Lo que dice la pastilla de la fila. */
export const ROTULO_PASTILLA: Readonly<Record<NivelAcceso, string>> = {
  coach: "Sin finanzas",
  finanzas: "Ve finanzas",
  head: "Head coach",
};

export interface DefinicionNivel {
  id: NivelAcceso;
  nombre: string;
  linea: string;
}

export const NIVELES: readonly DefinicionNivel[] = [
  { id: "coach", nombre: "Coach", linea: "Sus alumnos asignados, sin montos" },
  { id: "finanzas", nombre: "Coach con finanzas", linea: "Sus alumnos y sus cuotas, solo lectura" },
  { id: "head", nombre: "Head coach", linea: "Socio: gestiona el equipo y todas las finanzas" },
];

/** Los textos que devuelve la base cuando rechaza el cambio (los fija el spec de base de la pieza). */
export const MOTIVO_MAYORIA = "Quitarle el rol a un head coach necesita la mayoría: pedí su baja";
export const MOTIVO_SOLO_COACH = "Las finanzas en solo lectura se habilitan solo a un coach activo";
export const MOTIVO_PISO = "La organización necesita al menos un head coach";
/** La base responde lo mismo que a cualquier head coach (la mayoría); «pedí su baja» no aplica a uno mismo. */
export const MOTIVO_PROPIO = "No podés cambiar tu propio acceso: lo decide la mayoría de los head coaches";

export interface ContextoBloqueo {
  miembro: Pick<PersonaAcceso, "rol" | "veFinanzas">;
  destino: NivelAcceso;
  /** La persona es quien mira. */
  esYo: boolean;
  /** Quien mira saltea la votación (superadmin). */
  sinVotacion: boolean;
  /** Head coaches activos de la organización. */
  headCoaches: number;
}

/**
 * Por qué quien mira no puede pasar a la persona a `destino`, o `null` si puede.
 * El nivel que ya tiene nunca está bloqueado.
 */
export function motivoBloqueo({ miembro, destino, esYo, sinVotacion, headCoaches }: ContextoBloqueo): string | null {
  if (nivelDe(miembro) === destino) return null;
  // Un coach pasa a cualquier nivel: finanzas las habilita el head coach y nombrar head coach no se vota.
  if (miembro.rol !== "HEAD_COACH") return null;
  // De acá en más: sacarle el rol a un head coach.
  if (!sinVotacion) return esYo ? MOTIVO_PROPIO : MOTIVO_MAYORIA;
  if (headCoaches <= 1) return MOTIVO_PISO;
  // El superadmin lo pasa a coach sin votación; las finanzas se habilitan después, ya como coach.
  return destino === "finanzas" ? MOTIVO_SOLO_COACH : null;
}

/** Cuántos alumnos ve la persona con ese nivel; `null` si el total de la organización no se conoce. */
export function alumnosQueVe(m: Pick<PersonaAcceso, "alumnos" | "alumnosAsignados">, nivel: NivelAcceso, total: number | null): number | null {
  if (nivel === "head") return total;
  return m.alumnosAsignados ?? m.alumnos;
}

const plural = (n: number) => (n === 1 ? "alumno" : "alumnos");

/** La cifra de la derecha de cada nivel: «14 alumnos», «14 con cuota», «52 alumnos». */
export function cuentaNivel(m: Pick<PersonaAcceso, "alumnos" | "alumnosAsignados">, nivel: NivelAcceso, total: number | null): string {
  const n = alumnosQueVe(m, nivel, total);
  if (n === null) return "Todos los alumnos";
  return nivel === "finanzas" ? `${n} con cuota` : `${n} ${plural(n)}`;
}

/** Primer nombre, para la frase. */
export function nombreCorto(nombre: string): string {
  return nombre.trim().split(/\s+/)[0] || nombre;
}

export interface FraseAcceso {
  /** Qué ve: va destacado. */
  fuerte: string;
  /** Con qué alcance. */
  resto: string;
}

const RESTO: Readonly<Record<NivelAcceso, string>> = {
  coach: "Los montos se le muestran como ***.",
  finanzas: "Sus cuotas, en solo lectura.",
  head: "Registra pagos, cambia precios y gestiona el equipo.",
};

/** «Nico ve 14 de los 52 alumnos de GOZS. Sus cuotas, en solo lectura.» */
export function fraseAcceso(
  m: Pick<PersonaAcceso, "nombre" | "alumnos" | "alumnosAsignados">,
  nivel: NivelAcceso,
  total: number | null,
  organizacion: string,
): FraseAcceso {
  const quien = nombreCorto(m.nombre);
  const deOrg = organizacion ? ` de ${organizacion}` : "";
  const resto = RESTO[nivel];
  const ve = alumnosQueVe(m, nivel, total);
  if (total === null || ve === null) {
    const propios = m.alumnosAsignados ?? m.alumnos;
    const fuerte = nivel === "head" ? `${quien} ve a todos los alumnos${deOrg}.` : `${quien} ve ${propios} ${plural(propios)}${deOrg}.`;
    return { fuerte, resto };
  }
  if (total === 0) return { fuerte: organizacion ? `${organizacion} todavía no tiene alumnos.` : "Todavía no hay alumnos.", resto };
  if (nivel === "head") {
    return { fuerte: total === 1 ? `${quien} ve al único alumno${deOrg}.` : `${quien} ve los ${total} alumnos${deOrg}.`, resto };
  }
  const universo = total === 1 ? "1 alumno" : `los ${total} alumnos`;
  return { fuerte: `${quien} ve ${ve} de ${universo}${deOrg}.`, resto };
}

/** Hasta cuántos alumnos se dibuja una marca por cada uno; por encima, una barra de dos tramos. */
export const TOPE_MARCAS = 60;

export type DibujoAcceso =
  | { modo: "marcas"; ve: number; total: number }
  | { modo: "barra"; ve: number; total: number; porcentaje: number }
  | null;

/** Cómo se dibuja «ve tantos de tantos»: marcas, barra o nada (sin total o sin alumnos). */
export function dibujoAcceso(ve: number | null, total: number | null): DibujoAcceso {
  if (ve === null || total === null || total <= 0) return null;
  const acotado = Math.max(0, Math.min(ve, total));
  if (total <= TOPE_MARCAS) return { modo: "marcas", ve: acotado, total };
  return { modo: "barra", ve: acotado, total, porcentaje: (acotado / total) * 100 };
}

const MS_DIA = 86_400_000;

/**
 * Último día con finanzas si se habilitan hoy por `dias` (fecha civil de Buenos Aires, `YYYY-MM-DD`).
 * Es solo la vista previa del botón: la fecha que vale la calcula la base con la misma cuenta.
 */
export function ultimoDiaVeFinanzas(ahora: number, dias: DiasVeFinanzas): string {
  const hoy = fechaCivilAr(new Date(ahora)) ?? "1970-01-01";
  return new Date(Date.parse(`${hoy}T12:00:00Z`) + dias * MS_DIA).toISOString().slice(0, 10);
}
