// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «Ficha · personalizar paneles», lo que necesita un DOM de verdad o las hojas:
 *  A. los tres primitivos del encabezado de un panel (`ui/panel-controles.tsx`);
 *  B. las hojas: tamaño con el dedo, panel levantado con su par de movimiento reducido, ancho en una columna;
 *  C. foco y arrastre con React sobre jsdom (el panel se vuelve a montar al cambiar de bloque);
 *  D. la ficha entera con React sobre jsdom: la grilla por tramos, sin volver a montar lo que no se movió.
 */

// Red falsa para la ficha entera (D): nada responde con datos.
const red = vi.hoisted(() => {
  const builder = () => {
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
  };
  const cliente = {
    from: () => builder(),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
// Sin sesión: el orden de los paneles sale de la caché local y no se lee ni se guarda en la base.
vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => null),
}));

import { fuenteFicha } from "@/__tests__/helpers/fuente-ficha";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";
import { DIR_V3, leerCssStudioV3, partesCssStudioV3, reglasCss, tokensStudioV3 } from "@/__tests__/helpers/studio-v3-css";
import { loteDe, medirArchivo } from "@/__tests__/helpers/studio-v3-deuda";
import { IslaCardShell } from "@/components/coach/student-detail/islas";
import { LienzoFichaContexto } from "@/components/coach/student-detail/lienzo-ficha-contexto";
import { NOMBRE_PANEL, PANELES_FICHA, useCanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import { PanelAncho, PanelAsa, PanelQuitar } from "@/components/ui/panel-controles";
import { storageEnMemoria } from "./helpers/storage-en-memoria";

const leer = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const sinComentarios = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("A · Primitivos del encabezado de un panel (ui/panel-controles)", () => {
  const boton = (html: string) => html.match(/<button[^>]*>/)![0];

  it("son botones de ícono chicos, de tipo `button`, con el nombre accesible que les pasa la pantalla", () => {
    for (const html of [
      renderToStaticMarkup(<PanelAsa aria-label="Arrastrar panel Rutina" />),
      renderToStaticMarkup(<PanelAncho aria-label="Panel Rutina a lo ancho" entero={false} />),
      renderToStaticMarkup(<PanelQuitar aria-label="Quitar panel Rutina de la ficha" />),
    ]) {
      expect(html.match(/<button/g)).toHaveLength(1);
      expect(boton(html)).toContain('type="button"');
      expect(boton(html)).toMatch(/class="s-icon-btn s-icon-btn--sm[ "]/);
      expect(boton(html)).toMatch(/aria-label="[^"]*Rutina[^"]*"/);
      // El ícono es decorativo: el nombre lo da el botón.
      expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
      expect(html).not.toMatch(/style=|<span/);
    }
  });

  it("el asa es un conmutador solo cuando alguien le dice si el panel está levantado", () => {
    expect(boton(renderToStaticMarkup(<PanelAsa aria-label="Arrastrar panel Rutina" />))).not.toContain("aria-pressed");
    expect(boton(renderToStaticMarkup(<PanelAsa aria-label="Arrastrar panel Rutina" levantado={false} />))).toContain('aria-pressed="false"');
    expect(boton(renderToStaticMarkup(<PanelAsa aria-label="Arrastrar panel Rutina" levantado />))).toContain('aria-pressed="true"');
    expect(boton(renderToStaticMarkup(<PanelAsa aria-label="Arrastrar panel Rutina" />))).toContain("s-isla-asa");
  });

  it("el ancho dice su estado con `aria-pressed` y conserva el nombre", () => {
    const medio = boton(renderToStaticMarkup(<PanelAncho aria-label="Panel Rutina a lo ancho" entero={false} />));
    const entero = boton(renderToStaticMarkup(<PanelAncho aria-label="Panel Rutina a lo ancho" entero />));
    expect(medio).toContain('aria-pressed="false"');
    expect(entero).toContain('aria-pressed="true"');
    expect(medio).toContain("s-isla-ancho");
    expect(medio.replace('aria-pressed="false"', "")).toBe(entero.replace('aria-pressed="true"', ""));
  });

  it("pasan `ref`, `id`, `data-testid` y los manejadores al botón", () => {
    const ref = React.createRef<HTMLButtonElement>();
    const caja = document.createElement("div");
    document.body.appendChild(caja);
    const raiz = createRoot(caja);
    const alTocar = vi.fn();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => raiz.render(<PanelQuitar ref={ref} id="quitar-x" data-testid="quitar-x" aria-label="Quitar panel X de la ficha" onClick={alTocar} />));
    expect(ref.current).toBe(caja.querySelector("#quitar-x"));
    act(() => ref.current!.click());
    expect(alTocar).toHaveBeenCalledTimes(1);
    act(() => raiz.unmount());
    caja.remove();
    vi.unstubAllGlobals();
  });

  it("están en la galería y en el sistema de diseño, y nacen sin deuda visual", () => {
    const galeria = leer("src/app/dev/galeria/muestra-piezas.tsx");
    const doc = leer("docs/DESIGN_SYSTEM.md");
    for (const pieza of ["PanelAsa", "PanelAncho", "PanelQuitar"]) {
      expect(galeria, pieza).toContain(`<${pieza} `);
      expect(doc, pieza).toContain(`\`${pieza}\``);
    }
    expect(doc).toContain("`src/components/ui/panel-controles.tsx`");
    expect(loteDe("src/components/ui/panel-controles.tsx")).toBe("L01");
    expect(medirArchivo("src/components/ui/panel-controles.tsx")).toEqual({});
  });
});

describe("B · Hojas: tamaño con el dedo, panel levantado y ancho en una columna", () => {
  const hoja15 = leer("src/app/(coach)/studio/v3/15-ficha-alumno.css");
  const hoja09 = leer("src/app/(coach)/studio/v3/09-movimiento-reducido.css");
  const bloque = sinComentarios(
    hoja15.slice(hoja15.indexOf("/* ───────── Personalizar paneles: asa, ancho y panel levantado"), hoja15.indexOf("/* ───────── Ir a un panel desde otro")),
  );
  const reglas15 = reglasCss(hoja15);
  const LEVANTADO = '.theme-studio[data-v3] .s-card[id^="isla-"][data-arrastrando="true"]';

  it("el bloque existe, vive en 15-ficha-alumno.css y no hay hoja nueva", () => {
    expect(bloque.length).toBeGreaterThan(200);
    const conControles = fs.readdirSync(DIR_V3).filter((f) => /\.s-isla-(?:asa|ancho)\b/.test(fs.readFileSync(path.join(DIR_V3, f), "utf8")));
    expect(conControles).toEqual(["15-ficha-alumno.css"]);
    const partes = partesCssStudioV3().map((p) => path.basename(p));
    expect(partes).toContain("15-ficha-alumno.css");
    expect(partes.indexOf("15-ficha-alumno.css")).toBeLessThan(partes.indexOf("09-movimiento-reducido.css"));
    expect(partes.at(-1)).toBe("09-movimiento-reducido.css");
  });

  it("las clases del primitivo (`s-isla-asa`, `s-isla-ancho`) tienen regla, y no se pisan con el panel lateral (`s-panel`)", () => {
    const usadas = [...new Set(leer("src/components/ui/panel-controles.tsx").match(/s-[a-z][\w-]*/g) ?? [])].sort();
    expect(usadas).toEqual(["s-ic", "s-ic-16", "s-ic-20", "s-isla-ancho", "s-isla-asa"]);
    const css = sinComentarios(leerCssStudioV3());
    for (const clase of usadas) expect(css, clase).toMatch(new RegExp(`\\.${clase}(?![\\w-])`));
    expect(bloque).not.toMatch(/\.s-panel\b/);
  });

  it("con el dedo miden 48 px sobre la caja del botón: el tamaño es el del botón de ícono, sin pseudo-elemento que agrande el área", () => {
    const css = leerCssStudioV3();
    const chico = reglasCss(css).find((r) => r.selectores.includes(".theme-studio[data-v3] .s-icon-btn--sm"));
    expect(chico?.cuerpo).toMatch(/width:\s*var\(--s-h-sm\)/);
    expect(chico?.cuerpo).toMatch(/height:\s*var\(--s-h-sm\)/);
    // El token vale 32 px con mouse y 48 px con puntero grueso.
    expect(tokensStudioV3(css, "dia")["--s-h-sm"]).toBe("32px");
    expect(sinComentarios(css)).toMatch(/@media \(pointer: coarse\) \{[^}]*\{[^}]*--s-h-sm:\s*48px/);
    // Las reglas propias no tocan el tamaño, no posicionan el control fuera del flujo ni le agregan pseudo-elementos.
    const propias = reglas15.filter((r) => r.selectores.some((s) => /\.s-isla-(?:asa|ancho)\b/.test(s)));
    expect(propias.length).toBeGreaterThanOrEqual(4);
    for (const r of propias) {
      expect(r.cuerpo, r.selectores.join()).not.toMatch(/(?<![\w-])(?:(?:min-|max-)?(?:width|height)|position|inset|top|left|right|bottom|padding|margin)\s*:/);
      expect(r.selectores.join(), r.selectores.join()).not.toMatch(/::?(?:before|after)/);
    }
  });

  it("donde hay una sola columna (bajo 960 px, el celular incluido) el ancho no se ofrece", () => {
    const oculta = reglas15.find((r) => r.selectores.includes(".theme-studio[data-v3] .s-isla-ancho") && /display:\s*none/.test(r.cuerpo));
    expect(oculta?.contexto).toEqual(["@media (max-width: 959px)"]);
    // El mismo corte que usa la grilla para pasar a dos columnas, y el que mira el teclado.
    expect(fuenteFicha()).toContain("min-[960px]:grid-cols-12");
    expect(fuenteFicha()).toContain('const DOS_COLUMNAS = "(min-width: 960px)";');
  });

  it("el panel levantado sube con `transform` solo, sin escala ni giro, y su transición es solo de `transform`", () => {
    const levantado = reglas15.find((r) => r.selectores.includes(LEVANTADO));
    expect(levantado?.cuerpo).toMatch(/transform:\s*translateY\(-4px\)/);
    expect(levantado?.cuerpo).not.toMatch(/scale|rotate/);
    expect(levantado?.cuerpo).toMatch(/border-color:\s*var\(--s-fg\)/);
    const transiciones = [...bloque.matchAll(/transition(?:-property)?\s*:\s*([^;}]+)/g)].map((m) => m[1]!.trim());
    expect(transiciones).toEqual(["transform var(--s-mo-espacial-rapido)"]);
    expect(bloque).not.toMatch(/animation|@keyframes/);
  });

  it("con «reducir movimiento» no sube: su par está en 09, con el mismo selector letra por letra", () => {
    const reducidas = reglasCss(hoja09);
    const par = reducidas.find((r) => r.selectores.includes(LEVANTADO));
    expect(par?.cuerpo).toMatch(/transform:\s*none/);
    expect(par?.contexto).toEqual(["@media (prefers-reduced-motion: reduce)"]);
    // Todo `prefers-reduced-motion` vive en 09.
    expect(hoja15).not.toContain("prefers-reduced-motion");
  });

  it("el bloque respeta las reglas de la hoja: ámbito, tokens, radios de la escala, sin `!important`, sin grilla densa ni filas fijas", () => {
    for (const m of bloque.matchAll(/(?:^|\})\s*([^{}@]+)\{/g)) {
      for (const selector of m[1]!.split(",")) expect(selector.trim()).toMatch(/^\.theme-studio\[data-v3\] /);
    }
    expect(bloque).not.toContain("!important");
    expect(bloque).not.toMatch(/grid-auto-flow|dense|grid-auto-rows|grid-row|grid-template-rows/);
    expect(bloque).not.toMatch(/border-radius\s*:\s*(?!var\(--s-r-)/);
    expect(bloque).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\b(?:white|black)\b/);
    expect(bloque).not.toMatch(/z-index\s*:\s*-?\d/);
    expect(bloque).not.toMatch(/(?<![\w.-])\d*\.?\d+m?s\b/);
    // Y la ficha no posiciona paneles a mano: ni filas, ni altos, ni orden distinto al del DOM.
    expect(fuenteFicha()).not.toMatch(/grid-auto-flow|grid-flow-dense|gridRow|gridAutoRows|row-span-|\border-(?:first|last|\d)/);
  });

  it("el encabezado del panel no escribe controles a mano: ni la isla ni la ficha tienen deuda visual", () => {
    expect(medirArchivo("src/components/coach/student-detail/islas/isla-card-shell.tsx")).toEqual({});
    expect(medirArchivo("src/components/coach/student-detail.tsx")).toEqual({});
    const isla = leer("src/components/coach/student-detail/islas/isla-card-shell.tsx");
    expect(isla).toContain('from "@/components/ui/panel-controles"');
    expect(isla).not.toMatch(/<button\b/);
  });
});

/* ───────── C · Foco y arrastre, con React sobre jsdom ───────── */

// Los seis paneles de la grilla de cuando se escribió este spec. Si otra pieza suma uno, en C y en D arranca
// quitado (como si el coach lo hubiera ocultado), para que no cambie lo que se prueba de estos seis.
const DE_HOY = ["routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"];
const AJENOS = PANELES_FICHA.filter((id) => id !== "timeline" && !DE_HOY.includes(id));
/** Deja en la caché local (la de quien mira, o «default» sin sesión) los paneles ajenos como quitados. */
function quitarAjenos(duenio: string) {
  vi.stubGlobal("localStorage", storageEnMemoria());
  localStorage.clear();
  if (AJENOS.length === 0) return;
  const visible = Object.fromEntries(AJENOS.map((id) => [id, false]));
  localStorage.setItem(`gozster_canvas_layout_v2_${duenio}`, JSON.stringify({ version: 3, leftColumn: [], rightColumn: [], visible }));
}

let raiz: Root | null = null;
let caja: HTMLDivElement;
const cuadros: FrameRequestCallback[] = [];

/** La grilla de la ficha con paneles de verdad (encabezado real, cuerpo de relleno) y el lienzo real. */
function Banco() {
  const canvas = useCanvasFicha("coach-banco");
  const panel = (id: string) => (
    <IslaCardShell key={id} id={id} title={NOMBRE_PANEL[id] ?? id} {...canvas.propsIsla(id)}>
      <p>cuerpo</p>
    </IslaCardShell>
  );
  return (
    <LienzoFichaContexto.Provider value={canvas.lienzo}>
      <button type="button" data-testid="personalizar" onClick={() => canvas.setIsPersonalizing(!canvas.isPersonalizing)}>
        personalizar
      </button>
      <button type="button" data-testid="ocultar-sesiones" onClick={() => canvas.toggleIslandVisibility("timeline")}>
        ocultar sesiones
      </button>
      <button type="button" id="paneles-listo">
        listo
      </button>
      <p data-testid="anuncio">{canvas.liveAnnouncement}</p>
      {PANELES_FICHA.filter((id) => canvas.visibleIslands[id] === false).map((id) => (
        <button key={id} type="button" id={`agregar-panel-${id}`} onClick={() => canvas.agregarPanel(id)}>
          agregar {id}
        </button>
      ))}
      <div data-testid="grilla" onDragEnd={canvas.handleDragEnd}>
        {canvas.tramos.map((tramo, i) =>
          tramo.tipo === "entero" ? (
            <div key={`entero-${tramo.id}`} data-tramo="entero">
              {panel(tramo.id)}
            </div>
          ) : (
            <React.Fragment key={`bloque-${i}`}>
              <div data-tramo="izquierda">{tramo.left.map(panel)}</div>
              <div data-tramo="derecha">{tramo.right.map(panel)}</div>
            </React.Fragment>
          ),
        )}
      </div>
    </LienzoFichaContexto.Provider>
  );
}

const uno = (testId: string) => caja.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const porId = (id: string) => document.getElementById(id);
const asa = (id: string) => porId(`isla-${id}-asa`) as HTMLButtonElement;
const ancho = (id: string) => porId(`isla-${id}-ancho`) as HTMLButtonElement;
const tarjeta = (id: string) => porId(`isla-${id}`) as HTMLDivElement;
const tocar = (el: Element | null) => {
  if (!el) throw new Error("no está el control");
  act(() => (el as HTMLElement).click());
};
const tecla = (el: Element, key: string, shiftKey = false) => {
  const evento = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  act(() => el.dispatchEvent(evento));
  return evento;
};
/** Corre lo que quedó para el próximo cuadro (`requestAnimationFrame`): ahí vuelve el foco. */
const correrCuadros = () => act(() => cuadros.splice(0).forEach((cb) => cb(0)));
/** Los paneles en el orden del DOM. */
const orden = () => [...uno("grilla")!.querySelectorAll<HTMLElement>(".s-card")].map((t) => t.id.replace("isla-", ""));
const arrastre = (tipo: string, el: Element) => {
  const evento = new Event(tipo, { bubbles: true, cancelable: true });
  const datos: Record<string, string> = {};
  Object.defineProperty(evento, "dataTransfer", {
    value: { setData: (k: string, v: string) => void (datos[k] = v), getData: (k: string) => datos[k] ?? "", effectAllowed: "", dropEffect: "" },
  });
  act(() => el.dispatchEvent(evento));
};

describe("C · Foco y arrastre en la ficha (jsdom)", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    cuadros.length = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => cuadros.push(cb));
    // Ventana de escritorio: hay dos columnas, el ancho aplica.
    window.matchMedia = ((consulta: string) => ({ matches: consulta === "(min-width: 960px)" })) as unknown as typeof window.matchMedia;
    quitarAjenos("coach-banco");
    caja = document.createElement("div");
    document.body.appendChild(caja);
    raiz = createRoot(caja);
    act(() => raiz!.render(<Banco />));
    tocar(uno("personalizar"));
  });

  afterEach(() => {
    act(() => raiz?.unmount());
    raiz = null;
    caja.remove();
    vi.unstubAllGlobals();
  });

  it("los controles de cada panel van en el orden del tabulador: asa, plegar, ancho y quitar, todos dentro del encabezado", () => {
    const controles = [...tarjeta("metricas_1rm").querySelectorAll("button")].map((b) => b.id || b.getAttribute("data-testid"));
    expect(controles).toEqual(["isla-metricas_1rm-asa", "collapse-btn-metricas_1rm", "isla-metricas_1rm-ancho", "isla-metricas_1rm-quitar"]);
    for (const boton of tarjeta("metricas_1rm").querySelectorAll("button")) {
      expect(boton.closest(".s-isla-cab"), boton.id).not.toBeNull();
      expect(boton.tabIndex).toBe(0);
    }
  });

  it("al cambiar de columna con la flecha el panel se vuelve a montar y el foco vuelve a su asa", () => {
    const antes = asa("metricas_1rm");
    antes.focus();
    const evento = tecla(antes, "ArrowRight");
    expect(evento.defaultPrevented).toBe(true);
    expect(tarjeta("metricas_1rm").parentElement?.getAttribute("data-tramo")).toBe("derecha");
    // El asa es otro nodo: el de antes ya no está en el documento.
    expect(asa("metricas_1rm")).not.toBe(antes);
    expect(document.activeElement).not.toBe(asa("metricas_1rm"));
    correrCuadros();
    expect(document.activeElement).toBe(asa("metricas_1rm"));
  });

  it("al subir y bajar con las flechas el foco sigue en el asa del panel que se movió", () => {
    asa("salud_anamnesis").focus();
    tecla(asa("salud_anamnesis"), "ArrowUp");
    correrCuadros();
    expect(orden().indexOf("salud_anamnesis")).toBeLessThan(orden().indexOf("puesta_a_punto"));
    expect(document.activeElement).toBe(asa("salud_anamnesis"));
    tecla(asa("salud_anamnesis"), "ArrowDown");
    correrCuadros();
    expect(document.activeElement).toBe(asa("salud_anamnesis"));
  });

  it("Mayús con flecha desde el asa cambia el ancho y el foco vuelve al asa", () => {
    asa("administracion").focus();
    const evento = tecla(asa("administracion"), "ArrowRight", true);
    expect(evento.defaultPrevented).toBe(true);
    expect(tarjeta("administracion").parentElement?.getAttribute("data-tramo")).toBe("entero");
    expect(ancho("administracion").getAttribute("aria-pressed")).toBe("true");
    correrCuadros();
    expect(document.activeElement).toBe(asa("administracion"));

    tecla(asa("administracion"), "ArrowLeft", true);
    correrCuadros();
    expect(tarjeta("administracion").parentElement?.getAttribute("data-tramo")).toBe("derecha");
    expect(document.activeElement).toBe(asa("administracion"));
  });

  it("con Enter o un clic en el botón de ancho el foco vuelve al botón de ancho, no al asa", () => {
    ancho("routine_workbench").focus();
    tocar(ancho("routine_workbench"));
    expect(orden()[0]).toBe("routine_workbench");
    expect(tarjeta("routine_workbench").parentElement?.getAttribute("data-tramo")).toBe("entero");
    correrCuadros();
    expect(document.activeElement).toBe(ancho("routine_workbench"));
    expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true");
  });

  it("si el foco no estaba en un control del panel (un clic con el mouse en otro navegador) no se lo lleva", () => {
    uno("personalizar")!.focus();
    act(() => ancho("routine_workbench").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    correrCuadros();
    expect(document.activeElement).toBe(uno("personalizar"));
  });

  it("al quitar un panel el foco pasa a su ficha de «Agregar», y al agregarlo vuelve a su asa", () => {
    const quitar = porId("isla-salud_anamnesis-quitar")!;
    quitar.focus();
    tocar(quitar);
    expect(tarjeta("salud_anamnesis")).toBeNull();
    correrCuadros();
    expect(document.activeElement).toBe(porId("agregar-panel-salud_anamnesis"));

    tocar(porId("agregar-panel-salud_anamnesis"));
    correrCuadros();
    expect(tarjeta("salud_anamnesis")).not.toBeNull();
    expect(document.activeElement).toBe(asa("salud_anamnesis"));
  });

  it("al agregar «Sesiones», que no tiene asa (vive en Registros), el foco no se pierde: pasa a «Listo»", () => {
    tocar(uno("ocultar-sesiones"));
    const ficha = porId("agregar-panel-timeline")!;
    ficha.focus();
    tocar(ficha);
    expect(porId("agregar-panel-timeline")).toBeNull();
    correrCuadros();
    expect(document.activeElement).toBe(porId("paneles-listo"));
  });

  it("Esc apoya el panel levantado también desde el asa de otro panel, donde se lo estaba por dejar", () => {
    tocar(asa("metricas_1rm"));
    asa("salud_anamnesis").focus();
    expect(tecla(asa("salud_anamnesis"), "Escape").defaultPrevented).toBe(true);
    expect(tarjeta("metricas_1rm").hasAttribute("data-arrastrando")).toBe(false);
    expect(uno("anuncio")!.textContent).toBe("Panel Cargas y 1RM apoyado en su lugar");
    expect(orden()).toEqual(["routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
  });

  it("Enter en el asa levanta el panel, Esc lo apoya, y las flechas no hacen desplazar la página", () => {
    asa("metricas_1rm").focus();
    tocar(asa("metricas_1rm")); // Enter y Espacio en un botón son un clic
    expect(asa("metricas_1rm").getAttribute("aria-pressed")).toBe("true");
    expect(tarjeta("metricas_1rm").getAttribute("data-arrastrando")).toBe("true");

    const esc = tecla(asa("metricas_1rm"), "Escape");
    expect(esc.defaultPrevented).toBe(true);
    expect(asa("metricas_1rm").getAttribute("aria-pressed")).toBe("false");
    expect(tarjeta("metricas_1rm").hasAttribute("data-arrastrando")).toBe(false);

    // Sin panel levantado, Esc no es de la ficha: no se cancela (puede cerrar otra cosa).
    expect(tecla(asa("metricas_1rm"), "Escape").defaultPrevented).toBe(false);
    // Una flecha que no mueve nada (el primero hacia arriba) tampoco se cancela.
    expect(tecla(asa("routine_workbench"), "ArrowUp").defaultPrevented).toBe(false);
    expect(tecla(asa("metricas_1rm"), "ArrowUp").defaultPrevented).toBe(true);
  });

  it("al arrastrar con el mouse el panel queda levantado, y al soltarlo sobre otro queda debajo de ese", () => {
    arrastre("dragstart", tarjeta("activity_feed"));
    expect(tarjeta("activity_feed").getAttribute("data-arrastrando")).toBe("true");
    expect(tarjeta("activity_feed").getAttribute("draggable")).toBe("true");

    arrastre("dragover", tarjeta("routine_workbench"));
    expect(uno("isla-drop-zone-routine_workbench")).not.toBeNull();

    arrastre("drop", tarjeta("routine_workbench"));
    expect(orden().slice(0, 3)).toEqual(["routine_workbench", "activity_feed", "metricas_1rm"]);
    expect(tarjeta("activity_feed").hasAttribute("data-arrastrando")).toBe(false);
    expect(uno("isla-drop-zone-routine_workbench")).toBeNull();
    expect(uno("anuncio")!.textContent).toBe("Panel Actividad quedó debajo de Rutina");
  });

  it("si el arrastre termina fuera de un panel, nada queda levantado ni marcado como destino", () => {
    const previo = orden();
    arrastre("dragstart", tarjeta("activity_feed"));
    arrastre("dragover", tarjeta("routine_workbench"));
    arrastre("dragend", tarjeta("activity_feed"));
    expect(tarjeta("activity_feed").hasAttribute("data-arrastrando")).toBe(false);
    expect(uno("isla-drop-zone-routine_workbench")).toBeNull();
    expect(orden()).toEqual(previo);
  });

  it("fuera de Personalizar los paneles no se arrastran ni muestran controles", () => {
    tocar(uno("personalizar"));
    expect(tarjeta("routine_workbench").getAttribute("draggable")).toBe("false");
    expect(asa("routine_workbench")).toBeNull();
    expect(ancho("routine_workbench")).toBeNull();
    expect(porId("isla-routine_workbench-quitar")).toBeNull();
  });
});

/* ───────── D · La ficha entera, con React sobre jsdom ───────── */

const alumnoD = {
  id: "alumno-paneles-jsdom",
  nombre_completo: "Alumno Paneles",
  email: "alumno.paneles@gozster.local",
  telefono: null,
  estado_membresia: "ACTIVA",
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
  profesor_asignado_id: "coach-paneles-jsdom",
  rol: "ALUMNO",
  fecha_baja: null,
} as unknown as Perfil;

const propsD: StudentDetailProps = {
  alumno: alumnoD,
  activeTab: "rutina_actual",
  onTabChange: vi.fn(),
  onBack: vi.fn(),
  rutinaActiva: null,
  historialPlanes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: vi.fn(),
  onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
  isOffline: false,
  onOpenChat: vi.fn(),
  currentUserId: null,
  currentUserRole: null,
};

describe("D · La ficha entera (jsdom): grilla por tramos con React de verdad", () => {
  const flush = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };
  /** Los hijos directos de la grilla, como `data-testid`. */
  const hijosDeLaGrilla = () => [...uno("student-detail-grid-columns")!.children].map((h) => h.getAttribute("data-testid"));
  /** Las tarjetas de la grilla, en el orden del DOM. */
  const ordenFicha = () =>
    [...uno("student-detail-grid-columns")!.querySelectorAll<HTMLElement>(":scope > div .s-card[id^='isla-']")]
      .filter((t) => t.parentElement?.hasAttribute("data-vt-cascada"))
      .map((t) => t.id.replace("isla-", ""));
  let errores: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    await precargarSupabaseDiferido();
  });

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    cuadros.length = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => cuadros.push(cb));
    window.matchMedia = ((consulta: string) => ({ matches: consulta === "(min-width: 960px)", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
    quitarAjenos("default");
    useCoachStudioStore.setState({ isLiveDatabase: false, fichaAlumno: {} });
    errores = vi.spyOn(console, "error").mockImplementation(() => {});
    caja = document.createElement("div");
    document.body.appendChild(caja);
    raiz = createRoot(caja);
    await act(async () => {
      raiz!.render(<StudentDetail {...propsD} />);
      await flush();
    });
    tocar(uno("btn-modo-canvas"));
  });

  afterEach(() => {
    act(() => raiz?.unmount());
    raiz = null;
    caja.remove();
    errores.mockRestore();
    vi.unstubAllGlobals();
  });

  /** React no avisó de claves repetidas ni de nada más al dibujar la grilla. */
  const sinAvisosDeReact = () => expect(errores.mock.calls.map((c) => String(c[0]))).toEqual([]);

  it("por defecto dibuja un bloque: columna izquierda y derecha, con los seis paneles y sus controles", () => {
    expect(hijosDeLaGrilla()).toEqual(["canvas-column-left", "canvas-column-right"]);
    expect(ordenFicha()).toEqual(["routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
    for (const id of ordenFicha()) {
      expect(asa(id), id).not.toBeNull();
      expect(ancho(id).getAttribute("aria-pressed"), id).toBe("false");
      expect(porId(`isla-${id}-quitar`), id).not.toBeNull();
    }
    sinAvisosDeReact();
  });

  it("al pasar un panel a lo ancho la grilla suma su fila, el foco vuelve al botón y lo que no se movió no se vuelve a montar", () => {
    const rutinaAntes = tarjeta("routine_workbench");
    const saludAntes = tarjeta("salud_anamnesis");
    ancho("metricas_1rm").focus();
    tocar(ancho("metricas_1rm"));

    expect(hijosDeLaGrilla()).toEqual(["canvas-column-left", "canvas-column-right", "canvas-row-metricas_1rm"]);
    expect(ordenFicha()).toEqual(["routine_workbench", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed", "metricas_1rm"]);
    expect(uno("canvas-row-metricas_1rm")!.className).toContain("min-[960px]:col-span-12");
    correrCuadros();
    expect(document.activeElement).toBe(ancho("metricas_1rm"));
    expect(ancho("metricas_1rm").getAttribute("aria-pressed")).toBe("true");
    // Los paneles que siguen en su bloque son los mismos nodos: no perdieron su estado.
    expect(tarjeta("routine_workbench")).toBe(rutinaAntes);
    expect(tarjeta("salud_anamnesis")).toBe(saludAntes);
    expect(uno("student-detail-live-announcer")!.textContent).toBe("Panel Cargas y 1RM a lo ancho: ocupa las dos columnas");

    // Y vuelve con Mayús y flecha izquierda desde el asa.
    asa("metricas_1rm").focus();
    tecla(asa("metricas_1rm"), "ArrowLeft", true);
    correrCuadros();
    expect(hijosDeLaGrilla()).toEqual(["canvas-column-left", "canvas-column-right"]);
    expect(document.activeElement).toBe(asa("metricas_1rm"));
    expect(tarjeta("routine_workbench")).toBe(rutinaAntes);
    sinAvisosDeReact();
  });

  it("con el primer panel a lo ancho y otro en el medio, el DOM queda en el orden en que se lee", () => {
    tocar(ancho("routine_workbench"));
    tocar(ancho("administracion"));
    expect(hijosDeLaGrilla()).toEqual([
      "canvas-row-routine_workbench",
      "canvas-column-left",
      "canvas-column-right",
      "canvas-row-administracion",
      "canvas-column-left-4",
      "canvas-column-right-4",
    ]);
    expect(ordenFicha()).toEqual(["routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
    // El orden del tabulador sigue al del DOM: las asas aparecen en el mismo orden.
    const asas = [...caja.querySelectorAll<HTMLElement>("[data-testid^='drag-handle-']")].map((a) => a.id);
    expect(asas).toEqual(ordenFicha().map((id) => `isla-${id}-asa`));
    // La columna izquierda del último bloque quedó vacía: guarda su lugar en dos columnas y se oculta en una.
    expect(uno("canvas-column-left-4")!.children).toHaveLength(0);
    expect(uno("canvas-column-left-4")!.className).toContain("max-[959px]:empty:hidden");
    sinAvisosDeReact();
  });

  it("quitar un panel lleva el foco a su ficha de «Agregar» (una ficha de verdad), y agregarlo lo devuelve con el foco en su asa", () => {
    const quitar = porId("isla-salud_anamnesis-quitar")!;
    quitar.focus();
    tocar(quitar);
    correrCuadros();
    const ficha = porId("agregar-panel-salud_anamnesis")!;
    expect(document.activeElement).toBe(ficha);
    expect(ficha.tagName).toBe("BUTTON");
    expect(ficha.className).toContain("s-chip--agregar");
    expect(ficha.closest("[data-testid='banner-modo-canvas']")).not.toBeNull();

    tocar(ficha);
    correrCuadros();
    expect(ordenFicha()).toContain("salud_anamnesis");
    expect(document.activeElement).toBe(asa("salud_anamnesis"));
    expect(porId("agregar-panel-salud_anamnesis")).toBeNull();
    sinAvisosDeReact();
  });

  it("levantar con el asa y dejar debajo de otro panel funciona en la ficha entera (el lienzo llega al encabezado por contexto)", () => {
    tocar(asa("activity_feed"));
    expect(asa("activity_feed").getAttribute("aria-pressed")).toBe("true");
    expect(tarjeta("activity_feed").getAttribute("data-arrastrando")).toBe("true");
    tocar(asa("routine_workbench"));
    expect(ordenFicha().slice(0, 3)).toEqual(["routine_workbench", "activity_feed", "metricas_1rm"]);
    expect(caja.querySelector("[data-arrastrando]")).toBeNull();
    sinAvisosDeReact();
  });
});

