import { ocupaCupo, resolverActividadesHabilitadas, semanaEnCurso } from "@/lib/clases";
import type { PagoMensualInput } from "@/lib/kpi-anual";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { useClasesStore, type ProfesorClaseInfo, type ReservaAgenda } from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type CobroItem, type EstadoCobro } from "@/store/use-cobros-store";
import { useRankingStore } from "@/store/use-ranking-store";
import type { Clase, RankingPR } from "@/types/database.types";
import {
  DEMO_ALUMNOS,
  DEMO_ALUMNOS_CLASES,
  DEMO_ALUMNO_ACTIVIDADES,
  DEMO_COACH_LUCIA,
  DEMO_CONTRATACIONES_CLASES,
  DEMO_GIMNASIO,
  DEMO_PLANES_MEMBRESIA,
  generarDemoClasesSemana,
  generarDemoReservasIniciales,
} from "./coach-demo-dataset";
import {
  MOCK_ALUMNOS,
  MOCK_ALUMNO_ACTIVIDADES,
  MOCK_DIAS,
  MOCK_EJERCICIOS,
  MOCK_EJERCICIOS_RUTINA,
  MOCK_HISTORIAL_CARGAS,
  MOCK_PLANES,
  MOCK_PROFESOR_ID,
} from "./coach-mock-data";

export function generarDemoPlanesIniciales(): PlanMembresiaConVigencia[] {
  const now = new Date().toISOString();
  return [
    {
      id: "demo-plan-funcional-2x",
      nombre: "Funcional 2x semana",
      limite_semanal: 2,
      cantidad_actividades: 1,
      duracion_meses: 1,
      precio: 25000,
      activo: true,
      actividad_tipo: "FUNCIONAL",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-pase-libre",
      nombre: "Pase libre Funcional + Boxeo",
      limite_semanal: null,
      cantidad_actividades: 2,
      duracion_meses: 1,
      precio: 40000,
      activo: true,
      actividad_tipo: "FUNCIONAL_BOXEO",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-boxeo-3x",
      nombre: "Boxeo 3x semana",
      limite_semanal: 3,
      cantidad_actividades: 1,
      duracion_meses: 1,
      precio: 30000,
      activo: true,
      actividad_tipo: "BOXEO",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-rutinas-online",
      nombre: "Rutinas Online (Asesoría)",
      limite_semanal: null,
      cantidad_actividades: 1,
      duracion_meses: 1,
      precio: 28000,
      activo: true,
      actividad_tipo: "RUTINAS",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-funcional-trimestral",
      nombre: "Funcional Trimestral (3x)",
      limite_semanal: 3,
      cantidad_actividades: 1,
      duracion_meses: 3,
      precio: 75000,
      activo: true,
      actividad_tipo: "FUNCIONAL",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-boxeo-semestral",
      nombre: "Boxeo Semestral Pase Libre",
      limite_semanal: null,
      cantidad_actividades: 1,
      duracion_meses: 6,
      precio: 160000,
      activo: true,
      actividad_tipo: "BOXEO",
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-plan-rutinas-anual",
      nombre: "Rutinas Online Anual",
      limite_semanal: null,
      cantidad_actividades: 1,
      duracion_meses: 12,
      precio: 280000,
      activo: true,
      actividad_tipo: "RUTINAS",
      created_at: now,
      updated_at: now,
    },
  ];
}

export function generarDemoCobrosIniciales(): CobroItem[] {
  const hoyStr = new Date().toISOString().slice(0, 10);
  const items: CobroItem[] = [];

  const alumnosClases = DEMO_ALUMNOS_CLASES;
  for (const c of DEMO_CONTRATACIONES_CLASES) {
    const alumno = alumnosClases.find((a) => a.id === c.alumno_id);
    const plan = DEMO_PLANES_MEMBRESIA.find((p) => p.id === c.plan_membresia_id);
    const monto = plan?.precio ?? 25000;
    const servicioNombre =
      plan?.nombre ?? (c.actividad ? `Presencial ${c.actividad}` : "Presencial General");

    let estado: EstadoCobro = "PENDIENTE";
    let ultimoPago: CobroItem["ultimoPago"] | undefined = undefined;
    let montoCobrado = monto;
    let montoLista = monto;
    let descuento: number | undefined = undefined;
    let notaDescuento: string | undefined = undefined;

    if (c.estado === "VENCIDA" || (c.fecha_fin && c.fecha_fin < hoyStr)) {
      estado = "VENCIDO";
    } else if (c.alumno_id === "demo-alumno-valentina") {
      estado = "PAGADO";
      ultimoPago = {
        id: `pago-demo-val-${c.id}`,
        monto,
        montoLista: monto,
        medioPago: "TRANSFERENCIA",
        fechaPago: new Date(Date.now() - 5 * 86_400_000).toISOString(),
        confirmadoPor: "Lucía Ferraro",
        notas: "Transferencia Banco Galicia",
      };
    } else if (c.alumno_id === "demo-alumno-sofia") {
      estado = "PAGADO";
      montoCobrado = 32000;
      montoLista = 40000;
      descuento = 8000;
      notaDescuento = "Descuento 20% acordado con el coach";
      ultimoPago = {
        id: `pago-demo-sofia-${c.id}`,
        monto: 32000,
        montoLista: 40000,
        descuento: 8000,
        medioPago: "TRANSFERENCIA",
        fechaPago: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        confirmadoPor: "Lucía Ferraro",
        notas: "Descuento 20% acordado con el coach",
      };
    }

    items.push({
      id: `cobro-${c.id}`,
      alumnoId: c.alumno_id,
      alumnoNombre: alumno?.nombre_completo ?? "Alumno Presencial",
      alumnoEmail: alumno?.email ?? "alumno@gozster.test",
      alumnoTelefono: alumno?.telefono ?? null,
      contratacionId: c.id,
      planId: c.plan_membresia_id ?? plan?.id,
      servicioNombre,
      actividad: c.actividad,
      monto: montoCobrado,
      montoLista,
      descuento,
      notaDescuento,
      diaVencimiento: c.dia_vencimiento,
      fechaVencimiento: c.fecha_fin ?? hoyStr,
      estado,
      ultimoPago,
    });
  }

  const gimnasio = DEMO_GIMNASIO;
  const idsYaAgregados = new Set(items.map((i) => i.alumnoId));

  for (let i = 0; i < gimnasio.contrataciones.length; i++) {
    const c = gimnasio.contrataciones[i]!;
    if (idsYaAgregados.has(c.alumno_id)) continue;
    idsYaAgregados.add(c.alumno_id);

    const alumno = gimnasio.alumnos.find((a) => a.id === c.alumno_id);
    if (!alumno || alumno.rol !== "ALUMNO" || alumno.estado_membresia === "INACTIVA") continue;

    const esOnline = i % 3 === 0;
    const plan = esOnline ? null : DEMO_PLANES_MEMBRESIA.find((p) => p.id === c.plan_membresia_id);
    const monto = esOnline ? 20000 : (plan?.precio ?? 28000);
    const servicioNombre = esOnline ? "Rutina online" : (plan?.nombre ?? "Funcional 2x semana");
    const actividad = esOnline ? null : c.actividad;

    const pagoReciente = gimnasio.pagos.find(
      (p) => p.contratacion_id === c.id && p.estado === "CONFIRMADO",
    );

    let estado: EstadoCobro = "PENDIENTE";
    let ultimoPago: CobroItem["ultimoPago"] | undefined = undefined;

    if (pagoReciente) {
      estado = "PAGADO";
      ultimoPago = {
        id: pagoReciente.id,
        monto: pagoReciente.monto,
        montoLista: monto,
        medioPago: pagoReciente.medio_pago === "EFECTIVO" ? "EFECTIVO" : "TRANSFERENCIA",
        fechaPago: pagoReciente.confirmado_at ?? pagoReciente.created_at,
        confirmadoPor: "Lucía Ferraro",
      };
    } else if (c.estado === "VENCIDA" || (c.fecha_fin && c.fecha_fin < hoyStr)) {
      estado = "VENCIDO";
    }

    items.push({
      id: `cobro-${c.id}`,
      alumnoId: c.alumno_id,
      alumnoNombre: alumno.nombre_completo,
      alumnoEmail: alumno.email ?? "",
      alumnoTelefono: alumno.telefono ?? null,
      contratacionId: c.id,
      planId: c.plan_membresia_id ?? plan?.id,
      servicioNombre,
      actividad,
      monto,
      montoLista: monto,
      diaVencimiento: c.dia_vencimiento,
      fechaVencimiento: c.fecha_fin ?? hoyStr,
      estado,
      ultimoPago,
    });
  }

  return items;
}

export function generarDemoPagosHistorial(): PagoMensualInput[] {
  const anio = 2026;
  const meses = [
    { mes: "01", func: 25000, box: 30000, rut: 18000 },
    { mes: "02", func: 25000, box: 30000, rut: 18000 },
    { mes: "03", func: 25000, box: 32000, rut: 18000 },
    { mes: "04", func: 28000, box: 32000, rut: 20000 },
    { mes: "05", func: 28000, box: 35000, rut: 20000 },
    { mes: "06", func: 28000, box: 35000, rut: 20000 },
    { mes: "07", func: 30000, box: 35000, rut: 22000 },
    { mes: "08", func: 30000, box: 38000, rut: 22000 },
    { mes: "09", func: 30000, box: 38000, rut: 22000 },
    { mes: "10", func: 32000, box: 38000, rut: 22000 },
  ];

  const pagos: PagoMensualInput[] = [];
  for (const m of meses) {
    pagos.push({
      id: `demo-pago-func-${m.mes}`,
      monto: m.func,
      montoCobrado: m.func,
      fechaPago: `${anio}-${m.mes}-10T10:00:00Z`,
      actividad: "FUNCIONAL",
      servicioNombre: "Funcional 2x semana",
    });
    pagos.push({
      id: `demo-pago-box-${m.mes}`,
      monto: m.box,
      montoCobrado: m.box,
      fechaPago: `${anio}-${m.mes}-15T12:00:00Z`,
      actividad: "BOXEO",
      servicioNombre: "Boxeo recreativo",
    });
    pagos.push({
      id: `demo-pago-rut-${m.mes}`,
      monto: m.rut,
      montoCobrado: m.rut,
      fechaPago: `${anio}-${m.mes}-05T14:00:00Z`,
      actividad: "RUTINAS",
      servicioNombre: "Rutina online personalizada",
    });
  }
  return pagos;
}

export function seedCobrosStore(): void {
  useCobrosStore.setState({
    cobros: generarDemoCobrosIniciales(),
    planes: generarDemoPlanesIniciales(),
    pagosHistorial: generarDemoPagosHistorial(),
    isLiveMode: false,
    filtroEstado: "TODOS",
    filtroActividadKpiAnual: "TODAS",
    kpiAnualAbierto: false,
    busqueda: "",
    error: null,
    aviso: null,
    comprobanteActivo: null,
  });
}

function calcularSinCupo(clases: Clase[], reservas: ReservaAgenda[]): string[] {
  return clases
    .filter((c) => {
      if (!c.capacidad) return false;
      const ocupados = reservas.filter((r) => r.clase_id === c.id && ocupaCupo(r)).length;
      return ocupados >= c.capacidad;
    })
    .map((c) => c.id);
}

export function seedClasesStore(fechaRef: Date = new Date()): void {
  const { inicio } = semanaEnCurso(fechaRef);
  const lunesMediodia = new Date(inicio.getTime() + 12 * 3600 * 1000).toISOString();
  const demoClases = generarDemoClasesSemana(fechaRef);
  const demoReservas = generarDemoReservasIniciales();
  const demoId = useClasesStore.getState().demoAlumnoId || "demo-alumno-valentina";
  const contratacion = DEMO_CONTRATACIONES_CLASES.find((c) => c.alumno_id === demoId) ?? null;
  const plan = contratacion?.plan_membresia_id
    ? DEMO_PLANES_MEMBRESIA.find((p) => p.id === contratacion.plan_membresia_id) ?? null
    : null;
  const misReservas = demoReservas.filter((r) => r.alumno_id === demoId);
  const sinCupo = calcularSinCupo(demoClases, demoReservas);
  const actividadesHabilitadas = resolverActividadesHabilitadas({
    contrataciones: contratacion ? [contratacion] : [],
    membresia: contratacion,
    plan,
    ahora: fechaRef,
  });

  const profesoresDemo: Record<string, ProfesorClaseInfo[]> = {};
  for (const c of demoClases) {
    profesoresDemo[c.id] = [
      { id: DEMO_COACH_LUCIA.id, nombre_completo: DEMO_COACH_LUCIA.nombre_completo },
    ];
  }

  // Asegurar que los stores auxiliares tengan los alumnos, contrataciones y planes de prueba
  const studioState = useCoachStudioStore.getState();
  const mergedAlumnosMap = new Map(studioState.alumnos.map((a) => [a.id, a]));
  for (const a of [...DEMO_ALUMNOS, ...DEMO_ALUMNOS_CLASES]) {
    if (!mergedAlumnosMap.has(a.id)) mergedAlumnosMap.set(a.id, a);
  }
  const mergedContratacionesMap = new Map(studioState.contrataciones.map((c) => [c.id, c]));
  for (const c of DEMO_CONTRATACIONES_CLASES) {
    if (!mergedContratacionesMap.has(c.id)) mergedContratacionesMap.set(c.id, c);
  }
  useCoachStudioStore.setState({
    alumnos: [...mergedAlumnosMap.values()],
    contrataciones: [...mergedContratacionesMap.values()],
  });

  const cobrosState = useCobrosStore.getState();
  if (cobrosState.planes.length === 0) {
    useCobrosStore.setState({
      planes: DEMO_PLANES_MEMBRESIA.map((p) => ({ ...p })),
    });
  } else {
    const planesMap = new Map(cobrosState.planes.map((p) => [p.id, p]));
    for (const p of DEMO_PLANES_MEMBRESIA) {
      if (!planesMap.has(p.id)) planesMap.set(p.id, { ...p });
    }
    useCobrosStore.setState({ planes: [...planesMap.values()] });
  }

  useClasesStore.setState({
    demoAlumnoId: demoId,
    semanaInicio: inicio.toISOString(),
    testAhora: lunesMediodia,
    clases: demoClases,
    profesoresPorClase: profesoresDemo,
    agendaReservas: demoReservas,
    misReservas,
    clasesFijas: [
      {
        id: "demo-fija-valentina-1",
        alumno_id: "demo-alumno-valentina",
        horario_id: "demo-horario-func-lunes",
      },
      {
        id: "demo-fija-valentina-2",
        alumno_id: "demo-alumno-valentina",
        horario_id: "demo-horario-func-miercoles",
      },
    ],
    membresia: contratacion,
    plan,
    contratacionesAlumno: contratacion ? [contratacion] : [],
    actividadesAlumno: [],
    actividadesHabilitadas,
    sinCupo,
    resumenClases: null,
    feedbacksPorReserva: {},
    actualizadoAt: new Date().toISOString(),
    error: null,
    aviso: null,
  });
}

export function seedCoachStudioStore(): void {
  useCoachStudioStore.setState({
    alumnos: MOCK_ALUMNOS,
    planes: MOCK_PLANES,
    dias: MOCK_DIAS,
    ejerciciosEnRutina: MOCK_EJERCICIOS_RUTINA,
    ejercicios: MOCK_EJERCICIOS,
    historialCargas: MOCK_HISTORIAL_CARGAS,
    contrataciones: DEMO_CONTRATACIONES_CLASES,
    estadosAlumno: undefined,
    alumnoActividades: [...MOCK_ALUMNO_ACTIVIDADES, ...DEMO_ALUMNO_ACTIVIDADES],
    filtroActividad: "TODAS",
    sustituciones: [
      {
        id: "sust-demo-001",
        plan_id: "plan-lucas-01",
        ejercicio_en_rutina_id: "er-1",
        ejercicio_original_id: "e2222222-2222-4222-8222-222222222202",
        ejercicio_sustituto_id: "30000000-0000-0000-0000-000000000002",
        reporte_dolor_id: null,
        motivo: "Compresión subacromial en hombro",
        responsable_id: MOCK_PROFESOR_ID,
        created_at: "2026-10-18T14:30:00Z",
      },
    ],
    selectedAlumnoId: null,
    chatAlumnoId: null,
    activeTab: "rutina_actual",
    isHistoricalLoadsOpen: false,
    isChatOpen: false,
    isWhatsAppEnabled: false,
    isRoutineBuilderOpen: false,
    routineBuilderMode: "modal",
    isInviteModalOpen: false,
    toast: null,
    currentPage: 1,
    isLoading: false,
    isLiveDatabase: false,
    datasetError: null,
    planesError: null,
  });
}

export const DEMO_PERFILES_INICIALES: Record<
  string,
  { peso_corporal_kg?: number; sexo?: "M" | "F" }
> = {
  "demo-alumno-01-lucas": { peso_corporal_kg: 78, sexo: "M" },
  "demo-alumno-08-camila": { peso_corporal_kg: 62, sexo: "F" },
  "demo-alumno-05-mateo": { peso_corporal_kg: 84, sexo: "M" },
  "demo-alumno-ext-mie-4": { peso_corporal_kg: 58, sexo: "F" },
  "demo-alumno-ext-mie-5": { peso_corporal_kg: 65, sexo: "F" },
};

export const DEMO_RANKING_PRS_INICIALES: RankingPR[] = [
  {
    id: "demo-pr-01-lucas",
    clase_id: "demo-clase-func-miercoles",
    alumno_id: "demo-alumno-01-lucas",
    ejercicio_id: "ej-dominadas-c-carga",
    fecha: new Date().toISOString().substring(0, 10),
    peso_kg: 20,
    reps: 3,
    registrado_por: "00000000-0000-4000-a000-000000000001",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "demo-pr-01-lucas-legacy",
    clase_id: "demo-clase-func-miercoles",
    alumno_id: "demo-alumno-01-lucas",
    ejercicio_id: "ej-demo-dominadas",
    fecha: new Date().toISOString().substring(0, 10),
    peso_kg: 20,
    reps: 3,
    registrado_por: "00000000-0000-4000-a000-000000000001",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "demo-pr-05-emilia",
    clase_id: "demo-clase-func-miercoles",
    alumno_id: "demo-alumno-ext-mie-5",
    ejercicio_id: "ej-dominadas-c-carga",
    fecha: new Date().toISOString().substring(0, 10),
    peso_kg: 12.5,
    reps: 3,
    registrado_por: "00000000-0000-4000-a000-000000000001",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

export function seedRankingStore(): void {
  useRankingStore.setState({
    claseIdSeleccionada: null,
    ejercicioIdSeleccionado: null,
    prs: DEMO_RANKING_PRS_INICIALES,
    perfilesActualizados: DEMO_PERFILES_INICIALES,
    cargando: false,
    guardandoPrId: null,
    error: null,
    aviso: null,
  });
}
