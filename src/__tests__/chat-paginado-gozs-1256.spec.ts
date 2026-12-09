import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/lib/supabase/client";
import { MENSAJES_POR_PAGINA, ultimoMensajeDe, useChatStore } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

// GOZS-1256: al entrar a Studio el chat pide la bandeja (último mensaje + no leídos) en 1 RPC, sin
// los mensajes de todas las conversaciones. El hilo se pide al abrir la conversación, paginado.
// Se cuentan las peticiones con un cliente falso que aplica los filtros de verdad. Datos inventados.

const N = 6; // conversaciones
const M = 75; // mensajes por conversación (más de 2 páginas)
const COACH = "c0000000-0000-4000-8000-000000001256";
const alumno = (i: number) => `a0000000-0000-4000-8000-00000000125${i}`;
const conv = (i: number) => `b0000000-0000-4000-8000-00000000125${i}`;

type Fila = {
  id: string; conversacion_id: string; remitente_id: string; contenido: string; leido: boolean;
  requiere_lectura_inicio: boolean; created_at: string;
};

const conversaciones = Array.from({ length: N }, (_, i) => ({
  id: conv(i), alumno_id: alumno(i), responsable_id: COACH, estado: "ABIERTA",
  created_at: "2026-11-01T10:00:00.000Z", updated_at: "2026-12-01T10:00:00.000Z",
}));

const mensajes: Fila[] = conversaciones.flatMap((c, i) =>
  Array.from({ length: M }, (_, j) => {
    const delAlumno = j % 3 !== 0;
    return {
      id: `d000000${i}-0000-4000-8000-${String(j).padStart(12, "0")}`,
      conversacion_id: c.id,
      remitente_id: delAlumno ? c.alumno_id : COACH,
      contenido: `Mensaje ${j} de la conversación ${i}`,
      // Los no leídos quedan repartidos: algunos fuera de la primera página.
      leido: !(delAlumno && (j % 5 === 0 || j > M - 4 - i)),
      requiere_lectura_inicio: false,
      created_at: new Date(Date.UTC(2026, 10, 1) + j * 60_000 + i * 1000).toISOString(),
    };
  }),
);

/** Cuenta de hoy (antes de GOZS-1256): no leídos = mensajes del alumno sin leer, sobre todo el hilo. */
const noLeidosHoy = (i: number) =>
  mensajes.filter((m) => m.conversacion_id === conv(i) && !m.leido && m.remitente_id === alumno(i)).length;

/** Lo que devuelve la RPC listar_conversaciones_chat sobre el mismo fixture. */
function resumen() {
  return conversaciones.map((c, i) => {
    const propios = mensajes.filter((m) => m.conversacion_id === c.id);
    const u = propios[propios.length - 1]!;
    return {
      ...c,
      no_leidos: noLeidosHoy(i),
      ultimo_mensaje_id: u.id, ultimo_remitente_id: u.remitente_id, ultimo_contenido: u.contenido,
      ultimo_leido: u.leido, ultimo_requiere_lectura_inicio: false, ultimo_created_at: u.created_at,
    };
  });
}

let peticiones: Array<{ tipo: "rpc" | "from"; nombre: string; filtros: string[] }>;

/** `supabase.from("mensajes")` falso: aplica eq/lt/order/limit sobre el fixture y registra la petición. */
function fakeFrom(tabla: string) {
  const reg = { tipo: "from" as const, nombre: tabla, filtros: [] as string[] };
  peticiones.push(reg);
  let filas: Fila[] = tabla === "mensajes" ? [...mensajes] : [];
  let limite = Infinity;
  const ordenes: Array<{ col: keyof Fila; asc: boolean }> = [];
  const b: any = {
    select: (cols: string) => {
      reg.filtros.push(`select=${cols}`);
      return b;
    },
    eq: (col: keyof Fila, v: string) => {
      reg.filtros.push(`${String(col)}=eq.${v}`);
      filas = filas.filter((f) => f[col] === v);
      return b;
    },
    lt: (col: keyof Fila, v: string) => {
      reg.filtros.push(`${String(col)}=lt.${v}`);
      filas = filas.filter((f) => String(f[col]) < v);
      return b;
    },
    order: (col: keyof Fila, o?: { ascending?: boolean }) => {
      ordenes.push({ col, asc: o?.ascending !== false });
      return b;
    },
    limit: (n: number) => {
      reg.filtros.push(`limit=${n}`);
      limite = n;
      return b;
    },
    then: (ok: any, err: any) => {
      const orden = [...filas].sort((x, y) => {
        for (const { col, asc } of ordenes) {
          const c = String(x[col]).localeCompare(String(y[col]));
          if (c !== 0) return asc ? c : -c;
        }
        return 0;
      });
      return Promise.resolve({ data: orden.slice(0, limite), error: null }).then(ok, err);
    },
  };
  return b;
}

beforeEach(() => {
  peticiones = [];
  useChatStore.getState().resetToDefaults();
  useChatStore.setState({ staffCoaches: [] });
  useOfflineQueueStore.setState({ isOnline: true });
  vi.spyOn(supabase, "rpc").mockImplementation(((nombre: string) => {
    peticiones.push({ tipo: "rpc", nombre, filtros: [] });
    if (nombre === "listar_conversaciones_chat") return Promise.resolve({ data: resumen(), error: null });
    return Promise.resolve({ data: 0, error: null });
  }) as any);
  vi.spyOn(supabase, "from").mockImplementation(fakeFrom as any);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1256: bandeja del chat sin descargar los mensajes", () => {
  it(`GIVEN ${N} conversaciones de ${M} mensajes WHEN abre Studio THEN 1 RPC de resumen y 0 lecturas de mensajes`, async () => {
    await useChatStore.getState().syncWithSupabase();

    expect(peticiones).toEqual([{ tipo: "rpc", nombre: "listar_conversaciones_chat", filtros: [] }]);
    const st = useChatStore.getState();
    expect(Object.keys(st.conversations)).toHaveLength(N);
    for (let i = 0; i < N; i += 1) {
      const c = st.conversations[alumno(i)]!;
      // Ningún mensaje descargado; la bandeja usa el último del resumen.
      expect(c.mensajes).toEqual([]);
      expect(c.mensajesCargados).toBe(false);
      expect(ultimoMensajeDe(c)?.contenido).toBe(`Mensaje ${M - 1} de la conversación ${i}`);
      // Los no leídos coinciden con la cuenta de hoy sobre el hilo completo.
      expect(c.unreadCount).toBe(noLeidosHoy(i));
      expect(c.unreadCount).toBeGreaterThan(0);
    }
  });

  it("WHEN abre una conversación THEN pide solo sus mensajes, paginados, y los no leídos siguen iguales", async () => {
    await useChatStore.getState().syncWithSupabase();
    peticiones = [];

    await useChatStore.getState().cargarMensajes(alumno(2));
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0]!.nombre).toBe("mensajes");
    expect(peticiones[0]!.filtros).toContain(`conversacion_id=eq.${conv(2)}`);
    expect(peticiones[0]!.filtros).toContain(`limit=${MENSAJES_POR_PAGINA + 1}`);

    let c = useChatStore.getState().conversations[alumno(2)]!;
    expect(c.mensajes).toHaveLength(MENSAJES_POR_PAGINA);
    expect(c.mensajes.every((m) => m.conversacion_id === conv(2))).toBe(true);
    // Los más nuevos, en orden cronológico.
    expect(c.mensajes.at(-1)?.contenido).toBe(`Mensaje ${M - 1} de la conversación 2`);
    expect(c.mensajes.map((m) => m.created_at)).toEqual([...c.mensajes.map((m) => m.created_at)].sort());
    expect(c.hayMasMensajes).toBe(true);
    expect(c.unreadCount).toBe(noLeidosHoy(2));

    // Página anterior: filtra por fecha del más viejo cargado.
    peticiones = [];
    await useChatStore.getState().cargarMensajes(alumno(2), { anteriores: true });
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0]!.filtros.some((f) => f.startsWith("created_at=lt."))).toBe(true);
    c = useChatStore.getState().conversations[alumno(2)]!;
    expect(c.mensajes).toHaveLength(2 * MENSAJES_POR_PAGINA);

    await useChatStore.getState().cargarMensajes(alumno(2), { anteriores: true });
    c = useChatStore.getState().conversations[alumno(2)]!;
    expect(c.mensajes).toHaveLength(M);
    expect(new Set(c.mensajes.map((m) => m.id)).size).toBe(M);
    expect(c.hayMasMensajes).toBe(false);
    // Con el hilo completo el recuento local coincide con el del servidor.
    expect(c.unreadCount).toBe(noLeidosHoy(2));

    // Las demás conversaciones no se descargaron.
    expect(useChatStore.getState().conversations[alumno(3)]!.mensajes).toEqual([]);
  });

  it("GIVEN el hilo parcial WHEN el staff lo lee THEN marca todo en el servidor y los no leídos quedan en 0", async () => {
    await useChatStore.getState().syncWithSupabase();
    peticiones = [];
    // Aún sin cargar mensajes: igual hay no leídos en el servidor, así que se llama a la RPC.
    useChatStore.getState().markAsRead(alumno(1), "STAFF");
    expect(peticiones.map((p) => p.nombre)).toEqual(["marcar_mensajes_leidos"]);
    expect(useChatStore.getState().conversations[alumno(1)]!.unreadCount).toBe(0);
  });

  it("GIVEN el hilo parcial WHEN llega por Realtime un mensaje nuevo del alumno THEN suma 1 sin perder los no cargados", async () => {
    await useChatStore.getState().syncWithSupabase();
    await useChatStore.getState().cargarMensajes(alumno(4));
    const antes = useChatStore.getState().conversations[alumno(4)]!.unreadCount;

    let onInsert: ((p: unknown) => void) | undefined;
    const canal: any = {
      on: (_e: string, f: { event: string }, cb: (p: unknown) => void) => {
        if (f.event === "INSERT") onInsert = cb;
        return canal;
      },
      subscribe: () => canal,
    };
    vi.spyOn(supabase, "channel").mockReturnValue(canal);
    vi.spyOn(supabase, "removeChannel").mockResolvedValue("ok" as any);
    const cerrar = useChatStore.getState().subscribeToRealtime();
    onInsert!({
      new: {
        id: "e0000000-0000-4000-8000-000000001256", conversacion_id: conv(4), remitente_id: alumno(4),
        contenido: "¿Mañana entreno?", leido: false, created_at: "2026-12-09T10:00:00.000Z",
      },
    });
    cerrar();
    const c = useChatStore.getState().conversations[alumno(4)]!;
    expect(c.unreadCount).toBe(antes + 1);
    expect(ultimoMensajeDe(c)?.contenido).toBe("¿Mañana entreno?");
  });

  it("con alumnoId (Athlete App) sigue pidiendo el hilo de esa conversación, no la bandeja", async () => {
    await useChatStore.getState().syncWithSupabase(alumno(0));
    expect(peticiones.map((p) => `${p.tipo}:${p.nombre}`)).toEqual(["from:conversaciones"]);
  });
});
