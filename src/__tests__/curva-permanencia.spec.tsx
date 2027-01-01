// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Métricas · «Alumnos que siguen» (curva de permanencia), con React de verdad sobre jsdom:
 *  A. cuándo se pide (al entrar a Métricas, no en el arranque; caché corta; sin conexión);
 *  B. estados (carga, error con «Reintentar», vacíos, cohorte en curso);
 *  C. lo que escribe y cómo se elige la cohorte;
 *  D. lectura sin mouse (tabla alternativa, flechas, toque) y rótulos que no se salen;
 *  E. la hoja 22 (contraste, sin texto en el SVG, capas con token);
 *  F. la página de Métricas: la tarjeta obedece el filtro de actividad.
 */

const red = vi.hoisted(() => {
  type Respuesta = { data: unknown; error: unknown };
  const estado = {
    /** Cada pedido de la curva, con sus argumentos. */
    pedidos: [] as Record<string, unknown>[],
    rpc: [] as string[],
    /** Lo que responde `obtener_permanencia_cohortes`: un valor, una promesa o una función por pedido. */
    curva: null as unknown,
  };
  const cliente = {
    from: () => {
      const b: any = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
                Promise.resolve({ data: [], error: null }).then(res, rej);
            }
            return () => b;
          },
        },
      );
      return b;
    },
    rpc: (nombre: string, args: Record<string, unknown> = {}): Promise<Respuesta> => {
      estado.rpc.push(nombre);
      if (nombre !== "obtener_permanencia_cohortes") return Promise.resolve({ data: [], error: null });
      estado.pedidos.push(args);
      const r = typeof estado.curva === "function" ? (estado.curva as (a: unknown) => unknown)(args) : estado.curva;
      return Promise.resolve(r).then((v) => v as Respuesta);
    },
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

import {
  correrIdlePendientes,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import {
  AMBITO,
  contraste,
  leerCssStudioV3,
  partesCssStudioV3,
  reglasCss,
  resolver,
  tokensStudioV3,
} from "@/__tests__/helpers/studio-v3-css";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { CurvaPermanencia, type CurvaPermanenciaProps } from "@/components/coach/curva-permanencia";
import { abrirArranqueStudio, armarArranqueStudio, reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { metricasRetencionCache } from "@/lib/metricas-retencion-cache";
import { permanenciaCohortesCache } from "@/lib/permanencia-cohorte-cache";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const MESES = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

/** Doce cohortes como las manda la RPC (vistas en diciembre de 2026), con altas solo donde se indica. */
function cohortes(porMes: Record<string, { altas: number; siguen: number[] }> = {}) {
  return MESES.map((m, i) => {
    const cumplidos = Math.min(6, 11 - i);
    const dato = porMes[m];
    return {
      cohorte: `${m}-01`,
      meses_cumplidos: cumplidos,
      altas: dato?.altas ?? 0,
      siguen: dato ? dato.siguen.slice(0, cumplidos) : Array.from({ length: cumplidos }, () => 0),
    };
  });
}

/** Mayo completa (quiebre en el mes 2), agosto en curso (3 meses), noviembre sin meses cerrados y marzo vacía. */
const BASE = cohortes({
  "2026-05": { altas: 20, siguen: [17, 15, 14, 14, 13, 13] },
  "2026-08": { altas: 9, siguen: [6, 5, 5] },
  "2026-11": { altas: 4, siguen: [] },
});
const BOXEO = cohortes({ "2026-05": { altas: 8, siguen: [7, 7, 7, 7, 7, 7] } });

let raiz: Root | null = null;
let caja: HTMLDivElement;

function montar(ui: React.ReactElement): HTMLDivElement {
  caja = document.createElement("div");
  caja.className = "theme-studio";
  caja.setAttribute("data-v3", "");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(ui));
  return caja;
}
const desmontar = () => {
  act(() => raiz?.unmount());
  raiz = null;
  caja?.remove();
};
const uno = (testId: string) => caja.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const texto = (testId: string) => uno(testId)?.textContent ?? null;
const flush = async () => {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 40; i++) await Promise.resolve();
  });
};

const tarjeta = (props: Partial<CurvaPermanenciaProps> = {}) => (
  <CurvaPermanencia userId={COACH} actividad="TODAS" activa sinConexion={false} {...props} />
);
async function abrir(props: Partial<CurvaPermanenciaProps> = {}) {
  montar(tarjeta(props));
  await flush();
}

/** La zona de lectura, con un ancho conocido (jsdom no hace layout). */
function pista(ancho = 600): HTMLElement {
  const el = uno("curva-permanencia-pista");
  if (!el) throw new Error("no está la zona de lectura");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: ancho, bottom: 176, width: ancho, height: 176, x: 0, y: 0, toJSON: () => ({}) });
  return el;
}
function puntero(el: Element, tipo: string, init: { clientX?: number; pointerType?: string; relatedTarget?: EventTarget | null } = {}) {
  const ev = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: init.clientX ?? 0, relatedTarget: init.relatedTarget ?? null });
  Object.defineProperty(ev, "pointerType", { value: init.pointerType ?? "mouse" });
  act(() => {
    el.dispatchEvent(ev);
  });
}
const tecla = (el: Element, key: string) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    el.dispatchEvent(ev);
  });
  return ev;
};
function elegir(select: HTMLElement | null, valor: string) {
  if (!(select instanceof HTMLSelectElement)) throw new Error("no está el selector de cohorte");
  act(() => {
    select.value = valor;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  red.estado.pedidos = [];
  red.estado.rpc = [];
  red.estado.curva = { data: BASE, error: null };
  permanenciaCohortesCache.vaciar();
  metricasRetencionCache.vaciar();
  reiniciarArranqueStudio();
  useCoachStudioStore.setState({ filtroActividad: "TODAS", isLiveDatabase: false });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

afterEach(() => {
  desmontar();
  reiniciarArranqueStudio();
  desinstalarIdleManual();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("A · Cuándo se pide", () => {
  it("al montar la tarjeta pide la curva una vez, sin actividad cuando el filtro es «Todas»", async () => {
    await abrir();
    expect(red.estado.pedidos).toEqual([{}]);
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("ADR-007: con el arranque de Studio en curso no sale ningún pedido; sale después de `sync_studio`, en idle", async () => {
    instalarIdleManual();
    armarArranqueStudio();
    await abrir();
    await act(correrIdlePendientes); // aunque el navegador quede ocioso, la puerta sigue cerrada
    expect(red.estado.rpc).not.toContain("obtener_permanencia_cohortes");
    expect(uno("curva-permanencia-cargando")).not.toBeNull();

    abrirArranqueStudio();
    await act(correrIdlePendientes);
    await flush();
    expect(red.estado.pedidos).toHaveLength(1);
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("apagada (sin datos reales) no dibuja nada ni pide", async () => {
    await abrir({ activa: false });
    expect(caja.innerHTML).toBe("");
    expect(red.estado.pedidos).toEqual([]);
  });

  it("caché corta por coach: volver a entrar antes de 30 s no repite el pedido y muestra lo último", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T15:00:00.000Z"));
    await abrir();
    expect(red.estado.pedidos).toHaveLength(1);
    desmontar();

    vi.setSystemTime(Date.now() + SECCION_STUDIO_FRESCURA_MS - 1);
    await abrir();
    expect(red.estado.pedidos).toHaveLength(1);
    expect(uno("curva-permanencia-cargando")).toBeNull();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
    desmontar();

    // Vencida la frescura se vuelve a pedir, mostrando mientras tanto la lectura anterior.
    vi.setSystemTime(Date.now() + 2);
    red.estado.curva = new Promise(() => {});
    await abrir();
    expect(red.estado.pedidos).toHaveLength(2);
    expect(uno("curva-permanencia-cargando")).toBeNull();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("la caché es por coach: otro coach no ve la lectura del anterior", async () => {
    await abrir();
    desmontar();
    red.estado.curva = new Promise(() => {});
    await abrir({ userId: "00000000-0000-4000-8000-00000000c0ad" });
    expect(red.estado.pedidos).toHaveLength(2);
    expect(uno("curva-permanencia-cifra")).toBeNull();
    expect(uno("curva-permanencia-cargando")).not.toBeNull();
  });

  it("al cambiar el filtro de la página pide con esa actividad y no deja a la vista la curva del filtro anterior", async () => {
    await abrir();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");

    let responder: (v: unknown) => void = () => {};
    red.estado.curva = new Promise((r) => {
      responder = r;
    });
    act(() => raiz!.render(tarjeta({ actividad: "BOXEO" })));
    await flush();
    expect(red.estado.pedidos).toEqual([{}, { p_actividad: "BOXEO" }]);
    // Mientras llega la lectura del filtro nuevo se ve el esqueleto, no los números de «Todas».
    expect(uno("curva-permanencia-cifra")).toBeNull();
    expect(uno("curva-permanencia-cargando")).not.toBeNull();

    responder({ data: BOXEO, error: null });
    await flush();
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026 · Boxeo · 8 alumnos");
    expect(texto("curva-permanencia-cifra")).toBe("7 de 8");
  });

  it("una respuesta que llega tarde para el filtro anterior no pisa la del filtro actual", async () => {
    let responderTodas: (v: unknown) => void = () => {};
    red.estado.curva = (args: { p_actividad?: string }) =>
      args.p_actividad === "BOXEO"
        ? { data: BOXEO, error: null }
        : new Promise((r) => {
            responderTodas = r;
          });
    await abrir();
    act(() => raiz!.render(tarjeta({ actividad: "BOXEO" })));
    await flush();
    expect(texto("curva-permanencia-cifra")).toBe("7 de 8");

    responderTodas({ data: BASE, error: null });
    await flush();
    expect(texto("curva-permanencia-cifra")).toBe("7 de 8");
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026 · Boxeo · 8 alumnos");
  });

  it("sin conexión no pide: avisa, y al volver la conexión carga sola", async () => {
    await abrir({ sinConexion: true });
    expect(red.estado.pedidos).toEqual([]);
    expect(uno("curva-permanencia-sin-conexion")?.textContent).toContain("Sin conexión");
    expect(uno("curva-permanencia-cargando")).toBeNull();

    act(() => raiz!.render(tarjeta({ sinConexion: false })));
    await flush();
    expect(red.estado.pedidos).toHaveLength(1);
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("sin conexión con una lectura guardada: la muestra y dice que es la última", async () => {
    await abrir();
    act(() => raiz!.render(tarjeta({ sinConexion: true })));
    await flush();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
    expect(texto("curva-permanencia-ultima-lectura")).toBe("Sin conexión: se muestra la última lectura.");
    expect(red.estado.pedidos).toHaveLength(1);
  });
});

describe("B · Estados", () => {
  it("carga: esqueleto con nombre accesible, sin ceros ni curva de muestra", async () => {
    red.estado.curva = new Promise(() => {});
    await abrir();
    const carga = uno("curva-permanencia-cargando")!;
    expect(carga.getAttribute("role")).toBe("status");
    expect(carga.getAttribute("aria-label")).toBe("Cargando alumnos que siguen");
    expect(carga.querySelectorAll(".s-esq").length).toBeGreaterThanOrEqual(3);
    expect(uno("curva-permanencia-grafico")).toBeNull();
    expect(uno("curva-permanencia-cohorte")).toBeNull();
    expect(caja.querySelector("h2")?.textContent).toBe("Alumnos que siguen");
  });

  it("error: lo dice con «No pudimos…» y «Reintentar» vuelve a pedir y dibuja la curva", async () => {
    red.estado.curva = { data: null, error: { message: "permission denied for function" } };
    await abrir();
    const error = uno("curva-permanencia-error")!;
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("No pudimos cargar los alumnos que siguen.");
    // El detalle técnico no llega a la pantalla.
    expect(error.textContent).not.toContain("permission denied");
    expect(uno("curva-permanencia-grafico")).toBeNull();

    red.estado.curva = { data: BASE, error: null };
    const reintentar = uno("curva-permanencia-reintentar")!;
    expect(reintentar.textContent).toBe("Reintentar");
    act(() => reintentar.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(red.estado.pedidos).toHaveLength(2);
    expect(uno("curva-permanencia-error")).toBeNull();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("una respuesta con otra forma es un error, no una curva a medias", async () => {
    red.estado.curva = { data: [{ cohorte: "2026-05-01", altas: "veinte" }], error: null };
    await abrir();
    expect(uno("curva-permanencia-error")).not.toBeNull();
    expect(uno("curva-permanencia-grafico")).toBeNull();
  });

  it("si falla la actualización, queda la última lectura con un aviso y «Reintentar»", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T15:00:00.000Z"));
    await abrir();
    desmontar();
    vi.setSystemTime(Date.now() + SECCION_STUDIO_FRESCURA_MS + 1);
    red.estado.curva = { data: null, error: { message: "timeout" } };
    await abrir();
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
    const aviso = uno("curva-permanencia-error-aviso")!;
    expect(aviso.textContent).toContain("No pudimos actualizar los alumnos que siguen.");
    expect(aviso.textContent).toContain("Reintentar");
  });

  it("sin ninguna alta en los 12 meses: vacío propio, sin selector ni gráfico", async () => {
    red.estado.curva = { data: cohortes(), error: null };
    await abrir();
    expect(uno("curva-permanencia-sin-altas")?.textContent).toContain("Todavía no hay altas para seguir");
    expect(uno("curva-permanencia-sin-altas")?.textContent).toContain("No hay altas en los últimos 12 meses cerrados.");
    expect(uno("curva-permanencia-cohorte")).toBeNull();
    expect(uno("curva-permanencia-grafico")).toBeNull();
  });

  it("con el filtro de la página y sin altas de esa actividad: el vacío nombra la actividad", async () => {
    red.estado.curva = { data: cohortes(), error: null };
    await abrir({ actividad: "BOXEO" });
    expect(uno("curva-permanencia-sin-altas")?.textContent).toContain(
      "No hay altas de Boxeo en los últimos 12 meses cerrados. Probá con otra actividad.",
    );
  });

  it("cohorte sin altas con el filtro puesto: «Sin altas de Rutina online en…»", async () => {
    red.estado.curva = { data: cohortes({ "2026-05": { altas: 2, siguen: [2, 2, 2, 2, 2, 2] } }), error: null };
    await abrir({ actividad: "RUTINAS" });
    elegir(uno("curva-permanencia-cohorte"), "2026-02-01");
    expect(uno("curva-permanencia-vacia")?.textContent).toContain("Sin altas de Rutina online en febrero de 2026");
  });

  it("la RPC devuelve una lista vacía: mismo vacío, sin romperse", async () => {
    red.estado.curva = { data: [], error: null };
    await abrir();
    expect(uno("curva-permanencia-sin-altas")).not.toBeNull();
  });

  it("cohorte sin altas: vacío con el mes escrito y el selector a mano para elegir otro", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-03-01");
    const vacio = uno("curva-permanencia-vacia")!;
    expect(vacio.textContent).toContain("Sin altas en marzo de 2026");
    expect(vacio.textContent).toContain("Elegí otro mes de alta");
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de marzo de 2026");
    expect(uno("curva-permanencia-grafico")).toBeNull();
    expect(uno("curva-permanencia-cohorte")).not.toBeNull();
  });

  it("cohorte en curso: dibuja hasta el último mes cerrado, marca lo que falta y lo dice", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-08-01");
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de agosto de 2026 · 9 alumnos");
    expect(texto("curva-permanencia-cifra")).toBe("5 de 9");
    expect(texto("curva-permanencia-detalle")).toBe("siguen después de 3 meses");
    expect(texto("curva-permanencia-frase")).toBe(
      "Van 3 de 6 meses cerrados. Hasta ahora, desde el mes 1 no se fue más de un alumno por mes.",
    );
    // La trama de los meses sin cerrar arranca donde termina la curva (mes 3 = mitad del ancho).
    expect(uno("curva-permanencia-pendiente")?.style.left).toBe("50%");
    expect(pista().getAttribute("aria-valuemax")).toBe("3");
  });

  it("cohorte completa: no hay trama de meses pendientes", async () => {
    await abrir();
    expect(uno("curva-permanencia-pendiente")).toBeNull();
  });

  it("cohorte del mes pasado: todavía no cerró ningún mes y dice cuándo empieza", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-11-01");
    const sinMeses = uno("curva-permanencia-sin-meses")!;
    expect(sinMeses.textContent).toContain("Todavía no cerró el primer mes");
    expect(sinMeses.textContent).toContain(
      "Las altas de noviembre de 2026 se empiezan a seguir cuando termine diciembre de 2026.",
    );
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de noviembre de 2026 · 4 alumnos");
    expect(uno("curva-permanencia-grafico")).toBeNull();
  });
});

describe("C · Lo que escribe y la cohorte elegida", () => {
  it("abre en la cohorte más nueva que ya cumplió 6 meses, con sus textos armados del dato", async () => {
    await abrir();
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026 · 20 alumnos");
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
    expect(texto("curva-permanencia-detalle")).toBe("siguen después de 6 meses");
    expect(texto("curva-permanencia-frase")).toBe("Desde el mes 2 no se fue más de un alumno por mes.");
    expect(texto("curva-permanencia-corte")).toBe("Mes 2");
  });

  it("el selector es uno solo, lista los 12 meses de alta y no hay segundo filtro de grupo", async () => {
    await abrir();
    const select = uno("curva-permanencia-cohorte") as HTMLSelectElement;
    expect(select.getAttribute("aria-label")).toBe("Mes de alta");
    expect(select.value).toBe("2026-05-01");
    const opciones = [...select.options].map((o) => o.textContent);
    expect(opciones).toHaveLength(12);
    expect(opciones[0]).toBe("Noviembre de 2026");
    expect(opciones[11]).toBe("Diciembre de 2025");
    // Ni «Todos / Presencial / Online» ni otro grupo de opciones dentro de la tarjeta.
    expect(caja.querySelectorAll('[role="tablist"], [role="radiogroup"], select')).toHaveLength(1);
    expect(caja.textContent).not.toMatch(/Presencial|Online\b/);
  });

  it("la nota al pie dice lo mismo que se muestra: personas, sin porcentajes en la tarjeta", async () => {
    await abrir();
    expect(texto("curva-permanencia-nota")).toContain("Se muestran personas; con 1.000 altas o más, porcentajes.");
    expect(texto("curva-permanencia-nota")).toContain("Sigue quien no estaba de baja al cierre de cada mes");
    expect(uno("curva-permanencia")!.textContent!.replace(texto("curva-permanencia-nota")!, "")).not.toContain("%");
  });

  it("con 1.000 altas o más pasa a porcentajes, con espacio y sin decimales, y la nota lo dice", async () => {
    red.estado.curva = {
      data: cohortes({ "2026-05": { altas: 1200, siguen: [1100, 1000, 950, 900, 880, 852] } }),
      error: null,
    };
    await abrir();
    expect(texto("curva-permanencia-cifra")).toBe("71 %");
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026");
    expect(texto("curva-permanencia-nota")).toContain("Con 1.000 altas o más se muestran porcentajes de las altas del mes.");
    expect(pista().getAttribute("aria-valuetext")).toBe("Mes 6: 71 %");
  });

  it("cambiar de cohorte no vuelve a pedir: las 12 llegaron en un solo viaje", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-08-01");
    elegir(uno("curva-permanencia-cohorte"), "2026-05-01");
    expect(red.estado.pedidos).toHaveLength(1);
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });
});

describe("D · Lectura sin mouse y rótulos dentro de la tarjeta", () => {
  it("el gráfico es una imagen con un nombre que resume la curva, no solo el dato final", async () => {
    await abrir();
    const svg = uno("curva-permanencia-grafico")!;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(
      "Altas de mayo de 2026. Alta: 20 alumnos. Mes 2: 15 alumnos. Mes 6: 13 alumnos. Desde el mes 2 no se fue más de un alumno por mes.",
    );
  });

  it("el SVG no lleva texto (no se achica con la tarjeta) y se estira sin deformar el grosor", async () => {
    await abrir();
    const svg = uno("curva-permanencia-grafico")!;
    expect(svg.querySelectorAll("text, tspan")).toHaveLength(0);
    expect(svg.getAttribute("viewBox")).toBe("0 0 100 100");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("none");
    expect(svg.querySelector(".s-curva__linea-baja")?.getAttribute("d")).toBe("M0 0 L16.67 15 L33.33 25");
    expect(svg.querySelector(".s-curva__linea-firme")?.getAttribute("d")).toBe("M33.33 25 L50 30 L66.67 30 L83.33 35 L100 35");
    expect(svg.querySelector(".s-curva__corte")?.getAttribute("x1")).toBe("33.33");
  });

  it("tabla alternativa: los 7 puntos, solo para el lector de pantalla", async () => {
    await abrir();
    const tabla = uno("curva-permanencia-tabla")!;
    expect(tabla.tagName).toBe("TABLE");
    expect(tabla.closest(".s-sr")).not.toBeNull();
    expect(tabla.querySelector("caption")?.textContent).toBe("Alumnos que siguen por mes, altas de mayo de 2026");
    expect([...tabla.querySelectorAll("thead th")].map((th) => [th.textContent, th.getAttribute("scope")])).toEqual([
      ["Mes", "col"],
      ["Siguen", "col"],
    ]);
    const filas = [...tabla.querySelectorAll("tbody tr")].map((tr) => [
      tr.querySelector("th")?.textContent,
      tr.querySelector("th")?.getAttribute("scope"),
      tr.querySelector("td")?.textContent,
    ]);
    expect(filas).toEqual([
      ["Alta", "row", "20 alumnos"],
      ["Mes 1", "row", "17 alumnos"],
      ["Mes 2", "row", "15 alumnos"],
      ["Mes 3", "row", "14 alumnos"],
      ["Mes 4", "row", "14 alumnos"],
      ["Mes 5", "row", "13 alumnos"],
      ["Mes 6", "row", "13 alumnos"],
    ]);
  });

  it("en una cohorte en curso la tabla sigue teniendo 7 filas y dice cuáles no cerraron", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-08-01");
    const celdas = [...uno("curva-permanencia-tabla")!.querySelectorAll("tbody td")].map((td) => td.textContent);
    expect(celdas).toEqual(["9 alumnos", "6 alumnos", "5 alumnos", "5 alumnos", "Todavía no cerró", "Todavía no cerró", "Todavía no cerró"]);
  });

  it("la zona de lectura se enfoca con Tab y se anuncia como un control deslizante con su valor", async () => {
    await abrir();
    const zona = pista();
    expect(zona.getAttribute("role")).toBe("slider");
    expect(zona.tabIndex).toBe(0);
    expect(zona.getAttribute("aria-label")).toBe("Recorrer la curva mes a mes");
    expect(zona.getAttribute("aria-orientation")).toBe("horizontal");
    expect([zona.getAttribute("aria-valuemin"), zona.getAttribute("aria-valuemax"), zona.getAttribute("aria-valuenow")]).toEqual(["0", "6", "6"]);
    expect(zona.getAttribute("aria-valuetext")).toBe("Mes 6: 13 alumnos");
    // En reposo no hay lectura flotante.
    expect(uno("curva-permanencia-lectura")).toBeNull();
  });

  it("con el teclado: al enfocar muestra el último mes y las flechas, Inicio y Fin recorren los 7 puntos", async () => {
    await abrir();
    const zona = pista();
    act(() => zona.focus());
    expect(texto("curva-permanencia-lectura")).toBe("Mes 6: 13 alumnos");

    const izquierda = tecla(zona, "ArrowLeft");
    expect(izquierda.defaultPrevented).toBe(true);
    expect(texto("curva-permanencia-lectura")).toBe("Mes 5: 13 alumnos");
    expect(zona.getAttribute("aria-valuenow")).toBe("5");
    expect(zona.getAttribute("aria-valuetext")).toBe("Mes 5: 13 alumnos");

    tecla(zona, "Home");
    expect(texto("curva-permanencia-lectura")).toBe("Alta: 20 alumnos");
    tecla(zona, "ArrowLeft"); // no pasa del alta
    expect(texto("curva-permanencia-lectura")).toBe("Alta: 20 alumnos");
    tecla(zona, "ArrowRight");
    tecla(zona, "ArrowUp");
    expect(texto("curva-permanencia-lectura")).toBe("Mes 2: 15 alumnos");
    tecla(zona, "End");
    tecla(zona, "ArrowRight"); // no pasa del mes 6
    expect(texto("curva-permanencia-lectura")).toBe("Mes 6: 13 alumnos");

    // Una tecla que no es de lectura no se come el evento (Tab sigue de largo).
    expect(tecla(zona, "Tab").defaultPrevented).toBe(false);

    tecla(zona, "Escape");
    expect(uno("curva-permanencia-lectura")).toBeNull();
    act(() => zona.focus());
    tecla(zona, "ArrowLeft");
    act(() => zona.blur());
    expect(uno("curva-permanencia-lectura")).toBeNull();
  });

  it("con el mouse: sigue al puntero y se suelta al salir", async () => {
    await abrir();
    const zona = pista(600);
    puntero(zona, "pointermove", { clientX: 310 }); // 310 / 600 → mes 3
    expect(texto("curva-permanencia-lectura")).toBe("Mes 3: 14 alumnos");
    puntero(zona, "pointermove", { clientX: 2 });
    expect(texto("curva-permanencia-lectura")).toBe("Alta: 20 alumnos");
    puntero(zona, "pointerout", { relatedTarget: document.body });
    expect(uno("curva-permanencia-lectura")).toBeNull();
  });

  it("con el dedo: un toque muestra el mes y la lectura queda a la vista al levantar el dedo", async () => {
    await abrir();
    const zona = pista(320);
    puntero(zona, "pointerdown", { clientX: 55, pointerType: "touch" }); // 55 / 320 → mes 1
    expect(texto("curva-permanencia-lectura")).toBe("Mes 1: 17 alumnos");
    puntero(zona, "pointerout", { relatedTarget: document.body, pointerType: "touch" });
    expect(texto("curva-permanencia-lectura")).toBe("Mes 1: 17 alumnos");
    // Otro toque la mueve.
    puntero(zona, "pointerdown", { clientX: 318, pointerType: "touch" });
    expect(texto("curva-permanencia-lectura")).toBe("Mes 6: 13 alumnos");
  });

  it("en una cohorte en curso la lectura no pasa del último mes cerrado", async () => {
    await abrir();
    elegir(uno("curva-permanencia-cohorte"), "2026-08-01");
    const zona = pista(600);
    puntero(zona, "pointermove", { clientX: 590 });
    expect(texto("curva-permanencia-lectura")).toBe("Mes 3: 5 alumnos");
    act(() => zona.focus());
    tecla(zona, "End");
    tecla(zona, "ArrowRight");
    expect(zona.getAttribute("aria-valuenow")).toBe("3");
  });

  it("la lectura y el rótulo del quiebre se ubican con el % del punto, que también los corre hacia adentro en los extremos", async () => {
    await abrir();
    const zona = pista(600);
    puntero(zona, "pointermove", { clientX: 0 });
    expect(uno("curva-permanencia-lectura")!.style.getPropertyValue("--s-curva-x")).toBe("0%");
    puntero(zona, "pointermove", { clientX: 600 });
    expect(uno("curva-permanencia-lectura")!.style.getPropertyValue("--s-curva-x")).toBe("100%");
    expect(uno("curva-permanencia-corte")!.style.getPropertyValue("--s-curva-x")).toBe("33.33%");
    // Ningún rótulo flotante se centra con un -50 % fijo (así se salía en «Alta» y «Mes 6»).
    const regla = reglasCss(leerCssStudioV3()).find((r) => r.selectores.includes(`${AMBITO} .s-curva__lectura`) && /transform/.test(r.cuerpo))!;
    expect(regla.selectores).toContain(`${AMBITO} .s-curva__etq`);
    expect(regla.cuerpo).toContain("left: var(--s-curva-x, 0%)");
    expect(regla.cuerpo).toContain("translateX(calc(var(--s-curva-x, 0%) * -1))");
  });

  it("lo que duplica la tabla y el resumen queda fuera del lector de pantalla", async () => {
    await abrir();
    puntero(pista(), "pointermove", { clientX: 300 });
    for (const id of ["curva-permanencia-corte", "curva-permanencia-lectura"]) {
      expect(uno(id)!.getAttribute("aria-hidden"), id).toBe("true");
    }
    expect(caja.querySelector(".s-curva__eje")!.getAttribute("aria-hidden")).toBe("true");
    // La frase se anuncia cuando cambia la cohorte.
    expect(uno("curva-permanencia-frase")!.getAttribute("aria-live")).toBe("polite");
  });
});

describe("E · La hoja 22", () => {
  const css = leerCssStudioV3();
  const hoja = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/(coach)/studio/v3/22-metricas-permanencia.css"),
    "utf8",
  );
  const reglas = reglasCss(hoja);
  const cuerpoDe = (clase: string) =>
    reglas
      .filter((r) => r.selectores.includes(`${AMBITO} ${clase}`))
      .map((r) => r.cuerpo)
      .join(";");
  const tokenDe = (clase: string, propiedad: string) => {
    const m = new RegExp(`(?:^|[;\\s])${propiedad}:\\s*var\\((--s-[\\w-]+)\\)`).exec(cuerpoDe(clase));
    if (!m) throw new Error(`${clase} no declara ${propiedad} con un token`);
    return m[1]!;
  };

  it("está importada en studio-v3.css, antes de la hoja de movimiento reducido", () => {
    const nombres = partesCssStudioV3().map((p) => path.basename(p));
    const i = nombres.indexOf("22-metricas-permanencia.css");
    expect(i).toBeGreaterThan(-1);
    expect(i).toBeLessThan(nombres.indexOf("09-movimiento-reducido.css"));
  });

  it("todo selector vive dentro del ámbito de Studio", () => {
    expect(reglas.length).toBeGreaterThan(15);
    expect(reglas.flatMap((r) => r.selectores).filter((s) => !s.startsWith(`${AMBITO} `))).toEqual([]);
  });

  for (const tema of ["dia", "noche"] as const) {
    it(`contraste (${tema}): el tramo que baja da 3:1 o más contra su relleno y contra la tarjeta`, () => {
      const t = tokensStudioV3(css, tema);
      const linea = tokenDe(".s-curva__linea-baja", "stroke");
      const relleno = tokenDe(".s-curva__area-baja", "fill");
      const color = (token: string) => resolver(t[token]!, t);
      expect(linea).not.toBe("--s-graf-otros");
      expect(contraste(color(linea), color(relleno))).toBeGreaterThanOrEqual(3);
      expect(contraste(color(linea), color("--s-surface"))).toBeGreaterThanOrEqual(3);
      // Y el tramo firme, en tinta, contra la tarjeta.
      expect(contraste(color(tokenDe(".s-curva__linea-firme", "stroke")), color("--s-surface"))).toBeGreaterThanOrEqual(3);
      // La cifra del alta se escribe sobre el relleno: texto, 4,5:1.
      expect(contraste(color(tokenDe(".s-curva__valor--inicio", "color")), color(relleno))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("TRAMPA: con el gris del prototipo (--s-graf-otros) el tramo que baja no llegaba a 3:1 de día", () => {
    const t = tokensStudioV3(css, "dia");
    expect(contraste(resolver(t["--s-graf-otros"]!, t), resolver(t["--s-surface-2"]!, t))).toBeLessThan(3);
  });

  it("el grosor de los trazos no se deforma al estirar el lienzo", () => {
    for (const clase of [".s-curva__linea-baja", ".s-curva__linea-firme", ".s-curva__corte"]) {
      expect(cuerpoDe(clase), clase).toContain("vector-effect: non-scaling-stroke");
    }
  });

  it("ningún texto de la hoja baja de 12 px y no hay cursor ajeno al sistema", () => {
    const tamanos = [...hoja.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/font-size:\s*([\d.]+)(rem|px)/g)].map((m) =>
      m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]),
    );
    expect(tamanos.length).toBeGreaterThan(0);
    expect(Math.min(...tamanos)).toBeGreaterThanOrEqual(12);
    expect(hoja).not.toMatch(/cursor:\s*crosshair/);
  });

  it("capas y tiempos con token; nada de colores literales", () => {
    const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(cuerpoDe(".s-curva__lectura")).toContain("z-index: var(--s-z-dato)");
    expect(sinComentarios).not.toMatch(/z-index:\s*-?\d/);
    expect(cuerpoDe(".s-curva__lectura")).toContain("animation: s-fade var(--s-mo-efecto-rapido)");
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
  });

  it("la zona de lectura deja pasar el gesto vertical: tocar el gráfico no traba la página", () => {
    expect(cuerpoDe(".s-curva__pista")).toContain("touch-action: pan-y");
  });
});

describe("F · La página de Métricas", () => {
  const dataset = { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] } as unknown as LiveSupabaseDataset;
  const pagina = (conDatos = true) => (
    <CoachDashboardView
      initialDataset={conDatos ? dataset : undefined}
      estancados={[]}
      kpis={crearKpisNegocioVacios("ENTRENADOR")}
      userId={COACH}
    />
  );

  it("monta la tarjeta y la tarjeta obedece el filtro de actividad de la página", async () => {
    red.estado.curva = (args: { p_actividad?: string }) => ({ data: args.p_actividad === "BOXEO" ? BOXEO : BASE, error: null });
    montar(pagina());
    await flush();
    expect(red.estado.pedidos).toEqual([{}]);
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026 · 20 alumnos");

    const boxeo = uno("filtro-actividad-boxeo")!;
    act(() => boxeo.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(red.estado.pedidos).toEqual([{}, { p_actividad: "BOXEO" }]);
    expect(texto("curva-permanencia-subtitulo")).toBe("Altas de mayo de 2026 · Boxeo · 8 alumnos");
    expect(texto("curva-permanencia-cifra")).toBe("7 de 8");

    // Volver a «Todas» dentro de los 30 s no repite el pedido.
    const todas = uno("filtro-actividad-todas")!;
    act(() => todas.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(red.estado.pedidos).toHaveLength(2);
    expect(texto("curva-permanencia-cifra")).toBe("13 de 20");
  });

  it("la tarjeta va entre el indicador de alumnos activos y las alertas de sobrecarga", async () => {
    montar(pagina());
    await flush();
    const orden = [...caja.querySelectorAll('[data-testid="retention-executive-banner"], [data-testid="curva-permanencia"], h2')].map(
      (el) => el.getAttribute("data-testid") ?? el.textContent,
    );
    const i = orden.indexOf("curva-permanencia");
    expect(orden.indexOf("retention-executive-banner")).toBeLessThan(i);
    expect(orden.findIndex((t) => (t ?? "").includes("sobrecarga"))).toBeGreaterThan(i);
  });

  it("sin conexión la página no pide la curva", async () => {
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
    montar(pagina());
    await flush();
    expect(red.estado.pedidos).toEqual([]);
    expect(uno("curva-permanencia-sin-conexion")).not.toBeNull();
  });

  it("sin datos reales (modo de muestra) la tarjeta no aparece ni pide", async () => {
    // Sin `initialDataset` la página sincroniza por su cuenta: se deja la sincronización quieta para quedar en muestra.
    const sincronizar = useCoachStudioStore.getState().sincronizarStudio;
    useCoachStudioStore.setState({ sincronizarStudio: (async () => {}) as typeof sincronizar, isLiveDatabase: false });
    try {
      montar(pagina(false));
      await flush();
      expect(uno("retention-executive-banner")).not.toBeNull();
      expect(uno("curva-permanencia")).toBeNull();
      expect(red.estado.pedidos).toEqual([]);
    } finally {
      desmontar();
      useCoachStudioStore.setState({ sincronizarStudio: sincronizar });
    }
  });
});
