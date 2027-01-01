"use client";

import * as React from "react";
import { abrirFichaEnUrl } from "@/lib/ficha-en-url";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { puedeVerMontos, type KpisNegocio, type TipoRangoPeriodo } from "@/lib/kpis-negocio";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import type { DolorActivo } from "@/lib/dolor";
import type { ConteoDirectorio, PaginaVistaAlumnos } from "@/services/vista-alumnos-service";
import type { Perfil } from "@/types/database.types";
import { pedirCobroDeAlumno } from "@/lib/pedir-cobro";
import type { CuotaPendiente } from "@/lib/pendientes-hoy";
import { ClasesHoyAtajosChat } from "./clases-hoy-diferido";

interface PropsResumenInicio {
  kpis: KpisNegocio | null;
  isLiveInicio: boolean;
  kpisError: boolean;
  actualizarKpis: () => Promise<void>;
  activeRole: string;
  accesoFinanciero: boolean | null;
  veFinanzas: boolean;
  tipoPeriodo: TipoRangoPeriodo;
  faltanAlumnos: boolean;
  conteoInicial: ConteoDirectorio | undefined;
  personas: Perfil[];
  esCuotaAlDia: (alumno: Perfil) => boolean;
  sinEntrenarInicio: Perfil[];
  alumnosSinPlan: Perfil[];
  cuotasEnMoraInicio: number | undefined;
  setIsAssignModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  navegar: (url: string, opciones?: { scroll: boolean; }) => void;
  setSinEntrenarFilter: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentPage: (page: number) => void;
  molestiasActivas: DolorActivo[];
  cuotasParaRevisar: CuotaPendiente[];
  listaInicial: PaginaVistaAlumnos | undefined;
  revisandoTodos: boolean;
  revisarTodos: () => Promise<void>;
  setAssignRoutineTarget: React.Dispatch<React.SetStateAction<Perfil | null>>;
  openChatForAlumno: (alumnoId: string) => void;
  setTotalParaRevisar: React.Dispatch<React.SetStateAction<number | null>>;
  setConteoClasesHoy: React.Dispatch<React.SetStateAction<number | null>>;
}

/** KPIs del mes, «Para revisar hoy» y clases de hoy. */
export function ResumenInicio({
  kpis,
  isLiveInicio,
  kpisError,
  actualizarKpis,
  activeRole,
  accesoFinanciero,
  veFinanzas,
  tipoPeriodo,
  faltanAlumnos,
  conteoInicial,
  personas,
  esCuotaAlDia,
  sinEntrenarInicio,
  alumnosSinPlan,
  cuotasEnMoraInicio,
  setIsAssignModalOpen,
  navegar,
  setSinEntrenarFilter,
  setCurrentPage,
  molestiasActivas,
  cuotasParaRevisar,
  listaInicial,
  revisandoTodos,
  revisarTodos,
  setAssignRoutineTarget,
  openChatForAlumno,
  setTotalParaRevisar,
  setConteoClasesHoy,
}: PropsResumenInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  return (
    <>
      {/* Fila superior de 4 KPIs consumiendo la fuente única de verdad KpisNegocio (GOZS-379, FIX-06, FIX-08) */}
      <div>
        <BusinessKpiStrip
          kpis={kpis ?? undefined}
          cargando={isLiveInicio && kpis === null}
          error={kpisError}
          onRetry={actualizarKpis}
          puedeVer={puedeVerMontos(activeRole, accesoFinanciero)}
          veCuotas={veFinanzas}
          rol={activeRole}
          periodo={tipoPeriodo}
          totalAlumnos={(faltanAlumnos && conteoInicial?.todos) || personas.length}
          alumnosAlDia={
            isLiveInicio
              ? (faltanAlumnos ? conteoInicial?.al_dia : undefined) ?? (veFinanzas ? personas.filter(esCuotaAlDia).length : 0)
              : undefined
          }
          sinEntrenarNombres={sinEntrenarInicio.map((a) => a.nombre_completo)}
          sinEntrenarAlDia={veFinanzas && !faltanAlumnos ? sinEntrenarInicio.filter(esCuotaAlDia).length : undefined}
          sinRutina={(faltanAlumnos ? conteoInicial?.sin_rutina : undefined) ?? alumnosSinPlan.length}
          sinRutinaParcial={faltanAlumnos && conteoInicial?.sin_rutina === undefined}
          cuotasEnMora={cuotasEnMoraInicio}
          onAsignarClick={() => setIsAssignModalOpen(true)}
          onIngresosClick={() => {
            navegar("/studio/ingresos");
          }}
          onSinEntrenarClick={() => {
            setSinEntrenarFilter(true);
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Bloque central: 'Para revisar hoy' + 'Clases de hoy y atajos de chat' (L02-P01: 2fr/1fr >=1024, 1 col debajo) */}
      <div className="grid grid-cols-1 gap-3 md:gap-4 lg:items-start lg:grid-cols-[minmax(0,1.82fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <ParaRevisarHoy
            molestias={isLiveInicio ? molestiasActivas : undefined}
            cuotasVencidas={cuotasParaRevisar}
            sinRutina={alumnosSinPlan.map((a) => ({ alumnoId: a.id, alumnoNombre: a.nombre_completo }))}
            sinEntrenar={
              isLiveInicio && kpis === null
                ? null
                : sinEntrenarInicio.map((a) => ({
                    alumnoId: a.id,
                    alumnoNombre: a.nombre_completo || "Alumno",
                    ultimoEntreno: a.ultimo_entreno_at,
                  }))
            }
            parcial={
              faltanAlumnos
                ? {
                    revisados: listaInicial!.filas.length,
                    total: conteoInicial?.todos,
                    totales: {
                      ...(veFinanzas && conteoInicial?.debe !== undefined && { cuota: conteoInicial.debe }),
                      ...(conteoInicial?.sin_rutina !== undefined && { sin_rutina: conteoInicial.sin_rutina }),
                      ...(kpis && { sin_entrenar: kpis.sin_entrenar_7d_ids.length }),
                    },
                    cargando: revisandoTodos,
                    onRevisarTodos: revisarTodos,
                  }
                : null
            }
            veCuotas={veFinanzas}
            isLiveMode={isLiveInicio}
            onSelectAlumno={(id) => abrirFichaEnUrl(id)}
            onGestionarCobro={(id) => {
              pedirCobroDeAlumno(id);
              navegar("/studio/cobros");
            }}
            onAsignarRutina={(id) => setAssignRoutineTarget(personas.find((a) => a.id === id) ?? null)}
            onEscribirle={openChatForAlumno}
            onTotalChange={setTotalParaRevisar}
          />
        </div>
        <div className="min-w-0">
          <ClasesHoyAtajosChat
            isLiveMode={isLiveInicio}
            onConteoHoy={setConteoClasesHoy}
          />
        </div>
      </div>
    </>
  );
}
