// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Métricas · «Lesiones y molestias»: la tarjeta con React de verdad sobre jsdom y una red falsa que anota
 * cada pedido.
 *  A. la matriz (tabla de verdad, columna «Otra», grado con alarma, radios controlados, un solo anuncio);
 *  B. datos de salud (sin cita textual, sin consentimiento, nada guardado fuera de la memoria);
 *  C. la rutina de la fila elegida, el filtro de dolor sin atender y las páginas;
 *  D. estados (carga, vacío, error, sin acceso, sin conexión);
 *  E. la variante de celular;
 *  F. la hoja 24 y el montaje en la página de Métricas.
 */

type Respuesta = { data: unknown; error: { code?: string; message?: string } | null };

const red = vi.hoisted(() => {
  const estado = {
    llamadas: [] as { fn: string; args: Record<string, unknown> }[],
    /** Tablas leídas con `from`: la tarjeta no lee ninguna, todo sale de sus dos RPC. */
    tablas: [] as string[],
    /** Respuesta de cada RPC; una función recibe los argumentos, una promesa deja el pedido en curso. */
    matriz: null as unknown,
    rutina: null as unknown,
  };
  const resolver = (r: unknown, args: Record<string, unknown>): unknown => (typeof r === "function" ? (r as (a: Record<string, unknown>) => unknown)(args) : r);
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res, rej);
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (fn: string, args: Record<string, unknown> = {}) => {
      estado.llamadas.push({ fn, args });
      if (fn === "metricas_salud_matriz") return Promise.resolve(resolver(estado.matriz, args));
      if (fn === "metricas_salud_rutina") return Promise.resolve(resolver(estado.rutina, args));
      return Promise.resolve({ data: [], error: null });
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
  usePathname: () => "/studio/metricas",
  useSearchParams: () => new URLSearchParams(),
}));

import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { leerCssStudioV3, partesCssStudioV3, reglasCss, AMBITO } from "@/__tests__/helpers/studio-v3-css";
import { cruzarClases, loteDe, medirArchivo } from "@/__tests__/helpers/studio-v3-deuda";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { MetricasSaludCard, type MetricasSaludCardProps } from "@/components/coach/metricas-salud/metricas-salud-card";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { CONSENT_VERSION } from "@/lib/legal/consentimiento-datos";
import { abrirArranqueStudio, armarArranqueStudio, reiniciarArranqueStudio } from "@/lib/arranque-studio";
import { ZONAS_CUERPO } from "@/lib/zonas-cuerpo";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

(globalThis as any).React = React;

const COACH = "00000000-0000-4000-8000-0000000267c1";
const A = "00000000-0000-4000-8000-0000000267a1";
const B = "00000000-0000-4000-8000-0000000267a2";
const C = "00000000-0000-4000-8000-0000000267a3";
const D = "00000000-0000-4000-8000-0000000267a4";

const dolor = (zona: string, eva: number, cambios: Record<string, unknown> = {}) => ({
  zona, eva, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1, ...cambios,
});
const fila = (alumno_id: string, nombre: string, cambios: Record<string, unknown> = {}) => ({
  alumno_id, nombre, declaradas: [], declarado_sin_zona: false, cuestionario_at: null, dolores: [], ...cambios,
});

// En el orden en que los devuelve la base: sin atender (más grave primero), atendido, solo declarado.
const FILA_A = fila(A, "Alumno Alarma", { dolores: [dolor("OTRO", 2, { alarma: true })] });
const FILA_B = fila(B, "Alumno Rodilla", {
  declaradas: ["RODILLA", "TOBILLO_PIE"],
  cuestionario_at: "2026-08-12T14:00:00Z",
  dolores: [dolor("RODILLA", 6, { reportes: 2 })],
});
const FILA_C = fila(C, "Alumno Lumbar", { dolores: [dolor("LUMBAR", 8, { estado: "ATENDIDO", fecha: "2026-12-20" })] });
const FILA_D = fila(D, "Alumno Hombro", { declaradas: ["HOMBRO", "MUNECA_MANO"], cuestionario_at: "2026-10-01T12:00:00Z" });

const pagina = (filas: unknown[], cambios: Record<string, unknown> = {}): Respuesta => ({
  data: {
    alcance: "ORGANIZACION",
    resumen: { alumnos: 40, con_datos_salud: 35, con_algo: filas.length, con_dolor_activo: 3, con_dolor_pendiente: 2 },
    filas,
    siguiente: null,
    ...cambios,
  },
  error: null,
});
const TODAS = [FILA_A, FILA_B, FILA_C, FILA_D];

const rutinaDe = (ejercicios: unknown[], cambios: Record<string, unknown> = {}): Respuesta => ({
  data: { con_datos_salud: true, con_rutina: true, ejercicios, ...cambios },
  error: null,
});
const RUTINA_B = rutinaDe([
  { plan: "Fuerza", dia: "Día 1", dia_orden: 1, ejercicio: "Press de banca", cuidar: ["Hombro"] },
  { plan: "Fuerza", dia: "Día 2", dia_orden: 2, ejercicio: "Sentadilla trasera", cuidar: ["Rodilla", "Espalda baja"] },
  { plan: "Fuerza", dia: "Día 2", dia_orden: 2, ejercicio: "Prensa", cuidar: ["Rodilla"] },
]);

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
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  });
};
const uno = (testId: string, dentro: ParentNode = caja) => dentro.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const todos = (testId: string, dentro: ParentNode = caja) => [...dentro.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const tocar = (el: Element | null | undefined) => {
  if (!el) throw new Error("no está el control");
  act(() => {
    (el as HTMLElement).click();
  });
};
const llamadas = (fn: string) => red.estado.llamadas.filter((l) => l.fn === fn);

const tarjeta = (props: Partial<MetricasSaludCardProps> = {}) => <MetricasSaludCard userId={COACH} celular={false} {...props} />;
async function abrir(props: Partial<MetricasSaludCardProps> = {}) {
  montar(tarjeta(props));
  await flush();
  return caja;
}

const filasDeLaTabla = () => todos("salud-fila");
const radios = () => todos("salud-fila-radio") as HTMLInputElement[];
/** Los nombres de las filas a la vista (el encabezado de fila lleva además el avatar, que es un dibujo). */
const nombres = () => filasDeLaTabla().map((tr) => tr.querySelector("th[scope='row'] .truncate")!.textContent);
/** La celda de un alumno en una zona. */
const celdaDe = (alumno: number, zona: string) => filasDeLaTabla()[alumno]!.querySelector<HTMLElement>(`td[data-zona="${zona}"]`)!;

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

/** Storage en memoria: Node 22+ trae un `localStorage` global propio que tapa el de jsdom. */
function storageEnMemoria(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reiniciarArranqueStudio();
  red.estado.llamadas = [];
  red.estado.tablas = [];
  red.estado.matriz = pagina(TODAS);
  red.estado.rutina = rutinaDe([]);
  // Node 22+ trae un `localStorage` global propio que tapa el de jsdom: storage en memoria, como en
  // isla-puesta-a-punto.spec.tsx.
  vi.stubGlobal("localStorage", storageEnMemoria());
  vi.stubGlobal("sessionStorage", storageEnMemoria());
});

afterEach(() => {
  desmontar();
  reiniciarArranqueStudio();
  vi.unstubAllGlobals();
});

describe("A · La matriz", () => {
  it("es una tabla de verdad: encabezado de columna por zona y de fila por alumno", async () => {
    await abrir();
    const tabla = uno("salud-matriz")!;
    expect(tabla.tagName).toBe("TABLE");
    expect(tabla.querySelector("caption")!.textContent).toContain("una fila por alumno y una columna por zona del cuerpo");

    const columnas = [...tabla.querySelectorAll("thead th")];
    expect(columnas.every((th) => th.getAttribute("scope") === "col")).toBe(true);
    // «Alumno» + las 10 zonas; el lector oye el nombre completo aunque el rótulo sea corto.
    expect(columnas.map((th) => th.querySelector(".s-sr")?.textContent ?? th.textContent)).toEqual(["Alumno", ...ZONAS_CUERPO.map((z) => z.nombre)]);
    expect(columnas.map((th) => (th.querySelector("[aria-hidden='true']") ?? th).textContent)).toEqual([
      "Alumno", "Cuello", "Hombro", "Codo", "Muñeca", "Espalda alta", "Lumbar", "Cadera", "Rodilla", "Tobillo", "Otra",
    ]);

    const filas = filasDeLaTabla();
    expect(nombres()).toEqual(["Alumno Alarma", "Alumno Rodilla", "Alumno Lumbar", "Alumno Hombro"]);
    for (const tr of filas) {
      // El nombre del encabezado de fila es el del alumno: las iniciales del avatar son un dibujo.
      expect(tr.querySelector("th[scope='row'] label")!.querySelectorAll("input[type='radio']")).toHaveLength(1);
      expect(tr.querySelectorAll("th[scope='row']")).toHaveLength(1);
      expect(tr.querySelectorAll("td")).toHaveLength(10);
    }
  });

  it("los rótulos de columna no son controles ni están dentro de un grupo de radios", async () => {
    await abrir();
    const tabla = uno("salud-matriz")!;
    expect(tabla.querySelectorAll("thead button, thead [role='button'], thead input")).toHaveLength(0);
    expect(caja.querySelectorAll("[role='radiogroup']")).toHaveLength(0);
    // Los únicos controles de la tabla son los radios de las filas.
    expect(tabla.querySelectorAll("button, a, select, textarea")).toHaveLength(0);
    expect(tabla.querySelectorAll("input")).toHaveLength(4);
  });

  it("lleva columna «Otra»: un dolor reportado como «Otro» no desaparece", async () => {
    await abrir();
    const otra = celdaDe(0, "OTRA");
    expect(otra.querySelector(".s-sr")!.textContent).toBe("Dolor alto sin atender, EVA 2 con síntoma de alarma");
    expect(otra.querySelector(".s-zonas__marca")).not.toBeNull();
    // «Tobillo o pie» declarado cae en su columna, que el dolor llama «Tobillo».
    expect(celdaDe(1, "TOBILLO_PIE").querySelector(".s-sr")!.textContent).toBe("Declarada en el cuestionario");
    // El total por zona también cuenta la columna.
    expect(uno("salud-total")!.querySelector("td[data-zona='OTRA']")!.textContent).toBe("1");
  });

  it("grado: un síntoma de alarma es «alto» con cualquier EVA, y va en rojo", async () => {
    await abrir();
    const marca = celdaDe(0, "OTRA").querySelector<HTMLElement>(".s-zonas__marca")!;
    expect(marca.dataset.grado).toBe("alto");
    expect(marca.dataset.estado).toBe("sin-atender");
    expect(marca.textContent).toBe("2");
    expect(marca.querySelector("svg[aria-hidden='true']")).not.toBeNull(); // el triángulo de la alarma
    // La fila elegida al abrir es esa: su ficha dice el grado con palabras y toma el rojo de dolor.
    const insignia = uno("salud-insignia", uno("salud-detalle")!)!;
    expect(insignia.textContent).toBe("Dolor alto sin atender");
    expect(insignia.className).toContain("s-chip--error");
    const css = leerCssStudioV3();
    expect(css).toMatch(/\.s-zonas__marca\[data-grado="alto"\] \{[^}]*background: var\(--s-error\)/);
    expect(css).toMatch(/\.s-zonas__marca\[data-grado="moderado"\] \{[^}]*background: var\(--s-aviso\)/);
  });

  it("el grado no va solo por color: número de EVA adentro, forma por grado y texto para el lector", async () => {
    await abrir();
    const rodilla = celdaDe(1, "RODILLA");
    const marca = rodilla.querySelector<HTMLElement>(".s-zonas__marca")!;
    expect(marca.textContent).toBe("6");
    expect(marca.dataset.grado).toBe("moderado");
    expect(marca.getAttribute("aria-hidden")).toBe("true");
    // Declarada y con dolor: el anillo de lo declarado rodea la marca.
    expect(marca.parentElement!.className).toBe("s-zonas__anillo");
    expect(rodilla.querySelector(".s-sr")!.textContent).toBe("Declarada en el cuestionario. Dolor moderado sin atender, EVA 6");

    const lumbar = celdaDe(2, "LUMBAR").querySelector<HTMLElement>(".s-zonas__marca")!;
    expect([lumbar.textContent, lumbar.dataset.grado, lumbar.dataset.estado]).toEqual(["8", "alto", "atendido"]);
    expect(celdaDe(2, "LUMBAR").querySelector(".s-sr")!.textContent).toBe("Dolor alto atendido, EVA 8");
    // Una zona vacía también se lee.
    expect(celdaDe(2, "CUELLO").querySelector(".s-sr")!.textContent).toBe("Nada");

    // Tres formas, una por grado, además del color.
    const css = leerCssStudioV3();
    const radio = (grado: string) => new RegExp(`\\.s-zonas__marca\\[data-grado="${grado}"\\] \\{ border-radius: ([^;]+);`).exec(css)![1];
    expect(new Set([radio("leve"), radio("moderado"), radio("alto")]).size).toBe(3);
  });

  it("la leyenda dice «Dolor activo» (no «Dolor hoy») y explica cada marca con texto", async () => {
    await abrir();
    const leyenda = uno("salud-leyenda")!;
    expect(leyenda.textContent).toContain("Dolor activo sin atender");
    expect(leyenda.textContent).toContain("Dolor atendido");
    expect(leyenda.textContent).toContain("Lo declaró en el cuestionario");
    expect(leyenda.textContent).toContain("El número es la EVA");
    expect(leyenda.textContent).toContain("Con síntoma de alarma");
    expect(caja.textContent).not.toMatch(/dolor hoy/i);
    expect(uno("salud-detalle")!.textContent).toContain("Dolor activo");
  });

  it("los radios están controlados: al abrir, la primera fila está marcada de verdad", async () => {
    await abrir();
    const rs = radios();
    expect(rs).toHaveLength(4);
    expect(rs.every((r) => r.type === "radio")).toBe(true);
    expect(new Set(rs.map((r) => r.name)).size).toBe(1);
    expect(rs[0]!.name).not.toBe("");
    expect(rs.map((r) => r.checked)).toEqual([true, false, false, false]);
    expect(rs.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Ver el detalle de Alumno Alarma", "Ver el detalle de Alumno Rodilla", "Ver el detalle de Alumno Lumbar", "Ver el detalle de Alumno Hombro",
    ]);
    expect(filasDeLaTabla().map((tr) => tr.dataset.elegida ?? "")).toEqual(["true", "", "", ""]);
    expect(uno("salud-detalle")!.querySelector("h3")!.textContent).toBe("Alumno Alarma");
  });

  it("elegir otra fila mueve la marca y el detalle; tocar una celda de la fila también elige", async () => {
    await abrir();
    tocar(radios()[1]);
    expect(radios().map((r) => r.checked)).toEqual([false, true, false, false]);
    expect(filasDeLaTabla().map((tr) => tr.dataset.elegida ?? "")).toEqual(["", "true", "", ""]);
    expect(uno("salud-detalle")!.querySelector("h3")!.textContent).toBe("Alumno Rodilla");

    tocar(celdaDe(3, "HOMBRO"));
    expect(radios().map((r) => r.checked)).toEqual([false, false, false, true]);
    expect(uno("salud-detalle")!.querySelector("h3")!.textContent).toBe("Alumno Hombro");
    await flush();
  });

  it("hay un solo anuncio (`aria-live`) y cambia una vez por elección", async () => {
    await abrir();
    const vivos = () => [...caja.querySelectorAll("[aria-live], [role='status'], [role='alert'], [role='log']")];
    expect(vivos()).toHaveLength(1);
    expect(vivos()[0]!.getAttribute("aria-live")).toBe("polite");
    expect(uno("salud-anuncio")!.textContent).toBe("Alumno Alarma: dolor alto sin atender. Otra.");
    tocar(radios()[1]);
    expect(vivos()).toHaveLength(1);
    expect(uno("salud-anuncio")!.textContent).toBe("Alumno Rodilla: dolor moderado sin atender. Rodilla · Tobillo o pie.");
    await flush(); // llega la rutina: el anuncio no vuelve a cambiar
    expect(uno("salud-anuncio")!.textContent).toBe("Alumno Rodilla: dolor moderado sin atender. Rodilla · Tobillo o pie.");
    expect(vivos()).toHaveLength(1);
  });

  it("el titular sale de la base: cuántos tienen algo, sobre cuántos hay datos, y quiénes se miran", async () => {
    await abrir();
    const titular = uno("salud-titular")!;
    expect(titular.querySelector(".s-t-metric-lg")!.textContent).toBe("4");
    expect(titular.textContent).toContain("de 35 alumnos con datos de salud declararon una lesión o tienen dolor activo");
    expect(titular.textContent).toContain("3 alumnos con dolor activo, 2 sin atender.");
    expect(uno("metricas-salud")!.querySelector("h2")!.textContent).toBe("Lesiones y molestias");
    expect(uno("metricas-salud")!.textContent).toContain("Cuestionario inicial y dolor activo · Toda la organización");
    desmontar();

    red.estado.matriz = pagina([FILA_B], {
      alcance: "ASIGNADOS",
      resumen: { alumnos: 6, con_datos_salud: 6, con_algo: 1, con_dolor_activo: 1, con_dolor_pendiente: 1 },
    });
    await abrir();
    expect(uno("metricas-salud")!.textContent).toContain("Tus alumnos asignados");
    expect(uno("salud-titular")!.textContent).toContain("de 6 alumnos con datos de salud declaró una lesión o tiene dolor activo");
    expect(uno("salud-sin-datos")).toBeNull();
  });

  it("desde acá no se marca nada como atendido: solo lleva a la ficha", async () => {
    const ver = vi.fn();
    await abrir({ onVerFicha: ver });
    const boton = uno("salud-ver-ficha")!;
    expect(boton.textContent).toBe("Ver ficha");
    expect(boton.getAttribute("aria-label")).toBe("Ver ficha de Alumno Alarma");
    tocar(boton);
    expect(ver).toHaveBeenCalledTimes(1);
    expect(ver).toHaveBeenCalledWith(A);
    tocar(radios()[2]);
    tocar(uno("salud-ver-ficha"));
    expect(ver).toHaveBeenLastCalledWith(C);
    const botones = [...caja.querySelectorAll("button")].map((b) => `${b.textContent} ${b.getAttribute("aria-label") ?? ""}`);
    expect(botones.some((t) => /atendid|resuelt|marcar|cerrar caso/i.test(t))).toBe(false);
    expect(caja.querySelectorAll("textarea, select, input:not([type='radio'])")).toHaveLength(0);
    desmontar();
    // Sin a dónde ir, no hay botón.
    await abrir();
    expect(uno("salud-ver-ficha")).toBeNull();
  });
});

describe("B · Datos de salud", () => {
  it("pide la matriz una vez, con la versión vigente del consentimiento, y no lee ninguna tabla", async () => {
    await abrir();
    expect(llamadas("metricas_salud_matriz").map((l) => l.args)).toEqual([
      { p_desde: 0, p_limite: 30, p_version_consentimiento: CONSENT_VERSION },
    ]);
    expect(CONSENT_VERSION).not.toBe("");
    tocar(radios()[1]);
    await flush();
    expect(red.estado.tablas).toEqual([]);
    expect(red.estado.llamadas.map((l) => l.fn)).toEqual(["metricas_salud_matriz", "metricas_salud_rutina", "metricas_salud_rutina"]);
  });

  it("sin cita textual: aunque la respuesta trajera texto del alumno, no llega al DOM ni a un `title`", async () => {
    red.estado.matriz = pagina([
      {
        ...FILA_B,
        molestias_o_lesiones_previas: "operada de meniscos en 2023",
        cita: "me duele al bajar la escalera",
        dolores: [{ ...dolor("RODILLA", 6), notas_alumno: "pincha fuerte", notas_profesor: "derivar", sintomas_alarma: ["Mareo/falta de aire"] }],
      },
    ]);
    red.estado.rutina = RUTINA_B;
    await abrir();
    const html = caja.innerHTML;
    for (const p of ["meniscos", "escalera", "pincha", "derivar", "Mareo"]) expect(html).not.toContain(p);
    expect(caja.querySelectorAll("[title]")).toHaveLength(0);
    // El detalle dice zonas, grado y fechas.
    expect(uno("salud-detalle-cuestionario")!.textContent).toBe("CuestionarioRodilla · Tobillo o pieRespondido 12 ago 2026");
    expect(uno("salud-detalle-dolor")!.textContent).toContain("Dolor moderado sin atender · EVA 6");
    expect(uno("salud-detalle-dolor")!.textContent).toMatch(/último reporte (hoy|ayer|hace \d+ días)/);
  });

  it("quien no consintió no aparece con datos: solo cuenta como «sin datos de salud», sin motivo", async () => {
    await abrir();
    // 40 alumnos, 35 con datos: los otros 5 no tienen fila ni nombre en ningún lado.
    expect(uno("salud-sin-datos")!.textContent).toBe("5 alumnos sin datos de salud.");
    expect(filasDeLaTabla()).toHaveLength(4);
    expect(caja.textContent).not.toMatch(/no declar[óo] lesiones/i);
    expect(caja.textContent).not.toMatch(/consentim|revoc|rechaz/i);
    desmontar();

    red.estado.matriz = pagina([FILA_A], { resumen: { alumnos: 2, con_datos_salud: 1, con_algo: 1, con_dolor_activo: 1, con_dolor_pendiente: 1 } });
    await abrir();
    expect(uno("salud-sin-datos")!.textContent).toBe("1 alumno sin datos de salud.");
  });

  it("un alumno con datos pero sin zonas declaradas dice «Sin zonas declaradas», no que respondió que no", async () => {
    await abrir();
    expect(uno("salud-detalle-cuestionario")!.textContent).toBe("CuestionarioSin zonas declaradas");
    tocar(radios()[3]);
    expect(uno("salud-detalle-cuestionario")!.textContent).toBe("CuestionarioHombro · Muñeca o manoRespondido 1 oct 2026");
    expect(uno("salud-detalle-dolor")!.textContent).toBe("Dolor activoSin dolor activo");
    await flush();
  });

  it("nada se guarda fuera de la memoria: ni almacenamiento local, ni de sesión, ni Cache API", async () => {
    const abrirCache = vi.fn();
    vi.stubGlobal("caches", { open: abrirCache, match: abrirCache, has: abrirCache, keys: abrirCache, delete: abrirCache });
    const guardar = vi.spyOn(Storage.prototype, "setItem");
    red.estado.rutina = RUTINA_B;
    try {
      await abrir();
      tocar(radios()[1]);
      await flush();
      tocar(uno("salud-filtro-pendientes"));
      expect(uno("salud-detalle-rutina")!.textContent).toContain("Sentadilla trasera");
      expect(guardar).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      expect(abrirCache).not.toHaveBeenCalled();
    } finally {
      guardar.mockRestore();
    }
  });

  it("el código de la pieza no nombra ninguna caché persistente ni los campos de texto libre", () => {
    const archivos = [
      "src/components/coach/metricas-salud/metricas-salud-card.tsx",
      "src/components/coach/metricas-salud/matriz-zonas.tsx",
      "src/components/coach/metricas-salud/lista-zonas-movil.tsx",
      "src/components/coach/metricas-salud/detalle-zonas.tsx",
      "src/components/coach/metricas-salud/marca-zona.tsx",
      "src/components/coach/metricas-salud/use-matriz-salud.ts",
      "src/services/metricas-salud-service.ts",
      "src/lib/metricas-salud.ts",
      "src/lib/zonas-cuerpo.ts",
    ];
    for (const a of archivos) {
      const src = fs.readFileSync(path.resolve(process.cwd(), a), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(src, a).not.toMatch(/localStorage|sessionStorage|indexedDB|\bcaches\b|studio-snapshot-cache|crearCacheFresca|userScopedStorage|persist\(/);
      expect(src, a).not.toMatch(/molestias_o_lesiones_previas|notas_alumno|notas_profesor|sintomas_alarma/);
    }
    // Tampoco entra al arranque: el bloque `dolor_activo` del snapshot local no se toca.
    expect(fs.readFileSync(path.resolve(process.cwd(), "src/lib/studio-snapshot-cache.ts"), "utf8")).not.toMatch(/metricas_salud|metricas-salud/);
  });

  it("espera al arranque de Studio: no sale junto con `sync_studio` (ADR-007)", async () => {
    armarArranqueStudio();
    montar(tarjeta());
    await flush();
    expect(llamadas("metricas_salud_matriz")).toHaveLength(0);
    expect(uno("salud-cargando")).not.toBeNull();
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => {
      cb();
      return 1;
    });
    act(() => abrirArranqueStudio());
    await flush();
    expect(llamadas("metricas_salud_matriz")).toHaveLength(1);
    expect(filasDeLaTabla()).toHaveLength(4);
  });
});

describe("C · Rutina de la fila elegida, filtro y páginas", () => {
  it("la rutina se pide solo para la fila elegida, una vez por alumno", async () => {
    red.estado.rutina = (args: Record<string, unknown>) => (args.p_alumno_id === B ? RUTINA_B : rutinaDe([]));
    await abrir();
    // Al abrir: solo la de la primera fila.
    expect(llamadas("metricas_salud_rutina").map((l) => l.args)).toEqual([{ p_alumno_id: A, p_version_consentimiento: CONSENT_VERSION }]);
    expect(uno("salud-rutina-nada")!.textContent).toBe("Ningún ejercicio de su rutina está marcado para cuidar estas zonas.");

    tocar(radios()[1]);
    expect(uno("salud-rutina-cargando")).not.toBeNull();
    await flush();
    expect(llamadas("metricas_salud_rutina").map((l) => l.args.p_alumno_id)).toEqual([A, B]);
    // Rodilla y tobillo: los dos ejercicios del día 2; el press (hombro) no toca sus zonas.
    expect([...uno("salud-rutina-dias")!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Día 2: Sentadilla trasera y Prensa"]);

    // Volver a una fila ya pedida no repite el pedido.
    tocar(radios()[0]);
    tocar(radios()[1]);
    await flush();
    expect(llamadas("metricas_salud_rutina").map((l) => l.args.p_alumno_id)).toEqual([A, B]);
    // Nunca para toda la matriz.
    expect(llamadas("metricas_salud_rutina").some((l) => l.args.p_alumno_id === C || l.args.p_alumno_id === D)).toBe(false);
  });

  it("rutina: sin rutina activa, sin datos y error con «Reintentar»", async () => {
    red.estado.rutina = rutinaDe([], { con_rutina: false });
    await abrir();
    expect(uno("salud-rutina-sin-rutina")!.textContent).toBe("Sin rutina activa.");
    desmontar();

    red.estado.rutina = rutinaDe([], { con_datos_salud: false, con_rutina: false });
    red.estado.llamadas = [];
    await abrir();
    expect(uno("salud-rutina-sin-datos")!.textContent).toBe("Sin datos de salud.");
    desmontar();

    red.estado.rutina = { data: null, error: { code: "XX000", message: "detalle técnico de la base" } };
    red.estado.llamadas = [];
    await abrir();
    const error = uno("salud-rutina-error")!;
    expect(error.textContent).toContain("No pudimos cargar su rutina.");
    expect(caja.textContent).not.toContain("detalle técnico");
    red.estado.rutina = RUTINA_B;
    tocar(error.querySelector("button"));
    await flush();
    expect(llamadas("metricas_salud_rutina")).toHaveLength(2);
    expect(uno("salud-rutina-error")).toBeNull();
  });

  it("filtro «Dolor sin atender»: deja a quienes tienen dolor pendiente y la fila elegida es una de ellos", async () => {
    await abrir();
    const filtro = uno("salud-filtro")!;
    expect([...filtro.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["Todos 4", "true"],
      ["Dolor sin atender 2", "false"],
    ]);
    tocar(radios()[3]); // elegida: Alumno Hombro (solo declarado)
    await flush();
    tocar(uno("salud-filtro-pendientes"));
    expect(nombres()).toEqual(["Alumno Alarma", "Alumno Rodilla"]);
    expect(uno("salud-filtro-pendientes")!.getAttribute("aria-pressed")).toBe("true");
    // La fila que estaba elegida ya no se ve: pasa a la primera de las que quedan, marcada de verdad.
    expect(radios().map((r) => r.checked)).toEqual([true, false]);
    expect(uno("salud-detalle")!.querySelector("h3")!.textContent).toBe("Alumno Alarma");
    // Filtrada, la tabla no suma por zona: no serían todos.
    expect(uno("salud-total")).toBeNull();
    // El botón no cambia de texto al apretarlo.
    expect(uno("salud-filtro-pendientes")!.textContent).toBe("Dolor sin atender 2");

    tocar(uno("salud-filtro-todos"));
    expect(filasDeLaTabla()).toHaveLength(4);
    expect(uno("salud-total")).not.toBeNull();
  });

  it("filtro sin nadie: lo dice", async () => {
    red.estado.matriz = pagina([FILA_C, FILA_D], { resumen: { alumnos: 9, con_datos_salud: 9, con_algo: 2, con_dolor_activo: 1, con_dolor_pendiente: 0 } });
    await abrir();
    tocar(uno("salud-filtro-pendientes"));
    expect(uno("salud-filtro-vacio")!.textContent).toContain("Nadie con dolor sin atender.");
    expect(uno("salud-matriz")).toBeNull();
    expect(uno("salud-detalle")).toBeNull();
  });

  it("muchos alumnos: va por páginas con «Ver más alumnos», sin repetir filas, y recién completa suma por zona", async () => {
    const resumen = { alumnos: 60, con_datos_salud: 50, con_algo: 4, con_dolor_activo: 3, con_dolor_pendiente: 2 };
    red.estado.matriz = (args: Record<string, unknown>) =>
      args.p_desde === 0 ? pagina([FILA_A, FILA_B], { resumen, siguiente: 30 }) : pagina([FILA_B, FILA_C, FILA_D], { resumen, siguiente: null });
    await abrir();
    expect(filasDeLaTabla()).toHaveLength(2);
    const mas = uno("salud-cargar-mas")!;
    expect(mas.textContent).toContain("Mostrando 2 de 4");
    expect(uno("salud-cargar-mas-boton")!.textContent).toBe("Ver más alumnos");
    // Con filas sin leer no se cuenta por zona ni se dice cuál se repite más.
    expect(uno("salud-total")).toBeNull();
    expect(uno("salud-titular")!.textContent).not.toContain("más se repite");

    tocar(uno("salud-cargar-mas-boton"));
    tocar(uno("salud-cargar-mas-boton")); // dos toques seguidos: un solo pedido
    await flush();
    expect(llamadas("metricas_salud_matriz").map((l) => l.args.p_desde)).toEqual([0, 30]);
    // Alumno Rodilla vino en las dos páginas (la base cambió en el medio): una sola fila.
    expect(nombres()).toEqual(["Alumno Alarma", "Alumno Rodilla", "Alumno Lumbar", "Alumno Hombro"]);
    expect(uno("salud-cargar-mas")).toBeNull();
    expect(uno("salud-total")!.textContent).toContain("Alumnos por zona");
    // La fila elegida no se pierde al sumar la página.
    expect(radios().map((r) => r.checked)).toEqual([true, false, false, false]);
  });

  it("si falla la página siguiente, conserva lo leído y ofrece reintentar", async () => {
    const resumen = { alumnos: 60, con_datos_salud: 50, con_algo: 4, con_dolor_activo: 3, con_dolor_pendiente: 2 };
    let falla = true;
    red.estado.matriz = (args: Record<string, unknown>) => {
      if (args.p_desde === 0) return pagina([FILA_A, FILA_B], { resumen, siguiente: 30 });
      return falla ? { data: null, error: { code: "57014" } } : pagina([FILA_C, FILA_D], { resumen });
    };
    await abrir();
    tocar(uno("salud-cargar-mas-boton"));
    await flush();
    expect(uno("salud-error-mas")!.textContent).toContain("No pudimos cargar más alumnos.");
    expect(filasDeLaTabla()).toHaveLength(2);
    falla = false;
    tocar(uno("salud-reintentar-mas"));
    await flush();
    expect(uno("salud-error-mas")).toBeNull();
    expect(filasDeLaTabla()).toHaveLength(4);
  });

  it("con el filtro puesto, «Ver más» sigue solo mientras puedan faltar pendientes", async () => {
    const resumen = { alumnos: 60, con_datos_salud: 50, con_algo: 4, con_dolor_activo: 3, con_dolor_pendiente: 2 };
    // La página termina en un atendido: ya están todos los sin atender.
    red.estado.matriz = pagina([FILA_A, FILA_B, FILA_C], { resumen, siguiente: 30 });
    await abrir();
    expect(uno("salud-cargar-mas")).not.toBeNull();
    tocar(uno("salud-filtro-pendientes"));
    expect(uno("salud-cargar-mas")).toBeNull();
    desmontar();
    // La página termina en un sin atender: puede haber más.
    red.estado.matriz = pagina([FILA_A, FILA_B], { resumen: { ...resumen, con_dolor_pendiente: 3 }, siguiente: 30 });
    await abrir();
    tocar(uno("salud-filtro-pendientes"));
    expect(uno("salud-cargar-mas")!.textContent).toContain("Mostrando 2 de 3");
  });
});

describe("D · Estados", () => {
  it("carga: esqueleto con nombre, sin tabla ni números inventados", async () => {
    let soltar: (r: Respuesta) => void = () => {};
    red.estado.matriz = new Promise<Respuesta>((r) => {
      soltar = r;
    });
    montar(tarjeta());
    await flush();
    const cargando = uno("salud-cargando")!;
    expect(cargando.getAttribute("role")).toBe("status");
    expect(cargando.getAttribute("aria-label")).toBe("Cargando lesiones y molestias");
    expect(cargando.querySelectorAll(".s-esq").length).toBeGreaterThanOrEqual(3);
    expect(uno("salud-matriz")).toBeNull();
    expect(uno("salud-titular")).toBeNull();
    expect(uno("salud-leyenda")).toBeNull();
    expect(uno("metricas-salud")!.querySelector("h2")!.textContent).toBe("Lesiones y molestias");
    soltar(pagina(TODAS));
    await flush();
    expect(uno("salud-cargando")).toBeNull();
    expect(filasDeLaTabla()).toHaveLength(4);
  });

  it("vacío: nadie con nada, nadie con datos de salud y sin alumnos, cada uno con su texto", async () => {
    red.estado.matriz = pagina([], { resumen: { alumnos: 12, con_datos_salud: 10, con_algo: 0, con_dolor_activo: 0, con_dolor_pendiente: 0 } });
    await abrir();
    expect(uno("salud-vacio")!.textContent).toContain("Nadie declaró lesiones ni tiene dolor activo.");
    expect(uno("salud-vacio")!.textContent).toContain("De 10 alumnos con datos de salud, ninguno declaró una lesión ni tiene dolor activo. 2 alumnos sin datos de salud.");
    expect(uno("salud-matriz")).toBeNull();
    expect(uno("salud-filtro")).toBeNull();
    expect(uno("salud-leyenda")).toBeNull();
    expect(llamadas("metricas_salud_rutina")).toHaveLength(0);
    desmontar();

    red.estado.matriz = pagina([], { resumen: { alumnos: 12, con_datos_salud: 0, con_algo: 0, con_dolor_activo: 0, con_dolor_pendiente: 0 } });
    await abrir();
    expect(uno("salud-vacio")!.textContent).toContain("Ningún alumno con datos de salud.");
    expect(uno("salud-vacio")!.textContent).toContain("Los datos de salud son voluntarios");
    desmontar();

    red.estado.matriz = pagina([], { alcance: "ASIGNADOS", resumen: { alumnos: 0, con_datos_salud: 0, con_algo: 0, con_dolor_activo: 0, con_dolor_pendiente: 0 } });
    await abrir();
    expect(uno("salud-vacio")!.textContent).toContain("Sin alumnos para mostrar.");
    expect(uno("salud-vacio")!.textContent).toContain("Cuando tengas alumnos asignados");
    expect(caja.querySelectorAll("[title]")).toHaveLength(0);
  });

  it("error: «No pudimos…» con «Reintentar», sin el error crudo; reintentar vuelve a pedir", async () => {
    red.estado.matriz = { data: null, error: { code: "XX000", message: "relation does not exist" } };
    await abrir();
    const error = uno("salud-error")!;
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("No pudimos cargar las lesiones y molestias.");
    expect(caja.textContent).not.toContain("relation");
    expect(caja.textContent).not.toMatch(/no se pudo/i);
    expect(uno("salud-matriz")).toBeNull();

    red.estado.matriz = pagina(TODAS);
    tocar(uno("salud-reintentar"));
    await flush();
    expect(llamadas("metricas_salud_matriz")).toHaveLength(2);
    expect(uno("salud-error")).toBeNull();
    expect(filasDeLaTabla()).toHaveLength(4);
  });

  it("una respuesta con otra forma es un error, no una matriz vacía", async () => {
    red.estado.matriz = { data: [], error: null };
    await abrir();
    expect(uno("salud-error")!.textContent).toContain("No pudimos cargar las lesiones y molestias.");
    expect(uno("salud-vacio")).toBeNull();
  });

  it("sin acceso (42501): lo dice y no ofrece reintentar", async () => {
    red.estado.matriz = { data: null, error: { code: "42501", message: "Sin acceso a las métricas de salud" } };
    await abrir();
    expect(uno("salud-error")!.textContent).toContain("No tenés acceso a esta vista.");
    expect(uno("salud-reintentar")).toBeNull();
  });

  it("sin conexión y sin lectura previa: no pide nada y avisa que estos datos no se guardan; al volver, carga", async () => {
    await abrir({ sinConexion: true });
    expect(llamadas("metricas_salud_matriz")).toHaveLength(0);
    const aviso = uno("salud-sin-conexion")!;
    expect(aviso.textContent).toContain("Sin conexión.");
    expect(aviso.textContent).toContain("Los datos de salud no se guardan en este dispositivo");
    expect(uno("salud-matriz")).toBeNull();

    act(() => raiz!.render(tarjeta({ sinConexion: false })));
    await flush();
    expect(llamadas("metricas_salud_matriz")).toHaveLength(1);
    expect(filasDeLaTabla()).toHaveLength(4);
  });

  it("se corta la conexión con la matriz a la vista: queda lo leído, con aviso, y no se pide más", async () => {
    red.estado.matriz = pagina([FILA_A, FILA_B], { siguiente: 30 });
    await abrir();
    const pedidas = red.estado.llamadas.length;
    act(() => raiz!.render(tarjeta({ sinConexion: true })));
    await flush();
    expect(uno("salud-desactualizado")!.textContent).toContain("Sin conexión: esto es lo último que se leyó.");
    expect(filasDeLaTabla()).toHaveLength(2);
    expect((uno("salud-cargar-mas-boton") as HTMLButtonElement).disabled).toBe(true);
    tocar(radios()[1]); // la rutina de otra fila no se pide sin conexión
    await flush();
    expect(uno("salud-rutina-sin-conexion")!.textContent).toBe("Sin conexión: se carga cuando vuelva.");
    expect(red.estado.llamadas).toHaveLength(pedidas);
  });

  it("lo leído es del usuario de la sesión: con otro usuario no se muestra y se vuelve a pedir", async () => {
    await abrir();
    expect(filasDeLaTabla()).toHaveLength(4);
    let soltar: (r: Respuesta) => void = () => {};
    red.estado.matriz = new Promise<Respuesta>((r) => {
      soltar = r;
    });
    act(() => raiz!.render(tarjeta({ userId: "00000000-0000-4000-8000-0000000267c2" })));
    await flush();
    expect(uno("salud-matriz")).toBeNull();
    expect(caja.textContent).not.toContain("Alumno Alarma");
    expect(uno("salud-cargando")).not.toBeNull();
    soltar(pagina([FILA_D], { alcance: "ASIGNADOS" }));
    await flush();
    expect(nombres()).toEqual(["Alumno Hombro"]);
    expect(llamadas("metricas_salud_matriz")).toHaveLength(2);
  });
});

describe("E · Celular (bajo 768 px)", () => {
  it("es una lista por alumno con sus zonas como fichas: sin tabla, sin radios y sin columnas vacías", async () => {
    await abrir({ celular: true });
    expect(uno("salud-matriz")).toBeNull();
    expect(caja.querySelectorAll("table, input[type='radio']")).toHaveLength(0);
    const lista = uno("salud-lista")!;
    expect(lista.tagName).toBe("UL");
    const items = todos("salud-item");
    expect(items.map((li) => li.querySelector(".s-zonas__item-nombre")!.textContent)).toEqual([
      "Alumno Alarma", "Alumno Rodilla", "Alumno Lumbar", "Alumno Hombro",
    ]);
    // Solo las zonas donde tiene algo, con nombre completo y la misma marca que la matriz.
    const fichas = (i: number) => [...items[i]!.querySelectorAll<HTMLElement>(".s-zonas__chip")];
    expect(fichas(0).map((c) => c.dataset.zona)).toEqual(["OTRA"]);
    expect(fichas(1).map((c) => c.dataset.zona)).toEqual(["RODILLA", "TOBILLO_PIE"]);
    expect(fichas(1)[0]!.textContent).toBe("6Rodilla: Declarada en el cuestionario. Dolor moderado sin atender, EVA 6");
    expect(fichas(1)[0]!.querySelector(".s-zonas__marca")!.textContent).toBe("6");
    expect(fichas(1)[1]!.textContent).toBe("Tobillo o pie: Declarada en el cuestionario");
    expect(fichas(3).map((c) => c.dataset.zona)).toEqual(["HOMBRO", "MUNECA_MANO"]);
    // Cada alumno lleva su estado escrito.
    expect(items.map((li) => uno("salud-insignia", li)!.textContent)).toEqual([
      "Dolor alto sin atender", "Dolor moderado sin atender", "Dolor atendido", "Solo declarado",
    ]);
    expect(items.every((li) => li.querySelector("ul.s-zonas__chips")!.getAttribute("aria-label")!.startsWith("Zonas de Alumno"))).toBe(true);
    expect(caja.querySelectorAll("[title]")).toHaveLength(0);
  });

  it("el detalle se abre en el mismo alumno y recién ahí se pide su rutina", async () => {
    red.estado.rutina = RUTINA_B;
    const ver = vi.fn();
    await abrir({ celular: true, onVerFicha: ver });
    // Al abrir la lista no se pide la rutina de nadie.
    expect(llamadas("metricas_salud_rutina")).toHaveLength(0);
    const item = todos("salud-item")[1]!;
    const boton = uno("salud-item-detalle", item)!;
    expect(boton.getAttribute("aria-expanded")).toBe("false");
    expect(boton.getAttribute("aria-label")).toBe("Ver el detalle de Alumno Rodilla");
    const panel = document.getElementById(boton.getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);

    tocar(boton);
    await flush();
    expect(boton.getAttribute("aria-expanded")).toBe("true");
    expect(boton.textContent).toBe("Ocultar detalle");
    expect(panel.hidden).toBe(false);
    expect(llamadas("metricas_salud_rutina").map((l) => l.args.p_alumno_id)).toEqual([B]);
    expect(uno("salud-rutina-dias", panel)!.textContent).toBe("Día 2: Sentadilla trasera y Prensa");
    expect(uno("salud-detalle-cuestionario", panel)!.textContent).toContain("Rodilla · Tobillo o pie");

    tocar(uno("salud-item-ficha", item));
    expect(ver).toHaveBeenCalledWith(B);
    // En el celular no hay fila elegida, así que tampoco anuncio.
    expect(caja.querySelectorAll("[aria-live]")).toHaveLength(0);
    tocar(boton);
    expect(panel.hidden).toBe(true);
  });

  it("sin forzar la variante, la decide el ancho de la pantalla (767 px o menos)", async () => {
    const consultas: string[] = [];
    vi.stubGlobal("matchMedia", (q: string) => {
      consultas.push(q);
      return { matches: q === "(max-width: 767px)", media: q, addEventListener: () => {}, removeEventListener: () => {} };
    });
    montar(<MetricasSaludCard userId={COACH} />);
    await flush();
    expect(consultas).toContain("(max-width: 767px)");
    expect(uno("salud-lista")).not.toBeNull();
    expect(uno("salud-matriz")).toBeNull();
    expect(llamadas("metricas_salud_rutina")).toHaveLength(0);
    desmontar();

    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    montar(<MetricasSaludCard userId={COACH} />);
    await flush();
    expect(uno("salud-matriz")).not.toBeNull();
    expect(uno("salud-lista")).toBeNull();
  });

  it("filtro y páginas valen igual en la lista", async () => {
    red.estado.matriz = pagina([FILA_A, FILA_B, FILA_C], { siguiente: 30 });
    await abrir({ celular: true });
    expect(uno("salud-cargar-mas-boton")!.textContent).toBe("Ver más alumnos");
    tocar(uno("salud-filtro-pendientes"));
    expect(todos("salud-item")).toHaveLength(2);
  });
});

describe("F · Hoja 24 y página de Métricas", () => {
  const HOJA = "24-metricas-salud.css";
  const ruta = partesCssStudioV3().find((p) => path.basename(p) === HOJA);
  const hoja = ruta ? fs.readFileSync(ruta, "utf8") : "";

  it("la hoja existe, está importada y va antes de la de movimiento reducido", () => {
    const nombres = partesCssStudioV3().map((p) => path.basename(p));
    expect(nombres).toContain(HOJA);
    expect(nombres.indexOf(HOJA)).toBeLessThan(nombres.indexOf("09-movimiento-reducido.css"));
    expect(nombres.indexOf(HOJA)).toBeGreaterThan(nombres.indexOf("19-inicio-movil.css"));
  });

  it("todo selector vive en el ámbito de Studio; sin colores literales, sin tiempos ni capas con número", () => {
    const reglas = reglasCss(hoja);
    expect(reglas.length).toBeGreaterThan(30);
    expect(reglas.flatMap((r) => r.selectores).filter((s) => !s.startsWith(AMBITO))).toEqual([]);
    const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![\w-])(?:white|black)(?![\w-])/);
    expect(sinComentarios).not.toMatch(/\d+m?s\b/);
    expect(sinComentarios).not.toMatch(/z-index|color-mix|(?<![\w-])transform|transition|animation|@keyframes|prefers-reduced-motion|:active/);
    // Radios: tokens de la escala, círculo o sin radio.
    const radios = [...sinComentarios.matchAll(/border-radius: ([^;]+);/g)].map((m) => m[1]!);
    expect(radios.filter((r) => !/^(?:var\(--s-r-(?:xs|sm|md|lg|full)\)|50%|0)$/.test(r))).toEqual([]);
    // Texto de 12 px como mínimo.
    const tamanos = [...sinComentarios.matchAll(/font-size: ([\d.]+)rem/g)].map((m) => Number(m[1]));
    expect(Math.min(...tamanos)).toBeGreaterThanOrEqual(0.75);
  });

  it("`s-zonas` y cada clase `s-zonas__*` tienen regla, y toda regla se usa (ninguna clase sin regla como en el prototipo)", () => {
    const fuentes = new Map<string, string>();
    const dir = "src/components/coach/metricas-salud";
    for (const f of fs.readdirSync(path.resolve(process.cwd(), dir))) fuentes.set(`${dir}/${f}`, fs.readFileSync(path.resolve(process.cwd(), dir, f), "utf8"));
    const usadas = new Set([...fuentes.values()].flatMap((src) => src.match(/s-zonas(?:__[\w-]+)?/g) ?? []));
    const definidas = new Set(hoja.match(/s-zonas(?:__[\w-]+)?/g) ?? []);
    expect(usadas.has("s-zonas")).toBe(true);
    expect(new RegExp(`${AMBITO.replace(/[.[\]]/g, "\\$&")} \\.s-zonas \\{`).test(hoja)).toBe(true);
    expect([...usadas].filter((c) => !definidas.has(c))).toEqual([]);
    expect([...definidas].filter((c) => !usadas.has(c))).toEqual([]);
    // Y con la medida del repo: nada de lo que usa la pieza queda sin regla.
    expect(Object.keys(cruzarClases(leerCssStudioV3(), fuentes).sinRegla)).toEqual([]);
  });

  it("los archivos de la pieza están anotados en el lote de Métricas y nacen con deuda 0", () => {
    const dir = "src/components/coach/metricas-salud";
    const tsx = fs.readdirSync(path.resolve(process.cwd(), dir)).filter((f) => f.endsWith(".tsx"));
    expect(tsx.length).toBeGreaterThanOrEqual(4);
    for (const f of tsx) {
      expect(loteDe(`${dir}/${f}`)).toBe("L09");
      expect(medirArchivo(`${dir}/${f}`), f).toEqual({});
    }
  });

  it("con el dedo, los controles llegan a 44 px: usan los altos del sistema, no medidas propias", () => {
    // La fila de la tabla y su rótulo toman el alto compacto (48 px con `pointer: coarse`, 01-tokens-base).
    expect(hoja).toMatch(/\.s-zonas__persona \{[^}]*min-height: var\(--s-h-fila-compacta\)/);
    expect(hoja).toMatch(/th\.s-zonas__alumno \{[^}]*height: var\(--s-h-fila-compacta\)/);
    const base = fs.readFileSync(partesCssStudioV3()[0]!, "utf8");
    expect(base).toMatch(/@media \(pointer: coarse\) \{[^}]*\{[^}]*--s-h-sm: 48px;[^}]*--s-h-fila-compacta: 48px;/);
    // Ninguna regla de la hoja achica un botón, una ficha de filtro ni el radio.
    expect(hoja).not.toMatch(/\.s-btn|\.s-chip--accion|\.s-radio/);
  });

  it("en el celular nada tiene un ancho fijo que desborde: la lista se acomoda y la tabla solo existe desde 768 px", async () => {
    // El único ancho mínimo grande es el de la tabla, que vive dentro de su marco con desplazamiento propio.
    const limpia = hoja.replace(/\/\*[\s\S]*?\*\//g, "");
    const anchos = [...limpia.matchAll(/([^{}]+)\{[^{}]*(?<![\w-])(?:min-)?width: (\d+)px/g)].map((m) => [m[1]!.trim(), Number(m[2])] as const);
    expect(anchos.filter(([, px]) => px > 320).map(([sel]) => sel)).toEqual([`${AMBITO} .s-zonas__tabla`]);
    expect(leerCssStudioV3()).toMatch(/\.s-tabla-marco \{ overflow-x: auto; \}/);
    for (const clase of ["s-zonas__lista", "s-zonas__item", "s-zonas__chips", "s-zonas__item-cab"]) {
      expect(hoja).toMatch(new RegExp(`\\.${clase} \\{[^}]*min-width: 0`));
    }
    expect(hoja).toMatch(/\.s-chip\.s-zonas__chip \{[^}]*max-width: 100%;[^}]*white-space: normal/);
    expect(hoja).toMatch(/\.s-zonas__chips \{[^}]*flex-wrap: wrap/);
    await abrir({ celular: true });
    expect(caja.querySelector("table")).toBeNull();
  });

  describe("montada en Métricas", () => {
    const dataset = { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] } as unknown as LiveSupabaseDataset;

    /** La página hidrata su store en un `setTimeout(0)`: se lo deja correr con el reloj de prueba. */
    const abrirPagina = async (ui: React.ReactElement) => {
      montar(ui);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      await flush();
    };

    beforeEach(() => {
      vi.useFakeTimers();
      useCoachStudioStore.setState({ isLiveDatabase: false });
      useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    });

    afterEach(() => {
      desmontar();
      vi.useRealTimers();
    });

    it("con datos reales, la tarjeta va después de las que ya estaban y se lee al entrar", async () => {
      await abrirPagina(<CoachDashboardView initialDataset={dataset} kpis={crearKpisNegocioVacios("ENTRENADOR")} userId={COACH} />);
      const salud = uno("metricas-salud")!;
      expect(salud).not.toBeNull();
      expect(llamadas("metricas_salud_matriz")).toHaveLength(1);
      // Después del filtro de actividad, los indicadores de retención y las alertas de sobrecarga.
      const antes = (otro: Element | null) => Boolean(otro && otro.compareDocumentPosition(salud) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(antes(uno("filtro-actividad-container"))).toBe(true);
      const titulos = [...caja.querySelectorAll("h1, h2")].map((h) => h.textContent);
      expect(titulos.indexOf("Lesiones y molestias")).toBe(titulos.length - 1);
      expect(titulos).toContain("Alertas de sobrecarga progresiva");
      expect(titulos[0]).toBe("Métricas");
    });

    it("sin conexión, la página avisa como siempre y la tarjeta no pide nada", async () => {
      useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
      await abrirPagina(<CoachDashboardView initialDataset={dataset} kpis={crearKpisNegocioVacios("ENTRENADOR")} userId={COACH} />);
      expect(uno("salud-sin-conexion")).not.toBeNull();
      expect(llamadas("metricas_salud_matriz")).toHaveLength(0);
    });

    it("mientras no hay datos reales no se monta: no hay datos de salud de ejemplo ni pedido adelantado", async () => {
      // Sin la foto del servidor, la página espera a la primera sincronización del store; acá no termina.
      const original = useCoachStudioStore.getState().sincronizarStudio;
      useCoachStudioStore.setState({ isLiveDatabase: false, sincronizarStudio: () => new Promise<void>(() => {}) });
      try {
        await abrirPagina(<CoachDashboardView kpis={crearKpisNegocioVacios("ENTRENADOR")} userId={COACH} />);
        expect(uno("metricas-salud")).toBeNull();
        expect(llamadas("metricas_salud_matriz")).toHaveLength(0);
        // Cuando el store queda con datos reales, aparece y recién ahí lee.
        act(() => useCoachStudioStore.setState({ isLiveDatabase: true }));
        await flush();
        expect(uno("metricas-salud")).not.toBeNull();
        expect(llamadas("metricas_salud_matriz")).toHaveLength(1);
      } finally {
        desmontar();
        useCoachStudioStore.setState({ isLiveDatabase: false, sincronizarStudio: original });
      }
    });
  });
});
