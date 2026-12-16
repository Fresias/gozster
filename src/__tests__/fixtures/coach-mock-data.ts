import type {
  AlumnoActividad,
  Conversacion,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  EntrenadorAlumno,
  Mensaje,
  Perfil,
  PlanEntrenamiento,
  RegistroSerie,
  RegistroSesion,
} from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

export type { HistoricalLoadEntry };

export const MOCK_COACH_PRINCIPAL_ID = "00000000-0000-4000-8000-000000000001";
export const MOCK_COACH_FELIX_ID = "00000000-0000-4000-8000-000000000002";
export const MOCK_PROFESOR_ID = MOCK_COACH_PRINCIPAL_ID;

export const MOCK_STAFF_COACHES: Perfil[] = [
  {
    id: MOCK_COACH_PRINCIPAL_ID,
    email: "coach.principal@gozster.com",
    nombre_completo: "Coach Principal",
    rol: "ENTRENADOR",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: null,
    fecha_baja: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-10-16T00:00:00Z",
  },
  {
    id: MOCK_COACH_FELIX_ID,
    email: "felix.coach@gozster.com",
    nombre_completo: "Félix",
    rol: "ENTRENADOR",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: null,
    fecha_baja: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-10-16T00:00:00Z",
  },
];

export const MOCK_ENTRENADOR_ALUMNOS: EntrenadorAlumno[] = [
  {
    id: "ea-lucas-principal",
    entrenador_id: MOCK_COACH_PRINCIPAL_ID,
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    rol_entrenador: "COACH_PRINCIPAL",
    es_principal: true,
    created_at: "2026-01-10T12:00:00Z",
    updated_at: "2026-10-15T15:30:00Z",
  },
  {
    id: "ea-lucas-felix",
    entrenador_id: MOCK_COACH_FELIX_ID,
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    rol_entrenador: "COACH_ASISTENTE",
    es_principal: false,
    created_at: "2026-01-10T12:00:00Z",
    updated_at: "2026-10-15T15:30:00Z",
  },
];

export const MOCK_ALUMNOS: Perfil[] = [
  {
    id: "a1111111-1111-4111-8111-111111111101",
    email: "lucas.gimenez@email.com",
    nombre_completo: "Lucas Giménez",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: null,
    created_at: "2026-01-10T12:00:00Z",
    updated_at: "2026-10-15T15:30:00Z",
  },
  {
    id: "a2222222-2222-4222-8222-222222222202",
    email: "sofia.rossi@email.com",
    nombre_completo: "Sofía Rossi",
    rol: "ALUMNO",
    estado_membresia: "PENDIENTE",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: null,
    created_at: "2026-02-14T10:00:00Z",
    updated_at: "2026-10-16T09:15:00Z",
  },
  {
    id: "a3333333-3333-4333-8333-333333333303",
    email: "mateo.fernandez@email.com",
    nombre_completo: "Mateo Fernández",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: null,
    created_at: "2026-03-01T08:00:00Z",
    updated_at: "2026-10-14T18:00:00Z",
  },
  {
    id: "a4444444-4444-4444-8444-444444444404",
    email: "valentina.morales@email.com",
    nombre_completo: "Valentina Morales",
    rol: "ALUMNO",
    estado_membresia: "PENDIENTE",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: null,
    created_at: "2026-04-12T11:20:00Z",
    updated_at: "2026-10-12T14:45:00Z",
  },
  {
    id: "a5555555-5555-4555-8555-555555555505",
    email: "diego.herrera@email.com",
    nombre_completo: "Diego Herrera",
    rol: "ALUMNO",
    estado_membresia: "INACTIVA",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: "2026-10-01T00:00:00Z",
    created_at: "2025-11-20T09:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
  },
  {
    id: "a6666666-6666-4666-8666-666666666606",
    email: "camila.benitez@email.com",
    nombre_completo: "Camila Benítez",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: MOCK_PROFESOR_ID,
    fecha_baja: null,
    created_at: "2026-05-18T16:30:00Z",
    updated_at: "2026-10-13T11:20:00Z",
  },
];

export const MOCK_EJERCICIOS: Ejercicio[] = [
  {
    id: "e1111111-1111-4111-8111-111111111101",
    nombre: "Sentadilla Trasera",
    comentario: "Sentadilla trasera con barra. Mantener torso neutro y romper el paralelo.",
    url_video: "ultWZbUMPL8",
    musculos_principales: ["Cuádriceps", "Glúteos"],
    musculos_secundarios: ["Isquiotibiales", "Core"],
    creado_por: MOCK_PROFESOR_ID,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "e2222222-2222-4222-8222-222222222202",
    nombre: "Press de Banca Plano",
    comentario: "Press plano con barra olímpica. Retracción escapular activa.",
    url_video: "rT7DgCr-3pg",
    musculos_principales: ["Pectoral mayor"],
    musculos_secundarios: ["Tríceps braquial", "Deltoides anterior"],
    creado_por: MOCK_PROFESOR_ID,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "e3333333-3333-4333-8333-333333333303",
    nombre: "Peso Muerto Convencional",
    comentario: "Barra pegada a las tibias y extensión de cadera potente.",
    url_video: "op9kVnSso6Q",
    musculos_principales: ["Isquiotibiales", "Glúteos", "Erectores espinales"],
    musculos_secundarios: ["Dorsal ancho", "Core"],
    creado_por: MOCK_PROFESOR_ID,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "e4444444-4444-4444-8444-444444444404",
    nombre: "Press Militar de Pie",
    comentario: "Press vertical con barra olímpica. Glúteos y core bloqueados.",
    url_video: "2yjwXTZQDDI",
    musculos_principales: ["Deltoides anterior", "Deltoides lateral"],
    musculos_secundarios: ["Tríceps", "Trapecio"],
    creado_por: MOCK_PROFESOR_ID,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "e5555555-5555-4555-8555-555555555505",
    nombre: "Dominadas Pronas",
    comentario: "Dominadas en barra fija con rango completo de movimiento.",
    url_video: "eGo4IYlbE5g",
    musculos_principales: ["Dorsal ancho", "Redondo mayor"],
    musculos_secundarios: ["Bíceps", "Core"],
    creado_por: MOCK_PROFESOR_ID,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
];

export const MOCK_PLANES: PlanEntrenamiento[] = [
  // Planes para Lucas Giménez (id: a1111111-...)
  {
    id: "p101-lucas-activo",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    nombre: "Hipertrofia Torso-Pierna (Ciclo Octubre 2026)",
    estado: "ACTIVO",
    comentarios: "Vigencia: 4 semanas. Enfocado en sobrecarga progresiva en básicos.",
    fecha_inicio: "2026-10-01T10:00:00Z",
    fecha_fin: "2026-10-31T23:59:59Z",
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "p102-lucas-hist-1",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    nombre: "Fuerza Base 5x5 y RPE Submáximo",
    estado: "INACTIVO",
    comentarios: "Completado con éxito. Se incrementó sentadilla en +10kg.",
    fecha_inicio: "2026-08-15T09:00:00Z",
    fecha_fin: "2026-09-30T18:00:00Z",
    created_at: "2026-08-15T09:00:00Z",
    updated_at: "2026-09-30T18:00:00Z",
  },
  {
    id: "p103-lucas-hist-2",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    nombre: "Acondicionamiento y Adaptación Anatómica",
    estado: "INACTIVO",
    comentarios: "Ciclo inicial de adaptación articular y volumen de trabajo.",
    fecha_inicio: "2026-06-01T08:30:00Z",
    fecha_fin: "2026-08-14T20:00:00Z",
    created_at: "2026-06-01T08:30:00Z",
    updated_at: "2026-08-14T20:00:00Z",
  },

  // Planes para Sofía Rossi
  {
    id: "p201-sofia-activo",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a2222222-2222-4222-8222-222222222202",
    nombre: "Fuerza y Potencia Tren Inferior",
    estado: "ACTIVO",
    comentarios: "Prioridad sentadilla profunda y peso muerto rumano.",
    fecha_inicio: "2026-09-20T11:00:00Z",
    fecha_fin: "2026-10-20T23:59:59Z",
    created_at: "2026-09-20T11:00:00Z",
    updated_at: "2026-09-20T11:00:00Z",
  },
  {
    id: "p202-sofia-hist-1",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a2222222-2222-4222-8222-222222222202",
    nombre: "Acondicionamiento Físico General",
    estado: "INACTIVO",
    comentarios: "Transición completa de técnica básica.",
    fecha_inicio: "2026-07-10T10:00:00Z",
    fecha_fin: "2026-09-19T22:00:00Z",
    created_at: "2026-07-10T10:00:00Z",
    updated_at: "2026-09-19T22:00:00Z",
  },

  // Planes para Mateo Fernández
  {
    id: "p301-mateo-activo",
    profesor_id: MOCK_PROFESOR_ID,
    alumno_id: "a3333333-3333-4333-8333-333333333303",
    nombre: "Powerbuilding 4 Días con Superseries Antagonistas",
    estado: "ACTIVO",
    comentarios: "Superseries de antagonistas en brazos y hombros.",
    fecha_inicio: "2026-09-15T14:00:00Z",
    fecha_fin: "2026-10-15T23:59:59Z",
    created_at: "2026-09-15T14:00:00Z",
    updated_at: "2026-09-15T14:00:00Z",
  },
];

export const MOCK_DIAS: DiaRutina[] = [
  {
    id: "d1-torso",
    plan_id: "p101-lucas-activo",
    nombre: "Día 1: Torso Pesado & Potencia",
    orden: 1,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "d2-pierna",
    plan_id: "p101-lucas-activo",
    nombre: "Día 2: Pierna Fuerza & Cadena Posterior",
    orden: 2,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
];

export const MOCK_EJERCICIOS_RUTINA: EjercicioEnRutina[] = [
  {
    id: "er-1",
    dia_id: "d1-torso",
    ejercicio_id: "e2222222-2222-4222-8222-222222222202", // Press Banca
    orden: 1,
    series: 4,
    repeticiones: "6-6-6-4",
    descanso_segundos: 180,
    rpe_objetivo: 8.5,
    notas: "Pausa en el pecho de 1 segundo.",
    es_superserie: false,
    grupo_superserie: null,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "er-2",
    dia_id: "d1-torso",
    ejercicio_id: "e4444444-4444-4444-8444-444444444404", // Press Militar
    orden: 2,
    series: 4,
    repeticiones: "8",
    descanso_segundos: 30,
    rpe_objetivo: 8.0,
    notas: "Superserie A1: Pasar a dominadas en 30s.",
    es_superserie: true,
    grupo_superserie: 1,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "er-3",
    dia_id: "d1-torso",
    ejercicio_id: "e5555555-5555-4555-8555-555555555505", // Dominadas
    orden: 3,
    series: 4,
    repeticiones: "8",
    descanso_segundos: 120,
    rpe_objetivo: 8.5,
    notas: "Superserie A2: Descanso de 120s al terminar.",
    es_superserie: true,
    grupo_superserie: 1,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "er-4",
    dia_id: "d2-pierna",
    ejercicio_id: "e1111111-1111-4111-8111-111111111101", // Sentadilla
    orden: 1,
    series: 4,
    repeticiones: "5x5",
    descanso_segundos: 180,
    rpe_objetivo: 8.0,
    notas: "Bajada controlada en 2 segundos.",
    es_superserie: false,
    grupo_superserie: null,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
  {
    id: "er-5",
    dia_id: "d2-pierna",
    ejercicio_id: "e3333333-3333-4333-8333-333333333303", // Peso Muerto
    orden: 2,
    series: 3,
    repeticiones: "5-3-1",
    descanso_segundos: 240,
    rpe_objetivo: 9.0,
    notas: "Dead stop entre cada repetición.",
    es_superserie: false,
    grupo_superserie: null,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  },
];

export const MOCK_HISTORIAL_CARGAS: Record<string, HistoricalLoadEntry[]> = {
  // Historial para Lucas Giménez
  "a1111111-1111-4111-8111-111111111101": [
    {
      sesion: {
        id: "ses-103",
        alumno_id: "a1111111-1111-4111-8111-111111111101",
        dia_id: "d1-torso",
        dia_sugerido_id: "d2-pierna",
        motivo_cambio_dia: "CANSANCIO_DEPORTE",
        fecha: "2026-10-15T18:30:00Z",
        duracion_minutos: 65,
        volumen_total_kg: 4950,
        created_at: "2026-10-15T18:30:00Z",
        updated_at: "2026-10-15T19:35:00Z",
      },
      series: [
        {
          id: "ser-1",
          sesion_id: "ses-103",
          ejercicio_id: "e2222222-2222-4222-8222-222222222202",
          ejercicioNombre: "Press de Banca Plano",
          numero_serie: 1,
          peso_kg: 92.5,
          reps_hechas: 6,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-15T18:40:00Z",
          updated_at: "2026-10-15T18:40:00Z",
        },
        {
          id: "ser-2",
          sesion_id: "ses-103",
          ejercicio_id: "e2222222-2222-4222-8222-222222222202",
          ejercicioNombre: "Press de Banca Plano",
          numero_serie: 2,
          peso_kg: 95.0,
          reps_hechas: 5,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-15T18:46:00Z",
          updated_at: "2026-10-15T18:46:00Z",
        },
        {
          id: "ser-3",
          sesion_id: "ses-103",
          ejercicio_id: "e4444444-4444-4444-8444-444444444404",
          ejercicioNombre: "Press Militar de Pie",
          numero_serie: 1,
          peso_kg: 60.0,
          reps_hechas: 8,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-15T18:55:00Z",
          updated_at: "2026-10-15T18:55:00Z",
        },
        {
          id: "ser-4",
          sesion_id: "ses-103",
          ejercicio_id: "e5555555-5555-4555-8555-555555555505",
          ejercicioNombre: "Dominadas Pronas",
          numero_serie: 1,
          peso_kg: 10.0,
          reps_hechas: 8,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-15T18:58:00Z",
          updated_at: "2026-10-15T18:58:00Z",
        },
      ],
    },
    {
      sesion: {
        id: "ses-102",
        alumno_id: "a1111111-1111-4111-8111-111111111101",
        dia_id: "d2-pierna",
        fecha: "2026-10-12T19:00:00Z",
        duracion_minutos: 70,
        volumen_total_kg: 6800,
        created_at: "2026-10-12T19:00:00Z",
        updated_at: "2026-10-12T20:10:00Z",
      },
      series: [
        {
          id: "ser-5",
          sesion_id: "ses-102",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 1,
          peso_kg: 130.0,
          reps_hechas: 5,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-12T19:15:00Z",
          updated_at: "2026-10-12T19:15:00Z",
        },
        {
          id: "ser-6",
          sesion_id: "ses-102",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 2,
          peso_kg: 135.0,
          reps_hechas: 5,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-12T19:22:00Z",
          updated_at: "2026-10-12T19:22:00Z",
        },
        {
          id: "ser-7",
          sesion_id: "ses-102",
          ejercicio_id: "e3333333-3333-4333-8333-333333333303",
          ejercicioNombre: "Peso Muerto Convencional",
          numero_serie: 1,
          peso_kg: 160.0,
          reps_hechas: 3,
          rpe_real: 9.0,
          completada: true,
          created_at: "2026-10-12T19:40:00Z",
          updated_at: "2026-10-12T19:40:00Z",
        },
      ],
    },
    {
      sesion: {
        id: "ses-101",
        alumno_id: "a1111111-1111-4111-8111-111111111101",
        dia_id: "d1-torso",
        fecha: "2026-10-08T18:00:00Z",
        duracion_minutos: 60,
        volumen_total_kg: 4600,
        created_at: "2026-10-08T18:00:00Z",
        updated_at: "2026-10-08T19:00:00Z",
      },
      series: [
        {
          id: "ser-8",
          sesion_id: "ses-101",
          ejercicio_id: "e2222222-2222-4222-8222-222222222202",
          ejercicioNombre: "Press de Banca Plano",
          numero_serie: 1,
          peso_kg: 90.0,
          reps_hechas: 6,
          rpe_real: 7.5,
          completada: true,
          created_at: "2026-10-08T18:15:00Z",
          updated_at: "2026-10-08T18:15:00Z",
        },
      ],
    },
  ],
  // Historial para Mateo Fernández
  "a3333333-3333-4333-8333-333333333303": [
    {
      sesion: {
        id: "ses-302",
        alumno_id: "a3333333-3333-4333-8333-333333333303",
        dia_id: "d-mateo-1",
        fecha: "2026-10-14T17:00:00Z",
        duracion_minutos: 65,
        volumen_total_kg: 5800,
        created_at: "2026-10-14T17:00:00Z",
        updated_at: "2026-10-14T18:05:00Z",
      },
      series: [
        {
          id: "ser-302-1",
          sesion_id: "ses-302",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 1,
          peso_kg: 125.0,
          reps_hechas: 5,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-14T17:15:00Z",
          updated_at: "2026-10-14T17:15:00Z",
        },
        {
          id: "ser-302-2",
          sesion_id: "ses-302",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 2,
          peso_kg: 125.0,
          reps_hechas: 5,
          rpe_real: 9.0,
          completada: true,
          created_at: "2026-10-14T17:22:00Z",
          updated_at: "2026-10-14T17:22:00Z",
        },
        {
          id: "ser-302-3",
          sesion_id: "ses-302",
          ejercicio_id: "e4444444-4444-4444-8444-444444444404",
          ejercicioNombre: "Press Militar de Pie",
          numero_serie: 1,
          peso_kg: 57.5,
          reps_hechas: 8,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-14T17:35:00Z",
          updated_at: "2026-10-14T17:35:00Z",
        },
      ],
    },
    {
      sesion: {
        id: "ses-301",
        alumno_id: "a3333333-3333-4333-8333-333333333303",
        dia_id: "d-mateo-1",
        fecha: "2026-10-07T17:00:00Z",
        duracion_minutos: 60,
        volumen_total_kg: 5200,
        created_at: "2026-10-07T17:00:00Z",
        updated_at: "2026-10-07T18:00:00Z",
      },
      series: [
        {
          id: "ser-301-1",
          sesion_id: "ses-301",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 1,
          peso_kg: 120.0,
          reps_hechas: 5,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-07T17:15:00Z",
          updated_at: "2026-10-07T17:15:00Z",
        },
        {
          id: "ser-301-2",
          sesion_id: "ses-301",
          ejercicio_id: "e1111111-1111-4111-8111-111111111101",
          ejercicioNombre: "Sentadilla Trasera",
          numero_serie: 2,
          peso_kg: 120.0,
          reps_hechas: 5,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-07T17:22:00Z",
          updated_at: "2026-10-07T17:22:00Z",
        },
        {
          id: "ser-301-3",
          sesion_id: "ses-301",
          ejercicio_id: "e4444444-4444-4444-8444-444444444404",
          ejercicioNombre: "Press Militar de Pie",
          numero_serie: 1,
          peso_kg: 55.0,
          reps_hechas: 8,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-07T17:35:00Z",
          updated_at: "2026-10-07T17:35:00Z",
        },
      ],
    },
  ],
  // Historial para Sofía Rossi
  "a2222222-2222-4222-8222-222222222202": [
    {
      sesion: {
        id: "ses-202",
        alumno_id: "a2222222-2222-4222-8222-222222222202",
        dia_id: "d-sofia-1",
        fecha: "2026-10-13T16:00:00Z",
        duracion_minutos: 55,
        volumen_total_kg: 4200,
        created_at: "2026-10-13T16:00:00Z",
        updated_at: "2026-10-13T16:55:00Z",
      },
      series: [
        {
          id: "ser-202-1",
          sesion_id: "ses-202",
          ejercicio_id: "e3333333-3333-4333-8333-333333333303",
          ejercicioNombre: "Peso Muerto Convencional",
          numero_serie: 1,
          peso_kg: 105.0,
          reps_hechas: 5,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-13T16:15:00Z",
          updated_at: "2026-10-13T16:15:00Z",
        },
        {
          id: "ser-202-2",
          sesion_id: "ses-202",
          ejercicio_id: "e3333333-3333-4333-8333-333333333303",
          ejercicioNombre: "Peso Muerto Convencional",
          numero_serie: 2,
          peso_kg: 110.0,
          reps_hechas: 3,
          rpe_real: 8.5,
          completada: true,
          created_at: "2026-10-13T16:25:00Z",
          updated_at: "2026-10-13T16:25:00Z",
        },
      ],
    },
    {
      sesion: {
        id: "ses-201",
        alumno_id: "a2222222-2222-4222-8222-222222222202",
        dia_id: "d-sofia-1",
        fecha: "2026-10-06T16:00:00Z",
        duracion_minutos: 50,
        volumen_total_kg: 3500,
        created_at: "2026-10-06T16:00:00Z",
        updated_at: "2026-10-06T16:50:00Z",
      },
      series: [
        {
          id: "ser-201-1",
          sesion_id: "ses-201",
          ejercicio_id: "e3333333-3333-4333-8333-333333333303",
          ejercicioNombre: "Peso Muerto Convencional",
          numero_serie: 1,
          peso_kg: 100.0,
          reps_hechas: 5,
          rpe_real: 8.0,
          completada: true,
          created_at: "2026-10-06T16:15:00Z",
          updated_at: "2026-10-06T16:15:00Z",
        },
      ],
    },
  ],
};

export const MOCK_ALUMNO_ACTIVIDADES: AlumnoActividad[] = [
  {
    id: "mock-act-lucas-rutinas",
    alumno_id: "a1111111-1111-4111-8111-111111111101",
    actividad: "RUTINAS",
    veces_por_semana: null,
    pase_libre: true,
    sin_dias_fijos: false,
    created_at: "2026-01-10T12:00:00Z",
    updated_at: "2026-01-10T12:00:00Z",
  },
  {
    id: "mock-act-sofia-funcional",
    alumno_id: "a2222222-2222-4222-8222-222222222202",
    actividad: "FUNCIONAL",
    veces_por_semana: null,
    pase_libre: true,
    sin_dias_fijos: false,
    created_at: "2026-02-14T10:00:00Z",
    updated_at: "2026-02-14T10:00:00Z",
  },
  {
    id: "mock-act-sofia-boxeo",
    alumno_id: "a2222222-2222-4222-8222-222222222202",
    actividad: "BOXEO",
    veces_por_semana: null,
    pase_libre: true,
    sin_dias_fijos: false,
    created_at: "2026-02-14T10:00:00Z",
    updated_at: "2026-02-14T10:00:00Z",
  },
  {
    id: "mock-act-mateo-boxeo",
    alumno_id: "a3333333-3333-4333-8333-333333333303",
    actividad: "BOXEO",
    veces_por_semana: 2,
    pase_libre: false,
    sin_dias_fijos: false,
    created_at: "2026-03-01T08:00:00Z",
    updated_at: "2026-03-01T08:00:00Z",
  },
  {
    id: "mock-act-valentina-funcional",
    alumno_id: "a4444444-4444-4444-8444-444444444404",
    actividad: "FUNCIONAL",
    veces_por_semana: 2,
    pase_libre: false,
    sin_dias_fijos: false,
    created_at: "2026-04-05T09:00:00Z",
    updated_at: "2026-04-05T09:00:00Z",
  },
];

/** 21 sesiones reales espaciadas en 2 meses (Sep-Nov 2026) con sobrecarga progresiva real para Lucas Giménez. */
export const LUCAS_2_MONTHS_HISTORIAL: HistoricalLoadEntry[] = [
  {
    "sesion": {
      "id": "ses-lucas-2m-1",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-11-04T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1735,
      "created_at": "2026-11-04T18:30:00Z",
      "updated_at": "2026-11-04T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-1-1",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e6666666-6666-4666-8666-666666666606",
        "numero_serie": 1,
        "peso_kg": 20,
        "reps_hechas": 10,
        "rpe_real": 7,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Landmine Press 45°"
      },
      {
        "id": "ser-lucas-1-2",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e6666666-6666-4666-8666-666666666606",
        "numero_serie": 2,
        "peso_kg": 22.5,
        "reps_hechas": 10,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Landmine Press 45°"
      },
      {
        "id": "ser-lucas-1-3",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e6666666-6666-4666-8666-666666666606",
        "numero_serie": 3,
        "peso_kg": 25,
        "reps_hechas": 10,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Landmine Press 45°"
      },
      {
        "id": "ser-lucas-1-4",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e5555555-5555-4555-8555-555555555505",
        "numero_serie": 1,
        "peso_kg": 15,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Dominadas Pronas (Lastre)"
      },
      {
        "id": "ser-lucas-1-5",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e5555555-5555-4555-8555-555555555505",
        "numero_serie": 2,
        "peso_kg": 15,
        "reps_hechas": 8,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Dominadas Pronas (Lastre)"
      },
      {
        "id": "ser-lucas-1-6",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 57.5,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      },
      {
        "id": "ser-lucas-1-7",
        "sesion_id": "ses-lucas-2m-1",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 2,
        "peso_kg": 60,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-11-04T18:30:00Z",
        "updated_at": "2026-11-04T18:30:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-2",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-11-02T19:00:00Z",
      "duracion_minutos": 70,
      "volumen_total_kg": 2510,
      "created_at": "2026-11-02T19:00:00Z",
      "updated_at": "2026-11-02T19:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-2-1",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-2-2",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 90,
        "reps_hechas": 5,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-2-3",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 92.5,
        "reps_hechas": 4,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-2-4",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 4,
        "peso_kg": 95,
        "reps_hechas": 4,
        "rpe_real": 9.5,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-2-5",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 55,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      },
      {
        "id": "ser-lucas-2-6",
        "sesion_id": "ses-lucas-2m-2",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 2,
        "peso_kg": 60,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-11-02T19:00:00Z",
        "updated_at": "2026-11-02T19:00:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-3",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-10-30T18:00:00Z",
      "duracion_minutos": 75,
      "volumen_total_kg": 3632.5,
      "created_at": "2026-10-30T18:00:00Z",
      "updated_at": "2026-10-30T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-3-1",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 105,
        "reps_hechas": 6,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-3-2",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 112.5,
        "reps_hechas": 5,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-3-3",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 117.5,
        "reps_hechas": 4,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-3-4",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 4,
        "peso_kg": 120,
        "reps_hechas": 4,
        "rpe_real": 9.5,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-3-5",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 100,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      },
      {
        "id": "ser-lucas-3-6",
        "sesion_id": "ses-lucas-2m-3",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 2,
        "peso_kg": 115,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-30T18:00:00Z",
        "updated_at": "2026-10-30T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-4",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-10-28T18:30:00Z",
      "duracion_minutos": 55,
      "volumen_total_kg": 1472.5,
      "created_at": "2026-10-28T18:30:00Z",
      "updated_at": "2026-10-28T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-4-1",
        "sesion_id": "ses-lucas-2m-4",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-28T18:30:00Z",
        "updated_at": "2026-10-28T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-4-2",
        "sesion_id": "ses-lucas-2m-4",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 92.5,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-28T18:30:00Z",
        "updated_at": "2026-10-28T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-4-3",
        "sesion_id": "ses-lucas-2m-4",
        "ejercicio_id": "e6666666-6666-4666-8666-666666666606",
        "numero_serie": 1,
        "peso_kg": 20,
        "reps_hechas": 10,
        "rpe_real": 7,
        "completada": true,
        "created_at": "2026-10-28T18:30:00Z",
        "updated_at": "2026-10-28T18:30:00Z",
        "ejercicioNombre": "Landmine Press 45°"
      },
      {
        "id": "ser-lucas-4-4",
        "sesion_id": "ses-lucas-2m-4",
        "ejercicio_id": "e6666666-6666-4666-8666-666666666606",
        "numero_serie": 2,
        "peso_kg": 20,
        "reps_hechas": 10,
        "rpe_real": 7,
        "completada": true,
        "created_at": "2026-10-28T18:30:00Z",
        "updated_at": "2026-10-28T18:30:00Z",
        "ejercicioNombre": "Landmine Press 45°"
      },
      {
        "id": "ser-lucas-4-5",
        "sesion_id": "ses-lucas-2m-4",
        "ejercicio_id": "e5555555-5555-4555-8555-555555555505",
        "numero_serie": 1,
        "peso_kg": 12.5,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-28T18:30:00Z",
        "updated_at": "2026-10-28T18:30:00Z",
        "ejercicioNombre": "Dominadas Pronas"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-5",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-10-25T18:00:00Z",
      "duracion_minutos": 65,
      "volumen_total_kg": 3245,
      "created_at": "2026-10-25T18:00:00Z",
      "updated_at": "2026-10-25T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-5-1",
        "sesion_id": "ses-lucas-2m-5",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 105,
        "reps_hechas": 6,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-25T18:00:00Z",
        "updated_at": "2026-10-25T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-5-2",
        "sesion_id": "ses-lucas-2m-5",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 110,
        "reps_hechas": 5,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-25T18:00:00Z",
        "updated_at": "2026-10-25T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-5-3",
        "sesion_id": "ses-lucas-2m-5",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 115,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-25T18:00:00Z",
        "updated_at": "2026-10-25T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-5-4",
        "sesion_id": "ses-lucas-2m-5",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 100,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-25T18:00:00Z",
        "updated_at": "2026-10-25T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      },
      {
        "id": "ser-lucas-5-5",
        "sesion_id": "ses-lucas-2m-5",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 2,
        "peso_kg": 115,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-25T18:00:00Z",
        "updated_at": "2026-10-25T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-6",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-10-22T19:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 2155,
      "created_at": "2026-10-22T19:00:00Z",
      "updated_at": "2026-10-22T19:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-6-1",
        "sesion_id": "ses-lucas-2m-6",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 82.5,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-22T19:00:00Z",
        "updated_at": "2026-10-22T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-6-2",
        "sesion_id": "ses-lucas-2m-6",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 87.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-22T19:00:00Z",
        "updated_at": "2026-10-22T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-6-3",
        "sesion_id": "ses-lucas-2m-6",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 90,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-22T19:00:00Z",
        "updated_at": "2026-10-22T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-6-4",
        "sesion_id": "ses-lucas-2m-6",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 55,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-22T19:00:00Z",
        "updated_at": "2026-10-22T19:00:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      },
      {
        "id": "ser-lucas-6-5",
        "sesion_id": "ses-lucas-2m-6",
        "ejercicio_id": "e5555555-5555-4555-8555-555555555505",
        "numero_serie": 1,
        "peso_kg": 10,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-22T19:00:00Z",
        "updated_at": "2026-10-22T19:00:00Z",
        "ejercicioNombre": "Dominadas Pronas"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-7",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-10-19T18:00:00Z",
      "duracion_minutos": 65,
      "volumen_total_kg": 2752.5,
      "created_at": "2026-10-19T18:00:00Z",
      "updated_at": "2026-10-19T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-7-1",
        "sesion_id": "ses-lucas-2m-7",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 100,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-19T18:00:00Z",
        "updated_at": "2026-10-19T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-7-2",
        "sesion_id": "ses-lucas-2m-7",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 105,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-19T18:00:00Z",
        "updated_at": "2026-10-19T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-7-3",
        "sesion_id": "ses-lucas-2m-7",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 112.5,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-19T18:00:00Z",
        "updated_at": "2026-10-19T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-7-4",
        "sesion_id": "ses-lucas-2m-7",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 95,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-19T18:00:00Z",
        "updated_at": "2026-10-19T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-8",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-10-15T18:30:00Z",
      "duracion_minutos": 65,
      "volumen_total_kg": 2167.5,
      "created_at": "2026-10-15T18:30:00Z",
      "updated_at": "2026-10-15T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-8-1",
        "sesion_id": "ses-lucas-2m-8",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 82.5,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-15T18:30:00Z",
        "updated_at": "2026-10-15T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-8-2",
        "sesion_id": "ses-lucas-2m-8",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 87.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-15T18:30:00Z",
        "updated_at": "2026-10-15T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-8-3",
        "sesion_id": "ses-lucas-2m-8",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 92.5,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-15T18:30:00Z",
        "updated_at": "2026-10-15T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-8-4",
        "sesion_id": "ses-lucas-2m-8",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 55,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-15T18:30:00Z",
        "updated_at": "2026-10-15T18:30:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      },
      {
        "id": "ser-lucas-8-5",
        "sesion_id": "ses-lucas-2m-8",
        "ejercicio_id": "e5555555-5555-4555-8555-555555555505",
        "numero_serie": 1,
        "peso_kg": 10,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-15T18:30:00Z",
        "updated_at": "2026-10-15T18:30:00Z",
        "ejercicioNombre": "Dominadas Pronas"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-9",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-10-12T18:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 2850,
      "created_at": "2026-10-12T18:00:00Z",
      "updated_at": "2026-10-12T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-9-1",
        "sesion_id": "ses-lucas-2m-9",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 100,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-12T18:00:00Z",
        "updated_at": "2026-10-12T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-9-2",
        "sesion_id": "ses-lucas-2m-9",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 105,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-12T18:00:00Z",
        "updated_at": "2026-10-12T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-9-3",
        "sesion_id": "ses-lucas-2m-9",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 110,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-12T18:00:00Z",
        "updated_at": "2026-10-12T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-9-4",
        "sesion_id": "ses-lucas-2m-9",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 95,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-12T18:00:00Z",
        "updated_at": "2026-10-12T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-10",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-10-09T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 2020,
      "created_at": "2026-10-09T18:30:00Z",
      "updated_at": "2026-10-09T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-10-1",
        "sesion_id": "ses-lucas-2m-10",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 80,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-09T18:30:00Z",
        "updated_at": "2026-10-09T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-10-2",
        "sesion_id": "ses-lucas-2m-10",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-09T18:30:00Z",
        "updated_at": "2026-10-09T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-10-3",
        "sesion_id": "ses-lucas-2m-10",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 90,
        "reps_hechas": 5,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-09T18:30:00Z",
        "updated_at": "2026-10-09T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-10-4",
        "sesion_id": "ses-lucas-2m-10",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 52.5,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-09T18:30:00Z",
        "updated_at": "2026-10-09T18:30:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-11",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-10-06T18:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 2740,
      "created_at": "2026-10-06T18:00:00Z",
      "updated_at": "2026-10-06T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-11-1",
        "sesion_id": "ses-lucas-2m-11",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 95,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-06T18:00:00Z",
        "updated_at": "2026-10-06T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-11-2",
        "sesion_id": "ses-lucas-2m-11",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 102.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-06T18:00:00Z",
        "updated_at": "2026-10-06T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-11-3",
        "sesion_id": "ses-lucas-2m-11",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 107.5,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-06T18:00:00Z",
        "updated_at": "2026-10-06T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-11-4",
        "sesion_id": "ses-lucas-2m-11",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 90,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-06T18:00:00Z",
        "updated_at": "2026-10-06T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-12",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-10-02T19:00:00Z",
      "duracion_minutos": 65,
      "volumen_total_kg": 2075,
      "created_at": "2026-10-02T19:00:00Z",
      "updated_at": "2026-10-02T19:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-12-1",
        "sesion_id": "ses-lucas-2m-12",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 80,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-10-02T19:00:00Z",
        "updated_at": "2026-10-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-12-2",
        "sesion_id": "ses-lucas-2m-12",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-02T19:00:00Z",
        "updated_at": "2026-10-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-12-3",
        "sesion_id": "ses-lucas-2m-12",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 87.5,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-10-02T19:00:00Z",
        "updated_at": "2026-10-02T19:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-12-4",
        "sesion_id": "ses-lucas-2m-12",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 50,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-10-02T19:00:00Z",
        "updated_at": "2026-10-02T19:00:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-13",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-09-29T18:00:00Z",
      "duracion_minutos": 65,
      "volumen_total_kg": 2710,
      "created_at": "2026-09-29T18:00:00Z",
      "updated_at": "2026-09-29T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-13-1",
        "sesion_id": "ses-lucas-2m-13",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 95,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-29T18:00:00Z",
        "updated_at": "2026-09-29T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-13-2",
        "sesion_id": "ses-lucas-2m-13",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 100,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-29T18:00:00Z",
        "updated_at": "2026-09-29T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-13-3",
        "sesion_id": "ses-lucas-2m-13",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 105,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-29T18:00:00Z",
        "updated_at": "2026-09-29T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-13-4",
        "sesion_id": "ses-lucas-2m-13",
        "ejercicio_id": "e3333333-3333-4333-8333-333333333303",
        "numero_serie": 1,
        "peso_kg": 90,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-29T18:00:00Z",
        "updated_at": "2026-09-29T18:00:00Z",
        "ejercicioNombre": "Peso Muerto Convencional"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-14",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-09-26T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 2025,
      "created_at": "2026-09-26T18:30:00Z",
      "updated_at": "2026-09-26T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-14-1",
        "sesion_id": "ses-lucas-2m-14",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 77.5,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-26T18:30:00Z",
        "updated_at": "2026-09-26T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-14-2",
        "sesion_id": "ses-lucas-2m-14",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 82.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-26T18:30:00Z",
        "updated_at": "2026-09-26T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-14-3",
        "sesion_id": "ses-lucas-2m-14",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-26T18:30:00Z",
        "updated_at": "2026-09-26T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-14-4",
        "sesion_id": "ses-lucas-2m-14",
        "ejercicio_id": "e4444444-4444-4444-8444-444444444404",
        "numero_serie": 1,
        "peso_kg": 50,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-26T18:30:00Z",
        "updated_at": "2026-09-26T18:30:00Z",
        "ejercicioNombre": "Press Militar de Pie"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-15",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-09-23T18:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1920,
      "created_at": "2026-09-23T18:00:00Z",
      "updated_at": "2026-09-23T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-15-1",
        "sesion_id": "ses-lucas-2m-15",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 90,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-23T18:00:00Z",
        "updated_at": "2026-09-23T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-15-2",
        "sesion_id": "ses-lucas-2m-15",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 97.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-23T18:00:00Z",
        "updated_at": "2026-09-23T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-15-3",
        "sesion_id": "ses-lucas-2m-15",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 102.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-23T18:00:00Z",
        "updated_at": "2026-09-23T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-16",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-09-20T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1750,
      "created_at": "2026-09-20T18:30:00Z",
      "updated_at": "2026-09-20T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-16-1",
        "sesion_id": "ses-lucas-2m-16",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 75,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-20T18:30:00Z",
        "updated_at": "2026-09-20T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-16-2",
        "sesion_id": "ses-lucas-2m-16",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 80,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-20T18:30:00Z",
        "updated_at": "2026-09-20T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-16-3",
        "sesion_id": "ses-lucas-2m-16",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 85,
        "reps_hechas": 6,
        "rpe_real": 8.5,
        "completada": true,
        "created_at": "2026-09-20T18:30:00Z",
        "updated_at": "2026-09-20T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-17",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-09-16T18:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1890,
      "created_at": "2026-09-16T18:00:00Z",
      "updated_at": "2026-09-16T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-17-1",
        "sesion_id": "ses-lucas-2m-17",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 90,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-16T18:00:00Z",
        "updated_at": "2026-09-16T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-17-2",
        "sesion_id": "ses-lucas-2m-17",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 95,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-16T18:00:00Z",
        "updated_at": "2026-09-16T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-17-3",
        "sesion_id": "ses-lucas-2m-17",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 100,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-16T18:00:00Z",
        "updated_at": "2026-09-16T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-18",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-09-13T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1715,
      "created_at": "2026-09-13T18:30:00Z",
      "updated_at": "2026-09-13T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-18-1",
        "sesion_id": "ses-lucas-2m-18",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 75,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-13T18:30:00Z",
        "updated_at": "2026-09-13T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-18-2",
        "sesion_id": "ses-lucas-2m-18",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 77.5,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-13T18:30:00Z",
        "updated_at": "2026-09-13T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-18-3",
        "sesion_id": "ses-lucas-2m-18",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 82.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-13T18:30:00Z",
        "updated_at": "2026-09-13T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-19",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d2-pierna",
      "fecha": "2026-09-09T18:00:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1970,
      "created_at": "2026-09-09T18:00:00Z",
      "updated_at": "2026-09-09T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-19-1",
        "sesion_id": "ses-lucas-2m-19",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 1,
        "peso_kg": 85,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-09T18:00:00Z",
        "updated_at": "2026-09-09T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-19-2",
        "sesion_id": "ses-lucas-2m-19",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 2,
        "peso_kg": 90,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-09T18:00:00Z",
        "updated_at": "2026-09-09T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      },
      {
        "id": "ser-lucas-19-3",
        "sesion_id": "ses-lucas-2m-19",
        "ejercicio_id": "e1111111-1111-4111-8111-111111111101",
        "numero_serie": 3,
        "peso_kg": 95,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-09T18:00:00Z",
        "updated_at": "2026-09-09T18:00:00Z",
        "ejercicioNombre": "Sentadilla Trasera"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-20",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-09-06T18:30:00Z",
      "duracion_minutos": 60,
      "volumen_total_kg": 1680,
      "created_at": "2026-09-06T18:30:00Z",
      "updated_at": "2026-09-06T18:30:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-20-1",
        "sesion_id": "ses-lucas-2m-20",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 72.5,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-06T18:30:00Z",
        "updated_at": "2026-09-06T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-20-2",
        "sesion_id": "ses-lucas-2m-20",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 77.5,
        "reps_hechas": 8,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-06T18:30:00Z",
        "updated_at": "2026-09-06T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-20-3",
        "sesion_id": "ses-lucas-2m-20",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 80,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-06T18:30:00Z",
        "updated_at": "2026-09-06T18:30:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  },
  {
    "sesion": {
      "id": "ses-lucas-2m-21",
      "alumno_id": "demo-alumno-01-lucas",
      "dia_id": "d1-torso",
      "fecha": "2026-09-04T18:00:00Z",
      "duracion_minutos": 55,
      "volumen_total_kg": 1625,
      "created_at": "2026-09-04T18:00:00Z",
      "updated_at": "2026-09-04T18:00:00Z"
    },
    "series": [
      {
        "id": "ser-lucas-21-1",
        "sesion_id": "ses-lucas-2m-21",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 1,
        "peso_kg": 70,
        "reps_hechas": 8,
        "rpe_real": 7,
        "completada": true,
        "created_at": "2026-09-04T18:00:00Z",
        "updated_at": "2026-09-04T18:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-21-2",
        "sesion_id": "ses-lucas-2m-21",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 2,
        "peso_kg": 75,
        "reps_hechas": 8,
        "rpe_real": 7.5,
        "completada": true,
        "created_at": "2026-09-04T18:00:00Z",
        "updated_at": "2026-09-04T18:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      },
      {
        "id": "ser-lucas-21-3",
        "sesion_id": "ses-lucas-2m-21",
        "ejercicio_id": "e2222222-2222-4222-8222-222222222202",
        "numero_serie": 3,
        "peso_kg": 77.5,
        "reps_hechas": 6,
        "rpe_real": 8,
        "completada": true,
        "created_at": "2026-09-04T18:00:00Z",
        "updated_at": "2026-09-04T18:00:00Z",
        "ejercicioNombre": "Press de Banca Plano"
      }
    ],
    "plan": {
      "id": "p101-lucas-activo",
      "nombre": "Hipertrofia & Fuerza Torso-Pierna v2"
    }
  }
];

MOCK_HISTORIAL_CARGAS["demo-alumno-01-lucas"] = LUCAS_2_MONTHS_HISTORIAL;
