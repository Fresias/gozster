/**
 * GOZS-1256 · UI: cuenta de peticiones de Inicio (dedupe), Agenda por rango y chat paginado.
 * Antes → después (fixtures de este spec):
 *   Inicio en frío: v_dolor_activo 2 → 1, obtener_kpis_negocio 2 → 1.
 *   Agenda: clases/reservas/clases_profesores sin filtro, servidor + navegador → 1 lectura con rango.
 *   Chat: conversaciones?select=…,mensajes(…) (todos los mensajes) → 1 RPC de lista + 1 RPC por página.
 */
import * as React from "react";
import { render } from "@/test-utils/no-demo-literals";
import { beforeEach, describe, expect, it, vi } from "vitest";

const peticiones = vi.hoisted(() => ({
  vistas: [] as string[],
  rpcs: [] as Array<{ fn: string; args: unknown }>,
  tablas: [] as Array<{ tabla: string; filtros: Array<[string, string, unknown]> }>,
  respuestasRpc: {} as Record<string, unknown>,
  respuestasTabla: {} as Record<string, unknown[]>,
}));

function crearBuilder(tabla: string) {
  const registro = { tabla, filtros: [] as Array<[string, string, unknown]> };
  peticiones.tablas.push(registro);
  if (tabla === "v_dolor_activo") peticiones.vistas.push(tabla);
  const data = () => peticiones.respuestasTabla[tabla] ?? [];
  const builder: any = {
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve({ data: data(), error: null }).then(ok, ko),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  for (const m of ["select", "order", "or", "limit", "is", "neq"]) builder[m] = () => builder;
  for (const m of ["gte", "lt", "eq", "in"]) {
    builder[m] = (col: string, valor: unknown) => {
      registro.filtros.push([m, col, valor]);
      return builder;
    };
  }
  return builder;
}

const clienteFalso = vi.hoisted(() => ({
  from: null as unknown as (t: string) => unknown,
  rpc: null as unknown as (fn: string, args?: unknown) => unknown,
}));

function instalarCliente() {
  clienteFalso.from = (t: string) => crearBuilder(t);
  clienteFalso.rpc = (fn: string, args?: unknown) => {
    peticiones.rpcs.push({ fn, args });
    const res = peticiones.respuestasRpc[fn];
    return Promise.resolve({ data: typeof res === "function" ? (res as any)(args) : (res ?? []), error: null });
  };
}

vi.mock("@/lib/supabase/client", () => {
  const supabase = {
    from: (t: string) => clienteFalso.from(t),
    rpc: (fn: string, args?: unknown) => clienteFalso.rpc(fn, args),
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "coach-1" } }, error: null }),
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
    },
    channel: () => ({ on: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => Promise.resolve(),
  };
  return { supabase, createClient: () => supabase };
});
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    from: (t: string) => clienteFalso.from(t),
    rpc: (fn: string, args?: unknown) => clienteFalso.rpc(fn, args),
    auth: { getUser: () => Promise.resolve({ data: { user: { id: "coach-1" } }, error: null }) },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => clienteFalso.from(t),
    rpc: (fn: string, args?: unknown) => clienteFalso.rpc(fn, args),
    auth: { getUser: () => Promise.resolve({ data: { user: { id: "coach-1", app_metadata: { rol: "ENTRENADOR" } } }, error: null }) },
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { claseTocaRango, inicioMinimoClases, rangoAgendaMes } from "@/lib/clases";
import { marcarRangoAgendaCargado, useClasesStore } from "@/store/use-clases-store";
import { useChatStore } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useCoachStudioStore } from "@/store/use-coach-studio";

const rpcsDe = (fn: string) => peticiones.rpcs.filter((r) => r.fn === fn);
const tablasDe = (t: string) => peticiones.tablas.filter((r) => r.tabla === t);

beforeEach(() => {
  peticiones.vistas.length = 0;
  peticiones.rpcs.length = 0;
  peticiones.tablas.length = 0;
  peticiones.respuestasRpc = {};
  peticiones.respuestasTabla = {};
  instalarCliente();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

describe("GOZS-1256 · Inicio: dedupe en frío", () => {
  it("GIVEN /studio en frío THEN v_dolor_activo y obtener_kpis_negocio se piden 1 vez cada una", async () => {
    const { CoachStudioView } = await import("@/components/coach/coach-studio-view");
    useCoachStudioStore.setState({ isLiveDatabase: false });
    // Sin sleeps: se espera a que lleguen las lecturas y luego se cede el hilo unas veces para detectar repeticiones.
    const flush = async () => {
      await vi.waitFor(() => expect(rpcsDe("obtener_kpis_negocio").length).toBeGreaterThan(0));
      for (let i = 0; i < 50; i++) await Promise.resolve();
    };
    {
      render(
        <CoachStudioView
          coachName="Coach"
          initialDataset={{ alumnos: [], ejercicios: [] } as any}
          estancados={[]}
          userRole="ENTRENADOR"
          userId="coach-1"
        />,
      );
    }
    await flush();
    // Un cambio de store (isLiveDatabase pasa a true tras hidratar) no debe repetir las lecturas.
    useCoachStudioStore.setState({ isLiveDatabase: true });
    await flush();
    expect(peticiones.vistas.length).toBe(1);
    expect(rpcsDe("obtener_kpis_negocio").length).toBe(1);
  });
});

describe("GOZS-1256 · Agenda: lectura acotada y una sola vez", () => {
  const rango = rangoAgendaMes(new Date("2026-12-09T15:00:00Z"));

  it("rangoAgendaMes cubre la grilla de semanas completas del mes (hasta exclusivo)", () => {
    expect(rango.desde.getTime()).toBeLessThan(new Date("2026-12-01T03:00:00Z").getTime());
    expect(rango.hasta.getTime()).toBeGreaterThan(new Date("2026-12-31T03:00:00Z").getTime());
    expect(rango.hasta.getTime() - rango.desde.getTime()).toBe(5 * 7 * 86_400_000);
  });

  it("ESCENARIO TRAMPA: la clase que empieza antes del rango y termina dentro aparece; la que termina justo al inicio no", () => {
    const antes = new Date(rango.desde.getTime() - 30 * 60_000).toISOString();
    expect(claseTocaRango({ inicio: antes, duracion_minutos: 60 }, rango)).toBe(true);
    const terminaEnElBorde = new Date(rango.desde.getTime() - 60 * 60_000).toISOString();
    expect(claseTocaRango({ inicio: terminaEnElBorde, duracion_minutos: 60 }, rango)).toBe(false);
    const empiezaEnHasta = rango.hasta.toISOString();
    expect(claseTocaRango({ inicio: empiezaEnHasta, duracion_minutos: 60 }, rango)).toBe(false);
    // El filtro del servidor deja pasar la que empieza antes (margen) para que el borde no se pierda.
    expect(inicioMinimoClases(rango).getTime()).toBeLessThan(new Date(antes).getTime());
  });

  it("cargarAgenda: clases, reservas y clases_profesores llevan filtro de rango; el borde se conserva y no se repite", async () => {
    const claseBorde = {
      id: "c1", actividad: "BOXEO", duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA",
      inicio: new Date(rango.desde.getTime() - 30 * 60_000).toISOString(),
      horario_id: null, motivo_cancelacion: null, nota: null, created_at: "", updated_at: "",
    };
    const claseFuera = { ...claseBorde, id: "c2", inicio: new Date(rango.desde.getTime() - 5 * 3_600_000).toISOString() };
    peticiones.respuestasTabla.clases = [claseBorde, claseFuera];
    useClasesStore.setState({ clases: [], agendaReservas: [], testAhora: "2026-12-09T15:00:00Z" } as any);
    marcarRangoAgendaCargado({ desde: new Date(0), hasta: new Date(1) }); // otro rango: no cubre el pedido

    await useClasesStore.getState().cargarAgenda(rango);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual(["c1"]);
    for (const t of ["clases", "reservas", "clases_profesores"]) {
      expect(tablasDe(t).length, t).toBe(1);
    }
    const colClases = tablasDe("clases")[0]!.filtros.map(([op, col]) => `${op}:${col}`);
    expect(colClases).toEqual(["gte:inicio", "lt:inicio"]);
    const colReservas = tablasDe("reservas")[0]!.filtros.map(([op, col]) => `${op}:${col}`);
    expect(colReservas).toEqual(["gte:clases.inicio", "lt:clases.inicio"]);

    // Mismo rango (o uno interno) otra vez: 0 peticiones nuevas.
    await useClasesStore.getState().cargarAgenda(rango);
    await useClasesStore.getState().cargarAgenda({ desde: rango.desde, hasta: new Date(rango.desde.getTime() + 7 * 86_400_000) });
    expect(tablasDe("clases").length).toBe(1);
    expect(tablasDe("reservas").length).toBe(1);
  });

  it("si el servidor ya trajo el rango, el navegador no pide clases ni reservas", async () => {
    marcarRangoAgendaCargado(rango);
    await useClasesStore.getState().cargarAgenda(rango);
    expect(tablasDe("clases").length).toBe(0);
    expect(tablasDe("reservas").length).toBe(0);
    expect(tablasDe("clases_profesores").length).toBe(0);
  });
});

describe("GOZS-1256 · Chat: lista sin mensajes y páginas al abrir", () => {
  const ALUMNO = "11111111-1111-4111-8111-111111111111";
  const CONV = "22222222-2222-4222-8222-222222222222";
  const msg = (n: number, remitente = ALUMNO, leido = false) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    conversacion_id: CONV,
    remitente_id: remitente,
    contenido: `m${n}`,
    leido,
    requiere_lectura_inicio: false,
    created_at: new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString(),
  });

  beforeEach(() => useChatStore.getState().resetToDefaults());

  it("syncWithSupabase hace 1 RPC de lista (último mensaje y no leídos), sin leer conversaciones/mensajes", async () => {
    const ultimo = msg(120);
    peticiones.respuestasRpc.listar_conversaciones_chat = [
      {
        id: CONV, alumno_id: ALUMNO, responsable_id: null, estado: "ABIERTA",
        created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T14:00:00Z",
        ultimo_mensaje_id: ultimo.id, ultimo_mensaje_remitente_id: ALUMNO, ultimo_mensaje_contenido: "m120",
        ultimo_mensaje_leido: false, ultimo_mensaje_requiere_lectura_inicio: false, ultimo_mensaje_created_at: ultimo.created_at,
        no_leidos_alumno: 7, no_leidos_staff: 2,
      },
    ];
    await useChatStore.getState().syncWithSupabase();
    expect(rpcsDe("listar_conversaciones_chat").length).toBe(1);
    expect(tablasDe("conversaciones").length).toBe(0);
    expect(tablasDe("mensajes").length).toBe(0);
    expect(rpcsDe("listar_mensajes_conversacion").length).toBe(0);
    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes.map((m) => m.contenido)).toEqual(["m120"]);
    expect(conv.unreadCount).toBe(7); // los no leídos salen del servidor, no de los mensajes cargados
    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO)).toBe(2);
  });

  it("abrir la conversación pide la primera página y «anteriores» la siguiente, con cursor", async () => {
    const pagina1 = Array.from({ length: 50 }, (_, i) => msg(120 - i)); // más nuevos primero
    const pagina2 = [msg(70), msg(69)];
    peticiones.respuestasRpc.listar_mensajes_conversacion = (args: any) => (args.p_antes_de ? pagina2 : pagina1);
    peticiones.respuestasRpc.listar_conversaciones_chat = [
      {
        id: CONV, alumno_id: ALUMNO, responsable_id: null, estado: "ABIERTA",
        created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T14:00:00Z",
        ultimo_mensaje_id: pagina1[0]!.id, ultimo_mensaje_remitente_id: ALUMNO, ultimo_mensaje_contenido: "m120",
        ultimo_mensaje_leido: false, ultimo_mensaje_requiere_lectura_inicio: false, ultimo_mensaje_created_at: pagina1[0]!.created_at,
        no_leidos_alumno: 1, no_leidos_staff: 0,
      },
    ];
    await useChatStore.getState().syncWithSupabase();
    await useChatStore.getState().cargarMensajes(ALUMNO);
    expect(rpcsDe("listar_mensajes_conversacion").length).toBe(1);
    expect((rpcsDe("listar_mensajes_conversacion")[0]!.args as any).p_limite).toBe(50);
    let conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(50);
    expect(conv.mensajes[0]!.contenido).toBe("m71"); // del más viejo al más nuevo
    expect(conv.cursorMensajes).not.toBeNull();

    await useChatStore.getState().cargarMensajes(ALUMNO, true);
    const segunda = rpcsDe("listar_mensajes_conversacion")[1]!.args as any;
    expect(segunda.p_antes_de).toBe(pagina1[49]!.created_at);
    expect(segunda.p_antes_de_id).toBe(pagina1[49]!.id);
    conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(52);
    expect(conv.cursorMensajes).toBeNull(); // página corta: no hay más
    await useChatStore.getState().cargarMensajes(ALUMNO, true);
    expect(rpcsDe("listar_mensajes_conversacion").length).toBe(2); // sin cursor no hay petición
  });

  it("markAsRead del staff deja los no leídos del alumno en 0 aunque haya mensajes sin cargar", async () => {
    peticiones.respuestasRpc.listar_conversaciones_chat = [
      {
        id: CONV, alumno_id: ALUMNO, responsable_id: null, estado: "ABIERTA",
        created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T14:00:00Z",
        ultimo_mensaje_id: null, ultimo_mensaje_remitente_id: null, ultimo_mensaje_contenido: null,
        ultimo_mensaje_leido: null, ultimo_mensaje_requiere_lectura_inicio: null, ultimo_mensaje_created_at: null,
        no_leidos_alumno: 4, no_leidos_staff: 0,
      },
    ];
    await useChatStore.getState().syncWithSupabase();
    expect(useChatStore.getState().conversations[ALUMNO]!.unreadCount).toBe(4);
    useChatStore.getState().markAsRead(ALUMNO, "STAFF");
    expect(useChatStore.getState().conversations[ALUMNO]!.unreadCount).toBe(0);
    expect(rpcsDe("marcar_mensajes_leidos").length).toBe(1);
  });
});
