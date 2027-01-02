import fs from "node:fs";
import path from "node:path";

/**
 * Contrato de deuda visual de Coach Studio v3 (06-PLAN, «Aceptación común a todos los lotes»).
 * Cada métrica es un criterio que debe quedar en 0 cuando el archivo se migra.
 * La regla entre paréntesis es la de REGLAS.md.
 */
export const METRICAS = {
  /** C1 · clases de paleta fija de Tailwind (`bg-emerald-500`, `text-amber-700`…). */
  paletaFija:
    /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|shadow|accent|caret|placeholder)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/g,
  /** C1 · blanco y negro literales (`bg-white`, `text-black`, `bg-black/60`). */
  blancoNegro: /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline)-(?:white|black)\b/g,
  /** C1 · hexadecimales y funciones de color literales. */
  colorLiteral: /#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b|\brgba?\(|\bhsla?\((?!\s*var\()/g,
  /** C1 · variantes `dark:` de color: el tema lo resuelven los tokens. */
  darkDeColor:
    /\bdark:(?:hover:|focus:|focus-visible:|active:|group-hover:)*(?:bg|text|border|ring|fill|stroke|from|to|via|divide|placeholder|shadow|outline)-/g,
  /** C6 · token con opacidad (`bg-secondary/40`, `border-border/60`). */
  tokenConOpacidad:
    /\b(?:bg|text|border|ring|divide|from|to|via|outline|fill|stroke)-(?!white\b|black\b)[a-z]+(?:-[a-z]+)*\/(?:\d{1,3}|\[[^\]]+\])/g,
  /** T1 · tamaño de texto arbitrario (`text-[11px]`, `text-[0.7rem]`). */
  textoArbitrario: /\btext-\[\d[^\]]*(?:px|rem|em)\]/g,
  /** T6 · peso 900 sobre la fuente de texto. */
  fontBlack: /\bfont-black\b/g,
  /** T8 · cursiva. */
  cursiva: /(?<![\w-])italic\b/g,
  /** I5 · emojis y caracteres usados como ícono (02-FUNDAMENTOS §4.3). */
  emojiOCaracter: /\p{Extended_Pictographic}|[✕✓✔✗⚠▲▼◀▶←→↑↓⤢]/gu,
  /** K · `<button>`, `<input>`, `<select>`, `<textarea>` y `<table>` a mano (fuera de `ui/`). */
  controlAMano: /<(?:button|input|select|textarea|table)\b/g,
  /** K9 · ventana armada a mano (fuera de `ui/`). */
  ventanaAMano: /\bfixed inset-0\b/g,
  /** Clases que no generan ningún estilo en este proyecto (Tailwind 3.4 sin plugins). */
  claseSinEstilo:
    /\b(?:animate-in|animate-out|fade-in(?:-\d+)?|fade-out(?:-\d+)?|zoom-in-\d+|zoom-out-\d+|slide-in-from-(?:top|bottom|left|right)(?:-\d+)?|slide-out-to-(?:top|bottom|left|right)(?:-\d+)?|shadow-xs|outline-hidden|backdrop-blur-xs|font-outfit)\b/g,
  /** F · radio arbitrario. */
  radioArbitrario: /\brounded(?:-[trblse]{1,2})?-\[/g,
  /** E1 · sombras fuera de los tres niveles. */
  sombraFueraDeEscala: /\bshadow-(?:sm|md|lg|xl|2xl|inner|\[)/g,
} as const satisfies Record<string, RegExp>;

/**
 * F · radio fuera de la escala de Studio (docs/DESIGN_SYSTEM.md, «Radios de Studio»): `rounded`, `-sm`, `-lg`,
 * `-2xl`, `-3xl` y los arbitrarios. Va aparte de METRICAS porque los lotes ya listos todavía los usan: tiene
 * su propia base y sus propios lotes en cero hasta que el barrido de pantallas la termine.
 */
export const RADIO_FUERA_DE_ESCALA =
  /(?<![\w-])rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?(?:-(?:sm|lg|2xl|3xl)|-\[[^\]]+\])?(?![\w-])/g;
export const RUTA_BASE_RADIOS = "src/__tests__/fixtures/studio-v3-radios-base.json";
/** Lotes que ya respetan la escala de radios: en 0. */
export const LOTES_RADIOS_LISTOS: ReadonlySet<string> = new Set<string>(["L11"]);

/** Radios fuera de escala por archivo de Studio, sin `ui/` (sus utilidades también visten a athlete). */
export function medirRadios(root = process.cwd()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of archivosStudio(root)) {
    if (a.startsWith("src/components/ui/")) continue;
    const src = sinComentarios(fs.readFileSync(path.resolve(root, a), "utf8"));
    const n = src.match(RADIO_FUERA_DE_ESCALA)?.length ?? 0;
    if (n > 0) out[a] = n;
  }
  return out;
}

export type Metrica = keyof typeof METRICAS;
export const NOMBRES_METRICAS = Object.keys(METRICAS) as Metrica[];

/** Métricas que no aplican dentro de `src/components/ui/`: ahí viven los controles y las ventanas. */
const SOLO_FUERA_DE_UI: ReadonlySet<Metrica> = new Set(["controlAMano", "ventanaAMano"]);

const RAICES = ["src/components/coach", "src/components/ui", "src/app/(coach)"] as const;

/**
 * Dueño de cada archivo: el lote de la fase 3 que lo migra (06-PLAN §2).
 * Un archivo de Studio que no esté acá hace fallar la prueba: hay que asignarlo.
 */
export const LOTE_DE: Readonly<Record<string, string>> = {
  // L01 · armazón y componentes compartidos (fases 1 y 2)
  "src/components/ui/*": "L01",
  "src/components/coach/studio-shell.tsx": "L01",
  "src/components/coach/armazon/*": "L01",
  "src/components/coach/studio-shell-mas.tsx": "L01",
  // Buscador de alumnos del celular (hoja inferior del armazón).
  "src/components/coach/studio-shell-buscar.tsx": "L01",
  // GOZS-1530: ficha «También entrena», se abre desde el menú de cuenta del armazón.
  "src/components/coach/tambien-entrena-dialog.tsx": "L01",
  // GOZS-1699: ícono de novedades del encabezado del armazón.
  "src/components/coach/novedades-studio.tsx": "L01",
  "src/app/(coach)/studio/layout.tsx": "L01",
  "src/app/(coach)/studio/cargando.tsx": "L01",
  // ADR-007 T06 (GOZS-1544): proveedor Local-First de Studio y secciones de cliente; sin estilos propios.
  "src/components/coach/studio-local-first-provider.tsx": "L01",
  "src/components/coach/studio-sw-shell.tsx": "L01",
  "src/components/coach/studio-datos.tsx": "L01",
  "src/components/coach/secciones/*": "L01",
  // Etapa 2 de consolidación: error de sección y final de lista, compartidos.
  "src/components/coach/error-seccion.tsx": "L01",
  "src/components/coach/cargar-mas.tsx": "L01",
  "src/app/(coach)/studio/error.tsx": "L01",
  // Etapa 3: estado de cuota y fila de persona, compartidos por todas las pantallas.
  "src/components/coach/cuota-badge.tsx": "L01",
  "src/components/coach/persona-fila.tsx": "L01",
  // L02 · Inicio y directorio
  "src/app/(coach)/studio/page.tsx": "L02",
  // GOZS-1502: Gestión de alumnos (botón «Alumnos»), mismo lote que el directorio.
  "src/app/(coach)/studio/alumnos/page.tsx": "L02",
  "src/components/coach/gestion-alumnos.tsx": "L02",
  "src/components/coach/directorio/*": "L02",
  "src/components/coach/coach-studio-view.tsx": "L02",
  "src/components/coach/inicio/*": "L02",
  "src/components/coach/business-kpi-strip.tsx": "L02",
  // GOZS-1412: *** de los montos sin permiso financiero (Inicio, Cobros, Ingresos y ficha).
  "src/components/coach/monto-oculto.tsx": "L02",
  "src/components/coach/para-revisar-hoy.tsx": "L02",
  "src/components/coach/clases-hoy-atajos-chat.tsx": "L02",
  "src/components/coach/adherencia-card.tsx": "L02",
  // Etapa 4: confirmaciones y descarte comunes a todas las ventanas de Studio.
  "src/components/coach/confirmaciones.tsx": "L01",
  // Etapa 4: el canal único de avisos pasajeros.
  "src/components/coach/avisos-studio.tsx": "L01",
  "src/components/coach/retention-kpi-cards.tsx": "L02",
  // L03 · ficha (cuerpo)
  "src/components/coach/student-detail.tsx": "L03",
  "src/components/coach/student-detail-diferida.tsx": "L03",
  // L04 · ficha (islas)
  "src/components/coach/student-detail/*": "L04",
  "src/components/coach/student-detail/islas/*": "L04",
  // Panel «Puesta a punto» de la ficha (componentes nuevos). Nace en 0.
  "src/components/coach/student-detail/islas/isla-puesta-a-punto.tsx": "L04",
  // Panel «Ejercicios por día» de la ficha y su mini-gráfico (componentes nuevos). Nacen en 0.
  "src/components/coach/student-detail/islas/isla-ejercicios-por-dia.tsx": "L04",
  "src/components/coach/student-detail/mini-grafico-ejercicio.tsx": "L04",
  "src/components/coach/historical-loads-drawer.tsx": "L04",
  "src/components/coach/student-pain-alerts.tsx": "L04",
  // L05 · Cobros
  "src/app/(coach)/studio/cobros/page.tsx": "L05",
  "src/app/(coach)/studio/ingresos/page.tsx": "L05",
  "src/components/coach/cobros-panel.tsx": "L05",
  "src/components/coach/cobros/*": "L05",
  "src/components/coach/historial-cobros-drawer.tsx": "L05",
  // Etapa 4: «Registrar pago», la misma hoja en Cobros y en la ficha.
  "src/components/coach/registrar-pago-hoja.tsx": "L05",
  "src/components/coach/modal-asignar-plan.tsx": "L05",
  // GOZS-1586: «Agregar actividad» de la ficha (una suscripción por actividad), junto a Asignar plan.
  "src/components/coach/agregar-actividad-modal.tsx": "L05",
  "src/components/coach/assign-plan-modal.tsx": "L05",
  // L06 · Agenda
  "src/app/(coach)/studio/agenda/page.tsx": "L06",
  "src/components/coach/class-agenda.tsx": "L06",
  // Etapa 6: piezas de la Agenda (vistas, detalle de clase y diálogos).
  "src/components/coach/agenda/*": "L06",
  "src/components/coach/clases-fijas-panel.tsx": "L06",
  "src/components/coach/sparring-alumno-panel.tsx": "L06",
  "src/components/coach/activity-labels.tsx": "L06",
  // L07 · Rutinas y ejercicios
  "src/app/(coach)/studio/rutinas/page.tsx": "L07",
  "src/components/coach/rutinas-library.tsx": "L07",
  "src/components/coach/biblioteca-rutinas/*": "L07",
  "src/components/coach/ejercicios-library-tab.tsx": "L07",
  "src/components/coach/biblioteca-ejercicios/*": "L07",
  "src/app/(coach)/studio/ejercicios/page.tsx": "L07",
  "src/components/coach/filtros-principales-ejercicios.tsx": "L07",
  "src/components/coach/assign-routine-preview-modal.tsx": "L07",
  "src/components/coach/quick-swap-modal.tsx": "L07",
  "src/components/coach/routine-builder/exercise-preview-modal.tsx": "L07",
  "src/components/coach/routine-builder/catalogo-ejercicios-lista.tsx": "L07",
  "src/components/coach/routine-builder/sustituir-ejercicio-modal.tsx": "L07",
  // L08 · Constructor
  // Confirmación de borrar día, compartida por la vista diaria y el tablero.
  "src/components/coach/routine-builder/confirmar-borrar-dia.tsx": "L08",
  "src/components/coach/routine-builder/routine-builder-modal.tsx": "L08",
  "src/components/coach/routine-builder/routine-builder-weekly-board.tsx": "L08",
  "src/components/coach/routine-builder/dia-repetible.tsx": "L08",
  // Etapa 6: piezas en que se partieron la vista clásica y el tablero.
  "src/components/coach/routine-builder/chip-ejercicio-propio.tsx": "L08",
  "src/components/coach/routine-builder/constructor-comunes.tsx": "L08",
  "src/components/coach/routine-builder/cabecera-constructor.tsx": "L08",
  "src/components/coach/routine-builder/vista-diaria.tsx": "L08",
  "src/components/coach/routine-builder/tarjeta-ejercicio.tsx": "L08",
  "src/components/coach/routine-builder/detalles-rutina.tsx": "L08",
  "src/components/coach/routine-builder/pie-constructor.tsx": "L08",
  "src/components/coach/routine-builder/ventanas-constructor.tsx": "L08",
  "src/components/coach/routine-builder/catalogo-dialog.tsx": "L08",
  "src/components/coach/routine-builder/copiar-dia-dialog.tsx": "L08",
  "src/components/coach/routine-builder/tablero-cabecera.tsx": "L08",
  "src/components/coach/routine-builder/tablero-dias.tsx": "L08",
  "src/components/coach/routine-builder/tablero-ejercicios.tsx": "L08",
  "src/components/coach/routine-builder/tablero-tarjeta-ejercicio.tsx": "L08",
  "src/components/coach/routine-builder/tablero-biblioteca.tsx": "L08",
  // L09 · Ranking, métricas, ingresos, documentación, auditoría
  "src/app/(coach)/studio/ranking-funcional/page.tsx": "L09",
  "src/app/(coach)/studio/dashboard/page.tsx": "L09",
  "src/app/(coach)/studio/metricas/page.tsx": "L09",
  "src/app/(coach)/studio/documentacion/page.tsx": "L09",
  "src/app/(coach)/studio/auditoria/page.tsx": "L09",
  "src/app/(coach)/studio/equipo/page.tsx": "L09",
  "src/components/coach/ranking-funcional.tsx": "L09",
  "src/components/coach/ranking/*": "L09",
  // GOZS-1588: Ranking en el celular, mismo lote que la web.
  "src/components/coach/ranking-movil.tsx": "L09",
  "src/components/coach/coach-dashboard-view.tsx": "L09",
  "src/components/coach/progressive-overload-feed.tsx": "L09",
  // Métricas · «Alumnos que siguen» (curva de permanencia de una cohorte, componentes nuevos). Nace en 0.
  "src/components/coach/curva-permanencia.tsx": "L09",
  // Métricas · «Lesiones y molestias» (componentes nuevos): matriz alumno × zona. Nace en 0.
  "src/components/coach/metricas-salud/*": "L09",
  // Etapa 2: Ingresos es una vista de Cobros.
  "src/components/coach/ingresos-panel.tsx": "L09",
  "src/components/coach/cobros-vistas.tsx": "L09",
  "src/components/coach/documentacion/documentacion-view.tsx": "L09",
  "src/components/coach/auditoria-cambios-panel.tsx": "L09",
  "src/components/coach/auditoria-historial.tsx": "L09",
  // GOZS-1769: multi-org (Equipo, selector de organización, permisos). Nace en 0.
  "src/components/coach/organizacion/*": "L09",
  // GOZS-1850: enlace de acceso v10 (pieza 18). Nace en 0.
  "src/components/coach/enlace-acceso.tsx": "L09",
  // GOZS-1841: panel «Plataforma» del superadmin. Nace en 0.
  "src/app/(coach)/studio/plataforma/page.tsx": "L09",
  "src/components/coach/plataforma/*": "L09",
  // L10 · alta, chat y plantillas
  "src/components/coach/invite-student-modal.tsx": "L10",
  "src/components/coach/alta-alumno/*": "L10",
  // GOZS-1586: tarjetas de actividad del alta, compartidas con «Agregar actividad».
  "src/components/coach/actividades-frecuencia-selector.tsx": "L10",
  // GOZS-1837: «Activar avisos» de la bandeja del chat. Nace en 0.
  "src/components/coach/avisos-push-studio.tsx": "L10",
  "src/components/coach/chat-fab.tsx": "L10",
  // GOZS-1783: nota de alcance de la transferencia del chat (ficha y chat). Nace en 0.
  "src/components/coach/transferencia-alcance-nota.tsx": "L10",
  "src/components/coach/chat-mensajes-predeterminados.tsx": "L10",
  "src/components/coach/chat-sincronizacion.tsx": "L10",
  "src/components/coach/whatsapp-template-modal.tsx": "L10",
  // «Vista del alumno» (K57) queda fuera de fase (L10 §9): sigue con su deuda hasta que se decida.
  "src/components/coach/athlete-preview-modal.tsx": "L10-VISTA-ALUMNO",
  // L11 · vidrio (Liquid Glass): los envoltorios de Studio. La librería (src/components/liquid-glass) queda
  // fuera de estas raíces: es una copia podada, sin cambios en lo que quedó, y no se edita.
  "src/components/coach/glass/*": "L11",
  "src/components/coach/glass/vidrio/*": "L11",
};

/**
 * Lotes ya migrados: sus archivos deben dar 0 en todas las métricas.
 * Cada PR de la fase 3 agrega acá su lote.
 */
export const LOTES_LISTOS: ReadonlySet<string> = new Set<string>(["L02", "L05", "L06", "L07", "L08", "L09", "L10", "L03", "L04", "L11"]);

export function loteDe(archivo: string): string | undefined {
  return LOTE_DE[archivo] ?? LOTE_DE[`${path.posix.dirname(archivo)}/*`];
}

// `root` explícito en vez de `process.chdir`: los workers de `pool: "threads"` no admiten chdir (GOZS-1897).
function caminar(root: string, dir: string, out: string[]): void {
  const abs = path.resolve(root, dir);
  if (!fs.existsSync(abs)) return;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) caminar(root, rel, out);
    else if (e.name.endsWith(".tsx") && !/\.(spec|test)\.tsx$/.test(e.name)) out.push(rel);
  }
}

/** Archivos `.tsx` de Coach Studio (rutas relativas a la raíz del repo, con `/`). */
export function archivosStudio(root = process.cwd()): string[] {
  const out: string[] = [];
  for (const r of RAICES) caminar(root, r, out);
  return out.sort();
}

/**
 * Quita comentarios de bloque, de JSX y de línea para no contar ejemplos ni notas. El de JSX termina en su propio
 * cierre: si no, `{ /** nota` de una interfaz se comía todo el código hasta el próximo comentario de JSX.
 */
export function sinComentarios(src: string): string {
  return src
    .replace(/\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[\s;{}(),])\/\/[^\n]*/g, "$1");
}

export type Conteo = Partial<Record<Metrica, number>>;

/** Cuenta cada métrica en un archivo. Solo devuelve las que dan más de 0. */
export function medirArchivo(archivo: string, root = process.cwd()): Conteo {
  const src = sinComentarios(fs.readFileSync(path.resolve(root, archivo), "utf8"));
  const esUi = archivo.startsWith("src/components/ui/");
  const out: Conteo = {};
  for (const m of NOMBRES_METRICAS) {
    if (esUi && SOLO_FUERA_DE_UI.has(m)) continue;
    const n = src.match(METRICAS[m])?.length ?? 0;
    if (n > 0) out[m] = n;
  }
  return out;
}

export const RUTA_BASE = "src/__tests__/fixtures/studio-v3-deuda-base.json";

export type BaseDeuda = Record<string, Conteo>;

export function leerBase(root = process.cwd()): BaseDeuda {
  return JSON.parse(fs.readFileSync(path.resolve(root, RUTA_BASE), "utf8")) as BaseDeuda;
}

export function medirTodo(root = process.cwd()): BaseDeuda {
  const out: BaseDeuda = {};
  for (const a of archivosStudio(root)) {
    const c = medirArchivo(a, root);
    if (Object.keys(c).length > 0) out[a] = c;
  }
  return out;
}

/** Suma de cada métrica sobre un conjunto de archivos. */
export function totales(base: BaseDeuda, filtro: (archivo: string) => boolean = () => true): Conteo {
  const out: Conteo = {};
  for (const [a, c] of Object.entries(base)) {
    if (!filtro(a)) continue;
    for (const m of NOMBRES_METRICAS) if (c[m]) out[m] = (out[m] ?? 0) + c[m]!;
  }
  return out;
}

/**
 * Etapa 3 de consolidación · vocabulario y formato únicos (docs/GLOSSARY.md §6). Van aparte de METRICAS porque
 * nacen en cero: no llevan base y cualquier aparición hace fallar la prueba.
 */
export const REGLAS_DE_TEXTO = {
  /** Cifras y fechas salen de `@/lib/formato` y `@/lib/fechas-ar`. */
  formatoLocal: /\bIntl\.|\.toLocale(?:Date|Time)?String\(/g,
  /** «…» es un solo carácter. Los `...` del código (propagación) no van detrás de una letra. */
  tresPuntos: /(?<=[\p{L}\d)])\.\.\.(?=["'`<\s]|$)/gmu,
  /** Voseo: ni tuteo ni «aquí» ni «añadir». */
  tuteo:
    /(?<![\p{L}_$.-])(?:[Hh]az|Selecciona|[Ii]ntenta|Pasa el|Crea un[ao]?|Elige|Ingresa|Escribe|Revisa|Presiona|Recarga|Evalúa|Describe|Agrega|[Aa]ñad\p{L}+|[Pp]uedes|[Tt]ienes|[Dd]ebes|[Nn]ecesitas|[Qq]uieres|contigo|[Aa]quí)(?![\p{L}_$(])/gu,
  /** La persona es «Alumno». Los ids en minúscula (`"atleta"`) no son texto. */
  atleta: /(?<![\p{L}_$])Atletas?(?![\p{L}_$])|(?<=[\s>])atletas?(?=[\s.,;<])/gu,
  /** Los errores se escriben «No pudimos…». */
  noSePudo: /\b[Nn]o se pud(?:o|ieron)\b/g,
  /** «80,4 %» lleva espacio: sale de `formatearPorcentaje`. Las medidas de CSS y los `stop` del SVG no cuentan. */
  porcentajePegado: /(?<=>|> )\d+% |>\{[^{}\n]*\}%(?=<|\s)|^\s*\{[^{}\n]*\}%\s*$/gmu,
  /** El estado de la cuota se escribe con `CUOTA` (`@/lib/estado-cuota`). */
  cuotaConOtroNombre: /["'`>](?:Vencido|Vencidos|Debe|Pagado|Pagados|Liquidado)["'`<]/g,
} as const satisfies Record<string, RegExp>;

function caminarTs(root: string, dir: string, out: string[]): void {
  for (const e of fs.readdirSync(path.resolve(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) caminarTs(root, rel, out);
    else if (/(?<!\.d)\.ts$/.test(e.name) && !/\.(spec|test)\.ts$/.test(e.name)) out.push(rel);
  }
}

/**
 * Stores que no son de Studio: los del alumno (`/athlete`) escriben con su propio vocabulario. El resto de
 * `src/store/` sí llega a las pantallas del coach (avisos, nombres de respaldo del chat) y entra al contrato.
 */
const STORE_DE_ATHLETE = /^src\/store\/(?:athlete\/|use-athlete-)/;

/** Lo que un store compartido con `/athlete` escribe para el alumno: se permite solo esa regla, con su motivo. */
export const TEXTO_DE_STORE_PERMITIDO: Readonly<Record<string, string>> = {
  "src/store/use-chat-store.ts · formatoLocal": "`formatHora` da la hora de los mensajes también en el chat de /athlete",
  "src/store/use-ranking-store.ts · noSePudo": "RANKING_ALUMNO_ERROR_MSG se muestra solo en el ranking de /athlete",
};

/** Apariciones de cada regla de texto («archivo · regla · lo que encontró») en todo Studio, `.ts` y stores incluidos. */
export function medirTexto(root = process.cwd()): string[] {
  const ts: string[] = [];
  caminarTs(root, "src/components/coach", ts);
  const stores: string[] = [];
  caminarTs(root, "src/store", stores);
  ts.push(...stores.filter((a) => !STORE_DE_ATHLETE.test(a)));
  const out: string[] = [];
  for (const a of [...archivosStudio(root), ...ts].sort()) {
    const src = sinComentarios(fs.readFileSync(path.resolve(root, a), "utf8"));
    for (const [regla, re] of Object.entries(REGLAS_DE_TEXTO)) {
      if (`${a} · ${regla}` in TEXTO_DE_STORE_PERMITIDO) continue;
      for (const m of src.match(re) ?? []) out.push(`${a} · ${regla} · ${m}`);
    }
  }
  return out;
}

/** Clases `s-t-*` usadas en Studio que ninguna hoja de estilos define: no pintan nada. */
export function clasesDeTextoInexistentes(css: string, root = process.cwd()): string[] {
  const definidas = new Set([...css.matchAll(/\.(s-t-[a-z0-9-]+)/g)].map((m) => m[1]!));
  const out: string[] = [];
  for (const a of archivosStudio(root)) {
    const src = sinComentarios(fs.readFileSync(path.resolve(root, a), "utf8"));
    for (const c of new Set(src.match(/(?<![\w-])s-t-[a-z0-9-]+/g) ?? [])) if (!definidas.has(c)) out.push(`${a} · ${c}`);
  }
  return out;
}

/**
 * Etapa 7 · ninguna clase `s-*` sin regla ni regla sin uso. Cuenta como uso cualquier literal de `src/` (la galería
 * incluida, las pruebas no) y las clases que una hoja pone con `view-transition-class`. Un selector (`.s-…` en un
 * `querySelector` o en la hoja del vidrio) no es un uso.
 */
export const CLASE_SIN_REGLA_PERMITIDA: Readonly<Record<string, string>> = {
  "s-vt-agenda-panel": "es el `name` de una `ViewTransition` (class-agenda.tsx), no una clase",
};

/** Prefijos que se completan con `${…}`: no se pueden comprobar, así que cada uno lleva su motivo. */
export const CLASE_ARMADA_PERMITIDA: Readonly<Record<string, string>> = {
  "s-vt-ficha-": "arma el `view-transition-name` de cada bloque de la ficha (student-detail.tsx), no una clase",
};

export interface UsoDeClases {
  /** Clase usada en el código que ninguna hoja define, con los archivos que la usan. */
  sinRegla: Record<string, string[]>;
  /** Clase definida en las hojas de `v3/` que nadie usa. */
  sinUso: string[];
  /** Prefijos completados con una plantilla (`s-btn--${x}`) que no son una clase entera. */
  armadas: Record<string, string[]>;
}

/**
 * Cruza las clases `s-*` de un juego de hojas con las que escribe un juego de fuentes (`archivo → texto`).
 * Una fracción pegada (`s-bloque.5`, resto de un `py-2.5`) es parte del nombre: el navegador busca esa clase y no existe.
 */
export function cruzarClases(css: string, fuentes: ReadonlyMap<string, string>): UsoDeClases {
  const hojas = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const definidas = new Set([...hojas.matchAll(/\.(s-[\w-]+)/g)].map((m) => m[1]!));
  const usadas = new Set([...hojas.matchAll(/view-transition-class:([^;}]+)/g)].flatMap((m) => m[1]!.match(/s-[\w-]+/g) ?? []));
  const sinRegla: Record<string, string[]> = {};
  const armadas: Record<string, string[]> = {};
  for (const [archivo, src] of fuentes) {
    for (const [, clase, plantilla] of sinComentarios(src).matchAll(/(?<![\w.-])(s-[a-z0-9][\w-]*(?:\.\d+)?)(\$\{)?/g)) {
      usadas.add(clase!);
      if (definidas.has(clase!)) continue;
      const donde = ((plantilla ? armadas : sinRegla)[clase!] ??= []);
      if (!donde.includes(archivo)) donde.push(archivo);
    }
  }
  return { sinRegla, sinUso: [...definidas].filter((c) => !usadas.has(c)).sort(), armadas };
}

/** Fuentes de `src/` que pueden escribir una clase: todo `.ts` y `.tsx` menos las pruebas. */
export function fuentesConClases(root = process.cwd()): Map<string, string> {
  const out = new Map<string, string>();
  const entrar = (dir: string): void => {
    for (const e of fs.readdirSync(path.resolve(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "__tests__" && e.name !== "test-utils") entrar(rel);
      } else if (/\.tsx?$/.test(e.name) && !/\.(?:spec|test|d)\.tsx?$/.test(e.name)) {
        out.set(rel, fs.readFileSync(path.resolve(root, rel), "utf8"));
      }
    }
  };
  entrar("src");
  return out;
}

/**
 * Etapa 5b · los controles de Studio salen de `@/components/coach/glass`, que resuelve los dos modos del vidrio:
 * ninguna pantalla importa directo el botón, el botón con estado, las pestañas ni el menú de `ui/`. Lo que se
 * repite por fila o tarjeta usa el mismo envoltorio con `plano`.
 */
export const CONTROL_DIRECTO =
  /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\(\s*)["'](?:@\/components|(?:\.\.?\/)+(?:components\/)?)\/?ui\/(button|boton-estado|tabs|dropdown-menu)["']/g;

/** Dónde se permite, con el motivo. La lista solo puede achicarse: un permiso que ya no se usa hace fallar la prueba. */
export const CONTROL_DIRECTO_PERMITIDO: Readonly<Record<string, readonly string[]>> = {
  // Fijo: el menú de cuenta de la barra lateral de siempre, que solo existe con el vidrio apagado (el riel trae el suyo).
  "src/components/coach/armazon/barra-lateral.tsx": ["dropdown-menu"],
};

/** Capa escrita con número en una pantalla: `z-20`, `z-[5]`, `zIndex: 3`. La que lee un token no cuenta. */
export const CAPA_LITERAL = /(?<![\w-])-?z-(?:\[-?\d+\]|\d+)(?![\w-])|\bzIndex:\s*["']?-?\d+/g;

/** Las que quedan, por archivo: apilan piezas dentro de la Agenda y del constructor. Solo puede bajar. */
export const CAPA_LITERAL_PERMITIDA: Readonly<Record<string, number>> = {
  "src/components/coach/agenda/bloque-clase.tsx": 2,
  "src/components/coach/agenda/linea-ahora.tsx": 1,
  "src/components/coach/routine-builder/tablero-biblioteca.tsx": 1,
  "src/components/coach/routine-builder/vista-diaria.tsx": 1,
};

/** Cuántas capas con número tiene cada archivo de las pantallas. */
export function medirCapasLiterales(root = process.cwd()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of archivosStudio(root)) {
    if (!a.startsWith("src/components/coach/")) continue;
    const n = sinComentarios(fs.readFileSync(path.resolve(root, a), "utf8")).match(CAPA_LITERAL)?.length ?? 0;
    if (n > 0) out[a] = n;
  }
  return out;
}

/** Controles de `ui/` importados directo por cada archivo de las pantallas, sin la carpeta de los envoltorios. */
export function medirControlDirecto(root = process.cwd()): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of archivosStudio(root)) {
    if (!a.startsWith("src/components/coach/") || a.startsWith("src/components/coach/glass/")) continue;
    const src = sinComentarios(fs.readFileSync(path.resolve(root, a), "utf8"));
    const usa = [...new Set([...src.matchAll(CONTROL_DIRECTO)].map((m) => m[1]!))].sort();
    if (usa.length > 0) out[a] = usa;
  }
  return out;
}
