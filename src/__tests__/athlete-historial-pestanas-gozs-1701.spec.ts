import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  crearEntradaDePestana,
  protegerRaizDelHistorial,
  reiniciarRaizParaTests,
} from "@/lib/athlete/historial-pestanas";

/** Historial en memoria con URL (vitest corre en "node", sin window real). */
function crearVentanaFalsa(rutaInicial: string) {
  const pila: { state: unknown; url: string }[] = [{ state: { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: "t0" }, url: rutaInicial }];
  let idx = 0;
  const oyentes = new Map<string, Set<() => void>>();
  const history = {
    get state() {
      return pila[idx]!.state;
    },
    get length() {
      return pila.length;
    },
    pushState: vi.fn((state: unknown, _t: string, url?: string) => {
      pila.splice(idx + 1);
      pila.push({ state, url: url ?? pila[idx]!.url });
      idx += 1;
    }),
    replaceState: vi.fn((state: unknown, _t: string, url?: string) => {
      pila[idx] = { state, url: url ?? pila[idx]!.url };
    }),
    back: () => {
      if (idx > 0) idx -= 1;
    },
  };
  const disparar = (tipo: string) => oyentes.get(tipo)?.forEach((l) => l());
  return {
    history,
    location: {
      get pathname() {
        return pila[idx]!.url;
      },
    },
    addEventListener: (tipo: string, l: () => void) => {
      if (!oyentes.has(tipo)) oyentes.set(tipo, new Set());
      oyentes.get(tipo)!.add(l);
    },
    removeEventListener: (tipo: string, l: () => void) => oyentes.get(tipo)?.delete(l),
    disparar,
    get idx() {
      return idx;
    },
  };
}

describe("GOZS-1701 · historial de las pestañas de Athlete", () => {
  let ventana: ReturnType<typeof crearVentanaFalsa>;

  beforeEach(() => {
    reiniciarRaizParaTests();
    ventana = crearVentanaFalsa("/athlete");
    vi.stubGlobal("window", ventana);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GIVEN Entrenar WHEN el atleta toca Historial THEN la entrada de la pestaña existe en el mismo toque y solo con el estado de Next", () => {
    ventana.history.replaceState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: "t0", gozRaiz: true, gozNivel: 2 }, "");
    crearEntradaDePestana("/athlete/historial");
    expect(ventana.location.pathname).toBe("/athlete/historial");
    expect(ventana.history.length).toBe(2);
    expect(ventana.history.state).toEqual({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: "t0" });

    ventana.history.back();
    expect(ventana.location.pathname).toBe("/athlete");
  });

  it("GIVEN la pestaña actual WHEN se toca de nuevo THEN no apila otra entrada", () => {
    crearEntradaDePestana("/athlete");
    expect(ventana.history.length).toBe(1);
  });

  it("GIVEN la primera pantalla WHEN el atleta toca y después retrocede THEN sigue en la app con la misma URL", () => {
    const soltar = protegerRaizDelHistorial();
    expect(ventana.history.state).toMatchObject({ gozRaiz: true });
    expect(ventana.history.length).toBe(1); // sin toque no apila nada

    ventana.disparar("pointerup");
    expect(ventana.history.length).toBe(2);
    ventana.disparar("pointerup"); // ya no está en la raíz: no apila de más
    expect(ventana.history.length).toBe(2);

    ventana.history.back();
    expect(ventana.idx).toBe(0);
    expect(ventana.location.pathname).toBe("/athlete");

    ventana.disparar("keydown"); // de nuevo en la raíz: se rearma
    expect(ventana.history.length).toBe(2);
    soltar();
  });

  it("GIVEN un overlay abierto sobre la raíz (copia su estado) WHEN se toca THEN no apila el resguardo", () => {
    const soltar = protegerRaizDelHistorial();
    ventana.history.pushState({ ...(ventana.history.state as object), gozOverlay: true, gozNivel: 1 }, "");
    ventana.disparar("pointerup");
    expect(ventana.history.length).toBe(2);
    soltar();
  });

  it("GIVEN otra pestaña WHEN se toca THEN no apila el resguardo (Atrás va a la pestaña anterior)", () => {
    const soltar = protegerRaizDelHistorial();
    ventana.disparar("pointerup");
    crearEntradaDePestana("/athlete/historial");
    ventana.disparar("pointerup");
    expect(ventana.history.length).toBe(3);
    soltar();
  });
});
