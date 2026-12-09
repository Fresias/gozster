import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSENT_VERSION, filaVigente } from "@/lib/consentimiento";

const insert = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ insert }),
  },
}));

// SSR (React 19): el hook de Zustand lee el estado inicial; se resuelve vía getState().
vi.mock("@/store/use-consentimiento-store", async (orig) => {
  const mod = await orig<typeof import("@/store/use-consentimiento-store")>();
  const real = mod.useConsentimientoStore;
  const hook = Object.assign(
    (sel?: (s: ReturnType<typeof real.getState>) => unknown) => (sel ? sel(real.getState()) : real.getState()),
    real,
  );
  return { ...mod, useConsentimientoStore: hook };
});

import { useConsentimientoStore, consentimientoVigente } from "@/store/use-consentimiento-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import PrivacidadPage from "@/app/legal/privacidad/page";
import { ConsentimientoGate } from "@/components/athlete/consentimiento-gate";
import { PainReportModal } from "@/components/athlete/pain-report-modal";

const fila = (o = {}) => ({
  version: CONSENT_VERSION,
  acepta_tratamiento: true,
  acepta_datos_salud: false,
  aceptado_at: "2026-12-01T10:00:00Z",
  revocado_at: null,
  ...o,
});

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  useConsentimientoStore.setState(useConsentimientoStore.getInitialState(), true);
  useOfflineQueueStore.setState({ isOnline: true });
});

describe("filaVigente / versión", () => {
  it("exige la versión actual y no revocada", () => {
    expect(filaVigente([fila()])).not.toBeNull();
    expect(filaVigente([fila({ version: "2026-01-v0" })])).toBeNull();
    expect(filaVigente([fila({ revocado_at: "2026-12-02T00:00:00Z" })])).toBeNull();
    expect(filaVigente([fila({ acepta_tratamiento: false })])).toBeNull();
  });
  it("si CONSENT_VERSION cambia, lo aceptado antes deja de ser vigente", () => {
    useConsentimientoStore.setState({ version: "vieja", aceptaTratamiento: true });
    expect(consentimientoVigente(useConsentimientoStore.getState())).toBe(false);
  });
});

describe("aceptar", () => {
  it("online inserta la fila con solo tratamiento", async () => {
    await useConsentimientoStore.getState().aceptar({ datosSalud: false });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "u1", version: CONSENT_VERSION, acepta_tratamiento: true, acepta_datos_salud: false }),
    );
    expect(useConsentimientoStore.getState().pendiente).toBe(false);
  });
  it("offline encola con su aceptado_at original y sincroniza al reconectar", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    await useConsentimientoStore.getState().aceptar({ datosSalud: true });
    const { aceptadoAt, pendiente } = useConsentimientoStore.getState();
    expect(pendiente).toBe(true);
    expect(insert).not.toHaveBeenCalled();
    expect(consentimientoVigente(useConsentimientoStore.getState())).toBe(true);

    useOfflineQueueStore.setState({ isOnline: true });
    await useConsentimientoStore.getState().sincronizar();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ aceptado_at: aceptadoAt, acepta_datos_salud: true }));
    expect(useConsentimientoStore.getState().pendiente).toBe(false);
  });
});

describe("UI", () => {
  it("el gate no se muestra hasta verificar, y no bloquea si ya hay consentimiento", () => {
    expect(renderToStaticMarkup(<ConsentimientoGate />)).toBe("");
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true });
    expect(renderToStaticMarkup(<ConsentimientoGate />)).toBe("");
  });
  it("sin consentimiento muestra checkboxes sin pre-marcar y aceptar deshabilitado", () => {
    useConsentimientoStore.setState({ verificado: true });
    const html = renderToStaticMarkup(<ConsentimientoGate />);
    expect(html).toContain('data-testid="consentimiento-gate"');
    expect(html).toContain("/legal/privacidad");
    expect(html).not.toMatch(/checked/);
    expect(html).toMatch(/disabled=""[^>]*data-testid="consentimiento-aceptar"|data-testid="consentimiento-aceptar"[^>]*disabled/);
  });
  it("Tengo una molestia: sin datos de salud muestra la nota y no el formulario", () => {
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true, aceptaDatosSalud: false });
    const html = renderToStaticMarkup(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />);
    expect(html).toContain("pain-consent-nota");
    expect(html).not.toContain("pain-exercise-select");
  });
  it("con datos de salud aceptados muestra el formulario", () => {
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true, aceptaDatosSalud: true });
    const html = renderToStaticMarkup(<PainReportModal isOpen onClose={() => {}} onSavePainReport={() => {}} />);
    expect(html).toContain("pain-exercise-select");
  });
});

describe("/legal/privacidad", () => {
  it("renderiza el texto y queda fuera del matcher del middleware", () => {
    const html = renderToStaticMarkup(<PrivacidadPage />);
    expect(html).toContain("Ley N° 25.326");
    expect(html).toContain("transferencia internacional");
    const mw = readFileSync(join(process.cwd(), "src/middleware.ts"), "utf8");
    expect(mw).toMatch(/matcher: \["\/studio\/:path\*", "\/athlete\/:path\*"\]/);
  });
});
