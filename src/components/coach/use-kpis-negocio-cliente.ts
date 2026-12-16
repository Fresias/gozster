"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/browser";
import { obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import {
  claveKpisMesEnCurso,
  faltaParaVencerKpis,
  useKpisNegocioCache,
  vigilarCambiosDeKpis,
} from "@/store/use-kpis-negocio-cache";

/**
 * GOZS-1408: KPIs del mes en curso (lo que antes esperaba el SSR de Dashboard, Métricas e Ingresos)
 * leídos desde el navegador, así el HTML responde sin esperar `obtener_kpis_negocio`.
 * `kpis` es null mientras no hay dato (la pantalla pone el hueco, no ceros); con un dato reciente
 * de la sesión se pinta al instante y no se vuelve a pedir hasta que vence.
 */
export function useKpisNegocioCliente(
  userId: string | null,
  rol: string,
  mensajeError: string,
): { kpis: KpisNegocio | null; error: string | null; reintentar: () => void } {
  // GOZS-1560: misma clave que Inicio (del día 1 a hoy): navegar entre las dos no repite el pedido.
  const clave = claveKpisMesEnCurso(userId, rol);
  const kpis = useKpisNegocioCache((s) => s.porClave[clave] ?? null);
  const guardar = useKpisNegocioCache((s) => s.guardar);
  const [error, setError] = React.useState<string | null>(null);
  const [intento, setIntento] = React.useState(0);

  React.useEffect(() => {
    let vigente = true;
    vigilarCambiosDeKpis();
    const pedir = () => {
      obtenerKpisNegocio(createClient(), { rol })
        .then((nuevos) => {
          guardar(clave, nuevos);
          if (vigente) setError(null);
        })
        .catch(() => {
          // Sin fallback a datos sintéticos ni error crudo (GOZS-912).
          if (vigente) setError(mensajeError);
        });
    };
    const espera = intento === 0 ? faltaParaVencerKpis(clave) : 0;
    const timer = espera > 0 ? setTimeout(pedir, espera) : null;
    if (!timer) pedir();
    return () => {
      vigente = false;
      if (timer) clearTimeout(timer);
    };
  }, [clave, rol, guardar, intento, mensajeError]);

  const reintentar = React.useCallback(() => setIntento((n) => n + 1), []);
  return { kpis, error, reintentar };
}
