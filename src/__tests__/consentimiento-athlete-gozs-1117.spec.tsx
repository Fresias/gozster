import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import * as fs from "node:fs";
import * as path from "node:path";

const insertMock = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: () => ({ insert: insertMock }),
    auth: { getUser: async () => ({ data: { user: null } }) },
  },
}));

// SSR (React 19): el hook de Zustand lee getInitialState() en el servidor; se lee getState() en el spec.
vi.mock("@/store/use-consentimiento-store", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/store/use-consentimiento-store")>();
  const hook = Object.assign(
    (sel: (s: ReturnType<typeof real.useConsentimientoStore.getState>) => unknown) => sel(real.useConsentimientoStore.getState()),
    real.useConsentimientoStore,
  );
  return { ...real, useConsentimientoStore: hook };
});

import { useConsentimientoStore } from "@/store/use-consentimiento-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useAthleteStore } from "@/store/use-athlete-store";
import { ConsentimientoGate } from "@/components/athlete/consentimiento-gate";
import { renderizarMarkdownLegal } from "@/lib/legal/texto-legal";
import { CONSENT_VERSION, aceptaDatosSaludVigente, esConsentimientoVigente } from "@/lib/legal/consentimiento";
import { config as middlewareConfig } from "@/middleware";

const inicial = useConsentimientoStore.getInitialState();

function render() {
  return renderToStaticMarkup(
    <ConsentimientoGate texto={<p>texto legal</p>}>
      <main>app</main>
    </ConsentimientoGate>,
  );
}

beforeEach(() => {
  insertMock.mockReset();
  insertMock.mockResolvedValue({ error: null });
  useConsentimientoStore.setState(inicial, true);
  useOfflineQueueStore.setState({ isOnline: true });
});

describe("GOZS-1117 · gate de consentimiento", () => {
  it("GIVEN alumno sin consentimiento verificado THEN ve la pantalla con 2 checkboxes sin pre-marcar y la app queda inert", () => {
    useConsentimientoStore.setState({ verificado: true });
    const html = render();
    expect(html).toContain('data-testid="consentimiento-gate"');
    expect(html).toContain('href="/legal/privacidad"');
    expect(html).toMatch(/<input[^>]*data-testid="consentimiento-tratamiento"/);
    expect(html).toMatch(/<input[^>]*data-testid="consentimiento-salud"/);
    expect(html).not.toContain("checked");
    expect(html).toContain("inert");
    expect(html).toMatch(/data-testid="consentimiento-continuar"[^>]*disabled|disabled[^>]*data-testid="consentimiento-continuar"/);
  });

  it("GIVEN consentimiento vigente THEN no hay gate; sin verificar tampoco parpadea", () => {
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true });
    expect(render()).not.toContain("consentimiento-gate");
    useConsentimientoStore.setState(inicial, true);
    expect(render()).not.toContain("consentimiento-gate");
  });

  it("GIVEN CONSENT_VERSION cambia THEN un consentimiento de otra versión no es vigente", () => {
    expect(esConsentimientoVigente({ version: "2026-12-v0", aceptaTratamiento: true, aceptaDatosSalud: true })).toBe(false);
    useConsentimientoStore.setState({ verificado: true, version: "2026-12-v0", aceptaTratamiento: true });
    expect(render()).toContain("consentimiento-gate");
  });

  it("GIVEN pidió habilitar salud THEN reabre la pantalla solo con el checkbox de salud", () => {
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true, reabrirSalud: true });
    const html = render();
    expect(html).toContain("consentimiento-salud");
    expect(html).not.toContain("consentimiento-tratamiento");
  });
});

describe("GOZS-1117 · aceptar y cola offline", () => {
  it("rechaza continuar sin aceptar el tratamiento y no escribe", async () => {
    const r = await useConsentimientoStore.getState().aceptar({ tratamiento: false, salud: true });
    expect(r.success).toBe(false);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("acepta solo tratamiento: inserta con acepta_datos_salud=false y deshabilita datos de salud", async () => {
    const r = await useConsentimientoStore.getState().aceptar({ tratamiento: true, salud: false });
    expect(r).toEqual({ success: true });
    expect(insertMock).toHaveBeenCalledTimes(1);
    const fila = insertMock.mock.calls[0]![0];
    expect(fila).toMatchObject({ version: CONSENT_VERSION, acepta_tratamiento: true, acepta_datos_salud: false });
    const s = useConsentimientoStore.getState();
    expect(s.pendiente).toBe(false);
    expect(aceptaDatosSaludVigente(s)).toBe(false);
  });

  it("sin señal: entra, queda pendiente y sincroniza al reconectar con el id y aceptado_at originales", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const r = await useConsentimientoStore.getState().aceptar({ tratamiento: true, salud: true });
    expect(r).toEqual({ success: true, offline: true });
    expect(insertMock).not.toHaveBeenCalled();
    const { id, aceptadoAt } = useConsentimientoStore.getState();
    expect(useConsentimientoStore.getState().pendiente).toBe(true);
    expect(esConsentimientoVigente(useConsentimientoStore.getState())).toBe(true);

    expect(await useConsentimientoStore.getState().sincronizarPendiente()).toBe(false);
    useOfflineQueueStore.setState({ isOnline: true });
    expect(await useConsentimientoStore.getState().sincronizarPendiente()).toBe(true);
    expect(insertMock.mock.calls[0]![0]).toMatchObject({ id, aceptado_at: aceptadoAt, acepta_datos_salud: true });
    expect(useConsentimientoStore.getState().pendiente).toBe(false);
  });

  it("un reintento duplicado (23505) cuenta como sincronizado", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    await useConsentimientoStore.getState().aceptar({ tratamiento: true, salud: false });
    useOfflineQueueStore.setState({ isOnline: true });
    insertMock.mockResolvedValue({ error: { code: "23505", message: "duplicate" } });
    expect(await useConsentimientoStore.getState().sincronizarPendiente()).toBe(true);
    expect(useConsentimientoStore.getState().pendiente).toBe(false);
  });

  it("un error de red deja el consentimiento pendiente", async () => {
    insertMock.mockResolvedValue({ error: { code: "08006", message: "net" } });
    const r = await useConsentimientoStore.getState().aceptar({ tratamiento: true, salud: false });
    expect(r).toEqual({ success: true, offline: true });
    expect(useConsentimientoStore.getState().pendiente).toBe(true);
  });
});

describe("GOZS-1117 · Tengo una molestia sin consentimiento de salud", () => {
  const input = {
    ejercicioEnRutinaId: "e1",
    ejercicioId: "e1",
    zona: "HOMBRO" as const,
    eva: 3,
  };

  it("no registra molestias si el alumno ya verificó y no aceptó datos de salud", async () => {
    useConsentimientoStore.setState({ verificado: true, version: CONSENT_VERSION, aceptaTratamiento: true, aceptaDatosSalud: false });
    const antes = useAthleteStore.getState().molestiasPendientesFueraDeSesion.length;
    await expect(useAthleteStore.getState().reportarMolestia(input)).rejects.toThrow(/no consentidos/);
    expect(useAthleteStore.getState().molestiasPendientesFueraDeSesion.length).toBe(antes);
  });

  it("el botón está deshabilitado y hay una nota con enlace para habilitar", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/components/athlete/ejercicio-activo.tsx"), "utf-8");
    expect(src).toContain("disabled={saludBloqueada}");
    expect(src).toContain("exercise-pain-consent-note-");
    expect(src).toContain("onClick={pedirHabilitarSalud}");
  });
});

describe("GOZS-1117 · /legal/privacidad pública", () => {
  it("el middleware no cubre /legal (sin redirect a login)", () => {
    expect(middlewareConfig.matcher.some((m) => m.startsWith("/legal"))).toBe(false);
  });

  it("el markdown se renderiza sin librería: título, negritas y cursiva", () => {
    const html = renderToStaticMarkup(<>{renderizarMarkdownLegal("# T\n\n**A:** b *c*")}</>);
    expect(html).toBe("<h1>T</h1><p><strong>A:</strong> b <em>c</em></p>");
  });

  it("el texto legal incluye la leyenda AAIP y los placeholders del responsable", () => {
    const md = fs.readFileSync(path.join(process.cwd(), "docs/legal/consentimiento-datos.md"), "utf-8");
    expect(md).toContain("AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA");
    expect(md).toContain("{{RESPONSABLE_NOMBRE}}");
    expect(md).toContain("transferencia internacional");
  });
});
