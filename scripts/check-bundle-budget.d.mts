export interface ConfigPresupuestoRuta {
  shellHtml: string;
  analyzeData: string;
  limiteKb: number;
  /** GOZS-1545: patrones de rutas de módulo que no pueden estar en los chunks iniciales. */
  modulosProhibidos?: string[];
}

export type MapaPresupuestosRutas = Record<string, ConfigPresupuestoRuta>;

export interface MedicionRuta {
  chunks: number;
  bytes: number;
  actualKb: number;
  /** GOZS-1545: KB de `<script noModule>` (informativo; no cuenta para el presupuesto). */
  noModuleKb: number;
}

export interface ResultadoRuta {
  ruta: string;
  actualKb: number;
  limiteKb: number;
  ok: boolean;
}

export interface ResultadoEvaluacionBundle {
  ok: boolean;
  resultados: ResultadoRuta[];
  errores: string[];
}

export interface ResultadoChequeoBundle extends ResultadoEvaluacionBundle {
  detalle: Record<string, MedicionRuta>;
}

export interface OpcionesChequeoBundle {
  presupuestos?: MapaPresupuestosRutas;
  requireAnalyze?: boolean;
}

export const PRESUPUESTOS_RUTAS_DEFAULT: { studio: ConfigPresupuestoRuta };
export function extraerScriptsDesdeHtml(html: string): string[];
export function extraerScriptsNoModule(html: string): string[];
export function modulosEnChunksIniciales(
  nextDir: string,
  configRuta: ConfigPresupuestoRuta,
  scriptsIniciales: string[],
): string[];
export function medirRutaDesdeShellHtml(nextDir: string, configRuta: ConfigPresupuestoRuta): MedicionRuta;
export function verificarAnalyzeData(nextDir: string, configRuta: ConfigPresupuestoRuta): string;
export function evaluarPresupuestoBundle(
  medicionesKb: Record<string, number>,
  presupuestos?: MapaPresupuestosRutas,
): ResultadoEvaluacionBundle;
export function ejecutarChequeoEnDirectorio(
  nextDir: string,
  opciones?: OpcionesChequeoBundle,
): ResultadoChequeoBundle;
