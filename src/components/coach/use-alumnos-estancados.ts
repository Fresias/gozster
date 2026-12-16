"use client";

import * as React from "react";
import { crearCacheFresca } from "@/lib/frescura";
import { fetchAlumnosEstancados, type AlumnoEstancado } from "@/services/alumnos-service";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";

/** GOZS-1437: la marca de estancado cambia como mucho una vez por día; 5 minutos alcanzan. */
export const ESTANCADOS_FRESCURA_MS = 5 * 60_000;

const cache = crearCacheFresca<AlumnoEstancado[]>(ESTANCADOS_FRESCURA_MS);
// Inicio y Dashboard pueden montar casi juntos: comparten la lectura que ya está en vuelo.
const enVuelo = new Map<string, Promise<AlumnoEstancado[]>>();
// Claves cuya lectura se cayó (sin red) y no tienen dato previo: se muestran sin marca, no con esqueleto.
const sinDato = new Set<string>();

function pedir(clave: string): Promise<AlumnoEstancado[]> {
  const previa = enVuelo.get(clave);
  if (previa) return previa;
  const lectura = fetchAlumnosEstancados()
    .then((filas) => {
      // Un error de la RPC llega como [] (`fetchAlumnosEstancados`) y también se guarda: no se repite
      // una consulta que tarda segundos en cada entrada a Inicio o Dashboard.
      cache.guardar(clave, filas);
      sinDato.delete(clave);
      return filas;
    })
    .finally(() => enVuelo.delete(clave));
  enVuelo.set(clave, lectura);
  return lectura;
}

/**
 * GOZS-1437 (T-04): alumnos estancados leídos desde el navegador, solo en las secciones que los
 * muestran (Inicio y Dashboard). Antes iban en el `Promise.all` del layout y cada carga de Studio
 * esperaba a `obtener_alumnos_estancados`, que recorre todo el historial de series.
 *
 * Devuelve `null` mientras no hay dato (Dashboard pone el esqueleto; Inicio, la lista sin marca).
 * Con una lectura de menos de 5 minutos se pinta al instante y no se vuelve a pedir. Si la RPC falla,
 * queda la lista vacía: la marca es secundaria y no debe dejar un esqueleto ni una pantalla de error.
 */
export function useAlumnosEstancados(userId: string | null): AlumnoEstancado[] | null {
  const [, setVersion] = React.useState(0);

  React.useEffect(() => {
    if (!userId || cache.faltaParaVencer(userId) > 0) return;
    let vigente = true;
    // ADR-007 T07: en el arranque espera a `sync_studio` (un solo viaje); después corre en el acto.
    const cancelar = despuesDelArranqueStudio(() => {
      pedir(userId)
        .catch(() => {
          // Sin red: sin marca, y no se guarda en la caché para volver a pedir en la próxima entrada.
          if (cache.leer(userId) === null) sinDato.add(userId);
        })
        .finally(() => {
          if (vigente) setVersion((v) => v + 1);
        });
    });
    return () => {
      vigente = false;
      cancelar();
    };
  }, [userId]);

  if (!userId) return [];
  return cache.leer(userId) ?? (sinDato.has(userId) ? [] : null);
}
