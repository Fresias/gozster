"use client";

import * as React from "react";
import { ConDatosStudio, useDatosStudio } from "@/components/coach/studio-datos";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { obtenerSupabase } from "@/lib/supabase/perezoso";
import StudioCargando from "@/app/(coach)/studio/cargando";

/**
 * GOZS-1299: base compartida de las secciones de Studio que esperan el dataset del layout.
 * Cada sección vive en su propio módulo para que ninguna ruta arrastre el JS de las otras tres.
 */
export function ConDatos({ children }: { children: React.ReactNode }) {
  return (
    <ConDatosStudio respaldo={<StudioCargando />} esperarDatos>
      {children}
    </ConDatosStudio>
  );
}

/** Límite de carga para páginas de servidor con `<Suspense>` propio (sin bloquear Server Components). */
export function ConDatosServidor({ children }: { children: React.ReactNode }) {
  return (
    <ConDatosStudio respaldo={<StudioCargando />} esperarDatos={false}>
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
