// @vitest-environment jsdom
// GOZS-1851 · «Registrar pago» v10 (pieza 15 con alcance acotado): guardado atómico con `isSaving`
// (sin doble envío), guardado fallido visible y reintentable, monto de la cuota en formato GLOSSARY
// y hoja 21 sin hex/rgba/px con objetivos de 44 px.
import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RegistrarPagoHoja, type ValoresPago } from "@/components/coach/registrar-pago-hoja";
import { formatearDinero } from "@/lib/formato";
import { partesCssStudioV3 } from "@/__tests__/helpers/studio-v3-css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_IDS = {
  monto: "input-pago-monto",
  transferencia: "medio-transferencia-btn",
  efectivo: "medio-efectivo-btn",
  nota: "input-pago-notas",
  cancelar: "cancelar-pago-btn",
  confirmar: "confirmar-pago-submit-btn",
} as const;

const PAGO = {
  alumnoNombre: "Ana Fernández",
  concepto: "Funcional 2x semana",
  vence: "2027-01-04",
  diaVencimiento: 4,
  monto: 25000,
};

type Diferido = { resolver: () => void; promesa: Promise<void> };
function diferido(): Diferido {
  let resolver!: () => void;
  const promesa = new Promise<void>((r) => (resolver = r));
  return { resolver, promesa };
}

/** Como Cobros: quien llama guarda, y si falla deja el texto en `error`. */
function ConCaller({ guardar }: { guardar: (v: ValoresPago) => Promise<void> }) {
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="theme-studio" data-v3="">
      <RegistrarPagoHoja
        open
        onOpenChange={() => {}}
        pago={PAGO}
        guardando={false}
        error={error}
        onConfirmar={async (v) => {
          setError(null);
          try {
            await guardar(v);
          } catch {
            setError("No pudimos registrar el pago. Revisá tu conexión e intentá de nuevo.");
          }
        }}
        formatearDinero={(m) => formatearDinero(m)}
        tituloId="registrar-pago-titulo"
        testIds={TEST_IDS}
        data-testid="registrar-pago-dialog"
      />
    </div>
  );
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const $ = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const boton = () => $(TEST_IDS.confirmar) as HTMLButtonElement;
const form = () => $("sheet-registrar-pago-form") as HTMLFormElement;

async function montar(guardar: (v: ValoresPago) => Promise<void>) {
  await act(async () => {
    root.render(<ConCaller guardar={guardar} />);
  });
}

describe("GOZS-1851 · Registrar pago: sin envíos duplicados", () => {
  it("GIVEN un guardado en curso WHEN se envía dos veces en el mismo tick y se vuelve a hacer clic THEN guarda una sola vez y el botón queda ocupado", async () => {
    const enVuelo = diferido();
    const guardar = vi.fn(() => enVuelo.promesa);
    await montar(guardar);

    await act(async () => {
      // Doble Enter / doble clic antes de que React vuelva a dibujar.
      form().requestSubmit();
      form().requestSubmit();
    });
    await act(async () => {
      boton().click();
    });

    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar).toHaveBeenCalledWith(expect.objectContaining({ monto: 25000, medio: "TRANSFERENCIA" }));
    expect(boton().disabled).toBe(true);
    expect(boton().textContent).toContain("Guardando…");
    expect(($(TEST_IDS.cancelar) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      enVuelo.resolver();
      await enVuelo.promesa;
    });
    expect(boton().disabled).toBe(false);
    expect(boton().textContent).toContain("Registrar pago");
  });
});

describe("GOZS-1851 · Registrar pago: guardado fallido visible y reintentable", () => {
  it("GIVEN «Registrar pago» WHEN falla el guardado THEN se ve el error, el botón no queda trabado y reintentar guarda de nuevo", async () => {
    const guardar = vi.fn<(v: ValoresPago) => Promise<void>>().mockRejectedValueOnce(new Error("red")).mockResolvedValueOnce();
    await montar(guardar);
    expect($("registrar-pago-error")).toBeNull();

    await act(async () => {
      boton().click();
    });

    const aviso = $("registrar-pago-error");
    expect(aviso).not.toBeNull();
    expect(aviso!.getAttribute("role")).toBe("alert");
    expect(aviso!.textContent).toContain("No se registró el pago de Ana Fernández");
    expect(aviso!.textContent).toContain("Revisá tu conexión");
    expect(aviso!.textContent).toContain("La cuota sigue pendiente.");
    // No queda trabado: los dos caminos para reintentar están habilitados.
    expect(boton().disabled).toBe(false);
    expect(boton().textContent).toContain("Registrar pago");
    const reintentar = $("registrar-pago-reintentar") as HTMLButtonElement;
    expect(reintentar.disabled).toBe(false);
    expect(guardar).toHaveBeenCalledTimes(1);

    await act(async () => {
      reintentar.click();
    });
    expect(guardar).toHaveBeenCalledTimes(2);
    expect($("registrar-pago-error")).toBeNull();
  });
});

describe("GOZS-1851 · Registrar pago: cuota en formato GLOSSARY", () => {
  it("GIVEN una cuota de 25000 que vence el 4 ene 2027 THEN muestra $25.000 y la fecha corta", async () => {
    await montar(vi.fn(async () => {}));
    expect($("pago-cuota")!.textContent).toContain("Cuota que vence el 4 ene 2027");
    expect($("pago-cuota-monto")!.textContent).toBe("$25.000");
  });
});

describe("GOZS-1851 · hoja 21-registrar-pago-v10.css", () => {
  const ruta = path.resolve(__dirname, "../app/(coach)/studio/v3/21-registrar-pago-v10.css");
  const css = fs.readFileSync(ruta, "utf8");
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("no tiene hex, rgba ni px literales: todo con rem y tokens --s-*", () => {
    expect(sinComentarios).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sinComentarios).not.toMatch(/rgba?\(/i);
    expect(sinComentarios).not.toMatch(/\d+(\.\d+)?px\b/);
    expect(sinComentarios).toMatch(/var\(--s-error-bg\)/);
  });

  it("entra en la cascada antes del movimiento reducido", () => {
    const partes = partesCssStudioV3().map((p) => path.basename(p));
    const i = partes.indexOf("21-registrar-pago-v10.css");
    expect(i).toBeGreaterThan(-1);
    expect(i).toBeLessThan(partes.indexOf("09-movimiento-reducido.css"));
  });

  it("los botones, campos y el cierre de la hoja miden al menos 2,75 rem (44 px)", () => {
    expect(sinComentarios).toMatch(/\.s-pago-hoja \.s-dialogo__pie \.s-btn[^{]*\{[^}]*min-height: 2\.75rem/);
    expect(sinComentarios).toMatch(/\.s-pago-hoja \.s-input \{ min-height: 2\.75rem/);
    expect(sinComentarios).toMatch(/\.s-pago-hoja \.s-panel__cerrar \{[^}]*min-width: 2\.75rem/);
    expect(sinComentarios).not.toMatch(/@keyframes|animation:/);
  });
});
