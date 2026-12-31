"use client";

import * as React from "react";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { sumarFilas, type PaginaMatrizSalud, type RutinaSalud } from "@/lib/metricas-salud";
import { MetricasSaludError, fetchMatrizSalud, fetchRutinaSalud } from "@/services/metricas-salud-service";

/**
 * Lectura de «Lesiones y molestias» para la tarjeta de Métricas.
 *
 * - Se pide al montar la tarjeta (al entrar a Métricas) y después del arranque de Studio: si se entra
 *   directo a /studio/metricas, espera a `sync_studio` como las demás lecturas secundarias (ADR-007).
 * - **Datos de salud: solo en memoria.** Viven en el estado de este hook y se van al salir de la pantalla.
 *   No hay caché entre visitas, ni Cache API, ni almacenamiento local: cada entrada lee de la base, así un
 *   dolor atendido en la ficha o un consentimiento revocado se ven en la lectura siguiente.
 * - Lo leído queda atado al usuario de la sesión: con otro usuario no se muestra nada de lo anterior.
 * - La rutina se pide solo para la fila elegida, una vez por alumno mientras la tarjeta está montada.
 */

export type RutinaDeFila =
  | { fase: "cargando" }
  | { fase: "lista"; rutina: RutinaSalud }
  | { fase: "error" };

export type EstadoMatrizSalud =
  | { fase: "cargando" }
  /** Sin conexión y sin una lectura previa en memoria. */
  | { fase: "sin-conexion" }
  | { fase: "error"; sinAcceso: boolean }
  | {
      fase: "lista";
      pagina: PaginaMatrizSalud;
      /** Momento de la lectura: las fechas relativas se calculan contra este reloj, no contra el del dibujo. */
      leidoEn: Date;
      mas: "quieto" | "cargando" | "error";
    };

export interface MatrizSaludLeida {
  estado: EstadoMatrizSalud;
  /** Vuelve a pedir la primera página: la tarjeta pasa por el esqueleto. */
  reintentar: () => void;
  cargarMas: () => void;
  rutinas: Readonly<Record<string, RutinaDeFila>>;
  pedirRutina: (alumnoId: string) => void;
}

interface Lectura {
  de: string | null;
  pagina: PaginaMatrizSalud;
  leidoEn: Date;
}

export function useMatrizSalud(userId: string | null, sinConexion: boolean): MatrizSaludLeida {
  const [lectura, setLectura] = React.useState<Lectura | null>(null);
  const [fallo, setFallo] = React.useState<{ de: string | null; sinAcceso: boolean } | null>(null);
  const [intento, setIntento] = React.useState(0);
  const [mas, setMas] = React.useState<"quieto" | "cargando" | "error">("quieto");
  const [rutinas, setRutinas] = React.useState<{ de: string | null; porAlumno: Record<string, RutinaDeFila> }>({ de: userId, porAlumno: {} });
  // Rutinas ya pedidas (o en vuelo): StrictMode corre los efectos dos veces y no tiene que salir dos veces.
  const pedidas = React.useRef(new Set<string>());
  // Dos toques seguidos en «Ver más» piden una sola página.
  const masEnVuelo = React.useRef(false);

  const actual = lectura && lectura.de === userId ? lectura : null;
  const falloActual = fallo && fallo.de === userId ? fallo : null;
  const leida = actual !== null;

  React.useEffect(() => {
    if (leida || sinConexion) return;
    let vigente = true;
    const cancelar = despuesDelArranqueStudio(() => {
      if (!vigente) return;
      fetchMatrizSalud(0).then(
        (pagina) => {
          if (!vigente) return;
          setLectura({ de: userId, pagina, leidoEn: new Date() });
          setFallo(null);
          setMas("quieto");
        },
        (e: unknown) => {
          if (vigente) setFallo({ de: userId, sinAcceso: e instanceof MetricasSaludError && e.sinAcceso });
        },
      );
    });
    return () => {
      vigente = false;
      cancelar();
    };
  }, [userId, sinConexion, intento, leida]);

  const reintentar = React.useCallback(() => {
    setFallo(null);
    setIntento((n) => n + 1);
  }, []);

  const siguiente = actual?.pagina.siguiente ?? null;
  const cargarMas = React.useCallback(() => {
    if (siguiente === null || sinConexion || masEnVuelo.current) return;
    masEnVuelo.current = true;
    setMas("cargando");
    fetchMatrizSalud(siguiente)
      .then(
        (pagina) => {
          // El resumen y el corte son los de la lectura más nueva; las filas se suman sin repetir alumnos.
          setLectura((l) => (l && l.de === userId ? { ...l, pagina: { ...pagina, filas: sumarFilas(l.pagina.filas, pagina.filas) } } : l));
          setMas("quieto");
        },
        () => setMas("error"),
      )
      .finally(() => {
        masEnVuelo.current = false;
      });
  }, [siguiente, sinConexion, userId]);

  const pedirRutina = React.useCallback(
    (alumnoId: string) => {
      const clave = `${userId ?? ""}\u0000${alumnoId}`;
      if (!alumnoId || sinConexion || pedidas.current.has(clave)) return;
      pedidas.current.add(clave);
      const guardar = (valor: RutinaDeFila) =>
        setRutinas((r) => ({ de: userId, porAlumno: { ...(r.de === userId ? r.porAlumno : {}), [alumnoId]: valor } }));
      guardar({ fase: "cargando" });
      fetchRutinaSalud(alumnoId).then(
        (rutina) => guardar({ fase: "lista", rutina }),
        () => {
          // Un pedido que falló se puede volver a hacer.
          pedidas.current.delete(clave);
          guardar({ fase: "error" });
        },
      );
    },
    [userId, sinConexion],
  );

  const estado: EstadoMatrizSalud = actual
    ? { fase: "lista", pagina: actual.pagina, leidoEn: actual.leidoEn, mas }
    : falloActual
      ? { fase: "error", sinAcceso: falloActual.sinAcceso }
      : sinConexion
        ? { fase: "sin-conexion" }
        : { fase: "cargando" };

  return {
    estado,
    reintentar,
    cargarMas,
    rutinas: rutinas.de === userId ? rutinas.porAlumno : SIN_RUTINAS,
    pedirRutina,
  };
}

const SIN_RUTINAS: Readonly<Record<string, RutinaDeFila>> = {};
