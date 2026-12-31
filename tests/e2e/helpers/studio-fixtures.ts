import {
  DEMO_ALUMNO_ACTIVIDADES,
  DEMO_COACH_LUCIA,
  DEMO_GIMNASIO,
  DEMO_KPIS_NEGOCIO,
  generarDemoClasesSemana,
  generarDemoReservasIniciales,
} from "@/__tests__/fixtures/coach-demo-dataset";
import { generarDemoPlanesIniciales } from "@/__tests__/fixtures/store-seeders";
import { claveDia, diasDeLaSemana } from "@/lib/clases";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type {
  AlumnoActividad,
  Clase,
  Cobro,
  Contratacion,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Pago,
  Perfil,
  PlanEntrenamiento,
  RegistroSerie,
  RegistroSesion,
} from "@/types/database.types";

/**
 * Fixtures deterministas de Coach Studio para `PUT /__e2e/fixtures` (GOZS-947, entrega 1).
 *
 * Todas las entidades llevan UUIDs válidos v4 deterministas para ejercitar el camino real de
 * Supabase en vivo (`loadHistorialCargasAlumno`, RPC `registrar_pago`, RPC `cancelar_clase_con_aviso`,
 * `actualizar_estado_dolor`, joins de `reservas`/`clases_profesores`/`auditoria_cambios`) sin
 * depender de un entorno externo ni de datos demo embebidos en producción.
 */

export const STUDIO_COACH_ID = "00000000-0000-4000-8000-000000000001";
export const STUDIO_STAFF_LUCIA_ID = "00000000-0000-4000-8000-000000000002";

const DIA_MS = 86_400_000;

function uuidDet(grupo: string, n: number): string {
  const prefijo = grupo.padStart(8, "0").slice(0, 8);
  const sufijo = String(n).padStart(12, "0");
  return `${prefijo}-0000-4000-8000-${sufijo}`;
}

function isoDiaOffset(base: Date, offsetDias: number): string {
  const clave = claveDia(new Date(base.getTime() + offsetDias * DIA_MS));
  return clave;
}

function isoTsOffset(base: Date, offsetDias: number, horaArt = 12): string {
  const clave = isoDiaOffset(base, offsetDias);
  return new Date(`${clave}T${String(horaArt).padStart(2, "0")}:00:00-03:00`).toISOString();
}

export interface OpcionesFixturesStudio {
  fechaRef?: Date;
  rol?: "ADMIN" | "ENTRENADOR";
  /**
   * GOZS-1581 (ADR-007 T10g): «Historial de cambios» con la forma de `gozster-dev`: 80 filas de los triggers de
   * auditoría (altas, ediciones y bajas de rutinas, días, ejercicios en rutina y contrataciones) con la fila
   * entera en `valores_anteriores` / `valores_nuevos`, en lugar de las 3 filas de ejemplo con un campo cada una.
   */
  auditoriaFormaDev?: boolean;
}

export interface StudioFixtureIds {
  coachId: string;
  luciaId: string;
  lucasId: string;
  martinaId: string;
  ezequielId: string;
  facundoId: string;
  ceciliaId: string;
  porLegacyId: Record<string, string>;
}

export interface StudioFixturesBundle {
  fixtures: Record<string, unknown>;
  alumnos: Perfil[];
  planesMembresia: PlanMembresiaConVigencia[];
  clases: Clase[];
  reservasAgenda: ReservaAgenda[];
  ids: StudioFixtureIds;
}

/**
 * Construye el payload completo para `PUT /__e2e/fixtures` anclado a `fechaRef`.
 * Coherente entre Inicio (40 alumnos, 32 al día, 4 sin rutina, $800.000 cobrado),
 * Cobros (40 cuotas con vencidas/por vencer/pagadas/descuentos), Agenda (10 bloques 17:00-21:00
 * con 1 cancelada y al menos 1 clase hoy), Ficha con historia (sesiones/series/1RM/anamnesis/dolor),
 * Rutinas, Ranking Funcional, Chat y Auditoría.
 */
export function construirFixturesStudio(
  opciones: OpcionesFixturesStudio = {},
): StudioFixturesBundle {
  const fechaRef = opciones.fechaRef ?? new Date();
  const rol = opciones.rol ?? "ADMIN";
  const hoyIso = claveDia(fechaRef);
  const ahoraIso = fechaRef.toISOString();

  // 1. Alumnos (40, mismos nombres que DEMO_GIMNASIO pero con UUIDs deterministas)
  const alumnoIdMap = new Map<string, string>();
  const alumnos: Perfil[] = DEMO_GIMNASIO.alumnos.map((a, idx) => {
    const id = uuidDet("10000001", idx + 1);
    alumnoIdMap.set(a.id, id);
    const fechaVenc =
      a.estado_membresia === "ACTIVA"
        ? isoDiaOffset(fechaRef, 12 + (idx % 14))
        : a.estado_membresia === "PENDIENTE"
          ? isoDiaOffset(fechaRef, 1 + (idx % 3))
          : isoDiaOffset(fechaRef, -(5 + (idx % 10)));
    return {
      ...a,
      id,
      rol: "ALUMNO",
      profesor_asignado_id: STUDIO_COACH_ID,
      fecha_vencimiento_cuota: fechaVenc,
      created_at: a.created_at ?? isoTsOffset(fechaRef, -60),
      updated_at: a.updated_at ?? isoTsOffset(fechaRef, -1),
    };
  });

  const mapAlumnoId = (legacyId: string): string =>
    alumnoIdMap.get(legacyId) ?? uuidDet("10000099", 1);

  const lucasId = mapAlumnoId("demo-alumno-01-lucas");
  const ceciliaId = mapAlumnoId("demo-alumno-02-cecilia");
  const facundoId = mapAlumnoId("demo-alumno-03-facundo");
  const ezequielId = mapAlumnoId("demo-alumno-09-ezequiel");
  const martinaId = mapAlumnoId("demo-alumno-10-martina");

  // 2. Planes de membresía (7 planes con UUIDs)
  const planMembresiaIdMap = new Map<string, string>();
  const planesBase = generarDemoPlanesIniciales();
  const planesMembresia: PlanMembresiaConVigencia[] = planesBase.map((p, idx) => {
    const id = uuidDet("20000001", idx + 1);
    planMembresiaIdMap.set(p.id, id);
    return { ...p, id, created_at: isoTsOffset(fechaRef, -90), updated_at: isoTsOffset(fechaRef, -5) };
  });

  const planFuncional2x = planesMembresia[0]!;
  const planPaseLibre = planesMembresia[1]!;
  const planBoxeo3x = planesMembresia[2]!;
  const planRutinasOnline = planesMembresia[3]!;

  // 3. Contrataciones, cobros y pagos (40 filas coherentes con 32 AL_DIA, 3 PENDIENTE, 5 VENCIDO)
  const contrataciones: Contratacion[] = [];
  const cobros: Cobro[] = [];
  const pagos: Pago[] = [];
  const alumnoActividades: AlumnoActividad[] = [];

  const actividadesLegacyPorAlumno = new Map<string, AlumnoActividad[]>();
  for (const act of DEMO_ALUMNO_ACTIVIDADES) {
    const mapped = alumnoIdMap.get(act.alumno_id);
    if (!mapped) continue;
    const arr = actividadesLegacyPorAlumno.get(mapped) ?? [];
    arr.push(act);
    actividadesLegacyPorAlumno.set(mapped, arr);
  }

  let actCounter = 1;
  let pagoCounter = 1;
  let descuentosAsignados = 0;

  alumnos.forEach((alumno, idx) => {
    const contratacionId = uuidDet("30000001", idx + 1);
    const cobroId = uuidDet("30000002", idx + 1);

    const esOnline = idx % 3 === 0;
    const plan = esOnline
      ? planRutinasOnline
      : idx % 3 === 1
        ? planFuncional2x
        : idx % 6 === 2
          ? planPaseLibre
          : planBoxeo3x;
    const actividad: Contratacion["actividad"] = esOnline
      ? null
      : plan.id === planPaseLibre.id
        ? null
        : plan.id === planBoxeo3x.id
          ? "BOXEO"
          : "FUNCIONAL";

    const esActiva = alumno.estado_membresia === "ACTIVA";
    const esPendiente = alumno.estado_membresia === "PENDIENTE";

    const fechaInicio = esActiva
      ? isoDiaOffset(fechaRef, -(10 + (idx % 12)))
      : esPendiente
        ? isoDiaOffset(fechaRef, -28)
        : isoDiaOffset(fechaRef, -(38 + (idx % 10)));
    const fechaFin = esActiva
      ? isoDiaOffset(fechaRef, 12 + (idx % 15))
      : esPendiente
        ? isoDiaOffset(fechaRef, 1 + (idx % 3))
        : isoDiaOffset(fechaRef, -(4 + (idx % 10)));
    const diaVenc = Number(fechaFin.slice(8, 10)) || 10;

    contrataciones.push({
      id: contratacionId,
      alumno_id: alumno.id,
      tipo_servicio: esOnline ? "ASESORIA_ONLINE" : "PRESENCIAL",
      plan_membresia_id: plan.id,
      actividad,
      dia_vencimiento: diaVenc,
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      estado: esActiva ? "VIGENTE" : esPendiente ? "PENDIENTE_RENOVACION" : "VENCIDA",
      dias_aviso_previo: 5,
      precio_pactado: plan.precio,
      created_at: isoTsOffset(fechaRef, -35),
      updated_at: isoTsOffset(fechaRef, -2),
    });

    const aplicarDescuento = esActiva && descuentosAsignados < 2 && idx >= 1;
    const montoLista = plan.precio;
    const montoFinal = aplicarDescuento ? Math.round(montoLista * 0.8) : montoLista;
    const notaDescuento = aplicarDescuento ? "Descuento 20% acordado con el coach" : null;
    if (aplicarDescuento) descuentosAsignados += 1;

    const estadoCobro: Cobro["estado"] = esActiva
      ? "PAGADO"
      : esPendiente
        ? "PENDIENTE"
        : "VENCIDO";

    cobros.push({
      id: cobroId,
      contratacion_id: contratacionId,
      alumno_id: alumno.id,
      periodo: fechaFin.slice(0, 7),
      monto: montoFinal,
      fecha_vencimiento: fechaFin,
      estado: estadoCobro,
      concepto: plan.nombre,
      notas: notaDescuento,
      created_at: isoTsOffset(fechaRef, -15),
      updated_at: isoTsOffset(fechaRef, -2),
    });

    if (esActiva) {
      const fechaPagoIso = isoTsOffset(fechaRef, -(1 + (idx % 8)), 11);
      pagos.push({
        id: uuidDet("30000003", pagoCounter++),
        contratacion_id: contratacionId,
        cobro_id: cobroId,
        alumno_id: alumno.id,
        monto: montoFinal,
        monto_lista: montoLista,
        monto_cobrado: montoFinal,
        medio_pago: idx % 2 === 0 ? "TRANSFERENCIA" : "EFECTIVO",
        estado: "CONFIRMADO",
        nota: notaDescuento,
        confirmado_at: fechaPagoIso,
        confirmado_por: STUDIO_COACH_ID,
        idempotency_key: `e2e-pago-${cobroId}`,
        created_at: fechaPagoIso,
        updated_at: fechaPagoIso,
      });
    }

    const existentes = actividadesLegacyPorAlumno.get(alumno.id);
    if (existentes && existentes.length > 0) {
      for (const act of existentes) {
        alumnoActividades.push({
          ...act,
          id: uuidDet("30000004", actCounter++),
          alumno_id: alumno.id,
        });
      }
    } else {
      alumnoActividades.push({
        id: uuidDet("30000004", actCounter++),
        alumno_id: alumno.id,
        actividad: esOnline ? "RUTINAS" : actividad ?? "FUNCIONAL",
        veces_por_semana: esOnline ? null : 2,
        pase_libre: esOnline || plan.id === planPaseLibre.id,
        sin_dias_fijos: false,
        created_at: isoTsOffset(fechaRef, -30),
        updated_at: isoTsOffset(fechaRef, -2),
      });
    }
  });

  // 4. Catálogo de ejercicios + ejercicios de ranking funcional
  const ejercicioIdMap = new Map<string, string>();
  const ejercicios: Ejercicio[] = DEMO_GIMNASIO.ejercicios.map((e, idx) => {
    const id = uuidDet("40000001", idx + 1);
    ejercicioIdMap.set(e.id, id);
    return { ...e, id };
  });

  const asegurarEjercicio = (legacyId: string, nombre: string, musculos: string[]): string => {
    const existente =
      ejercicioIdMap.get(legacyId) ??
      ejercicios.find((e) => e.nombre.toLowerCase() === nombre.toLowerCase())?.id;
    if (existente) {
      ejercicioIdMap.set(legacyId, existente);
      return existente;
    }
    const id = uuidDet("40000001", ejercicios.length + 1);
    ejercicioIdMap.set(legacyId, id);
    ejercicios.push({
      id,
      nombre,
      comentario: "Ejercicio del catálogo Studio",
      url_video: null,
      musculos_principales: musculos,
      musculos_secundarios: [],
      usa_barra: true,
      creado_por: STUDIO_COACH_ID,
      created_at: isoTsOffset(fechaRef, -120),
      updated_at: isoTsOffset(fechaRef, -10),
    });
    return id;
  };

  const ejSentadillaId = asegurarEjercicio("demo-ej-sentadilla", "Sentadilla Trasera", ["Cuádriceps", "Glúteos"]);
  const ejBancaId = asegurarEjercicio("demo-ej-banca", "Press de Banca Plano", ["Pectoral", "Tríceps"]);
  const ejRumanoId = asegurarEjercicio("demo-ej-rumano", "Peso Muerto Rumano", ["Isquiotibiales", "Glúteos"]);
  const ejRemoId = asegurarEjercicio("demo-ej-remo", "Remo con Barra", ["Espalda"]);
  const ejMilitarId = asegurarEjercicio("demo-ej-militar", "Press Militar", ["Hombros"]);
  const ejPrensaId = asegurarEjercicio("demo-ej-prensa", "Prensa 45°", ["Cuádriceps", "Glúteos"]);
  const ejHipThrustId = asegurarEjercicio("demo-ej-hipthrust", "Hip Thrust", ["Glúteos"]);
  const ejJalonId = asegurarEjercicio("demo-ej-jalon", "Jalón al Pecho", ["Espalda"]);
  const ejDominadasId = asegurarEjercicio("ej-dominadas-c-carga", "Dominadas con carga", ["Espalda", "Bíceps"]);

  // 5. Planes de entrenamiento, días y ejercicios en rutina
  const planIdMap = new Map<string, string>();
  const planesEntrenamiento: PlanEntrenamiento[] = DEMO_GIMNASIO.planes.map((p, idx) => {
    const id = uuidDet("50000001", idx + 1);
    planIdMap.set(p.id, id);
    return {
      ...p,
      id,
      profesor_id: STUDIO_COACH_ID,
      alumno_id: p.alumno_id ? mapAlumnoId(p.alumno_id) : null,
      fecha_inicio: p.fecha_inicio ?? isoDiaOffset(fechaRef, -14),
      fecha_fin: p.fecha_fin ?? isoDiaOffset(fechaRef, 45),
    };
  });

  // Plan histórico archivado de Lucas (para historial de planes en Ficha) + 2 plantillas globales
  const planHistoricoLucasId = uuidDet("50000001", planesEntrenamiento.length + 1);
  planesEntrenamiento.push({
    id: planHistoricoLucasId,
    profesor_id: STUDIO_COACH_ID,
    alumno_id: lucasId,
    nombre: "Fuerza Base Torso-Pierna v1",
    estado: "INACTIVO",
    fecha_inicio: isoDiaOffset(fechaRef, -90),
    fecha_fin: isoDiaOffset(fechaRef, -15),
    comentarios: "Ciclo anterior completado con progresión sostenida.",
    tipo: "DE_ALUMNO",
    created_at: isoTsOffset(fechaRef, -90),
    updated_at: isoTsOffset(fechaRef, -15),
  });

  const plantillaFuerzaId = uuidDet("50000001", planesEntrenamiento.length + 1);
  planesEntrenamiento.push({
    id: plantillaFuerzaId,
    profesor_id: STUDIO_COACH_ID,
    alumno_id: null,
    nombre: "Plantilla Torso-Pierna 4D",
    estado: "ACTIVO",
    fecha_inicio: isoDiaOffset(fechaRef, -45),
    fecha_fin: null,
    comentarios: "Plantilla base compartida con el staff.",
    tipo: "PLANTILLA",
    etiqueta: "STANDARD",
    tags: ["Fuerza", "4 días"],
    created_at: isoTsOffset(fechaRef, -45),
    updated_at: isoTsOffset(fechaRef, -5),
  });

  const diaIdMap = new Map<string, string>();
  const diasRutina: DiaRutina[] = DEMO_GIMNASIO.dias.map((d, idx) => {
    const id = uuidDet("50000002", idx + 1);
    diaIdMap.set(d.id, id);
    return {
      ...d,
      id,
      plan_id: planIdMap.get(d.plan_id) ?? d.plan_id,
    };
  });

  const diaPlantilla1Id = uuidDet("50000002", diasRutina.length + 1);
  diasRutina.push({
    id: diaPlantilla1Id,
    plan_id: plantillaFuerzaId,
    nombre: "Día 1 — Torso Empuje",
    orden: 1,
    repetible: false,
    created_at: isoTsOffset(fechaRef, -45),
    updated_at: isoTsOffset(fechaRef, -5),
  });

  const ejerciciosEnRutina: EjercicioEnRutina[] = DEMO_GIMNASIO.ejerciciosEnRutina.map((er, idx) => ({
    ...er,
    id: uuidDet("50000003", idx + 1),
    dia_id: diaIdMap.get(er.dia_id) ?? er.dia_id,
    ejercicio_id: ejercicioIdMap.get(er.ejercicio_id) ?? ejBancaId,
  }));

  ejerciciosEnRutina.push({
    id: uuidDet("50000003", ejerciciosEnRutina.length + 1),
    dia_id: diaPlantilla1Id,
    ejercicio_id: ejBancaId,
    orden: 1,
    series: 4,
    repeticiones: "6-8",
    descanso_segundos: 120,
    rpe_objetivo: 8,
    notas: "Control excéntrico 2 s.",
    es_superserie: false,
    grupo_superserie: null,
    tempo: null,
    force_rpe_required: false,
    tempo_activo: false,
    tipo_serie: "NORMAL",
    tipo_medicion: "REPS",
    tiempo_objetivo_segundos: null,
    es_unilateral: false,
    created_at: isoTsOffset(fechaRef, -45),
    updated_at: isoTsOffset(fechaRef, -5),
  });

  const planesCompartidos = [
    {
      id: uuidDet("50000004", 1),
      plan_id: plantillaFuerzaId,
      profesor_id: STUDIO_STAFF_LUCIA_ID,
      compartido_por: STUDIO_COACH_ID,
      created_at: isoTsOffset(fechaRef, -10),
    },
  ];

  // 6. Historial de sesiones y series (ficha con historia real desde registro_sesiones + registro_series)
  const registroSesiones: RegistroSesion[] = [];
  const registroSeries: RegistroSerie[] = [];
  let sesionCounter = 1;
  let serieCounter = 1;

  // Sesiones progresivas garantizadas para Lucas Giménez y Martina Gómez (6 sesiones c/u, últimos 28 días)
  const construirHistoriaProgresiva = (
    alumnoId: string,
    planId: string | undefined,
    ejerciciosAlumno: Array<{ ejercicioId: string; pesoInicial: number; pasoKg: number; reps: number }>,
  ) => {
    const diasPlan = diasRutina.filter((d) => d.plan_id === planId);
    const offsets = [26, 21, 16, 11, 6, 2];
    offsets.forEach((haceDias, sIdx) => {
      const sesionId = uuidDet("60000001", sesionCounter++);
      const fechaIso = isoTsOffset(fechaRef, -haceDias, 18);
      const diaId = diasPlan[sIdx % Math.max(1, diasPlan.length)]?.id ?? null;
      let volumen = 0;
      ejerciciosAlumno.forEach((cfg, eIdx) => {
        const peso = cfg.pesoInicial + sIdx * cfg.pasoKg;
        for (let num = 1; num <= 3; num++) {
          const reps = cfg.reps;
          volumen += peso * reps;
          registroSeries.push({
            id: uuidDet("60000002", serieCounter++),
            sesion_id: sesionId,
            ejercicio_id: cfg.ejercicioId,
            numero_serie: eIdx * 3 + num,
            peso_kg: peso,
            reps_hechas: reps,
            rpe_real: 7.5 + (num === 3 ? 0.5 : 0),
            completada: true,
            set_type: "NORMAL",
            created_at: fechaIso,
            updated_at: fechaIso,
          });
        }
      });
      registroSesiones.push({
        id: sesionId,
        alumno_id: alumnoId,
        dia_id: diaId,
        fecha: fechaIso,
        duracion_minutos: 58 + (sIdx % 3) * 5,
        volumen_total_kg: volumen,
        estado: "COMPLETADA",
        created_at: fechaIso,
        updated_at: fechaIso,
      });
    });
  };

  construirHistoriaProgresiva(lucasId, planIdMap.get("demo-plan-lucas"), [
    { ejercicioId: ejBancaId, pesoInicial: 80, pasoKg: 2.5, reps: 6 },
    { ejercicioId: ejSentadillaId, pesoInicial: 110, pasoKg: 2.5, reps: 5 },
    { ejercicioId: ejRemoId, pesoInicial: 70, pasoKg: 2.5, reps: 8 },
  ]);

  construirHistoriaProgresiva(martinaId, planIdMap.get("demo-plan-martina"), [
    { ejercicioId: ejPrensaId, pesoInicial: 140, pasoKg: 5, reps: 8 },
    { ejercicioId: ejHipThrustId, pesoInicial: 75, pasoKg: 2.5, reps: 10 },
    { ejercicioId: ejMilitarId, pesoInicial: 25, pasoKg: 1.25, reps: 8 },
  ]);

  construirHistoriaProgresiva(ceciliaId, planIdMap.get("demo-plan-cecilia"), [
    { ejercicioId: ejSentadillaId, pesoInicial: 65, pasoKg: 2.5, reps: 6 },
    { ejercicioId: ejRumanoId, pesoInicial: 60, pasoKg: 2.5, reps: 8 },
    { ejercicioId: ejJalonId, pesoInicial: 40, pasoKg: 2.5, reps: 10 },
  ]);

  // 7. Cuestionario inicial (anamnesis completada para fichas con historia)
  const alumnoCuestionarioInicial = [
    {
      id: uuidDet("60000003", 1),
      alumno_id: lucasId,
      objetivo_principal: "Hipertrofia y fuerza base en torso y pierna",
      experiencia_previa: "Intermedio (2 años en sala de musculación)",
      dias_disponibles_semana: 4,
      equipamiento_disponible: "Gimnasio completo (barras, mancuernas, máquinas)",
      molestias_o_lesiones_previas: "Molestia ocasional en hombro anterior derecho en press pesado.",
      respuestas_extra: {
        comentarios: "Busca progresar cargas en press de banca y sentadilla con buena técnica.",
        cirugias_previas: "Ninguna",
      },
      completado_at: isoTsOffset(fechaRef, -85, 10),
      created_at: isoTsOffset(fechaRef, -85, 10),
      updated_at: isoTsOffset(fechaRef, -85, 10),
    },
    {
      id: uuidDet("60000003", 2),
      alumno_id: martinaId,
      objetivo_principal: "Fuerza general y tren inferior sin dolor patelar",
      experiencia_previa: "Intermedia (1 año)",
      dias_disponibles_semana: 3,
      equipamiento_disponible: "Gimnasio completo",
      molestias_o_lesiones_previas: "Tendinopatía rotuliana leve en rodilla izquierda.",
      respuestas_extra: {
        comentarios: "Evitar flexión profunda con fatiga alta.",
        cirugias_previas: "Ninguna",
      },
      completado_at: isoTsOffset(fechaRef, -70, 10),
      created_at: isoTsOffset(fechaRef, -70, 10),
      updated_at: isoTsOffset(fechaRef, -70, 10),
    },
  ];

  // 8. Reportes de dolor activo (v_dolor_activo se deriva automáticamente en supabase-stub.mjs).
  // Ezequiel Paredes queda intencionalmente sin reportes activos.
  const alumnoHistorialDolor = [
    {
      id: uuidDet("60000004", 1),
      alumno_id: martinaId,
      ejercicio_id: ejPrensaId,
      zona_articular: "Rodilla",
      eva: 8,
      severidad: "AGUDO",
      estado: "PENDIENTE",
      estado_recuperacion: "ACTIVO",
      momento_aparicion: "DURANTE_SERIE",
      es_sintoma_alarma: false,
      sintomas_alarma: [],
      notas_alumno: "Molestia patelar en flexión profunda durante la serie 3.",
      notas_profesor: null,
      fecha_reporte: isoDiaOffset(fechaRef, -1),
      created_at: isoTsOffset(fechaRef, -1, 19),
      updated_at: isoTsOffset(fechaRef, -1, 19),
    },
    {
      id: uuidDet("60000004", 2),
      alumno_id: ceciliaId,
      ejercicio_id: ejSentadillaId,
      zona_articular: "Rodilla",
      eva: 6,
      severidad: "MODERADO",
      estado: "PENDIENTE",
      estado_recuperacion: "ACTIVO",
      momento_aparicion: "DURANTE_SERIE",
      es_sintoma_alarma: false,
      sintomas_alarma: [],
      notas_alumno: "Pinchazo en la fase concéntrica al subir.",
      notas_profesor: null,
      fecha_reporte: hoyIso,
      created_at: isoTsOffset(fechaRef, 0, 10),
      updated_at: isoTsOffset(fechaRef, 0, 10),
    },
    {
      id: uuidDet("60000004", 3),
      alumno_id: facundoId,
      ejercicio_id: ejRumanoId,
      zona_articular: "Lumbar",
      eva: 5,
      severidad: "MODERADO",
      estado: "PENDIENTE",
      estado_recuperacion: "ACTIVO",
      momento_aparicion: "POST_SERIE",
      es_sintoma_alarma: false,
      sintomas_alarma: [],
      notas_alumno: "Fatiga aguda en zona baja de espalda.",
      notas_profesor: null,
      fecha_reporte: isoDiaOffset(fechaRef, -2),
      created_at: isoTsOffset(fechaRef, -2, 18),
      updated_at: isoTsOffset(fechaRef, -2, 18),
    },
    {
      id: uuidDet("60000004", 4),
      alumno_id: lucasId,
      ejercicio_id: ejBancaId,
      zona_articular: "Hombro",
      eva: 4,
      severidad: "MODERADO",
      estado: "PENDIENTE",
      estado_recuperacion: "ACTIVO",
      momento_aparicion: "DURANTE_SERIE",
      es_sintoma_alarma: false,
      sintomas_alarma: [],
      notas_alumno: "Molestia anterior al descender la barra.",
      notas_profesor: null,
      fecha_reporte: isoDiaOffset(fechaRef, -1),
      created_at: isoTsOffset(fechaRef, -1, 18),
      updated_at: isoTsOffset(fechaRef, -1, 18),
    },
  ];

  // 9. Agenda: 10 clases en la semana actual (17:00-19:30, 1 cancelada, >= 1 clase activa hoy)
  const clasesRaw = generarDemoClasesSemana(fechaRef);
  const claseIdMap = new Map<string, string>();
  const horarioIdMap = new Map<string, string>();

  const diasSemana = diasDeLaSemana(fechaRef);
  const hoyEnSemana = diasSemana.find((d) => d.clave === hoyIso);
  const hayClaseActivaHoy = clasesRaw.some(
    (c) => claveDia(c.inicio) === hoyIso && c.estado !== "CANCELADA",
  );

  const clases: Clase[] = clasesRaw.map((c, idx) => {
    const id = uuidDet("70000001", idx + 1);
    const horarioId = uuidDet("70000002", idx + 1);
    claseIdMap.set(c.id, id);
    if (c.horario_id) horarioIdMap.set(c.horario_id, horarioId);

    // En sábado/domingo (donde el horario base lun-vie no tiene clases), reubicamos la primera
    // clase de lunes 18:00 al día de hoy manteniendo exactamente 10 bloques en 17:00-21:00.
    let inicio = c.inicio;
    if (!hayClaseActivaHoy && idx === 0 && hoyEnSemana) {
      inicio = new Date(`${hoyEnSemana.clave}T18:00:00-03:00`).toISOString();
    }

    const esClaseHoy = claveDia(inicio) === hoyIso && c.estado !== "CANCELADA";
    return {
      ...c,
      id,
      horario_id: horarioId,
      inicio,
      capacidad: esClaseHoy ? 12 : c.capacidad,
      created_at: isoTsOffset(fechaRef, -10),
      updated_at: isoTsOffset(fechaRef, -1),
    };
  });

  const reservasRaw = generarDemoReservasIniciales();
  const nombreAAlumno = new Map(alumnos.map((a) => [a.nombre_completo.toLowerCase(), a]));
  const reservas: Array<ReservaAgenda> = reservasRaw.map((r, idx) => {
    const claseId = claseIdMap.get(r.clase_id) ?? clases[0]!.id;
    const alumnoMatch =
      (r.alumno_id && alumnoIdMap.get(r.alumno_id)
        ? alumnos.find((a) => a.id === alumnoIdMap.get(r.alumno_id))
        : undefined) ??
      nombreAAlumno.get(r.alumno_nombre.toLowerCase()) ??
      alumnos[idx % alumnos.length]!;
    return {
      id: uuidDet("70000003", idx + 1),
      clase_id: claseId,
      alumno_id: alumnoMatch.id,
      alumno_nombre: alumnoMatch.nombre_completo,
      estado: r.estado,
      created_at: isoTsOffset(fechaRef, -3),
      updated_at: isoTsOffset(fechaRef, -1),
    };
  });

  // Asegurar que la clase de hoy tenga al menos 2 inscriptos visibles
  const claseDeHoy = clases.find((c) => claveDia(c.inicio) === hoyIso && c.estado !== "CANCELADA");
  if (claseDeHoy && !reservas.some((r) => r.clase_id === claseDeHoy.id && r.estado === "ANOTADO")) {
    reservas.push(
      {
        id: uuidDet("70000003", reservas.length + 1),
        clase_id: claseDeHoy.id,
        alumno_id: lucasId,
        alumno_nombre: "Lucas Giménez",
        estado: "ANOTADO",
        created_at: isoTsOffset(fechaRef, -2),
        updated_at: isoTsOffset(fechaRef, -1),
      },
      {
        id: uuidDet("70000003", reservas.length + 2),
        clase_id: claseDeHoy.id,
        alumno_id: ceciliaId,
        alumno_nombre: "Cecilia Godoy",
        estado: "ANOTADO",
        created_at: isoTsOffset(fechaRef, -2),
        updated_at: isoTsOffset(fechaRef, -1),
      },
    );
  }

  const clasesProfesores = clases.map((c, idx) => ({
    id: uuidDet("70000004", idx + 1),
    clase_id: c.id,
    profesor_id: idx % 2 === 0 ? STUDIO_COACH_ID : STUDIO_STAFF_LUCIA_ID,
  }));

  const clasesFijas = [
    {
      id: uuidDet("70000005", 1),
      alumno_id: lucasId,
      horario_id: clases[0]!.horario_id,
      created_at: isoTsOffset(fechaRef, -20),
    },
    {
      id: uuidDet("70000005", 2),
      alumno_id: ceciliaId,
      horario_id: clases[2]!.horario_id,
      created_at: isoTsOffset(fechaRef, -20),
    },
  ];

  // 10. Ranking funcional (v_prs)
  const vPrs = [
    {
      alumno_id: lucasId,
      ejercicio_id: ejDominadasId,
      peso_kg: 20,
      reps: 3,
      fecha: isoDiaOffset(fechaRef, -2),
      serie_id: uuidDet("70000006", 1),
    },
    {
      alumno_id: ceciliaId,
      ejercicio_id: ejDominadasId,
      peso_kg: 12.5,
      reps: 3,
      fecha: isoDiaOffset(fechaRef, -2),
      serie_id: uuidDet("70000006", 2),
    },
    {
      alumno_id: lucasId,
      ejercicio_id: ejBancaId,
      peso_kg: 92.5,
      reps: 6,
      fecha: isoDiaOffset(fechaRef, -2),
      serie_id: uuidDet("70000006", 3),
    },
  ];

  // 11. Conversaciones y mensajes (chat del coach con alumnos)
  const convLucasId = uuidDet("80000001", 1);
  const convMartinaId = uuidDet("80000001", 2);
  const conversaciones = [
    {
      id: convLucasId,
      alumno_id: lucasId,
      responsable_id: STUDIO_COACH_ID,
      estado: "ABIERTA",
      created_at: isoTsOffset(fechaRef, -10, 14),
      updated_at: isoTsOffset(fechaRef, 0, 9),
    },
    {
      id: convMartinaId,
      alumno_id: martinaId,
      responsable_id: STUDIO_COACH_ID,
      estado: "ABIERTA",
      created_at: isoTsOffset(fechaRef, -7, 15),
      updated_at: isoTsOffset(fechaRef, -1, 19),
    },
  ];

  const mensajes = [
    {
      id: uuidDet("80000002", 1),
      conversacion_id: convLucasId,
      remitente_id: lucasId,
      contenido: "Profe, hoy me sentí muy bien en press de banca, subí 2,5 kg sin molestias.",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: isoTsOffset(fechaRef, 0, 9),
    },
    {
      id: uuidDet("80000002", 2),
      conversacion_id: convMartinaId,
      remitente_id: martinaId,
      contenido: "Hola! En la serie 3 de prensa sentí un tirón en la rodilla.",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: isoTsOffset(fechaRef, -1, 19),
    },
  ];

  // 12. Auditoría de cambios (/studio/auditoria)
  const auditoriaCambios = [
    {
      id: uuidDet("90000001", 1),
      entidad: "planes_entrenamiento",
      entidad_id: planIdMap.get("demo-plan-lucas") ?? planesEntrenamiento[0]!.id,
      accion: "UPDATE",
      motivo: "Ajuste de volumen en bloque de torso",
      autorizado_por: STUDIO_COACH_ID,
      valores_anteriores: { comentarios: "Foco inicial" },
      valores_nuevos: { comentarios: "Foco en press banca y sentadilla pesada." },
      created_at: isoTsOffset(fechaRef, -1, 16),
    },
    {
      id: uuidDet("90000001", 2),
      entidad: "contrataciones",
      entidad_id: contrataciones[0]!.id,
      accion: "EXTENSION_EXCEPCIONAL",
      motivo: "Extensión de 5 días por viaje laboral",
      autorizado_por: STUDIO_STAFF_LUCIA_ID,
      valores_anteriores: { fecha_fin: isoDiaOffset(fechaRef, 10) },
      valores_nuevos: { fecha_fin: isoDiaOffset(fechaRef, 15) },
      created_at: isoTsOffset(fechaRef, -3, 11),
    },
    {
      id: uuidDet("90000001", 3),
      entidad: "conversaciones",
      entidad_id: convMartinaId,
      accion: "TRANSFERENCIA_RESPONSABLE",
      motivo: "Seguimiento biomecánico de rodilla",
      autorizado_por: STUDIO_COACH_ID,
      valores_anteriores: { responsable_id: STUDIO_STAFF_LUCIA_ID },
      valores_nuevos: { responsable_id: STUDIO_COACH_ID },
      created_at: isoTsOffset(fechaRef, -4, 15),
    },
  ];

  // 13. Staff y KPIs de negocio (formato RPC obtener_kpis_negocio)
  const staff: Perfil[] = [
    {
      ...DEMO_COACH_LUCIA,
      id: STUDIO_STAFF_LUCIA_ID,
      created_at: isoTsOffset(fechaRef, -180),
      updated_at: isoTsOffset(fechaRef, -1),
    },
  ];

  const sinEntrenarIds = DEMO_KPIS_NEGOCIO.sin_entrenar_7d_ids
    .map((legacyId) => alumnoIdMap.get(legacyId))
    .filter((id): id is string => Boolean(id));

  const kpisNegocioRpc = [
    {
      ingresos: 800_000,
      ingresos_6m: DEMO_KPIS_NEGOCIO.ingresos_ultimos_6_meses,
      ingresos_periodo_anterior: 736_000,
      cobranza_esperada: 995_000,
      cobranza_pendiente_monto: 195_000,
      cobranza_vencidas_cant: 5,
      sin_entrenar_7d_ids: sinEntrenarIds,
      activos_fin: 32,
      altas: 5,
      bajas: 2,
      ingresos_presencial: 520_000,
      ingresos_online: 280_000,
      cobranza_vencida_monto: 120_000,
      cobranza_por_vencer_monto: 75_000,
      alumnos_al_dia: 32,
      alumnos_morosos: 5,
    },
  ];

  const fixtures: Record<string, unknown> = {
    rol,
    fecha_referencia: isoDiaOffset(fechaRef, 0),
    perfil: {
      id: STUDIO_COACH_ID,
      email: "coach-e2e@gozster.test",
      nombre_completo: "Coach Studio E2E",
      rol,
      estado_membresia: "ACTIVA",
      created_at: isoTsOffset(fechaRef, -365),
      updated_at: ahoraIso,
    },
    staff,
    entrenadores_staff: [
      { id: STUDIO_COACH_ID, nombre_completo: "Coach Studio E2E", rol },
      { id: STUDIO_STAFF_LUCIA_ID, nombre_completo: DEMO_COACH_LUCIA.nombre_completo, rol: "ENTRENADOR" },
    ],
    alumnos,
    planes_membresia: planesMembresia,
    contrataciones,
    cobros,
    pagos,
    alumno_actividades: alumnoActividades,
    ejercicios,
    planes_entrenamiento: planesEntrenamiento,
    dias_rutina: diasRutina,
    ejercicios_en_rutina: ejerciciosEnRutina,
    planes_compartidos: planesCompartidos,
    registro_sesiones: registroSesiones,
    registro_series: registroSeries,
    alumno_cuestionario_inicial: alumnoCuestionarioInicial,
    alumno_historial_dolor: alumnoHistorialDolor,
    clases,
    reservas,
    clases_profesores: clasesProfesores,
    clases_fijas: clasesFijas,
    v_prs: vPrs,
    conversaciones,
    mensajes,
    auditoria_cambios: opciones.auditoriaFormaDev
      ? construirAuditoriaFormaDev(fechaRef, { planes: planesEntrenamiento, dias: diasRutina, ejercicios, alumnos, contrataciones })
      : auditoriaCambios,
    kpis_negocio: kpisNegocioRpc,
  };

  return {
    fixtures,
    alumnos,
    planesMembresia,
    clases,
    reservasAgenda: reservas,
    ids: {
      coachId: STUDIO_COACH_ID,
      luciaId: STUDIO_STAFF_LUCIA_ID,
      lucasId,
      martinaId,
      ezequielId,
      facundoId,
      ceciliaId,
      porLegacyId: Object.fromEntries(alumnoIdMap.entries()),
    },
  };
}

/**
 * GOZS-1581: reparto de `auditoria_cambios` en `gozster-dev` (2026-12-16): entidad, acción y cantidad. Las filas
 * llevan la fila completa que guarda el trigger (13–21 columnas, 240–620 caracteres de JSON), sin motivo.
 */
const REPARTO_AUDITORIA_DEV: ReadonlyArray<[entidad: string, accion: "INSERT" | "UPDATE" | "DELETE", cantidad: number]> = [
  ["ejercicios_en_rutina", "INSERT", 31],
  ["dias_rutina", "INSERT", 11],
  ["planes_entrenamiento", "INSERT", 11],
  ["planes_entrenamiento", "UPDATE", 10],
  ["dias_rutina", "UPDATE", 6],
  ["ejercicios_en_rutina", "UPDATE", 4],
  ["contrataciones", "INSERT", 3],
  ["ejercicios_en_rutina", "DELETE", 2],
  ["planes_entrenamiento", "DELETE", 1],
  ["dias_rutina", "DELETE", 1],
];

function construirAuditoriaFormaDev(
  fechaRef: Date,
  datos: {
    planes: { id: string }[];
    dias: { id: string }[];
    ejercicios: { id: string }[];
    alumnos: { id: string }[];
    contrataciones: { id: string }[];
  },
): Record<string, unknown>[] {
  const ts = isoTsOffset(fechaRef, -20);
  const elegir = <T,>(lista: T[], i: number) => lista[i % Math.max(1, lista.length)]!;
  const fila = (entidad: string, i: number, version: number): Record<string, unknown> => {
    const id = uuidDet("90000002", 1_000 * (REPARTO_AUDITORIA_DEV.findIndex(([e]) => e === entidad) + 1) + i);
    const comunes = { id, created_at: ts, updated_at: isoTsOffset(fechaRef, -20 + version) };
    switch (entidad) {
      case "ejercicios_en_rutina":
        return {
          ...comunes,
          notas: version ? "Bajar el peso si duele el hombro" : null,
          orden: (i % 6) + 1,
          tempo: "3-1-1-0",
          dia_id: elegir(datos.dias, i).id,
          series: 3 + version,
          tipo_serie: "NORMAL",
          ejercicio_id: elegir(datos.ejercicios, i).id,
          repeticiones: version ? "8-10" : "10-12",
          rpe_objetivo: 7 + version,
          tempo_activo: false,
          es_superserie: false,
          es_unilateral: i % 4 === 0,
          tipo_medicion: "REPETICIONES",
          grupo_superserie: null,
          descanso_segundos: 90,
          force_rpe_required: false,
          descanso_max_segundos: 120,
          tiempo_objetivo_segundos: null,
        };
      case "dias_rutina":
        return { ...comunes, orden: (i % 4) + 1, nombre: version ? `Día ${(i % 4) + 1} · Torso` : `Día ${(i % 4) + 1}`, plan_id: elegir(datos.planes, i).id };
      case "planes_entrenamiento":
        return {
          ...comunes,
          tags: ["fuerza", "hipertrofia"],
          tipo: "RUTINA",
          estado: version ? "ACTIVO" : "BORRADOR",
          nombre: `Rutina de fuerza ${i + 1}`,
          etiqueta: null,
          alumno_id: elegir(datos.alumnos, i).id,
          fecha_fin: isoDiaOffset(fechaRef, 30),
          comentarios: version ? "Foco en press banca y sentadilla pesada." : "Foco inicial",
          profesor_id: STUDIO_COACH_ID,
          fecha_inicio: isoDiaOffset(fechaRef, -20),
          plan_origen_id: null,
        };
      default:
        return {
          ...comunes,
          id: elegir(datos.contrataciones, i).id,
          estado: "ACTIVA",
          actividad: "FUNCIONAL",
          alumno_id: elegir(datos.alumnos, i).id,
          fecha_fin: isoDiaOffset(fechaRef, 30),
          fecha_inicio: isoDiaOffset(fechaRef, -20),
          tipo_servicio: "PRESENCIAL",
          precio_pactado: 25_000,
          dia_vencimiento: 10,
          dias_aviso_previo: 3,
          plan_membresia_id: null,
        };
    }
  };
  const filas: Record<string, unknown>[] = [];
  for (const [entidad, accion, cantidad] of REPARTO_AUDITORIA_DEV) {
    for (let i = 0; i < cantidad; i++) {
      const n = filas.length;
      const antes = accion === "INSERT" ? null : fila(entidad, i, 0);
      const despues = accion === "DELETE" ? null : fila(entidad, i, accion === "UPDATE" ? 1 : 0);
      filas.push({
        id: uuidDet("90000003", n + 1),
        entidad,
        entidad_id: (despues ?? antes)!.id,
        accion,
        motivo: null,
        autorizado_por: STUDIO_COACH_ID,
        valores_anteriores: antes,
        valores_nuevos: despues,
        // Una por hora hacia atrás: el keyset ordena por created_at y la primera página trae 50 de 80.
        created_at: new Date(fechaRef.getTime() - (n + 1) * 3_600_000).toISOString(),
      });
    }
  }
  return filas;
}
