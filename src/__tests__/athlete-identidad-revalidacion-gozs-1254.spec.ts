import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1254: una sola identidad por carga, revalidación selectiva y `clases` filtradas.
 * Cuenta llamadas a `auth.getUser()` (= `GET /auth/v1/user`) y a las lecturas de Inicio.
 */

const ALUMNO_ID = "00000000-0000-4000-8000-0000000012a1";
const OTRO_ALUMNO_ID = "00000000-0000-4000-8000-0000000012a2";

type Llamada = { tabla: string; metodo: string; args: unknown[] };

function crearCliente(userId: string | null = ALUMNO_ID) {
  const llamadas: Llamada[] = [];
  const rpcs: string[] = [];
  const getUser = vi.fn(async () =>
    userId
      ? { data: { user: { id: userId } }, error: null }
      : { data: { user: null }, error: { name: "AuthApiError", status: 403, message: "session revoked" } },
  );
  const client = {
    auth: {
      getUser,
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    from(tabla: string) {
      llamadas.push({ tabla, metodo: "from", args: [] });
      const res = Promise.resolve({ data: [], error: null });
      const builder: any = {
        then: res.then.bind(res),
        catch: res.catch.bind(res),
        finally: res.finally.bind(res),
      };
      for (const m of ["select", "eq", "gte", "lt", "in", "is", "or", "order", "limit", "update", "upsert", "insert"]) {
        builder[m] = (...args: unknown[]) => {
          llamadas.push({ tabla, metodo: m, args });
          return builder;
        };
      }
      builder.maybeSingle = async () => ({ data: null, error: null });
      builder.single = async () => ({ data: null, error: null });
      return builder;
    },
    rpc: vi.fn(async (nombre: string) => {
      rpcs.push(nombre);
      return { data: null, error: null };
    }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel() {},
  };
  return {
    client,
    getUser,
    rpcs,
    lecturas: (tabla: string) => llamadas.filter((l) => l.tabla === tabla && l.metodo === "from").length,
    llamadas,
  };
}

const mocks = vi.hoisted(() => ({ cliente: null as any }));

vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => mocks.cliente?.client?.[k as string] }),
}));
vi.mock("@/lib/supabase/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/browser")>()),
  createClient: () => mocks.cliente.client,
}));

import { obtenerIdentidadAlumno, olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { CLASES_FRESCURA_MS, useClasesStore } from "@/store/use-clases-store";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { setStorageUser } from "@/lib/user-storage";
import { COLUMNAS_CLASES_ALUMNO, rangoClasesAlumno } from "@/lib/clases";

const LECTURAS_INICIO = ["clases", "reservas", "contrataciones", "alumno_actividades"] as const;

beforeEach(() => {
  vi.useRealTimers();
  olvidarIdentidadAlumno();
  setStorageUser(null);
  mocks.cliente = crearCliente();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
  useAthleteStore.setState({ consentimientoDatosCargado: false, consentimientoDatosPendiente: null });
});

describe("GOZS-1254 · identidad del alumno resuelta una vez por carga", () => {
  it("GIVEN /athlete en frío WHEN shell, Inicio, clases y perfil piden identidad en paralelo THEN 1 solo getUser", async () => {
    const createClient = (await import("@/lib/supabase/browser")).createClient;
    await Promise.all([
      // Efectos hijos (Inicio, página, chat) corren antes que el del shell.
      obtenerIdentidadAlumno(createClient()),
      obtenerIdentidadAlumno(createClient()),
      useClasesStore.getState().cargarClasesAlumno(),
      useAthleteStore.getState().cargarConsentimientoDatos(),
      activarYSincronizarAlAbrir(),
    ]);
    // Después de la carga, más lecturas reutilizan la identidad resuelta.
    const { userId } = await obtenerIdentidadAlumno(createClient());

    expect(userId).toBe(ALUMNO_ID);
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(1);
  });

  it("escenario trampa: sesión revocada THEN no se publica identidad y cada consulta revalida (sin datos de otro usuario)", async () => {
    mocks.cliente = crearCliente(null);
    const r1 = await obtenerIdentidadAlumno(mocks.cliente.client);
    const r2 = await obtenerIdentidadAlumno(mocks.cliente.client);
    expect(r1.userId).toBeNull();
    expect(r2.userId).toBeNull();
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(2);

    await useClasesStore.getState().cargarClasesAlumno();
    for (const tabla of LECTURAS_INICIO) expect(mocks.cliente.lecturas(tabla)).toBe(0);
  });

  it("escenario trampa: cerrarSesion/olvidar o cambio de usuario en storage descartan la identidad publicada", async () => {
    await obtenerIdentidadAlumno(mocks.cliente.client);
    olvidarIdentidadAlumno();
    await obtenerIdentidadAlumno(mocks.cliente.client);
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(2);

    setStorageUser(OTRO_ALUMNO_ID);
    await obtenerIdentidadAlumno(mocks.cliente.client);
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(3);
    setStorageUser(null);
  });

  it("un error de red al validar no se publica: la próxima consulta vuelve a preguntar", async () => {
    mocks.cliente.getUser.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const r1 = await obtenerIdentidadAlumno(mocks.cliente.client);
    expect(r1).toMatchObject({ userId: null, excepcion: true });
    const r2 = await obtenerIdentidadAlumno(mocks.cliente.client);
    expect(r2.userId).toBe(ALUMNO_ID);
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(2);
  });
});

describe("GOZS-1254 · revalidación selectiva de Inicio", () => {
  it("GIVEN Inicio cargado WHEN Inicio → Progreso → Inicio dentro de la ventana THEN no se repite ninguna lectura", async () => {
    const cargar = () => useClasesStore.getState().cargarClasesAlumno();
    await cargar(); // Inicio
    await cargar(); // Progreso
    await cargar(); // vuelta a Inicio

    for (const tabla of LECTURAS_INICIO) expect(mocks.cliente.lecturas(tabla)).toBe(1);
    expect(mocks.cliente.rpcs.filter((r: string) => r === "resumen_clases_alumno")).toHaveLength(1);
    expect(mocks.cliente.getUser).toHaveBeenCalledTimes(1);
  });

  it("GIVEN dos pantallas piden clases a la vez THEN se comparte la misma lectura en curso", async () => {
    await Promise.all([
      useClasesStore.getState().cargarClasesAlumno(),
      useClasesStore.getState().cargarClasesAlumno(),
    ]);
    for (const tabla of LECTURAS_INICIO) expect(mocks.cliente.lecturas(tabla)).toBe(1);
  });

  it("GIVEN la ventana venció, «Reintentar» o el store se reseteó THEN sí se vuelve a leer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date("2026-12-07T15:00:00-03:00").getTime();
    vi.setSystemTime(t0);
    await useClasesStore.getState().cargarClasesAlumno();
    vi.setSystemTime(t0 + CLASES_FRESCURA_MS + 1);
    await useClasesStore.getState().cargarClasesAlumno();
    expect(mocks.cliente.lecturas("clases")).toBe(2);

    await useClasesStore.getState().cargarClasesAlumno({ forzar: true });
    expect(mocks.cliente.lecturas("clases")).toBe(3);

    useClasesStore.setState(useClasesStore.getInitialState(), true);
    await useClasesStore.getState().cargarClasesAlumno();
    expect(mocks.cliente.lecturas("clases")).toBe(4);
  });

  it("GIVEN otro alumno en la misma pestaña THEN la frescura del anterior no aplica", async () => {
    await useClasesStore.getState().cargarClasesAlumno();
    olvidarIdentidadAlumno();
    const anterior = mocks.cliente;
    mocks.cliente = crearCliente(OTRO_ALUMNO_ID);
    await useClasesStore.getState().cargarClasesAlumno();
    expect(anterior.lecturas("clases")).toBe(1);
    expect(mocks.cliente.lecturas("clases")).toBe(1);
  });

  it("GIVEN offline WHEN navega entre pestañas THEN no lee la red y conserva la caché local", async () => {
    const claseCache = {
      id: "00000000-0000-4000-8000-0000000012c1",
      actividad: "BOXEO",
      inicio: "2026-12-07T19:00:00-03:00",
      estado: "PROGRAMADA",
    } as any;
    useClasesStore.setState({ clases: [claseCache] });
    useOfflineQueueStore.setState({ isOnline: false });
    await useClasesStore.getState().cargarClasesAlumno();
    await useClasesStore.getState().cargarClasesAlumno();
    expect(mocks.cliente.lecturas("clases")).toBe(0);
    expect(useClasesStore.getState().clases).toEqual([claseCache]);
  });
});

describe("GOZS-1254 · clases filtradas por rango y columnas", () => {
  it("GIVEN Inicio pide clases THEN filtra `inicio` por rango y no usa select=*", async () => {
    useClasesStore.setState({ testAhora: "2026-12-07T12:00:00-03:00" });
    await useClasesStore.getState().cargarClasesAlumno();
    const deClases = mocks.cliente.llamadas.filter((l: Llamada) => l.tabla === "clases");
    const select = deClases.find((l: Llamada) => l.metodo === "select");
    expect(select?.args[0]).toBe(COLUMNAS_CLASES_ALUMNO);
    expect(select?.args[0]).not.toBe("*");

    const { desde, hasta } = rangoClasesAlumno(new Date("2026-12-07T12:00:00-03:00"));
    expect(deClases.find((l: Llamada) => l.metodo === "gte")?.args).toEqual(["inicio", desde.toISOString()]);
    expect(deClases.find((l: Llamada) => l.metodo === "lt")?.args).toEqual(["inicio", hasta.toISOString()]);
  });

  it("GOZS-1671: la lectura de respaldo acota las reservas desde el inicio del rango y no guarda el embed", async () => {
    useClasesStore.setState({ testAhora: "2026-12-07T12:00:00-03:00" });
    const reserva = { id: "00000000-0000-4000-8000-0000000012d1", clase_id: "00000000-0000-4000-8000-0000000012c1", alumno_id: ALUMNO_ID, estado: "ANOTADO" };
    const from = mocks.cliente.client.from.bind(mocks.cliente.client);
    mocks.cliente.client.from = (tabla: string) => {
      const builder = from(tabla);
      if (tabla === "reservas") {
        const res = Promise.resolve({ data: [{ ...reserva, clases: { inicio: "2026-12-08T22:00:00+00:00" } }], error: null });
        builder.then = res.then.bind(res);
      }
      return builder;
    };
    await useClasesStore.getState().cargarClasesAlumno();

    const deReservas = mocks.cliente.llamadas.filter((l: Llamada) => l.tabla === "reservas");
    const { desde } = rangoClasesAlumno(new Date("2026-12-07T12:00:00-03:00"));
    expect(deReservas.find((l: Llamada) => l.metodo === "select")?.args[0]).toContain("clases!inner(inicio)");
    expect(deReservas.find((l: Llamada) => l.metodo === "gte")?.args).toEqual(["clases.inicio", desde.toISOString()]);
    // Sin tope superior, igual que la RPC.
    expect(deReservas.some((l: Llamada) => l.metodo === "lt")).toBe(false);
    expect(useClasesStore.getState().misReservas).toEqual([reserva]);
  });

  it("rangoClasesAlumno cubre semana en curso, mes y semana próxima (hora del gimnasio)", () => {
    // Lunes 7/12/2026: mes 1/12 → 1/1; semana próxima termina el domingo 20/12.
    const r = rangoClasesAlumno(new Date("2026-12-07T12:00:00-03:00"));
    expect(r.desde.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(r.hasta.toISOString()).toBe("2027-01-01T03:00:00.000Z");
    // Martes 29/12: la semana en curso empieza el lunes 28 y la próxima cruza el año.
    const fin = rangoClasesAlumno(new Date("2026-12-29T12:00:00-03:00"));
    expect(fin.desde.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(fin.hasta.toISOString()).toBe("2027-01-11T03:00:00.000Z");
    // Jueves 1/10: la semana en curso arranca el lunes 28/9, antes del día 1.
    const ini = rangoClasesAlumno(new Date("2026-10-01T12:00:00-03:00"));
    expect(ini.desde.toISOString()).toBe("2026-09-28T03:00:00.000Z");
    expect(ini.hasta.toISOString()).toBe("2026-11-01T03:00:00.000Z");
  });
});
