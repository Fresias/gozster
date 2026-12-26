import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { obtenerKpisNegocio, puedeVerMontos } from "@/lib/kpis-negocio";
import {
  derivarEvaDesdeSeveridad,
  derivarSeveridadAlerta,
  nivelDesdeEva,
  sincronizarAlertaConHistorial,
} from "@/lib/dolor";
import { calcularProgresion, estimar1RM } from "@/lib/progresion";
import { claveDia } from "@/lib/clases";
import type { HistoricalLoadEntry } from "@/types/historial";
import { esperarPestanaElegida, pestana } from "./helpers/vidrio";

/**
 * GOZS-377 / GOZS-1240: Suite Automatizada de Coherencia Cruzada de KPIs y Estados de Dolor (C1 a C9)
 *
 * Usa exclusivamente fixtures sintéticos publicados en el stub (`/__e2e/fixtures`) y derivados de una
 * única fuente en memoria (`EstadoCoherencia`), sin depender de `DEMO_GIMNASIO` ni de `localStorage`.
 * Si cambia un pago en los datos, `derivarKpisRpc` recalcula todas las métricas para Inicio, Cobros,
 * Ingresos y Métricas desde el mismo estado.
 */

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const COACH_ID = "00000000-0000-4000-8000-000000000001";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SESSION_COOKIE = {
  access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
    sub: COACH_ID,
    exp: 4102444800,
    role: "authenticated",
  })}.sig`,
  refresh_token: "e2e-refresh",
  expires_at: 4102444800,
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: COACH_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "coach-e2e@gozster.test",
    app_metadata: {},
    user_metadata: {},
  },
};

const uuid = (prefijo: string, n: number) =>
  `${prefijo}-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ALUMNO_FUERZA_ID = uuid("11111111", 1);
const ALUMNA_DOLOR_ID = uuid("11111111", 2);
const ALUMNO_SIN_DOLOR_ID = uuid("11111111", 3);
const ALUMNO_PENDIENTE_ID = uuid("11111111", 7);

const ALUMNO_FUERZA_NOMBRE = "Bruno Sintético";
const ALUMNA_DOLOR_NOMBRE = "Camila Sintética";
const ALUMNO_SIN_DOLOR_NOMBRE = "Tomás Sintético";
const CONCEPTO_PENDIENTE_PRINCIPAL = "Cuota Sintética Por Vencer #1";

const REPORTE_DOLOR_ID = uuid("dddddddd", 1);

const PLAN_PRESENCIAL_ID = uuid("22222222", 1);
const PLAN_ONLINE_ID = uuid("22222222", 2);
const PLAN_BOXEO_ID = uuid("22222222", 3);

function fechaRelativaDiasAr(deltaDias: number): string {
  const fecha = new Date(Date.now() + deltaDias * 86_400_000);
  return claveDia(fecha);
}

interface AlumnoSintetico {
  id: string;
  nombre_completo: string;
  email: string;
  telefono: string;
  rol: "ALUMNO";
  estado_membresia: "ACTIVA" | "PENDIENTE" | "VENCIDA";
  profesor_asignado_id: string;
  profesor_apoyo_id: null;
  apoyo_acceso_financiero: boolean;
  fecha_baja: null;
  fecha_vencimiento_cuota: string;
  ultimo_entreno_at: string;
  peso_corporal_kg: number;
  sexo: "M" | "F";
  created_at: string;
  updated_at: string;
}

interface ContratacionSintetica {
  id: string;
  alumno_id: string;
  tipo_servicio: "MEMBRESIA" | "ASESORIA_ONLINE";
  estado: "ACTIVA" | "VENCIDA";
  dia_vencimiento: number;
  fecha_inicio: string;
  fecha_fin: string;
  plan_membresia_id: string;
  actividad: "FUNCIONAL" | "BOXEO" | "RUTINAS";
  precio_pactado: number;
  created_at: string;
}

interface CobroSintetico {
  id: string;
  contratacion_id: string;
  alumno_id: string;
  monto: number;
  fecha_vencimiento: string;
  estado: "PAGADO" | "PENDIENTE" | "VENCIDO";
  concepto: string;
  notas: string | null;
  esPresencial: boolean;
}

interface PagoSintetico {
  id: string;
  contratacion_id: string;
  cobro_id: string;
  alumno_id: string;
  monto: number;
  monto_cobrado: number;
  monto_lista: number;
  medio_pago: "TRANSFERENCIA" | "EFECTIVO";
  estado: "CONFIRMADO";
  confirmado_at: string;
  created_at: string;
  nota: string | null;
}

interface DolorActivoSintetico {
  id: string;
  alumno_id: string;
  alumno_nombre: string;
  ejercicio_id: string;
  ejercicio_nombre: string;
  zona_articular: string;
  eva: number;
  severidad: "AGUDO" | "MODERADO" | "LEVE";
  es_sintoma_alarma: boolean;
  estado: "PENDIENTE" | "ATENDIDO" | "RESUELTO";
  fecha_reporte: string;
  notas_alumno: string | null;
  notas_profesor: string | null;
}

interface EstadoCoherencia {
  alumnos: AlumnoSintetico[];
  planesMembresia: Record<string, unknown>[];
  contrataciones: ContratacionSintetica[];
  cobros: CobroSintetico[];
  pagos: PagoSintetico[];
  doloresActivos: DolorActivoSintetico[];
  ejercicios: Record<string, unknown>[];
  sesionesConSeries: Record<string, unknown>[];
  historialCargasFuerza: HistoricalLoadEntry[];
}

function crearEstadoCoherencia(): EstadoCoherencia {
  const hoyAr = fechaRelativaDiasAr(0);
  const mananaAr = fechaRelativaDiasAr(2);
  const vencidoAr = fechaRelativaDiasAr(-15);
  const ahoraIso = new Date().toISOString();
  const hace25DiasIso = new Date(Date.now() - 25 * 86_400_000).toISOString();
  const hace4DiasIso = new Date(Date.now() - 4 * 86_400_000).toISOString();

  const specsAlumnos: Array<{
    n: number;
    id: string;
    nombre: string;
    sexo: "M" | "F";
    estado: "PAGADO" | "PENDIENTE" | "VENCIDO";
    esPresencial: boolean;
    monto: number;
    concepto: string;
  }> = [
    { n: 1, id: ALUMNO_FUERZA_ID, nombre: ALUMNO_FUERZA_NOMBRE, sexo: "M", estado: "PAGADO", esPresencial: true, monto: 35_000, concepto: "Funcional 3x semana" },
    { n: 2, id: ALUMNA_DOLOR_ID, nombre: ALUMNA_DOLOR_NOMBRE, sexo: "F", estado: "PAGADO", esPresencial: true, monto: 35_000, concepto: "Funcional 3x semana" },
    { n: 3, id: ALUMNO_SIN_DOLOR_ID, nombre: ALUMNO_SIN_DOLOR_NOMBRE, sexo: "M", estado: "PAGADO", esPresencial: true, monto: 30_000, concepto: "Funcional 2x semana" },
    { n: 4, id: uuid("11111111", 4), nombre: "Sofía Sintética", sexo: "F", estado: "PAGADO", esPresencial: false, monto: 20_000, concepto: "Rutina online" },
    { n: 5, id: uuid("11111111", 5), nombre: "Diego Sintético", sexo: "M", estado: "PAGADO", esPresencial: false, monto: 20_000, concepto: "Rutina online" },
    { n: 6, id: uuid("11111111", 6), nombre: "Valentina Sintética", sexo: "F", estado: "PAGADO", esPresencial: false, monto: 20_000, concepto: "Rutina online" },
    { n: 7, id: ALUMNO_PENDIENTE_ID, nombre: "Nicolás Sintético", sexo: "M", estado: "PENDIENTE", esPresencial: true, monto: 25_000, concepto: CONCEPTO_PENDIENTE_PRINCIPAL },
    { n: 8, id: uuid("11111111", 8), nombre: "Clara Sintética", sexo: "F", estado: "PENDIENTE", esPresencial: true, monto: 25_000, concepto: "Cuota Sintética Por Vencer #2" },
    { n: 9, id: uuid("11111111", 9), nombre: "Mateo Sintético", sexo: "M", estado: "VENCIDO", esPresencial: true, monto: 20_000, concepto: "Boxeo mensual vencido #1" },
    { n: 10, id: uuid("11111111", 10), nombre: "Julieta Sintética", sexo: "F", estado: "VENCIDO", esPresencial: true, monto: 20_000, concepto: "Boxeo mensual vencido #2" },
  ];

  const planesMembresia = [
    { id: PLAN_PRESENCIAL_ID, nombre: "Funcional 3x semana", limite_semanal: 3, cantidad_actividades: 1, duracion_meses: 1, precio: 35_000, activo: true, notas: null, actividad_tipo: "FUNCIONAL" },
    { id: PLAN_ONLINE_ID, nombre: "Rutina online", limite_semanal: null, cantidad_actividades: 1, duracion_meses: 1, precio: 20_000, activo: true, notas: null, actividad_tipo: "RUTINAS" },
    { id: PLAN_BOXEO_ID, nombre: "Boxeo mensual", limite_semanal: 2, cantidad_actividades: 1, duracion_meses: 1, precio: 20_000, activo: true, notas: null, actividad_tipo: "BOXEO" },
  ];

  const alumnos: AlumnoSintetico[] = [];
  const contrataciones: ContratacionSintetica[] = [];
  const cobros: CobroSintetico[] = [];
  const pagos: PagoSintetico[] = [];

  for (const s of specsAlumnos) {
    const fechaVenc =
      s.estado === "VENCIDO" ? vencidoAr : s.estado === "PENDIENTE" ? mananaAr : fechaRelativaDiasAr(20);
    alumnos.push({
      id: s.id,
      nombre_completo: s.nombre,
      email: `sintetico-${s.n}@gozster.test`,
      telefono: `+54 9 11 5500-${String(s.n).padStart(4, "0")}`,
      rol: "ALUMNO",
      estado_membresia: s.estado === "PAGADO" ? "ACTIVA" : s.estado === "PENDIENTE" ? "PENDIENTE" : "VENCIDA",
      profesor_asignado_id: COACH_ID,
      profesor_apoyo_id: null,
      apoyo_acceso_financiero: true,
      fecha_baja: null,
      fecha_vencimiento_cuota: fechaVenc,
      ultimo_entreno_at: hace4DiasIso,
      peso_corporal_kg: s.sexo === "M" ? 78 : 62,
      sexo: s.sexo,
      created_at: "2026-09-01T10:00:00Z",
      updated_at: ahoraIso,
    });

    const contId = uuid("33333333", s.n);
    const cobroId = uuid("44444444", s.n);
    contrataciones.push({
      id: contId,
      alumno_id: s.id,
      tipo_servicio: s.esPresencial ? "MEMBRESIA" : "ASESORIA_ONLINE",
      estado: s.estado === "VENCIDO" ? "VENCIDA" : "ACTIVA",
      dia_vencimiento: 10,
      fecha_inicio: "2026-11-01",
      fecha_fin: fechaVenc,
      plan_membresia_id: s.estado === "VENCIDO" ? PLAN_BOXEO_ID : s.esPresencial ? PLAN_PRESENCIAL_ID : PLAN_ONLINE_ID,
      actividad: s.estado === "VENCIDO" ? "BOXEO" : s.esPresencial ? "FUNCIONAL" : "RUTINAS",
      precio_pactado: s.monto,
      created_at: "2026-11-01T10:00:00Z",
    });

    cobros.push({
      id: cobroId,
      contratacion_id: contId,
      alumno_id: s.id,
      monto: s.monto,
      fecha_vencimiento: fechaVenc,
      estado: s.estado,
      concepto: s.concepto,
      notas: null,
      esPresencial: s.esPresencial,
    });

    if (s.estado === "PAGADO") {
      pagos.push({
        id: uuid("55555555", s.n),
        contratacion_id: contId,
        cobro_id: cobroId,
        alumno_id: s.id,
        monto: s.monto,
        monto_cobrado: s.monto,
        monto_lista: s.monto,
        medio_pago: s.n % 2 === 0 ? "EFECTIVO" : "TRANSFERENCIA",
        estado: "CONFIRMADO",
        confirmado_at: ahoraIso,
        created_at: ahoraIso,
        nota: null,
      });
    }
  }

  const ejs = [
    { id: uuid("66666666", 1), nombre: "Sentadilla Sintética", inicio: 90, actual: 100, reps: 6 },
    { id: uuid("66666666", 2), nombre: "Press Banca Sintético", inicio: 70, actual: 80, reps: 6 },
    { id: uuid("66666666", 3), nombre: "Peso Muerto Sintético", inicio: 100, actual: 112.5, reps: 5 },
    { id: uuid("66666666", 4), nombre: "Remo Barra Sintético", inicio: 60, actual: 70, reps: 8 },
  ];

  const sesion1Id = uuid("77777777", 1);
  const sesion2Id = uuid("77777777", 2);

  const seriesSesion1 = ejs.map((ej, idx) => ({
    id: uuid("88888888", idx + 1),
    sesion_id: sesion1Id,
    ejercicio_id: ej.id,
    numero_serie: 1,
    peso_kg: ej.inicio,
    reps_hechas: ej.reps,
    rpe_real: 8,
    completada: true,
    set_type: "NORMAL",
    pain_reported: false,
    pain_notes: null,
    created_at: hace25DiasIso,
    ejercicios: { nombre: ej.nombre },
  }));

  const seriesSesion2 = ejs.map((ej, idx) => ({
    id: uuid("88888888", idx + 11),
    sesion_id: sesion2Id,
    ejercicio_id: ej.id,
    numero_serie: 1,
    peso_kg: ej.actual,
    reps_hechas: ej.reps,
    rpe_real: 8.5,
    completada: true,
    set_type: "NORMAL",
    pain_reported: false,
    pain_notes: null,
    created_at: hace4DiasIso,
    ejercicios: { nombre: ej.nombre },
  }));

  const sesionesConSeries = [
    {
      id: sesion2Id,
      alumno_id: ALUMNO_FUERZA_ID,
      dia_id: null,
      fecha: hace4DiasIso,
      duracion_minutos: 55,
      volumen_total_kg: seriesSesion2.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0),
      effective_volume_kg: seriesSesion2.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0),
      created_at: hace4DiasIso,
      updated_at: hace4DiasIso,
      registro_series: seriesSesion2,
    },
    {
      id: sesion1Id,
      alumno_id: ALUMNO_FUERZA_ID,
      dia_id: null,
      fecha: hace25DiasIso,
      duracion_minutos: 50,
      volumen_total_kg: seriesSesion1.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0),
      effective_volume_kg: seriesSesion1.reduce((acc, s) => acc + s.peso_kg * s.reps_hechas, 0),
      created_at: hace25DiasIso,
      updated_at: hace25DiasIso,
      registro_series: seriesSesion1,
    },
  ];

  const historialCargasFuerza: HistoricalLoadEntry[] = sesionesConSeries.map(({ registro_series, ...sesion }) => ({
    sesion: sesion as unknown as HistoricalLoadEntry["sesion"],
    series: registro_series.map(({ ejercicios: ejRef, ...serie }) => ({
      ...(serie as unknown as HistoricalLoadEntry["series"][number]),
      ejercicioNombre: ejRef.nombre,
    })),
  }));

  const doloresActivos: DolorActivoSintetico[] = [
    {
      id: REPORTE_DOLOR_ID,
      alumno_id: ALUMNA_DOLOR_ID,
      alumno_nombre: ALUMNA_DOLOR_NOMBRE,
      ejercicio_id: ejs[0]!.id,
      ejercicio_nombre: ejs[0]!.nombre,
      zona_articular: "Rodilla",
      eva: 8,
      severidad: "AGUDO",
      es_sintoma_alarma: true,
      estado: "PENDIENTE",
      fecha_reporte: hoyAr,
      notas_alumno: "Pinchazo agudo al bajar en sentadilla",
      notas_profesor: null,
    },
  ];

  return {
    alumnos,
    planesMembresia,
    contrataciones,
    cobros,
    pagos,
    doloresActivos,
    ejercicios: ejs.map((ej) => ({
      id: ej.id,
      nombre: ej.nombre,
      comentario: null,
      url_video: null,
      musculos_principales: ["cuadriceps"],
      musculos_secundarios: [],
      usa_barra: true,
      created_at: "2026-09-01T10:00:00Z",
      updated_at: "2026-09-01T10:00:00Z",
    })),
    sesionesConSeries,
    historialCargasFuerza,
  };
}

/** Deriva los KPIs de negocio y estados por alumno directamente del estado en memoria (fuente única). */
function derivarMetricas(estado: EstadoCoherencia, alteracionCobradoDelta = 0) {
  let cobrado = 0;
  let ingresosPresencial = 0;
  let ingresosOnline = 0;
  let porCobrar = 0;
  let vencido = 0;
  let cuotasPendientes = 0;
  let cuotasVencidas = 0;

  const alumnosPagados = new Set<string>();
  const alumnosConImpago = new Set<string>();
  const alumnosMorososSet = new Set<string>();

  for (const c of estado.cobros) {
    if (c.estado === "PAGADO") {
      const pago = estado.pagos.find((p) => p.cobro_id === c.id);
      const monto = pago?.monto_cobrado ?? c.monto;
      cobrado += monto;
      if (c.esPresencial) ingresosPresencial += monto;
      else ingresosOnline += monto;
      alumnosPagados.add(c.alumno_id);
    } else if (c.estado === "PENDIENTE") {
      porCobrar += c.monto;
      cuotasPendientes += 1;
      alumnosConImpago.add(c.alumno_id);
    } else {
      vencido += c.monto;
      cuotasVencidas += 1;
      alumnosConImpago.add(c.alumno_id);
      alumnosMorososSet.add(c.alumno_id);
    }
  }

  cobrado += alteracionCobradoDelta;
  ingresosPresencial += alteracionCobradoDelta;

  let alumnosAlDia = 0;
  for (const id of alumnosPagados) {
    if (!alumnosConImpago.has(id)) alumnosAlDia += 1;
  }
  const alumnosMorosos = alumnosMorososSet.size;
  const aCobrar = porCobrar + vencido;
  const facturado = cobrado + aCobrar;
  const tasaCobroPct = facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0;

  const estadosAlumno = estado.alumnos.map((a) => {
    const cobrosAlumno = estado.cobros.filter((c) => c.alumno_id === a.id);
    const tieneVencido = cobrosAlumno.some((c) => c.estado === "VENCIDO");
    const tienePendiente = cobrosAlumno.some((c) => c.estado === "PENDIENTE");
    const tienePagado = cobrosAlumno.some((c) => c.estado === "PAGADO");
    const estadoFila = tieneVencido
      ? "VENCIDA"
      : tienePendiente
        ? "PENDIENTE"
        : tienePagado
          ? "AL_DIA"
          : "SIN_CONTRATACION";
    return {
      alumno_id: a.id,
      estado: estadoFila,
      al_dia: estadoFila === "AL_DIA",
      fecha_vencimiento: a.fecha_vencimiento_cuota,
      cobros_vencidos: cobrosAlumno.filter((c) => c.estado === "VENCIDO").length,
    };
  });

  return {
    cobrado,
    ingresosPresencial,
    ingresosOnline,
    porCobrar,
    vencido,
    aCobrar,
    facturado,
    tasaCobroPct,
    cuotasPendientes,
    cuotasVencidas,
    alumnosAlDia,
    alumnosMorosos,
    estadosAlumno,
  };
}

function construirFilaKpisRpc(
  estado: EstadoCoherencia,
  opciones: { rol: "ADMIN" | "ENTRENADOR"; alteracionCobradoDelta?: number },
) {
  const m = derivarMetricas(estado, opciones.alteracionCobradoDelta ?? 0);
  if (opciones.rol === "ENTRENADOR") {
    return {
      ingresos: null,
      ingresos_6m: null,
      ingresos_periodo_anterior: null,
      cobranza_esperada: null,
      cobranza_pendiente_monto: null,
      cobranza_vencidas_cant: m.cuotasVencidas,
      sin_entrenar_7d_ids: [],
      activos_fin: m.alumnosAlDia,
      altas: 2,
      bajas: 0,
      ingresos_presencial: null,
      ingresos_online: null,
      cobranza_vencida_monto: null,
      cobranza_por_vencer_monto: null,
      alumnos_al_dia: m.alumnosAlDia,
      alumnos_morosos: m.alumnosMorosos,
    };
  }
  return {
    ingresos: m.cobrado,
    ingresos_6m: [110_000, 125_000, 130_000, 140_000, 150_000, m.cobrado],
    ingresos_periodo_anterior: 150_000,
    cobranza_esperada: m.facturado,
    cobranza_pendiente_monto: m.aCobrar,
    cobranza_vencidas_cant: m.cuotasVencidas,
    sin_entrenar_7d_ids: [],
    activos_fin: m.alumnosAlDia,
    altas: 2,
    bajas: 0,
    ingresos_presencial: m.ingresosPresencial,
    ingresos_online: m.ingresosOnline,
    cobranza_vencida_monto: m.vencido,
    cobranza_por_vencer_monto: m.porCobrar,
    alumnos_al_dia: m.alumnosAlDia,
    alumnos_morosos: m.alumnosMorosos,
  };
}

/** Extrae el valor numérico entero de un texto monetario en formato es-AR (ej. "$160.000" -> 160000). */
function parsearMontoArs(texto: string): number {
  const limpio = texto.replace(/[^\d]/g, "");
  return limpio ? Number(limpio) : Number.NaN;
}

/** Extrae un número decimal es-AR o estándar desde un texto con unidad kg (ej. "116,1 kg" -> 116.1). */
function parsearKg(texto: string): number {
  const match = texto.match(/(\d+(?:[.,]\d+)?)\s*kg/i);
  return match?.[1] ? Number(match[1].replace(",", ".")) : Number.NaN;
}

/**
 * Validador estricto de coherencia de Cobrado entre Inicio y Cobros.
 * Lanza un error descriptivo inmediato si existe cualquier discrepancia.
 */
export function assertCoherenciaCobrado(cobradoInicio: number, cobradoCobros: number): void {
  if (
    !Number.isFinite(cobradoInicio) ||
    !Number.isFinite(cobradoCobros) ||
    cobradoInicio !== cobradoCobros
  ) {
    const diff = cobradoCobros - cobradoInicio;
    throw new Error(
      `Discrepancia de Cobrado detectada entre Inicio ($${cobradoInicio.toLocaleString("es-AR")}) y Cobros ($${cobradoCobros.toLocaleString("es-AR")}): diferencia de $${Math.abs(diff).toLocaleString("es-AR")}`,
    );
  }
}

async function publicarEstado(
  page: Page,
  estado: EstadoCoherencia,
  opciones: { rol?: "ADMIN" | "ENTRENADOR"; alteracionCobradoDelta?: number } = {},
) {
  const rol = opciones.rol ?? "ADMIN";
  const m = derivarMetricas(estado, opciones.alteracionCobradoDelta ?? 0);
  const kpiRow = construirFilaKpisRpc(estado, {
    rol,
    alteracionCobradoDelta: opciones.alteracionCobradoDelta,
  });

  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      rol,
      perfil: { nombre_completo: "Coach Sintético QA", rol },
      alumnos: estado.alumnos,
      planes_membresia: estado.planesMembresia,
      contrataciones: estado.contrataciones,
      cobros: estado.cobros.map(({ esPresencial: _ep, ...c }) => c),
      pagos: estado.pagos,
      v_estado_alumno: m.estadosAlumno,
      v_dolor_activo: estado.doloresActivos.filter((d) => d.estado === "PENDIENTE"),
      alumno_historial_dolor: estado.doloresActivos,
      ejercicios: estado.ejercicios,
      planes_entrenamiento: [],
      dias_rutina: [],
      ejercicios_en_rutina: [],
      kpis_negocio: [kpiRow],
    },
  });
  expect(res.ok(), "publicar fixtures en el stub").toBe(true);
}

async function prepararCoherencia(
  page: Page,
  opciones: { rol?: "ADMIN" | "ENTRENADOR"; alteracionCobradoDelta?: number } = {},
): Promise<EstadoCoherencia> {
  const rol = opciones.rol ?? "ADMIN";
  const estado = crearEstadoCoherencia();
  await publicarEstado(page, estado, { rol, alteracionCobradoDelta: opciones.alteracionCobradoDelta });

  await page.context().addCookies([
    {
      name: "sb-localhost-auth-token",
      value: `base64-${b64url(SESSION_COOKIE)}`,
      url: APP_URL,
    },
  ]);

  // Historial de cargas (C7): fetchHistorialCargasAlumno consulta registro_sesiones con join anidado
  // en el cliente; se sirve desde el mismo estado sintético en memoria.
  await page.route("**/rest/v1/registro_sesiones*", async (route) => {
    const url = new URL(route.request().url());
    const alumnoFiltro = url.searchParams.get("alumno_id")?.replace(/^eq\./, "");
    const filas = alumnoFiltro
      ? estado.sesionesConSeries.filter((s) => s.alumno_id === alumnoFiltro)
      : estado.sesionesConSeries;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(filas) });
  });

  // OPT-03: la ficha lee su historial con `ficha_alumno` (1 RPC); mismo estado sintético, misma forma
  // que `HistoricalLoadEntry`. Las fechas de adherencia salen de las mismas sesiones.
  await page.route("**/rest/v1/rpc/ficha_alumno", async (route) => {
    const body = route.request().postDataJSON() as { p_alumno_id: string; p_sesiones?: { solo_historial?: boolean } };
    const sesiones = estado.sesionesConSeries.filter((s) => s.alumno_id === body.p_alumno_id);
    const filas = sesiones.map(({ registro_series, ...sesion }) => ({
      sesion,
      series: ((registro_series as Array<Record<string, unknown> & { ejercicios?: { nombre?: string } | null }>) ?? []).map(
        ({ ejercicios, ...serie }) => ({ ...serie, ejercicioNombre: ejercicios?.nombre ?? "Ejercicio" }),
      ),
    }));
    const historial = { filas, siguiente: null };
    const respuesta = body.p_sesiones?.solo_historial
      ? { historial }
      : {
          historial,
          total_sesiones: sesiones.length,
          // Sin marcas del servidor en este escenario: las islas calculan sobre las sesiones (todas cargadas).
          adherencia: { fechas: sesiones.map((s) => s.fecha), primera: sesiones.at(-1)?.fecha ?? null },
          cuestionario: null,
          cuestionario_requerido: false,
          rutinas: { dias: [], ejercicios_en_rutina: [] },
        };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(respuesta) });
  });

  // RPC registrar_pago (C4): actualiza el estado sintético y re-publica en el stub para que
  // Cobros e Inicio compartan inmediatamente el nuevo Cobrado.
  await page.route("**/rest/v1/rpc/registrar_pago", async (route) => {
    const body = route.request().postDataJSON() as {
      p_cobro_id: string;
      p_monto: number;
      p_metodo: "TRANSFERENCIA" | "EFECTIVO";
      p_nota?: string | null;
    };
    const cobro = estado.cobros.find((c) => c.id === body.p_cobro_id);
    if (!cobro) {
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ code: "GZ010", message: "Cobro no encontrado" }),
      });
    }
    const ahoraIso = new Date().toISOString();
    cobro.estado = "PAGADO";
    cobro.monto = Number(body.p_monto);
    estado.pagos.unshift({
      id: uuid("55555555", estado.pagos.length + 100),
      contratacion_id: cobro.contratacion_id,
      cobro_id: cobro.id,
      alumno_id: cobro.alumno_id,
      monto: cobro.monto,
      monto_cobrado: cobro.monto,
      monto_lista: cobro.monto,
      medio_pago: body.p_metodo === "EFECTIVO" ? "EFECTIVO" : "TRANSFERENCIA",
      estado: "CONFIRMADO",
      confirmado_at: ahoraIso,
      created_at: ahoraIso,
      nota: body.p_nota ?? null,
    });
    const alumno = estado.alumnos.find((a) => a.id === cobro.alumno_id);
    if (alumno) alumno.estado_membresia = "ACTIVA";

    await publicarEstado(page, estado, { rol });
    const { esPresencial: _ep, ...cobroRespuesta } = cobro;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cobroRespuesta),
    });
  });

  // RPC actualizar_estado_dolor (C6): actualiza el estado del reporte en v_dolor_activo.
  await page.route("**/rest/v1/rpc/actualizar_estado_dolor", async (route) => {
    const body = route.request().postDataJSON() as {
      p_reporte_id?: string;
      p_nuevo_estado?: "PENDIENTE" | "ATENDIDO" | "RESUELTO";
      p_estado?: "PENDIENTE" | "ATENDIDO" | "RESUELTO";
      p_nota?: string | null;
    };
    const nuevoEstado = body.p_nuevo_estado ?? body.p_estado;
    const reporte = estado.doloresActivos.find((d) => d.id === body.p_reporte_id);
    if (reporte && nuevoEstado) {
      reporte.estado = nuevoEstado;
      if (body.p_nota !== undefined) reporte.notas_profesor = body.p_nota;
      await publicarEstado(page, estado, { rol });
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  return estado;
}

/** El directorio de Inicio está siempre abierto (ya no se pliega). */
async function esperarDirectorio(page: Page) {
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 60_000 });
}

function filaDirectorio(page: Page, nombre: string) {
  return page.getByTestId("alumnos-directory").locator("tbody tr, ul > li").filter({ hasText: nombre });
}

function filaCobros(page: Page, texto: string) {
  return page.locator('[data-testid="cobro-row"], [data-testid="cobros-table-mobile"] > li').filter({ hasText: texto });
}

async function irACobrosEsperandoHidratacion(page: Page, esperado: { pendientes: number; vencidos: number }) {
  await page.goto("/studio/cobros");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("cobros-kpis")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("filtro-pendientes-btn")).toHaveText(new RegExp(`Por vencer\\s*${esperado.pendientes}$`));
  await expect(page.getByTestId("filtro-vencidos-btn")).toHaveText(new RegExp(`Vencidas\\s*${esperado.vencidos}$`));
}

/** Debajo de 768 px Inicio es la variante móvil G1 (GOZS-1742). */
const esCelular = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

async function verificarC1CobradoYMutacion(page: Page) {
  const estado = await prepararCoherencia(page);
  const iniciales = derivarMetricas(estado);

  // 1. Leer Cobrado en Inicio (/studio)
  await page.goto("/studio");
  await esperarSeccionRevelada(page);
  // GOZS-1742: en el celular el cobrado del mes es el título de la cabecera (exacto hasta 6 cifras).
  const kpiCobradoInicioLoc = esCelular(page)
    ? page.getByTestId("studio-mobile-header-titulo").locator(".s-cab__nombre")
    : page.getByTestId("kpi-cobrado").or(page.getByTestId("kpi-ingresos-total")).first();
  await expect(kpiCobradoInicioLoc).toBeVisible({ timeout: 60_000 });
  await expect(kpiCobradoInicioLoc).toContainText(iniciales.cobrado.toLocaleString("es-AR"));
  const cobradoInicio = parsearMontoArs(await kpiCobradoInicioLoc.innerText());

  // 2. Leer Cobrado en Cobros (/studio/cobros)
  await irACobrosEsperandoHidratacion(page, {
    pendientes: iniciales.cuotasPendientes,
    vencidos: iniciales.cuotasVencidas,
  });
  const kpiCobradoCobrosLoc = page.getByTestId("kpi-ingresos-mes").or(page.getByTestId("kpi-cobrado")).first();
  await expect(kpiCobradoCobrosLoc).toBeVisible({ timeout: 60_000 });
  const cobradoCobros = parsearMontoArs(await kpiCobradoCobrosLoc.innerText());

  assertCoherenciaCobrado(cobradoInicio, cobradoCobros);
  expect(cobradoInicio).toBe(iniciales.cobrado);
  expect(cobradoCobros).toBe(iniciales.cobrado);

  // 3. Escenario trampa: al cambiar un pago en los datos, Cobrado cambia igual en todas las pantallas.
  const deltaPago = 15_000;
  estado.cobros[0]!.monto += deltaPago;
  estado.pagos[0]!.monto += deltaPago;
  estado.pagos[0]!.monto_cobrado += deltaPago;
  estado.pagos[0]!.monto_lista += deltaPago;
  const actualizadas = derivarMetricas(estado);
  await publicarEstado(page, estado);

  await page.goto("/studio");
  await esperarSeccionRevelada(page);
  await expect(kpiCobradoInicioLoc).toContainText(actualizadas.cobrado.toLocaleString("es-AR"), { timeout: 30_000 });
  const cobradoInicioDespues = parsearMontoArs(await kpiCobradoInicioLoc.innerText());

  await irACobrosEsperandoHidratacion(page, {
    pendientes: actualizadas.cuotasPendientes,
    vencidos: actualizadas.cuotasVencidas,
  });
  const cobradoCobrosDespues = parsearMontoArs(await kpiCobradoCobrosLoc.innerText());

  await page.goto("/studio/ingresos");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("sankey-kpi-cobrado")).toBeVisible({ timeout: 30_000 });
  const cobradoIngresosDespues = parsearMontoArs(await page.getByTestId("sankey-kpi-cobrado").innerText());

  assertCoherenciaCobrado(cobradoInicioDespues, cobradoCobrosDespues);
  expect(cobradoInicioDespues).toBe(cobradoInicio + deltaPago);
  expect(cobradoCobrosDespues).toBe(cobradoCobros + deltaPago);
  expect(cobradoIngresosDespues).toBe(cobradoInicioDespues);
}

async function verificarC2AlumnosAlDia(page: Page) {
  const estado = await prepararCoherencia(page);
  const esperado = derivarMetricas(estado);

  // 1. Inicio (/studio): KPI de alumnos al día
  await page.goto("/studio");
  await esperarSeccionRevelada(page);
  // GOZS-1742: en el celular la ficha «Al día» muestra el porcentaje; el conteo va en `data-conteo`.
  let alDiaInicio: number;
  if (esCelular(page)) {
    const fichaAlDia = page.getByTestId("inicio-ficha-al_dia");
    await expect(fichaAlDia).toBeVisible({ timeout: 60_000 });
    await expect(fichaAlDia).toHaveAttribute("data-conteo", String(esperado.alumnosAlDia));
    await expect(fichaAlDia).toContainText(/\d+%/);
    alDiaInicio = Number(await fichaAlDia.getAttribute("data-conteo"));
  } else {
    const kpiActivosLoc = page.getByTestId("kpi-alumnos-al-dia");
    await expect(kpiActivosLoc).toBeVisible({ timeout: 60_000 });
    await expect(kpiActivosLoc).toContainText(String(esperado.alumnosAlDia));
    alDiaInicio = Number((await kpiActivosLoc.innerText()).match(/\b(\d+)\b/)?.[1] ?? "NaN");
  }

  // 2. Directorio (/studio): contador del chip "Al día N". GOZS-1746: en el celular Inicio ya no trae el
  // directorio; el chip se sigue comparando en escritorio y acá queda la píldora «Al día» del Inicio.
  let alDiaDirectorio = alDiaInicio;
  if (!esCelular(page)) {
    await esperarDirectorio(page);
    const chipAlDia = page.getByTestId("chip-filtro-al-dia");
    await expect(chipAlDia).toBeVisible();
    alDiaDirectorio = Number((await chipAlDia.innerText()).match(/(\d+)\s*$/)?.[1] ?? "NaN");
  }

  // 3. Cobros (/studio/cobros): texto "<N> alumnos al día" en cobros-kpis
  await irACobrosEsperandoHidratacion(page, {
    pendientes: esperado.cuotasPendientes,
    vencidos: esperado.cuotasVencidas,
  });
  const textoCobros = await page.getByTestId("cobros-kpis").innerText();
  const alDiaCobros = Number(textoCobros.match(/(\d+)\s+alumnos?\s+al\s+día/i)?.[1] ?? "NaN");

  // 4. Métricas (/studio/dashboard): KPI de atletas con membresía vigente (al día)
  await page.goto("/studio/dashboard");
  await esperarSeccionRevelada(page);
  const kpiMetricasLoc = page.getByTestId("kpi-cant-activas");
  await expect(kpiMetricasLoc).toBeVisible({ timeout: 60_000 });
  const alDiaMetricas = Number((await kpiMetricasLoc.innerText()).trim());

  expect(alDiaInicio).toBe(esperado.alumnosAlDia);
  expect(alDiaDirectorio).toBe(alDiaInicio);
  expect(alDiaCobros).toBe(alDiaInicio);
  expect(alDiaMetricas).toBe(alDiaInicio);
}

test.describe("GOZS-377: Coherencia Cruzada de KPIs y Estados de Dolor (C1 a C9)", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("C1: Cobrado es idéntico en Inicio (/studio) y Cobros (/studio/cobros)", async ({ page }) => {
    await verificarC1CobradoYMutacion(page);
  });

  test("C2: Alumnos al día es idéntico en Inicio, Directorio, Cobros y Métricas", async ({ page }) => {
    await verificarC2AlumnosAlDia(page);
  });

  test("C3: Facturado = Cobrado + Por cobrar + Vencido en KPIs, Cobros e Ingresos", async ({ page }) => {
    const estado = await prepararCoherencia(page);
    const esperado = derivarMetricas(estado);

    // 1. Verificar relación matemática en Inicio (/studio)
    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    const cobradoInicioLoc = page.getByTestId("kpi-ingresos-total");
    await expect(cobradoInicioLoc).toBeVisible({ timeout: 60_000 });
    await expect(cobradoInicioLoc).toContainText(esperado.cobrado.toLocaleString("es-AR"));
    const cobradoInicio = parsearMontoArs(await cobradoInicioLoc.innerText());
    const aCobrarTexto = await page.getByTestId("kpi-ingresos-a-cobrar").innerText();
    const aCobrarInicio = parsearMontoArs(aCobrarTexto.split("·")[0] ?? aCobrarTexto);

    // 2. Verificar desglose en Cobros (/studio/cobros): Cobrado, Por cobrar y Vencido
    await irACobrosEsperandoHidratacion(page, {
      pendientes: esperado.cuotasPendientes,
      vencidos: esperado.cuotasVencidas,
    });
    const cobradoCobros = parsearMontoArs(await page.getByTestId("kpi-ingresos-mes").innerText());
    const porCobrarCobros = parsearMontoArs(await page.getByTestId("kpi-cobranza-pendiente").innerText());
    const vencidoCobros = parsearMontoArs(await page.getByTestId("kpi-vencido").innerText());
    const tasaCobranzaPct = Number((await page.getByTestId("kpi-tasa-cobranza").innerText()).replace(/[^\d]/g, ""));

    const facturadoCalculado = cobradoCobros + porCobrarCobros + vencidoCobros;

    expect(cobradoCobros).toBe(esperado.cobrado);
    expect(porCobrarCobros).toBe(esperado.porCobrar);
    expect(vencidoCobros).toBe(esperado.vencido);
    expect(porCobrarCobros + vencidoCobros).toBe(aCobrarInicio);
    expect(facturadoCalculado).toBe(cobradoInicio + aCobrarInicio);
    expect(facturadoCalculado).toBe(esperado.facturado);
    expect(tasaCobranzaPct).toBe(Math.round((cobradoCobros / facturadoCalculado) * 100));

    // 3. Verificar identidad aditiva en Ingresos (/studio/ingresos - Sankey)
    await page.goto("/studio/ingresos");
    await esperarSeccionRevelada(page);
    await expect(page.getByTestId("sankey-metrics-strip")).toBeVisible({ timeout: 60_000 });
    const facturadoSankey = parsearMontoArs(await page.getByTestId("sankey-kpi-facturado").innerText());
    const cobradoSankey = parsearMontoArs(await page.getByTestId("sankey-kpi-cobrado").innerText());
    const pendienteSankey = parsearMontoArs(await page.getByTestId("sankey-kpi-pendiente").innerText());

    expect(facturadoSankey).toBe(esperado.facturado);
    expect(cobradoSankey).toBe(esperado.cobrado);
    expect(pendienteSankey).toBe(esperado.aCobrar);
    expect(facturadoSankey).toBe(cobradoSankey + pendienteSankey);
  });

  test("C4: Registro de pago actualiza Cobrado inmediatamente y pasa el contrato a Pagado", async ({ page }) => {
    const estado = await prepararCoherencia(page);
    const iniciales = derivarMetricas(estado);
    await irACobrosEsperandoHidratacion(page, {
      pendientes: iniciales.cuotasPendientes,
      vencidos: iniciales.cuotasVencidas,
    });

    const leerPagados = async () =>
      Number((await page.getByTestId("filtro-pagados-btn").innerText()).match(/(\d+)\s*$/)?.[1]);
    const leerPendientes = async () =>
      Number((await page.getByTestId("filtro-pendientes-btn").innerText()).match(/(\d+)\s*$/)?.[1]);

    const cobradoAntes = parsearMontoArs(await page.getByTestId("kpi-ingresos-mes").innerText());
    const porCobrarAntes = parsearMontoArs(await page.getByTestId("kpi-cobranza-pendiente").innerText());
    const pagadosAntes = await leerPagados();
    const pendientesAntes = await leerPendientes();

    // Filtrar pendientes y abrir diálogo de registro de pago para la cuota pendiente principal ($25.000)
    await page.getByTestId("filtro-pendientes-btn").click();
    const filaPendiente = filaCobros(page, CONCEPTO_PENDIENTE_PRINCIPAL);
    await expect(filaPendiente).toBeVisible();
    await filaPendiente.getByTestId("registrar-pago-btn").click();

    await expect(page.getByTestId("registrar-pago-dialog")).toBeVisible();

    const montoPago = 25_000;
    await page.getByTestId("input-pago-monto").fill(String(montoPago));
    await page.getByTestId("confirmar-pago-submit-btn").click();

    await expect(page.getByTestId("comprobante-dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    // Actualización inmediata de Cobrado, Por cobrar y contadores de estado
    await expect.poll(leerPagados).toBe(pagadosAntes + 1);
    await expect.poll(leerPendientes).toBe(pendientesAntes - 1);

    const cobradoDespues = parsearMontoArs(await page.getByTestId("kpi-ingresos-mes").innerText());
    const porCobrarDespues = parsearMontoArs(await page.getByTestId("kpi-cobranza-pendiente").innerText());

    expect(cobradoDespues).toBe(cobradoAntes + montoPago);
    expect(porCobrarDespues).toBe(porCobrarAntes - montoPago);

    // El contrato figura en Pagados con badge "Pagado"
    await page.getByTestId("filtro-pagados-btn").click();
    const filaPagada = filaCobros(page, CONCEPTO_PENDIENTE_PRINCIPAL);
    await expect(filaPagada).toBeVisible();
    await expect(filaPagada).toContainText(/Pagada/i);

    // Coherencia cruzada tras el pago: Inicio refleja exactamente el nuevo Cobrado
    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    const kpiInicio = page.getByTestId("kpi-cobrado");
    await expect(kpiInicio).toContainText(cobradoDespues.toLocaleString("es-AR"), { timeout: 30_000 });
    assertCoherenciaCobrado(parsearMontoArs(await kpiInicio.innerText()), cobradoDespues);
  });

  test("C5: Mismo nivel de dolor (alto) y estado (Pendiente) en Bandeja, Directorio y Ficha", async ({ page }) => {
    // Contrato puro de modelo unificado de dolor (EVA 8 -> AGUDO -> nivel 'alto')
    const evaAlta = derivarEvaDesdeSeveridad("AGUDO");
    expect(evaAlta).toBe(8);
    expect(nivelDesdeEva(evaAlta)).toBe("alto");
    expect(derivarSeveridadAlerta(evaAlta, true)).toBe("CRITICA");
    expect(
      sincronizarAlertaConHistorial({
        eva: evaAlta,
        severidad: "AGUDO",
        estado: "PENDIENTE",
        es_sintoma_alarma: true,
      }),
    ).toEqual({ severidad: "CRITICA", estado: "PENDIENTE" });

    await prepararCoherencia(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    // 1. Bandeja 'Para revisar hoy': Camila Sintética aparece con dolor alto en Rodilla (EVA 8)
    const bandeja = page.getByTestId("para-revisar-hoy-container");
    await expect(bandeja).toBeVisible({ timeout: 30_000 });
    const itemMolestia = bandeja.getByTestId("revisar-item-molestia").filter({ hasText: ALUMNA_DOLOR_NOMBRE });
    await expect(itemMolestia).toBeVisible();
    await expect(itemMolestia).toContainText("Rodilla");
    await expect(itemMolestia).toContainText(/Alto/i);
    await expect(itemMolestia).toContainText(/EVA\s*8/i);

    // 2. Directorio de Alumnos: Camila Sintética muestra badge de molestia en Rodilla (alto)
    await esperarDirectorio(page);
    await page.getByTestId("alumnos-directory").getByLabel("Buscar alumno", { exact: true }).fill(ALUMNA_DOLOR_NOMBRE);
    const filaAlumna = filaDirectorio(page, ALUMNA_DOLOR_NOMBRE);
    await expect(filaAlumna).toBeVisible();
    await expect(filaAlumna).toContainText(/Rodilla\s*·\s*alto/i);

    // 3. Ficha de Alumno: abrir ficha y validar misma zona (Rodilla), nivel alto/EVA 8 y estado Pendiente
    // Nota: depende del cableado de v_dolor_activo en StudentDetail/IslaSaludAnamnesis (GOZS-1244).
    await filaAlumna.getByRole("button", { name: new RegExp(ALUMNA_DOLOR_NOMBRE, "i") }).first().click();
    const islaSalud = page.getByTestId("isla-salud-anamnesis");
    await expect(islaSalud).toBeVisible({ timeout: 30_000 });

    const alertSalud = page.getByTestId("alert-salud");
    await expect(alertSalud).toBeVisible();
    await expect(alertSalud).toContainText(/Rodilla/i);
    await expect(alertSalud).toContainText(/alto|Agudo/i);
    await expect(alertSalud).toContainText(/EVA\s*8/i);
    await esperarPestanaElegida(pestana(islaSalud, "Pendiente"));
  });

  test("C6: Transición de dolor a Atendida se refleja de inmediato en Ficha y Bandeja", async ({ page }) => {
    await prepararCoherencia(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    const bandeja = page.getByTestId("para-revisar-hoy-container");
    await expect(bandeja).toBeVisible({ timeout: 30_000 });
    const itemMolestia = bandeja.getByTestId("revisar-item-molestia").filter({ hasText: ALUMNA_DOLOR_NOMBRE });
    await expect(itemMolestia).toBeVisible();
    await itemMolestia.click();

    // En la Ficha: cambiar estado de Pendiente a Atendida (GOZS-1244)
    const islaSalud = page.getByTestId("isla-salud-anamnesis");
    await expect(islaSalud).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("alert-salud")).toBeVisible();

    const tabPendiente = pestana(islaSalud, "Pendiente");
    const tabAtendida = pestana(islaSalud, "Atendida");
    await esperarPestanaElegida(tabPendiente);
    await esperarPestanaElegida(tabAtendida, false);

    await tabAtendida.click();
    await esperarPestanaElegida(tabAtendida);
    await esperarPestanaElegida(tabPendiente, false);

    // Volver al inicio y verificar que 'Para revisar hoy' ya no muestra la molestia pendiente
    await page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn").click();
    await expect(bandeja).toBeVisible({ timeout: 30_000 });
    await expect(bandeja.getByTestId("revisar-item-molestia").filter({ hasText: ALUMNA_DOLOR_NOMBRE })).toHaveCount(0);
  });

  test("C7: Progresión matemática de cargas (Epley, Brzycki y sobrecarga verificada en Ficha)", async ({ page }) => {
    // 1. Verificación matemática directa de estimar1RM y calcularProgresion
    expect(estimar1RM(100, 6, "epley")).toBeCloseTo(100 * (1 + 6 / 30), 5);
    expect(estimar1RM(100, 6, "brzycki")).toBeCloseTo(100 / (1.0278 - 0.0278 * 6), 4);

    const estado = await prepararCoherencia(page);
    const prog = calcularProgresion(estado.historialCargasFuerza, 60);
    expect(prog.total).toBe(4);
    expect(prog.enProgresion).toBe(4);

    // Calcular máximos esperados (Peso Muerto Sintético 112.5 kg × 5 liderará 1RM)
    const seriesTodas = estado.historialCargasFuerza.flatMap((h) => h.series);
    const maxEpleyEsperado = Math.round(Math.max(...seriesTodas.map((s) => estimar1RM(s.peso_kg, s.reps_hechas, "epley"))) * 10) / 10;
    const maxBrzyckiEsperado = Math.round(Math.max(...seriesTodas.map((s) => estimar1RM(s.peso_kg, s.reps_hechas, "brzycki"))) * 10) / 10;

    // 2. Verificación E2E en la Isla de Fuerza y Progreso de la Ficha de Alumno
    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    await esperarDirectorio(page);
    const filaFuerza = filaDirectorio(page, ALUMNO_FUERZA_NOMBRE);
    await expect(filaFuerza).toBeVisible();
    await filaFuerza.getByRole("button", { name: new RegExp(ALUMNO_FUERZA_NOMBRE, "i") }).first().click();

    const islaMetricas = page.getByTestId("isla-metricas-1rm");
    await expect(islaMetricas).toBeVisible({ timeout: 30_000 });

    const cardEpley = page.getByTestId("metricas-1rm-epley");
    await expect(cardEpley).toContainText("kg", { timeout: 15_000 });
    const valorEpley = parsearKg(await cardEpley.innerText());
    expect(valorEpley).toBeCloseTo(maxEpleyEsperado, 1);

    // Abrir detalle de fórmulas (Collapsible) si está colapsado para verificar Brzycki
    const disparadorFormulas = islaMetricas.getByRole("button", { name: /Fórmula Epley/ });
    if ((await disparadorFormulas.getAttribute("aria-expanded")) !== "true") {
      await disparadorFormulas.click();
    }
    const cardBrzycki = page.getByTestId("metricas-1rm-brzycki");
    await expect(cardBrzycki).toBeVisible();
    const valorBrzycki = parsearKg(await cardBrzycki.innerText());
    expect(valorBrzycki).toBeCloseTo(maxBrzyckiEsperado, 1);

    // Progresión verificada: sparkline + badge "4 de 4 en progresión" + 4 filas de ejercicios
    await expect(page.getByTestId("sparkline-1rm-sesiones")).toBeVisible();
    await expect(page.getByTestId("badge-progresion")).toContainText("4 de 4 en progresión");
    for (let i = 0; i < 4; i++) {
      await expect(page.getByTestId(`ejercicio-prog-${i}`)).toContainText("→");
      await expect(page.getByTestId(`ejercicio-prog-${i}`)).toContainText("Sube");
    }
  });

  test("C8: Alumno sin dolores no muestra badges espurios en Bandeja, Directorio ni Ficha", async ({ page }) => {
    await prepararCoherencia(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    // 1. Bandeja 'Para revisar hoy': el alumno sin dolor no figura
    const bandeja = page.getByTestId("para-revisar-hoy-container");
    await expect(bandeja).toBeVisible({ timeout: 30_000 });
    await expect(bandeja).not.toContainText(ALUMNO_SIN_DOLOR_NOMBRE);

    // 2. Directorio: la fila del alumno sin dolor no tiene ningún badge de molestia ni alerta
    await esperarDirectorio(page);
    await page.getByTestId("alumnos-directory").getByLabel("Buscar alumno", { exact: true }).fill(ALUMNO_SIN_DOLOR_NOMBRE);
    const filaSinDolor = filaDirectorio(page, ALUMNO_SIN_DOLOR_NOMBRE);
    await expect(filaSinDolor).toBeVisible();
    await expect(filaSinDolor).not.toContainText(/Rodilla|Hombro|Lumbar|Molestia/i);
    await expect(filaSinDolor).not.toContainText("🚨");

    // 3. Ficha de Alumno: exhibe alert-salud-empty y cero alertas de dolor
    await filaSinDolor.getByRole("button", { name: new RegExp(ALUMNO_SIN_DOLOR_NOMBRE, "i") }).first().click();
    await expect(page.getByTestId("isla-salud-anamnesis")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("alert-salud-empty")).toBeVisible();
    await expect(page.getByTestId("alert-salud")).toHaveCount(0);
    await expect(page.getByTestId("student-pain-alerts")).toHaveCount(0);
    await expect(page.getByTestId("student-pain-alert-badge")).toHaveCount(0);
    await expect(page.getByTestId("red-flags-alert")).toHaveCount(0);
    await expect(page.getByTestId("isla-salud-anamnesis")).toContainText(/Sin red flags|Sin dolores activos/i);
  });

  test("C9: Rol ENTRENADOR oculta montos monetarios y muestra KPIs operativos de alumnos", async ({ page }) => {
    const estado = await prepararCoherencia(page, { rol: "ENTRENADOR" });
    const esperado = derivarMetricas(estado);

    // 1. Contrato de KpisNegocio y RPC sobre el stub para rol ENTRENADOR
    expect(puedeVerMontos("ENTRENADOR")).toBe(false);
    expect(puedeVerMontos("ADMIN")).toBe(true);

    const rpcRes = await page.request.post(`${STUB_URL}/rest/v1/rpc/obtener_kpis_negocio`, {
      data: { p_desde: "2026-11-01", p_hasta: "2026-11-30" },
    });
    expect(rpcRes.ok()).toBe(true);
    const rows = (await rpcRes.json()) as Record<string, unknown>[];
    const kpisEntrenador = await obtenerKpisNegocio({
      row: rows[0]!,
      rol: "ENTRENADOR",
      mesAnteriorLabel: "oct",
    });

    expect(kpisEntrenador.cobrado).toBeNull();
    expect(kpisEntrenador.porCobrar).toBeNull();
    expect(kpisEntrenador.vencido).toBeNull();
    expect(kpisEntrenador.facturado).toBeNull();
    expect(kpisEntrenador.tasaCobroPct).toBeNull();
    expect(kpisEntrenador.ingresos_presencial).toBeNull();
    expect(kpisEntrenador.ingresos_online).toBeNull();

    expect(kpisEntrenador.alumnos_activos).toBe(esperado.alumnosAlDia);
    expect(kpisEntrenador.alumnosAlDia).toBe(esperado.alumnosAlDia);
    expect(kpisEntrenador.alumnosMorosos).toBe(esperado.alumnosMorosos);

    // 2. Vista operativa de Métricas de Alumnos (/studio/dashboard): muestra KPIs de alumnos y 0 montos ($)
    await page.goto("/studio/dashboard");
    await esperarSeccionRevelada(page);
    const bannerRetencion = page.getByTestId("retention-executive-banner");
    await expect(bannerRetencion).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("kpi-cant-activas")).toHaveText(String(esperado.alumnosAlDia));
    await expect(bannerRetencion).not.toContainText("$");
  });

  test("Gherkin Discrepancia: una alteración sintética que rompe la igualdad de Cobrado entre Inicio y Cobros es detectada inmediatamente", async ({
    page,
  }) => {
    // GIVEN una base coherente en Inicio
    const estado = await prepararCoherencia(page);
    const esperado = derivarMetricas(estado);

    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    const kpiInicioLoc = page.getByTestId("kpi-cobrado").or(page.getByTestId("kpi-ingresos-total")).first();
    await expect(kpiInicioLoc).toBeVisible({ timeout: 60_000 });
    await expect(kpiInicioLoc).toContainText(esperado.cobrado.toLocaleString("es-AR"));
    const cobradoInicio = parsearMontoArs(await kpiInicioLoc.innerText());

    // WHEN se introduce una alteración sintética de +$50.000 únicamente en los datos que lee Cobros
    const delta = 50_000;
    await publicarEstado(page, estado, { alteracionCobradoDelta: delta });
    await irACobrosEsperandoHidratacion(page, {
      pendientes: esperado.cuotasPendientes,
      vencidos: esperado.cuotasVencidas,
    });
    const kpiCobrosLoc = page.getByTestId("kpi-ingresos-mes").or(page.getByTestId("kpi-cobrado")).first();
    await expect(kpiCobrosLoc).toBeVisible({ timeout: 60_000 });
    const cobradoCobrosAlterado = parsearMontoArs(await kpiCobrosLoc.innerText());

    // THEN el detector de coherencia falla inmediatamente identificando la discrepancia exacta
    expect(cobradoInicio).toBe(esperado.cobrado);
    expect(cobradoCobrosAlterado).toBe(esperado.cobrado + delta);
    expect(() => assertCoherenciaCobrado(cobradoInicio, cobradoCobrosAlterado)).toThrow(
      new RegExp(
        `Discrepancia de Cobrado detectada entre Inicio .*${esperado.cobrado.toLocaleString("es-AR").replace(/\./g, "\\.")}.* y Cobros .*${(esperado.cobrado + delta).toLocaleString("es-AR").replace(/\./g, "\\.")}.*diferencia de .*50\\.000`,
        "i",
      ),
    );
  });

  test.describe("mobile 390×844", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("@mobile C1 + C2: Cobrado (con mutación de pago) y Alumnos al día coinciden entre pantallas", async ({
      page,
    }) => {
      await verificarC1CobradoYMutacion(page);
      await verificarC2AlumnosAlDia(page);
    });
  });
});
