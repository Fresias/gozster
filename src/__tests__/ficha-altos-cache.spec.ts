// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AJUSTE_CHICO_PX,
  ALTO_MAXIMO_RECORDADO,
  ALTO_MINIMO_RECORDADO,
  CLAVE_ALTOS_FICHA,
  columnasDeFicha,
  leerAltosFicha,
  purgarAltosFicha,
  recordarAltoFicha,
} from "@/lib/ficha-altos-cache";
import { purgarSnapshotStudio } from "@/lib/studio-snapshot-cache";
import { resetStores } from "@/lib/session-scope";
import { storageEnMemoria } from "./helpers/storage-en-memoria";

/**
 * «Ficha · carga por paneles» · el alto que reserva la silueta de un panel es el último que ese panel tuvo
 * (o uno típico). Se guarda por cuenta: ADR-007 (invariante 4, R-01) pide caché local por `userId`, que lo de
 * otra cuenta no se lea y que no quede nada al cerrar sesión.
 */

const ANA = "aaaaaaaa-0000-4000-8000-000000000001";
const BRUNO = "bbbbbbbb-0000-4000-8000-000000000002";

const guardado = () => JSON.parse(window.localStorage.getItem(CLAVE_ALTOS_FICHA) ?? "null") as { u: string; a: Record<string, number> } | null;

beforeEach(() => {
  vi.stubGlobal("localStorage", storageEnMemoria());
  purgarAltosFicha();
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("alto recordado por panel y por cuenta", () => {
  it("guarda el alto de un panel a la vista y lo devuelve a la misma cuenta", () => {
    expect(recordarAltoFicha(ANA, 2, "routine_workbench", 412.4)).toBe(true);
    expect(leerAltosFicha(ANA, 2)).toEqual({ routine_workbench: 412 });
    expect(guardado()).toEqual({ u: ANA, a: { "2:routine_workbench": 412 } });
  });

  it("es una sola entrada con el id de la cuenta: no hay nada de ningún alumno", () => {
    recordarAltoFicha(ANA, 2, "administracion", 300);
    expect(Object.keys(window.localStorage)).toEqual([CLAVE_ALTOS_FICHA]);
    expect(Object.keys(guardado()!)).toEqual(["u", "a"]);
  });

  it("una columna y dos columnas se recuerdan aparte (el mismo panel no mide lo mismo en el celular)", () => {
    recordarAltoFicha(ANA, 2, "metricas_1rm", 320);
    recordarAltoFicha(ANA, 1, "metricas_1rm", 540);
    expect(leerAltosFicha(ANA, 2)).toEqual({ metricas_1rm: 320 });
    expect(leerAltosFicha(ANA, 1)).toEqual({ metricas_1rm: 540 });
  });

  it("sobrevive a una recarga: se lee de `localStorage`, no solo de la memoria de la pestaña", () => {
    window.localStorage.setItem(CLAVE_ALTOS_FICHA, JSON.stringify({ u: ANA, a: { "2:salud_anamnesis": 280 } }));
    expect(leerAltosFicha(ANA, 2)).toEqual({ salud_anamnesis: 280 });
  });

  it("sin cuenta no guarda ni devuelve nada", () => {
    expect(recordarAltoFicha(null, 2, "routine_workbench", 400)).toBe(false);
    expect(recordarAltoFicha(undefined, 2, "routine_workbench", 400)).toBe(false);
    expect(window.localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();
    expect(leerAltosFicha(null, 2)).toEqual({});
  });

  it("R-01: otra cuenta no lee lo guardado y, al mirar, lo borra", () => {
    recordarAltoFicha(ANA, 2, "routine_workbench", 400);
    // Otra pestaña u otra sesión en este navegador: la memoria de esta pestaña no cuenta.
    purgarAltosFicha();
    window.localStorage.setItem(CLAVE_ALTOS_FICHA, JSON.stringify({ u: ANA, a: { "2:routine_workbench": 400 } }));

    expect(leerAltosFicha(BRUNO, 2)).toEqual({});
    expect(window.localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();

    recordarAltoFicha(BRUNO, 2, "administracion", 310);
    expect(guardado()).toEqual({ u: BRUNO, a: { "2:administracion": 310 } });
    expect(leerAltosFicha(ANA, 2)).toEqual({});
  });

  it("al cambiar de cuenta en la misma pestaña no queda lo de la anterior ni en memoria", () => {
    recordarAltoFicha(ANA, 2, "routine_workbench", 400);
    expect(leerAltosFicha(BRUNO, 2)).toEqual({});
    recordarAltoFicha(BRUNO, 2, "routine_workbench", 250);
    expect(guardado()).toEqual({ u: BRUNO, a: { "2:routine_workbench": 250 } });
  });
});

describe("qué altos valen la pena", () => {
  it("un ajuste chico no se vuelve a escribir", () => {
    recordarAltoFicha(ANA, 2, "routine_workbench", 400);
    const escribir = vi.spyOn(window.localStorage, "setItem");
    expect(recordarAltoFicha(ANA, 2, "routine_workbench", 400 + AJUSTE_CHICO_PX - 1)).toBe(false);
    expect(recordarAltoFicha(ANA, 2, "routine_workbench", 400 - AJUSTE_CHICO_PX + 1)).toBe(false);
    expect(escribir).not.toHaveBeenCalled();
    expect(recordarAltoFicha(ANA, 2, "routine_workbench", 400 + AJUSTE_CHICO_PX)).toBe(true);
    expect(escribir).toHaveBeenCalledTimes(1);
    expect(leerAltosFicha(ANA, 2)).toEqual({ routine_workbench: 400 + AJUSTE_CHICO_PX });
  });

  it("no recuerda un panel plegado u oculto (0 px), ni un alto disparatado, ni algo que no es un número", () => {
    for (const alto of [0, ALTO_MINIMO_RECORDADO - 1, ALTO_MAXIMO_RECORDADO + 1, Number.NaN, Number.POSITIVE_INFINITY, -200]) {
      expect(recordarAltoFicha(ANA, 2, "routine_workbench", alto), String(alto)).toBe(false);
    }
    expect(leerAltosFicha(ANA, 2)).toEqual({});
    expect(recordarAltoFicha(ANA, 2, "", 300)).toBe(false);
  });

  it("lo guardado con otra forma (a mano o por una versión vieja) se descarta sin romper", () => {
    for (const crudo of ["no es json", "[]", "42", JSON.stringify({ u: ANA }), JSON.stringify({ u: ANA, a: "x" })]) {
      purgarAltosFicha();
      window.localStorage.setItem(CLAVE_ALTOS_FICHA, crudo);
      expect(leerAltosFicha(ANA, 2), crudo).toEqual({});
    }
    purgarAltosFicha();
    window.localStorage.setItem(
      CLAVE_ALTOS_FICHA,
      JSON.stringify({ u: ANA, a: { "2:routine_workbench": 400, "2:roto": "alto", "2:enorme": 99999, "2:chico": 3 } }),
    );
    expect(leerAltosFicha(ANA, 2)).toEqual({ routine_workbench: 400 });
  });

  it("tiene tope de entradas: no crece sin límite", () => {
    for (let i = 0; i < 60; i++) recordarAltoFicha(ANA, 2, `panel_${i}`, 200 + i * 10);
    expect(Object.keys(guardado()!.a).length).toBeLessThanOrEqual(40);
    // Los que ya estaban se siguen actualizando.
    expect(recordarAltoFicha(ANA, 2, "panel_0", 900)).toBe(true);
  });

  it("con el almacenamiento lleno o bloqueado no rompe: queda en memoria por esta pestaña", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    expect(() => recordarAltoFicha(ANA, 2, "routine_workbench", 400)).not.toThrow();
    expect(leerAltosFicha(ANA, 2)).toEqual({ routine_workbench: 400 });
  });
});

describe("purga al cerrar sesión (ADR-007, R-01)", () => {
  it("purgarAltosFicha no deja nada, ni guardado ni en memoria", () => {
    recordarAltoFicha(ANA, 2, "routine_workbench", 400);
    purgarAltosFicha();
    expect(window.localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();
    expect(leerAltosFicha(ANA, 2)).toEqual({});
  });

  it("purgarSnapshotStudio() (cierre de sesión, SIGNED_OUT, cambio de cuenta) los borra en el acto, antes de esperar nada", () => {
    recordarAltoFicha(ANA, 2, "routine_workbench", 400);
    const purga = purgarSnapshotStudio();
    // Sincrónico: no depende de que la Cache API responda.
    expect(window.localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();
    expect(leerAltosFicha(ANA, 2)).toEqual({});
    return purga;
  });

  it("resetStores() (lo que corre `cerrarSesion` y el cambio de cuenta) también los borra", () => {
    recordarAltoFicha(ANA, 2, "administracion", 300);
    resetStores();
    expect(window.localStorage.getItem(CLAVE_ALTOS_FICHA)).toBeNull();
    expect(leerAltosFicha(ANA, 2)).toEqual({});
  });
});

describe("en cuántas columnas se lee la ficha", () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  it("dos columnas desde 960 px (el corte de la grilla) y una por debajo", () => {
    window.matchMedia = ((consulta: string) => ({ matches: consulta === "(min-width: 960px)" })) as unknown as typeof window.matchMedia;
    expect(columnasDeFicha()).toBe(2);
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    expect(columnasDeFicha()).toBe(1);
  });

  it("sin `matchMedia` toma el escritorio", () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    expect(columnasDeFicha()).toBe(2);
  });
});
