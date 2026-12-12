import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * T-09 del roadmap de rendimiento: en `/athlete` el plan guardado en el teléfono se muestra con la
 * identidad local (cookie de sesión, sin red) y `GET /auth/v1/user` valida en segundo plano. Antes,
 * la rehidratación esperaba ese viaje: con mala señal el alumno miraba una pantalla vacía aunque el
 * plan estuviera guardado.
 */
const { mockGetUser, mockGetSession } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockGetSession: vi.fn(),
}));

const cliente = vi.hoisted(() => {
  const consulta = () => {
    const res = Promise.resolve({ data: [], error: null });
    const q: Record<string, unknown> = { then: res.then.bind(res), catch: res.catch.bind(res), finally: res.finally.bind(res) };
    for (const m of ["select", "eq", "gte", "lt", "in", "is", "or", "order", "limit", "update", "upsert", "insert"]) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    q.single = async () => ({ data: null, error: null });
    return q;
  };
  return {
    auth: {
      getUser: (...a: unknown[]) => mockGetUser(...a),
      getSession: (...a: unknown[]) => mockGetSession(...a),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: consulta,
    rpc: async () => ({ data: null, error: null }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel() {},
  };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: cliente }));
vi.mock("@/lib/supabase/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/browser")>()),
  createClient: () => cliente,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { activarUsuarioStorage, resetStores } from "@/lib/session-scope";
import { getStorageUser, setStorageUser } from "@/lib/user-storage";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const ALUMNO = "11111111-1111-4111-8111-111111111111";
const OTRO = "99999999-9999-4999-8999-999999999999";
const PLAN = {
  alumnos: [{ id: ALUMNO, nombre_completo: "Lucía Fernández", rol: "ALUMNO" }],
  planes: [{ id: "44444444-4444-4444-8444-444444444444", alumno_id: ALUMNO, nombre: "Plan guardado", estado: "ACTIVO" }],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
} as unknown as LiveSupabaseDataset;

const b64url = (t: string) =>
  Buffer.from(t, "utf-8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

/** Promesa que el test resuelve a mano: simula un `GET /auth/v1/user` que todavía no volvió. */
function pendiente<T>() {
  let resolver!: (v: T) => void;
  const promesa = new Promise<T>((r) => (resolver = r));
  return { promesa, resolver };
}

const planEnPantalla = () => useAthleteStore.getState().planAlumno?.planes[0]?.nombre ?? null;
const ciclos = async (n = 20) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

describe("T-09 · /athlete muestra el plan guardado sin esperar a la red", () => {
  const mem = new Map<string, string>();
  let cookies: string[] = [];

  beforeEach(async () => {
    mem.clear();
    cookies = [];
    olvidarIdentidadAlumno();
    setStorageUser(null);
    resetStores();
    mockGetUser.mockReset();
    mockGetSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, v),
        removeItem: (k: string) => void mem.delete(k),
      },
      location: { replace: vi.fn() },
    });
    vi.stubGlobal("document", {
      get cookie() {
        return cookies.join("; ");
      },
    });
    vi.stubGlobal("navigator", { onLine: true });
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });

    // Visita anterior: el plan quedó guardado en el teléfono. Después, recarga (memoria limpia).
    await activarUsuarioStorage(ALUMNO);
    useAthleteStore.setState({ planAlumno: PLAN, onboardingCompletado: true });
    setStorageUser(null);
    resetStores();
    expect(planEnPantalla()).toBeNull();
    cookies = [`sb-proyectodeprueba000-auth-token=base64-${b64url(JSON.stringify({ user: { id: ALUMNO } }))}`];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GIVEN plan guardado y red lenta WHEN abre la app THEN el plan está en pantalla antes de que responda /auth/v1/user", async () => {
    const auth = pendiente<unknown>();
    mockGetUser.mockReturnValue(auth.promesa);
    const alActivar = vi.fn();

    const apertura = activarYSincronizarAlAbrir(alActivar);
    await ciclos();

    // La validación sigue en vuelo y el plan ya se ve.
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(planEnPantalla()).toBe("Plan guardado");
    expect(getStorageUser()).toBe(ALUMNO);
    expect(alActivar).toHaveBeenCalledTimes(1);

    auth.resolver({ data: { user: { id: ALUMNO } }, error: null });
    await apertura;

    expect(planEnPantalla()).toBe("Plan guardado");
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(alActivar).toHaveBeenCalledTimes(1);
  });

  it("TRAMPA: GIVEN sesión revocada WHEN el servidor responde sin usuario THEN el plan sale de pantalla y no queda usuario activo", async () => {
    const auth = pendiente<unknown>();
    mockGetUser.mockReturnValue(auth.promesa);

    const apertura = activarYSincronizarAlAbrir();
    await ciclos();
    expect(planEnPantalla()).toBe("Plan guardado");

    auth.resolver({ data: { user: null }, error: null });
    await apertura;

    expect(planEnPantalla()).toBeNull();
    expect(getStorageUser()).toBeNull();
    // Lo guardado no se borra: es del alumno y vuelve a verse cuando inicie sesión.
    expect(mem.get(`gozster-athlete-store:${ALUMNO}`)).toContain("Plan guardado");
    // DEC-2: si la sesión no vale, el alumno va a /login (sin purgar lo guardado).
    expect(window.location.replace).toHaveBeenCalledTimes(1);
    expect(window.location.replace).toHaveBeenCalledWith("/login?redirectTo=/athlete");
  });

  it("TRAMPA: GIVEN la cookie es de otro usuario que el validado WHEN responde el servidor THEN se muestran los datos del validado, no los de la cookie", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: OTRO } }, error: null });

    await activarYSincronizarAlAbrir();

    expect(getStorageUser()).toBe(OTRO);
    expect(planEnPantalla()).toBeNull();
  });

  it("GIVEN la validación falla por red WHEN abre la app THEN conserva el plan local (como sin señal)", async () => {
    mockGetUser.mockRejectedValue(new TypeError("Failed to fetch"));

    await activarYSincronizarAlAbrir();

    expect(planEnPantalla()).toBe("Plan guardado");
    expect(getStorageUser()).toBe(ALUMNO);
  });

  it("GIVEN no hay cookie de sesión WHEN abre la app THEN no se activa nada hasta que valida el servidor (comportamiento anterior)", async () => {
    cookies = [];
    const auth = pendiente<unknown>();
    mockGetUser.mockReturnValue(auth.promesa);

    const apertura = activarYSincronizarAlAbrir();
    await ciclos();
    expect(getStorageUser()).toBeNull();
    expect(planEnPantalla()).toBeNull();

    auth.resolver({ data: { user: { id: ALUMNO } }, error: null });
    await apertura;
    expect(planEnPantalla()).toBe("Plan guardado");
  });
});
