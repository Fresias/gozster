// Tipos del store del alumno — partido de use-athlete-store.ts (GOZS-1128). API pública: "@/store/use-athlete-store".
import type { StoreApi } from "zustand";
import type { RecordSesionItem } from "@/components/athlete/cierre-dia-modal";
import type { MolestiaSesion, MomentoMolestia, ZonaArticular } from "@/lib/athlete/molestias";
import type { UltimaVezEjercicio } from "@/lib/historial-ejercicio";
import type { ConsentimientoDatosPendiente, ConsentimientoDatosVigente } from "@/lib/legal/consentimiento-datos";
import type { MiProgresoData } from "@/lib/mi-progreso";
import type { MarcasEjercicio, SerieCandidata } from "@/lib/record-ejercicio";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

export interface VersionesSyncAlumno {
  usuario: string;
  plan: string | null;
  sesiones: string | null;
  racha: string | null;
  /** OPT-01 (GOZS-1652): opcionales porque las versiones persistidas antes no los traen. */
  consentimiento?: string | null;
  dolor?: string | null;
}
import type { BloqueConsentimientoSync, BloqueDolorSync, BloqueSync } from "@/lib/athlete/sync-alumno";
import type { AlumnoCuestionarioInicial, MotivoCambioDia, NivelVistaAlumno } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

export interface ReportarMolestiaInput {
  ejercicioEnRutinaId: string;
  ejercicioId: string;
  numeroSerie?: number | null;
  zona: ZonaArticular;
  eva: number;
  sintomas?: string[];
  momento?: MomentoMolestia | null;
  notas?: string | null;
}

export type AthleteMembershipStatus = "ACTIVE" | "EXPIRED_PAYMENT_PENDING";
export type VideoEstadoSerie = "ninguno" | "telefono" | "subiendo" | "listo" | "error";

export interface LiveWorkoutSet {
  numero_serie: number;
  peso_kg: number;
  reps_hechas: number;
  rpe_real: number | null;
  completada: boolean;
  estimated1RM: number;
  completedAt?: string;
  set_type?: "W" | "N" | "F" | "D" | "WARMUP" | "NORMAL" | "FAILURE" | "DROPSET";
  pain_reported?: boolean;
  pain_notes?: string;
  video_url?: string | null;
  videoEstado?: VideoEstadoSerie;
  last_session_weight_kg?: number;
  last_session_reps?: number;
  atipica?: boolean;
}

export interface LiveWorkoutExercise {
  id: string;
  ejercicio_id?: string; // ejercicios_en_rutina.ejercicio_id: ejercicio canónico del catálogo
  codigo?: string | null; // GOZS-1391: código oficial de Biblioteca Maestra v1.2
  nombre: string;
  musculos_principales: string[];
  descanso_segundos: number;
  /** GOZS-1499: tope del rango de descanso ("60/90"); el temporizador usa `descanso_segundos` (el mínimo). */
  descanso_max_segundos?: number | null;
  rpe_objetivo: number | string;
  /** RPE explícito prescripto por el coach (null si quedó vacío; GH #794 evita descontar RIR con el fallback 8). */
  rpe_objetivo_prescripto?: number | string | null;
  repeticiones_objetivo: string;
  series: LiveWorkoutSet[];
  url_video?: string | null;
  url_video_2?: string | null; // GOZS-1391: segundo video demostrativo opcional (video_2)
  comentario?: string | null;
  notas?: string | null;
  tempo?: string;
  tempo_activo?: boolean;
  force_rpe_required?: boolean;
  es_superserie?: boolean;
  grupo_superserie?: number | null;
  tipo_serie?: "NORMAL" | "WARMUP" | "DROPSET";
  tipo_medicion?: "REPS" | "TIEMPO";
  tiempo_objetivo_segundos?: number | null;
  es_unilateral?: boolean;
  usa_barra?: boolean; // GOZS-873: public.ejercicios.usa_barra (barra libre cargable con discos)
  /** GOZS-1700: Core o Movilidad sin peso (`ejercicioSinKilos`): la serie se registra sin kilos. */
  sin_kilos?: boolean;
}

export interface LiveWorkoutSession {
  id: string;
  nombre_rutina: string;
  fecha: string;
  ejercicios: LiveWorkoutExercise[];
  studentName?: string;
  studentId?: string;
  dia_id?: string;
  dia_sugerido_id?: string | null;
  motivo_cambio_dia?: MotivoCambioDia | null;
  molestias?: MolestiaSesion[];
}

export interface RestTimerState {
  isActive: boolean;
  isPaused: boolean;
  secondsRemaining: number;
  totalSeconds: number;
  exerciseName: string;
  setNumber: number;
  /** Vencimiento absoluto (Date.now()) mientras corre; null en pausa/detenido. */
  endsAt?: number | null;
}

/**
 * Fuente única de verdad para visibilidad del panel de descanso (.a-restbar y .a-has-rest):
 * visible mientras corre/está pausado o en fase `done` (0:00 con totalSeconds > 0 tras tickTimer).
 * `stopTimer()`, `volverAlInicio()`, `seleccionarDia()` y `resetSessionToDefaults()` dejan totalSeconds = 0.
 */
export function esDescansoVisible(
  restTimer: Pick<RestTimerState, "isActive" | "secondsRemaining" | "totalSeconds">,
): boolean {
  return restTimer.isActive || (restTimer.secondsRemaining === 0 && restTimer.totalSeconds > 0);
}

export interface AthleteStoreState {
  membershipStatus: AthleteMembershipStatus;
  currentSession: LiveWorkoutSession;
  restTimer: RestTimerState;
  rpeValidationError: string | null;
  /** GOZS-1579: ejercicio cuyo intento de registro disparó `rpeValidationError` (el aviso solo se ve ahí). */
  rpeValidationExId: string | null;
  rpeReminderNotification: string | null;
  stopProtocolActive: boolean;
  molestiasPendientesFueraDeSesion: MolestiaSesion[];
  molestiaEnvioError: string | null;
  molestiasErrorRegistradoIds: string[];
  nivelVistaAlumno: NivelVistaAlumno;
  vistaElegidaPorAlumno: NivelVistaAlumno | null;
  vistaRecomendadaCoach: NivelVistaAlumno;
  cuestionarioInicial: AlumnoCuestionarioInicial | null;
  // Preferencias del onboarding de primera vez (GOZS-145 / GH #548).
  onboardingCompletado: boolean;
  onboardingCompletadoPendiente: boolean;
  // Consentimiento de datos personales y de salud — Ley 25.326 (GOZS-1118 / GH #856).
  consentimientoDatos: ConsentimientoDatosVigente | null;
  consentimientoDatosCargado: boolean;
  consentimientoDatosPendiente: ConsentimientoDatosPendiente | null;
  consentimientoModalAbierto: boolean;
  mostrarTimerDescanso: boolean;
  // Estado del Inicio Mis días (GOZS-147 + GOZS-149) y shell v7 (FE-02)
  diaActivoId: string | null;
  sessionStartedAt: number | null;
  ejercicioAbiertoId: string | null;
  cierreAbierto: boolean;
  cuestionarioAbierto: boolean;
  toastSesion: {
    mensaje: string;
    tipo: "ok" | "neutral" | "rec";
    irAHistorial?: boolean;
  } | null;
  diaElegidoHoyId: string | null;
  /** Día calendario AR ("YYYY-MM-DD") en que se eligió `diaElegidoHoyId`; expira al día siguiente. */
  diaElegidoFecha: string | null;
  diaSugeridoId: string | null;
  motivoCambioDia: MotivoCambioDia | null;
  sesionesCompletadas: Array<{
    id: string;
    dia_id: string;
    fecha: string;
    dia_sugerido_id?: string | null;
    motivo_cambio_dia?: MotivoCambioDia | null;
  }>;
  /** Fechas reales de `registro_sesiones` hidratadas desde Supabase para racha multi-dispositivo. */
  fechasSesionesServidor: string[];
  /** Cantidad de logros permanentes Llama Diamante (`logros_racha`, fallback 0). */
  diamantesRacha: number;
  /** Ciclos ya registrados/encolados localmente para evitar reenvíos duplicados. */
  ciclosLogroRegistrados: number[];
  // "La última vez" por ejercicio_id (GOZS-159). null = sin historial; undefined = todavía no consultado.
  ultimaVez: Record<string, UltimaVezEjercicio | null>;
  cargandoUltimaVez: boolean;
  // Marcas históricas por ejercicio_id para decidir récords offline (GOZS-161). null = sin historial.
  marcas: Record<string, MarcasEjercicio | null>;
  // Récords registrados en la sesión activa (se conservan entre EjercicioActivo, RutinaDelDia y CierreDiaModal).
  seriesRecordIds: string[];
  sessionPRs: RecordSesionItem[];
  // "Mi progreso" (GOZS-162). null = todavía sin descargar; se persiste para verse offline.
  miProgreso: MiProgresoData | null;
  miProgresoFecha: string | null; // ISO de la última descarga
  /** OPT-13: versión de `mi_progreso_alumno` de lo persistido (se manda para recibir `sinCambios`). */
  miProgresoVersion: string | null;
  /** OPT-13: la cola envió escrituras propias desde la última descarga de «Mi progreso». */
  miProgresoDesactualizado: boolean;
  cargandoMiProgreso: boolean;
  /** Efímero (no se persiste): fallo online al descargar «Mi progreso» (G12). */
  miProgresoError: string | null;
  pasoIncrementoPeso: number;
  colapsarRutina: boolean;
  historialSesiones: HistoricalLoadEntry[];
  /** OPT-13: versión de sesiones de sync_alumno con la que se cargó la primera página (null = desconocida). */
  historialVersion: string | null;
  /** OPT-13: la cola envió escrituras propias desde la última carga del historial. */
  historialDesactualizado: boolean;
  /** OPT-13: hay sesiones más viejas para "ver más". */
  historialHayMas: boolean;
  cargandoHistorial: boolean;
  /** Efímero (no se persiste): fallo online al descargar el historial (G12). */
  historialError: string | null;
  /** Efímero (no se persiste): sesión que se está subiendo al finalizar entrenamiento. */
  syncingSessionId: string | null;
  // Nombre preferido (BE-01 / D-53). nombrePreferidoPendiente === undefined => sin pendiente.
  nombrePreferido: string | null;
  nombrePreferidoPendiente: string | null | undefined;

  // Actions
  guardarNombrePreferido: (
    nombre: string | null,
  ) => Promise<{ success: boolean; offline?: boolean; error?: string }>;
  sincronizarNombrePreferidoPendiente: () => Promise<boolean>;
  cargarUltimaVez: () => Promise<void>;
  // Descarga y agrega "Mi progreso" del alumno (§4.3); offline mantiene lo persistido.
  cargarMiProgreso: (opts?: { forceRefresh?: boolean }) => Promise<void>;
  cargarHistorialSesiones: (opts?: { forzar?: boolean }) => Promise<void>;
  cargarMasHistorial: () => Promise<void>;
  actualizarSerieHistorial: (
    sesionId: string,
    serieId: string,
    pesoKg: number,
    repsHechas: number,
    atipica?: boolean,
  ) => Promise<void>;
  // Suma una serie recién registrada a las marcas en memoria (§3.3), para no repetir el récord.
  registrarSerieEnMarcas: (ejercicioId: string, serie: SerieCandidata) => void;
  registrarRecordSesion: (serieKey: string, pr: RecordSesionItem) => void;
  empezarDia: (diaId: string) => void;
  volverAlInicio: () => void;
  setEjercicioAbiertoId: (ejercicioId: string | null) => void;
  setCierreAbierto: (abierto: boolean) => void;
  setCuestionarioAbierto: (abierto: boolean) => void;
  setToastSesion: (
    toast: { mensaje: string; tipo: "ok" | "neutral" | "rec"; irAHistorial?: boolean } | null,
  ) => void;
  consumirNavegacionHistorialToast: () => void;
  elegirOtroDia: (
    diaId: string,
    motivo?: MotivoCambioDia | null,
    diaSugeridoId?: string | null,
  ) => void;
  deshacerCambioDia: () => void;
  marcarDiaCompletado: (
    diaId: string,
    opts?: {
      omitirRecargaProgreso?: boolean;
      /** GH #808: cierre automático con la última serie como fin y `cierre_automatico = true`. */
      cierreAutomatico?: { finalizadaAt: string; duracionMinutos: number };
    },
  ) => void;
  /**
   * GH #808: cierra automáticamente la sesión local si está `PARA_CERRAR` (≥ 3 h sin series)
   * o, con `planActivoDiaIds`, si quedó `EN_CURSO` en un día que ya no está en el plan activo.
   * Devuelve `true` si cerró la sesión.
   */
  cerrarSesionPendienteSiCorresponde: (opts?: { planActivoDiaIds?: readonly string[] }) => boolean;
  setMembershipStatus: (status: AthleteMembershipStatus) => void;
  setPasoIncrementoPeso: (paso: number) => void;
  setColapsarRutina: (colapsar: boolean) => void;
  deleteCompletedSet: (exerciseId: string, setNumber: number) => void;
  setStopProtocolActive: (active: boolean) => void;
  setNivelVistaAlumno: (nivel: NivelVistaAlumno) => void;
  usarVistaRecomendada: () => void;
  setOnboardingCompletado: (completado: boolean) => void;
  completarOnboarding: () => Promise<{ success: boolean; offline?: boolean; error?: string }>;
  sincronizarOnboardingPendiente: () => Promise<boolean>;
  setConsentimientoModalAbierto: (abierto: boolean) => void;
  cargarConsentimientoDatos: (userId?: string | null) => Promise<void>;
  /** OPT-01 (GOZS-1652): aplica el bloque `consentimiento` de `sync_alumno` sin pisar uno pendiente. */
  aplicarBloqueConsentimiento: (bloque: BloqueSync<BloqueConsentimientoSync>) => void;
  aceptarConsentimientoDatos: (opciones: {
    aceptaTratamiento: boolean;
    aceptaDatosSalud: boolean;
    version?: string;
    aceptadoAt?: string;
  }) => Promise<{ success: boolean; offline?: boolean; error?: string }>;
  sincronizarConsentimientoPendiente: () => Promise<boolean>;
  setMostrarTimerDescanso: (mostrar: boolean) => void;
  setCuestionarioInicial: (data: AlumnoCuestionarioInicial | null) => void;
  saveCuestionarioInicial: (
    data: Partial<AlumnoCuestionarioInicial>,
  ) => Promise<{ success: boolean; error?: string }>;
  clearRpeValidationError: () => void;
  clearRpeReminderNotification: () => void;
  updateSetField: (
    exerciseId: string,
    setNumber: number,
    field: "peso_kg" | "reps_hechas" | "rpe_real",
    value: number | null,
  ) => void;
  updateSetType: (
    exerciseId: string,
    setNumber: number,
    type: "W" | "N" | "F" | "D",
  ) => void;
  updateExerciseTipoSerie: (
    exerciseId: string,
    tipo_serie: "NORMAL" | "WARMUP" | "DROPSET",
  ) => void;
  reportPainForSet: (
    exerciseId: string,
    setNumber: number,
    notes: string,
  ) => void;
  reportarMolestia: (datos: ReportarMolestiaInput) => Promise<MolestiaSesion>;
  flushMolestiasPendientes: () => Promise<void>;
  cargarMolestiasDeSesion: (sesionId?: string) => Promise<void>;
  /**
   * OPT-01 (GOZS-1652): aplica el bloque `dolor` de `sync_alumno` si es de la sesión actual, con la
   * misma fusión que `cargarMolestiasDeSesion` (las locales pendientes mandan). Devuelve si lo aplicó.
   */
  aplicarBloqueDolor: (bloque: BloqueSync<BloqueDolorSync>) => boolean;
  adjuntarVideoASerie: (
    ejercicioEnRutinaId: string,
    numeroSerie: number,
    origen: { tipo: "enlace"; url: string } | { tipo: "archivo"; file: File },
  ) => Promise<"ok" | "invalido" | "muy-pesado" | "muy-largo" | "formato">;
  quitarVideoDeSerie: (ejercicioEnRutinaId: string, numeroSerie: number) => void;
  reintentarVideoDeSerie: (ejercicioEnRutinaId: string, numeroSerie: number) => Promise<void>;
  sincronizarVideosPendientes: (alumnoId?: string) => Promise<void>;
  attachVideoForSet: (
    exerciseId: string,
    setNumber: number,
    videoUrl: string,
  ) => void;
  applyWarmupSetsToExercise: (
    exerciseId: string,
    warmupSets: Array<{ peso_kg: number; reps: number; setNumber: number }>,
  ) => void;
  registerWarmupSet: (
    exerciseId: string,
    warmup: { peso_kg: number; reps: number; rpe_real?: number },
  ) => void;
  completeSet: (exerciseId: string, setNumber: number, atipica?: boolean) => void;
  uncompleteSet: (exerciseId: string, setNumber: number) => void;
  editCompletedSet: (
    exerciseId: string,
    setNumber: number,
    pesoKg: number,
    reps: number,
    atipica?: boolean,
  ) => void;
  syncSessionToSupabase: () => Promise<{ success: boolean; error?: string }>;

  // Timer Actions
  startRestTimer: (seconds: number, exerciseName: string, setNumber: number) => void;
  tickTimer: () => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
  stopTimer: () => void;
  addTimerSeconds: (seconds: number) => void;

  // Session & Routine Loaders
  planAlumno: LiveSupabaseDataset | null;
  /**
   * GOZS-1442: versión de cada bloque de `sync_alumno` que el store tiene aplicado, con el usuario
   * dueño. Se persiste junto a los datos (store con clave por usuario).
   */
  versionesSync: VersionesSyncAlumno | null;
  cargandoPlan: boolean;
  errorPlan: boolean;
  errorPlanSinSenal: boolean;
  /** `forzar` (GOZS-1443): ignora el cooldown y pide `sync_alumno` sin reusar la respuesta reciente. */
  cargarPlanAlumno: (opts?: { cooldownMs?: number; forzar?: boolean }) => Promise<void>;
  /**
   * GOZS-1443: Realtime avisó que el plan cambió. Sin sesión en curso resincroniza ya; con una sesión
   * en curso lo deja pendiente y se aplica en la próxima carga del plan después de terminarla.
   */
  atenderSenalPlan: () => Promise<void>;
  setSession: (session: LiveWorkoutSession) => void;
  loadStudentSession: (
    studentId?: string,
    diaId?: string,
    motivo?: MotivoCambioDia | null,
    diaSugeridoId?: string | null,
  ) => boolean;
  resetSessionToDefaults: () => void;
  repararSesionesNoUuid: () => void;
  cargarLogrosRacha: (alumnoId?: string) => Promise<void>;
  verificarYRegistrarLogroDiamante: (semanas: number, alumnoId?: string) => Promise<void>;
}

export type AthleteSet = StoreApi<AthleteStoreState>["setState"];
export type AthleteGet = StoreApi<AthleteStoreState>["getState"];
