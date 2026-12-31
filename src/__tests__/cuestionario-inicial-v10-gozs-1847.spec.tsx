import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1847: Cuestionario inicial v10 (pieza 04). Sin style inline, estados guardando / error / sin conexión
// y selección con tilde. Lo visual (tema noche, 48 px medidos, safe-area) se declara en la issue.

vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: async () => ({ data: null, error: null }),
  });
  return { supabase: { from: () => q, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));

// SSR (React 19): los hooks de Zustand leen getState() para reflejar el estado del test.
const { comoHook } = vi.hoisted(() => ({
  comoHook: <T extends { getState: () => unknown }>(store: T) =>
    Object.assign((sel?: (s: any) => unknown) => (typeof sel === "function" ? sel(store.getState()) : store.getState()), store),
}));
vi.mock("@/store/use-athlete-store", async (orig) => {
  const mod = await orig<typeof import("@/store/use-athlete-store")>();
  return { ...mod, useAthleteStore: comoHook(mod.useAthleteStore) };
});
vi.mock("@/store/use-offline-queue", async (orig) => {
  const mod = await orig<typeof import("@/store/use-offline-queue")>();
  return { ...mod, useOfflineQueueStore: comoHook(mod.useOfflineQueueStore) };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { CuestionarioInicial } from "@/components/athlete/cuestionario-inicial";
import { useAthleteStore } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import type { AlumnoCuestionarioInicial } from "@/types/database.types";

const ALUMNO = "00000000-0000-4000-8000-000000001847";

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const vista = () => <CuestionarioInicial athleteId={ALUMNO} athleteName="Alumna Real" />;

function contestar(r: ReturnType<typeof render>) {
  fireEvent.click(r.getByTestId("opt-objetivo-Fuerza"));
  fireEvent.click(r.getByTestId("opt-experiencia-MAS_2_ANOS"));
  fireEvent.click(r.getByTestId("opt-dias-3"));
  fireEvent.click(r.getByTestId("opt-minutos-60"));
  fireEvent.click(r.getByTestId("opt-lesiones-no"));
  fireEvent.click(r.getByTestId("opt-lugar-GYM"));
}

const enviar = (r: ReturnType<typeof render>) =>
  (r.container.querySelector("form") as any).__reactProps.onSubmit({ preventDefault: () => {} });

const conStyle = (el: Element): number =>
  (el.getAttribute?.("style") != null ? 1 : 0) + Array.from(el.children ?? []).reduce((n, c) => n + conStyle(c), 0);

describe("GOZS-1847 · Cuestionario inicial v10", () => {
  const saveOriginal = useAthleteStore.getState().saveCuestionarioInicial;

  beforeEach(() => {
    resetBackoffCola();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.setState({ cuestionarioInicial: null, saveCuestionarioInicial: saveOriginal });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GIVEN el formulario THEN no hay ningún atributo style: todo va por clases .a-cuest-*", async () => {
    const r = render(vista());
    await flush();
    contestar(r);
    r.rerender(vista());
    const raiz = r.getByTestId("cuestionario-inicial-container");
    expect(raiz.className).toContain("a-cuest");
    expect(conStyle(raiz)).toBe(0);
    expect(r.container.querySelector(".a-cuest-cab")).toBeTruthy();
    expect(r.container.querySelector(".a-cuest-pie")).toBeTruthy();
  });

  it("GIVEN el cuestionario ya enviado THEN el resumen tampoco usa style y muestra las filas", async () => {
    useAthleteStore.setState({
      cuestionarioInicial: {
        id: "c1",
        alumno_id: ALUMNO,
        objetivo_principal: "Fuerza",
        dias_disponibles_semana: 3,
        minutos_por_sesion: 60,
        tiene_lesiones: false,
        zonas_lesion: [],
        respuestas_extra: { comentarios: "Prefiero la tarde" },
        completado_at: "2027-01-04T12:00:00Z",
      } as unknown as AlumnoCuestionarioInicial,
    });
    const r = render(vista());
    await flush();
    const raiz = r.getByTestId("cuestionario-inicial-container");
    expect(conStyle(raiz)).toBe(0);
    expect(r.container.querySelectorAll(".a-cuest-fila").length).toBeGreaterThanOrEqual(5);
    expect(r.getByTestId("cuestionario-resumen-comentarios").textContent).toBe("Prefiero la tarde");
  });

  it("GIVEN una opción de tarjeta elegida THEN se marca con tilde además del color (aria-pressed)", async () => {
    const r = render(vista());
    await flush();
    const op = r.getByTestId("opt-objetivo-Fuerza");
    expect(op.querySelector(".a-ck")).toBeNull();
    fireEvent.click(op);
    r.rerender(vista());
    const elegida = r.getByTestId("opt-objetivo-Fuerza");
    expect(elegida.getAttribute("aria-pressed")).toBe("true");
    expect(elegida.querySelector(".a-ck")).toBeTruthy();
    expect(r.getByTestId("opt-objetivo-Hipertrofia").querySelector(".a-ck")).toBeNull();
  });

  it("GIVEN un envío en curso THEN el botón dice «Guardando…», queda deshabilitado y el form avisa aria-busy", async () => {
    let soltar: (v: { success: boolean }) => void = () => {};
    const save = vi.fn(() => new Promise<{ success: boolean }>((res) => (soltar = res)));
    useAthleteStore.setState({ saveCuestionarioInicial: save as any });
    const r = render(vista());
    await flush();
    contestar(r);
    const envio = enviar(r);
    await flush();
    r.rerender(vista());
    const btn = r.getByTestId("submit-cuestionario-btn");
    expect(btn.textContent).toBe("Guardando…");
    expect(btn.hasAttribute("disabled")).toBe(true);
    expect(r.container.querySelector("form")!.getAttribute("aria-busy")).toBe("true");
    // Un segundo toque mientras guarda no dispara otro envío (isSaving atómico).
    void enviar(r);
    expect(save).toHaveBeenCalledTimes(1);
    soltar({ success: true });
    await envio;
  });

  it("GIVEN el guardado falla THEN aparece el aviso de error con el motivo y el botón ofrece reintentar", async () => {
    useAthleteStore.setState({
      saveCuestionarioInicial: (async () => ({ success: false, error: "No pudimos identificar tu perfil." })) as any,
    });
    const r = render(vista());
    await flush();
    contestar(r);
    await enviar(r);
    await flush();
    r.rerender(vista());
    const aviso = r.getByTestId("cuestionario-feedback-msg");
    expect(aviso.getAttribute("role")).toBe("alert");
    expect(aviso.className).toContain("a-cuest-aviso--er");
    expect(aviso.textContent).toContain("No se pudieron guardar tus respuestas");
    expect(aviso.textContent).toContain("No pudimos identificar tu perfil.");
    const btn = r.getByTestId("submit-cuestionario-btn");
    expect(btn.textContent).toBe("Reintentar");
    expect(btn.hasAttribute("disabled")).toBe(false);
  });

  it("GIVEN el guardado lanza una excepción THEN el botón no queda trabado en «Guardando…»", async () => {
    useAthleteStore.setState({
      saveCuestionarioInicial: (async () => {
        throw new Error("boom");
      }) as any,
    });
    const r = render(vista());
    await flush();
    contestar(r);
    await enviar(r);
    await flush();
    r.rerender(vista());
    expect(r.getByTestId("submit-cuestionario-btn").textContent).toBe("Reintentar");
    expect(r.getByTestId("cuestionario-feedback-msg").textContent).toContain("Tus respuestas siguen acá");
  });

  it("GIVEN sin señal THEN se ve el aviso «Sin conexión» y con señal no", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const r = render(vista());
    await flush();
    const aviso = r.getByTestId("cuestionario-sin-conexion");
    expect(aviso.getAttribute("role")).toBe("status");
    expect(aviso.textContent).toContain("Sin conexión");
    expect(aviso.textContent).toContain("Tus respuestas quedan en el teléfono");
    useOfflineQueueStore.setState({ isOnline: true });
    r.rerender(vista());
    expect(r.queryByTestId("cuestionario-sin-conexion")).toBeNull();
  });

  it("GIVEN la hoja del cuestionario THEN la animación de entrada declara su par de movimiento reducido y no usa px", () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), "src/app/(athlete)/athlete/v7/08-clases-cuestionario-molestias.css"),
      "utf8",
    );
    const bloque = css.slice(css.indexOf("GOZS-1847"));
    expect(bloque).toMatch(/\.a-cuest\s*\{[^}]*animation:\s*a-cuest-entra/);
    expect(bloque).toMatch(/@keyframes a-cuest-entra/);
    expect(bloque).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.theme-athlete\[data-v7\] \.a-cuest\s*\{\s*animation:\s*none/);
    expect(bloque).not.toMatch(/\d+px/);
    expect(bloque).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });
});
