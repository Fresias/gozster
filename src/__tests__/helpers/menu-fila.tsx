import * as React from "react";
import { render } from "@/test-utils/no-demo-literals";
import { crearColumnasAlumnos, type ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import type { Perfil } from "@/types/database.types";

/** Menú «⋯» abierto de una fila del directorio, con las acciones que recibe la tabla. */
export function menuDeFila(alumno: Perfil, extra: Partial<ContextoColumnasAlumnos> = {}) {
  const contexto: ContextoColumnasAlumnos = {
    alumnoActividades: [],
    contrataciones: [],
    planes: [],
    planesMembresia: [],
    molestias: [],
    esModoReal: true,
    puedeVerCuota: () => true,
    resolverEstadoCuota: () => null,
    planActivoDe: () => null,
    abrirFicha: () => {},
    adelantarFicha: () => {},
    abrirChat: () => {},
    menuAbiertoId: alumno.id,
    ...extra,
  };
  const columna = crearColumnasAlumnos(contexto).find((c) => c.id === "acciones");
  return render(<>{columna?.cell?.({ row: alumno, value: undefined, index: 0 })}</>);
}
