// @vitest-environment jsdom
import fs from "node:fs";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { partesCssAthleteV7 } from "./helpers/athlete-v7-css";
import { AMBITO, partesCssStudioV3, reglasCss, type ReglaCss } from "./helpers/studio-v3-css";

/**
 * GOZS-1889 (auditoría GOZS-1882).
 * (a) «Guardar mis días» y «Aceptar y continuar» (`.a-btn`, athlete) y «Dar de alta» (`.s-btn`, Studio)
 *     deshabilitados: el texto cumple AA (≥ 4,5:1) con un par de tokens, de día y de noche, sin opacidad.
 * (b) Alta de alumno en el paso 1: solo el paso 1 se ve activo (el cobro sin monto no se resalta).
 */

const red = vi.hoisted(() => {
  const consulta: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit", "gte", "lte", "update", "insert", "upsert"]) consulta[m] = () => consulta;
  consulta.maybeSingle = async () => ({ data: null, error: null });
  consulta.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(res, rej);
  const cliente = {
    functions: { invoke: async () => ({ data: {}, error: null }) },
    rpc: async () => ({ data: {}, error: null }),
    from: () => consulta,
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  };
  return { cliente };
});

vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente, SUPABASE_URL: "http://localhost", SUPABASE_ANON_KEY: "x" }));
vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/services/clases-fijas-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/clases-fijas-service")>()),
  listarHorariosActivos: async () => [],
}));

import { InviteStudentModal } from "@/components/coach/invite-student-modal";

// ── (a) Contraste de los deshabilitados ─────────────────────────────────────────────────────────────

function luminancia(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contraste(a: string, b: string): number {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

/** Declaraciones `--token: #hex` del bloque cuyo selector es exactamente `selector`. */
function tokensDe(reglas: ReglaCss[], selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of reglas) {
    if (r.contexto.length || !r.selectores.includes(selector)) continue;
    for (const m of r.cuerpo.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g)) out.set(m[1]!, m[2]!);
  }
  return out;
}

/** Cascada de las reglas sin @media que aplican a un botón deshabilitado plano (sin aria-busy). */
function declaracionesFinales(reglas: ReglaCss[], aplica: (sel: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of reglas) {
    if (r.contexto.length || !r.selectores.some(aplica)) continue;
    for (const d of r.cuerpo.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) out.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
  return out;
}

const leer = (partes: string[]) => reglasCss(partes.map((p) => fs.readFileSync(p, "utf8")).join("\n"));
const token = (valor: string | undefined) => /^var\((--[\w-]+)\)$/.exec(valor ?? "")?.[1];

const CASOS = [
  {
    nombre: "athlete `.a-btn` («Guardar mis días», «Aceptar y continuar»)",
    reglas: () => leer(partesCssAthleteV7()),
    aplica: (s: string) =>
      s === '.theme-athlete[data-v7] .a-btn[disabled]' ||
      s === '.theme-athlete[data-v7] .a-btn[disabled]:not([aria-busy="true"])',
    prefijo: "--a-",
    dia: ".theme-athlete[data-v7] .theme-athlete",
    noche: ".dark .theme-athlete[data-v7] .theme-athlete",
  },
  {
    nombre: "Studio `.s-btn` («Dar de alta»)",
    reglas: () => leer(partesCssStudioV3()),
    aplica: (s: string) =>
      s === `${AMBITO} .s-btn[disabled]` ||
      s === `${AMBITO} .s-btn[disabled]:not([aria-busy="true"]):not(.s-btn--enlace)`,
    prefijo: "--s-",
    dia: AMBITO,
    noche: `.dark ${AMBITO}`,
  },
] as const;

describe("GOZS-1889 · deshabilitado legible", () => {
  for (const caso of CASOS) {
    describe(caso.nombre, () => {
      const reglas = caso.reglas();
      const final = declaracionesFinales(reglas, caso.aplica);

      it("no se apaga con opacidad: el color sale de un par de tokens", () => {
        expect(Number(final.get("opacity") ?? "1")).toBe(1);
        expect(token(final.get("color"))?.startsWith(caso.prefijo)).toBe(true);
        expect(token(final.get("background"))?.startsWith(caso.prefijo)).toBe(true);
      });

      for (const tema of ["dia", "noche"] as const) {
        it(`texto ≥ 4,5:1 de ${tema === "dia" ? "día" : "noche"}`, () => {
          const tokens = new Map([...tokensDe(reglas, caso.dia), ...(tema === "noche" ? tokensDe(reglas, caso.noche) : [])]);
          const fg = tokens.get(token(final.get("color"))!);
          const bg = tokens.get(token(final.get("background"))!);
          expect(fg, "color resuelto").toMatch(/^#/);
          expect(bg, "fondo resuelto").toMatch(/^#/);
          expect(contraste(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
        });
      }
    });
  }
});

// ── (b) Indicador de pasos del Alta ─────────────────────────────────────────────────────────────────

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;

const asentar = () => act(async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); });
const pasos = () => [...document.querySelectorAll<HTMLLIElement>('[data-testid="alta-pasos"] > li.s-paso')];
const activos = () => pasos().filter((li) => li.getAttribute("aria-current") === "step" || li.dataset.estado === "falta");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("prefers-reduced-motion"), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  vi.unstubAllGlobals();
});

async function abrirAlta() {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(<InviteStudentModal isOpen onClose={vi.fn()} onInvited={vi.fn(async () => {})} />));
  await asentar();
}

describe("GOZS-1889 · indicador de pasos del Alta", () => {
  it("en el paso 1 (formulario vacío, cobro sin monto) solo el paso 1 se ve activo", async () => {
    await abrirAlta();
    const lista = pasos();
    expect(lista.length).toBeGreaterThanOrEqual(3);
    expect(lista.map((li) => li.dataset.estado)).toEqual(["actual", ...lista.slice(1).map(() => "pendiente")]);
    expect(activos()).toEqual([lista[0]]);
  });

  it("al pasar a un paso posterior, el que quedó atrás sin completar sí avisa que falta", async () => {
    await abrirAlta();
    const ultimo = pasos().at(-1)!;
    await act(async () => {
      ultimo.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const lista = pasos();
    expect(lista.at(-1)!.getAttribute("aria-current")).toBe("step");
    expect(lista[0]!.dataset.estado).toBe("falta");
  });
});
