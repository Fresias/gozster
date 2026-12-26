import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1741 · Studio móvil 2/3: Alumnos B. En el celular (< 768 px) Alumnos es el buscador, las pestañas de
 * estado y una lista de una línea por alumno con un solo estado; Modalidad y Cuota viven en una hoja inferior
 * que se abre desde el botón de filtros, con un indicador de cuántos hay activos. En escritorio no cambia nada.
 */
const h = vi.hoisted(() => {
  const COACH = "00000000-0000-4000-8000-0000000c1741";
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
  const ALUMNOS = [
    { id: id(1), nombre_completo: "Ana Aldia", ultimo_entreno_at: hace(1), cuota: "AL_DIA", actividades: ["FUNCIONAL"] },
    { id: id(2), nombre_completo: "Beto Debe", ultimo_entreno_at: hace(12), cuota: "VENCIDA", actividades: ["BOXEO"] },
    { id: id(3), nombre_completo: "Caro Pendiente", ultimo_entreno_at: null, cuota: "PENDIENTE", actividades: ["RUTINAS"] },
    { id: id(4), nombre_completo: "Lio Quieto", ultimo_entreno_at: hace(9), cuota: "AL_DIA", actividades: ["BOXEO"] },
  ];
  const llamadas: Array<{ nombre: string; args: any }> = [];
  function vista(args: any) {
    const f = args.p_filtro ?? {};
    const filas = ALUMNOS.filter((a) => {
      if (f.cuota === "debe" && a.cuota !== "VENCIDA") return false;
      if (f.cuota === "al_dia" && a.cuota !== "AL_DIA") return false;
      if (f.actividad && !a.actividades.includes(f.actividad)) return false;
      return true;
    });
    return {
      filas: filas.map((a) => ({ ...a, email: "x@t", rol: "ALUMNO", estado_cuenta: "ACTIVO", fecha_baja: null, estado_membresia: "ACTIVA", plan_activo: null })),
      siguiente: null,
    };
  }
  const cliente = {
    rpc: (nombre: string, args?: any) => {
      llamadas.push({ nombre, args });
      if (nombre === "vista_alumnos") return Promise.resolve({ data: vista(args), error: null });
      if (nombre === "contar_alumnos") {
        const boxeo = args?.p_filtro?.actividad === "BOXEO";
        return Promise.resolve({
          data: boxeo
            ? { todos: 2, al_dia: 1, pendiente: 1, debe: 1, nuevos: 0, activos: 2, inactivos: 2, baja: 0 }
            : { todos: 4, al_dia: 2, pendiente: 2, debe: 1, nuevos: 0, activos: 4, inactivos: 2, baja: 0 },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  const nav = { params: new URLSearchParams(), replace: vi.fn(), push: vi.fn() };
  return { COACH, id, ALUMNOS, llamadas, cliente, nav };
});
const { COACH, id, nav } = h;

vi.mock("@/lib/supabase/client", () => ({ supabase: h.cliente, createClient: () => h.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => h.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: h.nav.push, replace: h.nav.replace, back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/alumnos",
  useSearchParams: () => h.nav.params,
}));

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { GestionAlumnos } from "@/components/coach/gestion-alumnos";
import { estadoFilaAlumno } from "@/lib/estado-fila-alumno";
import { useVistaAlumnos } from "@/store/use-vista-alumnos";

(globalThis as any).React = React;

function fijarAncho(movil: boolean) {
  vi.stubGlobal("window", {
    ...globalThis,
    matchMedia: (q: string) => ({
      // Sin movimiento la hoja se desmonta al cerrar, sin esperar su salida animada.
      matches: (movil && q === "(max-width: 767px)") || q === "(prefers-reduced-motion: reduce)",
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
    scrollTo() {},
  });
}

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

let montada: RenderResult | null = null;
async function montar(query = "") {
  nav.params = new URLSearchParams(query);
  const vista = render(<GestionAlumnos userId={COACH} />);
  montada = vista;
  nav.replace.mockImplementation((url: string) => {
    nav.params = new URLSearchParams(url.split("?")[1] ?? "");
    vista.rerender(<GestionAlumnos userId={COACH} />);
  });
  await vaciar();
  return vista;
}

const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const filas = (c: HTMLElement) =>
  h.ALUMNOS.filter((a) => c.querySelector(`[data-testid="gestion-fila-${a.id}"]`)).map((a) => a.nombre_completo);

describe("GOZS-1741 · Alumnos B en el celular", () => {
  beforeEach(() => {
    h.llamadas.length = 0;
    nav.replace.mockReset();
    nav.push.mockReset();
    useVistaAlumnos.setState({ porClave: {}, conteos: {}, version: 0 });
  });
  afterEach(() => {
    montada?.unmount();
    montada = null;
    vi.unstubAllGlobals();
  });

  it("GIVEN 393 px WHEN abro Alumnos THEN veo el buscador, las pestañas y la lista de una línea con su estado; los filtros no ocupan la lista", async () => {
    fijarAncho(true);
    const { container, getByTestId, queryByTestId } = await montar();

    expect(getByTestId("gestion-buscar")).toBeTruthy();
    expect(getByTestId("gestion-pestanas-estado")).toBeTruthy();
    expect(getByTestId("gestion-filtros-abrir").getAttribute("aria-label")).toBe("Filtros");
    // Ni tabla ni barra de fichas: Modalidad y Cuota están en la hoja, cerrada.
    expect(queryByTestId("gestion-tabla")).toBeNull();
    expect(queryByTestId("gestion-modalidad-BOXEO")).toBeNull();
    expect(queryByTestId("gestion-pago-debe")).toBeNull();
    expect(container.querySelector(".s-dir-filtros")).toBeNull();

    // Una línea por alumno: nombre y un solo estado, sin modalidad ni días como segunda línea.
    expect(filas(container)).toEqual(["Ana Aldia", "Beto Debe", "Caro Pendiente", "Lio Quieto"]);
    const estado = (n: number) => texto(getByTestId(`gestion-fila-${id(n)}`).querySelector('[data-testid="gestion-estado"]'));
    expect([1, 2, 3, 4].map(estado)).toEqual(["Al día", "Vencida", "Por vencer", "Inactivo 9 d"]);
    const beto = getByTestId(`gestion-fila-${id(2)}`);
    expect(beto.querySelectorAll(".s-fila__det")).toHaveLength(0);
    expect(texto(beto)).not.toContain("Boxeo");
    expect(beto.querySelector("button")?.getAttribute("aria-label")).toBe("Ver ficha de Beto Debe, Vencida");
    expect(texto(getByTestId("directorio-mostrando"))).toBe("Mostrando 4 de 4");
  });

  it("GIVEN aplico filtros en la hoja WHEN la cierro THEN la lista refleja el filtro y se ve el indicador de filtros activos", async () => {
    fijarAncho(true);
    const { container, getByTestId, queryByTestId } = await montar();
    expect(queryByTestId("gestion-filtros-activos")).toBeNull();

    fireEvent.click(getByTestId("gestion-filtros-abrir"));
    expect(getByTestId("gestion-filtros-hoja")).toBeTruthy();
    expect(texto(getByTestId("gestion-pago-debe"))).toBe("Vencida 1");

    fireEvent.click(getByTestId("gestion-modalidad-BOXEO"));
    await vaciar();
    expect(nav.replace).toHaveBeenLastCalledWith("/studio/alumnos?modalidad=BOXEO", { scroll: false });
    // El botón de la hoja dice cuántos va a ver.
    expect(texto(getByTestId("gestion-filtros-ver"))).toBe("Ver 2 alumnos");

    fireEvent.click(getByTestId("gestion-filtros-ver"));
    await vaciar();
    expect(queryByTestId("gestion-filtros-hoja")).toBeNull();
    expect(filas(container)).toEqual(["Beto Debe", "Lio Quieto"]);
    expect(texto(getByTestId("gestion-filtros-activos"))).toBe("1");
    expect(getByTestId("gestion-filtros-abrir").getAttribute("aria-label")).toBe("Filtros, 1 activo");
  });

  it("«Limpiar» en la hoja quita modalidad y cuota, y el indicador desaparece", async () => {
    fijarAncho(true);
    const { container, getByTestId, queryByTestId } = await montar("modalidad=BOXEO&pago=debe");
    expect(texto(getByTestId("gestion-filtros-activos"))).toBe("2");
    expect(filas(container)).toEqual(["Beto Debe"]);

    fireEvent.click(getByTestId("gestion-filtros-abrir"));
    fireEvent.click(getByTestId("gestion-filtros-limpiar"));
    await vaciar();
    expect(nav.replace).toHaveBeenLastCalledWith("/studio/alumnos", { scroll: false });
    expect(queryByTestId("gestion-filtros-activos")).toBeNull();
    expect(filas(container)).toEqual(["Ana Aldia", "Beto Debe", "Caro Pendiente", "Lio Quieto"]);
  });

  it("GIVEN escritorio THEN no cambia nada: tabla, fichas de Modalidad y Cuota a la vista y sin botón de filtros", async () => {
    fijarAncho(false);
    const { getByTestId, queryByTestId } = await montar();
    expect(getByTestId("gestion-tabla")).toBeTruthy();
    expect(getByTestId("gestion-modalidad-BOXEO")).toBeTruthy();
    expect(getByTestId("gestion-pago-debe")).toBeTruthy();
    expect(queryByTestId("gestion-filtros-abrir")).toBeNull();
    expect(queryByTestId("gestion-movil")).toBeNull();
    expect(texto(getByTestId(`gestion-fila-${id(2)}`))).toContain("Boxeo");
  });
});

describe("GOZS-1741 · estado de la fila de un alumno", () => {
  const AHORA = Date.parse("2026-12-26T12:00:00Z");
  const base = {
    estado_cuenta: "ACTIVO",
    estado_membresia: "ACTIVA",
    ultimo_entreno_at: "2026-12-25T12:00:00Z",
    cuota: "AL_DIA",
    actividades: ["FUNCIONAL"],
    plan_activo: { id: "p", nombre: "Plan" },
  } as const;
  const de = (over: Record<string, unknown>) => estadoFilaAlumno({ ...base, ...over } as any, AHORA)?.rotulo ?? null;

  it("muestra lo que más pide atención primero", () => {
    expect(de({ estado_cuenta: "BAJA_ADMINISTRATIVA", cuota: "VENCIDA" })).toBe("De baja");
    expect(de({ cuota: "VENCIDA", ultimo_entreno_at: "2026-12-01T12:00:00Z" })).toBe("Vencida");
    expect(de({ cuota: "PENDIENTE" })).toBe("Por vencer");
    expect(de({ ultimo_entreno_at: "2026-12-16T12:00:00Z" })).toBe("Inactivo 10 d");
    expect(de({ estado_membresia: "VENCIDA" })).toBe("Inactivo");
    expect(de({ actividades: ["RUTINAS"], plan_activo: null })).toBe("Sin rutina");
    expect(de({})).toBe("Al día");
    expect(de({ cuota: "SIN_PLAN" })).toBe("Sin plan");
  });

  it("no inventa estados: 6 días sin entrenar no es inactivo, sin `plan_activo` no se sabe y sin cuota visible no hay ficha", () => {
    expect(de({ ultimo_entreno_at: "2026-12-20T12:00:00Z" })).toBe("Al día");
    expect(de({ actividades: ["RUTINAS"], plan_activo: undefined })).toBe("Al día");
    expect(de({ cuota: null })).toBeNull();
    // Nunca entrenó: no es «inactivo N d».
    expect(de({ ultimo_entreno_at: null })).toBe("Al día");
  });
});
