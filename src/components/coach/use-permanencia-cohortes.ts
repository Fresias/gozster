"use client";

import * as React from "react";
import type { FiltroActividad } from "@/lib/alumno-actividades";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import type { CohortePermanencia } from "@/lib/permanencia-cohorte";
import { clavePermanencia, permanenciaCohortesCache } from "@/lib/permanencia-cohorte-cache";
import { obtenerPermanenciaCohortes } from "@/services/permanencia-service";

export interface OpcionesPermanencia {
  /** Coach de la sesión: es la clave de la última lectura guardada. */
  userId: string | null;
  /** Filtro de actividad de Métricas. */
  actividad: FiltroActividad;
  /** Con datos reales. Apagada no pide nada. */
  activa: boolean;
  /** Sin conexión no se pide: se muestra lo último que haya. */
  sinConexion: boolean;
}

export interface LecturaPermanencia {
  /** `null` mientras no hay ninguna lectura de esta cartera con esta actividad. */
  cohortes: CohortePermanencia[] | null;
  /** El último pedido falló. */
  error: boolean;
  /** Hay un pedido en vuelo. */
  pidiendo: boolean;
  reintentar: () => void;
}

interface Estado {
  /** A quién y con qué filtro corresponde lo guardado acá. */
  llave: string;
  cohortes: CohortePermanencia[] | null;
  fase: "reposo" | "pidiendo" | "error";
}

/**
 * Lee `obtener_permanencia_cohortes` al entrar a Métricas y cada vez que cambia el filtro de actividad.
 *
 * - ADR-007: nunca en el arranque. Si la página se abre directo, espera a que termine `sync_studio`
 *   (`despuesDelArranqueStudio`) y recién entonces pide.
 * - Caché corta por coach y actividad: con una lectura de menos de 30 s no se repite el pedido; pasado
 *   ese tiempo se vuelve a pedir mostrando mientras tanto lo anterior. «Reintentar» pide siempre.
 */
export function usePermanenciaCohortes({ userId, actividad, activa, sinConexion }: OpcionesPermanencia): LecturaPermanencia {
  const llave = `${userId ?? ""}|${actividad}`;
  const clave = clavePermanencia(userId, actividad);
  const [estado, setEstado] = React.useState<Estado>(() => ({
    llave,
    cohortes: permanenciaCohortesCache.leer(clave),
    fase: "reposo",
  }));
  // Cambió el coach o el filtro: se parte de la última lectura de esa combinación (o del esqueleto).
  if (estado.llave !== llave) {
    setEstado({ llave, cohortes: permanenciaCohortesCache.leer(clave), fase: "reposo" });
  }
  const [reintento, setReintento] = React.useState<{ llave: string; n: number }>({ llave, n: 0 });
  const forzado = reintento.llave === llave ? reintento.n : 0;

  React.useEffect(() => {
    if (!activa || sinConexion) return;
    if (forzado === 0 && permanenciaCohortesCache.faltaParaVencer(clave) > 0) return;
    let vigente = true;
    const cancelar = despuesDelArranqueStudio(() => {
      if (!vigente) return;
      setEstado((e) => (e.llave === llave ? { ...e, fase: "pidiendo" } : e));
      obtenerPermanenciaCohortes(actividad).then(
        (cohortes) => {
          permanenciaCohortesCache.guardar(clave, cohortes);
          if (vigente) setEstado({ llave, cohortes, fase: "reposo" });
        },
        () => {
          if (vigente) setEstado((e) => (e.llave === llave ? { ...e, fase: "error" } : e));
        },
      );
    });
    return () => {
      vigente = false;
      cancelar();
    };
  }, [activa, sinConexion, llave, clave, actividad, forzado]);

  const actual = estado.llave === llave ? estado : null;
  return {
    cohortes: actual?.cohortes ?? null,
    error: actual?.fase === "error",
    pidiendo: actual?.fase === "pidiendo",
    reintentar: () => setReintento((r) => ({ llave, n: (r.llave === llave ? r.n : 0) + 1 })),
  };
}
