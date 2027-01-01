import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { LiveSupabaseDataset, SesionFechaResumen } from "@/services/alumnos-service";
import type {
  AlumnoActividad,
  Clase,
  Contratacion,
  Json,
  MotivoCambioDia,
  PlanMembresia,
  RegistroSerie,
  Reserva,
} from "@/types/database.types";

/**
 * GOZS-1442 (T-12, ADR-006): apertura de la Athlete App en 1 viaje a `rpc/sync_alumno`.
 *
 * El cliente manda la versión que guardó de cada bloque y el servidor devuelve el bloque entero solo
 * si cambió. Cada store aporta sus versiones (con el usuario dueño) y aplica los bloques que le tocan:
 * el plan, las sesiones y la racha el del alumno; las clases el de clases. Las llamadas que llegan
 * mientras hay una en curso (o recién terminada) del mismo usuario comparten la respuesta.
 */

export type NombreBloqueSync =
  | "plan"
  | "sesiones"
  | "clases"
  | "racha"
  | "consentimiento"
  | "dolor"
  | "chat"
  | "diasEntreno";

/**
 * OPT-01 (GOZS-1652): bloques que solo vuelven si el cliente pide su clave (un `null` también la pide).
 * Los cuatro de siempre se piden siempre.
 */
const BLOQUES_OPCIONALES = new Set<string>(["consentimiento", "dolor", "chat", "diasEntreno"]);

export type BloqueSync<T> = { version: string; sinCambios: true } | ({ version: string; sinCambios?: undefined } & T);

export type BloquePlanSync = Pick<LiveSupabaseDataset, "alumnos" | "planes" | "dias" | "ejerciciosEnRutina" | "ejercicios">;

export interface FilaSesionEnCursoSync {
  id: string;
  dia_id: string | null;
  dia_sugerido_id: string | null;
  motivo_cambio_dia: MotivoCambioDia | null;
  fecha: string;
  registro_series: RegistroSerie[] | null;
}

export interface BloqueSesionesSync {
  recientes: SesionFechaResumen[];
  enCurso: FilaSesionEnCursoSync[];
}

export interface BloqueClasesSync {
  resumen: {
    usadas_semana?: number | null;
    limite_semanal?: number | null;
    racha_semanas?: number | null;
    asistencias?: Json;
  } | null;
  clases: Clase[];
  reservas: Reserva[];
  contrataciones: Contratacion[];
  actividades: AlumnoActividad[];
  planesMembresia: PlanMembresia[];
}

export interface BloqueRachaSync {
  diamantes: number;
}

/** OPT-01: la fila vigente de `consentimientos_datos` del texto legal pedido, o null. */
export interface BloqueConsentimientoSync {
  vigente: {
    version: string;
    acepta_tratamiento: boolean;
    acepta_datos_salud: boolean;
    aceptado_at: string;
    revocado_at: string | null;
  } | null;
}

/** OPT-01: molestias (`alumno_historial_dolor`) de la sesión pedida, con las columnas de la lectura de siempre. */
export interface FilaDolorSync {
  id: string;
  sesion_id: string | null;
  ejercicio_en_rutina_id: string | null;
  ejercicio_id: string;
  numero_serie: number | null;
  zona_articular: string;
  eva: number | null;
  sintomas_alarma: string[] | null;
  momento_aparicion: string | null;
  notas_alumno: string | null;
  created_at: string;
}

export interface BloqueDolorSync {
  sesionId: string;
  filas: FilaDolorSync[];
}

export interface MensajeChatSync {
  id: string;
  conversacion_id: string;
  remitente_id: string;
  contenido: string;
  leido: boolean | null;
  requiere_lectura_inicio: boolean | null;
  created_at: string;
}

/** OPT-01: la conversación del alumno, sus últimos 5 mensajes y los no leídos de otro remitente. */
export interface BloqueChatSync {
  conversacion: {
    id: string;
    alumno_id: string;
    responsable_id: string | null;
    estado: string | null;
    created_at: string;
    updated_at: string;
  } | null;
  mensajes: MensajeChatSync[];
  noLeidos: number;
}

/** Días del alumno: los días (ISO 1-7) y la hora («HH:MM», del gimnasio) que eligió, o null si no eligió. */
export interface BloqueDiasEntrenoSync {
  elegidos: { dias: number[]; hora: string } | null;
}

export interface RespuestaSyncAlumno {
  plan?: BloqueSync<BloquePlanSync>;
  sesiones?: BloqueSync<BloqueSesionesSync>;
  clases?: BloqueSync<BloqueClasesSync>;
  racha?: BloqueSync<BloqueRachaSync>;
  consentimiento?: BloqueSync<BloqueConsentimientoSync>;
  dolor?: BloqueSync<BloqueDolorSync>;
  chat?: BloqueSync<BloqueChatSync>;
  diasEntreno?: BloqueSync<BloqueDiasEntrenoSync>;
}

export type ResultadoSyncAlumno = { ok: true; datos: RespuestaSyncAlumno } | { ok: false; noDesplegada: boolean };

export interface AporteVersionesSync {
  versiones: Partial<Record<NombreBloqueSync, string | null>>;
  rango?: { desde: string; hasta: string };
  /** OPT-01: parámetros de un bloque (`consentimientoTexto`, `dolorSesionId`). */
  parametros?: Record<string, string>;
}

/** Errores de "la RPC no existe todavía": se usan las lecturas de siempre (como GOZS-1407). */
export const CODIGOS_NO_DESPLEGADA = new Set(["PGRST202", "42883"]);

/** Ventana en la que otra carga de la misma apertura reutiliza la respuesta en vez de pedirla de nuevo. */
export const SYNC_ALUMNO_REUSO_MS = 2_000;

const proveedores = new Map<string, (userId: string) => AporteVersionesSync>();

/**
 * Cada store registra cómo aportar sus versiones. Recibe el usuario que sincroniza y solo devuelve
 * versiones que guardó para ese mismo usuario: en un teléfono compartido, el segundo alumno nunca
 * manda las versiones del primero (recibiría `sinCambios` sobre datos ajenos).
 */
export function registrarProveedorVersionesSync(id: string, proveedor: (userId: string) => AporteVersionesSync): void {
  proveedores.set(id, proveedor);
}

function armarVersiones(userId: string): Record<string, unknown> {
  const versiones: Record<string, unknown> = { plan: null, sesiones: null, clases: null, racha: null };
  for (const proveedor of proveedores.values()) {
    try {
      const aporte = proveedor(userId);
      for (const [bloque, version] of Object.entries(aporte.versiones)) {
        if (typeof version === "string" && version.length > 0) versiones[bloque] = version;
        else if (BLOQUES_OPCIONALES.has(bloque) && !(bloque in versiones)) versiones[bloque] = null;
      }
      if (aporte.rango) versiones.rango = aporte.rango;
      if (aporte.parametros) Object.assign(versiones, aporte.parametros);
    } catch {
      // Un proveedor roto solo pierde su versión: el bloque vuelve completo.
    }
  }
  return versiones;
}

let ultima: { userId: string; promesa: Promise<ResultadoSyncAlumno>; terminadaMs: number | null } | null = null;

/** Olvida la respuesta compartida (logout, cambio de usuario y tests). */
export function resetSyncAlumno(): void {
  ultima = null;
}

/**
 * Pide `sync_alumno` para `userId`. Con `reusar` (por defecto), comparte la llamada en curso o la que
 * terminó hace menos de `SYNC_ALUMNO_REUSO_MS` del mismo usuario; `reusar: false` pide de nuevo (p. ej.
 * después de reservar). Nunca rechaza: un fallo vuelve como `{ ok: false }` y el llamador usa sus lecturas.
 */
export function sincronizarAlumno(userId: string, opciones: { reusar?: boolean } = {}): Promise<ResultadoSyncAlumno> {
  const reusar = opciones.reusar !== false;
  if (
    reusar &&
    ultima &&
    ultima.userId === userId &&
    (ultima.terminadaMs === null || Date.now() - ultima.terminadaMs < SYNC_ALUMNO_REUSO_MS)
  ) {
    return ultima.promesa;
  }

  const promesa = (async (): Promise<ResultadoSyncAlumno> => {
    try {
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      if (typeof supabase?.rpc !== "function") return { ok: false, noDesplegada: false };
      const res = await supabase.rpc("sync_alumno", { p_versiones: armarVersiones(userId) as Json });
      if (!res || res.error) {
        const codigo = (res?.error as { code?: string } | null | undefined)?.code;
        return { ok: false, noDesplegada: typeof codigo === "string" && CODIGOS_NO_DESPLEGADA.has(codigo) };
      }
      const datos = res.data;
      if (!datos || typeof datos !== "object" || Array.isArray(datos)) return { ok: false, noDesplegada: false };
      return { ok: true, datos: datos as RespuestaSyncAlumno };
    } catch {
      return { ok: false, noDesplegada: false };
    }
  })();

  const registro = { userId, promesa, terminadaMs: null as number | null };
  ultima = registro;
  void promesa.then((r) => {
    if (ultima !== registro) return;
    // Un fallo no se reutiliza: la próxima carga lo vuelve a intentar.
    if (r.ok) registro.terminadaMs = Date.now();
    else ultima = null;
  });
  return promesa;
}

/** Un bloque utilizable: tiene versión y, si cambió, los campos que el llamador necesita. */
export function bloqueValido<T>(
  bloque: BloqueSync<T> | undefined,
  campos: readonly (keyof T)[],
): bloque is BloqueSync<T> {
  if (!bloque || typeof bloque !== "object" || typeof bloque.version !== "string") return false;
  if (bloque.sinCambios === true) return true;
  return campos.every((c) => (bloque as Record<string, unknown>)[c as string] !== undefined);
}
