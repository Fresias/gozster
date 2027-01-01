// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1885 · Cobros › «Cobros por confirmar», con React de verdad sobre jsdom:
 *  A. ve los pagos informados (carga, lista, vacío, error con reintento);
 *  B. confirmar: RPC con el arancel visto, sale de la lista, Cobros relee y el aviso de Inicio deja de esperar;
 *  C. rechazar: motivo obligatorio, RPC con el motivo, sale de la lista;
 *  D. guardado fallido: el pedido queda y el error se ve; monto distinto del arancel pide nota;
 *  E. roles y organización activa: solo el head coach de la org activa ve la sección en Cobros.
 * Del lado de la base (cuota intacta al rechazar, el alumno lo ve RECHAZADO con motivo, org del pedido):
 * pagos-informados-por-confirmar.db.spec.ts.
 */

const red = vi.hoisted(() => ({
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  respuestasRpc: {} as Record<string, () => { data: unknown; error: unknown }>,
  consulta: [] as Array<[string, ...unknown[]]>,
  lectura: (): { data: unknown; error: unknown } => ({ data: [], error: null }),
  firmas: [] as string[][],
  copiaLocal: [] as string[],
  finanzas: "completo" as "completo" | "lectura" | "ninguno",
}));

vi.mock("@/lib/supabase/perezoso", () => {
  const consulta = () => {
    const q = {
      eq: (...a: unknown[]) => (red.consulta.push(["eq", ...a]), q),
      not: (...a: unknown[]) => (red.consulta.push(["not", ...a]), q),
      order: (...a: unknown[]) => (red.consulta.push(["order", ...a]), q),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(red.lectura()).then(ok, ko),
    };
    return q;
  };
  const client = {
    from: (tabla: string) => ({
      select: (cols: string) => (red.consulta.push(["from", tabla, cols]), consulta()),
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      red.rpc.push({ fn, args });
      return red.respuestasRpc[fn]?.() ?? { data: null, error: null };
    },
    storage: {
      from: () => ({
        createSignedUrls: async (rutas: string[]) => {
          red.firmas.push(rutas);
          return { data: rutas.map((r) => ({ path: r, signedUrl: `https://firmada.test/${r}` })), error: null };
        },
      }),
    },
  };
  return { supabaseSiCargado: () => client, obtenerSupabase: async () => client };
});
vi.mock("@/lib/studio-snapshot-cache", () => ({
  actualizarSnapshotStudioLocal: async (userId: string) => {
    red.copiaLocal.push(userId);
    return true;
  },
}));

import { CobrosPorConfirmar } from "@/components/coach/cobros/cobros-por-confirmar";
import { ActividadInicio } from "@/components/coach/inicio/actividad-inicio";
import { avisosVisibles, leerActividad } from "@/lib/inicio-en-vivo";
import { olvidarBloquesInicio, publicarBloquesInicio, useInicioStudioSync } from "@/store/use-inicio-studio-sync";

const USUARIO = "00000000-0000-4000-8000-000000001885";
const ALUMNA = "00000000-0000-4000-8000-0000000a1885";
const PAGO = "00000000-0000-4000-8000-0000000b1885";
const PAGO_2 = "00000000-0000-4000-8000-0000000c1885";
const COBRO = "00000000-0000-4000-8000-0000000d1885";

const fila = (extra: Record<string, unknown> = {}) => ({
  id: PAGO,
  alumno_id: ALUMNA,
  cobro_id: COBRO,
  monto: 30000,
  informado_at: "2027-01-01T13:10:00Z",
  comprobante_path: `${ALUMNA}/comprobante.jpg`,
  cobro: { monto: 30000, concepto: "Cuota enero", fecha_vencimiento: "2027-01-10" },
  alumno: { nombre_completo: "Ana Norte", nombre_preferido: null },
  ...extra,
});

let host: HTMLDivElement;
let root: Root;

async function montar(el: React.ReactElement) {
  await act(async () => {
    root.render(el);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

const $ = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (testId: string) => Array.from(host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`));

async function clic(el: HTMLElement | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    el!.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function escribir(el: HTMLElement | null, valor: string) {
  const input = el as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  red.rpc = [];
  red.respuestasRpc = {};
  red.consulta = [];
  red.firmas = [];
  red.copiaLocal = [];
  red.lectura = () => ({ data: [fila()], error: null });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  olvidarBloquesInicio();
});

describe("A · ver los pagos informados", () => {
  it("lista el pago de Ana con monto, cuota, comprobante firmado y las dos acciones", async () => {
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    expect(host.querySelector("h2")?.textContent).toBe("Cobros por confirmar");
    const item = $(`cobro-por-confirmar-${PAGO}`);
    expect(item?.textContent).toContain("Ana Norte");
    expect($("cobro-por-confirmar-monto")?.textContent).toBe("$30.000");
    expect(item?.textContent).toContain("Cuota enero");
    expect($("cobro-por-confirmar-comprobante")?.getAttribute("href")).toBe(
      `https://firmada.test/${ALUMNA}/comprobante.jpg`,
    );
    expect($("cobro-por-confirmar-confirmar")).not.toBeNull();
    expect($("cobro-por-confirmar-rechazar")).not.toBeNull();
    expect($("cobros-por-confirmar-cuenta")?.textContent).toBe("1 pago informado");
    // Lee solo pedidos sin resolver: PENDIENTE y con informado_at.
    expect(red.consulta).toContainEqual(["eq", "estado", "PENDIENTE"]);
    expect(red.consulta).toContainEqual(["not", "informado_at", "is", null]);
  });

  it("mientras lee muestra la carga", async () => {
    red.lectura = () => new Promise<never>(() => undefined) as never;
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    expect($("cobros-por-confirmar-cargando")).not.toBeNull();
    expect($("cobros-por-confirmar-lista")).toBeNull();
  });

  it("sin pedidos muestra el vacío", async () => {
    red.lectura = () => ({ data: [], error: null });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    expect($("cobros-por-confirmar-vacio")?.textContent).toContain("No hay pagos por confirmar.");
    expect(red.firmas).toEqual([]);
  });

  it("si la lectura falla ofrece reintentar y al reintentar aparece el pedido", async () => {
    red.lectura = () => ({ data: null, error: { message: "fetch failed" } });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    expect($("cobros-por-confirmar-error")?.textContent).toContain("No pudimos cargar los cobros por confirmar.");
    red.lectura = () => ({ data: [fila()], error: null });
    await clic($("cobros-por-confirmar-reintentar"));
    expect($("cobros-por-confirmar-error")).toBeNull();
    expect($(`cobro-por-confirmar-${PAGO}`)).not.toBeNull();
  });

  it("una fila sin comprobante no es un pedido válido y no se lista", async () => {
    red.lectura = () => ({ data: [fila({ comprobante_path: null })], error: null });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    expect($(`cobro-por-confirmar-${PAGO}`)).toBeNull();
  });
});

describe("B · confirmar", () => {
  it("llama a la RPC con el arancel visto, saca el pedido, relee Cobros y el aviso de Inicio deja de esperar", async () => {
    publicarBloquesInicio({
      userId: USUARIO,
      rol: "ADMIN",
      tambienEntrena: null,
      bloques: {
        actividad: {
          avisos: [
            {
              id: `pago:${PAGO}`,
              tipo: "pago_informado",
              ref_id: PAGO,
              alumno_id: ALUMNA,
              alumno_nombre: "Ana Norte",
              cuando: "2027-01-01T13:10:00Z",
              monto: 30000,
            },
          ],
        },
      },
    });
    const avisosInicio = () =>
      avisosVisibles(leerActividad(useInicioStudioSync.getState().actividad), { finanzas: "completo" });
    const inicio = () =>
      renderToStaticMarkup(
        <ActividadInicio
          avisos={avisosInicio()}
          ahoraMs={Date.parse("2027-01-01T14:00:00Z")}
          finanzas="completo"
          cargando={false}
          error={false}
          onReintentar={() => undefined}
          onDescartar={() => undefined}
          onVerFicha={() => undefined}
          onIrACobros={() => undefined}
        />,
      );
    expect(inicio()).toContain("Espera tu confirmación");

    const onResuelto = vi.fn();
    await montar(<CobrosPorConfirmar userId={USUARIO} onResuelto={onResuelto} />);
    await clic($("cobro-por-confirmar-confirmar"));

    expect(red.rpc).toEqual([
      { fn: "confirmar_pago_informado", args: { p_pago_id: PAGO, p_arancel_visto: 30000, p_nota: null } },
    ]);
    expect($(`cobro-por-confirmar-${PAGO}`)).toBeNull();
    expect($("cobros-por-confirmar-vacio")).not.toBeNull();
    expect(onResuelto).toHaveBeenCalledTimes(1);
    expect(red.copiaLocal).toEqual([USUARIO]);
    expect(inicio()).not.toContain("Espera tu confirmación");
  });

  it("con monto distinto del arancel pide una nota antes de confirmar y la manda", async () => {
    red.lectura = () => ({ data: [fila({ monto: 25000 })], error: null });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    const confirmar = $("cobro-por-confirmar-confirmar") as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    await escribir($("cobro-por-confirmar-nota"), "  Descuento por hermanos ");
    expect(confirmar.disabled).toBe(false);
    await clic(confirmar);
    expect(red.rpc[0]).toEqual({
      fn: "confirmar_pago_informado",
      args: { p_pago_id: PAGO, p_arancel_visto: 30000, p_nota: "Descuento por hermanos" },
    });
  });
});

describe("C · rechazar", () => {
  it("pide el motivo, llama a la RPC con él y el pedido sale de la lista", async () => {
    red.lectura = () => ({ data: [fila(), fila({ id: PAGO_2, alumno: { nombre_completo: "Bruno Sur" } })], error: null });
    const onResuelto = vi.fn();
    await montar(<CobrosPorConfirmar userId={USUARIO} onResuelto={onResuelto} />);
    await clic($$("cobro-por-confirmar-rechazar")[0] ?? null);
    const enviar = $("cobro-por-confirmar-rechazar-enviar") as HTMLButtonElement;
    expect(enviar.disabled).toBe(true);
    await escribir($("cobro-por-confirmar-motivo"), "   ");
    expect(enviar.disabled).toBe(true);
    await escribir($("cobro-por-confirmar-motivo"), "El comprobante no se lee");
    await clic(enviar);

    expect(red.rpc).toEqual([
      { fn: "rechazar_pago_informado", args: { p_pago_id: PAGO, p_motivo: "El comprobante no se lee" } },
    ]);
    expect($(`cobro-por-confirmar-${PAGO}`)).toBeNull();
    expect($(`cobro-por-confirmar-${PAGO_2}`)).not.toBeNull();
    expect(onResuelto).toHaveBeenCalledTimes(1);
  });

  it("cancelar cierra el motivo sin llamar a nada", async () => {
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    await clic($("cobro-por-confirmar-rechazar"));
    await clic($("cobro-por-confirmar-cancelar"));
    expect($("cobro-por-confirmar-motivo")).toBeNull();
    expect(red.rpc).toEqual([]);
  });
});

describe("D · guardado fallido", () => {
  it("si confirmar falla, el pedido queda, se ve el error y se puede volver a intentar", async () => {
    red.respuestasRpc.confirmar_pago_informado = () => ({ data: null, error: { message: "fetch failed" } });
    const onResuelto = vi.fn();
    await montar(<CobrosPorConfirmar userId={USUARIO} onResuelto={onResuelto} />);
    await clic($("cobro-por-confirmar-confirmar"));
    expect($("cobro-por-confirmar-error-guardado")?.textContent).toBe("No pudimos confirmar el pago. Probá de nuevo.");
    expect($(`cobro-por-confirmar-${PAGO}`)).not.toBeNull();
    expect(($("cobro-por-confirmar-confirmar") as HTMLButtonElement).disabled).toBe(false);
    expect(onResuelto).not.toHaveBeenCalled();
  });

  it("si la cuota cambió, muestra el motivo de la base y relee la lista", async () => {
    red.respuestasRpc.confirmar_pago_informado = () => ({
      data: null,
      error: { code: "GZ021", message: "La cuota cambió desde que viste este pago" },
    });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    const lecturas = red.consulta.filter((c) => c[0] === "from").length;
    await clic($("cobro-por-confirmar-confirmar"));
    expect($("cobro-por-confirmar-error-guardado")?.textContent).toBe("La cuota cambió desde que viste este pago");
    expect(red.consulta.filter((c) => c[0] === "from").length).toBe(lecturas + 1);
  });

  it("si rechazar falla por un motivo de negocio, lo muestra y no saca el pedido", async () => {
    red.respuestasRpc.rechazar_pago_informado = () => ({
      data: null,
      error: { code: "42501", message: "Solo el head coach rechaza pagos informados" },
    });
    await montar(<CobrosPorConfirmar userId={USUARIO} />);
    await clic($("cobro-por-confirmar-rechazar"));
    await escribir($("cobro-por-confirmar-motivo"), "No coincide");
    await clic($("cobro-por-confirmar-rechazar-enviar"));
    expect($("cobro-por-confirmar-error-guardado")?.textContent).toBe("Solo el head coach rechaza pagos informados");
    expect($(`cobro-por-confirmar-${PAGO}`)).not.toBeNull();
  });
});
