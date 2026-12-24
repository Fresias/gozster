import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { getStorageUser, userScopedStorage } from "@/lib/user-storage";
import { registerScopedStore } from "@/lib/session-store-registry";
import { registrarChatStore } from "@/store/chat-store-registro";
import { obtenerSupabase, supabaseSiCargado, type ClienteSupabase } from "@/lib/supabase/perezoso";
import { programarRealtimeResync } from "@/lib/realtime-lazy";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import type { EstadoConversacion, Json } from "@/types/database.types";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { registrarProveedorVersionesSync, type BloqueChatSync, type BloqueSync } from "@/lib/athlete/sync-alumno";
import { mensajeDeError } from "@/lib/mensaje-error";

export interface ChatSender {
  id: string;
  nombre: string;
  rol: "ENTRENADOR" | "ALUMNO" | "ADMIN";
  avatarUrl?: string | null;
  esStaff: boolean;
}

export interface ChatMessage {
  id: string;
  conversacion_id: string;
  remitente_id: string;
  remitente_nombre: string;
  remitente_rol: "ENTRENADOR" | "ALUMNO" | "ADMIN";
  remitente_avatar?: string | null;
  contenido: string;
  leido: boolean;
  requiere_lectura_inicio?: boolean;
  created_at: string;
  hora: string;
  es_staff: boolean;
  estado_envio?: "enviado" | "pendiente" | "error";
}

export interface ChatConversation {
  id: string;
  alumno_id: string;
  alumno_nombre: string;
  created_at: string;
  updated_at: string;
  mensajes: ChatMessage[];
  unreadCount: number;
  responsable_id?: string | null;
  responsable_nombre?: string | null;
  estado?: EstadoConversacion;
  /**
   * GOZS-1256: false si solo se bajó el resumen (último mensaje); al abrir la conversación se
   * pide la primera página. undefined = datos previos (demo o caché anterior).
   */
  mensajesCargados?: boolean;
  /** Quedan mensajes más viejos sin bajar (paginación hacia atrás). */
  hayMasMensajes?: boolean;
  /** No leídos por el staff que están fuera de los mensajes bajados. */
  noLeidosSinCargar?: number;
  /**
   * GOZS-1439: mensaje más viejo de la página contigua bajada (keyset de «anteriores»). Los no
   * leídos viejos que se suman fuera de la página no mueven el cursor.
   */
  cursorAnteriores?: { created_at: string; id: string } | null;
}

/** Mensajes por página al abrir una conversación en Studio (GOZS-1256). */
export const MENSAJES_POR_PAGINA = 50;

const MENSAJE_COLUMNAS =
  "id, conversacion_id, remitente_id, contenido, leido, requiere_lectura_inicio, created_at";

interface MensajeFila {
  id: string;
  conversacion_id: string;
  remitente_id: string;
  contenido: string;
  leido: boolean | null;
  requiere_lectura_inicio: boolean | null;
  created_at: string;
}

/** Fila de `conversaciones` del alumno con su página de mensajes y los no leídos fuera de ella. */
interface FilaConversacionAlumno {
  id: string;
  alumno_id: string;
  responsable_id: string | null;
  estado: string | null;
  created_at: string;
  updated_at: string;
  mensajes?: MensajeFila[] | null;
  no_leidos?: MensajeFila[] | null;
}

/** GOZS-1659 (OPT-04): conversaciones por página de la bandeja de Studio (`bandeja_chat`). */
export const BANDEJA_POR_PAGINA = 30;

export interface CursorBandeja {
  con_no_leidos: boolean;
  updated_at: string;
  id: string;
}

/** Fila de staff (bloque `staff` de `sync_studio`, `staff_baja` de la bandeja o la ruta de respaldo). */
interface FilaStaff {
  id: string;
  nombre_completo?: string | null;
  rol?: string | null;
}

interface FilaBandeja {
  id: string;
  alumno_id: string;
  responsable_id: string | null;
  estado: string | null;
  created_at: string;
  updated_at: string;
  ultimo_mensaje_id: string | null;
  ultimo_remitente_id: string | null;
  ultimo_contenido: string | null;
  ultimo_truncado?: boolean | null;
  ultimo_leido: boolean | null;
  ultimo_requiere_lectura_inicio: boolean | null;
  ultimo_created_at: string | null;
  no_leidos: number | null;
}

/** Respuesta de `bandeja_chat`: página completa o `{ version, sin_cambios: true }`. */
interface RespuestaBandeja {
  version?: string;
  sin_cambios?: boolean;
  total?: number;
  no_leidos_total?: number;
  siguiente?: CursorBandeja | null;
  conversaciones?: FilaBandeja[];
  staff_baja?: FilaStaff[];
}

const senderDeStaff = (p: FilaStaff): ChatSender => ({
  id: p.id,
  nombre: p.nombre_completo || "Entrenador",
  rol: p.rol === "ADMIN" ? "ADMIN" : "ENTRENADOR",
  esStaff: true,
});

/**
 * GOZS-1659 (OPT-04): staff y usuario que `sync_studio` ya dejó en memoria (bloque `staff`). Se lee
 * por el registro global del store de hidratación para no sumar Studio al bundle del alumno.
 */
function staffDelArranqueStudio(): { staff: FilaStaff[]; userId: string | null } | null {
  const store = (globalThis as Record<string, unknown>).__restoDatasetStudioStore as
    | { getState?: () => { resto?: { entrenadoresStaff?: FilaStaff[]; currentUserId?: string | null } | null } }
    | undefined;
  const resto = typeof store?.getState === "function" ? store.getState().resto : null;
  const staff = resto?.entrenadoresStaff;
  if (!Array.isArray(staff) || staff.length === 0) return null;
  return { staff, userId: resto?.currentUserId ?? null };
}

/** Mensaje más viejo de una página (por `created_at`, `id`), o null si viene vacía. */
const masViejoDe = (filas: Array<Pick<MensajeFila, "id" | "created_at">>): { created_at: string; id: string } | null =>
  filas.reduce<{ created_at: string; id: string } | null>(
    (min, m) =>
      !min || m.created_at < min.created_at || (m.created_at === min.created_at && m.id < min.id)
        ? { created_at: m.created_at, id: m.id }
        : min,
    null,
  );

const noLeidosStaff = (msgs: ChatMessage[]): number =>
  msgs.filter((m) => !m.leido && !m.es_staff).length;

/** No leídos del staff: los bajados más los que quedaron fuera de la página. */
const contarNoLeidos = (conv: Pick<ChatConversation, "noLeidosSinCargar">, msgs: ChatMessage[]): number =>
  (conv.noLeidosSinCargar ?? 0) + noLeidosStaff(msgs);

export const STAFF_COACH_PRINCIPAL: ChatSender = {
  id: "00000000-0000-4000-8000-000000000001",
  nombre: "Coach Principal",
  rol: "ENTRENADOR",
  esStaff: true,
};

export const STAFF_COACH_FELIX: ChatSender = {
  id: "00000000-0000-4000-8000-000000000002",
  nombre: "Félix",
  rol: "ENTRENADOR",
  esStaff: true,
};

export const AVAILABLE_COACH_SENDERS: ChatSender[] = [
  STAFF_COACH_PRINCIPAL,
  STAFF_COACH_FELIX,
];

export const DEFAULT_ATHLETE_SENDER: ChatSender = {
  id: "a1111111-1111-4111-8111-111111111101",
  nombre: "Lucas Giménez",
  rol: "ALUMNO",
  esStaff: false,
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (val?: string | null): boolean =>
  typeof val === "string" && UUID_REGEX.test(val);

const formatHora = (isoDate: string): string => {
  const parsedDate = new Date(isoDate);
  if (Number.isNaN(parsedDate.getTime())) return "12:00";
  return parsedDate.toLocaleTimeString("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
  });
};

const CHAT_SYNC_ERROR_MESSAGE =
  "No pudimos actualizar el chat. Revisá tu conexión e intentá de nuevo.";

const nombreDeCoach = (coach: ChatSender | undefined): string | null =>
  coach ? (coach as any).nombre_completo || coach.nombre : null;

/** Fila de `mensajes` → ChatMessage (misma regla de remitente que syncWithSupabase). */
function mapearMensaje(
  m: MensajeFila,
  alumnoId: string,
  staffCoaches: ChatSender[],
  existing?: ChatConversation,
): ChatMessage {
  const senderCoach =
    staffCoaches.find((coach) => coach.id === m.remitente_id) ||
    AVAILABLE_COACH_SENDERS.find((coach) => coach.id === m.remitente_id);
  const esStaff = m.remitente_id !== alumnoId;
  return {
    id: m.id,
    conversacion_id: m.conversacion_id,
    remitente_id: m.remitente_id,
    remitente_nombre:
      nombreDeCoach(senderCoach) ||
      existing?.mensajes.find((x) => x.id === m.id)?.remitente_nombre ||
      (esStaff ? "Coach" : existing?.alumno_nombre || "Alumno"),
    remitente_rol: esStaff ? "ENTRENADOR" : "ALUMNO",
    contenido: m.contenido,
    leido: Boolean(m.leido),
    requiere_lectura_inicio: Boolean(m.requiere_lectura_inicio),
    created_at: m.created_at,
    hora: formatHora(m.created_at),
    es_staff: esStaff,
    estado_envio: "enviado",
  };
}

interface ChatStoreState {
  conversations: Record<string, ChatConversation>;
  alumnoConversacionId: string | null;
  activeCoachSender: ChatSender;
  staffCoaches: ChatSender[];
  /** GOZS-1659 (OPT-04): staff dado de baja, solo para el nombre de sus mensajes viejos (no se elige). */
  staffBaja: ChatSender[];
  /** Versión de la bandeja de Studio que tiene el store (`bandeja_chat`). */
  versionBandeja: string | null;
  /** Cursor de la página siguiente de la bandeja; null si no hay más. */
  siguienteBandeja: CursorBandeja | null;
  /** No leídos del staff en conversaciones que todavía no bajaron (globo del chat). */
  noLeidosFueraDePagina: number;
  isAthleteChatOpen: boolean;
  /** Error humano de la última sincronización (no se persiste). */
  chatSyncError: string | null;
  /** OPT-01 (GOZS-1652): versión del bloque `chat` de `sync_alumno` y de qué usuario es. */
  versionSyncChat: { usuario: string; version: string } | null;

  // Actions
  setAthleteChatOpen: (open: boolean) => void;
  setActiveCoachSender: (sender: ChatSender) => void;
  setAlumnoConversacionId: (alumnoId: string | null) => void;
  loadStaffCoaches: () => Promise<void>;
  getConversation: (alumnoId: string, alumnoNombre?: string) => ChatConversation;
  sendMessage: (params: {
    alumnoId: string;
    remitente: ChatSender;
    contenido: string;
    requiereLecturaInicio?: boolean;
  }) => ChatMessage;
  transferirConversacion: (params: {
    conversacionId: string;
    nuevoResponsableId: string;
    motivo?: string;
    alumnoId?: string;
  }) => Promise<{ success: boolean; data?: unknown; error?: string; offline?: boolean }>;
  cambiarEstadoConversacion: (
    alumnoId: string,
    nuevoEstado: EstadoConversacion,
  ) => Promise<void>;
  syncWithSupabase: (alumnoId?: string) => Promise<void>;
  /** GOZS-1659 (OPT-04): baja la página siguiente de la bandeja de Studio. */
  cargarMasConversaciones: () => Promise<void>;
  /**
   * OPT-01 (GOZS-1652): aplica el bloque `chat` de `sync_alumno` (conversación, últimos mensajes y no
   * leídos) en lugar de la lectura de `syncWithSupabase` en el arranque. La página completa se baja
   * al abrir el chat (`mensajesCargados: false`).
   */
  aplicarBloqueChatAlumno: (alumnoId: string, bloque: BloqueSync<BloqueChatSync>) => void;
  /** Pide una página de mensajes de la conversación (la más reciente, o la anterior con `anteriores`). */
  cargarMensajesConversacion: (alumnoId: string, opciones?: { anteriores?: boolean }) => Promise<void>;
  subscribeToRealtime: (alumnoId?: string) => () => void;
  markAsRead: (alumnoId: string, readerRole?: "ALUMNO" | "STAFF") => void;
  getUnreadStaffCount: (alumnoId?: string) => number;
  getLatestUnreadStaffMessage: (alumnoId?: string) => ChatMessage | null;
  getLatestUnreadPushStaffMessage: (alumnoId?: string) => ChatMessage | null;
  resetToDefaults: () => void;
}

/**
 * OPT-11 (e3): canales de mensajes del chat suscriptos en esta pestaña. Con uno activo, un mensaje
 * nuevo de una conversación conocida llega por Realtime y no hace falta bajar la bandeja entera.
 */
const canalesChatActivos = new Set<object>();
function marcarCanalChat(canal: object, activo: boolean): void {
  if (activo) canalesChatActivos.add(canal);
  else canalesChatActivos.delete(canal);
}
export function chatRealtimeActivo(): boolean {
  return canalesChatActivos.size > 0;
}

export const useChatStore = create<ChatStoreState>()(
  persist(
    (set, get) => {
      /**
       * GOZS-1256: bandeja de Studio. Una RPC con el último mensaje y los no leídos de cada
       * conversación; los mensajes se piden al abrir la conversación (cargarMensajesConversacion).
       * GOZS-1659 (OPT-04): `bandeja_chat` con límite y versión. Con la versión vigente responde
       * `sin_cambios` y el store no se toca; `pagina` agrega la página siguiente (cursor).
       */
      const aplicarBandeja = (data: RespuestaBandeja, pagina: boolean): void => {
        const filas = Array.isArray(data.conversaciones) ? data.conversaciones : [];
        const recargar: string[] = [];
        set((state) => {
          const staffBaja = Array.isArray(data.staff_baja)
            ? data.staff_baja.map((p) => senderDeStaff(p))
            : state.staffBaja;
          const conocidos = staffBaja.length > 0 ? [...state.staffCoaches, ...staffBaja] : state.staffCoaches;
          const nextConversations = { ...state.conversations };
          for (const c of filas) {
            const existing = nextConversations[c.alumno_id];
            const cargados = existing?.mensajesCargados === true;
            const base = cargados
              ? existing.mensajes.filter((m) => m.estado_envio !== "pendiente")
              : [];
            if (c.ultimo_mensaje_id && c.ultimo_remitente_id && c.ultimo_created_at) {
              const ultimo = mapearMensaje(
                {
                  id: c.ultimo_mensaje_id,
                  conversacion_id: c.id,
                  remitente_id: c.ultimo_remitente_id,
                  contenido: c.ultimo_contenido ?? "",
                  leido: c.ultimo_leido,
                  requiere_lectura_inicio: c.ultimo_requiere_lectura_inicio,
                  created_at: c.ultimo_created_at,
                },
                c.alumno_id,
                conocidos,
                existing,
              );
              const idx = base.findIndex((m) => m.id === ultimo.id);
              // Escenario trampa OPT-04: una vista previa cortada no pisa el mensaje completo ya
              // cargado; solo se actualiza la lectura.
              if (idx >= 0) base[idx] = c.ultimo_truncado ? { ...base[idx]!, leido: ultimo.leido } : ultimo;
              else {
                base.push(ultimo);
                // Conversación abierta y un mensaje nuevo cortado: se pide la página para mostrarlo entero.
                if (cargados && c.ultimo_truncado) recargar.push(c.alumno_id);
              }
            }
            base.sort((a, b) => a.created_at.localeCompare(b.created_at));
            const pendingLocal = (existing?.mensajes || []).filter(
              (m) => m.estado_envio === "pendiente" && !base.some((s) => s.id === m.id),
            );
            const mensajes = [...base, ...pendingLocal];
            const responsable =
              conocidos.find((coach) => coach.id === c.responsable_id) ||
              AVAILABLE_COACH_SENDERS.find((coach) => coach.id === c.responsable_id);
            const noLeidos = c.no_leidos ?? 0;
            const noLeidosSinCargar = Math.max(0, noLeidos - noLeidosStaff(mensajes));
            nextConversations[c.alumno_id] = {
              id: c.id,
              alumno_id: c.alumno_id,
              alumno_nombre: existing?.alumno_nombre || "Alumno",
              created_at: c.created_at,
              updated_at: c.updated_at,
              responsable_id: c.responsable_id,
              responsable_nombre: nombreDeCoach(responsable),
              estado: (c.estado as EstadoConversacion) || "ABIERTA",
              mensajes,
              unreadCount: noLeidosSinCargar + noLeidosStaff(mensajes),
              mensajesCargados: cargados,
              hayMasMensajes: cargados ? existing.hayMasMensajes : true,
              cursorAnteriores: cargados ? existing.cursorAnteriores : null,
              noLeidosSinCargar,
            };
          }
          // Recarga completa: la primera página trae primero todas las conversaciones con no leídos.
          // Las del store que no volvieron no tienen no leídos o ya entran en `noLeidosFueraDePagina`;
          // si conservaran su conteo viejo el globo quedaría inflado (y persistido).
          if (!pagina) {
            const enRespuesta = new Set(filas.map((c) => c.alumno_id));
            for (const [alumnoId, conv] of Object.entries(nextConversations)) {
              if (enRespuesta.has(alumnoId)) continue;
              if ((conv.unreadCount ?? 0) === 0 && (conv.noLeidosSinCargar ?? 0) === 0) continue;
              nextConversations[alumnoId] = { ...conv, unreadCount: 0, noLeidosSinCargar: 0 };
            }
          }
          // No leídos de conversaciones que todavía no bajaron (fuera de las páginas pedidas).
          const enPagina = filas.reduce((sum, c) => sum + (c.no_leidos ?? 0), 0);
          const noLeidosFueraDePagina = pagina
            ? Math.max(0, state.noLeidosFueraDePagina - enPagina)
            : Math.max(0, (data.no_leidos_total ?? enPagina) - enPagina);
          return {
            conversations: nextConversations,
            staffBaja,
            siguienteBandeja: data.siguiente ?? null,
            noLeidosFueraDePagina,
            ...(pagina ? {} : { versionBandeja: data.version ?? null }),
            chatSyncError: null,
          };
        });
        for (const alumnoId of recargar) void get().cargarMensajesConversacion(alumnoId);
      };

      const pedirBandeja = async (
        args: { p_limite: number; p_cursor?: CursorBandeja | null; p_version?: string | null },
      ): Promise<RespuestaBandeja | null> => {
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (typeof supabase?.rpc !== "function") return null;
        const { data, error } = await supabase.rpc("bandeja_chat", {
          p_limite: args.p_limite,
          ...(args.p_cursor ? { p_cursor: args.p_cursor as unknown as Json } : {}),
          ...(args.p_version ? { p_version: args.p_version } : {}),
        });
        if (error || !data || typeof data !== "object" || Array.isArray(data)) {
          set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
          return null;
        }
        return data as unknown as RespuestaBandeja;
      };

      const sincronizarResumen = async (): Promise<void> => {
        try {
          const { versionBandeja, conversations } = get();
          // Sin conversaciones en memoria (caché vacía) la versión no alcanza: se baja la página.
          const version = versionBandeja && Object.keys(conversations).length > 0 ? versionBandeja : null;
          const data = await pedirBandeja({ p_limite: BANDEJA_POR_PAGINA, p_version: version });
          if (!data) return;
          if (data.sin_cambios === true) {
            if (get().chatSyncError !== null) set({ chatSyncError: null });
            return;
          }
          aplicarBandeja(data, false);
        } catch {
          set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
        }
      };

      return {
      conversations: {},
      alumnoConversacionId: null,
      activeCoachSender: STAFF_COACH_PRINCIPAL,
      staffCoaches: [],
      staffBaja: [],
      versionBandeja: null,
      siguienteBandeja: null,
      noLeidosFueraDePagina: 0,
      isAthleteChatOpen: false,
      chatSyncError: null,
      versionSyncChat: null,

      setAthleteChatOpen: (isAthleteChatOpen) => set({ isAthleteChatOpen }),

      setActiveCoachSender: (activeCoachSender) => set({ activeCoachSender }),

      setAlumnoConversacionId: (alumnoConversacionId) => {
        set({ alumnoConversacionId });
        // GOZS-1256: la bandeja trae solo el resumen; al abrir la conversación se piden sus mensajes.
        const conv = alumnoConversacionId ? get().conversations[alumnoConversacionId] : undefined;
        if (alumnoConversacionId && conv && conv.mensajesCargados === false && isUuid(conv.id)) {
          void get().cargarMensajesConversacion(alumnoConversacionId);
        }
      },

      loadStaffCoaches: async () => {
        // GOZS-1659 (OPT-04): con el staff del arranque en memoria no hay pedido; la ruta queda de respaldo.
        const delArranque = staffDelArranqueStudio();
        if (delArranque) {
          const coaches = delArranque.staff.filter((p) => typeof p?.id === "string").map(senderDeStaff);
          const current = coaches.find((c) => c.id === delArranque.userId);
          set({ staffCoaches: coaches, ...(current ? { activeCoachSender: current } : {}) });
          return;
        }
        // Sin staff del arranque, la ruta de respaldo se pide una sola vez (lo ya armado se conserva).
        if (get().staffCoaches.length > 0) return;
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (typeof supabase?.from !== "function" && typeof fetch !== "function") return;
        try {
          const { userId: authId } = await obtenerIdentidadAlumno(supabase);
          if (!authId) return;
          let rows: Array<{ id: string; nombre_completo?: string | null; rol?: string | null }> | null = null;

          if (typeof fetch === "function") {
            try {
              const res = await fetch("/api/coach/entrenadores", {
                method: "GET",
                credentials: "same-origin",
              });
              if (res.ok) {
                const body = (await res.json()) as {
                  entrenadores?: Array<{ id: string; nombre_completo?: string | null; rol?: string | null }>;
                };
                if (Array.isArray(body?.entrenadores)) {
                  rows = body.entrenadores;
                }
              }
            } catch {
              // Fallback a consulta directa bajo RLS si el endpoint HTTP no está disponible
            }
          }

          if (!rows && typeof supabase.from === "function") {
            const { data, error } = await supabase
              .from("perfiles")
              .select("id, nombre_completo, rol")
              .in("rol", ["ENTRENADOR", "ADMIN"]);
            if (!error && Array.isArray(data)) {
              rows = data as Array<{ id: string; nombre_completo?: string | null; rol?: string | null }>;
            }
          }

          if (rows) {
            const coaches: ChatSender[] = rows.map(senderDeStaff);
            const current = coaches.find((c) => c.id === authId);
            set({
              staffCoaches: coaches,
              ...(current ? { activeCoachSender: current } : {}),
            });
          }
        } catch {
          // Tolerar fallos de red/RLS sin inyectar coaches demo
        }
      },

      getConversation: (alumnoId: string, alumnoNombre?: string) => {
        const { conversations } = get();
        if (conversations[alumnoId]) {
          return conversations[alumnoId];
        }

        const esReal = isUuid(alumnoId);
        const resolvedNombre = alumnoNombre || "Alumno";

        const newConv: ChatConversation = {
          id: esReal ? `conv-${alumnoId.slice(0, 8)}` : `conv-${alumnoId}`,
          alumno_id: alumnoId,
          alumno_nombre: resolvedNombre,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          mensajes: [],
          unreadCount: 0,
          responsable_id: esReal ? null : STAFF_COACH_PRINCIPAL.id,
          responsable_nombre: esReal ? null : "Coach Principal",
          estado: "ABIERTA",
        };

        return newConv;
      },

      sendMessage: ({ alumnoId, remitente, contenido, requiereLecturaInicio = false }) => {
        const trimmed = contenido.trim();
        if (!trimmed) {
          throw new Error("El mensaje no puede estar vacío");
        }

        const now = new Date();
        const isoTime = now.toISOString();
        const formattedHour = formatHora(isoTime);
        const requiereInicio = Boolean(requiereLecturaInicio);

        const conv = get().getConversation(alumnoId);
        const isOnline = useOfflineQueueStore.getState().isOnline;

        const newMsg: ChatMessage = {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          conversacion_id: conv.id,
          remitente_id: remitente.id,
          remitente_nombre: remitente.nombre,
          remitente_rol: remitente.rol,
          remitente_avatar: remitente.avatarUrl,
          contenido: trimmed,
          leido: remitente.esStaff ? false : true,
          requiere_lectura_inicio: requiereInicio,
          created_at: isoTime,
          hora: formattedHour,
          es_staff: remitente.esStaff,
          estado_envio: isOnline ? "enviado" : "pendiente",
        };

        // Si no hay conexión a internet, se encola en la cola offline
        if (!isOnline) {
          useOfflineQueueStore.getState().enqueueEvent({
            id: `chat-${newMsg.id}`,
            action: "ENVIAR_MENSAJE_CHAT",
            payload: {
              alumno_id: alumnoId,
              conversacion_id: isUuid(conv.id) ? conv.id : undefined,
              remitente_id: remitente.id,
              contenido: trimmed,
              requiere_lectura_inicio: requiereInicio,
              created_at: isoTime,
            },
          });
        } else if (isUuid(alumnoId)) {
          // Persistencia real en Supabase: asegura UUID de conversación vía RPC y guarda requiere_lectura_inicio
          void (async () => {
            try {
              const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
              let convId = isUuid(conv.id) ? conv.id : null;
              if (!convId) {
                const { data: rpcConvId, error: rpcErr } = await supabase.rpc(
                  "obtener_o_crear_conversacion",
                  { p_alumno_id: alumnoId },
                );
                if (!rpcErr && typeof rpcConvId === "string" && isUuid(rpcConvId)) {
                  convId = rpcConvId;
                  set((state) => {
                    const current = state.conversations[alumnoId];
                    if (!current || current.id === convId) return state;
                    return {
                      conversations: {
                        ...state.conversations,
                        [alumnoId]: {
                          ...current,
                          id: convId!,
                          mensajes: current.mensajes.map((m) =>
                            m.conversacion_id === current.id
                              ? { ...m, conversacion_id: convId! }
                              : m,
                          ),
                        },
                      },
                    };
                  });
                }
              }
              if (!convId) return;

              let remitenteId = isUuid(remitente.id) ? remitente.id : null;
              try {
                // GOZS-1651 (OPT-06): identidad ya validada en la carga, sin viaje a Auth; la RLS decide.
                const uid = getStorageUser() ?? (await obtenerIdentidadAlumno(supabase)).userId;
                if (uid && isUuid(uid)) {
                  remitenteId = uid;
                }
              } catch {
                // Mantener remitente.id en entornos sin auth
              }
              if (!remitenteId) return;

              const insertRes = await supabase
                .from("mensajes")
                .insert({
                  conversacion_id: convId,
                  remitente_id: remitenteId,
                  contenido: trimmed,
                  leido: false,
                  requiere_lectura_inicio: requiereInicio,
                })
                .select("id, conversacion_id, remitente_id, contenido, leido, requiere_lectura_inicio, created_at")
                .single();

              if (insertRes.error) {
                console.warn(
                  "Aviso insertando mensaje en Supabase:",
                  insertRes.error.message,
                );
                return;
              }

              const inserted = insertRes.data;
              if (inserted?.id) {
                set((state) => {
                  const current = state.conversations[alumnoId];
                  if (!current) return state;
                  const alreadyExists = current.mensajes.some((m) => m.id === inserted.id);
                  const nextMensajes = alreadyExists
                    ? current.mensajes.filter((m) => m.id !== newMsg.id)
                    : current.mensajes.map((m) =>
                        m.id === newMsg.id
                          ? {
                              ...m,
                              id: inserted.id,
                              conversacion_id: inserted.conversacion_id,
                              created_at: inserted.created_at,
                              hora: formatHora(inserted.created_at),
                              requiere_lectura_inicio: Boolean(inserted.requiere_lectura_inicio),
                            }
                          : m,
                      );
                  return {
                    conversations: {
                      ...state.conversations,
                      [alumnoId]: {
                        ...current,
                        mensajes: nextMensajes,
                      },
                    },
                  };
                });
              }
            } catch {
              // Mantener estado local resiliente
            }
          })();
        }

        set((state) => {
          const currentConv = state.conversations[alumnoId] || conv;
          const updatedConv: ChatConversation = {
            ...currentConv,
            updated_at: isoTime,
            mensajes: [...currentConv.mensajes, newMsg],
          };

          return {
            conversations: {
              ...state.conversations,
              [alumnoId]: updatedConv,
            },
          };
        });

        return newMsg;
      },

      transferirConversacion: async ({
        conversacionId,
        nuevoResponsableId,
        motivo,
        alumnoId,
      }) => {
        const isOnline = useOfflineQueueStore.getState().isOnline;

        const targetCoach =
          get().staffCoaches.find((c) => c.id === nuevoResponsableId) ||
          AVAILABLE_COACH_SENDERS.find((c) => c.id === nuevoResponsableId);
        const nuevoNombre = targetCoach
          ? (targetCoach as any).nombre_completo ||
            (targetCoach as any).nombre ||
            "Entrenador"
          : "Entrenador Asignado";

        // Actualización optimista local en Zustand
        set((state) => {
          const updated = { ...state.conversations };
          let foundKey = alumnoId;
          if (!foundKey) {
            foundKey = Object.keys(updated).find(
              (k) => updated[k]?.id === conversacionId,
            );
          }
          if (foundKey) {
            const current = updated[foundKey] || get().getConversation(foundKey);
            updated[foundKey] = {
              ...current,
              responsable_id: nuevoResponsableId,
              responsable_nombre: nuevoNombre,
              updated_at: new Date().toISOString(),
            };
          }
          return { conversations: updated };
        });

        if (!isOnline) {
          useOfflineQueueStore.getState().enqueueEvent({
            id: `transfer-${Date.now()}`,
            action: "TRANSFERIR_CONVERSACION_GOZS",
            payload: {
              conversacion_id: conversacionId,
              nuevo_responsable_id: nuevoResponsableId,
              motivo: motivo || null,
            },
          });
          return { success: true, offline: true };
        }

        // Si es UUID válido y está online, invocamos RPC transferir_conversacion_gozs
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (isUuid(conversacionId) && isUuid(nuevoResponsableId)) {
          try {
            const { data, error } = await supabase.rpc(
              "transferir_conversacion_gozs",
              {
                p_conversacion_id: conversacionId,
                p_nuevo_responsable_id: nuevoResponsableId,
                p_motivo: motivo || null,
              },
            );

            if (error) {
              console.warn("RPC transferir_conversacion_gozs error:", error.message);
              return { success: false, error: mensajeDeError(error, "No pudimos transferir la conversación.", "coach.chat.transferir") };
            }

            return { success: true, data };
          } catch (err: any) {
            console.warn("Exception in transferir_conversacion_gozs:", err);
            return {
              success: false,
              error: mensajeDeError(err, "No pudimos transferir la conversación.", "coach.chat.transferir"),
            };
          }
        }

        return { success: true };
      },

      cambiarEstadoConversacion: async (alumnoId, nuevoEstado) => {
        set((state) => {
          const conv = state.conversations[alumnoId] || get().getConversation(alumnoId);
          return {
            conversations: {
              ...state.conversations,
              [alumnoId]: {
                ...conv,
                estado: nuevoEstado,
                updated_at: new Date().toISOString(),
              },
            },
          };
        });

        const conv = get().conversations[alumnoId];
        const isOnline = useOfflineQueueStore.getState().isOnline;

        if (!isOnline) {
          useOfflineQueueStore.getState().enqueueEvent({
            id: `estado-conv-${Date.now()}`,
            action: "CAMBIAR_ESTADO_CONVERSACION",
            payload: {
              conversacion_id: conv?.id,
              alumno_id: alumnoId,
              estado: nuevoEstado,
            },
          });
          return;
        }

        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (conv?.id && isUuid(conv.id)) {
          try {
            await supabase
              .from("conversaciones")
              .update({
                estado: nuevoEstado,
                updated_at: new Date().toISOString(),
              })
              .eq("id", conv.id);
          } catch {
            // Ignorar errores de red
          }
        }
      },

      syncWithSupabase: async (alumnoId?: string) => {
        // GOZS-1256: sin alumno (bandeja de Studio) se baja solo el resumen de cada conversación.
        if (!alumnoId) {
          await sincronizarResumen();
          return;
        }
        try {
          const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
          // GOZS-1439: una sola lectura acotada. `mensajes` trae la página más reciente y
          // `no_leidos` los mensajes del staff sin leer que quedaron fuera de ella (contador y
          // aviso de lectura obligatoria), sin bajar el historial completo.
          const filtrarPorAlumno = isUuid(alumnoId);
          let query = supabase
            .from("conversaciones")
            .select(
              `id, alumno_id, responsable_id, estado, created_at, updated_at, mensajes (${MENSAJE_COLUMNAS})` +
                (filtrarPorAlumno ? `, no_leidos:mensajes (${MENSAJE_COLUMNAS})` : ""),
            );

          if (filtrarPorAlumno) {
            query = query
              .eq("alumno_id", alumnoId)
              .eq("no_leidos.leido", false)
              .neq("no_leidos.remitente_id", alumnoId);
          }
          query = query
            .order("created_at", { referencedTable: "mensajes", ascending: false })
            .order("id", { referencedTable: "mensajes", ascending: false })
            .limit(MENSAJES_POR_PAGINA, { referencedTable: "mensajes" });

          const { data: crudo, error } = await query;
          // El select se arma según haya alumno, así que el tipo inferido se pierde.
          const data = crudo as unknown as FilaConversacionAlumno[] | null;
          if (error) {
            set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
            return;
          }
          if (!data || data.length === 0) {
            if (get().chatSyncError !== null) set({ chatSyncError: null });
            return;
          }

          set((state) => {
            const nextConversations = { ...state.conversations };
            for (const c of data) {
              const existing = nextConversations[c.alumno_id];
              const responsable =
                state.staffCoaches.find((coach) => coach.id === c.responsable_id) ||
                AVAILABLE_COACH_SENDERS.find((coach) => coach.id === c.responsable_id);
              const pagina = Array.isArray(c.mensajes) ? c.mensajes : [];
              const noLeidosFuera = Array.isArray(c.no_leidos)
                ? c.no_leidos.filter((m) => !pagina.some((p) => p.id === m.id))
                : [];
              const msgs: ChatMessage[] = [...pagina, ...noLeidosFuera]
                .map((m: any) => {
                  const senderCoach =
                    state.staffCoaches.find((coach) => coach.id === m.remitente_id) ||
                    AVAILABLE_COACH_SENDERS.find(
                      (coach) => coach.id === m.remitente_id,
                    );
                  const esStaff = m.remitente_id !== c.alumno_id;
                  return {
                    id: m.id,
                    conversacion_id: m.conversacion_id,
                    remitente_id: m.remitente_id,
                    remitente_nombre: senderCoach
                      ? (senderCoach as any).nombre_completo ||
                        (senderCoach as any).nombre
                      : existing?.mensajes.find((x) => x.id === m.id)
                          ?.remitente_nombre ||
                        (esStaff ? "Coach" : existing?.alumno_nombre || "Alumno"),
                    remitente_rol: (esStaff ? "ENTRENADOR" : "ALUMNO") as "ENTRENADOR" | "ALUMNO",
                    contenido: m.contenido,
                    leido: Boolean(m.leido),
                    requiere_lectura_inicio: Boolean(m.requiere_lectura_inicio),
                    created_at: m.created_at,
                    hora: formatHora(m.created_at),
                    es_staff: esStaff,
                    estado_envio: "enviado" as const,
                  };
                })
                .sort((a: ChatMessage, b: ChatMessage) =>
                  a.created_at.localeCompare(b.created_at),
                );

              // Un pendiente de la cola offline que ya llegó al servidor vuelve con UUID propio:
              // se reconcilia con el mensaje nuevo del mismo remitente y contenido (no se duplica).
              const conocidos = new Set((existing?.mensajes || []).map((m) => m.id));
              const reconciliados = new Set<string>();
              const pendingLocal = (existing?.mensajes || []).filter((m) => {
                if (m.estado_envio !== "pendiente" || msgs.some((s) => s.id === m.id)) return false;
                const eco = msgs.find(
                  (s) =>
                    !conocidos.has(s.id) &&
                    !reconciliados.has(s.id) &&
                    s.es_staff === m.es_staff &&
                    s.contenido === m.contenido,
                );
                if (!eco) return true;
                reconciliados.add(eco.id);
                return false;
              });
              const mergedMsgs = [...msgs, ...pendingLocal];

              nextConversations[c.alumno_id] = {
                id: c.id,
                alumno_id: c.alumno_id,
                alumno_nombre: existing?.alumno_nombre || "Alumno",
                created_at: c.created_at,
                updated_at: c.updated_at,
                responsable_id: c.responsable_id,
                responsable_nombre: responsable
                  ? (responsable as any).nombre_completo ||
                    (responsable as any).nombre
                  : null,
                estado: (c.estado as EstadoConversacion) || "ABIERTA",
                mensajes: mergedMsgs.length > 0 ? mergedMsgs : existing?.mensajes || [],
                unreadCount: mergedMsgs.filter((m) => !m.leido && !m.es_staff).length,
                mensajesCargados: true,
                hayMasMensajes: pagina.length === MENSAJES_POR_PAGINA,
                noLeidosSinCargar: 0,
                cursorAnteriores: masViejoDe(pagina),
              };
            }
            return { conversations: nextConversations, chatSyncError: null };
          });
        } catch {
          // Mantener estado offline resiliente (caché y pendientes intactos) y avisar
          set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
        }
      },

      cargarMasConversaciones: async () => {
        const cursor = get().siguienteBandeja;
        if (!cursor || !useOfflineQueueStore.getState().isOnline) return;
        try {
          const data = await pedirBandeja({ p_limite: BANDEJA_POR_PAGINA, p_cursor: cursor });
          if (data && data.sin_cambios !== true) aplicarBandeja(data, true);
        } catch {
          set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
        }
      },

      aplicarBloqueChatAlumno: (alumnoId, bloque) => {
        if (bloque.sinCambios) {
          if (get().chatSyncError !== null) set({ chatSyncError: null });
          return;
        }
        const c = bloque.conversacion;
        if (!c || c.alumno_id !== alumnoId || !Array.isArray(bloque.mensajes)) {
          set({ versionSyncChat: { usuario: alumnoId, version: bloque.version }, chatSyncError: null });
          return;
        }
        set((state) => {
          const existing = state.conversations[alumnoId];
          const recibidos = bloque.mensajes.map((m) => mapearMensaje(m, alumnoId, state.staffCoaches, existing));
          // Los ya bajados se conservan (sin señal se siguen leyendo); los recibidos traen el estado al día.
          const porId = new Map<string, ChatMessage>();
          for (const m of recibidos) porId.set(m.id, m);
          for (const m of existing?.mensajes ?? []) {
            if (m.estado_envio !== "pendiente" && !porId.has(m.id)) porId.set(m.id, m);
          }
          // Mismo criterio que syncWithSupabase: un pendiente que ya llegó vuelve con otro id y no se duplica.
          const conocidos = new Set((existing?.mensajes ?? []).map((m) => m.id));
          const reconciliados = new Set<string>();
          const pendingLocal = (existing?.mensajes ?? []).filter((m) => {
            if (m.estado_envio !== "pendiente" || porId.has(m.id)) return false;
            const eco = recibidos.find(
              (r) => !conocidos.has(r.id) && !reconciliados.has(r.id) && r.es_staff === m.es_staff && r.contenido === m.contenido,
            );
            if (!eco) return true;
            reconciliados.add(eco.id);
            return false;
          });
          const mensajes = [
            ...[...porId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at)),
            ...pendingLocal,
          ];
          const responsable =
            state.staffCoaches.find((coach) => coach.id === c.responsable_id) ||
            AVAILABLE_COACH_SENDERS.find((coach) => coach.id === c.responsable_id);
          return {
            conversations: {
              ...state.conversations,
              [alumnoId]: {
                id: c.id,
                alumno_id: c.alumno_id,
                alumno_nombre: existing?.alumno_nombre || "Alumno",
                created_at: c.created_at,
                updated_at: c.updated_at,
                responsable_id: c.responsable_id,
                responsable_nombre: nombreDeCoach(responsable),
                estado: (c.estado as EstadoConversacion) || "ABIERTA",
                mensajes,
                unreadCount: mensajes.filter((m) => !m.leido && !m.es_staff).length,
                mensajesCargados: false,
                hayMasMensajes: existing?.mensajesCargados ? existing.hayMasMensajes : true,
                cursorAnteriores: existing?.mensajesCargados ? existing.cursorAnteriores : null,
                noLeidosSinCargar: 0,
              },
            },
            versionSyncChat: { usuario: alumnoId, version: bloque.version },
            chatSyncError: null,
          };
        });
      },

      cargarMensajesConversacion: async (alumnoId, opciones) => {
        const conv = get().conversations[alumnoId];
        const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
        if (!conv || !isUuid(conv.id) || typeof supabase?.from !== "function") return;
        if (!useOfflineQueueStore.getState().isOnline) return;
        const anteriores = Boolean(opciones?.anteriores);
        // GOZS-1439: el cursor sale de la página contigua, no de un no leído viejo sumado aparte.
        const masVieja =
          conv.cursorAnteriores ??
          conv.mensajes.find((m) => isUuid(m.id) && m.estado_envio !== "pendiente") ??
          null;
        if (anteriores && !masVieja) return;
        try {
          let query = supabase
            .from("mensajes")
            .select(MENSAJE_COLUMNAS)
            .eq("conversacion_id", conv.id);
          if (anteriores && masVieja) {
            // Keyset (created_at, id): sin OFFSET y sin perder mensajes con el mismo created_at.
            query = query.or(
              `created_at.lt."${masVieja.created_at}",and(created_at.eq."${masVieja.created_at}",id.lt.${masVieja.id})`,
            );
          }
          const { data, error } = await query
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(MENSAJES_POR_PAGINA);
          if (error || !Array.isArray(data)) {
            set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
            return;
          }
          set((state) => {
            const actual = state.conversations[alumnoId];
            if (!actual) return state;
            const pagina = (data as MensajeFila[]).map((m) =>
              mapearMensaje(m, actual.alumno_id, [...state.staffCoaches, ...state.staffBaja], actual),
            );
            const porId = new Map<string, ChatMessage>();
            for (const m of [...pagina, ...actual.mensajes]) {
              if (!porId.has(m.id)) porId.set(m.id, m);
            }
            const mensajes = [...porId.values()].sort((a, b) =>
              a.created_at.localeCompare(b.created_at),
            );
            // Los no leídos que informó el resumen y no entraron en lo bajado siguen contando.
            const totalNoLeidos = Math.max(actual.unreadCount, noLeidosStaff(mensajes));
            const noLeidosSinCargar = Math.max(0, totalNoLeidos - noLeidosStaff(mensajes));
            return {
              conversations: {
                ...state.conversations,
                [alumnoId]: {
                  ...actual,
                  mensajes,
                  mensajesCargados: true,
                  hayMasMensajes: data.length === MENSAJES_POR_PAGINA,
                  cursorAnteriores:
                    masViejoDe(data as MensajeFila[]) ??
                    (anteriores && masVieja ? { created_at: masVieja.created_at, id: masVieja.id } : null),
                  noLeidosSinCargar,
                  unreadCount: noLeidosSinCargar + noLeidosStaff(mensajes),
                },
              },
              chatSyncError: null,
            };
          });
        } catch {
          set({ chatSyncError: CHAT_SYNC_ERROR_MESSAGE });
        }
      },

      // ADR-007 T07 (GOZS-1545): el SDK y el canal se abren en idle, fuera del primer paint; el
      // cleanup (unmount o SIGNED_OUT) antes del idle cancela sin abrir el WebSocket.
      subscribeToRealtime: (alumnoId?: string) =>
        programarRealtimeResync({
          conectar: async () => {
            const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
            // Con el SDK ya cargado, pasar al canal filtrado (cuando aparece la conversación) es inmediato.
            const suscribirAhora = (): (() => void) => {
        if (typeof supabase?.channel !== "function") return () => {};
        // GOZS-1439: el alumno escucha solo su conversación (`mensajes` no tiene alumno_id); Studio
        // sigue con el canal global. Mientras el alumno no conoce su conversación escucha su
        // creación y, cuando la conoce (sync o envío), pasa al canal filtrado.
        const convAlumno = alumnoId ? get().conversations[alumnoId]?.id : undefined;
        const conversacionId = isUuid(convAlumno) ? (convAlumno as string) : null;
        if (alumnoId && !conversacionId) {
          const quitar = (ch: ReturnType<typeof supabase.channel>) => {
            if (typeof supabase?.removeChannel === "function") void supabase.removeChannel(ch);
          };
          const espera = supabase
            .channel(`chat-mensajes-${alumnoId}-sin-conversacion`)
            .on(
              "postgres_changes",
              { event: "INSERT", schema: "public", table: "conversaciones", filter: `alumno_id=eq.${alumnoId}` },
              () => void get().syncWithSupabase(alumnoId),
            )
            .subscribe();
          let filtrado: (() => void) | null = null;
          const dejarDeObservar = useChatStore.subscribe((state) => {
            if (filtrado || !isUuid(state.conversations[alumnoId]?.id)) return;
            dejarDeObservar();
            quitar(espera);
            filtrado = suscribirAhora();
          });
          return () => {
            dejarDeObservar();
            quitar(espera);
            filtrado?.();
          };
        }
        const filtro = conversacionId ? { filter: `conversacion_id=eq.${conversacionId}` } : {};
        const channelName = alumnoId ? `chat-mensajes-${alumnoId}` : "chat-mensajes-studio";
        // OPT-11 (e3): marca propia (el estado puede llegar antes de que exista `channel`).
        const marcaCanal = {};
        const channel = supabase
          .channel(channelName)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "mensajes", ...filtro },
            (payload: any) => {
              const row = payload?.new as
                | {
                    id: string;
                    conversacion_id: string;
                    remitente_id: string;
                    contenido: string;
                    leido: boolean;
                    requiere_lectura_inicio?: boolean;
                    created_at: string;
                  }
                | undefined;
              if (!row?.id || !row?.conversacion_id) return;

              const currentEntry = Object.entries(get().conversations).find(
                ([, conv]) => conv.id === row.conversacion_id,
              );
              if (!currentEntry) {
                void get().syncWithSupabase(alumnoId);
                return;
              }

              const [keyAlumnoId, conv] = currentEntry;
              const esStaff = row.remitente_id !== conv.alumno_id;
              const senderCoach =
                get().staffCoaches.find((c) => c.id === row.remitente_id) ||
                AVAILABLE_COACH_SENDERS.find((c) => c.id === row.remitente_id);

              const realtimeMsg: ChatMessage = {
                id: row.id,
                conversacion_id: row.conversacion_id,
                remitente_id: row.remitente_id,
                remitente_nombre: senderCoach
                  ? (senderCoach as any).nombre_completo || (senderCoach as any).nombre
                  : esStaff
                    ? "Coach"
                    : conv.alumno_nombre || "Alumno",
                remitente_rol: esStaff ? "ENTRENADOR" : "ALUMNO",
                contenido: row.contenido,
                leido: Boolean(row.leido),
                requiere_lectura_inicio: Boolean(row.requiere_lectura_inicio),
                created_at: row.created_at,
                hora: formatHora(row.created_at),
                es_staff: esStaff,
                estado_envio: "enviado",
              };

              set((state) => {
                const targetConv = state.conversations[keyAlumnoId];
                if (!targetConv) return state;
                if (targetConv.mensajes.some((m) => m.id === row.id)) return state;

                // Reconciliar mensaje optimista pendiente de reemplazo por UUID
                const optimisticIdx = targetConv.mensajes.findIndex(
                  (m) =>
                    !isUuid(m.id) &&
                    m.contenido === row.contenido &&
                    m.es_staff === esStaff,
                );
                const nextMsgs =
                  optimisticIdx >= 0
                    ? targetConv.mensajes.map((m, idx) =>
                        idx === optimisticIdx ? realtimeMsg : m,
                      )
                    : [...targetConv.mensajes, realtimeMsg];

                return {
                  conversations: {
                    ...state.conversations,
                    [keyAlumnoId]: {
                      ...targetConv,
                      updated_at: row.created_at || targetConv.updated_at,
                      mensajes: nextMsgs,
                      unreadCount: contarNoLeidos(targetConv, nextMsgs),
                    },
                  },
                };
              });
            },
          )
          .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "mensajes", ...filtro },
            (payload: any) => {
              const row = payload?.new as
                | {
                    id: string;
                    conversacion_id: string;
                    contenido?: string;
                    leido?: boolean;
                    requiere_lectura_inicio?: boolean;
                  }
                | undefined;
              if (!row?.id) return;

              set((state) => {
                const matchEntry = Object.entries(state.conversations).find(
                  ([, conv]) =>
                    conv.id === row.conversacion_id ||
                    conv.mensajes.some((m) => m.id === row.id),
                );
                if (!matchEntry) return state;

                const [keyAlumnoId, conv] = matchEntry;
                const nextMsgs = conv.mensajes.map((m) =>
                  m.id === row.id
                    ? {
                        ...m,
                        leido: row.leido !== undefined ? Boolean(row.leido) : m.leido,
                        contenido: row.contenido ?? m.contenido,
                        requiere_lectura_inicio:
                          row.requiere_lectura_inicio !== undefined
                            ? Boolean(row.requiere_lectura_inicio)
                            : m.requiere_lectura_inicio,
                      }
                    : m,
                );

                return {
                  conversations: {
                    ...state.conversations,
                    [keyAlumnoId]: {
                      ...conv,
                      mensajes: nextMsgs,
                      unreadCount: contarNoLeidos(conv, nextMsgs),
                    },
                  },
                };
              });
            },
          )
          .subscribe((estado: string) => {
            // OPT-11 (e3): el canal de mensajes cuenta como activo solo mientras está suscripto.
            if (estado === "SUBSCRIBED") marcarCanalChat(marcaCanal, true);
            else if (estado === "CLOSED" || estado === "CHANNEL_ERROR" || estado === "TIMED_OUT") marcarCanalChat(marcaCanal, false);
          });

        return () => {
          marcarCanalChat(marcaCanal, false);
          if (typeof supabase?.removeChannel === "function") {
            void supabase.removeChannel(channel);
          }
        };
            };
            const desuscribir = suscribirAhora();
            return { desuscribir };
          },
        }),

      markAsRead: (alumnoId: string, readerRole?: "ALUMNO" | "STAFF") => {
        if (!alumnoId) return;
        const convBefore = get().conversations[alumnoId];
        if (!convBefore) return;

        const shouldMark = (m: ChatMessage) => {
          if (readerRole === "STAFF") return !m.es_staff;
          if (readerRole === "ALUMNO") return m.es_staff;
          return true;
        };

        const marcaStaff = readerRole !== "ALUMNO";
        const hadUnreadTarget =
          convBefore.mensajes.some((m) => shouldMark(m) && !m.leido) ||
          (marcaStaff && (convBefore.noLeidosSinCargar ?? 0) > 0);

        set((state) => {
          const currentConv = state.conversations[alumnoId];
          if (!currentConv) return state;

          const updatedMessages = currentConv.mensajes.map((m) =>
            shouldMark(m) ? { ...m, leido: true } : m,
          );

          return {
            conversations: {
              ...state.conversations,
              [alumnoId]: {
                ...currentConv,
                // marcar_mensajes_leidos marca toda la conversación, también lo no bajado.
                noLeidosSinCargar: marcaStaff ? 0 : currentConv.noLeidosSinCargar,
                unreadCount: contarNoLeidos(
                  { noLeidosSinCargar: marcaStaff ? 0 : currentConv.noLeidosSinCargar },
                  updatedMessages,
                ),
                mensajes: updatedMessages,
              },
            },
          };
        });

        if (hadUnreadTarget && isUuid(convBefore.id) && useOfflineQueueStore.getState().isOnline) {
          const marcar = (supabase: ClienteSupabase) => {
            if (typeof supabase?.rpc !== "function") return;
            Promise.resolve(
              supabase.rpc("marcar_mensajes_leidos", {
                p_conversacion_id: convBefore.id,
              }),
            ).catch(() => {});
          };
          // Con el SDK ya cargado sale en el acto; si no, cuando llega el cliente diferido.
          const cargado = supabaseSiCargado();
          if (cargado) marcar(cargado);
          else void obtenerSupabase().then(marcar, () => {});
        }
      },

      getUnreadStaffCount: (alumnoId?: string) => {
        if (!alumnoId) return 0;
        const conv = get().conversations[alumnoId];
        if (!conv) return 0;
        return conv.mensajes.filter((m) => m.es_staff && !m.leido).length;
      },

      getLatestUnreadStaffMessage: (alumnoId?: string) => {
        if (!alumnoId) return null;
        const conv = get().conversations[alumnoId];
        if (!conv) return null;
        const unreadStaffMsgs = conv.mensajes.filter((m) => m.es_staff && !m.leido);
        return unreadStaffMsgs[unreadStaffMsgs.length - 1] || null;
      },

      getLatestUnreadPushStaffMessage: (alumnoId?: string) => {
        if (!alumnoId) return null;
        const conv = get().conversations[alumnoId];
        if (!conv) return null;
        const unreadPushMsgs = conv.mensajes.filter(
          (m) => m.es_staff && !m.leido && m.requiere_lectura_inicio === true,
        );
        return unreadPushMsgs[unreadPushMsgs.length - 1] || null;
      },

      resetToDefaults: () => {
        set({
          conversations: {},
          alumnoConversacionId: null,
          activeCoachSender: STAFF_COACH_PRINCIPAL,
          isAthleteChatOpen: false,
          chatSyncError: null,
          versionBandeja: null,
          siguienteBandeja: null,
          noLeidosFueraDePagina: 0,
          versionSyncChat: null,
        });
      },
    };
    },
    {
      name: "gozster-chat-store",
      storage: createJSONStorage(() => userScopedStorage),
      // v1: el nombre de respaldo pasó de «Atleta» a «Alumno». Lo guardado gana al sincronizar: sin esto quedaría el viejo.
      version: 1,
      migrate: (guardado) =>
        JSON.parse(JSON.stringify(guardado).replace(/("(?:alumno|remitente)_nombre":)"atleta"/gi, '$1"Alumno"')),
      // El error de sincronización es efímero: nunca se persiste.
      partialize: ({ chatSyncError: _chatSyncError, ...rest }) => rest,
    },
  ),
);

registrarChatStore(useChatStore);

// OPT-01 (GOZS-1652): el alumno pide el bloque `chat` de `sync_alumno`; la versión solo si es suya.
registrarProveedorVersionesSync("chat", (userId) => {
  const { versionSyncChat: v, conversations } = useChatStore.getState();
  return { versiones: { chat: v && v.usuario === userId && conversations[userId] ? v.version : null } };
});

registerScopedStore({
  id: "chat",
  reset: () => {
    useChatStore.setState(useChatStore.getInitialState(), true);
  },
  rehydrate: () => useChatStore.persist.rehydrate(),
});
