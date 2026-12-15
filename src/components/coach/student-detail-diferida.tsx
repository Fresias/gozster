"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * GOZS-1449 (T-25) · La ficha del alumno (`student-detail` y sus islas) sale del camino inicial de
 * Inicio: se baja al abrirla, al señalar Inicio desde otra sección (pedir en la intención) o con el
 * navegador ocioso estando en Inicio.
 *
 * Con SSR (sin `ssr: false`): `/studio?alumno=<id>` cargado en frío trae la ficha en el HTML. Si el
 * chunk no baja (sin red), el error no se traga: lo recibe el límite de error de Studio.
 */
export const cargarFichaAlumno = () => import("@/components/coach/student-detail");

/** Adelanta el chunk de la ficha. Sin red no pasa nada: la ficha lo vuelve a pedir al abrirse. */
export function precargarFichaAlumno(): void {
  cargarFichaAlumno().catch(() => {});
}

export function FichaAlumnoEsqueleto() {
  return (
    <div
      role="status"
      data-testid="ficha-alumno-esqueleto"
      className="s-carga space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Cargando ficha del alumno"
    >
      <span className="sr-only">Cargando ficha del alumno</span>
      <div className="s-carga__cab">
        <Skeleton shape="circle" />
        <Skeleton style={{ height: 32, width: "min(280px, 70%)" }} />
        <Skeleton shape="text" style={{ height: 16, width: "min(200px, 50%)" }} />
      </div>
      <div className="s-grilla-kpi">
        {[...Array(2)].map((_, i) => (
          <Card key={i}>
            <Skeleton shape="title" style={{ width: 144 }} />
            <Skeleton shape="text" style={{ width: "90%" }} />
            <Skeleton shape="text" style={{ width: "70%" }} />
          </Card>
        ))}
      </div>
    </div>
  );
}

type StudentDetailProps = React.ComponentProps<
  Awaited<ReturnType<typeof cargarFichaAlumno>>["StudentDetail"]
>;

/**
 * `React.lazy` (debajo de `next/dynamic`) guarda el rechazo del chunk: sin red, la ficha quedaría en
 * error hasta recargar. Si el chunk falla, el componente diferido se rearma para que el próximo render
 * (el «Reintentar» del límite de error de Studio) lo vuelva a pedir.
 */
function crearFichaDiferida() {
  return dynamic(
    () =>
      cargarFichaAlumno().then(
        (m) => m.StudentDetail,
        (error: unknown) => {
          FichaDiferida = crearFichaDiferida();
          throw error;
        },
      ),
    { loading: () => <FichaAlumnoEsqueleto /> },
  );
}
// PascalCase obligatorio con React Compiler (`reactCompiler: true`, GOZS-1540): si el identificador
// empieza en minúscula, el compilador inlina el alias local y JSX emite el tag HTML `<fichaDiferida />`.
let FichaDiferida = crearFichaDiferida();

export function StudentDetailDiferida(props: StudentDetailProps) {
  return <FichaDiferida {...props} />;
}
