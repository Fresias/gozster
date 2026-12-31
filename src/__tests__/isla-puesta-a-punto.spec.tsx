// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import fs from "node:fs";
import path from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Panel «Puesta a punto» de la ficha del alumno, con React de verdad sobre jsdom:
 *  A. el panel solo (líneas, contador, estados, recarga, un solo anuncio);
 *  B. ir a un panel desde otro (`irAPanel` de `useCanvasFicha`);
 *  C. la ficha en vivo, con una red falsa que anota cada pedido.
 */

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    rpc: [] as string[],
    /** Respuesta de `ficha_alumno`; si es una promesa, el pedido queda en curso hasta que se resuelva. */
    ficha: null as unknown,
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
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
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      if (nombre !== "ficha_alumno") return Promise.resolve({ data: null, error: null });
      return Promise.resolve(estado.ficha).then((data) => ({ data, error: null }));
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
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
// Sin sesión: el orden de los paneles sale de la caché local y no se lee ni se guarda en la base.
vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => null),
}));

import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { leerCssStudioV3 } from "@/__tests__/helpers/studio-v3-css";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { IslaCardShell, IslaPuestaAPunto, type IslaPuestaAPuntoProps } from "@/components/coach/student-detail/islas";
import { useCanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import type { DolorActivo } from "@/lib/dolor";
import { comprobarPuestaAPunto, type EntradaPuestaAPunto } from "@/lib/puesta-a-punto";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";

// Martes 29 dic 2026, 15:00 en Buenos Aires.
const HOY = new Date("2026-12-29T18:00:00Z");
const DIA_MS = 86_400_000;
const hace = (dias: number) => new Date(HOY.getTime() - dias * DIA_MS).toISOString();

const entrada: EntradaPuestaAPunto = {
  cuota: { estado: "AL_DIA", vencimiento: "2027-01-10" },
  rutina: { fechaFin: "2027-02-17" },
  entreno: { sesionesSemana: 2, objetivoSemanal: 3, diasSinEntrenar: 1, nuncaEntreno: false, alta: hace(140) },
  cuestionario: { respondido: "2026-08-12T14:00:00Z", requerido: true },
  dolor: { estado: "PENDIENTE", eva: 4, zona_articular: "HOMBRO", es_sintoma_alarma: false, severidad: "MODERADO" },
  hoy: HOY,
};
const puesta = (cambios: Partial<EntradaPuestaAPunto> = {}) => comprobarPuestaAPunto({ ...entrada, ...cambios });

let raiz: Root | null = null;
let caja: HTMLDivElement;
const cuadros: FrameRequestCallback[] = [];

function montar(ui: React.ReactElement): HTMLDivElement {
  caja = document.createElement("div");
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
const uno = (testId: string, dentro: ParentNode = caja) => dentro.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const tocar = (el: Element | null) => {
  if (!el) throw new Error("no está el control");
  act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
};
/** Corre lo que quedó para el próximo cuadro (`requestAnimationFrame`). */
const correrCuadros = () => act(() => cuadros.splice(0).forEach((cb) => cb(0)));
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const panel = (props: Partial<IslaPuestaAPuntoProps> = {}) => (
  <IslaPuestaAPunto estado="listo" puesta={puesta()} isCollapsed={false} onToggleCollapse={() => {}} {...props} />
);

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

beforeAll(async () => {
  await precargarSupabaseDiferido();
  // El servicio de la ficha baja con import() al primer pedido; precargado, «Volver a comprobar» no depende de cuánto tarde.
  await import("@/services/ficha-alumno-service");
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  cuadros.length = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => cuadros.push(cb));
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("localStorage", storageEnMemoria());
});

afterEach(() => {
  desmontar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

describe("A · El panel", () => {
  it("dibuja una línea por comprobación: estado escrito, evidencia y un botón con nombre", () => {
    montar(panel({ onIrAPanel: () => {} }));
    const lineas = [...caja.querySelectorAll<HTMLElement>(".s-puesta__linea")];
    expect(lineas.map((l) => [l.dataset.testid, l.dataset.estado])).toEqual([
      ["puesta-linea-cuota", "orden"],
      ["puesta-linea-rutina", "orden"],
      ["puesta-linea-semana", "orden"],
      ["puesta-linea-cuestionario", "orden"],
      ["puesta-linea-dolor", "mirar"],
    ]);
    // El estado no depende del color ni del ícono: va escrito para el lector de pantalla.
    expect(uno("puesta-linea-cuota")!.querySelector(".s-puesta__rotulo")!.textContent).toBe("Cuota al día: en orden");
    expect(uno("puesta-linea-dolor")!.querySelector(".s-puesta__rotulo")!.textContent).toBe("Dolor moderado sin atender: para mirar");
    expect(uno("puesta-linea-dolor")!.querySelector(".s-puesta__dato")!.textContent).toBe("Hombro · EVA 4");
    expect(uno("puesta-linea-cuota")!.querySelector(".s-puesta__dato")!.textContent).toBe("Vence 10 ene 2027");
    // Cada marca es un ícono decorativo.
    expect(lineas.every((l) => l.querySelector(".s-puesta__marca svg[aria-hidden='true']"))).toBe(true);
    // v10: la acción primaria va solo en la fila pendiente; las que están en orden dicen «En orden», sin botón.
    const nombres = [...caja.querySelectorAll(".s-puesta__ir button")].map((b) => b.textContent);
    expect(nombres).toEqual(["Ver salud: Dolor moderado sin atender"]);
    expect(uno("puesta-ir-dolor")!.className).toContain("s-btn--primario");
    for (const id of ["cuota", "rutina", "semana", "cuestionario"]) {
      expect(uno(`puesta-ir-${id}`), id).toBeNull();
      expect(uno(`puesta-ok-${id}`)!.textContent).toBe("En orden");
    }
    expect(uno("puesta-ok-dolor")).toBeNull();
    // Con dos pendientes que llevan al mismo panel, cada botón tiene nombre propio.
    desmontar();
    montar(panel({ puesta: puesta({ cuestionario: { respondido: null, requerido: true } }), onIrAPanel: () => {} }));
    const dos = [...caja.querySelectorAll(".s-puesta__ir button")].map((b) => b.textContent);
    expect(dos).toEqual(["Ver salud: Cuestionario sin responder", "Ver salud: Dolor moderado sin atender"]);
  });

  it("el contador «N de M en orden» va en la cabecera con el tono de lo peor que haya", () => {
    montar(panel());
    expect(uno("puesta-contador")!.textContent).toBe("4 de 5 en orden");
    expect(uno("puesta-contador")!.className).toContain("s-chip--aviso");
    desmontar();

    montar(panel({ puesta: puesta({ rutina: null }) }));
    expect(uno("puesta-contador")!.textContent).toBe("3 de 5 en orden");
    expect(uno("puesta-contador")!.className).toContain("s-chip--error");
    desmontar();

    montar(panel({ puesta: puesta({ dolor: null }) }));
    expect(uno("puesta-contador")!.textContent).toBe("5 de 5 en orden");
    expect(uno("puesta-contador")!.className).toContain("s-chip--ok");
    expect(caja.querySelector(".s-puesta__pie p")!.textContent).toBe("Todo en orden: no hay nada para revisar.");
  });

  it("sin finanzas no hay línea de cuota y el contador cuenta solo las que están", () => {
    montar(panel({ puesta: puesta({ cuota: null }), onIrAPanel: () => {} }));
    expect(uno("puesta-linea-cuota")).toBeNull();
    expect(caja.querySelectorAll(".s-puesta__linea")).toHaveLength(4);
    expect(uno("puesta-contador")!.textContent).toBe("3 de 4 en orden");
    expect(caja.textContent).not.toMatch(/cuota|membres/i);
  });

  it("se navega con el botón de cada línea: ni anclas ni la fila entera clicable", () => {
    const ir = vi.fn();
    montar(panel({ onIrAPanel: ir }));
    expect(caja.querySelectorAll("a")).toHaveLength(0);
    expect(caja.innerHTML).not.toContain("#isla-");

    tocar(uno("puesta-linea-dolor")); // la fila
    tocar(uno("puesta-linea-dolor")!.querySelector(".s-puesta__rotulo")); // el texto
    expect(ir).not.toHaveBeenCalled();

    tocar(uno("puesta-ir-dolor"));
    expect(ir).toHaveBeenCalledTimes(1);
    expect(ir.mock.calls[0]![0]).toMatchObject({ id: "dolor", panel: "salud_anamnesis", accion: "Ver salud" });
    // Una línea en orden no lleva a ningún lado.
    expect(uno("puesta-ir-semana")).toBeNull();
  });

  it("desde acá no se marca el dolor como atendido: la línea solo lleva a Salud", () => {
    montar(panel({ onIrAPanel: () => {} }));
    const controles = [...uno("puesta-linea-dolor")!.querySelectorAll("button, [role='button'], input, select")];
    expect(controles.map((c) => c.textContent)).toEqual(["Ver salud: Dolor moderado sin atender"]);
    expect([...caja.querySelectorAll("button")].some((b) => /atendid|resuelt|marcar/i.test(`${b.textContent} ${b.title}`))).toBe(false);
  });

  it("una línea cuyo panel está oculto no lleva botón; sin a dónde ir, ninguna", () => {
    montar(panel({ puesta: puesta({ rutina: null }), onIrAPanel: () => {}, panelALaVista: (id) => id !== "salud_anamnesis" }));
    expect(uno("puesta-ir-dolor")).toBeNull();
    expect(uno("puesta-ir-rutina")).not.toBeNull();
    expect(uno("puesta-linea-dolor")!.textContent).toContain("Dolor moderado sin atender");
    desmontar();

    montar(panel());
    expect(caja.querySelectorAll(".s-puesta__ir")).toHaveLength(0);
  });

  it("no lleva la marca «Dato nuevo» del prototipo ni la línea «entró a la app»", () => {
    montar(panel({ onIrAPanel: () => {} }));
    expect(caja.textContent).not.toMatch(/dato nuevo|entr[óo] a la app/i);
    expect(caja.querySelectorAll(".s-puesta__linea")).toHaveLength(5);
  });

  it("conserva plegar: el botón de la tarjeta avisa, y plegado muestra el resumen", () => {
    const plegar = vi.fn();
    montar(panel({ onToggleCollapse: plegar }));
    const boton = uno("collapse-btn-puesta_a_punto")!;
    expect(boton.getAttribute("aria-expanded")).toBe("true");
    expect(boton.getAttribute("aria-label")).toBe("Colapsar panel Puesta a punto");
    tocar(boton);
    expect(plegar).toHaveBeenCalledTimes(1);
    desmontar();

    montar(panel({ isCollapsed: true }));
    expect(uno("collapse-btn-puesta_a_punto")!.getAttribute("aria-expanded")).toBe("false");
    expect(uno("isla-collapsed-summary-puesta_a_punto")!.className).toContain("block");
    expect(uno("isla-collapsed-summary-puesta_a_punto")!.textContent).toBe("4 de 5 en orden. Lo único para revisar: dolor moderado sin atender.");
    expect(uno("puesta-lista")!.closest(".hidden")).not.toBeNull();
  });

  describe("volver a comprobar", () => {
    it("sin una recarga real de la ficha, el botón no existe", () => {
      montar(panel());
      expect(uno("puesta-recargar")).toBeNull();
      expect(caja.textContent).not.toContain("Volver a comprobar");
    });

    it("dispara la recarga una vez y, mientras dura, dice «Comprobando…» sin tocar las líneas", () => {
      const recargar = vi.fn();
      montar(panel({ onRecargar: recargar }));
      const boton = () => uno("puesta-recargar") as HTMLButtonElement;
      expect(boton().textContent).toBe("Volver a comprobar");
      expect(boton().disabled).toBe(false);
      tocar(boton());
      expect(recargar).toHaveBeenCalledTimes(1);

      act(() => raiz!.render(panel({ onRecargar: recargar, recargando: true })));
      expect(boton().textContent).toBe("Comprobando…");
      expect(boton().disabled).toBe(true);
      expect(boton().getAttribute("aria-busy")).toBe("true");
      expect(uno("puesta-lista")!.getAttribute("aria-busy")).toBe("true");
      // Nada de pasar línea por línea: cada una sigue con su estado real hasta que llegan los datos.
      expect([...caja.querySelectorAll<HTMLElement>(".s-puesta__linea")].map((l) => l.dataset.estado)).toEqual(["orden", "orden", "orden", "orden", "mirar"]);
      expect(uno("puesta-contador")!.textContent).toBe("4 de 5 en orden");
      tocar(boton());
      expect(recargar).toHaveBeenCalledTimes(1);
    });

    it("sin conexión el botón queda deshabilitado y lo dice", () => {
      const recargar = vi.fn();
      montar(panel({ onRecargar: recargar, sinConexion: true }));
      const boton = uno("puesta-recargar") as HTMLButtonElement;
      expect(boton.disabled).toBe(true);
      expect(boton.title).toBe("Sin conexión");
      expect(boton.textContent).toBe("Volver a comprobar");
      tocar(boton);
      expect(recargar).not.toHaveBeenCalled();
    });

    it("un solo anuncio para el lector de pantalla: el resultado, cuando termina", () => {
      const recargar = vi.fn();
      montar(panel({ onRecargar: recargar }));
      const anuncio = () => uno("puesta-anuncio")!;
      // Una sola región viva en todo el panel, y vacía hasta que alguien pide volver a comprobar.
      expect(caja.querySelectorAll("[role='status'], [aria-live], [role='alert']")).toHaveLength(1);
      expect(anuncio().textContent).toBe("");

      tocar(uno("puesta-recargar"));
      act(() => raiz!.render(panel({ onRecargar: recargar, recargando: true })));
      expect(anuncio().textContent).toBe("");

      act(() => raiz!.render(panel({ onRecargar: recargar, recargando: false, puesta: puesta({ dolor: null }) })));
      expect(anuncio().textContent).toBe("5 de 5 en orden. Todo en orden: no hay nada para revisar.");
      expect(caja.querySelectorAll("[role='status'], [aria-live], [role='alert']")).toHaveLength(1);
    });
  });

  it("mientras los datos de la ficha no llegaron muestra el esqueleto, sin contador ni líneas", () => {
    montar(panel({ estado: "cargando", puesta: null, onRecargar: () => {} }));
    expect(uno("puesta-cargando")!.getAttribute("aria-busy")).toBe("true");
    expect(uno("puesta-cargando")!.querySelectorAll(".s-esq").length).toBeGreaterThan(0);
    expect(uno("puesta-contador")).toBeNull();
    expect(uno("puesta-lista")).toBeNull();
    expect(uno("puesta-recargar")).toBeNull();
  });

  it("si la ficha no se pudo leer lo dice con «No pudimos…» y ofrece reintentar", () => {
    const recargar = vi.fn();
    montar(panel({ estado: "error", puesta: puesta(), onRecargar: recargar }));
    const error = uno("puesta-error")!;
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("No pudimos comprobar la puesta a punto.");
    // Con error no se muestra un resultado viejo como si fuera el de ahora.
    expect(uno("puesta-contador")).toBeNull();
    expect(uno("puesta-lista")).toBeNull();
    tocar(uno("puesta-reintentar"));
    expect(recargar).toHaveBeenCalledTimes(1);

    act(() => raiz!.render(panel({ estado: "error", puesta: puesta(), onRecargar: recargar, recargando: true })));
    expect(uno("puesta-reintentar")!.textContent).toBe("Reintentando…");
    expect((uno("puesta-reintentar") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("A · El panel, por dentro", () => {
  const fuente = fs.readFileSync(path.resolve(process.cwd(), "src/components/coach/student-detail/islas/isla-puesta-a-punto.tsx"), "utf8");
  const regla = fs.readFileSync(path.resolve(process.cwd(), "src/lib/puesta-a-punto.ts"), "utf8");

  it("arma la tarjeta con IslaCardShell y usa los controles de Studio", () => {
    expect(fuente).toContain("<IslaCardShell");
    expect(fuente).toContain("<StatusBadge");
    expect(fuente).toContain("<StudioButton");
    expect(fuente).toContain("<ErrorSeccion");
    expect(fuente).toContain("<Skeleton");
    expect(fuente).not.toMatch(/<(?:button|a|input|select)\b/);
  });

  it("no actúa una espera: ni temporizadores ni estados intermedios por línea", () => {
    for (const src of [fuente, regla]) {
      expect(src).not.toMatch(/setTimeout|setInterval|requestAnimationFrame/);
      expect(src).not.toMatch(/comprobando"|"espera"|data-recien/);
    }
  });

  it("no pide nada: ni el panel ni su regla tocan la red ni los stores", () => {
    for (const src of [fuente, regla]) {
      expect(src).not.toMatch(/supabase|\.rpc\(|fetch\(|use-coach-studio|use-cobros-store/);
    }
  });

  it("el CSS vive en la hoja de la ficha, con lo justo, y no hay hoja nueva", () => {
    const dir = path.resolve(process.cwd(), "src/app/(coach)/studio/v3");
    const hojasConPuesta = fs.readdirSync(dir).filter((f) => fs.readFileSync(path.join(dir, f), "utf8").includes(".s-puesta"));
    expect(hojasConPuesta).toEqual(["15-ficha-alumno.css"]);
    const definidas = new Set(leerCssStudioV3().match(/\.s-puesta[\w-]*/g) ?? []);
    const usadas = new Set((fuente.match(/s-puesta[\w-]*/g) ?? []).map((c) => `.${c}`));
    expect([...definidas].sort()).toEqual([...usadas].sort());
    // Lo que el prototipo traía y no va: la fila-botón, el punto «Dato nuevo», el anillo de la espera.
    for (const clase of [".s-puesta__accion", ".s-puesta__nuevo", ".s-puesta__anillo", ".s-puesta__ver"]) {
      expect(definidas.has(clase), clase).toBe(false);
    }
  });

  it("texto y evidencia cortan de renglón (columna angosta) y el título de los paneles deja lugar al encabezado pegajoso", () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/app/(coach)/studio/v3/15-ficha-alumno.css"), "utf8");
    const regla = (selector: string) => css.split("\n").join(" ").match(new RegExp(`${selector.replace(/[.[\]"=^-]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
    expect(regla(".s-puesta__rotulo")).toContain("overflow-wrap: anywhere");
    expect(regla(".s-puesta__dato")).toContain("overflow-wrap: anywhere");
    expect(regla(".s-puesta__linea")).toContain("minmax(0, 1fr)");
    expect(regla(".s-puesta__linea")).toContain("min-height: 3.5rem");
    expect(regla('.s-card[id^="isla-"]')).toContain("scroll-margin-top");
    expect(css).toMatch(/@container \(max-width: 21\.25rem\) \{\s*\.theme-studio\[data-v3\] \.s-puesta__linea/);
  });
});

/** Dos paneles de verdad y un botón que lleva a uno de ellos, como hace «Puesta a punto». */
function Banco({ destino }: { destino: string }) {
  const canvas = useCanvasFicha("coach-banco");
  return (
    <div>
      <button type="button" data-testid="ir" onClick={() => canvas.irAPanel(destino)}>
        ir
      </button>
      <button type="button" data-testid="ocultar" onClick={() => canvas.toggleIslandVisibility(destino)}>
        ocultar
      </button>
      <span data-testid="a-la-vista">{String(canvas.panelALaVista(destino))}</span>
      {canvas.visibleIslands[destino] !== false ? (
        <IslaCardShell id={destino} title="Salud" {...canvas.propsIsla(destino)}>
          <p>cuerpo</p>
        </IslaCardShell>
      ) : null}
    </div>
  );
}

describe("B · Ir a un panel desde otro", () => {
  const titulo = () => document.getElementById("isla-salud_anamnesis-titulo")!;
  const plegar = () => uno("collapse-btn-salud_anamnesis")!;

  it("el título de cada panel tiene id y recibe foco por código, sin entrar en el orden del tabulador", () => {
    montar(<Banco destino="salud_anamnesis" />);
    expect(titulo().tagName).toBe("H2");
    expect(titulo().textContent).toBe("Salud");
    expect(titulo().getAttribute("tabindex")).toBe("-1");
  });

  it("trae el panel a la vista y le pasa el foco a su título, sin tocar la URL ni el historial", () => {
    montar(<Banco destino="salud_anamnesis" />);
    const historial = history.length;
    tocar(uno("ir"));
    correrCuadros();
    const tarjeta = document.getElementById("isla-salud_anamnesis")!;
    expect(tarjeta.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(vi.mocked(tarjeta.scrollIntoView).mock.contexts[0]).toBe(tarjeta);
    // Sin `behavior`: no fuerza un desplazamiento animado a quien pidió menos movimiento.
    expect(tarjeta.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(document.activeElement).toBe(titulo());
    expect(location.hash).toBe("");
    expect(history.length).toBe(historial);
  });

  it("si el panel está plegado lo despliega antes de llevar el foco", () => {
    montar(<Banco destino="salud_anamnesis" />);
    tocar(plegar());
    expect(plegar().getAttribute("aria-expanded")).toBe("false");

    tocar(uno("ir"));
    // Desplegado ya en este render; el desplazamiento y el foco quedan para el cuadro siguiente.
    expect(plegar().getAttribute("aria-expanded")).toBe("true");
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    correrCuadros();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(titulo());

    // Ya desplegado, ir de nuevo no lo vuelve a plegar.
    tocar(uno("ir"));
    correrCuadros();
    expect(plegar().getAttribute("aria-expanded")).toBe("true");
  });

  it("a un panel oculto o que no existe no se va: no despliega, no desplaza, no mueve el foco", () => {
    montar(<Banco destino="salud_anamnesis" />);
    expect(uno("a-la-vista")!.textContent).toBe("true");
    tocar(uno("ocultar"));
    expect(uno("a-la-vista")!.textContent).toBe("false");
    tocar(uno("ir"));
    expect(cuadros).toHaveLength(0);
    desmontar();

    montar(<Banco destino="panel_que_no_existe" />);
    expect(uno("a-la-vista")!.textContent).toBe("false");
    tocar(uno("ir"));
    expect(cuadros).toHaveLength(0);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

const COACH = "00000000-0000-4000-8000-0000000a11c1";
const ALUMNO = "00000000-0000-4000-8000-0000000a11a1";
const PLAN = "40000000-0000-4000-8000-0000000a1101";

const alumno = {
  id: ALUMNO,
  nombre_completo: "Alumno Puesta",
  email: "alumno.puesta@gozster.local",
  telefono: null,
  estado_membresia: "ACTIVA",
  created_at: hace(140),
  updated_at: hace(140),
  profesor_asignado_id: COACH,
  rol: "ALUMNO",
  fecha_baja: null,
} as unknown as Perfil;

const rutina = {
  id: PLAN,
  alumno_id: ALUMNO,
  nombre: "Fuerza base",
  estado: "ACTIVO",
  fecha_inicio: hace(20).slice(0, 10),
  fecha_fin: "2027-02-17",
  created_at: hace(20),
  updated_at: hace(20),
} as unknown as PlanEntrenamiento;

const dolorPendiente: DolorActivo = {
  id: "dolor-puesta-1",
  alumno_id: ALUMNO,
  zona_articular: "HOMBRO",
  eva: 4,
  severidad: "MODERADO",
  nivel: "medio",
  estado: "PENDIENTE",
  es_sintoma_alarma: false,
  sintomas_alarma: [],
  fecha_reporte: hace(1),
  created_at: hace(1),
  updated_at: hace(1),
};

const cuestionario = { alumno_id: ALUMNO, completado_at: "2026-08-12T14:00:00Z" };

/** Lo que `ficha_alumno` ya dejó en el store cuando la ficha se abre (lo pide la vista de Studio, una vez). */
const bloquesFicha = (fechas: string[]) => ({
  estado: "listo" as const,
  adherencia: { fechas, primera: hace(120) },
  cuestionario: cuestionario as never,
  cuestionarioRequerido: true,
  totalSesiones: fechas.length,
  siguiente: null,
});

const respuestaFicha = (fechas: string[]) => ({
  historial: { filas: [], siguiente: null },
  adherencia: { fechas, primera: hace(120) },
  cuestionario,
  cuestionario_requerido: true,
  rutinas: { dias: [], ejercicios_en_rutina: [] },
  total_sesiones: fechas.length,
});

function propsFicha(cambios: Partial<StudentDetailProps> = {}): StudentDetailProps {
  return {
    alumno,
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: rutina,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    onOpenChat: vi.fn(),
    dolorActivo: dolorPendiente,
    onDolorEstadoChange: vi.fn(),
    currentUserId: COACH,
    currentUserRole: "ADMIN",
    ...cambios,
  };
}

async function abrirFicha(cambios: Partial<StudentDetailProps> = {}) {
  const props = propsFicha(cambios);
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  await act(async () => {
    raiz!.render(<StudentDetail {...props} />);
    await flush();
  });
  return props;
}

const lineasDeLaFicha = () =>
  [...caja.querySelectorAll<HTMLElement>(".s-puesta__linea")].map((l) => [
    l.dataset.testid!.replace("puesta-linea-", ""),
    l.dataset.estado,
    l.querySelector(".s-puesta__rotulo")!.firstChild!.textContent,
    l.querySelector(".s-puesta__dato")?.textContent ?? null,
  ]);

describe("C · En la ficha, con datos en vivo", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: HOY });
    red.estado.tablas = [];
    red.estado.rpc = [];
    red.estado.ficha = respuestaFicha([hace(1)]);
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      currentUserId: COACH,
      historialCargas: {},
      fichaAlumno: { [ALUMNO]: bloquesFicha([hace(1)]) },
      contrataciones: [
        { id: "contratacion-puesta-1", alumno_id: ALUMNO, estado: "VIGENTE", fecha_inicio: "2026-11-10", fecha_fin: "2026-12-10", actividad: "FUNCIONAL", precio_pactado: 30000 } as never,
      ],
      estadosAlumno: [{ alumno_id: ALUMNO, estado: "VENCIDA", al_dia: false } as never],
    });
  });

  it("arma las líneas con lo que la ficha ya tiene: cuota, rutina, semana, cuestionario y dolor", async () => {
    await abrirFicha();
    expect(lineasDeLaFicha()).toEqual([
      ["cuota", "falta", "Cuota vencida", "Venció 10 dic 2026"],
      ["rutina", "orden", "Rutina vigente", "Vence en 50 días"],
      ["semana", "orden", "Entrenó esta semana", "1 sesión"],
      ["cuestionario", "orden", "Cuestionario respondido", "Respondido 12 ago 2026"],
      ["dolor", "mirar", "Dolor moderado sin atender", "Hombro · EVA 4"],
    ]);
    expect(uno("puesta-contador")!.textContent).toBe("3 de 5 en orden");
    // Convive con el resumen de la ficha, que sigue igual.
    expect(uno("ficha-resumen")).not.toBeNull();
    expect(uno("ficha-resumen-cuota")!.textContent).toContain("Vencida");
    // Y va primero en la columna derecha, arriba de Salud.
    const derecha = [...uno("canvas-column-right")!.querySelectorAll<HTMLElement>(".s-card[id^='isla-']")].map((c) => c.id);
    expect(derecha.slice(0, 2)).toEqual(["isla-puesta_a_punto", "isla-salud_anamnesis"]);
  });

  it("la cuota se omite cuando la base la mandó en NULL, aunque el permiso del cliente diga que ve finanzas", async () => {
    await abrirFicha({ alumno: { ...alumno, cuota: null } as unknown as Perfil });
    expect(uno("puesta-linea-cuota")).toBeNull();
    expect(lineasDeLaFicha().map((l) => l[0])).toEqual(["rutina", "semana", "cuestionario", "dolor"]);
    expect(uno("puesta-contador")!.textContent).toBe("3 de 4 en orden");
    desmontar();

    // Con la cuota en la fila, la línea está.
    await abrirFicha({ alumno: { ...alumno, cuota: "VENCIDA" } as unknown as Perfil });
    expect(uno("puesta-linea-cuota")).not.toBeNull();
    expect(uno("puesta-contador")!.textContent).toBe("3 de 5 en orden");
  });

  it("un coach sin permiso para ver finanzas tampoco la ve, y ninguna línea lo lleva a Membresía", async () => {
    await abrirFicha({ currentUserRole: "ENTRENADOR", currentUserAccesoFinanciero: false });
    expect(uno("puesta-linea-cuota")).toBeNull();
    expect(uno("puesta-contador")!.textContent).toBe("3 de 4 en orden");
    expect(uno("isla-puesta-a-punto")!.textContent).not.toMatch(/cuota|membres|venci[óo] 10 dic/i);
    expect(uno("puesta-ir-cuota")).toBeNull();
  });

  it("alumno nuevo sin sesiones ni rutina: lo dice sin inventar un «sin entrenar»", async () => {
    useCoachStudioStore.setState({
      fichaAlumno: { [ALUMNO]: { estado: "listo", adherencia: { fechas: [], primera: null }, cuestionario: null, cuestionarioRequerido: true, totalSesiones: 0, siguiente: null } },
    });
    await abrirFicha({ alumno: { ...alumno, created_at: hace(2) }, rutinaActiva: null, dolorActivo: null });
    expect(lineasDeLaFicha().slice(1)).toEqual([
      ["rutina", "falta", "Sin rutina asignada", null],
      ["semana", "orden", "Alta reciente", "Todavía no entrenó"],
      ["cuestionario", "falta", "Cuestionario sin responder", "Pedido en el alta"],
      ["dolor", "orden", "Sin dolor pendiente", null],
    ]);
  });

  it("«Sin rutina» sigue la regla de Inicio: una rutina que no está activa no cuenta, la que ya conoce la fila del directorio sí", async () => {
    await abrirFicha({ rutinaActiva: { ...rutina, estado: "INACTIVO" } as PlanEntrenamiento });
    expect(lineasDeLaFicha()[1]).toEqual(["rutina", "falta", "Sin rutina asignada", null]);
    desmontar();

    // Las rutinas todavía no bajaron, pero la fila del directorio ya dice que tiene una activa.
    await abrirFicha({ rutinaActiva: null, alumno: { ...alumno, plan_activo: { id: PLAN, nombre: "Fuerza base" } } as unknown as Perfil });
    expect(lineasDeLaFicha()[1]).toEqual(["rutina", "orden", "Rutina vigente", null]);
  });

  it("«Ver salud» despliega Salud si estaba plegado y le pasa el foco; el dolor no cambia de estado", async () => {
    const props = await abrirFicha();
    const plegarSalud = () => uno("collapse-btn-salud_anamnesis")!;
    tocar(plegarSalud());
    expect(plegarSalud().getAttribute("aria-expanded")).toBe("false");

    tocar(uno("puesta-ir-dolor"));
    expect(plegarSalud().getAttribute("aria-expanded")).toBe("true");
    correrCuadros();
    const salud = document.getElementById("isla-salud_anamnesis")!;
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([salud]);
    expect(document.activeElement).toBe(document.getElementById("isla-salud_anamnesis-titulo"));
    expect(location.hash).toBe("");
    expect(props.onDolorEstadoChange).not.toHaveBeenCalled();
    expect(uno("puesta-linea-dolor")!.dataset.estado).toBe("mirar");
  });

  it("«Ver registros» lleva al panel Rutina en su pestaña Registros; «Ver rutina», a la rutina actual", async () => {
    // Las dos líneas tienen que estar pendientes para llevar acción: sin entrenar hace 20 días y rutina inactiva.
    useCoachStudioStore.setState({ fichaAlumno: { [ALUMNO]: bloquesFicha([hace(20)]) } });
    red.estado.ficha = respuestaFicha([hace(20)]);
    const props = await abrirFicha({ rutinaActiva: { ...rutina, estado: "INACTIVO" } as PlanEntrenamiento });
    tocar(uno("puesta-ir-semana"));
    expect(props.onTabChange).toHaveBeenLastCalledWith("registros_sesiones");
    correrCuadros();
    expect(document.activeElement).toBe(document.getElementById("isla-routine_workbench-titulo"));

    tocar(uno("puesta-ir-rutina"));
    expect(props.onTabChange).toHaveBeenLastCalledWith("rutina_actual");
  });

  it("«Volver a comprobar» hace un solo pedido, el de siempre (`ficha_alumno`), y actualiza las líneas al llegar", async () => {
    await abrirFicha();
    await act(flush);
    const antes = { rpc: red.estado.rpc.length, tablas: red.estado.tablas.length };
    let llegar: (data: unknown) => void = () => {};
    red.estado.ficha = new Promise((resolve) => {
      llegar = resolve;
    });

    const boton = () => uno("puesta-recargar") as HTMLButtonElement;
    expect(boton().textContent).toBe("Volver a comprobar");
    await act(async () => {
      boton().dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flush();
    });
    expect(boton().textContent).toBe("Comprobando…");
    expect(boton().disabled).toBe(true);
    expect(uno("puesta-anuncio")!.textContent).toBe("");
    // Lo que había sigue a la vista mientras se relee.
    expect(lineasDeLaFicha()[2]).toEqual(["semana", "orden", "Entrenó esta semana", "1 sesión"]);

    await act(async () => {
      llegar(respuestaFicha([hace(0), hace(1)]));
      await flush();
    });
    expect(red.estado.rpc.slice(antes.rpc)).toEqual(["ficha_alumno"]);
    expect(red.estado.tablas.slice(antes.tablas)).toEqual([]);
    expect(boton().textContent).toBe("Volver a comprobar");
    expect(boton().disabled).toBe(false);
    expect(lineasDeLaFicha()[2]).toEqual(["semana", "orden", "Entrenó esta semana", "2 sesiones"]);
    expect(uno("puesta-anuncio")!.textContent).toBe("3 de 5 en orden. Hay 2 cosas para revisar.");
  });

  it("si la relectura falla, el panel lo dice y deja reintentar", async () => {
    await abrirFicha();
    red.estado.ficha = Promise.reject(new Error("sin red"));
    await act(async () => {
      uno("puesta-recargar")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flush();
    });
    expect(uno("puesta-error")!.textContent).toContain("No pudimos comprobar la puesta a punto.");
    expect(uno("puesta-lista")).toBeNull();

    red.estado.ficha = respuestaFicha([hace(1)]);
    await act(async () => {
      uno("puesta-reintentar")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flush();
    });
    expect(uno("puesta-error")).toBeNull();
    expect(uno("puesta-contador")!.textContent).toBe("3 de 5 en orden");
  });

  it("sin ficha en vivo (demo) no hay nada que releer: el botón no está", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: false, fichaAlumno: {} });
    await abrirFicha({ alumno: { ...alumno, id: "alumno-demo-puesta" }, currentUserId: null, currentUserRole: null });
    expect(uno("puesta-lista")).not.toBeNull();
    expect(uno("puesta-recargar")).toBeNull();
  });

  it("el panel no suma ningún viaje: la ficha pide lo mismo con él a la vista que con él oculto", async () => {
    const pedidos = async (oculto: boolean) => {
      localStorage.clear();
      if (oculto) {
        localStorage.setItem(
          `gozster_canvas_layout_v2_${COACH}`,
          JSON.stringify({
            version: 2,
            leftColumn: ["routine_workbench", "metricas_1rm"],
            rightColumn: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
            visible: { puesta_a_punto: false },
          }),
        );
      }
      red.estado.rpc = [];
      red.estado.tablas = [];
      await abrirFicha();
      await act(flush);
      expect(uno("isla-puesta-a-punto") === null).toBe(oculto);
      const vistos = { rpc: [...red.estado.rpc], tablas: [...red.estado.tablas] };
      desmontar();
      return vistos;
    };
    await pedidos(true); // la primera apertura deja en memoria lo que no se vuelve a pedir
    const sinPanel = await pedidos(true);
    const conPanel = await pedidos(false);
    expect(conPanel).toEqual(sinPanel);
    expect(conPanel.rpc).not.toContain("ficha_alumno");
  });
});

describe("GOZS-1849 · Puesta a punto v10", () => {
  it("el medidor dice «N de M en orden» y avanza con lo que está en orden", () => {
    montar(panel());
    const medidor = uno("puesta-medidor") as HTMLProgressElement;
    expect(medidor.tagName).toBe("PROGRESS");
    expect(medidor.getAttribute("aria-label")).toBe("4 de 5 en orden");
    expect([medidor.value, medidor.max]).toEqual([4, 5]);
    desmontar();

    montar(panel({ puesta: puesta({ rutina: null, cuota: null }) }));
    const otro = uno("puesta-medidor") as HTMLProgressElement;
    expect([otro.value, otro.max]).toEqual([2, 4]);
  });

  it("la fila pendiente es la única con acción primaria; la falta y la para mirar la llevan", () => {
    montar(panel({ puesta: puesta({ rutina: null }), onIrAPanel: () => {} }));
    const conAccion = [...caja.querySelectorAll<HTMLElement>(".s-puesta__linea")]
      .filter((l) => l.querySelector(".s-puesta__ir .s-btn--primario"))
      .map((l) => [l.dataset.testid, l.dataset.estado]);
    expect(conAccion).toEqual([
      ["puesta-linea-rutina", "falta"],
      ["puesta-linea-dolor", "mirar"],
    ]);
    expect(caja.querySelectorAll(".s-puesta__ok")).toHaveLength(3);
  });

  it("todo en orden: lo dice con un aviso y no queda ningún botón de ir", () => {
    montar(panel({ puesta: puesta({ dolor: null }), onIrAPanel: () => {} }));
    expect(uno("puesta-todo-listo")!.textContent).toBe("Todo en orden" + "No hay nada para revisar.");
    expect(caja.querySelectorAll(".s-puesta__ir")).toHaveLength(0);
    desmontar();

    montar(panel({ onIrAPanel: () => {} }));
    expect(uno("puesta-todo-listo")).toBeNull();
  });

  it("sin conexión avisa que muestra lo último guardado y no deja volver a comprobar", () => {
    montar(panel({ sinConexion: true, onRecargar: () => {} }));
    expect(uno("puesta-sin-conexion")!.textContent).toBe("Sin conexión" + "Mostramos los últimos datos guardados.");
    expect((uno("puesta-recargar") as HTMLButtonElement).disabled).toBe(true);
    // Lo que había sigue a la vista.
    expect(caja.querySelectorAll(".s-puesta__linea")).toHaveLength(5);
    desmontar();

    montar(panel({ onRecargar: () => {} }));
    expect(uno("puesta-sin-conexion")).toBeNull();
  });

  it("error de lectura: un solo aviso con «Reintentar», sin medidor ni líneas", () => {
    const recargar = vi.fn();
    montar(panel({ estado: "error", puesta: null, onRecargar: recargar }));
    expect(uno("puesta-error")!.getAttribute("role")).toBe("alert");
    expect(uno("puesta-medidor")).toBeNull();
    expect(uno("puesta-lista")).toBeNull();
    tocar(uno("puesta-reintentar"));
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it("la hoja de la pieza no trae px, hex ni rgba literales", () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/app/(coach)/studio/v3/15-ficha-alumno.css"), "utf8");
    const bloque = css.slice(css.indexOf("/* ───────── Ir a un panel desde otro"));
    expect(bloque).toContain(".s-puesta__medidor");
    expect(bloque.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/\d+px|#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
