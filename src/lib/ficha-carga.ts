/*
 * Carga de la ficha del alumno **por fuente de datos**, no por panel.
 *
 * La ficha tiene, como mucho, tres momentos:
 *  - `ficha`: lo que trae `ficha_alumno` en un pedido (rutina, sesiones, marcas, adherencia, cuestionario);
 *  - `cobros`: las cuotas y la membresía, que llegan por el store de cobros;
 *  - `molestias`: las molestias activas del coach (`v_dolor_activo`).
 *
 * Cada panel declara de qué fuentes sale lo que muestra. Mientras alguna no llegó **por primera vez** se ve
 * su silueta; desde que llegó, al reabrir o releer se sigue viendo lo que había. Si una fuente falla sin haber
 * llegado nunca, falla ese panel y el resto de la ficha se puede usar.
 *
 * Vive en `src/lib/` (sin React) para que lo lean el store, la ficha y los specs.
 */

/**
 * GOZS-1375 · Tipo de la Transition con la que se revela un dato diferido de la ficha: el `<ViewTransition>`
 * que lo envuelve funde el esqueleto en el contenido (`s-vt-revela`, `13-transiciones-vista.css`).
 */
export const TIPO_REVELA = "revela";

export type FuenteFicha = "ficha" | "cobros" | "molestias";

export const FUENTES_FICHA: readonly FuenteFicha[] = ["ficha", "cobros", "molestias"];

export interface EstadoFuente {
  fase: "cargando" | "listo" | "error";
  /** Alguna lectura de esta fuente ya llegó bien: desde entonces se ve lo que había mientras se relee. */
  llego: boolean;
  /** La última lectura falló con 42501: reintentar no sirve (sigue valiendo mientras se vuelve a leer). */
  sinAcceso: boolean;
  /** Se está releyendo después de una falla: el aviso sigue a la vista, con «Reintentando…». */
  reintentando: boolean;
}

/** Todavía no llegó nada (ni se pidió, o se está pidiendo por primera vez). */
export const FUENTE_PENDIENTE: EstadoFuente = Object.freeze({
  fase: "cargando",
  llego: false,
  sinAcceso: false,
  reintentando: false,
});

/** Se vuelve a pedir: lo que había llegado sigue contando; después de una falla, es un reintento. */
export function alPedir(previo?: EstadoFuente | null): EstadoFuente {
  const reintentando = previo ? previo.fase === "error" || previo.reintentando : false;
  return {
    fase: "cargando",
    llego: previo?.llego ?? false,
    // Mientras se reintenta vale lo último que se supo: «sin acceso» no pasa por «no pudimos» en el medio.
    sinAcceso: reintentando && previo?.sinAcceso === true,
    reintentando,
  };
}

export function alLlegar(): EstadoFuente {
  return { fase: "listo", llego: true, sinAcceso: false, reintentando: false };
}

export function alFallar(previo?: EstadoFuente | null, sinAcceso = false): EstadoFuente {
  return { fase: "error", llego: previo?.llego ?? false, sinAcceso, reintentando: false };
}

/** Una fuente sin estado no corre en esta ficha (sin base en vivo): no se espera ni falla. */
export type EstadosFuentes = Partial<Record<FuenteFicha, EstadoFuente>>;

export const mismoEstado = (a: EstadoFuente | undefined, b: EstadoFuente | undefined): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.fase === b.fase &&
    a.llego === b.llego &&
    a.sinAcceso === b.sinAcceso &&
    a.reintentando === b.reintentando);

export const mismosEstados = (a: EstadosFuentes, b: EstadosFuentes): boolean =>
  FUENTES_FICHA.every((fuente) => mismoEstado(a[fuente], b[fuente]));

/**
 * De qué fuentes sale cada panel. Un panel que no está acá (uno que sume otra pieza) depende de `ficha`,
 * que es de donde sale casi todo: tiene silueta y falla sin escribir nada propio. Uno que lee por su cuenta
 * lo dice en su `IslaCardShell` (`fuentes={[]}`: nunca espera).
 */
const FUENTES_DE_PANEL: Readonly<Record<string, readonly FuenteFicha[]>> = {
  // La lista de comprobaciones cruza las tres: con una sola sin llegar diría algo que no sabe.
  puesta_a_punto: ["ficha", "cobros", "molestias"],
  salud_anamnesis: ["ficha", "molestias"],
  administracion: ["cobros"],
};
const FUENTES_POR_DEFECTO: readonly FuenteFicha[] = ["ficha"];

export const fuentesDePanel = (panelId: string): readonly FuenteFicha[] =>
  FUENTES_DE_PANEL[panelId] ?? FUENTES_POR_DEFECTO;

export type VistaPanel =
  | { tipo: "contenido" }
  | { tipo: "silueta" }
  | { tipo: "falla"; fuente: FuenteFicha; sinAcceso: boolean; reintentando: boolean };

const CONTENIDO: VistaPanel = Object.freeze({ tipo: "contenido" });
const SILUETA: VistaPanel = Object.freeze({ tipo: "silueta" });

/** La fuente todavía no dio nada que mostrar y no terminó en falla. */
const espera = (e: EstadoFuente | undefined): boolean => !!e && !e.llego && e.fase !== "error" && !e.reintentando;
/** La fuente falló sin haber llegado nunca (o se está reintentando después de eso). */
const fallo = (e: EstadoFuente | undefined): boolean => !!e && !e.llego && (e.fase === "error" || e.reintentando);

/**
 * Qué muestra el cuerpo de un panel según sus fuentes.
 * - Todas llegaron alguna vez (o no corren): su contenido, aunque se esté releyendo o la relectura haya fallado.
 * - Alguna falló sin haber llegado: la falla (manda la de «sin acceso», donde reintentar no sirve).
 * - Si no, alguna todavía no llegó: la silueta.
 */
export function vistaDePanel(fuentes: readonly FuenteFicha[], estados: EstadosFuentes): VistaPanel {
  let falla: Extract<VistaPanel, { tipo: "falla" }> | null = null;
  let hayEspera = false;
  for (const fuente of fuentes) {
    const e = estados[fuente];
    if (fallo(e)) {
      if (!falla || (e!.sinAcceso && !falla.sinAcceso)) {
        falla = { tipo: "falla", fuente, sinAcceso: e!.sinAcceso, reintentando: e!.reintentando };
      }
    } else if (espera(e)) {
      hayEspera = true;
    }
  }
  return falla ?? (hayEspera ? SILUETA : CONTENIDO);
}

/** Alguna fuente todavía no dio nada que mostrar: se ve una silueta o una falla (también mientras se reintenta). */
export const faltaAlgunaFuente = (estados: EstadosFuentes): boolean =>
  FUENTES_FICHA.some((fuente) => !!estados[fuente] && !estados[fuente]!.llego);

/** Alguna fuente que nunca llegó se está pidiendo ahora (primera lectura o reintento). */
const hayLecturaEnCurso = (estados: EstadosFuentes): boolean =>
  FUENTES_FICHA.some((fuente) => !!estados[fuente] && !estados[fuente]!.llego && estados[fuente]!.fase === "cargando");

export const AVISO_FICHA_CARGADA = "La ficha terminó de cargar.";
export const AVISO_FICHA_CON_FALLA = "No pudimos cargar parte de la ficha. El resto se puede usar.";
export const AVISO_FICHA_SIN_ACCESO = "No tenés acceso a la ficha de este alumno.";

/**
 * El único aviso de la carga (una región `role="status"`): vacío mientras algo sigue llegando, y una sola frase
 * cuando terminó o cuando algo falló. Sin espera previa (reapertura) no se anuncia nada.
 */
export function avisoDeCarga(estados: EstadosFuentes, huboEspera: boolean): string {
  if (hayLecturaEnCurso(estados)) return "";
  const fallas = FUENTES_FICHA.map((fuente) => estados[fuente]).filter(fallo);
  if (fallas.length > 0) return fallas.some((e) => e!.sinAcceso) ? AVISO_FICHA_SIN_ACCESO : AVISO_FICHA_CON_FALLA;
  return huboEspera ? AVISO_FICHA_CARGADA : "";
}

export interface TextoFalla {
  titulo: string;
  detalle: string;
}

/** Lo que dice un panel cuando su fuente falló. El detalle técnico no va a la pantalla (va a `errores_app`). */
export function textoDeFalla(fuente: FuenteFicha, sinAcceso: boolean, nombrePanel: string): TextoFalla {
  if (sinAcceso) {
    return {
      titulo: AVISO_FICHA_SIN_ACCESO,
      detalle: "La ven el head coach y el coach que lo tiene asignado.",
    };
  }
  const detalle = "El resto de la ficha se puede usar.";
  if (fuente === "cobros") return { titulo: "No pudimos cargar las cuotas y la membresía.", detalle };
  if (fuente === "molestias") return { titulo: "No pudimos cargar las molestias.", detalle };
  return { titulo: `No pudimos cargar el panel ${nombrePanel}.`, detalle };
}

/**
 * Alto del cuerpo de un panel cuando todavía no se lo midió nunca (px). Es un número redondo por panel, no una
 * medida: al llegar el dato el panel toma su alto real y, desde ahí, se recuerda (`ficha-altos-cache.ts`).
 */
const ALTO_TIPICO: Readonly<Record<string, number>> = {
  routine_workbench: 360,
  metricas_1rm: 320,
  puesta_a_punto: 220,
  salud_anamnesis: 300,
  administracion: 320,
  activity_feed: 280,
  timeline: 160,
};
export const ALTO_TIPICO_POR_DEFECTO = 240;

export const altoTipicoDe = (panelId: string): number => ALTO_TIPICO[panelId] ?? ALTO_TIPICO_POR_DEFECTO;
