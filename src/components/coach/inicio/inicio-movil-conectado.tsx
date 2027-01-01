"use client";

import * as React from "react";
import { abrirFichaEnUrl } from "@/lib/ficha-en-url";
import { claveDia } from "@/lib/hora-gimnasio";
import { fechaDiaMes } from "@/lib/fechas-ar";
import { puedeVerMontos, type KpisNegocio } from "@/lib/kpis-negocio";
import { molestiasPendientes, type CuotaPendiente } from "@/lib/pendientes-hoy";
import { pedirCobroDeAlumno } from "@/lib/pedir-cobro";
import type { FichaInicio } from "@/lib/inicio-fichas";
import type { DolorActivo } from "@/lib/dolor";
import { esCobroVencido, type CobroItem } from "@/store/use-cobros-store";
import type { ConteoDirectorio } from "@/services/vista-alumnos-service";
import type { Perfil } from "@/types/database.types";
import { estaDeBaja } from "@/lib/baja-alumno";
import { InicioMovil, type CobroHojaInicio } from "./inicio-movil";
import { agruparCuotas } from "./franja-cuotas";
import { useConteoClasesHoy } from "@/components/coach/clases-hoy-atajos-chat";

interface PropsInicioMovilConectado {
  kpis: KpisNegocio | null;
  isLiveInicio: boolean;
  isOnline: boolean;
  activeRole: string;
  accesoFinanciero: boolean | null;
  veFinanzas: boolean;
  faltanAlumnos: boolean;
  conteoInicial: ConteoDirectorio | undefined;
  personas: Perfil[];
  esCuotaAlDia: (alumno: Perfil) => boolean;
  /** Estado de cuota del directorio (AL_DIA, PENDIENTE, VENCIDA, EN_PAUSA, SIN_PLAN). */
  resolverEstadoCuota: (alumno: Perfil) => string | null;
  sinEntrenarInicio: Perfil[];
  alumnosSinPlan: Perfil[];
  molestiasActivas: DolorActivo[];
  cuotasParaRevisar: CuotaPendiente[];
  cobrosInicio: CobroItem[];
  navegar: (url: string, opciones?: { scroll: boolean }) => void;
  setAssignRoutineTarget: React.Dispatch<React.SetStateAction<Perfil | null>>;
  openChatForAlumno: (alumnoId: string) => void;
  /** GOZS-1887: el saludo de Inicio («N clases hoy · N pendientes») también en el celular. */
  setConteoClasesHoy: (conteo: number | null) => void;
  setTotalParaRevisar: (total: number | null) => void;
}

/**
 * GOZS-1742: Inicio en el celular con los mismos datos que el de escritorio (`ResumenInicio`): las
 * listas de «Para revisar hoy» y los alumnos al día, contados por la misma función.
 */
export function InicioMovilConectado({
  kpis,
  isLiveInicio,
  isOnline,
  activeRole,
  accesoFinanciero,
  veFinanzas,
  faltanAlumnos,
  conteoInicial,
  personas,
  esCuotaAlDia,
  resolverEstadoCuota,
  sinEntrenarInicio,
  alumnosSinPlan,
  molestiasActivas,
  cuotasParaRevisar,
  cobrosInicio,
  navegar,
  setAssignRoutineTarget,
  openChatForAlumno,
  setConteoClasesHoy,
  setTotalParaRevisar,
}: PropsInicioMovilConectado) {
  "use no memo"; // Igual que ResumenInicio: sin React Compiler.
  useConteoClasesHoy(isLiveInicio, setConteoClasesHoy);
  const molestias = React.useMemo(
    () => (isLiveInicio ? molestiasPendientes(molestiasActivas) : []),
    [isLiveInicio, molestiasActivas],
  );
  const sinRutina = React.useMemo(
    () => alumnosSinPlan.map((a) => ({ alumnoId: a.id, alumnoNombre: a.nombre_completo })),
    [alumnosSinPlan],
  );
  const sinEntrenar = React.useMemo(
    () =>
      sinEntrenarInicio.map((a) => ({
        alumnoId: a.id,
        alumnoNombre: a.nombre_completo || "Alumno",
        ultimoEntreno: a.ultimo_entreno_at,
      })),
    [sinEntrenarInicio],
  );
  // «Al día»: la misma cuenta que la tarjeta de escritorio y el chip del directorio.
  const alDia = React.useMemo(
    () => personas.filter(esCuotaAlDia).map((a) => ({ alumnoId: a.id, alumnoNombre: a.nombre_completo || "Alumno" })),
    [personas, esCuotaAlDia],
  );
  // GOZS-1848: franja «Cuotas» con el mismo estado que el directorio; sin las bajas y solo con permiso.
  const cuotasPorEstado = React.useMemo(
    () => (veFinanzas ? agruparCuotas(personas.filter((a) => !estaDeBaja(a)), resolverEstadoCuota) : undefined),
    [veFinanzas, personas, resolverEstadoCuota],
  );
  const activos =
    kpis?.alumnos_activos || personas.filter((a) => a.estado_membresia === "ACTIVA").length;

  const totalesServidor = React.useMemo((): Partial<Record<FichaInicio, number>> => {
    if (!faltanAlumnos) return {};
    return {
      ...(veFinanzas && conteoInicial?.debe !== undefined && { cuota: conteoInicial.debe }),
      ...(conteoInicial?.sin_rutina !== undefined && { sin_rutina: conteoInicial.sin_rutina }),
      ...(kpis && { sin_entrenar: kpis.sin_entrenar_7d_ids.length }),
      ...(veFinanzas && conteoInicial && { al_dia: conteoInicial.al_dia }),
    };
  }, [faltanAlumnos, veFinanzas, conteoInicial, kpis]);

  // GOZS-1412: sin permiso la base manda los montos en NULL: la cabecera no inventa un $0.
  const veMontos = puedeVerMontos(activeRole, accesoFinanciero) && kpis !== null && kpis.cobrado !== null;
  const cobrado = veMontos ? (kpis!.ingresos_mes ?? kpis!.cobrado ?? 0) : null;
  const porCobrar = veMontos ? (kpis!.a_cobrar ?? (kpis!.porCobrar ?? 0) + (kpis!.vencido ?? 0)) : null;

  const hoyIso = claveDia(new Date());
  const { cobrosPorCobrar, cobrosCobrados } = React.useMemo(() => {
    const activosCobros = veFinanzas ? cobrosInicio.filter((c) => c.alumnoActivo !== false) : [];
    const porCobrarLista: CobroHojaInicio[] = activosCobros
      .filter((c) => c.estado !== "PAGADO")
      .map((c) => ({
        id: c.id,
        alumnoId: c.alumnoId,
        alumnoNombre: c.alumnoNombre,
        monto: c.monto,
        fecha: c.fechaVencimiento,
        vencida: esCobroVencido(c, hoyIso),
      }))
      .sort((a, b) => Number(b.vencida) - Number(a.vencida) || (a.fecha ?? "").localeCompare(b.fecha ?? ""));
    const mes = hoyIso.slice(0, 7);
    const cobradosLista: CobroHojaInicio[] = activosCobros
      .filter((c) => c.ultimoPago && claveDia(c.ultimoPago.fechaPago).slice(0, 7) === mes)
      .map((c) => ({
        id: c.ultimoPago!.id,
        alumnoId: c.alumnoId,
        alumnoNombre: c.alumnoNombre,
        monto: c.ultimoPago!.monto,
        fecha: fechaDiaMes(c.ultimoPago!.fechaPago),
      }));
    return { cobrosPorCobrar: porCobrarLista, cobrosCobrados: cobradosLista };
  }, [veFinanzas, cobrosInicio, hoyIso]);

  return (
    <InicioMovil
      cargando={isLiveInicio && kpis === null}
      enLinea={isOnline}
      molestias={molestias}
      cuotas={cuotasParaRevisar}
      sinRutina={sinRutina}
      sinEntrenar={sinEntrenar}
      alDia={alDia}
      activos={activos}
      totalesServidor={totalesServidor}
      veCuotas={veFinanzas}
      cobrado={cobrado}
      porCobrar={porCobrar}
      cobrosPorCobrar={cobrosPorCobrar}
      cobrosCobrados={cobrosCobrados}
      cuotasPorEstado={cuotasPorEstado}
      onSelectAlumno={(id) => abrirFichaEnUrl(id)}
      onRenovar={(id) => {
        pedirCobroDeAlumno(id);
        navegar("/studio/cobros");
      }}
      onAsignarRutina={(id) => setAssignRoutineTarget(personas.find((a) => a.id === id) ?? null)}
      onEscribirle={openChatForAlumno}
      onVerAlumnos={() => navegar("/studio/alumnos")}
      onTotalPendientes={setTotalParaRevisar}
    />
  );
}
