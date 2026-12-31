// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ficha · panel «Ejercicios por día» y su mini-gráfico, con React de verdad sobre jsdom:
 *  A. el mini-gráfico solo (lectura escrita, pocos datos, teclado, puntero y dedo, destacar);
 *  B. el panel (estados, selector de día, orden, escala, día largo, destacados, sesión leída en común);
 *  C. la hoja 27.
 * Fechas fijas: nada lee el reloj (la regla de progreso termina su ventana en la última sesión).
 */

const avisos = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("@/components/ui/toast", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/ui/toast")>();
  return { ...real, toast: Object.assign(vi.fn(), { ...real.toast, error: avisos.error, success: avisos.success }) };
});

import { leerCssStudioV3 } from "@/__tests__/helpers/studio-v3-css";
import { IslaEjerciciosPorDia, type IslaEjerciciosPorDiaProps } from "@/components/coach/student-detail/islas";
import { MiniGraficoEjercicio, type MiniGraficoEjercicioProps } from "@/components/coach/student-detail/mini-grafico-ejercicio";
import {
  NOTA_ESCALA,
  NOTA_REGLA_PROGRESO,
  minisDelDia,
  rangoCompartido,
  type CargasEjercicio,
  type CargasPorEjercicio,
  type EjercicioDelDia,
  type MiniEjercicio,
  type SesionCargas,
} from "@/lib/cargas-por-ejercicio";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

const MENOS = "\u2212";

/* ───────── Datos ───────── */

const dia = (n: number) => new Date(Date.UTC(2026, 10, 2 + n, 15)).toISOString(); // 2 nov 2026 + n días
const sesion = (n: number, peso: number | null, reps: number, id = `s${n}`): SesionCargas => ({
  sesion_id: id,
  fecha: dia(n),
  marcas: peso === null ? [] : [{ peso_kg: peso, reps }],
  tope: reps,
});
/** Una sesión por semana (s0, s7, s14…), con las mismas repeticiones. */
const semanales = (pesos: (number | null)[], reps = 5): SesionCargas[] => pesos.map((p, i) => sesion(i * 7, p, reps));
const ejercicio = (id: string, sesiones: SesionCargas[], nombre = id): CargasEjercicio => ({
  ejercicio_id: id,
  nombre,
  bloque_num: null,
  tipo_registro: null,
  sesiones,
});

const NOMBRES: Record<string, string> = {
  banca: "Press de banca",
  militar: "Press militar",
  fondos: "Fondos",
  curl: "Curl de bíceps",
  plancha: "Plancha",
  muerto: "Peso muerto",
  remo: "Remo",
  colgado: "Elevaciones colgado",
};

/** Lo que agrega el servidor (`ficha_alumno.cargas_por_ejercicio`) para el alumno del spec. */
const EJERCICIOS: CargasEjercicio[] = [
  ejercicio("banca", semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5])), // sube 8,8 %
  ejercicio("militar", semanales([45, 45, 45, 42.5, 42.5, 40, 40, 40])), // baja 11,1 %
  ejercicio("fondos", semanales([20, 20, 20, 20, 20, 20, 20, 20])), // se mantiene
  ejercicio("curl", [sesion(0, 12, 10), sesion(2, 14.5, 10)]), // dos sesiones en una semana: sin veredicto
  ejercicio("plancha", semanales([null, null], 45).map((s, i) => ({ ...s, tope: 45 + i * 15 }))), // por tiempo
  ejercicio("muerto", [sesion(0, 140, 3)]), // una sola sesión
  ejercicio("colgado", semanales([null, null, null], 8).map((s, i) => ({ ...s, tope: 8 + i * 2 }))), // sin kilos
];

const PLAN = "plan-activo";
const cargas = (cambios: Partial<CargasPorEjercicio> = {}): CargasPorEjercicio => ({
  plan_id: PLAN,
  ejercicios: EJERCICIOS,
  destacados: ["militar"],
  ...cambios,
});

const diaRutina = (id: string, nombre: string, orden: number, plan = PLAN) => ({ id, plan_id: plan, nombre, orden }) as unknown as DiaRutina;
const linea = (diaId: string, ejercicioId: string, orden: number, tipo: "REPS" | "TIEMPO" = "REPS") =>
  ({ id: `${diaId}-${ejercicioId}`, dia_id: diaId, ejercicio_id: ejercicioId, orden, tipo_medicion: tipo }) as unknown as EjercicioEnRutina;

const DIAS: DiaRutina[] = [
  // Llegan desordenados y con un día de otra rutina.
  diaRutina("d3", "Piernas", 3),
  diaRutina("d1", "Día 1: Empuje", 1),
  diaRutina("otro", "Día 1", 1, "plan-viejo"),
  diaRutina("d2", "Día 2", 2),
  diaRutina("d4", "Día 4", 4),
];
const EN_RUTINA: EjercicioEnRutina[] = [
  linea("d1", "banca", 1),
  linea("d1", "militar", 2),
  linea("d1", "fondos", 3),
  linea("d1", "curl", 4),
  linea("d1", "plancha", 5, "TIEMPO"),
  linea("d1", "muerto", 6),
  linea("d1", "remo", 7),
  // Día 2: nadie lo entrenó todavía.
  linea("d2", "remo", 1),
  // Día 4: un ejercicio que el catálogo registra sin kilos.
  linea("d4", "colgado", 1),
  linea("d4", "banca", 2),
  linea("otro", "banca", 1),
];
const CATALOGO: Ejercicio[] = Object.entries(NOMBRES).map(
  ([id, nombre]) =>
    ({ id, nombre, bloque_num: id === "colgado" ? 5 : 1, tipo_registro: id === "colgado" ? "Reps" : "Peso y reps" }) as unknown as Ejercicio,
);

const delDia = (id: string, extra: Partial<EjercicioDelDia> = {}): EjercicioDelDia => ({
  ejercicioId: id,
  nombre: NOMBRES[id] ?? id,
  porTiempo: false,
  sinKilos: false,
  ...extra,
});
const miniDe = (id: string, extra: Partial<EjercicioDelDia> = {}, destacados: string[] = []): MiniEjercicio =>
  minisDelDia([delDia(id, extra)], { ejercicios: EJERCICIOS, destacados })[0]!;

/* ───────── Montaje ───────── */

let raiz: Root | null = null;
let caja: HTMLDivElement;

function montar(ui: React.ReactElement): HTMLDivElement {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(ui));
  return caja;
}
const repintar = (ui: React.ReactElement) => act(() => raiz!.render(ui));
const desmontar = () => {
  act(() => raiz?.unmount());
  raiz = null;
  caja?.remove();
};
const uno = (testId: string, dentro: ParentNode = caja) => dentro.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const todos = (testId: string, dentro: ParentNode = caja) => [...dentro.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const tocar = (el: Element | null) => {
  if (!el) throw new Error("no está el control");
  act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
};
const tecla = (el: Element, key: string) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => el.dispatchEvent(ev));
  return ev;
};
const puntero = (el: Element, tipo: string, init: PointerEventInit = {}) =>
  act(() => el.dispatchEvent(new PointerEvent(tipo, { bubbles: true, pointerType: "mouse", ...init })));
/** jsdom no mide: se le da a la pista el ancho del lienzo, desde x = 100. */
const medir = (el: Element, ancho = 224) => {
  el.getBoundingClientRect = () => ({ left: 100, top: 0, width: ancho, height: 60, right: 100 + ancho, bottom: 60, x: 100, y: 0, toJSON: () => ({}) });
};
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
};

const mini = (id: string) => uno(`mini-ejercicio-${id}`)!;
const nombresALaVista = () => [...caja.querySelectorAll(".s-mini__nombre")].map((n) => n.textContent);
const valor = (id: string) => uno("mini-valor", mini(id))?.textContent ?? null;
const cuando = (id: string) => uno("mini-cuando", mini(id))?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  avisos.error.mockClear();
  avisos.success.mockClear();
});
afterEach(() => {
  desmontar();
  vi.unstubAllGlobals();
});

/* ───────── A · El mini-gráfico ───────── */

describe("A · Mini-gráfico de un ejercicio", () => {
  const grafico = (props: Partial<MiniGraficoEjercicioProps> & { mini: MiniEjercicio }) => (
    <ul>
      <MiniGraficoEjercicio sesionLeida={null} onLeerSesion={() => {}} {...props} />
    </ul>
  );

  it("el dibujo es un `role=\"img\"` con la lectura completa: de cuánto a cuánto, en cuántas sesiones, entre qué fechas y el veredicto", () => {
    montar(grafico({ mini: miniDe("banca") }));
    const svg = uno("mini-grafico")!;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(
      "Press de banca: de 80 kg a 92,5 kg en 8 sesiones, del 2 nov al 21 dic. Sube: +8,8 % según la regla de progreso.",
    );
    // Línea, área, referencia y el punto de la última sesión; sin guía mientras no se lee una sesión.
    expect(svg.querySelector(".s-mini__linea")!.getAttribute("d")).toMatch(/^M6 /);
    expect(svg.querySelector(".s-mini__area")).not.toBeNull();
    expect(svg.querySelector(".s-mini__base")).not.toBeNull();
    expect(svg.querySelectorAll(".s-mini__punto")).toHaveLength(1);
    expect(svg.querySelector(".s-mini__guia")).toBeNull();
    // Al pie, la última sesión con número y fecha del formato de Studio.
    expect(valor("banca")).toBe("92,5 kg × 5");
    expect(cuando("banca")).toBe("21 dic · última");
  });

  it("el cambio va escrito con su signo y su palabra: el color nunca va solo", () => {
    montar(grafico({ mini: miniDe("banca") }));
    expect(mini("banca").dataset.mueve).toBe("sube");
    expect(uno("mini-cambio")!.textContent).toBe("Sube +8,8 %");
    expect(uno("mini-cambio")!.querySelector(".sr-only")!.textContent).toBe("Sube ");
    expect(uno("mini-cambio")!.className).toContain("s-chip--ok");
    desmontar();

    montar(grafico({ mini: miniDe("fondos") }));
    expect(mini("fondos").dataset.mueve).toBe("igual");
    expect(uno("mini-cambio")!.textContent).toBe("Se mantiene 0 %");
    expect(uno("mini-cambio")!.className).toBe("s-mini__cambio");
  });

  it("la baja se escribe en oro (aviso), nunca en rojo: el rojo queda para dolor, deuda y error (MARCA §4.3)", () => {
    montar(grafico({ mini: miniDe("militar") }));
    expect(mini("militar").dataset.mueve).toBe("baja");
    const cambio = uno("mini-cambio")!;
    expect(cambio.textContent).toBe(`Baja ${MENOS}11,1 %`);
    expect(cambio.className).toContain("s-chip--aviso");
    expect(cambio.className).not.toMatch(/s-chip--error|destructive|danger/);
    expect(uno("mini-grafico")!.getAttribute("aria-label")).toContain(`Baja: ${MENOS}11,1 % según la regla de progreso.`);
  });

  it("sin sesiones: la línea de referencia y el aviso escrito; ni punto, ni pista, ni NaN", () => {
    montar(grafico({ mini: miniDe("remo") }));
    expect(uno("mini-grafico")!.getAttribute("aria-label")).toBe("Remo: sin sesiones registradas.");
    expect(uno("mini-cambio")).toBeNull();
    expect(caja.querySelector(".s-mini__base")!.getAttribute("y1")).toBe("30");
    expect(caja.querySelector(".s-mini__punto")).toBeNull();
    expect(caja.querySelector(".s-mini__linea")).toBeNull();
    expect(uno("mini-pista")).toBeNull();
    expect(uno("mini-valor")).toBeNull();
    expect(cuando("remo")).toBe("Sin sesiones todavía");
    expect(caja.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("una sola sesión: un punto, sin línea y sin nada que recorrer", () => {
    montar(grafico({ mini: miniDe("muerto") }));
    expect(uno("mini-grafico")!.getAttribute("aria-label")).toBe("Peso muerto: 140 kg × 3 el 2 nov, en su única sesión.");
    expect(uno("mini-cambio")!.textContent).toBe("1 sesión");
    expect(caja.querySelectorAll(".s-mini__punto")).toHaveLength(1);
    expect(caja.querySelector(".s-mini__linea")).toBeNull();
    expect(caja.querySelector(".s-mini__area")).toBeNull();
    expect(uno("mini-pista")).toBeNull();
    expect(valor("muerto")).toBe("140 kg × 3");
    expect(cuando("muerto")).toBe("2 nov · única sesión");
    expect(caja.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it("sin kilos: por tiempo se lee en segundos y por repeticiones en reps, con la diferencia en su unidad", () => {
    montar(grafico({ mini: miniDe("plancha", { porTiempo: true }) }));
    expect(uno("mini-grafico")!.getAttribute("aria-label")).toBe("Plancha: de 45 s a 60 s en 2 sesiones, del 2 nov al 9 nov. Diferencia: +15 s.");
    expect(uno("mini-cambio")!.textContent).toBe("+15 s");
    expect(valor("plancha")).toBe("60 s");
    expect(mini("plancha").dataset.mueve).toBe("igual");
    desmontar();

    montar(grafico({ mini: miniDe("colgado", { sinKilos: true }) }));
    expect(uno("mini-cambio")!.textContent).toBe("+4 reps");
    expect(valor("colgado")).toBe("12 reps");
    expect(caja.innerHTML).not.toMatch(/NaN|Infinity| kg/);
  });

  describe("leer cada sesión", () => {
    const banca = miniDe("banca");
    const ids = banca.puntos.map((p) => p.sesionId);

    it("la pista es un control enfocable que dice qué sesión se está leyendo", () => {
      montar(grafico({ mini: banca }));
      const pista = uno("mini-pista")!;
      expect(pista.getAttribute("role")).toBe("slider");
      expect(pista.tabIndex).toBe(0);
      expect(pista.getAttribute("aria-label")).toBe("Recorrer las sesiones de Press de banca");
      expect(pista.getAttribute("aria-orientation")).toBe("horizontal");
      expect([pista.getAttribute("aria-valuemin"), pista.getAttribute("aria-valuemax"), pista.getAttribute("aria-valuenow")]).toEqual(["1", "8", "8"]);
      expect(pista.getAttribute("aria-valuetext")).toBe("21 dic: 92,5 kg × 5");
    });

    it("con la sesión leída: su valor, su fecha y una guía sobre el punto", () => {
      montar(grafico({ mini: banca, sesionLeida: "s14" }));
      expect(valor("banca")).toBe("85 kg × 5");
      expect(cuando("banca")).toBe("16 nov");
      const pista = uno("mini-pista")!;
      expect(pista.getAttribute("aria-valuenow")).toBe("3");
      expect(pista.getAttribute("aria-valuetext")).toBe("16 nov: 85 kg × 5");
      const guia = caja.querySelector(".s-mini__guia")!;
      const punto = caja.querySelector(".s-mini__punto")!;
      expect(guia.getAttribute("x1")).toBe(punto.getAttribute("cx"));
    });

    it("una sesión que este ejercicio no tuvo (se lee en otro gráfico) lo deja en su última", () => {
      montar(grafico({ mini: miniDe("curl"), sesionLeida: "s14" }));
      expect(valor("curl")).toBe("14,5 kg × 10");
      expect(cuando("curl")).toBe("4 nov · última");
      expect(caja.querySelector(".s-mini__guia")).toBeNull();
    });

    it("con el teclado: al enfocar se lee la última; flechas, Inicio y Fin recorren; Esc y salir sueltan", () => {
      const leer = vi.fn();
      const ui = (sesionLeida: string | null) => grafico({ mini: banca, sesionLeida, onLeerSesion: leer });
      montar(ui(null));
      const pista = () => uno("mini-pista")!;

      act(() => pista().focus());
      expect(leer).toHaveBeenLastCalledWith(ids[7]);
      repintar(ui(ids[7]!));

      const izquierda = tecla(pista(), "ArrowLeft");
      expect(leer).toHaveBeenLastCalledWith(ids[6]);
      // La flecha es del gráfico: no mueve la página.
      expect(izquierda.defaultPrevented).toBe(true);
      repintar(ui(ids[6]!));
      tecla(pista(), "ArrowDown");
      expect(leer).toHaveBeenLastCalledWith(ids[5]);
      tecla(pista(), "ArrowRight");
      expect(leer).toHaveBeenLastCalledWith(ids[7]);
      tecla(pista(), "Home");
      expect(leer).toHaveBeenLastCalledWith(ids[0]);
      tecla(pista(), "End");
      expect(leer).toHaveBeenLastCalledWith(ids[7]);

      // En los extremos no se sale de la serie.
      repintar(ui(ids[0]!));
      tecla(pista(), "ArrowLeft");
      expect(leer).toHaveBeenLastCalledWith(ids[0]);
      repintar(ui(ids[7]!));
      tecla(pista(), "ArrowUp");
      expect(leer).toHaveBeenLastCalledWith(ids[7]);

      // Otra tecla no es del gráfico.
      const llamadas = leer.mock.calls.length;
      expect(tecla(pista(), "a").defaultPrevented).toBe(false);
      expect(leer).toHaveBeenCalledTimes(llamadas);

      tecla(pista(), "Escape");
      expect(leer).toHaveBeenLastCalledWith(null);
      leer.mockClear();
      act(() => pista().blur());
      expect(leer).toHaveBeenCalledWith(null);
    });

    it("con el mouse sigue al puntero y suelta la lectura al salir", () => {
      const leer = vi.fn();
      montar(grafico({ mini: banca, onLeerSesion: leer }));
      const pista = uno("mini-pista")!;
      medir(pista);
      puntero(pista, "pointermove", { clientX: 100 });
      expect(leer).toHaveBeenLastCalledWith(ids[0]);
      puntero(pista, "pointermove", { clientX: 100 + 67 });
      expect(leer).toHaveBeenLastCalledWith(ids[2]);
      puntero(pista, "pointermove", { clientX: 100 + 224 });
      expect(leer).toHaveBeenLastCalledWith(ids[7]);
      // Fuera del dibujo queda en el extremo, no en una sesión que no existe.
      puntero(pista, "pointermove", { clientX: 900 });
      expect(leer).toHaveBeenLastCalledWith(ids[7]);

      puntero(pista, "pointerout", { relatedTarget: document.body });
      expect(leer).toHaveBeenLastCalledWith(null);
    });

    it("con el dedo: un toque lee la sesión y la lectura queda a la vista al levantar", () => {
      const leer = vi.fn();
      montar(grafico({ mini: banca, onLeerSesion: leer }));
      const pista = uno("mini-pista")!;
      medir(pista);
      puntero(pista, "pointerdown", { clientX: 100 + 67, pointerType: "touch" });
      expect(leer).toHaveBeenLastCalledWith(ids[2]);
      leer.mockClear();
      puntero(pista, "pointerout", { relatedTarget: document.body, pointerType: "touch" });
      expect(leer).not.toHaveBeenCalled();
    });

    it("una pista sin medida (todavía sin dibujar) no lee nada ni divide por cero", () => {
      const leer = vi.fn();
      montar(grafico({ mini: banca, onLeerSesion: leer }));
      puntero(uno("mini-pista")!, "pointermove", { clientX: 150 });
      expect(leer).not.toHaveBeenCalled();
    });
  });

  describe("destacar", () => {
    it("un botón con nombre y estado; avisa el ejercicio por su id y el estado nuevo", () => {
      const destacar = vi.fn();
      montar(grafico({ mini: miniDe("banca"), onDestacar: destacar }));
      const boton = uno("mini-destacar") as HTMLButtonElement;
      expect(boton.tagName).toBe("BUTTON");
      expect(boton.getAttribute("aria-label")).toBe("Destacar Press de banca");
      expect(boton.getAttribute("aria-pressed")).toBe("false");
      expect(boton.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
      tocar(boton);
      expect(destacar).toHaveBeenCalledWith("banca", true);
      desmontar();

      montar(grafico({ mini: miniDe("banca", {}, ["banca"]), onDestacar: destacar }));
      expect(uno("mini-destacar")!.getAttribute("aria-label")).toBe("Dejar de destacar Press de banca");
      expect(uno("mini-destacar")!.getAttribute("aria-pressed")).toBe("true");
      tocar(uno("mini-destacar"));
      expect(destacar).toHaveBeenLastCalledWith("banca", false);
    });

    it("guardando o sin conexión no se puede tocar; sin dónde guardar no hay botón", () => {
      const destacar = vi.fn();
      montar(grafico({ mini: miniDe("banca"), onDestacar: destacar, guardando: true }));
      let boton = uno("mini-destacar") as HTMLButtonElement;
      expect(boton.disabled).toBe(true);
      expect(boton.getAttribute("aria-busy")).toBe("true");
      tocar(boton);
      desmontar();

      montar(grafico({ mini: miniDe("banca"), onDestacar: destacar, sinConexion: true }));
      boton = uno("mini-destacar") as HTMLButtonElement;
      expect(boton.disabled).toBe(true);
      expect(boton.title).toBe("Sin conexión");
      expect(boton.hasAttribute("aria-busy")).toBe(false);
      tocar(boton);
      expect(destacar).not.toHaveBeenCalled();
      desmontar();

      montar(grafico({ mini: miniDe("banca") }));
      expect(uno("mini-destacar")).toBeNull();
    });
  });

  it("misma escala: el que menos cambió queda más chato que con su escala propia", () => {
    const [banca, fondos, curl] = minisDelDia([delDia("banca"), delDia("fondos"), delDia("curl")], { ejercicios: EJERCICIOS, destacados: [] });
    const comun = rangoCompartido([banca!, fondos!, curl!]);
    const alto = () => {
      const ys = (caja.querySelector(".s-mini__linea")!.getAttribute("d")!.match(/[ML][\d.]+ ([\d.]+)/g) ?? []).map((t) => Number(t.split(" ")[1]));
      return Math.max(...ys) - Math.min(...ys);
    };
    montar(grafico({ mini: banca!, rango: comun }));
    const enComun = alto();
    desmontar();
    montar(grafico({ mini: banca! }));
    const propio = alto();
    expect(propio).toBe(44); // todo el alto útil del lienzo
    expect(enComun).toBeLessThan(propio);
    expect(enComun).toBeGreaterThan(0);
  });
});

/* ───────── B · El panel ───────── */

const plan = { id: PLAN, nombre: "Fuerza base" } as unknown as PlanEntrenamiento;

const panel = (props: Partial<IslaEjerciciosPorDiaProps> = {}) => (
  <IslaEjerciciosPorDia
    enVivo
    estado="listo"
    cargasServidor={cargas()}
    rutinaActiva={plan}
    dias={DIAS}
    ejerciciosEnRutina={EN_RUTINA}
    ejerciciosCatalogo={CATALOGO}
    historialCargas={[]}
    isCollapsed={false}
    onToggleCollapse={() => {}}
    {...props}
  />
);
const chips = () => todos("ejercicios-dia-chip");
const elegirDia = (nombre: string) => tocar(chips().find((c) => c.getAttribute("aria-label") === nombre) ?? null);

describe("B · Panel «Ejercicios por día»", () => {
  it("es un panel propio de la ficha: su id, su nombre y qué muestra", () => {
    montar(panel());
    const isla = uno("isla-ejercicios-por-dia")!;
    expect(isla.id).toBe("isla-ejercicios_por_dia");
    expect(isla.querySelector("h2")!.textContent).toBe("Ejercicios por día");
    expect(isla.textContent).toContain("mejor carga por sesión · últimas 8");
    // No toca el panel de 1RM: no hay nada suyo acá adentro.
    expect(caja.querySelector("[data-testid^='metricas-1rm'], #isla-metricas_1rm")).toBeNull();
  });

  describe("estados", () => {
    it("cargando: esqueleto con su anuncio, sin datos a medias", () => {
      montar(panel({ estado: "cargando", cargasServidor: undefined }));
      const cargando = uno("ejercicios-dia-cargando")!;
      expect(cargando.getAttribute("aria-busy")).toBe("true");
      expect(cargando.querySelector(".sr-only")!.textContent).toBe("Cargando las cargas por ejercicio…");
      expect(caja.querySelector(".s-minis-cuerpo")!.getAttribute("aria-busy")).toBe("true");
      expect(uno("ejercicios-dia-dias")).toBeNull();
      expect(uno("ejercicios-dia-solo-destacados")).toBeNull();
      expect(uno("isla-collapsed-summary-ejercicios_por_dia")!.textContent).toBe("Cargando…");
    });

    it("error: «No pudimos…» con Reintentar", () => {
      const reintentar = vi.fn();
      montar(panel({ estado: "error", cargasServidor: undefined, onReintentar: reintentar }));
      const error = uno("ejercicios-dia-error")!;
      expect(error.getAttribute("role")).toBe("alert");
      expect(error.textContent).toContain("No pudimos cargar las cargas por ejercicio.");
      tocar(uno("ejercicios-dia-reintentar"));
      expect(reintentar).toHaveBeenCalledTimes(1);
      expect(uno("ejercicios-dia-cargando")).toBeNull();
      expect(uno("isla-collapsed-summary-ejercicios_por_dia")!.textContent).toBe("No pudimos cargar las cargas por ejercicio.");
    });

    it("la ficha respondió sin el bloque (base sin la migración): es un error con Reintentar, no una espera eterna", () => {
      montar(panel({ estado: "listo", cargasServidor: undefined, onReintentar: () => {} }));
      expect(uno("ejercicios-dia-error")).not.toBeNull();
      expect(uno("ejercicios-dia-cargando")).toBeNull();
    });

    it("recargando con datos a la vista: se siguen viendo", () => {
      montar(panel({ estado: "cargando" }));
      expect(uno("ejercicios-dia-lista")).not.toBeNull();
      expect(caja.querySelector(".s-minis-cuerpo")!.getAttribute("aria-busy")).toBe("true");
    });

    it("sin rutina, o con una rutina sin días: vacío con su texto", () => {
      montar(panel({ cargasServidor: cargas({ plan_id: null, ejercicios: [] }), rutinaActiva: null }));
      expect(uno("ejercicios-dia-sin-rutina")!.textContent).toContain("Este alumno todavía no tiene una rutina.");
      expect(uno("ejercicios-dia-dias")).toBeNull();
      expect(uno("isla-collapsed-summary-ejercicios_por_dia")!.textContent).toBe("Sin ejercicios para mostrar");
      desmontar();

      montar(panel({ dias: [] }));
      expect(uno("ejercicios-dia-sin-rutina")!.textContent).toContain("La rutina todavía no tiene días.");
    });

    it("día sin ejercicios y día que nadie entrenó: cada uno con su vacío, sin orden, escala ni filtro", () => {
      montar(panel());
      elegirDia("Piernas");
      expect(uno("ejercicios-dia-sin-ejercicios")!.textContent).toContain("Este día no tiene ejercicios.");
      expect(uno("ejercicios-dia-orden")).toBeNull();
      expect(uno("ejercicios-dia-solo-destacados")).toBeNull();

      elegirDia("Día 2");
      expect(uno("ejercicios-dia-sin-sesiones")!.textContent).toContain("Todavía no hay sesiones de este día.");
      expect(uno("ejercicios-dia-orden")).toBeNull();
      expect(uno("ejercicios-dia-solo-destacados")).toBeNull();
      expect(uno("isla-collapsed-summary-ejercicios_por_dia")!.textContent).toBe("Día 2 · 1 ejercicio");
    });

    it("alumno sin ninguna sesión: el día muestra el vacío, no gráficos en cero", () => {
      montar(panel({ cargasServidor: cargas({ ejercicios: [], destacados: [] }) }));
      expect(uno("ejercicios-dia-sin-sesiones")).not.toBeNull();
      expect(uno("ejercicios-dia-lista")).toBeNull();
      expect(caja.innerHTML).not.toMatch(/NaN|Infinity/);
    });
  });

  describe("selector de día", () => {
    it("los días de la rutina sobre la que el servidor armó el bloque, en su orden, con el primero elegido", () => {
      montar(panel());
      const lista = uno("ejercicios-dia-dias")!;
      expect(lista.getAttribute("role")).toBe("tablist");
      expect(lista.getAttribute("aria-label")).toBe("Días de la rutina activa");
      expect(chips().map((c) => [c.getAttribute("role"), c.getAttribute("aria-label"), c.getAttribute("aria-selected")])).toEqual([
        ["tab", "Día 1: Empuje", "true"],
        ["tab", "Día 2", "false"],
        ["tab", "Piernas", "false"],
        ["tab", "Día 4", "false"],
      ]);
      expect(chips().every((c) => c.tagName === "BUTTON")).toBe(true);
      expect(uno("ejercicios-dia-lista")!.getAttribute("aria-label")).toBe("Ejercicios del Día 1");
    });

    it("al cambiar de día cambian los ejercicios y se suelta la sesión que se estaba leyendo", () => {
      montar(panel());
      act(() => uno("mini-pista", mini("banca"))!.focus());
      tecla(uno("mini-pista", mini("banca"))!, "Home");
      expect(cuando("banca")).toBe("2 nov");

      elegirDia("Día 4");
      expect(chips().map((c) => c.getAttribute("aria-selected"))).toEqual(["false", "false", "false", "true"]);
      expect(nombresALaVista()).toEqual(["Press de banca", "Elevaciones colgado"]);
      expect(cuando("banca")).toBe("21 dic · última");
    });
  });

  describe("un día con sesiones", () => {
    it("un mini-gráfico por ejercicio del día, sin repetir, en una lista con nombre", () => {
      montar(panel({ ejerciciosEnRutina: [...EN_RUTINA, linea("d1", "banca", 8)] }));
      const lista = uno("ejercicios-dia-lista")!;
      expect(lista.tagName).toBe("UL");
      expect(lista.getAttribute("role")).toBe("list");
      expect(lista.querySelectorAll(":scope > li.s-mini")).toHaveLength(7);
      expect(todos("mini-grafico").every((g) => g.getAttribute("role") === "img" && (g.getAttribute("aria-label") ?? "").length > 20)).toBe(true);
      expect(caja.innerHTML).not.toMatch(/NaN|Infinity/);
    });

    it("titular y frase: cuántos progresan según la regla que ya existe, dicho con nombres", () => {
      montar(panel());
      expect(uno("ejercicios-dia-titular")!.textContent).toBe("1 de 3 en progresión");
      const frase = uno("ejercicios-dia-frase")!;
      expect(frase.textContent).toBe("Press de banca sube; Press militar baja.");
      expect(frase.getAttribute("aria-live")).toBe("polite");
      expect(uno("isla-collapsed-summary-ejercicios_por_dia")!.textContent).toBe("1 de 3 en progresión");
      // La regla se explica una vez, y es la de la ficha (2,5 % en 60 días), no la del prototipo.
      expect(uno("ejercicios-dia-nota")!.textContent).toContain(NOTA_REGLA_PROGRESO);
      expect(NOTA_REGLA_PROGRESO).toContain("60 días");
      expect(NOTA_REGLA_PROGRESO).toContain("2,5 %");
      expect(caja.textContent).not.toMatch(/10 %/);
    });

    it("sin ningún ejercicio que la regla pueda analizar no hay titular ni explicación de la regla", () => {
      montar(panel());
      elegirDia("Día 4");
      // Banca sí tiene veredicto: el día 4 lo muestra.
      expect(uno("ejercicios-dia-titular")!.textContent).toBe("1 de 1 en progresión");
      desmontar();

      montar(panel({ ejerciciosEnRutina: [linea("d1", "curl", 1), linea("d1", "muerto", 2)] }));
      expect(uno("ejercicios-dia-titular")).toBeNull();
      expect(uno("ejercicios-dia-frase")!.textContent).toBe("Todavía no hay sesiones en más de una semana para decir si sube o baja.");
      expect(uno("ejercicios-dia-nota")!.textContent).not.toContain(NOTA_REGLA_PROGRESO);
    });

    it("orden: «Más cambió» por defecto, «A–Z» y «Más carga» sin mezclar kilos con segundos", () => {
      montar(panel());
      const orden = uno("ejercicios-dia-orden")!;
      expect(orden.getAttribute("role")).toBe("tablist");
      expect(orden.getAttribute("aria-label")).toBe("Orden");
      expect([...orden.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-selected")])).toEqual([
        ["Más cambió", "true"],
        ["A–Z", "false"],
        ["Más carga", "false"],
      ]);
      // Con veredicto por porcentaje sin signo; después los que solo tienen primera y última; al final una o ninguna.
      expect(nombresALaVista()).toEqual(["Press militar", "Press de banca", "Fondos", "Plancha", "Curl de bíceps", "Peso muerto", "Remo"]);

      tocar(uno("ejercicios-dia-orden-nombre"));
      expect(uno("ejercicios-dia-orden-nombre")!.getAttribute("aria-selected")).toBe("true");
      expect(nombresALaVista()).toEqual(["Curl de bíceps", "Fondos", "Peso muerto", "Plancha", "Press de banca", "Press militar", "Remo"]);

      tocar(uno("ejercicios-dia-orden-carga"));
      // Los 60 s de la plancha no le ganan a nadie con kilos; sin sesiones, al final.
      expect(nombresALaVista()).toEqual(["Peso muerto", "Press de banca", "Press militar", "Fondos", "Curl de bíceps", "Plancha", "Remo"]);
    });

    it("escala: «Misma escala» por defecto; con «Escala propia» cada gráfico usa su rango y la nota lo dice", () => {
      montar(panel());
      const trazo = (id: string) => mini(id).querySelector(".s-mini__linea")!.getAttribute("d");
      expect(uno("ejercicios-dia-escala")!.getAttribute("aria-label")).toBe("Escala");
      expect(uno("ejercicios-dia-lista")!.dataset.escala).toBe("misma");
      expect(uno("ejercicios-dia-nota")!.textContent).toContain(NOTA_ESCALA.misma);
      const enComun = trazo("banca");

      tocar(uno("ejercicios-dia-escala-propia"));
      expect(uno("ejercicios-dia-escala-propia")!.getAttribute("aria-selected")).toBe("true");
      expect(uno("ejercicios-dia-lista")!.dataset.escala).toBe("propia");
      expect(uno("ejercicios-dia-nota")!.textContent).toContain(NOTA_ESCALA.propia);
      expect(uno("ejercicios-dia-nota")!.textContent).not.toContain(NOTA_ESCALA.misma);
      expect(trazo("banca")).not.toBe(enComun);

      tocar(uno("ejercicios-dia-escala-misma"));
      expect(trazo("banca")).toBe(enComun);
    });

    it("la sesión que se lee en un gráfico se lee en todos los que la tuvieron; los demás quedan en su última", () => {
      montar(panel());
      const pista = () => uno("mini-pista", mini("banca"))!;
      act(() => pista().focus());
      tecla(pista(), "ArrowLeft"); // s42 · 14 dic
      expect([valor("banca"), cuando("banca")]).toEqual(["90 kg × 5", "14 dic"]);
      expect([valor("militar"), cuando("militar")]).toEqual(["40 kg × 5", "14 dic"]);
      expect([valor("fondos"), cuando("fondos")]).toEqual(["20 kg × 5", "14 dic"]);
      // Curl no tuvo sesión ese día (sesiones salteadas): conserva sus propias fechas.
      expect([valor("curl"), cuando("curl")]).toEqual(["14,5 kg × 10", "4 nov · última"]);
      expect(cuando("muerto")).toBe("2 nov · única sesión");

      tecla(pista(), "Escape");
      expect(cuando("banca")).toBe("21 dic · última");
      expect(cuando("militar")).toBe("21 dic · última");
    });

    it("un ejercicio que el catálogo registra sin kilos se lee en repeticiones y no se mezcla al ordenar por carga", () => {
      montar(panel());
      elegirDia("Día 4");
      expect(valor("colgado")).toBe("12 reps");
      expect(uno("mini-cambio", mini("colgado"))!.textContent).toBe("+4 reps");
      tocar(uno("ejercicios-dia-orden-carga"));
      expect(nombresALaVista()).toEqual(["Press de banca", "Elevaciones colgado"]);
      expect(caja.innerHTML).not.toMatch(/NaN|Infinity/);
    });
  });

  describe("día de 12 ejercicios o más", () => {
    const largo = (n: number) => {
      const ids = Array.from({ length: n }, (_, i) => `e${String(i + 1).padStart(2, "0")}`);
      return {
        ejerciciosEnRutina: ids.map((id, i) => linea("d1", id, i + 1)),
        ejerciciosCatalogo: ids.map((id) => ({ id, nombre: `Ejercicio ${id}`, bloque_num: 1, tipo_registro: "Peso y reps" }) as unknown as Ejercicio),
        cargasServidor: cargas({ ejercicios: ids.map((id, i) => ejercicio(id, semanales([50 + i, 50 + i]))), destacados: [] }),
      };
    };

    it("muestra 9 y un botón que dice cuántos hay; al abrir, todos, y se puede volver", () => {
      montar(panel(largo(13)));
      expect(todos("mini-grafico")).toHaveLength(9);
      const mas = () => uno("ejercicios-dia-ver-mas") as HTMLButtonElement;
      expect(mas().textContent).toBe("Ver los 13 ejercicios");
      expect(mas().getAttribute("aria-expanded")).toBe("false");

      tocar(mas());
      expect(todos("mini-grafico")).toHaveLength(13);
      expect(mas().textContent).toBe("Ver menos");
      expect(mas().getAttribute("aria-expanded")).toBe("true");

      tocar(mas());
      expect(todos("mini-grafico")).toHaveLength(9);
    });

    it("con 12 ya recorta; con 11 se ven todos y no hay botón", () => {
      montar(panel(largo(12)));
      expect(todos("mini-grafico")).toHaveLength(9);
      expect(uno("ejercicios-dia-ver-mas")!.textContent).toBe("Ver los 12 ejercicios");
      desmontar();

      montar(panel(largo(11)));
      expect(todos("mini-grafico")).toHaveLength(11);
      expect(uno("ejercicios-dia-ver-mas")).toBeNull();
    });
  });

  describe("destacados", () => {
    const chip = () => uno("ejercicios-dia-solo-destacados") as HTMLButtonElement;
    const cuenta = () => chip().querySelector(".s-chip__n")!.textContent;

    it("la estrella de cada ejercicio dice si está destacado; el filtro cuenta los del día", () => {
      montar(panel());
      expect(uno("mini-destacar", mini("militar"))!.getAttribute("aria-pressed")).toBe("true");
      expect(uno("mini-destacar", mini("banca"))!.getAttribute("aria-pressed")).toBe("false");
      expect(chip().getAttribute("aria-pressed")).toBe("false");
      expect(chip().textContent).toContain("Solo destacados");
      expect(cuenta()).toBe("1");

      tocar(chip());
      expect(chip().getAttribute("aria-pressed")).toBe("true");
      expect(nombresALaVista()).toEqual(["Press militar"]);
      tocar(chip());
      expect(nombresALaVista()).toHaveLength(7);
    });

    it("filtro con cero destacados: vacío que explica cómo destacar y deja volver a todos", () => {
      montar(panel({ cargasServidor: cargas({ destacados: [] }) }));
      tocar(chip());
      const vacio = uno("ejercicios-dia-sin-destacados")!;
      expect(vacio.textContent).toContain("No destacaste ningún ejercicio de este día.");
      expect(uno("ejercicios-dia-lista")).toBeNull();
      // El orden y la escala siguen a la vista; el filtro sigue marcado.
      expect(uno("ejercicios-dia-orden")).not.toBeNull();
      expect(chip().getAttribute("aria-pressed")).toBe("true");

      tocar(uno("ejercicios-dia-ver-todos"));
      expect(chip().getAttribute("aria-pressed")).toBe("false");
      expect(nombresALaVista()).toHaveLength(7);
    });

    it("un ejercicio destacado en otro día no cuenta en este", () => {
      montar(panel({ cargasServidor: cargas({ destacados: ["colgado"] }) }));
      expect(cuenta()).toBe("0");
      elegirDia("Día 4");
      expect(cuenta()).toBe("1");
    });

    it("en vivo guarda por `ejercicio_id`: mientras guarda el botón queda ocupado y un segundo toque no repite el pedido", async () => {
      let resolver!: (ok: boolean) => void;
      const guardar = vi.fn(() => new Promise<boolean>((r) => (resolver = r)));
      montar(panel({ onDestacar: guardar }));
      const estrella = () => uno("mini-destacar", mini("banca")) as HTMLButtonElement;

      tocar(estrella());
      expect(guardar).toHaveBeenCalledTimes(1);
      expect(guardar).toHaveBeenCalledWith("banca", true);
      expect(estrella().disabled).toBe(true);
      expect(estrella().getAttribute("aria-busy")).toBe("true");
      // Los demás siguen disponibles.
      expect((uno("mini-destacar", mini("militar")) as HTMLButtonElement).disabled).toBe(false);
      tocar(estrella());
      expect(guardar).toHaveBeenCalledTimes(1);

      resolver(true);
      await flush();
      expect(estrella().disabled).toBe(false);
      expect(estrella().hasAttribute("aria-busy")).toBe(false);
      expect(avisos.error).not.toHaveBeenCalled();
    });

    it("si la base lo rechaza avisa con voz «No pudimos…» y el botón vuelve a estar disponible", async () => {
      const guardar = vi.fn(async () => false);
      montar(panel({ onDestacar: guardar }));
      tocar(uno("mini-destacar", mini("militar")));
      expect(guardar).toHaveBeenCalledWith("militar", false);
      await flush();
      expect(avisos.error).toHaveBeenCalledTimes(1);
      expect(avisos.error).toHaveBeenCalledWith("No pudimos guardar el ejercicio destacado. Intentá de nuevo.");
      expect((uno("mini-destacar", mini("militar")) as HTMLButtonElement).disabled).toBe(false);
    });

    it("sin conexión no se puede destacar (no se encola): las estrellas quedan deshabilitadas con su motivo", () => {
      const guardar = vi.fn(async () => true);
      montar(panel({ onDestacar: guardar, sinConexion: true }));
      const estrellas = todos("mini-destacar") as HTMLButtonElement[];
      expect(estrellas).toHaveLength(7);
      expect(estrellas.every((b) => b.disabled && b.title === "Sin conexión")).toBe(true);
      tocar(estrellas[0]!);
      expect(guardar).not.toHaveBeenCalled();
    });
  });

  describe("sin base en vivo (demo)", () => {
    const serie = (id: string, ejercicioId: string, peso: number, reps: number, extra: Record<string, unknown> = {}) => ({
      id,
      ejercicio_id: ejercicioId,
      ejercicioNombre: NOMBRES[ejercicioId] ?? ejercicioId,
      peso_kg: peso,
      reps_hechas: reps,
      completada: true,
      ...extra,
    });
    const historial = [0, 7, 14, 21].map((n, i) => ({
      sesion: { id: `h${n}`, fecha: dia(n) },
      series: [serie(`h${n}-a`, "banca", 80 + i * 5, 5), serie(`h${n}-b`, "banca", 60, 5), serie(`h${n}-c`, "militar", 40, 6)],
    })) as unknown as HistoricalLoadEntry[];

    it("arma lo mismo con el historial que ya tiene la ficha, sin pedir nada", () => {
      const guardar = vi.fn(async () => true);
      montar(panel({ enVivo: false, estado: undefined, cargasServidor: undefined, historialCargas: historial, onDestacar: guardar }));
      expect(uno("ejercicios-dia-cargando")).toBeNull();
      expect(uno("ejercicios-dia-error")).toBeNull();
      expect(valor("banca")).toBe("95 kg × 5");
      expect(cuando("banca")).toBe("23 nov · última");
      expect(valor("militar")).toBe("40 kg × 6");
      expect(uno("ejercicios-dia-titular")!.textContent).toBe("1 de 2 en progresión");

      // Destacar vive en la vista: no hay base donde guardarlo.
      const estrella = () => uno("mini-destacar", mini("banca")) as HTMLButtonElement;
      expect(estrella().getAttribute("aria-pressed")).toBe("false");
      tocar(estrella());
      expect(estrella().getAttribute("aria-pressed")).toBe("true");
      expect(uno("ejercicios-dia-solo-destacados")!.querySelector(".s-chip__n")!.textContent).toBe("1");
      tocar(estrella());
      expect(estrella().getAttribute("aria-pressed")).toBe("false");
      expect(guardar).not.toHaveBeenCalled();
    });

    it("sin rutina activa: vacío", () => {
      montar(panel({ enVivo: false, estado: undefined, cargasServidor: undefined, rutinaActiva: null, historialCargas: historial }));
      expect(uno("ejercicios-dia-sin-rutina")).not.toBeNull();
    });
  });
});

/* ───────── C · La hoja ───────── */

describe("C · Hoja 27 · ficha-ejercicios", () => {
  const entrada = fs.readFileSync(path.resolve(process.cwd(), "src/app/(coach)/studio/studio-v3.css"), "utf8");
  const hoja = fs.readFileSync(path.resolve(process.cwd(), "src/app/(coach)/studio/v3/27-ficha-ejercicios.css"), "utf8");

  it("está importada, antes de la de movimiento reducido", () => {
    const lugar = entrada.indexOf('@import "./v3/27-ficha-ejercicios.css";');
    expect(lugar).toBeGreaterThan(-1);
    expect(lugar).toBeLessThan(entrada.indexOf('@import "./v3/09-movimiento-reducido.css";'));
    expect(leerCssStudioV3()).toContain(".s-mini__pista");
  });

  it("la baja no usa el rojo: ningún token de error, peligro ni dolor en la hoja", () => {
    expect(hoja).not.toMatch(/--s-(error|danger|peligro|dolor|rojo)/);
    expect(hoja).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(red|white|black)\b/);
  });

  it("la zona de lectura deja pasar el gesto vertical y, con el dedo, no baja de 44 px", () => {
    expect(hoja).toMatch(/\.s-mini__pista\s*\{[^}]*touch-action:\s*pan-y/);
    expect(hoja).toMatch(/@media \(pointer: coarse\)\s*\{[^}]*\.s-mini__plano\s*\{[^}]*min-height:\s*44px/);
  });

  it("sin animaciones propias: nada que sumar a la hoja de movimiento reducido", () => {
    expect(hoja).not.toMatch(/transition|animation|@keyframes|:active/);
  });
});
