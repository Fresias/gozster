import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// «Ficha · personalizar paneles»: el coach reordena los paneles, les cambia el ancho (medio o entero) y los
// quita o vuelve a poner. La ficha de verdad, con la base simulada en memoria (una fila por entrenador), igual
// que en canvas-layout-entrenador-ficha-gozs-1590.spec.tsx.

const db = vi.hoisted(() => ({
  filas: new Map<string, unknown>(),
  uid: null as string | null,
  upserts: 0,
  lecturas: 0,
}));

vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => db.uid),
}));

vi.mock("@/lib/supabase/perezoso", async (importOriginal) => {
  const tabla = {
    select: () => ({
      eq: (_col: string, uid: string) => ({
        maybeSingle: async () => {
          db.lecturas += 1;
          return { data: db.filas.has(uid) ? { layout: db.filas.get(uid) } : null, error: null };
        },
      }),
    }),
    upsert: async (fila: { entrenador_id: string; layout: unknown }) => {
      db.upserts += 1;
      db.filas.set(fila.entrenador_id, JSON.parse(JSON.stringify(fila.layout)));
      return { error: null };
    },
  };
  return {
    ...(await importOriginal<typeof import("@/lib/supabase/perezoso")>()),
    obtenerSupabase: vi.fn(async () => ({ from: (t: string) => (t === "canvas_layout_entrenador" ? tabla : null) })),
  };
});

import { guardarComoClienteV2, parsearComoClienteV2 } from "@/__tests__/helpers/canvas-cliente-v2";
import { fireEvent, render, within, type RenderResult } from "@/test-utils/no-demo-literals";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { PANELES_FICHA } from "@/components/coach/student-detail/use-canvas-ficha";
import type { CanvasLayoutV3 } from "@/lib/canvas-layout-entrenador";
import type { Perfil } from "@/types/database.types";

const COACH = "coach-paneles";

const alumno: Perfil = {
  id: "alumno-paneles",
  nombre_completo: "Alumno Paneles",
  email: "alumno.paneles@gozster.local",
  telefono: null,
  estado_membresia: "ACTIVA",
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
  profesor_asignado_id: COACH,
  rol: "ALUMNO",
  fecha_baja: null,
};

const props: StudentDetailProps = {
  alumno,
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
};

let storage: Record<string, string>;
const localStorageFalso = {
  getItem: (k: string) => (k in storage ? storage[k]! : null),
  setItem: (k: string, v: string) => {
    storage[k] = String(v);
  },
  removeItem: (k: string) => {
    delete storage[k];
  },
};

/** id del panel → `data-testid` de su tarjeta. */
const ISLA: Record<string, string> = {
  routine_workbench: "isla-routine-workbench",
  metricas_1rm: "isla-metricas-1rm",
  puesta_a_punto: "isla-puesta-a-punto",
  salud_anamnesis: "isla-salud-anamnesis",
  administracion: "isla-administrativa",
  activity_feed: "isla-activity-feed",
};
const IDS = Object.keys(ISLA);
const deHoy = (ids: readonly string[] | undefined) => (ids ?? []).filter((id) => IDS.includes(id));

// Este spec conoce los seis paneles de la grilla de cuando se escribió. Si otra pieza suma uno, acá arranca
// quitado (como si el coach lo hubiera ocultado): no es vecino de nadie ni cuenta en los anuncios, y lo que
// se prueba de estos seis no cambia. Hoy la lista está vacía y la ficha arranca sin nada guardado.
const AJENOS = PANELES_FICHA.filter((id) => id !== "timeline" && !IDS.includes(id));
const AJENOS_QUITADOS = Object.fromEntries(AJENOS.map((id) => [id, false]));

/** Los paneles tal como están en el DOM, de arriba abajo: el orden en que se leen y se tabulan. */
function ordenDom(r: RenderResult): string[] {
  const html = r.getByTestId("student-detail-grid-columns").outerHTML;
  return IDS.map((id) => ({ id, pos: html.indexOf(`data-testid="${ISLA[id]}"`) }))
    .filter((x) => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((x) => x.id);
}

/**
 * La ficha como se ve: los hijos de la grilla, en orden. `a b | c d` es un bloque de dos columnas y `[a]` un
 * panel a lo ancho.
 */
function ver(r: RenderResult): string {
  const grilla = r.getByTestId("student-detail-grid-columns");
  const hijos = grilla.childNodes as unknown as Array<{ getAttribute: (n: string) => string | null; outerHTML: string }>;
  const dentro = (html: string) =>
    IDS.map((id) => ({ id, pos: html.indexOf(`data-testid="${ISLA[id]}"`) }))
      .filter((x) => x.pos >= 0)
      .sort((a, b) => a.pos - b.pos)
      .map((x) => x.id)
      .join(" ");
  const partes: string[] = [];
  for (const hijo of hijos) {
    const testId = hijo.getAttribute("data-testid") ?? "";
    if (testId.startsWith("canvas-column-left")) partes.push(`${dentro(hijo.outerHTML)} |`);
    else if (testId.startsWith("canvas-column-right")) partes[partes.length - 1] += ` ${dentro(hijo.outerHTML)}`;
    else if (testId.startsWith("canvas-row-")) partes.push(`[${dentro(hijo.outerHTML)}]`);
    else throw new Error(`hijo inesperado en la grilla: ${testId}`);
  }
  return partes.map((p) => p.trim()).join(" / ");
}

const POR_DEFECTO = "routine_workbench metricas_1rm | puesta_a_punto salud_anamnesis administracion activity_feed";

const abrirFicha = () => render(<StudentDetail {...props} />);
const personalizar = (r: RenderResult) => fireEvent.click(r.getByRole("button", { name: "Personalizar el orden de los paneles" }));
const asa = (r: RenderResult, id: string) => r.getByTestId(`drag-handle-${id}`);
const botonAncho = (r: RenderResult, id: string) => r.getByTestId(`ancho-${id}`);
const tecla = (r: RenderResult, id: string, key: string, shiftKey = false) => fireEvent.keyDown(asa(r, id), { key, shiftKey });
const anuncio = (r: RenderResult) => r.getByTestId("student-detail-live-announcer").textContent;
const guardado = () => db.filas.get(COACH) as CanvasLayoutV3 | undefined;

/** Abre la ficha con relojes falsos, espera la lectura de la base y entra a Personalizar. */
async function fichaEnPersonalizar(): Promise<RenderResult> {
  vi.useFakeTimers();
  const ficha = abrirFicha();
  await vi.advanceTimersByTimeAsync(0);
  personalizar(ficha);
  return ficha;
}
const esperarGuardado = () => vi.advanceTimersByTimeAsync(1000);

/** Hace de cuenta que la ventana tiene (o no) lugar para dos columnas. */
function ventana(dosColumnas: boolean | null) {
  const window = { localStorage: localStorageFalso } as Record<string, unknown>;
  if (dosColumnas !== null) {
    window.matchMedia = (consulta: string) => ({ matches: consulta === "(min-width: 960px)" ? dosColumnas : false });
  }
  vi.stubGlobal("window", window);
}

beforeEach(() => {
  db.filas.clear();
  db.uid = COACH;
  db.upserts = 0;
  db.lecturas = 0;
  storage = {};
  vi.stubGlobal("localStorage", localStorageFalso);
  ventana(true);
  if (AJENOS.length > 0) db.filas.set(COACH, { version: 3, leftColumn: [], rightColumn: [], visible: AJENOS_QUITADOS });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Personalizar paneles · ancho medio o entero, con el botón", () => {
  it("GIVEN la ficha por defecto WHEN entro a Personalizar THEN cada panel ofrece su ancho, sin presionar, y la ficha no cambió", async () => {
    const ficha = await fichaEnPersonalizar();
    expect(ver(ficha)).toBe(POR_DEFECTO);
    for (const id of IDS) {
      expect(botonAncho(ficha, id).getAttribute("aria-pressed"), id).toBe("false");
      expect(botonAncho(ficha, id).getAttribute("aria-label")).toMatch(/^Panel .+ a lo ancho$/);
    }
    expect(db.upserts).toBe(0);
  });

  it("GIVEN un panel del medio de su columna WHEN lo paso a lo ancho THEN ocupa las dos columnas, debajo del bloque, y se anuncia", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "metricas_1rm"));

    expect(ver(ficha)).toBe("routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed / [metricas_1rm]");
    expect(botonAncho(ficha, "metricas_1rm").getAttribute("aria-pressed")).toBe("true");
    expect(botonAncho(ficha, "metricas_1rm").getAttribute("title")).toBe("Volver a su columna");
    expect(anuncio(ficha)).toBe("Panel Cargas y 1RM a lo ancho: ocupa las dos columnas");
    // La fila a lo ancho toma las doce columnas de la grilla.
    expect(ficha.getByTestId("canvas-row-metricas_1rm").getAttribute("class")).toContain("min-[960px]:col-span-12");
  });

  it("GIVEN el primer panel de su columna WHEN lo paso a lo ancho THEN sube arriba del bloque (no deja media columna vacía)", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "routine_workbench"));
    expect(ver(ficha)).toBe("[routine_workbench] / metricas_1rm | puesta_a_punto salud_anamnesis administracion activity_feed");
  });

  it("GIVEN un panel a lo ancho WHEN vuelvo a tocar su botón THEN vuelve a su columna y la ficha queda como estaba", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "salud_anamnesis"));
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto / [salud_anamnesis] / | administracion activity_feed");

    fireEvent.click(botonAncho(ficha, "salud_anamnesis"));
    expect(ver(ficha)).toBe(POR_DEFECTO);
    expect(botonAncho(ficha, "salud_anamnesis").getAttribute("aria-pressed")).toBe("false");
    expect(anuncio(ficha)).toBe("Panel Salud y molestias a medio ancho: vuelve a la columna derecha");
  });

  it("GIVEN un cambio de ancho WHEN pasa la pausa THEN se guarda una vez, en la forma v3, y en otra PC se ve igual", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "metricas_1rm"));
    expect(db.upserts).toBe(0);
    await esperarGuardado();
    expect(db.upserts).toBe(1);
    expect(guardado()).toMatchObject({ version: 3, widths: { metricas_1rm: "entero", routine_workbench: "medio" } });
    // El panel a lo ancho sigue en su columna de origen; dónde corta lo dice el orden de lectura.
    expect(deHoy(guardado()?.leftColumn)).toEqual(["routine_workbench", "metricas_1rm"]);
    expect(deHoy(guardado()?.rightColumn)).toEqual(["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
    expect(guardado()?.order?.[0]).toBe("timeline");
    expect(deHoy(guardado()?.order)).toEqual(["routine_workbench", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed", "metricas_1rm"]);
    ficha.unmount();
    vi.useRealTimers();

    storage = {}; // otra PC: sin caché local
    const otraPc = abrirFicha();
    await vi.waitFor(() =>
      expect(ver(otraPc)).toBe("routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed / [metricas_1rm]"),
    );
    // Leer no escribe.
    expect(db.upserts).toBe(1);
  });

  it("GIVEN lo mismo solo en la caché local (sin sesión) WHEN abro la ficha THEN también se ve a lo ancho", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "administracion"));
    await esperarGuardado();
    ficha.unmount();
    vi.useRealTimers();

    db.uid = null;
    db.filas.clear();
    const sinRed = abrirFicha();
    expect(ver(sinRed)).toBe("routine_workbench metricas_1rm | puesta_a_punto salud_anamnesis / [administracion] / | activity_feed");
  });
});

describe("Personalizar paneles · el orden en que se ve es el orden del DOM", () => {
  it("GIVEN paneles a lo ancho mezclados con bloques THEN el DOM va de arriba abajo: bloque, entero, bloque; sin altos fijos ni posiciones a mano", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "salud_anamnesis"));
    expect(ordenDom(ficha)).toEqual(["routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);

    const grilla = ficha.getByTestId("student-detail-grid-columns");
    const hijos = (grilla.childNodes as unknown as Array<{ getAttribute: (n: string) => string | null }>).map((h) => h.getAttribute("data-testid"));
    expect(hijos).toEqual(["canvas-column-left", "canvas-column-right", "canvas-row-salud_anamnesis", "canvas-column-left-3", "canvas-column-right-3"]);
    const html = grilla.outerHTML;
    // El lugar de cada tramo lo da el flujo de la grilla: nada de `grid-row`, `order` ni altos en línea.
    expect(html).not.toMatch(/grid-row|grid-auto-flow|dense|order-\d|row-span|style="[^"]*(?:height|grid)/);
    expect(grilla.getAttribute("class")).toContain("grid grid-cols-1 min-[960px]:grid-cols-12");
  });

  it("GIVEN la ficha sin paneles a lo ancho THEN el DOM es el de siempre: una columna izquierda de 8 y una derecha de 4", async () => {
    const ficha = await fichaEnPersonalizar();
    const grilla = ficha.getByTestId("student-detail-grid-columns");
    expect((grilla.childNodes as unknown as unknown[]).length).toBe(2);
    expect(ficha.getByTestId("canvas-column-left").getAttribute("class")).toContain("col-span-1 min-[960px]:col-span-8");
    expect(ficha.getByTestId("canvas-column-right").getAttribute("class")).toContain("col-span-1 min-[960px]:col-span-4");
  });

  it("GIVEN todos los paneles a lo ancho THEN van uno debajo del otro y la grilla conserva sus dos columnas (vacías)", async () => {
    const ficha = await fichaEnPersonalizar();
    for (const id of IDS) fireEvent.click(botonAncho(ficha, id));
    expect(ver(ficha).startsWith("[routine_workbench] / [metricas_1rm] / [puesta_a_punto]")).toBe(true);
    expect(ordenDom(ficha)).toHaveLength(6);
    expect(ficha.queryByTestId("canvas-column-left")).not.toBeNull();
    expect(ficha.queryByTestId("canvas-column-right")).not.toBeNull();
  });
});

describe("Personalizar paneles · con el teclado, desde el asa", () => {
  it("GIVEN el asa de un panel WHEN aprieto Mayús con flecha derecha THEN pasa a lo ancho, y con flecha izquierda vuelve", async () => {
    const ficha = await fichaEnPersonalizar();
    tecla(ficha, "administracion", "ArrowRight", true);
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto salud_anamnesis / [administracion] / | activity_feed");
    expect(anuncio(ficha)).toBe("Panel Gestión administrativa a lo ancho: ocupa las dos columnas");

    // Ya está a lo ancho: otra vez no cambia nada ni vuelve a anunciar.
    tecla(ficha, "administracion", "ArrowRight", true);
    expect(anuncio(ficha)).toBe("Panel Gestión administrativa a lo ancho: ocupa las dos columnas");

    tecla(ficha, "administracion", "ArrowLeft", true);
    expect(ver(ficha)).toBe(POR_DEFECTO);
    await esperarGuardado();
    expect(guardado()?.widths).toMatchObject({ administracion: "medio" });
  });

  it("GIVEN las flechas sin Mayús THEN siguen moviendo el panel como antes: arriba, abajo y de columna", async () => {
    const ficha = await fichaEnPersonalizar();
    tecla(ficha, "metricas_1rm", "ArrowUp");
    expect(ver(ficha)).toBe("metricas_1rm routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed");
    expect(anuncio(ficha)).toBe("Panel Cargas y 1RM movido hacia arriba: lugar 1 de 2 en la columna izquierda");

    tecla(ficha, "metricas_1rm", "ArrowRight");
    expect(ver(ficha)).toBe("routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed metricas_1rm");
    expect(anuncio(ficha)).toBe("Panel Cargas y 1RM movido a la columna derecha: lugar 5 de 5 en la columna derecha");

    tecla(ficha, "metricas_1rm", "ArrowLeft");
    tecla(ficha, "routine_workbench", "ArrowDown");
    expect(ver(ficha)).toBe("metricas_1rm routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed");
  });

  it("GIVEN un panel a lo ancho en el medio WHEN muevo un panel medio contra él THEN lo salta y queda en el otro bloque", async () => {
    const ficha = await fichaEnPersonalizar();
    tecla(ficha, "salud_anamnesis", "ArrowRight", true);
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto / [salud_anamnesis] / | administracion activity_feed");

    tecla(ficha, "administracion", "ArrowUp");
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto administracion / [salud_anamnesis] / | activity_feed");
    tecla(ficha, "metricas_1rm", "ArrowDown");
    expect(ver(ficha)).toBe("routine_workbench | puesta_a_punto administracion / [salud_anamnesis] / metricas_1rm | activity_feed");
  });

  it("GIVEN un panel a lo ancho WHEN lo subo o lo bajo THEN pasa de un salto el bloque de dos columnas; de costado no se mueve", async () => {
    const ficha = await fichaEnPersonalizar();
    tecla(ficha, "salud_anamnesis", "ArrowRight", true);
    tecla(ficha, "salud_anamnesis", "ArrowUp");
    expect(ver(ficha)).toBe("[salud_anamnesis] / routine_workbench metricas_1rm | puesta_a_punto administracion activity_feed");
    expect(anuncio(ficha)).toBe("Panel Salud y molestias movido hacia arriba: a lo ancho");

    const antes = ver(ficha);
    tecla(ficha, "salud_anamnesis", "ArrowUp"); // ya está arriba de todo
    tecla(ficha, "salud_anamnesis", "ArrowLeft");
    tecla(ficha, "salud_anamnesis", "ArrowRight");
    expect(ver(ficha)).toBe(antes);

    tecla(ficha, "salud_anamnesis", "ArrowDown");
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto administracion activity_feed / [salud_anamnesis]");
  });

  it("GIVEN un movimiento que no existe (el primero hacia arriba) THEN no cambia nada, no anuncia y no guarda", async () => {
    const ficha = await fichaEnPersonalizar();
    const previo = anuncio(ficha);
    tecla(ficha, "routine_workbench", "ArrowUp");
    tecla(ficha, "activity_feed", "ArrowDown");
    tecla(ficha, "routine_workbench", "ArrowLeft");
    expect(ver(ficha)).toBe(POR_DEFECTO);
    expect(anuncio(ficha)).toBe(previo);
    await esperarGuardado();
    expect(db.upserts).toBe(0);
  });

  it("GIVEN el asa THEN conserva su nombre y su `data-testid`, y tiene id propio para devolverle el foco", async () => {
    const ficha = await fichaEnPersonalizar();
    for (const id of IDS) {
      expect(asa(ficha, id).getAttribute("aria-label"), id).toMatch(/^Arrastrar panel /);
      expect(asa(ficha, id).getAttribute("id")).toBe(`isla-${id}-asa`);
      expect(botonAncho(ficha, id).getAttribute("id")).toBe(`isla-${id}-ancho`);
      expect(ficha.queryByTestId(`collapse-btn-${id}`), id).not.toBeNull();
    }
  });
});

describe("Personalizar paneles · una sola región viva", () => {
  it("GIVEN la ficha en Personalizar THEN los anuncios van a la región de siempre y la banda no es otra región viva", async () => {
    const ficha = await fichaEnPersonalizar();
    const banda = ficha.getByTestId("banner-modo-canvas").outerHTML;
    expect(banda).not.toMatch(/aria-live|role="status"|role="alert"/);
    const grilla = ficha.getByTestId("student-detail-grid-columns").outerHTML;
    // Las islas pueden traer su propio aviso de carga; lo que no hay es otra región para la personalización.
    expect(grilla).not.toMatch(/data-testid="[^"]*announcer/);
    expect(ficha.getAllByTestId("student-detail-live-announcer")).toHaveLength(1);
    const region = ficha.getByTestId("student-detail-live-announcer");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("aria-atomic")).toBe("true");
  });

  it("GIVEN el mismo anuncio dos veces seguidas THEN el texto de la región cambia igual, para que se vuelva a leer", async () => {
    const ficha = await fichaEnPersonalizar();
    const plegar = () => fireEvent.click(ficha.getByTestId("collapse-btn-metricas_1rm"));
    plegar();
    const primero = anuncio(ficha);
    expect(primero).toBe("Panel Cargas y 1RM colapsado");
    plegar();
    plegar();
    expect(anuncio(ficha)).toBe("Panel Cargas y 1RM colapsado");

    // Dos anuncios idénticos de verdad: restablecer dos veces.
    const restablecer = () => fireEvent.click(ficha.getByRole("button", { name: "Restablecer" }));
    restablecer();
    const uno = anuncio(ficha);
    restablecer();
    const dos = anuncio(ficha);
    expect(uno.trim()).toBe("Orden de los paneles restablecido");
    expect(dos.trim()).toBe("Orden de los paneles restablecido");
    expect(dos).not.toBe(uno);
  });
});

describe("Personalizar paneles · quitar y volver a poner", () => {
  it("GIVEN un panel WHEN lo quito desde su encabezado THEN sale de la ficha, queda para agregar en la banda y se guarda oculto", async () => {
    const ficha = await fichaEnPersonalizar();
    expect(ficha.queryByTestId("agregar-panel-salud_anamnesis")).toBeNull();
    if (AJENOS.length === 0) expect(ficha.queryByTestId("paneles-para-agregar")).toBeNull();

    fireEvent.click(ficha.getByTestId("quitar-salud_anamnesis"));
    expect(ficha.queryByTestId("isla-salud-anamnesis")).toBeNull();
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto administracion activity_feed");
    expect(anuncio(ficha)).toBe("Panel Salud y molestias oculto");

    const ficha_agregar = ficha.getByTestId("agregar-panel-salud_anamnesis");
    expect(ficha_agregar.getAttribute("aria-label")).toBe("Agregar panel Salud y molestias");
    expect(ficha_agregar.getAttribute("id")).toBe("agregar-panel-salud_anamnesis");
    expect(ficha_agregar.textContent).toBe("Salud y molestias");

    await esperarGuardado();
    expect(guardado()?.visible).toMatchObject({ salud_anamnesis: false });
    // No se pierde su lugar: sigue en su columna, donde estaba.
    expect(deHoy(guardado()?.rightColumn)).toEqual(["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
  });

  it("GIVEN un panel quitado WHEN lo agrego desde la banda THEN vuelve a su lugar y la banda deja de ofrecerlo", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(ficha.getByTestId("quitar-salud_anamnesis"));
    fireEvent.click(ficha.getByTestId("agregar-panel-salud_anamnesis"));
    expect(ver(ficha)).toBe(POR_DEFECTO);
    expect(anuncio(ficha)).toBe("Panel Salud y molestias visible");
    expect(ficha.queryByTestId("agregar-panel-salud_anamnesis")).toBeNull();
    if (AJENOS.length === 0) expect(ficha.queryByTestId("paneles-para-agregar")).toBeNull();
    await esperarGuardado();
    expect(guardado()?.visible).toMatchObject({ salud_anamnesis: true });
  });

  it("GIVEN un panel a lo ancho quitado THEN no deja un corte: el bloque se vuelve a juntar, y al volver trae su ancho", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "salud_anamnesis"));
    fireEvent.click(ficha.getByTestId("quitar-salud_anamnesis"));
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto administracion activity_feed");
    fireEvent.click(ficha.getByTestId("agregar-panel-salud_anamnesis"));
    expect(ver(ficha)).toBe("routine_workbench metricas_1rm | puesta_a_punto / [salud_anamnesis] / | administracion activity_feed");
  });

  it("GIVEN paneles quitados THEN «Personalizar paneles» del menú los cuenta, y lo oculto desde el diálogo también se ofrece en la banda", async () => {
    db.filas.set(COACH, { version: 2, leftColumn: ["routine_workbench", "metricas_1rm"], rightColumn: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"], visible: { ...AJENOS_QUITADOS, timeline: false, activity_feed: false } });
    vi.useFakeTimers();
    const ficha = render(<StudentDetail {...props} headerMenuOpen />);
    await vi.advanceTimersByTimeAsync(0);
    const total = PANELES_FICHA.length;
    expect(ficha.getByTestId("btn-configurar-islas").textContent).toBe(`Personalizar paneles (${total - 2 - AJENOS.length}/${total})`);
    personalizar(ficha);
    const grupo = ficha.getByTestId("paneles-para-agregar");
    expect(grupo.getAttribute("role")).toBe("group");
    expect(grupo.getAttribute("aria-label")).toBe("Paneles quitados");
    const ofrecidos = within(grupo)
      .getAllByRole("button")
      .filter((b) => ["agregar-panel-timeline", "agregar-panel-activity_feed"].includes(b.getAttribute("data-testid") ?? ""));
    expect(ofrecidos.map((b) => b.textContent)).toEqual(["Sesiones", "Actividad"]);
    // El nombre de cada ficha incluye lo que se lee en ella.
    expect(ofrecidos.map((b) => b.getAttribute("aria-label"))).toEqual(["Agregar panel Sesiones", "Agregar panel Actividad"]);
    // «Sesiones» no está en la grilla: su ficha dice dónde se la va a encontrar.
    expect(ofrecidos.map((b) => b.getAttribute("title"))).toEqual(["Se ve en la pestaña Registros de la rutina", null]);
  });

  it("GIVEN fuera de Personalizar THEN ningún panel muestra asa, ancho ni quitar, y la banda no está", async () => {
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    for (const id of IDS) {
      expect(ficha.queryByTestId(`drag-handle-${id}`), id).toBeNull();
      expect(ficha.queryByTestId(`ancho-${id}`), id).toBeNull();
      expect(ficha.queryByTestId(`quitar-${id}`), id).toBeNull();
    }
    expect(ficha.queryByTestId("banner-modo-canvas")).toBeNull();
  });
});

describe("Personalizar paneles · levantar un panel con el asa y apoyarlo (reordenar con el dedo)", () => {
  const levantado = (r: RenderResult, id: string) => r.getByTestId(ISLA[id]!).getAttribute("data-arrastrando") === "true";

  it("GIVEN un toque en el asa THEN el panel queda levantado (marcado en el asa y en la tarjeta) y se anuncia cómo seguir", async () => {
    const ficha = await fichaEnPersonalizar();
    for (const id of IDS) expect(asa(ficha, id).getAttribute("aria-pressed"), id).toBe("false");

    fireEvent.click(asa(ficha, "activity_feed"));
    expect(asa(ficha, "activity_feed").getAttribute("aria-pressed")).toBe("true");
    expect(levantado(ficha, "activity_feed")).toBe(true);
    expect(IDS.filter((id) => levantado(ficha, id))).toEqual(["activity_feed"]);
    expect(anuncio(ficha)).toBe("Panel Actividad levantado. Elegí el asa de otro panel para dejarlo debajo, o la suya para apoyarlo.");
    // Levantar no mueve ni guarda nada.
    expect(ver(ficha)).toBe(POR_DEFECTO);
    await esperarGuardado();
    expect(db.upserts).toBe(0);
  });

  it("GIVEN un panel levantado WHEN toco el asa de otro THEN queda debajo de ese, en su columna, y se guarda", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(asa(ficha, "activity_feed"));
    fireEvent.click(asa(ficha, "routine_workbench"));

    expect(ver(ficha)).toBe("routine_workbench activity_feed metricas_1rm | puesta_a_punto salud_anamnesis administracion");
    expect(anuncio(ficha)).toBe("Panel Actividad quedó debajo de Rutina");
    expect(IDS.some((id) => levantado(ficha, id))).toBe(false);
    await esperarGuardado();
    expect(deHoy(guardado()?.leftColumn)).toEqual(["routine_workbench", "activity_feed", "metricas_1rm"]);
  });

  it("GIVEN un panel levantado WHEN toco su propia asa o aprieto Esc THEN se apoya donde estaba", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(asa(ficha, "metricas_1rm"));
    fireEvent.click(asa(ficha, "metricas_1rm"));
    expect(levantado(ficha, "metricas_1rm")).toBe(false);
    expect(anuncio(ficha)).toBe("Panel Cargas y 1RM apoyado en su lugar");

    fireEvent.click(asa(ficha, "metricas_1rm"));
    expect(levantado(ficha, "metricas_1rm")).toBe(true);
    tecla(ficha, "metricas_1rm", "Escape");
    expect(levantado(ficha, "metricas_1rm")).toBe(false);
    expect(ver(ficha)).toBe(POR_DEFECTO);
  });

  it("GIVEN un panel levantado WHEN lo muevo con las flechas THEN se mueve y sigue levantado", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(asa(ficha, "metricas_1rm"));
    tecla(ficha, "metricas_1rm", "ArrowUp");
    expect(ver(ficha)).toBe("metricas_1rm routine_workbench | puesta_a_punto salud_anamnesis administracion activity_feed");
    expect(levantado(ficha, "metricas_1rm")).toBe(true);
  });

  it("GIVEN un panel levantado WHEN salgo de Personalizar, restablezco o lo quito THEN nada queda levantado", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(asa(ficha, "metricas_1rm"));
    fireEvent.click(ficha.getByRole("button", { name: "Listo" }));
    expect(levantado(ficha, "metricas_1rm")).toBe(false);
    personalizar(ficha);
    expect(asa(ficha, "metricas_1rm").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(asa(ficha, "metricas_1rm"));
    fireEvent.click(ficha.getByRole("button", { name: "Restablecer" }));
    expect(IDS.some((id) => levantado(ficha, id))).toBe(false);

    fireEvent.click(asa(ficha, "salud_anamnesis"));
    fireEvent.click(ficha.getByTestId("quitar-salud_anamnesis"));
    fireEvent.click(ficha.getByTestId("agregar-panel-salud_anamnesis"));
    expect(levantado(ficha, "salud_anamnesis")).toBe(false);
  });
});

describe("Personalizar paneles · una sola columna (celular y ventana angosta)", () => {
  it("GIVEN menos de 960 px WHEN pido el ancho con el teclado THEN no cambia nada ni se guarda: ahí el ancho no aplica", async () => {
    ventana(false);
    const ficha = await fichaEnPersonalizar();
    const previo = anuncio(ficha);
    tecla(ficha, "metricas_1rm", "ArrowRight", true);
    expect(ver(ficha)).toBe(POR_DEFECTO);
    expect(anuncio(ficha)).toBe(previo);
    await esperarGuardado();
    expect(db.upserts).toBe(0);
  });

  it("GIVEN menos de 960 px THEN reordenar sigue andando: con las flechas y levantando con el asa", async () => {
    ventana(false);
    const ficha = await fichaEnPersonalizar();
    tecla(ficha, "metricas_1rm", "ArrowUp");
    expect(ordenDom(ficha).slice(0, 2)).toEqual(["metricas_1rm", "routine_workbench"]);
    fireEvent.click(asa(ficha, "activity_feed"));
    fireEvent.click(asa(ficha, "metricas_1rm"));
    expect(ordenDom(ficha).slice(0, 3)).toEqual(["metricas_1rm", "activity_feed", "routine_workbench"]);
  });

  it("GIVEN un panel guardado a lo ancho desde la PC WHEN se abre en una columna THEN se lee en el mismo orden y no pierde su ancho al reordenar", async () => {
    db.filas.set(COACH, {
      version: 3,
      leftColumn: ["routine_workbench", "metricas_1rm"],
      rightColumn: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
      order: ["timeline", "routine_workbench", "puesta_a_punto", "salud_anamnesis", "metricas_1rm", "administracion", "activity_feed"],
      widths: { metricas_1rm: "entero" },
      visible: AJENOS_QUITADOS,
    });
    ventana(false);
    const ficha = await fichaEnPersonalizar();
    expect(ordenDom(ficha)).toEqual(["routine_workbench", "puesta_a_punto", "salud_anamnesis", "metricas_1rm", "administracion", "activity_feed"]);
    tecla(ficha, "activity_feed", "ArrowUp");
    await esperarGuardado();
    expect(guardado()?.widths).toMatchObject({ metricas_1rm: "entero" });
  });

  it("GIVEN la banda THEN la ayuda del teclado no se ofrece en el celular y la del ancho solo donde hay dos columnas", async () => {
    const ficha = await fichaEnPersonalizar();
    const ayuda = ficha.getByTestId("ayuda-paneles-teclado");
    expect(ayuda.getAttribute("class")).toContain("max-md:hidden");
    expect(ayuda.outerHTML).toMatch(/<span class="max-\[959px\]:hidden">[^<]*<kbd class="s-kbd">Mayús<\/kbd>/);
  });
});

describe("Personalizar paneles · v10 (GOZS-1856): el asa se describe con la ayuda del teclado", () => {
  it("GIVEN Personalizar THEN cada asa tiene `aria-describedby` a la ayuda del teclado, que existe y nombra las teclas", async () => {
    const ficha = await fichaEnPersonalizar();
    const ayuda = ficha.getByTestId("ayuda-paneles-teclado");
    expect(ayuda.id).toBe("ayuda-paneles-teclado");
    expect(ayuda.textContent).toContain("las flechas lo mueven");
    for (const id of IDS) {
      if (!ficha.queryByTestId(`drag-handle-${id}`)) continue;
      expect(asa(ficha, id).getAttribute("aria-describedby"), id).toBe(ayuda.id);
    }
  });
});

describe("Personalizar paneles · la ayuda dice solo lo que existe", () => {
  it("GIVEN la banda THEN nombra el asa, levantar y apoyar, quitar, las flechas, Mayús y Esc; no promete lo que la ficha no hace", async () => {
    const ficha = await fichaEnPersonalizar();
    const texto = ficha.getByTestId("banner-modo-canvas").textContent.replace(/\s+/g, " ");
    expect(texto).toContain("Estás personalizando la ficha.");
    expect(texto).toContain("Arrastrá los paneles desde su asa");
    expect(texto).toContain("levantarlo");
    expect(texto).toContain("quitarlos");
    expect(texto).toContain("Se guarda solo en tu cuenta, para todas las fichas.");
    expect(texto).toContain("las flechas lo mueven");
    expect(texto).toMatch(/Mayús con flecha derecha lo pasa a lo ancho y con flecha izquierda lo devuelve a su columna/);
    expect(texto).toMatch(/Esc apoya el que esté levantado/);
    // Lo que traía el prototipo y acá no existe.
    expect(texto).not.toMatch(/Espacio|deja todo como estaba|deshac|\bcol\b/i);
    expect(ficha.getByTestId("banner-modo-canvas").outerHTML).not.toMatch(/[←→↑↓]/);
  });
});

describe("Personalizar paneles · una pestaña con la versión anterior sigue abierta", () => {
  it("GIVEN un layout v3 con paneles a lo ancho WHEN el cliente viejo lo lee y guarda encima THEN la ficha nueva conserva paneles, orden y lo oculto", async () => {
    const ficha = await fichaEnPersonalizar();
    fireEvent.click(botonAncho(ficha, "metricas_1rm"));
    fireEvent.click(ficha.getByTestId("quitar-activity_feed"));
    tecla(ficha, "administracion", "ArrowUp");
    await esperarGuardado();
    ficha.unmount();
    vi.useRealTimers();

    // La pestaña vieja lo lee sin descartarlo, con todos los paneles.
    const leido = parsearComoClienteV2(guardado());
    expect(leido).not.toBeNull();
    expect(deHoy([...leido!.leftColumn, ...leido!.rightColumn]).sort()).toEqual([...IDS].sort());

    // El coach mueve algo ahí y esa pestaña guarda encima, en su forma (v2).
    db.filas.set(COACH, JSON.parse(JSON.stringify(guardarComoClienteV2(guardado(), (c) => ({ left: [...c.left].reverse(), right: c.right })))));

    storage = {};
    const nueva = abrirFicha();
    await vi.waitFor(() => expect(db.lecturas).toBeGreaterThanOrEqual(2));
    await vi.waitFor(() =>
      expect(ver(nueva)).toBe("metricas_1rm routine_workbench | puesta_a_punto administracion salud_anamnesis"),
    );
    // Lo oculto sigue oculto; lo único que se fue es el ancho, que ese cliente no sabe escribir.
    expect(nueva.queryByTestId("isla-activity-feed")).toBeNull();
    expect(nueva.queryByTestId("canvas-row-metricas_1rm")).toBeNull();
  });
});
