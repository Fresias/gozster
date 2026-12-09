import * as React from "react";
import { render } from "@/test-utils/no-demo-literals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1256 (frontend): pruebas que cuentan peticiones de Inicio (dedupe), Agenda (rango) y Chat.

type Llamada = { tabla: string; filtros: Array<[string, ...unknown[]]> };

const reg = vi.hoisted(() => ({
  from: [] as Array<{ tabla: string; filtros: Array<[string, ...unknown[]]> }>,
  rpc: [] as Array<{ nombre: string; args: unknown }>,
  respuestas: {} as Record<string, (filtros: Array<[string, ...unknown[]]>) => { data: unknown; error: unknown }>,
  rpcRespuestas: {} as Record<string, { data: unknown; error: unknown }>,
}));

function crearCliente() {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1" } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from(tabla: string) {
      const llamada: Llamada = { tabla, filtros: [] };
      reg.from.push(llamada);
      const builder: any = {
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve(reg.respuestas[tabla]?.(llamada.filtros) ?? { data: [], error: null }).then(ok, ko),
      };
      for (const m of ["select", "eq", "in", "or", "gte", "lt", "order", "limit", "neq", "is", "maybeSingle", "single"]) {
        builder[m] = (...args: unknown[]) => {
          llamada.filtros.push([m, ...args]);
          return builder;
        };
      }
      return builder;
    },
    rpc(nombre: string, args?: unknown) {
      reg.rpc.push({ nombre, args });
      return Promise.resolve(reg.rpcRespuestas[nombre] ?? { data: [], error: null });
    },
    channel: () => {
      const canal: any = { on: () => canal, subscribe: () => canal, unsubscribe: vi.fn() };
      return canal;
    },
    removeChannel: vi.fn(),
  } as any;
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => crearCliente(),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => (crearCliente() as any)[k as string] }),
}));

import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { DEMO_GIMNASIO } from "@/__tests__/fixtures/coach-demo-dataset";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useClasesStore } from "@/store/use-clases-store";
import { useChatStore } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { rangoAgenda } from "@/lib/clases";

const leidas = (tabla: string) => reg.from.filter((l) => l.tabla === tabla);
const rpcs = (nombre: string) => reg.rpc.filter((r) => r.nombre === nombre);

beforeEach(() => {
  reg.from.length = 0;
  reg.rpc.length = 0;
  reg.respuestas = {};
  reg.rpcRespuestas = {};
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1256 · Inicio: v_dolor_activo y obtener_kpis_negocio se piden 1 vez por carga", () => {
  it("GIVEN /studio en frío con hidratación del store (isLiveDatabase false→true) THEN 1 petición de cada una", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: false });
    const dataset = {
      alumnos: DEMO_GIMNASIO.alumnos,
      planes: DEMO_GIMNASIO.planes,
      dias: DEMO_GIMNASIO.dias,
      ejerciciosEnRutina: DEMO_GIMNASIO.ejerciciosEnRutina,
      ejercicios: DEMO_GIMNASIO.ejercicios,
    };
    const ui = <CoachStudioView initialDataset={dataset} coachName="Coach" userRole="ENTRENADOR" userId="coach-1" />;
    const { rerender } = render(ui);
    await new Promise((r) => setTimeout(r, 0));
    // La hidratación del store cambia store.isLiveDatabase: antes repetía las dos lecturas.
    useCoachStudioStore.setState({ isLiveDatabase: true });
    rerender(ui);
    await new Promise((r) => setTimeout(r, 0));

    expect(leidas("v_dolor_activo")).toHaveLength(1);
    expect(rpcs("obtener_kpis_negocio")).toHaveLength(1);
  });
});

describe("GOZS-1256 · Agenda: lectura acotada al rango visible, una sola vez", () => {
  const claseId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  function clase(n: number, inicio: string, duracion = 60) {
    return {
      id: claseId(n),
      horario_id: null,
      actividad: "FUNCIONAL",
      inicio,
      duracion_minutos: duracion,
      capacidad: 10,
      estado: "PROGRAMADA",
      motivo_cancelacion: null,
      nota: null,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    };
  }

  /** Aplica gte/lt reales sobre `inicio` para que el borde del rango dependa del filtro enviado. */
  function aplicarRango(filas: any[], filtros: Array<[string, ...unknown[]]>, campo: (f: any) => string) {
    return filas.filter((f) =>
      filtros.every(([m, col, val]) => {
        if (m !== "gte" && m !== "lt") return true;
        const t = new Date(campo(f)).getTime();
        const v = new Date(val as string).getTime();
        return m === "gte" ? t >= v : t < v;
      }),
    );
  }

  beforeEach(() => {
    useClasesStore.setState({ clases: [], agendaReservas: [], profesoresPorClase: {}, rangoAgenda: null });
  });

  it("rangoAgenda: la semana va de lunes a lunes (7 días) y el mes cubre la grilla completa", () => {
    const sem = rangoAgenda("semana", new Date("2026-12-09T15:00:00Z"));
    expect((sem.hasta.getTime() - sem.desde.getTime()) / 86_400_000).toBeCloseTo(7, 1);
    const mes = rangoAgenda("mes", new Date("2026-12-09T15:00:00Z"));
    const dias = (mes.hasta.getTime() - mes.desde.getTime()) / 86_400_000;
    expect([35, 42]).toContain(Math.round(dias));
    expect(mes.desde.getTime()).toBeLessThanOrEqual(new Date("2026-12-01T03:00:00Z").getTime());
  });

  it("GIVEN una semana THEN clases, reservas y clases_profesores se piden 1 vez con filtro de rango y no se repiten", async () => {
    const rango = rangoAgenda("semana", new Date("2026-12-09T15:00:00Z"));
    const dentro = clase(1, "2026-12-10T21:00:00Z");
    reg.respuestas.clases = (f) => ({ data: aplicarRango([dentro, clase(2, "2026-10-01T12:00:00Z")], f, (c) => c.inicio), error: null });

    await useClasesStore.getState().cargarAgenda({ desde: rango.desde, hasta: rango.hasta });

    expect(leidas("clases")).toHaveLength(1);
    expect(leidas("reservas")).toHaveLength(1);
    expect(leidas("clases_profesores")).toHaveLength(1);
    for (const tabla of ["clases", "reservas", "clases_profesores"]) {
      const filtros = leidas(tabla)[0]!.filtros.map(([m]) => m);
      expect(filtros).toContain("gte");
      expect(filtros).toContain("lt");
    }
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([dentro.id]);

    // Mismo rango (o uno contenido): el store no vuelve a pedir.
    await useClasesStore.getState().cargarAgenda({ desde: rango.desde, hasta: rango.hasta });
    expect(leidas("clases")).toHaveLength(1);
    // Reintentar fuerza una lectura nueva.
    await useClasesStore.getState().cargarAgenda({ desde: rango.desde, hasta: rango.hasta, forzar: true });
    expect(leidas("clases")).toHaveLength(2);
  });

  it("TRAMPA: una clase que empieza antes del borde del rango y termina dentro aparece", async () => {
    const rango = rangoAgenda("semana", new Date("2026-12-09T15:00:00Z"));
    // Empieza 30 min antes del lunes 00:00 y dura 90 min: termina a las 01:00 del lunes.
    const cruza = clase(3, new Date(rango.desde.getTime() - 30 * 60_000).toISOString(), 90);
    const lejos = clase(4, new Date(rango.desde.getTime() - 5 * 86_400_000).toISOString());
    reg.respuestas.clases = (f) => ({ data: aplicarRango([cruza, lejos], f, (c) => c.inicio), error: null });

    await useClasesStore.getState().cargarAgenda({ desde: rango.desde, hasta: rango.hasta });

    const ids = useClasesStore.getState().clases.map((c) => c.id);
    expect(ids).toContain(cruza.id);
    expect(ids).not.toContain(lejos.id);
  });
});

describe("GOZS-1256 · Chat: lista con último mensaje y no leídos; mensajes al abrir, paginados", () => {
  const ALUMNO = "11111111-1111-4111-8111-111111111111";
  const COACH = "22222222-2222-4222-8222-222222222222";
  const CONV = "33333333-3333-4333-8333-333333333333";

  const fila = (n: number) => ({
    id: `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`,
    conversacion_id: CONV,
    remitente_id: n % 2 === 0 ? COACH : ALUMNO,
    contenido: `msg ${n}`,
    leido: false,
    requiere_lectura_inicio: false,
    created_at: `2026-12-0${(n % 9) + 1}T10:00:00Z`,
  });

  beforeEach(() => {
    useChatStore.getState().resetToDefaults();
    reg.rpcRespuestas.resumen_conversaciones = {
      data: [
        {
          id: CONV,
          alumno_id: ALUMNO,
          responsable_id: COACH,
          estado: "ABIERTA",
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-09T10:00:00Z",
          no_leidos: 7,
          ultimo_mensaje_id: fila(99).id,
          ultimo_remitente_id: ALUMNO,
          ultimo_contenido: "último",
          ultimo_leido: false,
          ultimo_requiere_lectura_inicio: false,
          ultimo_created_at: "2026-12-09T10:00:00Z",
        },
      ],
      error: null,
    };
  });

  it("GIVEN el coach abre Studio THEN 1 RPC y 0 lecturas de mensajes ni de conversaciones con mensajes anidados; no leídos = RPC", async () => {
    await useChatStore.getState().syncWithSupabase();

    expect(rpcs("resumen_conversaciones")).toHaveLength(1);
    expect(leidas("mensajes")).toHaveLength(0);
    expect(leidas("conversaciones")).toHaveLength(0);
    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.unreadCount).toBe(7);
    expect(conv.mensajes.map((m) => m.contenido)).toEqual(["último"]);
  });

  it("GIVEN una conversación abierta THEN pide 1 página con límite y cursor; reabrir no repite; 'anteriores' usa el cursor", async () => {
    await useChatStore.getState().syncWithSupabase();
    const pagina = Array.from({ length: 31 }, (_, i) => fila(100 + i)).reverse();
    reg.respuestas.mensajes = () => ({ data: pagina, error: null });

    await useChatStore.getState().cargarMensajes(ALUMNO);
    await useChatStore.getState().cargarMensajes(ALUMNO);

    expect(leidas("mensajes")).toHaveLength(1);
    const f = leidas("mensajes")[0]!.filtros;
    expect(f.find(([m]) => m === "limit")?.[1]).toBe(31); // 30 + 1 para saber si hay más
    expect(f.some(([m, c, v]) => m === "eq" && c === "conversacion_id" && v === CONV)).toBe(true);
    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.cursorAnteriores).not.toBeNull();
    expect(conv.mensajes.length).toBeLessThanOrEqual(31); // 30 de la página + el último del resumen

    reg.respuestas.mensajes = () => ({ data: [fila(1)], error: null });
    await useChatStore.getState().cargarMensajes(ALUMNO, { anteriores: true });
    expect(leidas("mensajes")).toHaveLength(2);
    expect(leidas("mensajes")[1]!.filtros.some(([m]) => m === "or")).toBe(true);
    expect(useChatStore.getState().conversations[ALUMNO]!.cursorAnteriores).toBeNull();
  });

  it("TRAMPA RLS: si RLS no devuelve conversaciones ajenas, la lista queda vacía (no se inventan)", async () => {
    reg.rpcRespuestas.resumen_conversaciones = { data: [], error: null };
    await useChatStore.getState().syncWithSupabase();
    expect(useChatStore.getState().conversations).toEqual({});
  });
});
