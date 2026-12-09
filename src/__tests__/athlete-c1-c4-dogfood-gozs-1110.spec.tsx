import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetUser, mockGetSession, mockSignOut } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockGetSession: vi.fn(),
  mockSignOut: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: mockGetUser,
      getSession: mockGetSession,
      signOut: mockSignOut,
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState(),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState(),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useClasesStore.getState()) : mod.useClasesStore.getState(),
    mod.useClasesStore,
  );
  return { ...mod, useClasesStore: hook };
});

vi.mock("@/store/use-consentimiento-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-consentimiento-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useConsentimientoStore.getState()) : mod.useConsentimientoStore.getState(),
    mod.useConsentimientoStore,
  );
  return { ...mod, useConsentimientoStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import LoginPage from "@/app/login/page";
import { activarYSincronizarAlAbrir } from "@/components/athlete/athlete-shell";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import {
  calcularEstadosDias,
  formatearConteoEjercicios,
  formatearResumenDia,
} from "@/lib/athlete-dias";
import {
  activarUsuarioStorage,
  leerUsuarioIdDesdeCookieSupabase,
  purgeAuthCookies,
  resetStores,
} from "@/lib/session-scope";
import { setStorageUser } from "@/lib/user-storage";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useConsentimientoStore } from "@/store/use-consentimiento-store";
import { CONSENT_VERSION } from "@/lib/legal/consentimiento";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const ALUMNO_UUID = "11111111-1111-4111-8111-111111111111";
const DIA_1_UUID = "22222222-2222-4222-8222-222222222221";
const DIA_2_UUID = "22222222-2222-4222-8222-222222222222";

const PLAN_UN_EJERCICIO: LiveSupabaseDataset = {
  alumnos: [
    {
      id: ALUMNO_UUID,
      email: "alumno@ejemplo.com",
      nombre_completo: "Lucía Fernández",
      nombre_preferido: null,
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      estado_cuenta: "ACTIVO",
      nivel_vista_alumno: "SIMPLE",
      profesor_asignado_id: "33333333-3333-4333-8333-333333333333",
      fecha_baja: null,
      debe_cambiar_password: false,
      peso_corporal_kg: 62,
      sexo: "F",
      onboarding_completado: true,
      created_at: "2026-10-01T10:00:00-03:00",
      updated_at: new Date().toISOString(),
    } as any,
  ],
  planes: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      profesor_id: "33333333-3333-4333-8333-333333333333",
      alumno_id: ALUMNO_UUID,
      nombre: "Plan C3",
      estado: "ACTIVO",
      tipo: "DE_ALUMNO",
      comentarios: null,
      fecha_inicio: "2026-11-02",
      fecha_fin: null,
      created_at: "2026-11-02T10:00:00-03:00",
      updated_at: "2026-11-02T10:00:00-03:00",
    } as any,
  ],
  dias: [
    { id: DIA_1_UUID, plan_id: "44444444-4444-4444-8444-444444444444", orden: 1, nombre: "DÍA 1", created_at: "", updated_at: "" } as any,
    { id: DIA_2_UUID, plan_id: "44444444-4444-4444-8444-444444444444", orden: 2, nombre: "DÍA 2", created_at: "", updated_at: "" } as any,
  ],
  ejerciciosEnRutina: [
    {
      id: "55555555-5555-4555-8555-555555555551",
      dia_id: DIA_1_UUID,
      ejercicio_id: "66666666-6666-4666-8666-666666666661",
      orden: 1,
      series: 3,
      repeticiones: "8",
      descanso_segundos: 90,
      es_superserie: false,
    } as any,
    {
      id: "55555555-5555-4555-8555-555555555552",
      dia_id: DIA_2_UUID,
      ejercicio_id: "66666666-6666-4666-8666-666666666662",
      orden: 1,
      series: 1,
      repeticiones: "10",
      descanso_segundos: 60,
      es_superserie: false,
    } as any,
  ],
  ejercicios: [
    { id: "66666666-6666-4666-8666-666666666661", nombre: "Sentadilla", musculos_principales: ["Cuádriceps"] } as any,
    { id: "66666666-6666-4666-8666-666666666662", nombre: "Curl 45°", musculos_principales: ["Bíceps"] } as any,
  ],
};

function toBase64Url(texto: string): string {
  return Buffer.from(texto, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

describe("GOZS-1110 (Dogfood C3 C-1..C-4, Refs #851)", () => {
  const mem = new Map<string, string>();
  const fakeLocalStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => void mem.clear(),
  };

  let cookieJar: string[] = [];
  const fakeDocument = {
    get cookie() {
      return cookieJar.join("; ");
    },
    set cookie(cookieStr: string) {
      if (cookieStr.includes("expires=Thu, 01 Jan 1970")) {
        const name = (cookieStr.split("=")[0] ?? "").trim();
        cookieJar = cookieJar.filter((c) => !c.startsWith(`${name}=`));
      } else {
        cookieJar.push(cookieStr);
      }
    },
  };

  beforeEach(() => {
    mem.clear();
    cookieJar = [];
    setStorageUser(null);
    resetStores();
    mockGetUser.mockReset().mockResolvedValue({ data: { user: null }, error: null });
    mockGetSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });

    vi.stubGlobal("window", {
      localStorage: fakeLocalStorage,
      location: { replace: vi.fn() },
    });
    vi.stubGlobal("document", fakeDocument);
    vi.stubGlobal("navigator", { onLine: true });
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("C-1 · Targets táctiles >= 48×48 px en modal Tengo una molestia bajo pointer: coarse", () => {
    it("athlete-v7.css eleva .a-chips button y .a-checks label a >= 48 px en @media (pointer: coarse)", () => {
      const css = fs.readFileSync(
        path.join(process.cwd(), "src/app/(athlete)/athlete/athlete-v7.css"),
        "utf-8",
      );
      const media = css.slice(css.indexOf("@media (pointer: coarse)"));
      expect(media).toMatch(
        /\.theme-athlete\[data-v7\] \.a-chips button\s*\{\s*min-width: 48px;\s*min-height: 48px;\s*\}/,
      );
      expect(media).toMatch(
        /\.theme-athlete\[data-v7\] \.a-checks label\s*\{\s*min-height: 48px;\s*\}/,
      );
    });

    it("PainReportModal conserva los 3 momento-btn-* dentro de .a-chips y los 4 red-flag-checkbox-* dentro de .a-checks label", () => {
      // GOZS-1117: el formulario de molestia solo se muestra con consentimiento de datos de salud.
      useConsentimientoStore.setState({
        registro: {
          id: "c0000000-0000-4000-8000-000000000001",
          version: CONSENT_VERSION,
          aceptaTratamiento: true,
          aceptaDatosSalud: true,
          aceptadoAt: "2026-12-01T00:00:00.000Z",
          userAgent: null,
        },
      });
      const html = renderToStaticMarkup(
        <PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />,
      );
      expect(html).toContain('class="a-chips"');
      expect(html).toContain('data-testid="momento-btn-calentamiento"');
      expect(html).toContain('data-testid="momento-btn-en_serie"');
      expect(html).toContain('data-testid="momento-btn-post_ejercicio"');
      expect(html).toContain('class="a-checks a-t-body"');
      expect(html).toContain('data-testid="red-flag-checkbox-Dolor punzante/súbito"');
      expect(html).toContain('data-testid="red-flag-checkbox-Irradiación/adormecimiento"');
      expect(html).toContain('data-testid="red-flag-checkbox-Mareo/falta de aire"');
      expect(html).toContain('data-testid="red-flag-checkbox-Inestabilidad articular"');
    });
  });

  describe("C-2 · Target táctil >= 48 px en [data-testid='olvide-password'] de /login", () => {
    it("el botón ¿Olvidaste tu contraseña? usa min-h-12 (48 px) y conserva su data-testid", () => {
      const html = renderToStaticMarkup(<LoginPage />);
      const match = html.match(/<button[^>]*data-testid="olvide-password"[^>]*>/);
      expect(match).not.toBeNull();
      expect(match![0]).toContain("min-h-12");
      expect(match![0]).not.toContain("min-h-11");
    });
  });

  describe("C-3 · F5 sin señal en /athlete hidrata el plan cacheado y muestra copy sin señal si no hay caché", () => {
    it("decodifica user.id desde cookies de @supabase/ssr (base64url chunked y JSON) y devuelve null tras purgar", () => {
      const payload = JSON.stringify({ user: { id: ALUMNO_UUID } });
      const encoded = `base64-${toBase64Url(payload)}`;
      const mitad = Math.ceil(encoded.length / 2);
      fakeDocument.cookie = `sb-cutvhrxgrwwfntetdsdo-auth-token.0=${encoded.slice(0, mitad)}`;
      fakeDocument.cookie = `sb-cutvhrxgrwwfntetdsdo-auth-token.1=${encoded.slice(mitad)}`;

      expect(leerUsuarioIdDesdeCookieSupabase()).toBe(ALUMNO_UUID);

      purgeAuthCookies();
      expect(leerUsuarioIdDesdeCookieSupabase()).toBeNull();
    });

    it("GIVEN alumno con plan cacheado WHEN recarga F5 offline THEN rehidrata planAlumno, conserva isOnline=false y permite registrar series offline", async () => {
      // 1. Sesión online previa: persiste planAlumno e isOnline=true en localStorage
      await activarUsuarioStorage(ALUMNO_UUID);
      useAthleteStore.setState({
        planAlumno: PLAN_UN_EJERCICIO,
        onboardingCompletado: true,
      });
      useOfflineQueueStore.setState({ isOnline: true });
      expect(mem.has(`gozster-athlete-store:${ALUMNO_UUID}`)).toBe(true);

      // 2. Simula recarga F5 sin señal (memoria limpia, navigator.onLine = false)
      setStorageUser(null);
      resetStores();
      expect(useAthleteStore.getState().planAlumno).toBeNull();

      vi.stubGlobal("navigator", { onLine: false });
      mockGetUser.mockRejectedValue(new TypeError("Failed to fetch"));
      mockGetSession.mockResolvedValue({
        data: { session: { user: { id: ALUMNO_UUID } } },
        error: null,
      });

      await activarYSincronizarAlAbrir();

      // 3. Rehidrató el plan cacheado y mantuvo el estado offline real
      expect(mockGetUser).not.toHaveBeenCalled();
      expect(useAthleteStore.getState().planAlumno?.planes[0]?.nombre).toBe("Plan C3");
      expect(useAthleteStore.getState().errorPlan).toBe(false);
      expect(useOfflineQueueStore.getState().isOnline).toBe(false);

      const html = renderToStaticMarkup(<InicioMisDias />);
      expect(html).not.toContain('data-testid="inicio-error"');
      expect(html).not.toContain("Pasó algo de nuestro lado");
      expect(html).toContain("Empezar Día 1");

      // 4. Puede empezar el día y registrar una serie sin señal
      useAthleteStore.getState().empezarDia(DIA_1_UUID);
      expect(useAthleteStore.getState().diaActivoId).toBe(DIA_1_UUID);
      const primerEjercicio = useAthleteStore.getState().currentSession.ejercicios[0]!;
      useAthleteStore.getState().completeSet(primerEjercicio.id, 1);
      expect(
        useOfflineQueueStore
          .getState()
          .pendingEvents.some((ev) => ev.action === "WORKOUT_SET_COMPLETED"),
      ).toBe(true);
    });

    it("GIVEN token expirado sin señal (getSession falla) WHEN recarga F5 offline THEN hidrata planAlumno desde la cookie local", async () => {
      await activarUsuarioStorage(ALUMNO_UUID);
      useAthleteStore.setState({ planAlumno: PLAN_UN_EJERCICIO, onboardingCompletado: true });

      setStorageUser(null);
      resetStores();
      vi.stubGlobal("navigator", { onLine: false });
      mockGetSession.mockRejectedValue(new TypeError("Failed to fetch"));
      fakeDocument.cookie = `sb-cutvhrxgrwwfntetdsdo-auth-token=base64-${toBase64Url(
        JSON.stringify({ user: { id: ALUMNO_UUID } }),
      )}`;

      await activarYSincronizarAlAbrir();

      expect(useAthleteStore.getState().planAlumno?.planes[0]?.nombre).toBe("Plan C3");
      expect(useAthleteStore.getState().errorPlan).toBe(false);
    });

    it("online con sesión revocada (getUser devuelve null sin error de red) NO hidrata desde cookie residual", async () => {
      await activarUsuarioStorage(ALUMNO_UUID);
      useAthleteStore.setState({ planAlumno: PLAN_UN_EJERCICIO, onboardingCompletado: true });

      setStorageUser(null);
      resetStores();
      vi.stubGlobal("navigator", { onLine: true });
      fakeDocument.cookie = `sb-cutvhrxgrwwfntetdsdo-auth-token=base64-${toBase64Url(
        JSON.stringify({ user: { id: ALUMNO_UUID } }),
      )}`;
      mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

      await activarYSincronizarAlAbrir();

      expect(useAthleteStore.getState().planAlumno).toBeNull();
    });

    it("GIVEN sin señal y sin plan cacheado WHEN falla carga THEN muestra copy de sin señal (y nunca 'de nuestro lado')", async () => {
      vi.stubGlobal("navigator", { onLine: false });
      useOfflineQueueStore.setState({ isOnline: false });
      useAthleteStore.setState({ planAlumno: null, cargandoPlan: false, errorPlan: false });

      await useAthleteStore.getState().cargarPlanAlumno();

      expect(useAthleteStore.getState().errorPlan).toBe(true);
      expect(useAthleteStore.getState().errorPlanSinSenal).toBe(true);

      const htmlOffline = renderToStaticMarkup(<InicioMisDias />);
      expect(htmlOffline).toContain('data-testid="inicio-error"');
      expect(htmlOffline.toLowerCase()).toContain("sin señal");
      expect(htmlOffline).not.toContain("de nuestro lado");

      // Online con error real de servidor mantiene el mensaje de servidor
      vi.stubGlobal("navigator", { onLine: true });
      useOfflineQueueStore.setState({ isOnline: true });
      useAthleteStore.setState({ errorPlan: true, errorPlanSinSenal: false });
      const htmlServerError = renderToStaticMarkup(<InicioMisDias />);
      expect(htmlServerError).toContain("No pudimos cargar tu plan");
      expect(htmlServerError).toContain("Pasó algo de nuestro lado");
    });
  });

  describe("C-4 · Pluralización singular '1 ejercicio' en TUS DÍAS", () => {
    it("formatea 1 en singular y 0 / >1 en plural", () => {
      expect(formatearConteoEjercicios(1)).toBe("1 ejercicio");
      expect(formatearConteoEjercicios(0)).toBe("0 ejercicios");
      expect(formatearConteoEjercicios(3)).toBe("3 ejercicios");
      expect(formatearResumenDia(1, 5)).toBe("1 ejercicio · ~5 min");
      expect(formatearResumenDia(2, 15)).toBe("2 ejercicios · ~15 min");
    });

    it("calcularEstadosDias usa '1 ejercicio' para días pendientes y hechos con 1 ejercicio", () => {
      const resultado = calcularEstadosDias({
        dias: [
          { id: "d1", nombre: "Día 1", orden: 1, ejerciciosCount: 1, duracionMinutos: 5 },
          { id: "d2", nombre: "Día 2", orden: 2, ejerciciosCount: 1, duracionMinutos: 5 },
          { id: "d3", nombre: "Día 3", orden: 3, ejerciciosCount: 1, duracionMinutos: 5 },
        ],
        sesionesSemana: [{ id: "s1", dia_id: "d1", fecha: "2026-11-23T10:00:00-03:00" }],
        fechaReferencia: new Date("2026-11-25T10:00:00-03:00"),
      });

      expect(resultado.diasConEstado[0]?.subtitulo).toBe("Hecho esta semana · 1 ejercicio");
      expect(resultado.diasConEstado[2]?.subtitulo).toBe("1 ejercicio · ~5 min");
    });

    it("InicioMisDias renderiza '1 ejercicio · ~5 min' en hero y en lista TUS DÍAS (nunca '1 ejercicios')", () => {
      useAthleteStore.setState({
        planAlumno: PLAN_UN_EJERCICIO,
        onboardingCompletado: true,
        sesionesCompletadas: [],
      });

      const html = renderToStaticMarkup(<InicioMisDias />);
      expect(html).toContain("1 ejercicio · ~5 min");
      expect(html).not.toContain("1 ejercicios");
    });
  });
});
