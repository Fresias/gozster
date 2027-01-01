import { etiquetaNivelDolor, nivelDesdeEva, tonoNivelDolor, type NivelDolor, type TonoNivelDolor } from "@/lib/dolor";
import { diasCalendarioAr, fechaCorta, textoHaceDias } from "@/lib/fechas-ar";
import {
  ZONAS_CUERPO,
  ZONA_OTRA,
  enumerar,
  listarZonas,
  zonaCuerpo,
  zonaDesdeCuestionario,
  zonaDesdeDolor,
  zonasQueCuida,
  type ZonaCuerpoId,
} from "@/lib/zonas-cuerpo";

/**
 * Métricas · «Lesiones y molestias»: modelo puro de la matriz alumno × zona del cuerpo.
 *
 * Entra lo que devuelven `public.metricas_salud_matriz` y `public.metricas_salud_rutina`; sale lo que la
 * tarjeta dibuja. Reglas:
 *
 * - **Datos de salud.** Acá solo hay zonas, EVA, una bandera de alarma, estado y fechas: el texto libre del
 *   alumno no llega de la base y este módulo no tiene dónde ponerlo. Nada de esto se guarda fuera de la
 *   memoria de la pantalla (ni Cache API ni almacenamiento local).
 * - **Zonas.** Las claves del cuestionario y las del dolor se llevan a las columnas de la matriz con la tabla
 *   única de `zonas-cuerpo.ts`; lo que no se reconoce va a «Otra».
 * - **Grado.** `nivelDesdeEva` de `dolor.ts`: un síntoma de alarma es siempre «alto», tenga la EVA que tenga.
 * - **Vocabulario.** El de «Para revisar hoy» y «Puesta a punto»: «Dolor {leve|moderado|alto} sin atender»,
 *   «Dolor atendido». El dolor de la matriz es el **activo** (sin atender o atendido), no el de hoy.
 */

export type EstadoDolorActivo = "PENDIENTE" | "ATENDIDO";
export type AlcanceSalud = "ORGANIZACION" | "ASIGNADOS";

export interface DolorCelda {
  eva: number;
  alarma: boolean;
  nivel: NivelDolor;
  estado: EstadoDolorActivo;
  /** Día del último reporte de la zona (`YYYY-MM-DD`), o `null`. */
  fecha: string | null;
  reportes: number;
}

export interface CeldaSalud {
  zona: ZonaCuerpoId;
  declarada: boolean;
  dolor: DolorCelda | null;
}

/** Qué manda en la fila: dolor sin atender, dolor atendido o solo lo declarado. */
export type SituacionSalud = "pendiente" | "atendido" | "declarado";

export interface FilaSalud {
  alumnoId: string;
  nombre: string;
  /** Una celda por zona de `ZONAS_CUERPO`, en ese orden. */
  celdas: CeldaSalud[];
  cuestionarioAt: string | null;
  situacion: SituacionSalud;
  /** Nivel del dolor que manda (el peor sin atender; si no hay, el peor atendido). `null` sin dolor activo. */
  nivel: NivelDolor | null;
}

export interface ResumenSalud {
  /** Alumnos al alcance de quien mira. */
  alumnos: number;
  /** Los que tienen un consentimiento de datos de salud vigente. */
  conDatosSalud: number;
  /** El resto: sin datos de salud, sin distinguir el motivo. */
  sinDatosSalud: number;
  /** Con una lesión declarada o dolor activo. */
  conAlgo: number;
  conDolorActivo: number;
  conDolorPendiente: number;
}

export interface PaginaMatrizSalud {
  alcance: AlcanceSalud | null;
  resumen: ResumenSalud;
  filas: FilaSalud[];
  /** Desde dónde pedir la página siguiente; `null` si no hay más. */
  siguiente: number | null;
}

export interface EjercicioRutinaSalud {
  plan: string;
  dia: string;
  diaOrden: number;
  ejercicio: string;
  /** Zonas de la matriz que el catálogo pide cuidar con este ejercicio. */
  zonas: ZonaCuerpoId[];
}

export interface RutinaSalud {
  conDatosSalud: boolean;
  conRutina: boolean;
  ejercicios: EjercicioRutinaSalud[];
}

const PESO_NIVEL: Readonly<Record<NivelDolor, number>> = { alto: 2, medio: 1, bajo: 0 };

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const entero = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

function evaValida(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  // Sin EVA la vista cuenta 5 (`v_dolor_activo`); acá igual.
  if (v === null || v === undefined || !Number.isFinite(n)) return 5;
  return Math.max(0, Math.min(10, Math.round(n)));
}

function leerDolor(crudo: unknown): { zona: ZonaCuerpoId; dolor: DolorCelda } | null {
  if (!esObjeto(crudo)) return null;
  const eva = evaValida(crudo.eva);
  const alarma = crudo.alarma === true;
  const fecha = texto(crudo.fecha).slice(0, 10);
  return {
    zona: zonaDesdeDolor(texto(crudo.zona)),
    dolor: {
      eva,
      alarma,
      nivel: nivelDesdeEva(eva, alarma),
      // Solo viaja dolor activo: lo que no sea «atendido» sigue sin atender.
      estado: texto(crudo.estado).toUpperCase() === "ATENDIDO" ? "ATENDIDO" : "PENDIENTE",
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : null,
      reportes: Math.max(1, entero(crudo.reportes)),
    },
  };
}

/** Cuál de dos dolores manda: sin atender antes que atendido; después nivel, EVA y el más nuevo. */
function manda(a: DolorCelda, b: DolorCelda): boolean {
  if (a.estado !== b.estado) return a.estado === "PENDIENTE";
  if (a.nivel !== b.nivel) return PESO_NIVEL[a.nivel] > PESO_NIVEL[b.nivel];
  if (a.eva !== b.eva) return a.eva > b.eva;
  return (a.fecha ?? "") >= (b.fecha ?? "");
}

/** Dos claves de la base que caen en la misma columna (por ejemplo, una desconocida y «OTRO»): queda la que manda. */
function unirDolor(previo: DolorCelda | null, nuevo: DolorCelda): DolorCelda {
  if (!previo) return nuevo;
  const [gana, pierde] = manda(previo, nuevo) ? [previo, nuevo] : [nuevo, previo];
  return gana.estado === pierde.estado ? { ...gana, reportes: gana.reportes + pierde.reportes } : gana;
}

function leerFila(cruda: unknown): FilaSalud | null {
  if (!esObjeto(cruda)) return null;
  const alumnoId = texto(cruda.alumno_id);
  if (!alumnoId) return null;

  const declaradas = new Set<ZonaCuerpoId>(
    (Array.isArray(cruda.declaradas) ? cruda.declaradas : []).map((z) => zonaDesdeCuestionario(texto(z))),
  );
  // Dijo que tiene una lesión y no hay zona (cuestionario viejo): va a «Otra», no desaparece.
  if (cruda.declarado_sin_zona === true) declaradas.add(ZONA_OTRA);

  const dolores = new Map<ZonaCuerpoId, DolorCelda>();
  for (const d of Array.isArray(cruda.dolores) ? cruda.dolores : []) {
    const leido = leerDolor(d);
    if (leido) dolores.set(leido.zona, unirDolor(dolores.get(leido.zona) ?? null, leido.dolor));
  }

  const celdas = ZONAS_CUERPO.map((z): CeldaSalud => ({ zona: z.id, declarada: declaradas.has(z.id), dolor: dolores.get(z.id) ?? null }));
  const peor = [...dolores.values()].reduce<DolorCelda | null>((m, d) => (m && manda(m, d) ? m : d), null);

  return {
    alumnoId,
    nombre: texto(cruda.nombre).trim() || "Alumno",
    celdas,
    cuestionarioAt: texto(cruda.cuestionario_at) || null,
    situacion: !peor ? "declarado" : peor.estado === "PENDIENTE" ? "pendiente" : "atendido",
    nivel: peor?.nivel ?? null,
  };
}

/**
 * De la respuesta de `metricas_salud_matriz` a la página que usa la tarjeta. Una respuesta con otra forma
 * devuelve `null` (se trata como error de carga): no se inventa una matriz vacía.
 */
export function leerMatrizSalud(data: unknown): PaginaMatrizSalud | null {
  if (!esObjeto(data) || !esObjeto(data.resumen) || !Array.isArray(data.filas)) return null;
  const r = data.resumen;
  const alumnos = entero(r.alumnos);
  const conDatosSalud = Math.min(entero(r.con_datos_salud), alumnos);
  const siguiente = typeof data.siguiente === "number" && Number.isFinite(data.siguiente) && data.siguiente > 0 ? Math.floor(data.siguiente) : null;
  return {
    alcance: data.alcance === "ORGANIZACION" || data.alcance === "ASIGNADOS" ? data.alcance : null,
    resumen: {
      alumnos,
      conDatosSalud,
      sinDatosSalud: alumnos - conDatosSalud,
      conAlgo: entero(r.con_algo),
      conDolorActivo: entero(r.con_dolor_activo),
      conDolorPendiente: entero(r.con_dolor_pendiente),
    },
    filas: data.filas.map(leerFila).filter((f): f is FilaSalud => f !== null && f.celdas.some((c) => c.declarada || c.dolor)),
    siguiente,
  };
}

/** Suma una página a las filas ya leídas, sin repetir alumnos (si la base cambió entre dos páginas). */
export function sumarFilas(previas: readonly FilaSalud[], nuevas: readonly FilaSalud[]): FilaSalud[] {
  const vistos = new Set(previas.map((f) => f.alumnoId));
  return [...previas, ...nuevas.filter((f) => !vistos.has(f.alumnoId) && Boolean(vistos.add(f.alumnoId)))];
}

/** Las filas con dolor sin atender. */
export function filasPendientes(filas: readonly FilaSalud[]): FilaSalud[] {
  return filas.filter((f) => f.situacion === "pendiente");
}

/**
 * La base ordena con el dolor sin atender primero: si no hay más páginas, o la última fila leída ya no es de
 * las sin atender, están todas. Si no, falta leer.
 */
export function pendientesCompletas(filas: readonly FilaSalud[], siguiente: number | null): boolean {
  if (siguiente === null) return true;
  const ultima = filas[filas.length - 1];
  return Boolean(ultima) && ultima!.situacion !== "pendiente";
}

/** Zonas de la fila con algo: declaradas o con dolor activo, en el orden de la matriz. */
export function zonasDeFila(fila: FilaSalud): ZonaCuerpoId[] {
  return fila.celdas.filter((c) => c.declarada || c.dolor).map((c) => c.zona);
}

/** Cuántos alumnos tienen algo en cada zona (de las filas dadas). */
export function conteoPorZona(filas: readonly FilaSalud[]): Record<ZonaCuerpoId, number> {
  const out = Object.fromEntries(ZONAS_CUERPO.map((z) => [z.id, 0])) as Record<ZonaCuerpoId, number>;
  for (const f of filas) for (const c of f.celdas) if (c.declarada || c.dolor) out[c.zona] += 1;
  return out;
}

/** La zona con más alumnos; con empate, la primera de la matriz. `null` si nadie tiene nada. */
export function zonaMasRepetida(filas: readonly FilaSalud[]): { zona: ZonaCuerpoId; alumnos: number } | null {
  const conteo = conteoPorZona(filas);
  let mejor: { zona: ZonaCuerpoId; alumnos: number } | null = null;
  for (const z of ZONAS_CUERPO) if (conteo[z.id] > (mejor?.alumnos ?? 0)) mejor = { zona: z.id, alumnos: conteo[z.id] };
  return mejor;
}

export const personas = (n: number): string => (n === 1 ? "1 alumno" : `${n} alumnos`);

/** «Dolor alto sin atender», «Dolor moderado atendido». */
export function rotuloDolor(dolor: Pick<DolorCelda, "nivel" | "estado">): string {
  return `Dolor ${etiquetaNivelDolor(dolor.nivel)} ${dolor.estado === "PENDIENTE" ? "sin atender" : "atendido"}`;
}

/** «EVA 6», «EVA 2 con síntoma de alarma». */
export function rotuloEva(dolor: Pick<DolorCelda, "eva" | "alarma">): string {
  return dolor.alarma ? `EVA ${dolor.eva} con síntoma de alarma` : `EVA ${dolor.eva}`;
}

/**
 * Lo que dice una celda, escrito entero para el lector de pantalla: el grado no depende del color ni de la
 * forma de la marca. «Nada» si la zona está vacía.
 */
export function leerCelda(celda: CeldaSalud): string {
  const partes: string[] = [];
  if (celda.declarada) partes.push("Declarada en el cuestionario");
  if (celda.dolor) partes.push(`${rotuloDolor(celda.dolor)}, ${rotuloEva(celda.dolor)}`);
  return partes.length > 0 ? partes.join(". ") : "Nada";
}

export interface InsigniaSalud {
  texto: string;
  tono: TonoNivelDolor;
  /** Lleva el triángulo de aviso (dolor sin atender que no es leve), como en «Para revisar hoy». */
  alerta: boolean;
}

/** La ficha que resume la fila elegida. El rojo y el oro son solo del dolor sin atender. */
export function insigniaDeFila(fila: Pick<FilaSalud, "situacion" | "nivel">): InsigniaSalud {
  if (fila.situacion === "pendiente" && fila.nivel) {
    const tono = tonoNivelDolor(fila.nivel);
    return { texto: `Dolor ${etiquetaNivelDolor(fila.nivel)} sin atender`, tono, alerta: tono !== "neutral" };
  }
  if (fila.situacion === "atendido") return { texto: "Dolor atendido", tono: "neutral", alerta: false };
  return { texto: "Solo declarado", tono: "neutral", alerta: false };
}

/** «Rodilla · Tobillo o pie», y cuándo respondió. Sin zonas declaradas lo dice sin afirmar que respondió. */
export function detalleCuestionario(fila: FilaSalud): { zonas: string; respondido: string | null } {
  const declaradas = fila.celdas.filter((c) => c.declarada).map((c) => c.zona);
  if (declaradas.length === 0) return { zonas: "Sin zonas declaradas", respondido: null };
  const fecha = fila.cuestionarioAt ? fechaCorta(fila.cuestionarioAt, "") : "";
  return { zonas: listarZonas(declaradas), respondido: fecha ? `Respondido ${fecha}` : null };
}

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** «hoy», «ayer», «hace 5 días» respecto de `ahora`; `null` sin fecha o con una que no se entiende. */
function hace(fecha: string | null, ahora: Date): string | null {
  if (!fecha) return null;
  const dias = diasCalendarioAr(fecha, ahora);
  return dias === null ? null : minuscula(textoHaceDias(Math.max(0, dias)));
}

export interface LineaDolor {
  zona: ZonaCuerpoId;
  /** «Rodilla» */
  nombre: string;
  /** «Dolor moderado sin atender · EVA 6 · último reporte ayer» */
  texto: string;
  dolor: DolorCelda;
}

/** Una línea por zona con dolor activo, lo sin atender primero. `ahora` es el momento de la lectura, no del dibujo. */
export function detalleDolor(fila: FilaSalud, ahora: Date): LineaDolor[] {
  return fila.celdas
    .filter((c): c is CeldaSalud & { dolor: DolorCelda } => c.dolor !== null)
    .sort((a, b) => (manda(a.dolor, b.dolor) ? -1 : manda(b.dolor, a.dolor) ? 1 : 0))
    .map((c) => {
      const cuando = hace(c.dolor.fecha, ahora);
      const reportes = c.dolor.reportes > 1 ? `${c.dolor.reportes} reportes` : null;
      return {
        zona: c.zona,
        nombre: zonaCuerpo(c.zona).nombre,
        texto: [rotuloDolor(c.dolor), rotuloEva(c.dolor), reportes, cuando ? `último reporte ${cuando}` : null].filter(Boolean).join(" · "),
        dolor: c.dolor,
      };
    });
}

/** Una oración para el único anuncio de la tarjeta: «Alumno: dolor moderado sin atender. Rodilla.» */
export function anuncioDeFila(fila: FilaSalud): string {
  return `${fila.nombre}: ${minuscula(insigniaDeFila(fila).texto)}. ${listarZonas(zonasDeFila(fila))}.`;
}

/**
 * De la respuesta de `metricas_salud_rutina` a los ejercicios con sus zonas de la matriz. Los que el catálogo
 * marca para una molestia sin columna (isquiosurales, agarre…) no quedan. Otra forma devuelve `null`.
 */
export function leerRutinaSalud(data: unknown): RutinaSalud | null {
  if (!esObjeto(data) || !Array.isArray(data.ejercicios)) return null;
  const ejercicios = data.ejercicios.flatMap((crudo): EjercicioRutinaSalud[] => {
    if (!esObjeto(crudo)) return [];
    const ejercicio = texto(crudo.ejercicio).trim();
    const zonas = zonasQueCuida(Array.isArray(crudo.cuidar) ? crudo.cuidar.map(texto) : []);
    if (!ejercicio || zonas.length === 0) return [];
    return [{ plan: texto(crudo.plan).trim(), dia: texto(crudo.dia).trim() || "Día", diaOrden: entero(crudo.dia_orden), ejercicio, zonas }];
  });
  return { conDatosSalud: data.con_datos_salud === true, conRutina: data.con_rutina === true, ejercicios };
}

export interface DiaRutinaSalud {
  /** «Día 2», o «Fuerza · Día 2» si el alumno tiene más de una rutina activa. */
  dia: string;
  ejercicios: string[];
  /** «Día 2: Sentadilla trasera y Prensa 45°» */
  texto: string;
}

/**
 * Qué ejercicios de la rutina tocan las zonas de la fila, agrupados por día. Vacío si ninguno.
 * Solo cruza zonas con par en el catálogo: «Otra» y «Espalda alta» no tienen ejercicios marcados.
 */
export function cruzarRutina(fila: FilaSalud, rutina: RutinaSalud): DiaRutinaSalud[] {
  const zonas = new Set(zonasDeFila(fila));
  const varias = new Set(rutina.ejercicios.map((e) => e.plan)).size > 1;
  const dias = new Map<string, { dia: string; ejercicios: string[] }>();
  for (const e of rutina.ejercicios) {
    if (!e.zonas.some((z) => zonas.has(z))) continue;
    const clave = `${e.plan}\u0000${e.diaOrden}\u0000${e.dia}`;
    const grupo = dias.get(clave) ?? { dia: varias && e.plan ? `${e.plan} · ${e.dia}` : e.dia, ejercicios: [] };
    if (!grupo.ejercicios.includes(e.ejercicio)) grupo.ejercicios.push(e.ejercicio);
    dias.set(clave, grupo);
  }
  return [...dias.values()].map((g) => ({ ...g, texto: `${g.dia}: ${enumerar(g.ejercicios)}` }));
}
