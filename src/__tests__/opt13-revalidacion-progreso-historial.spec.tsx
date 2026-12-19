import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1653 (OPT-13): regla de revalidación de Mi progreso y del historial, versión con `sinCambios`,
// "ver más" con cursor y récords calculados en el servidor.

type Res = { data: unknown; error: unknown };

const mocks = vi.hoisted(() => ({
  rpcs: {} as Record<string, Res | ((args: any) => Res)>,
  llamadas: [] as Array<{ fn: string; args: any }>,
  lecturas: [] as string[],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => {
  const cadena = (tabla: string) => {
    mocks.lecturas.push(tabla);
    const b: any = { then: (ok: (r: Res) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) };
    for (const m of ["select", "or", "eq", "gte", "lt", "in", "order", "limit", "maybeSingle"]) b[m] = () => b;
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-000000001653" } }, error: null }) },
      from: cadena,
      rpc: (fn: string, args: any) => {
        mocks.llamadas.push({ fn, args });
        const r = mocks.rpcs[fn];
        return Promise.resolve(typeof r === "function" ? r(args) : r ?? { data: null, error: null });
      },
    },
  };
});

import { render } from "@/test-utils/no-demo-literals";
import { HistorialSesiones } from "@/components/athlete/historial-sesiones";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { MiProgresoData } from "@/lib/mi-progreso";
import type { HistoricalLoadEntry } from "@/types/historial";

const ALUMNO = "00000000-0000-4000-8000-000000001653";
const EJ = "00000000-0000-4000-8000-0000000016e1";
const sid = (n: number) => `00000000-0000-4000-8000-${(0x165300 + n).toString(16).padStart(12, "0")}`;
/** Deja correr las cargas async disparadas por efectos (las RPC simuladas resuelven como promesas). */
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const llamadasA = (fn: string) => mocks.llamadas.filter((l) => l.fn === fn);

const PROGRESO: MiProgresoData = { sesiones_mes: 4, sesiones_mes_anterior: 2, volumen_mes_kg: 900, ejercicios: [] };

/** Sesión remota con la forma de `historial_sesiones_alumno` (día n de noviembre, una serie). */
const remota = (n: number, records = 0, peso = 50) => ({
  id: sid(n),
  alumno_id: ALUMNO,
  dia_id: null,
  fecha: `2026-11-${String(n).padStart(2, "0")}T12:00:00+00:00`,
  estado: "COMPLETADA",
  duracion_minutos: 40,
  volumen_total_kg: 0,
  effective_volume_kg: 0,
  motivo_cambio_dia: null,
  dia_sugerido_id: null,
  records,
  series: [
    {
      id: `ser-${n}`, sesion_id: sid(n), ejercicio_id: EJ, ejercicio_nombre: "Sentadilla", numero_serie: 1,
      peso_kg: peso, reps_hechas: 5, rpe_real: null, completada: true, set_type: "NORMAL", pain_reported: false,
      pain_notes: null, video_url: null, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
    },
  ],
});
const entrada = (n: number): HistoricalLoadEntry =>
  ({
    sesion: { id: sid(n), alumno_id: ALUMNO, fecha: `2026-11-${String(n).padStart(2, "0")}T12:00:00+00:00` },
    series: [],
    records: 0,
  }) as unknown as HistoricalLoadEntry;

beforeEach(() => {
  mocks.rpcs = {};
  mocks.llamadas.length = 0;
  mocks.lecturas.length = 0;
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useAthleteStore.setState({
    miProgreso: null,
    miProgresoVersion: null,
    miProgresoFecha: null,
    miProgresoError: null,
    miProgresoDesactualizado: false,
    historialSesiones: [],
    historialVersion: null,
    historialDesactualizado: false,
    historialHayMas: false,
    historialError: null,
    cargandoHistorial: false,
    syncingSessionId: null,
    versionesSync: { usuario: ALUMNO, plan: null, sesiones: "ses-v1", racha: null },
    currentSession: { ...useAthleteStore.getState().currentSession, studentId: ALUMNO },
  });
});

afterEach(() => vi.restoreAllMocks());

describe("OPT-13 · Mi progreso con versión", () => {
  it("la primera carga no manda versión; guarda la que vuelve y los datos, en 1 sola RPC y sin lecturas de tablas", async () => {
    mocks.rpcs.mi_progreso_alumno = { data: { version: "v1", ...PROGRESO }, error: null };
    await useAthleteStore.getState().cargarMiProgreso();
    expect(llamadasA("mi_progreso_alumno")).toEqual([{ fn: "mi_progreso_alumno", args: {} }]);
    expect(mocks.lecturas).toEqual([]);
    const s = useAthleteStore.getState();
    expect(s.miProgreso).toEqual(PROGRESO);
    expect(s.miProgresoVersion).toBe("v1");
  });

  it("con datos guardados manda la versión y ante sinCambios conserva lo persistido y solo actualiza la fecha", async () => {
    useAthleteStore.setState({ miProgreso: PROGRESO, miProgresoVersion: "v1", miProgresoFecha: "2026-11-01T00:00:00Z", miProgresoDesactualizado: true });
    mocks.rpcs.mi_progreso_alumno = { data: { version: "v1", sinCambios: true }, error: null };
    await useAthleteStore.getState().cargarMiProgreso();
    expect(llamadasA("mi_progreso_alumno")[0]!.args).toEqual({ p_version: "v1" });
    const s = useAthleteStore.getState();
    expect(s.miProgreso).toBe(PROGRESO);
    expect(s.miProgresoFecha).not.toBe("2026-11-01T00:00:00Z");
    expect(s.miProgresoDesactualizado).toBe(false);
  });

  it("servidor sin la migración (PGRST202): usa el respaldo de lecturas y no guarda versión", async () => {
    mocks.rpcs.mi_progreso_alumno = { data: null, error: { code: "PGRST202", message: "x" } };
    await useAthleteStore.getState().cargarMiProgreso();
    expect(mocks.lecturas).toEqual(expect.arrayContaining(["registro_series", "registro_sesiones"]));
    expect(useAthleteStore.getState().miProgreso).toMatchObject({ sesiones_mes: 0, ejercicios: [] });
    expect(useAthleteStore.getState().miProgresoVersion).toBeNull();
  });
});

describe("OPT-13 · la cola marca para revalidar solo cuando envía escrituras propias", () => {
  it("enviar un evento de sesión marca Mi progreso y el historial; enviar un mensaje de chat no", () => {
    useOfflineQueueStore.setState({
      pendingEvents: [
        { id: "chat-1", action: "CHAT_MESSAGE_SENT", payload: {}, createdAt: "" },
        { id: "set-1", action: "WORKOUT_SET_COMPLETED", payload: {}, createdAt: "" },
      ] as any,
    });
    useOfflineQueueStore.getState().removeEvent("chat-1");
    expect(useAthleteStore.getState().miProgresoDesactualizado).toBe(false);
    expect(useAthleteStore.getState().historialDesactualizado).toBe(false);
    useOfflineQueueStore.getState().removeEvent("set-1");
    expect(useAthleteStore.getState().miProgresoDesactualizado).toBe(true);
    expect(useAthleteStore.getState().historialDesactualizado).toBe(true);
  });
});

describe("OPT-13 · historial paginado", () => {
  it("con lo persistido vigente (misma versión de sesiones, sin escrituras) no pide nada; si la versión cambia pide la primera página", async () => {
    useAthleteStore.setState({ historialSesiones: [entrada(20)], historialVersion: "ses-v1" });
    await useAthleteStore.getState().cargarHistorialSesiones();
    expect(llamadasA("historial_sesiones_alumno")).toHaveLength(0);

    mocks.rpcs.historial_sesiones_alumno = { data: { sesiones: [remota(21)], siguiente: null }, error: null };
    useAthleteStore.setState({ versionesSync: { usuario: ALUMNO, plan: null, sesiones: "ses-v2", racha: null } });
    await useAthleteStore.getState().cargarHistorialSesiones();
    expect(llamadasA("historial_sesiones_alumno")).toEqual([{ fn: "historial_sesiones_alumno", args: {} }]);
    expect(useAthleteStore.getState().historialVersion).toBe("ses-v2");
  });

  it("una escritura propia enviada fuerza la primera página aunque la versión conocida no haya cambiado", async () => {
    useAthleteStore.setState({ historialSesiones: [entrada(20)], historialVersion: "ses-v1", historialDesactualizado: true });
    mocks.rpcs.historial_sesiones_alumno = { data: { sesiones: [remota(20)], siguiente: null }, error: null };
    await useAthleteStore.getState().cargarHistorialSesiones();
    expect(llamadasA("historial_sesiones_alumno")).toHaveLength(1);
    expect(useAthleteStore.getState().historialDesactualizado).toBe(false);
  });

  it("ver más pide la página siguiente con el cursor (fecha, id) de la sesión más vieja y la agrega", async () => {
    mocks.rpcs.historial_sesiones_alumno = (args: any) =>
      args.p_antes_id
        ? { data: { sesiones: [remota(3), remota(2)], siguiente: null }, error: null }
        : { data: { sesiones: [remota(5), remota(4)], siguiente: { fecha: remota(4).fecha, id: sid(4) } }, error: null };
    await useAthleteStore.getState().cargarHistorialSesiones();
    expect(useAthleteStore.getState().historialHayMas).toBe(true);

    await useAthleteStore.getState().cargarMasHistorial();
    expect(llamadasA("historial_sesiones_alumno")[1]!.args).toEqual({ p_antes_fecha: remota(4).fecha, p_antes_id: sid(4) });
    const s = useAthleteStore.getState();
    expect(s.historialSesiones.map((h) => h.sesion.id)).toEqual([sid(5), sid(4), sid(3), sid(2)]);
    expect(s.historialHayMas).toBe(false);
  });

  it("lo persistido conserva que hay más cuando se recorta a 20 sesiones", () => {
    const opts = (useAthleteStore as any).persist.getOptions();
    const muchas = Array.from({ length: 25 }, (_, i) => entrada(i + 1));
    const p = opts.partialize({ ...useAthleteStore.getState(), historialSesiones: muchas, historialHayMas: false });
    expect(p.historialSesiones).toHaveLength(20);
    expect(p.historialHayMas).toBe(true);
    expect(p).toHaveProperty("miProgresoVersion");
  });
});

describe("OPT-13 · pantalla de historial", () => {
  it("GIVEN en línea sin escrituras pendientes WHEN pierde y recupera la señal THEN no recarga el historial", async () => {
    // Versión de sesiones desconocida: el store pediría siempre, así que lo que evita la recarga al
    // reconectar es la regla de la pantalla (solo revalida si la cola envió algo).
    useAthleteStore.setState({ versionesSync: null, historialSesiones: [entrada(20)] });
    mocks.rpcs.historial_sesiones_alumno = { data: { sesiones: [remota(20)], siguiente: null }, error: null };
    const ui = render(<HistorialSesiones />);
    await flush();
    expect(llamadasA("historial_sesiones_alumno")).toHaveLength(1); // al montar
    useOfflineQueueStore.setState({ isOnline: false });
    await flush();
    useOfflineQueueStore.setState({ isOnline: true });
    await flush();
    expect(llamadasA("historial_sesiones_alumno")).toHaveLength(1);
    ui.unmount();
  });

  it("al reconectar, si la cola envió una serie, revalida 1 vez cuando la cola queda vacía", async () => {
    useAthleteStore.setState({ historialSesiones: [entrada(20)], historialVersion: "ses-v1" });
    mocks.rpcs.historial_sesiones_alumno = { data: { sesiones: [remota(20)], siguiente: null }, error: null };
    useOfflineQueueStore.setState({
      isOnline: false,
      pendingEvents: [{ id: "set-9", action: "WORKOUT_SET_COMPLETED", payload: {}, createdAt: "" }] as any,
    });
    const ui = render(<HistorialSesiones offline={undefined} />);
    await flush();
    useOfflineQueueStore.setState({ isOnline: true });
    await flush();
    useOfflineQueueStore.getState().removeEvent("set-9"); // la cola lo envió
    await flush();
    expect(llamadasA("historial_sesiones_alumno")).toHaveLength(1);
    ui.unmount();
  });

  it("el chip de PR muestra los récords del servidor y el botón ver más aparece si hay más", async () => {
    // Una sola sesión cargada: contándolo en el teléfono daría 0 PR (no tiene contra qué comparar).
    mocks.rpcs.historial_sesiones_alumno = {
      data: { sesiones: [remota(20, 2)], siguiente: { fecha: remota(20).fecha, id: sid(20) } },
      error: null,
    };
    const ui = render(<HistorialSesiones />);
    await flush();
    const tarjeta = ui.getByTestId(`sesion-card-${sid(20)}`);
    expect(tarjeta.textContent).toContain("2 PR");
    expect(ui.getByTestId("historial-ver-mas")).toBeTruthy();
    ui.unmount();
  });
});
