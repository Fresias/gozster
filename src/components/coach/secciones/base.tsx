"use client";

import * as React from "react";
import { ConDatosStudio, useDatosStudio } from "@/components/coach/studio-datos";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { obtenerSupabase } from "@/lib/supabase/perezoso";
import StudioCargando from "@/app/(coach)/studio/cargando";
import { ArmazonCargando } from "./armazon-cargando";

/** Encabezado que se pinta mientras llegan los datos: el mismo de la sección ya cargada. */
interface ArmazonDeSeccion {
  /** Sin título (Inicio saluda por el nombre y Agenda dice el mes) va el esqueleto con el encabezado en gris. */
  titulo?: string;
  descripcion?: string;
  indicadores?: number;
  /** Página de servidor con su propio límite: el esqueleto del límite y el de la sección son uno solo, sin corte. */
  sinMarcador?: boolean;
}

function Respaldo({ titulo, descripcion, indicadores }: ArmazonDeSeccion) {
  if (!titulo) return <StudioCargando />;
  return <ArmazonCargando titulo={titulo} descripcion={descripcion} indicadores={indicadores} />;
}

/**
 * GOZS-1299: base compartida de las secciones de Studio que esperan el dataset del layout.
 * Cada sección vive en su propio módulo para que ninguna ruta arrastre el JS de las otras tres.
 */
export function ConDatos({ children, sinMarcador, ...armazon }: ArmazonDeSeccion & { children: React.ReactNode }) {
  return (
    <ConDatosStudio respaldo={<Respaldo {...armazon} />} esperarDatos sinMarcador={sinMarcador}>
      {children}
    </ConDatosStudio>
  );
}

/** Límite de carga para páginas de servidor con `<Suspense>` propio (sin bloquear Server Components). */
export function ConDatosServidor({ children, sinMarcador, ...armazon }: ArmazonDeSeccion & { children: React.ReactNode }) {
  return (
    <ConDatosStudio respaldo={<Respaldo {...armazon} />} esperarDatos={false} sinMarcador={sinMarcador}>
      {children}
    </ConDatosStudio>
  );
}

export function useDatos() {
  const datos = useDatosStudio();
  if (!datos) throw new Error("Las secciones de Studio se renderizan dentro del layout de Studio.");
  // El servidor ya validó la sesión de esta carga. Se publica antes de los efectos de la sección
  // (por eso es de layout): los stores no le vuelven a preguntar a Auth quién es el usuario.
  const userId = datos.userId;
  React.useLayoutEffect(() => {
    if (userId) void obtenerSupabase().then((supabase) => publicarIdentidadValidada(supabase, userId));
  }, [userId]);
  return datos;
}
