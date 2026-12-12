import { crearCacheFresca } from "@/lib/frescura";
import type { MetricasRetencionRpc } from "@/services/analiticas-service";

/** Tiempo durante el que Dashboard y Métricas dan por buena su última lectura de retención. */
export const RETENCION_FRESCURA_MS = 30_000;

/** Última lectura de `obtener_metricas_retencion` por coach, para mostrarla al volver a la sección. */
export const metricasRetencionCache = crearCacheFresca<MetricasRetencionRpc>(RETENCION_FRESCURA_MS);
