import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

const mockInsert = vi.fn();
const mockMaybeSingle = vi.fn();
const mockRpc = vi.fn();
const mockAuthGetUser = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockAuthGetUser(...args),
    },
    from: vi.fn((table: string) => {
      if (table === "consentimientos_datos") {
        const queryChain = {
          select: vi.fn(() => queryChain),
          eq: vi.fn(() => queryChain),
          is: vi.fn(() => queryChain),
          order: vi.fn(() => queryChain),
          limit: vi.fn(() => queryChain),
          maybeSingle: (...args: unknown[]) => mockMaybeSingle(...args),
          insert: (...args: unknown[]) => mockInsert(...args),
        };
        return queryChain;
      }
      return {
        select: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) })),
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    }),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: (...args: unknown[]) => mockAuthGetUser(...args),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  }),
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_ANON_KEY: "test-anon-key",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) =>
      sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState(),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) =>
      sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState(),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

import { createServerClient } from "@supabase/ssr";
import { config as middlewareConfig, proxy as middleware } from "@/proxy";
import PrivacidadPage from "@/app/legal/privacidad/page";
import { ConsentimientoDatosGate } from "@/components/athlete/consentimiento-datos-gate";
import { OnboardingAlumno } from "@/components/athlete/onboarding-alumno";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import { debeOcultarNavegacion, manejarReconexionOnline } from "@/components/athlete/athlete-shell";
import {
  CONSENT_VERSION,
  CONSENTIMIENTO_LEYENDA_AAIP,
  CONSENTIMIENTO_SECCIONES,
  esConsentimientoVigente,
  esEscrituraDatosSaludBloqueada,
  tieneConsentimientoDatosSalud,
} from "@/lib/legal/consentimiento-datos";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

const TEST_USER_ID = "00000000-0000-4000-8000-000000000118";

describe("GOZS-1118 (Refs #856): Consentimiento de datos personales y de salud (Ley 25.326)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInsert.mockResolvedValue({ data: null, error: null });
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    mockRpc.mockResolvedValue({ data: null, error: null });
    mockAuthGetUser.mockResolvedValue({
      data: { user: { id: TEST_USER_ID, email: "alumno@gozster.test" } },
      error: null,
    });

    useOfflineQueueStore.setState({
      isOnline: true,
      pendingEvents: [],
      syncError: null,
    });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      onboardingCompletado: true,
      onboardingCompletadoPendiente: false,
      consentimientoDatos: null,
      consentimientoDatosCargado: true,
      consentimientoDatosPendiente: null,
      consentimientoModalAbierto: false,
      planAlumno: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. Documento legal y ruta pública /legal/privacidad", () => {
    it("docs/legal/consentimiento-datos.md incluye versión y leyenda AAIP 10/2008", () => {
      const mdPath = path.resolve(__dirname, "../../docs/legal/consentimiento-datos.md");
      const md = fs.readFileSync(mdPath, "utf8");

      expect(md).toContain(CONSENT_VERSION);
      expect(md).toContain(CONSENTIMIENTO_LEYENDA_AAIP);
    });

    // GOZS-1562: ningún placeholder {{…}} puede llegar al texto legal que acepta el alumno.
    it("GIVEN la suite de CI WHEN corre el test de consentimiento THEN ni CONSENTIMIENTO_SECCIONES ni el .md tienen {{…}}", () => {
      const placeholder = /\{\{[^}]*\}\}/;
      const mdPath = path.resolve(__dirname, "../../docs/legal/consentimiento-datos.md");
      const md = fs.readFileSync(mdPath, "utf8");

      expect(md).not.toMatch(placeholder);
      for (const seccion of CONSENTIMIENTO_SECCIONES) {
        expect(seccion.titulo).not.toMatch(placeholder);
        for (const frag of seccion.fragmentos) {
          expect(frag.texto, `${seccion.id}: ${frag.texto}`).not.toMatch(placeholder);
        }
      }
    });

    it("GOZS-1562: CONSENTIMIENTO_SECCIONES y el .md siguen sincronizados (sin sección Responsable, Conservación sin plazo numérico)", () => {
      const mdPath = path.resolve(__dirname, "../../docs/legal/consentimiento-datos.md");
      const md = fs.readFileSync(mdPath, "utf8").replace(/\*\*/g, "");

      for (const seccion of CONSENTIMIENTO_SECCIONES) {
        const linea = `${seccion.titulo}: ${seccion.fragmentos.map((f) => f.texto).join("")}`;
        expect(md).toContain(linea);
      }
      expect(CONSENTIMIENTO_SECCIONES.map((s) => s.id)).not.toContain("responsable");
      expect(md).not.toContain("Responsable:");

      const conservacion = CONSENTIMIENTO_SECCIONES.find((s) => s.id === "conservacion");
      const textoConservacion = conservacion?.fragmentos.map((f) => f.texto).join("") ?? "";
      expect(textoConservacion).toContain("durante el plazo que exija la normativa aplicable");
      expect(textoConservacion).not.toMatch(/\d/);
    });

    it("GIVEN un visitante sin sesión WHEN abre /legal/privacidad THEN devuelve 200 sin redirect a login y renderiza el texto", async () => {
      expect(middlewareConfig.matcher).toEqual(["/studio/:path*", "/athlete/:path*"]);

      const res = await middleware(new NextRequest("https://gozster.com/legal/privacidad"));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
      expect(createServerClient).not.toHaveBeenCalled();

      const html = renderToStaticMarkup(<PrivacidadPage />);
      expect(html).toContain(CONSENT_VERSION);
      expect(html).toContain("Consentimiento para el tratamiento de datos personales");
      expect(html).toContain("AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA");
      expect(html).toContain("Qué datos tratamos");
      expect(html).not.toMatch(/\{\{[A-Z_]+\}\}/);
    });
  });

  describe("2. Gate bloqueante en Athlete App (antes de onboarding y para alumnos existentes)", () => {
    it("GIVEN un alumno existente (onboarding ya completo) sin consentimiento WHEN entra a /athlete THEN ve el gate bloqueante con 2 checkboxes desmarcados y botón deshabilitado", () => {
      const { getByTestId } = render(<ConsentimientoDatosGate />);

      expect(getByTestId("consent-gate")).toBeTruthy();
      expect(getByTestId("consent-privacy-link").getAttribute("href")).toBe("/legal/privacidad");

      const chkTratamiento = getByTestId("consent-checkbox-tratamiento") as HTMLInputElement;
      const chkSalud = getByTestId("consent-checkbox-salud") as HTMLInputElement;
      const btnAceptar = getByTestId("consent-accept-btn") as HTMLButtonElement;

      expect(chkTratamiento.checked).toBe(false);
      expect(chkSalud.checked).toBe(false);
      expect(btnAceptar.disabled).toBe(true);

      // Marcar solo datos de salud NO habilita continuar.
      fireEvent.change(chkSalud, { target: { value: "on", checked: true } });
      expect((getByTestId("consent-checkbox-salud") as HTMLInputElement).checked).toBe(true);
      expect((getByTestId("consent-accept-btn") as HTMLButtonElement).disabled).toBe(true);

      // Navegación inferior oculta mientras el gate bloquea.
      expect(
        debeOcultarNavegacion({
          pathname: "/athlete",
          onboardingCompletado: true,
          consentimientoVigente: false,
          diaActivoId: null,
          ejercicioAbiertoId: null,
          cierreAbierto: false,
          cuestionarioAbierto: false,
        }),
      ).toBe(true);
    });

    it("se muestra ANTES del onboarding y recién libera OnboardingAlumno al aceptar", async () => {
      useAthleteStore.setState({
        onboardingCompletado: false,
        consentimientoDatos: null,
        consentimientoDatosCargado: true,
      });

      const { getByTestId, queryByTestId, rerender } = render(
        <ConsentimientoDatosGate>
          <OnboardingAlumno nombreAlumno="Alumno Nuevo" />
        </ConsentimientoDatosGate>,
      );

      expect(getByTestId("consent-gate")).toBeTruthy();
      expect(queryByTestId("onboarding-titulo")).toBeNull();
      // GOZS-1562: el texto visible del consentimiento en el primer login no tiene placeholders.
      const textoVisible = getByTestId("consent-gate").textContent ?? "";
      expect(textoVisible).toContain("Conservación");
      expect(textoVisible).not.toMatch(/\{\{[A-Z_]+\}\}/);

      fireEvent.change(getByTestId("consent-checkbox-tratamiento"), {
        target: { value: "on", checked: true },
      });
      fireEvent.click(getByTestId("consent-accept-btn"));
      await flushMicrotasks();

      expect(mockInsert).toHaveBeenCalledTimes(1);

      rerender(
        <ConsentimientoDatosGate>
          <OnboardingAlumno nombreAlumno="Alumno Nuevo" />
        </ConsentimientoDatosGate>,
      );

      expect(queryByTestId("consent-gate")).toBeNull();
      expect(getByTestId("onboarding-titulo")).toBeTruthy();
    });
  });

  describe("3. Solo tratamiento (sin acepta_datos_salud) y bloqueo de molestias_sesion", () => {
    it("GIVEN la pantalla de consentimiento WHEN acepta solo tratamiento THEN inserta acepta_datos_salud=false y bloquea molestias_sesion + UI Tengo una molestia", async () => {
      const { getByTestId } = render(<ConsentimientoDatosGate />);

      fireEvent.change(getByTestId("consent-checkbox-tratamiento"), {
        target: { value: "on", checked: true },
      });
      fireEvent.click(getByTestId("consent-accept-btn"));
      await flushMicrotasks();

      expect(mockInsert).toHaveBeenCalledTimes(1);

      const payloadInsert = mockInsert.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payloadInsert.version).toBe(CONSENT_VERSION);
      expect(payloadInsert.acepta_tratamiento).toBe(true);
      expect(payloadInsert.acepta_datos_salud).toBe(false);
      expect(typeof payloadInsert.aceptado_at).toBe("string");

      const state = useAthleteStore.getState();
      expect(esConsentimientoVigente(state.consentimientoDatos)).toBe(true);
      expect(tieneConsentimientoDatosSalud(state.consentimientoDatos)).toBe(false);
      expect(esEscrituraDatosSaludBloqueada(state)).toBe(true);

      // No se escriben filas en molestias_sesion (ni RPC ni estado local de molestias).
      const mol = await useAthleteStore.getState().reportarMolestia({
        ejercicioEnRutinaId: "ej-rut-1",
        ejercicioId: "ej-1",
        numeroSerie: 1,
        zona: "RODILLA",
        eva: 6,
        sintomas: [],
        momento: "EN_SERIE",
        notas: "Dolor al bajar",
      });
      expect(mol.envio).toBe("error");
      expect(useAthleteStore.getState().currentSession.molestias ?? []).toHaveLength(0);
      expect(mockRpc).not.toHaveBeenCalled();

      // La UI de "Tengo una molestia" explica la restricción y ofrece habilitar datos de salud.
      const onSavePainReport = vi.fn();
      const onHabilitar = vi.fn();
      const modal = render(
        <PainReportModal
          isOpen
          onClose={() => {}}
          onSavePainReport={onSavePainReport}
          datosSaludHabilitados={false}
          onHabilitarDatosSalud={onHabilitar}
        />,
      );

      expect(modal.getByTestId("pain-health-consent-required")).toBeTruthy();
      expect(modal.queryByTestId("submit-pain-report-btn")).toBeNull();
      expect(modal.getByTestId("pain-privacy-link").getAttribute("href")).toBe("/legal/privacidad");

      fireEvent.click(modal.getByTestId("pain-enable-health-consent-btn"));
      expect(onHabilitar).toHaveBeenCalledTimes(1);
      expect(onSavePainReport).not.toHaveBeenCalled();
    });

    it("permite habilitar datos de salud posteriormente mediante una nueva fila append-only", async () => {
      useAthleteStore.setState({
        consentimientoDatos: {
          version: CONSENT_VERSION,
          acepta_tratamiento: true,
          acepta_datos_salud: false,
          aceptado_at: "2026-12-04T10:00:00.000Z",
          revocado_at: null,
        },
        consentimientoDatosCargado: true,
        consentimientoModalAbierto: true,
      });

      const { getByTestId } = render(<ConsentimientoDatosGate />);

      expect(getByTestId("consent-gate")).toBeTruthy();
      expect(getByTestId("consent-cancel-btn")).toBeTruthy();

      fireEvent.change(getByTestId("consent-checkbox-tratamiento"), {
        target: { value: "on", checked: true },
      });
      fireEvent.change(getByTestId("consent-checkbox-salud"), {
        target: { value: "on", checked: true },
      });
      fireEvent.click(getByTestId("consent-accept-btn"));
      await flushMicrotasks();

      expect(mockInsert).toHaveBeenCalledTimes(1);

      expect(mockInsert.mock.calls[0]?.[0]).toMatchObject({
        version: CONSENT_VERSION,
        acepta_tratamiento: true,
        acepta_datos_salud: true,
      });
      expect(tieneConsentimientoDatosSalud(useAthleteStore.getState().consentimientoDatos)).toBe(
        true,
      );
      expect(useAthleteStore.getState().consentimientoModalAbierto).toBe(false);
    });
  });

  describe("4. Offline-first con preservación de aceptado_at original", () => {
    it("GIVEN un alumno sin señal WHEN acepta THEN entra a la app y sincroniza al reconectar con el aceptado_at original", async () => {
      useOfflineQueueStore.setState({ isOnline: false });
      const originalTimestamp = "2026-12-04T14:22:33.000Z";

      const resOffline = await useAthleteStore.getState().aceptarConsentimientoDatos({
        aceptaTratamiento: true,
        aceptaDatosSalud: true,
        aceptadoAt: originalTimestamp,
      });

      expect(resOffline).toEqual({ success: true, offline: true });
      expect(mockInsert).not.toHaveBeenCalled();
      expect(esConsentimientoVigente(useAthleteStore.getState().consentimientoDatos)).toBe(true);
      expect(useAthleteStore.getState().consentimientoDatosPendiente?.aceptado_at).toBe(
        originalTimestamp,
      );

      // Al volver online, manejarReconexionOnline sincroniza con el aceptado_at original.
      useOfflineQueueStore.setState({ isOnline: true });
      await manejarReconexionOnline(async () => {});
      await flushMicrotasks();

      expect(mockInsert).toHaveBeenCalledTimes(1);

      expect(mockInsert.mock.calls[0]?.[0]).toMatchObject({
        version: CONSENT_VERSION,
        acepta_tratamiento: true,
        acepta_datos_salud: true,
        aceptado_at: originalTimestamp,
      });
      expect(useAthleteStore.getState().consentimientoDatosPendiente).toBeNull();
    });
  });

  describe("5. Cambio de CONSENT_VERSION y protección contra doble envío", () => {
    it("GIVEN CONSENT_VERSION cambia WHEN el alumno vuelve a entrar THEN se le pide aceptar de nuevo", () => {
      useAthleteStore.setState({
        consentimientoDatos: {
          version: CONSENT_VERSION,
          acepta_tratamiento: true,
          acepta_datos_salud: true,
          aceptado_at: "2026-12-04T12:00:00.000Z",
          revocado_at: null,
        },
        consentimientoDatosCargado: true,
      });

      expect(esConsentimientoVigente(useAthleteStore.getState().consentimientoDatos, "2027-01-v2")).toBe(
        false,
      );

      const { getByTestId } = render(<ConsentimientoDatosGate consentVersion="2027-01-v2" />);
      expect(getByTestId("consent-gate")).toBeTruthy();
      expect(getByTestId("consent-version-badge").textContent).toContain("2027-01-v2");
      expect((getByTestId("consent-checkbox-tratamiento") as HTMLInputElement).checked).toBe(false);
    });

    it("previene doble envío mientras la escritura está en curso", async () => {
      const deferred: { resolve?: (val: { data: null; error: null }) => void } = {};
      mockInsert.mockImplementation(
        () =>
          new Promise<{ data: null; error: null }>((resolve) => {
            deferred.resolve = resolve;
          }),
      );

      const { getByTestId } = render(<ConsentimientoDatosGate />);
      fireEvent.change(getByTestId("consent-checkbox-tratamiento"), {
        target: { value: "on", checked: true },
      });

      const btn = getByTestId("consent-accept-btn") as HTMLButtonElement;
      fireEvent.click(btn);
      fireEvent.click(btn);

      expect(mockInsert).toHaveBeenCalledTimes(1);
      deferred.resolve?.({ data: null, error: null });
      await flushMicrotasks();
      expect(useAthleteStore.getState().consentimientoDatosPendiente).toBeNull();
    });

    it("cargarConsentimientoDatos hidrata fila vigente desde DB y flushMolestiasPendientes respeta bloqueo sin datos de salud", async () => {
      mockMaybeSingle.mockResolvedValueOnce({
        data: {
          version: CONSENT_VERSION,
          acepta_tratamiento: true,
          acepta_datos_salud: false,
          aceptado_at: "2026-12-04T11:00:00.000Z",
          revocado_at: null,
        },
        error: null,
      });

      useAthleteStore.setState({
        consentimientoDatos: null,
        consentimientoDatosCargado: false,
        molestiasPendientesFueraDeSesion: [
          {
            id: "mol-1",
            sesionId: "ses-1",
            ejercicioEnRutinaId: "ej-rut-1",
            ejercicioId: "ej-1",
            numeroSerie: 1,
            zona: "HOMBRO",
            eva: 5,
            sintomas: [],
            momento: "EN_SERIE",
            notas: null,
            nivel: "moderada",
            reportadaAt: "2026-12-04T11:05:00.000Z",
            envio: "pendiente",
          },
        ],
      });

      await useAthleteStore.getState().cargarConsentimientoDatos(TEST_USER_ID);
      expect(useAthleteStore.getState().consentimientoDatosCargado).toBe(true);
      expect(esConsentimientoVigente(useAthleteStore.getState().consentimientoDatos)).toBe(true);
      expect(tieneConsentimientoDatosSalud(useAthleteStore.getState().consentimientoDatos)).toBe(
        false,
      );

      await useAthleteStore.getState().flushMolestiasPendientes();
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  describe("6. Regresiones QA Ronda 1 (cascada pointer: coarse y fixture E2E athlete-v7.json)", () => {
    it("en athlete-v7.css el bloque @media (pointer: coarse) aparece después de las reglas base .a-consent-link y fija min-height: 48px", () => {
      const css = leerCssAthleteV7();

      const baseRuleIdx = css.indexOf(".theme-athlete[data-v7] .a-consent-link {");
      const coarseIdx = css.indexOf("@media (pointer: coarse)");
      expect(baseRuleIdx).toBeGreaterThan(-1);
      expect(coarseIdx).toBeGreaterThan(baseRuleIdx);

      const coarseBlock = css.slice(coarseIdx);
      expect(coarseBlock).toMatch(/\.theme-athlete\[data-v7\] \.a-consent-link\s*\{[\s\S]*?min-height:\s*48px;/);
    });

    it("tests/e2e/fixtures/athlete-v7.json incluye fila vigente en consentimientos_datos para la usuaria fixture", () => {
      const fixturePath = path.resolve(__dirname, "../../tests/e2e/fixtures/athlete-v7.json");
      const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
        user?: { id?: string };
        consentimientos_datos?: Array<{
          user_id: string;
          version: string;
          acepta_tratamiento: boolean;
          acepta_datos_salud: boolean;
          aceptado_at: string;
          revocado_at: string | null;
        }>;
      };

      const userId = fixture.user?.id;
      expect(userId).toBe("11111111-1111-4111-8111-111111111101");

      const filas = fixture.consentimientos_datos ?? [];
      const vigente = filas.find((row) => row.user_id === userId);
      expect(vigente).toBeDefined();
      expect(vigente?.version).toBe(CONSENT_VERSION);
      expect(vigente?.revocado_at).toBeNull();
      expect(Number.isNaN(Date.parse(vigente?.aceptado_at ?? ""))).toBe(false);
      expect(tieneConsentimientoDatosSalud(vigente, CONSENT_VERSION)).toBe(true);
    });
  });
});
