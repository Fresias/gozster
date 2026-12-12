import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  crearReporteWebVitals,
  normalizarRutaVitals,
  type DepsReporteVitals,
} from "@/lib/web-vitals-reporte";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

// GOZS-1436 (T-03): Web Vitals reales a la tabla `web_vitals`, sin datos personales.
// Trampa 1: si el destino falla, la app no muestra error, no reintenta en bucle y no usa la cola offline.
// Trampa 2: un uuid en la URL (`?ficha=<uuid>` o en el path) nunca viaja.

const UUID = "5f0c2a8e-1b3d-4e6f-9a7b-0c1d2e3f4a5b";
const URL_SUPABASE = "https://proyecto.supabase.co";
const TOKEN = "jwt-del-entrenador";

function metrica(name: string, value: number, extra: Record<string, unknown> = {}) {
  return { name, value, rating: "good", navigationType: "navigate", ...extra };
}

function montar(over: Partial<DepsReporteVitals> = {}) {
  const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
  const deps: DepsReporteVitals = {
    fetch: fetchMock as unknown as typeof fetch,
    supabaseUrl: URL_SUPABASE,
    anonKey: "anon-key",
    buildSha: "abc1234",
    obtenerToken: async () => TOKEN,
    estaOnline: () => true,
    ...over,
  };
  return { reporte: crearReporteWebVitals(deps), fetchMock: (over.fetch ?? fetchMock) as ReturnType<typeof vi.fn> };
}

// El `.catch` del fetch rechazado corre en microtareas; no hace falta esperar al reloj.
async function vaciarMicrotareas() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function filasEnviadas(fetchMock: ReturnType<typeof vi.fn>, llamada = 0) {
  const init = fetchMock.mock.calls[llamada]![1] as RequestInit;
  return JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
}

describe("GOZS-1436 · normalizarRutaVitals", () => {
  it("quita query, hash e ids del path y reconoce la superficie", () => {
    expect(normalizarRutaVitals(`https://app.test/studio/agenda?ficha=${UUID}#x`)).toEqual({
      superficie: "studio",
      ruta: "/studio/agenda",
    });
    expect(normalizarRutaVitals(`https://app.test/studio/alumnos/${UUID}/plan/42`)).toEqual({
      superficie: "studio",
      ruta: "/studio/alumnos/:id/plan/:id",
    });
    expect(normalizarRutaVitals("https://app.test/athlete")).toEqual({ superficie: "athlete", ruta: "/athlete" });
  });

  it("fuera de Studio y Athlete no se reporta", () => {
    expect(normalizarRutaVitals("https://app.test/login?redirectTo=/studio")).toBeNull();
    expect(normalizarRutaVitals("https://app.test/studiox")).toBeNull();
    expect(normalizarRutaVitals("no es una url")).toBeNull();
  });
});

describe("GOZS-1436 · reporte de Web Vitals", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ pendingEvents: [], syncError: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GIVEN /studio/agenda WHEN se envía THEN viajan LCP, INP, TTFB y CLS con la ruta, sin user_id", async () => {
    const { reporte, fetchMock } = montar();
    const url = "https://app.test/studio/agenda";
    await reporte.registrar(metrica("TTFB", 180.4), url);
    await reporte.registrar(metrica("LCP", 2100.7), url);
    await reporte.registrar(metrica("INP", 96), url);
    await reporte.registrar(metrica("CLS", 0.02), url);
    await reporte.registrar(metrica("FCP", 900), url); // no se reporta
    reporte.enviar();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [destino, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(destino).toBe(`${URL_SUPABASE}/rest/v1/web_vitals`);
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers.Prefer).toBe("return=minimal");

    const filas = filasEnviadas(fetchMock);
    expect(filas.map((f) => f.metrica)).toEqual(["TTFB", "LCP", "INP", "CLS"]);
    expect(filas[1]).toEqual({
      superficie: "studio",
      ruta: "/studio/agenda",
      metrica: "LCP",
      valor: 2100.7,
      rating: "good",
      tipo_navegacion: "navigate",
      build_sha: "abc1234",
    });
    for (const f of filas) {
      expect(Object.keys(f).sort()).toEqual(
        ["build_sha", "metrica", "rating", "ruta", "superficie", "tipo_navegacion", "valor"].sort(),
      );
    }
  });

  it("TRAMPA: con `?ficha=<uuid>` o un uuid en el path, el uuid no viaja", async () => {
    const { reporte, fetchMock } = montar();
    await reporte.registrar(metrica("LCP", 1500), `https://app.test/studio?ficha=${UUID}`);
    await reporte.registrar(
      metrica("INP", 40, { navigationURL: `https://app.test/studio/alumnos/${UUID}?ficha=${UUID}` }),
      "https://app.test/studio",
    );
    reporte.enviar();

    const body = String((fetchMock.mock.calls[0]![1] as RequestInit).body);
    expect(body).not.toContain(UUID);
    expect(body).not.toContain("ficha");
    expect(filasEnviadas(fetchMock).map((f) => f.ruta)).toEqual(["/studio", "/studio/alumnos/:id"]);
  });

  it("TRAMPA: si el destino rechaza, no lanza, no loguea error, no reintenta ni encola offline", async () => {
    const fetchCaido = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { reporte } = montar({ fetch: fetchCaido as unknown as typeof fetch });
    const colaAntes = useOfflineQueueStore.getState().pendingEvents;

    await reporte.registrar(metrica("LCP", 1200), "https://app.test/athlete");
    expect(() => reporte.enviar()).not.toThrow();
    await vaciarMicrotareas();
    reporte.enviar();
    reporte.enviar();

    expect(fetchCaido).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
    expect(useOfflineQueueStore.getState().pendingEvents).toBe(colaAntes);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
  });

  it("TRAMPA: una respuesta 500 tampoco dispara reintentos", async () => {
    const fetch500 = vi.fn(async () => new Response("boom", { status: 500 }));
    const { reporte } = montar({ fetch: fetch500 as unknown as typeof fetch });
    await reporte.registrar(metrica("TTFB", 300), "https://app.test/studio/cobros");
    reporte.enviar();
    await vaciarMicrotareas();
    reporte.enviar();
    expect(fetch500).toHaveBeenCalledTimes(1);
  });

  it("sin sesión o sin red no se envía nada (y no se guarda para después)", async () => {
    const sinSesion = montar({ obtenerToken: async () => null });
    await sinSesion.reporte.registrar(metrica("LCP", 1000), "https://app.test/studio");
    sinSesion.reporte.enviar();
    expect(sinSesion.fetchMock).not.toHaveBeenCalled();

    let online = false;
    const sinRed = montar({ estaOnline: () => online });
    await sinRed.reporte.registrar(metrica("LCP", 1000), "https://app.test/athlete");
    sinRed.reporte.enviar();
    online = true;
    sinRed.reporte.enviar();
    expect(sinRed.fetchMock).not.toHaveBeenCalled();
  });

  it("descarta valores no numéricos o negativos (un vacío no es un 0)", async () => {
    const { reporte, fetchMock } = montar();
    await reporte.registrar(metrica("LCP", Number.NaN), "https://app.test/studio");
    await reporte.registrar(metrica("INP", -1), "https://app.test/studio");
    reporte.enviar();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
