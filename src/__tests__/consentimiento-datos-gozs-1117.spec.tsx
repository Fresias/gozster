import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { supabase } from "@/lib/supabase/client";

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const { createSupabaseClientMock } = await import("./helpers/supabase-client-mock");
  return { supabase: createSupabaseClientMock({ rpcData: true }) };
});

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState(),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { setStorageUser } from "@/lib/user-storage";
import { ConsentimientoDatosGate } from "@/components/athlete/consentimiento-datos-gate";
import { PainReportModal } from "@/components/athlete/pain-report-modal";
import PrivacidadPage from "@/app/legal/privacidad/page";
import { config as middlewareConfig } from "@/middleware";
import { CONSENT_VERSION, consentimientoVigente, type RegistroConsentimiento } from "@/lib/consentimiento";
import { CONSENTIMIENTO_SECCIONES } from "@/lib/consentimiento-texto";

const ALUMNO = "11111111-1111-4111-8111-111111111117";
const ROOT = process.cwd();

type Resultado = { data: unknown; error: { code?: string; message: string } | null };

/** Espía `supabase.from("consentimientos_datos")`: registra inserts y responde selects con `filas`. */
function espiarConsentimientos(opts: { filas?: unknown[]; errorInsert?: Resultado["error"] } = {}) {
  const inserts: Array<Record<string, unknown>> = [];
  const original = supabase.from.bind(supabase);
  const spy = vi.spyOn(supabase, "from").mockImplementation(((tabla: string) => {
    if (tabla !== "consentimientos_datos") return original(tabla);
    const result: Resultado = { data: opts.filas ?? [], error: null };
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    for (const m of ["select", "eq", "order", "limit"]) builder[m] = chain;
    builder.then = (ok: (r: Resultado) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko);
    builder.insert = (fila: Record<string, unknown>) => {
      inserts.push(fila);
      return Promise.resolve({ data: null, error: opts.errorInsert ?? null });
    };
    return builder;
  }) as never);
  return { inserts, spy };
}

function registro(parcial: Partial<RegistroConsentimiento> = {}): RegistroConsentimiento {
  return {
    id: "30000000-0000-4000-8000-000000000117",
    version: CONSENT_VERSION,
    aceptaTratamiento: true,
    aceptaDatosSalud: true,
    aceptadoAt: "2026-12-01T12:00:00.000Z",
    userAgent: null,
    ...parcial,
  };
}

/** El renderer de test solo propaga `checked` vía change. */
const marcar = (el: HTMLElement) => fireEvent.change(el, { target: { value: "on", checked: true } });

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  setStorageUser(ALUMNO);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
  useAthleteStore.setState({
    onboardingCompletado: true, // alumno existente: ya hizo el onboarding
    consentimientoDatos: null,
    consentimientoPendiente: null,
    consentimientoAbierto: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  setStorageUser(null);
});

describe("GOZS-1117 · gate de consentimiento en Athlete App", () => {
  it("GIVEN un alumno existente sin consentimiento WHEN entra a /athlete THEN ve la pantalla bloqueante y no puede seguir sin aceptar el tratamiento", async () => {
    espiarConsentimientos({ filas: [] });
    const { container, getByTestId } = render(<ConsentimientoDatosGate />);
    await vi.waitFor(() => expect(container.innerHTML).toContain('data-testid="consentimiento-gate"'));

    const tratamiento = getByTestId("consentimiento-check-tratamiento") as HTMLInputElement;
    const salud = getByTestId("consentimiento-check-salud") as HTMLInputElement;
    // Dos casillas separadas, ninguna pre-marcada.
    expect(tratamiento.checked).toBe(false);
    expect(salud.checked).toBe(false);
    expect((getByTestId("consentimiento-aceptar") as HTMLButtonElement).disabled).toBe(true);
    expect(container.innerHTML).toContain('href="/legal/privacidad"');
    expect(container.textContent).toContain("Ley N° 25.326");

    // Solo datos de salud no alcanza: el tratamiento es obligatorio.
    marcar(salud);
    expect((getByTestId("consentimiento-aceptar") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(getByTestId("consentimiento-aceptar"));
    expect(useAthleteStore.getState().consentimientoDatos).toBeNull();
  });

  it("el layout del alumno monta el gate junto al onboarding (también para quien ya lo completó)", () => {
    const layout = fs.readFileSync(path.join(ROOT, "src/app/(athlete)/athlete/layout.tsx"), "utf8");
    expect(layout).toMatch(/<OnboardingAlumno \/>[\s\S]*<ConsentimientoDatosGate \/>/);
  });

  it("si el servidor ya tiene un consentimiento vigente (otro dispositivo) no muestra el gate", async () => {
    espiarConsentimientos({
      filas: [{ id: "x", version: CONSENT_VERSION, acepta_tratamiento: true, acepta_datos_salud: false, aceptado_at: "2026-12-01T12:00:00Z", user_agent: null, revocado_at: null }],
    });
    const { container } = render(<ConsentimientoDatosGate />);
    await vi.waitFor(() => expect(useAthleteStore.getState().consentimientoDatos?.id).toBe("x"));
    expect(container.innerHTML).not.toContain("consentimiento-gate");
  });

  it("una fila revocada no habilita la app", async () => {
    espiarConsentimientos({
      filas: [{ id: "r", version: CONSENT_VERSION, acepta_tratamiento: true, acepta_datos_salud: true, aceptado_at: "2026-12-01T12:00:00Z", user_agent: null, revocado_at: "2026-12-02T12:00:00Z" }],
    });
    await useAthleteStore.getState().cargarConsentimiento();
    expect(useAthleteStore.getState().consentimientoDatos).toBeNull();
  });

  it("GIVEN la pantalla WHEN acepta solo tratamiento THEN inserta acepta_datos_salud = false y la hoja de molestia queda deshabilitada con explicación", async () => {
    const { inserts } = espiarConsentimientos({ filas: [] });
    const { container, getByTestId } = render(<ConsentimientoDatosGate />);
    await vi.waitFor(() => expect(container.innerHTML).toContain("consentimiento-gate"));

    marcar(getByTestId("consentimiento-check-tratamiento"));
    fireEvent.click(getByTestId("consentimiento-aceptar"));
    await vi.waitFor(() => expect(inserts).toHaveLength(1));

    expect(inserts[0]).toMatchObject({
      user_id: ALUMNO,
      version: CONSENT_VERSION,
      acepta_tratamiento: true,
      acepta_datos_salud: false,
    });
    expect(useAthleteStore.getState().consentimientoPendiente).toBeNull();

    const html = renderToStaticMarkup(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />);
    expect(html).toContain('data-testid="pain-sin-consentimiento-salud"');
    expect(html).toContain('data-testid="pain-habilitar-datos-salud"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="submit-pain-report-btn"/);
    expect(html).not.toContain('data-testid="zona-btn-rodilla"');
  });

  it("sin consentimiento de salud no se escribe ninguna molestia (ni local ni registrar_molestia)", async () => {
    useAthleteStore.setState({ consentimientoDatos: registro({ aceptaDatosSalud: false }) });
    const rpc = vi.spyOn(supabase, "rpc");
    const antes = useAthleteStore.getState().currentSession.molestias?.length ?? 0;
    await expect(
      useAthleteStore.getState().reportarMolestia({
        ejercicioEnRutinaId: "e1",
        ejercicioId: "e1",
        zona: "RODILLA",
        eva: 5,
        sintomas: [],
      } as never),
    ).rejects.toThrow(/consentimiento/);
    expect(useAthleteStore.getState().currentSession.molestias?.length ?? 0).toBe(antes);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("'Habilitar datos de salud' reabre la pantalla; al aceptar salud la hoja vuelve a mostrar el formulario", async () => {
    const { inserts } = espiarConsentimientos();
    useAthleteStore.setState({ consentimientoDatos: registro({ aceptaDatosSalud: false }) });
    const hoja = render(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />);
    fireEvent.click(hoja.getByTestId("pain-habilitar-datos-salud"));
    expect(useAthleteStore.getState().consentimientoAbierto).toBe(true);

    const gate = render(<ConsentimientoDatosGate />);
    expect(gate.container.innerHTML).toContain("consentimiento-gate");
    marcar(gate.getByTestId("consentimiento-check-tratamiento"));
    marcar(gate.getByTestId("consentimiento-check-salud"));
    fireEvent.click(gate.getByTestId("consentimiento-aceptar"));
    await vi.waitFor(() => expect(inserts).toHaveLength(1));
    expect(inserts[0]).toMatchObject({ acepta_tratamiento: true, acepta_datos_salud: true });
    expect(useAthleteStore.getState().consentimientoAbierto).toBe(false);

    const html = renderToStaticMarkup(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />);
    expect(html).toContain('data-testid="zona-btn-rodilla"');
    expect(html).not.toContain("pain-sin-consentimiento-salud");
  });

  it("GIVEN un alumno sin señal WHEN acepta THEN entra a la app y la fila se sincroniza al reconectar con el aceptado_at original", async () => {
    const { inserts } = espiarConsentimientos({ filas: [] });
    useOfflineQueueStore.setState({ isOnline: false });

    const { container, getByTestId } = render(<ConsentimientoDatosGate />);
    // Sin red no se puede consultar el servidor: se muestra la pantalla igual.
    await vi.waitFor(() => expect(container.innerHTML).toContain("consentimiento-gate"));
    marcar(getByTestId("consentimiento-check-tratamiento"));
    fireEvent.click(getByTestId("consentimiento-aceptar"));
    await flush();

    const local = useAthleteStore.getState().consentimientoDatos;
    expect(consentimientoVigente(local)).toBe(true); // entra a la app
    expect(useAthleteStore.getState().consentimientoPendiente?.id).toBe(local?.id);
    expect(inserts).toHaveLength(0);

    // Pasa el tiempo antes de recuperar la señal.
    await new Promise((r) => setTimeout(r, 20));
    useOfflineQueueStore.setState({ isOnline: true });
    await expect(useAthleteStore.getState().sincronizarConsentimientoPendiente()).resolves.toBe(true);

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ id: local!.id, aceptado_at: local!.aceptadoAt });
    expect(useAthleteStore.getState().consentimientoPendiente).toBeNull();
  });

  it("si la fila ya había llegado (23505 por id repetido) da el pendiente por sincronizado; otro error lo deja en cola", async () => {
    useAthleteStore.setState({ consentimientoDatos: registro(), consentimientoPendiente: registro() });
    espiarConsentimientos({ errorInsert: { code: "500", message: "boom" } });
    await expect(useAthleteStore.getState().sincronizarConsentimientoPendiente()).resolves.toBe(false);
    expect(useAthleteStore.getState().consentimientoPendiente).not.toBeNull();

    vi.restoreAllMocks();
    espiarConsentimientos({ errorInsert: { code: "23505", message: "duplicate key" } });
    await expect(useAthleteStore.getState().sincronizarConsentimientoPendiente()).resolves.toBe(true);
    expect(useAthleteStore.getState().consentimientoPendiente).toBeNull();
  });

  it("el shell sincroniza el consentimiento pendiente al abrir y al reconectar", () => {
    const shell = fs.readFileSync(path.join(ROOT, "src/components/athlete/athlete-shell.tsx"), "utf8");
    expect(shell.match(/sincronizarConsentimientoPendiente\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("el consentimiento y su pendiente se persisten por usuario (sobreviven a recargar sin red)", () => {
    const store = fs.readFileSync(path.join(ROOT, "src/store/use-athlete-store.ts"), "utf8");
    expect(store).toContain("consentimientoDatos: state.consentimientoDatos,");
    expect(store).toContain("consentimientoPendiente: state.consentimientoPendiente,");
  });

  it("GIVEN CONSENT_VERSION cambia WHEN el alumno vuelve a entrar THEN se le pide aceptar de nuevo", async () => {
    espiarConsentimientos({ filas: [] });
    useAthleteStore.setState({ consentimientoDatos: registro({ version: "2025-01-v0" }) });
    expect(consentimientoVigente(useAthleteStore.getState().consentimientoDatos)).toBe(false);
    const { container } = render(<ConsentimientoDatosGate />);
    await vi.waitFor(() => expect(container.innerHTML).toContain("consentimiento-gate"));
  });
});

describe("GOZS-1117 · /legal/privacidad pública", () => {
  it("GIVEN un visitante sin sesión WHEN abre /legal/privacidad THEN el middleware de auth no la intercepta", () => {
    for (const m of middlewareConfig.matcher) {
      expect(m.startsWith("/legal")).toBe(false);
      expect(m === "/:path*" || m === "/(.*)").toBe(false);
    }
  });

  it("renderiza el texto completo, con la leyenda AAIP y la versión", () => {
    const html = renderToStaticMarkup(<PrivacidadPage />);
    expect(html).toContain(CONSENT_VERSION);
    for (const s of CONSENTIMIENTO_SECCIONES) expect(html).toContain(s.texto.slice(0, 60));
    expect(html).toContain("AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA");
  });

  it("docs/legal/consentimiento-datos.md y el texto de la UI coinciden", () => {
    const md = fs
      .readFileSync(path.join(ROOT, "docs/legal/consentimiento-datos.md"), "utf8")
      .replace(/\*\*/g, "")
      .replace(/\*/g, "");
    expect(md).toContain(`CONSENT_VERSION = "${CONSENT_VERSION}"`);
    for (const s of CONSENTIMIENTO_SECCIONES) {
      expect(md).toContain(s.titulo ? `${s.titulo}: ${s.texto}` : s.texto);
    }
  });
});
