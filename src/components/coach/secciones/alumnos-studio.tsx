"use client";

import { DESCRIPCION_ALUMNOS, GestionAlumnos } from "@/components/coach/gestion-alumnos";
import { ConDatos, useDatos } from "./base";

function Gestion() {
  const { userId } = useDatos();
  return <GestionAlumnos userId={userId ?? null} />;
}

/** GOZS-1502: sección «Alumnos» de Studio (Gestión de alumnos) dentro del layout con datos. */
export function GestionAlumnosStudio() {
  return (
    <ConDatos titulo="Alumnos" descripcion={DESCRIPCION_ALUMNOS}>
      <Gestion />
    </ConDatos>
  );
}
