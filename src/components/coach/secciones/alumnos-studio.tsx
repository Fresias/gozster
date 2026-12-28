"use client";

import { DESCRIPCION_ALUMNOS, GestionAlumnos } from "@/components/coach/gestion-alumnos";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import { ConDatos, useDatos } from "./base";

function Gestion() {
  const { userId, userRole, dataset } = useDatos();
  const veFinanzas = puedeVerFinanzas({
    userId: userId ?? null,
    rol: userRole,
    accesoFinanciero: dataset.accesoFinanciero ?? null,
  });
  return <GestionAlumnos userId={userId ?? null} rol={userRole} veFinanzas={veFinanzas} />;
}

/** GOZS-1502: sección «Alumnos» de Studio (Gestión de alumnos) dentro del layout con datos. */
export function GestionAlumnosStudio() {
  return (
    <ConDatos titulo="Alumnos" descripcion={DESCRIPCION_ALUMNOS}>
      <Gestion />
    </ConDatos>
  );
}
