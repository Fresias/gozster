import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Un panel nuevo de la ficha («Puesta a punto») le tiene que aparecer también a quien ya personalizó la suya.
// La base se simula en memoria, igual que en canvas-layout-entrenador-ficha-gozs-1590.spec.tsx.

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

import { fireEvent, render, within, type RenderResult } from "@/test-utils/no-demo-literals";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { ConfigurarIslasDialog } from "@/components/coach/student-detail/configurar-islas-dialog";
import { NOMBRE_PANEL, PANELES_FICHA, type CanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import { parsearComoClienteV2 } from "@/__tests__/helpers/canvas-cliente-v2";
import { parsearCanvasLayout, type CanvasLayoutV2 } from "@/lib/canvas-layout-entrenador";
import { reconciliarColumnas } from "@/lib/canvas-paneles-ficha";
import type { Perfil } from "@/types/database.types";

const COACH = "coach-reconciliacion";
const CLAVE_CACHE = "gozster_canvas_layout_v2_default";

/** El layout por defecto de antes de «Puesta a punto», y el de hoy. */
const VIEJO = { left: ["routine_workbench", "metricas_1rm"], right: ["salud_anamnesis", "administracion", "activity_feed"] };
const VIGENTE = { left: ["routine_workbench", "metricas_1rm"], right: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"] };

describe("Paneles de la ficha · reconciliar lo guardado con la lista vigente (función pura)", () => {
  it("a quien guardó el orden de antes, el panel nuevo le entra en su lugar por defecto", () => {
    expect(reconciliarColumnas(VIEJO, VIGENTE)).toEqual(VIGENTE);
  });

  it("lo que el coach eligió no cambia de columna ni de orden: lo nuevo solo se intercala", () => {
    const suyo = { left: ["metricas_1rm"], right: ["activity_feed", "routine_workbench", "administracion", "salud_anamnesis"] };
    const salida = reconciliarColumnas(suyo, VIGENTE);
    expect(salida).toEqual({ left: ["metricas_1rm"], right: ["puesta_a_punto", "activity_feed", "routine_workbench", "administracion", "salud_anamnesis"] });
    // Quitando lo nuevo queda exactamente lo guardado.
    expect({ left: salida.left.filter((id) => id !== "puesta_a_punto"), right: salida.right.filter((id) => id !== "puesta_a_punto") }).toEqual(suyo);
  });

  it("un panel que ya está (en cualquier columna, aunque el coach lo haya movido) no se duplica ni se mueve", () => {
    const movido = { left: ["routine_workbench", "puesta_a_punto", "metricas_1rm"], right: ["salud_anamnesis", "administracion", "activity_feed"] };
    expect(reconciliarColumnas(movido, VIGENTE)).toEqual(movido);
    expect(reconciliarColumnas(VIGENTE, VIGENTE)).toEqual(VIGENTE);
  });

  it("con la columna vacía o más corta que su lugar, entra al final", () => {
    expect(reconciliarColumnas({ left: [...VIEJO.left, ...VIEJO.right], right: [] }, VIGENTE).right).toEqual(["puesta_a_punto"]);
    const porDefecto = { left: ["a", "b", "c", "nuevo"], right: [] };
    expect(reconciliarColumnas({ left: ["b"], right: ["a", "c"] }, porDefecto)).toEqual({ left: ["b", "nuevo"], right: ["a", "c"] });
  });

  it("varios paneles nuevos entran cada uno en su columna y en su lugar", () => {
    const porDefecto = { left: ["nuevo_izq", "routine_workbench", "metricas_1rm"], right: ["puesta_a_punto", "salud_anamnesis", "nuevo_der"] };
    expect(reconciliarColumnas({ left: ["metricas_1rm", "routine_workbench"], right: ["salud_anamnesis"] }, porDefecto)).toEqual({
      left: ["nuevo_izq", "metricas_1rm", "routine_workbench"],
      right: ["puesta_a_punto", "salud_anamnesis", "nuevo_der"],
    });
  });

  it("un id que este cliente no conoce (lo guardó una versión más nueva) se conserva donde está", () => {
    const delFuturo = { left: ["routine_workbench", "panel_futuro", "metricas_1rm"], right: ["salud_anamnesis", "administracion", "activity_feed"] };
    const salida = reconciliarColumnas(delFuturo, VIGENTE);
    expect(salida.left).toEqual(delFuturo.left);
    expect(salida.right).toEqual(VIGENTE.right);
  });

  it("no cambia ni lo guardado ni el orden por defecto, y devuelve listas nuevas", () => {
    const guardado = structuredClone(VIEJO);
    const porDefecto = structuredClone(VIGENTE);
    const salida = reconciliarColumnas(guardado, porDefecto);
    expect(guardado).toEqual(VIEJO);
    expect(porDefecto).toEqual(VIGENTE);
    expect(salida.left).not.toBe(guardado.left);
    expect(salida.right).not.toBe(guardado.right);
  });
});

describe("Paneles de la ficha · «Puesta a punto» está registrado como panel", () => {
  it("tiene nombre, y la lista de paneles (la que cuenta «Personalizar paneles») lo incluye", () => {
    expect(NOMBRE_PANEL.puesta_a_punto).toBe("Puesta a punto");
    expect(PANELES_FICHA).toContain("puesta_a_punto");
    // Ocho desde «Ejercicios por día» (panel nuevo, convive con «Cargas y 1RM»).
    expect(NOMBRE_PANEL.ejercicios_por_dia).toBe("Ejercicios por día");
    expect(PANELES_FICHA).toContain("ejercicios_por_dia");
    expect(PANELES_FICHA).toHaveLength(8);
    expect(PANELES_FICHA.every((id) => Boolean(NOMBRE_PANEL[id]))).toBe(true);
  });

  it("«Personalizar paneles» lo lista con los demás, uno por panel, y lo muestra destildado si está oculto", () => {
    const canvas = {
      isConfigModalOpen: true,
      setIsConfigModalOpen: () => {},
      visibleIslands: { puesta_a_punto: false },
      toggleIslandVisibility: () => {},
      mostrarTodas: () => {},
    } as unknown as CanvasFicha;
    const html = renderToStaticMarkup(<ConfigurarIslasDialog canvas={canvas} />);
    for (const id of PANELES_FICHA) expect(html, id).toContain(`>${NOMBRE_PANEL[id]}<`);
    const casillas = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
    expect(casillas).toHaveLength(PANELES_FICHA.length);
    // Solo «Puesta a punto» (la última fila) está destildada.
    expect(casillas.map((c) => /\schecked(?:=""|\s|>)/.test(c))).toEqual([true, true, true, true, true, true, true, false]);
  });
});

const alumno: Perfil = {
  id: "alumno-reconciliacion",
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

const layout = (left: string[], right: string[], extra: Partial<CanvasLayoutV2> = {}) => ({
  version: 2,
  leftColumn: left,
  rightColumn: right,
  collapsed: {},
  visible: {},
  feedRail: false,
  ...extra,
});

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

const ISLAS = ["isla-routine-workbench", "isla-metricas-1rm", "isla-ejercicios-por-dia", "isla-puesta-a-punto", "isla-salud-anamnesis", "isla-activity-feed", "isla-administrativa"];

/** Orden de las islas en una columna, tal como se ven. */
function ordenColumna(r: RenderResult, columna: "left" | "right"): string[] {
  const html = r.getByTestId(`canvas-column-${columna}`).outerHTML;
  return ISLAS.map((id) => ({ id, pos: html.indexOf(`data-testid="${id}"`) }))
    .filter((x) => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((x) => x.id);
}

/** Cuántos bloques dibuja una columna (uno por panel, con su paso de la cascada). */
const bloquesDe = (r: RenderResult, columna: "left" | "right") =>
  r.getByTestId(`canvas-column-${columna}`).outerHTML.match(/data-vt-cascada=/g)?.length ?? 0;

const abrirFicha = () => render(<StudentDetail {...props} />);
const guardado = () => db.filas.get(COACH) as CanvasLayoutV2 | undefined;

/** Mueve «Cargas y 1RM» un lugar hacia arriba con el teclado, como en Personalizar. */
function subirCargas(ficha: RenderResult) {
  fireEvent.click(ficha.getByRole("button", { name: "Personalizar el orden de los paneles" }));
  const isla = within(ficha.getByTestId("isla-metricas-1rm"));
  fireEvent.keyDown(isla.getByRole("button", { name: /^Arrastrar panel/ }), { key: "ArrowUp" });
}

describe("Paneles de la ficha · la ficha reconcilia al cargar lo guardado", () => {
  beforeEach(() => {
    db.filas.clear();
    db.uid = COACH;
    db.upserts = 0;
    db.lecturas = 0;
    storage = {};
    vi.stubGlobal("localStorage", localStorageFalso);
    vi.stubGlobal("window", { localStorage: localStorageFalso });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("GIVEN un coach sin nada guardado WHEN abre la ficha THEN «Puesta a punto» va primero en la columna derecha, arriba de Salud", async () => {
    const ficha = abrirFicha();
    await vi.waitFor(() => expect(db.lecturas).toBe(1));
    // «Ejercicios por día» (panel nuevo) va en la columna izquierda, debajo de «Cargas y 1RM».
    expect(ordenColumna(ficha, "left")).toEqual(["isla-routine-workbench", "isla-metricas-1rm", "isla-ejercicios-por-dia"]);
    expect(ordenColumna(ficha, "right")).toEqual(["isla-puesta-a-punto", "isla-salud-anamnesis", "isla-administrativa", "isla-activity-feed"]);
    // Convive con el resumen: no lo reemplaza.
    expect(ficha.queryByTestId("ficha-resumen")).not.toBeNull();
  });

  it("GIVEN un coach que personalizó su ficha antes del panel (fila en la base) WHEN la abre THEN el panel le aparece en su lugar por defecto y su orden queda igual", async () => {
    db.filas.set(COACH, layout(["metricas_1rm", "routine_workbench"], ["activity_feed", "salud_anamnesis", "administracion"]));
    const ficha = abrirFicha();
    // Su orden (Cargas arriba de Rutina) queda igual; «Ejercicios por día» entra en su lugar por defecto (tercero).
    await vi.waitFor(() =>
      expect(ordenColumna(ficha, "left")).toEqual(["isla-metricas-1rm", "isla-routine-workbench", "isla-ejercicios-por-dia"]),
    );
    expect(ordenColumna(ficha, "right")).toEqual(["isla-puesta-a-punto", "isla-activity-feed", "isla-salud-anamnesis", "isla-administrativa"]);
    // Leer no escribe: no hay un viaje más por abrir la ficha.
    expect(db.upserts).toBe(0);
    expect(guardado()).toMatchObject({ rightColumn: ["activity_feed", "salud_anamnesis", "administracion"] });
  });

  it("GIVEN lo mismo solo en la caché local (sin red todavía) WHEN abre la ficha THEN también le aparece", () => {
    db.uid = null; // sin sesión: queda la caché
    storage[CLAVE_CACHE] = JSON.stringify(layout(["metricas_1rm"], ["routine_workbench", "administracion", "salud_anamnesis", "activity_feed"]));
    const ficha = abrirFicha();
    // La columna izquierda quedó más corta que el lugar por defecto: «Ejercicios por día» entra al final.
    expect(ordenColumna(ficha, "left")).toEqual(["isla-metricas-1rm", "isla-ejercicios-por-dia"]);
    expect(ordenColumna(ficha, "right")).toEqual(["isla-puesta-a-punto", "isla-routine-workbench", "isla-administrativa", "isla-salud-anamnesis", "isla-activity-feed"]);
  });

  // Reescrito con «Ficha · personalizar paneles»: lo que se guarda es ahora la forma v3 (la v2 más el ancho por
  // panel). Lo que el caso cuidaba sigue en pie y se comprueba con el lector de la versión anterior: un cliente
  // viejo lo lee y encuentra todos los paneles en las dos columnas de siempre.
  it("GIVEN el panel ya reconciliado WHEN el coach cambia algo THEN se guarda con el panel adentro, en la forma v3 que un cliente v2 sigue leyendo", async () => {
    db.filas.set(COACH, layout(["routine_workbench", "metricas_1rm"], ["salud_anamnesis", "administracion", "activity_feed"]));
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    subirCargas(ficha);
    await vi.advanceTimersByTimeAsync(1000);

    expect(db.upserts).toBe(1);
    expect(guardado()).toMatchObject({
      version: 3,
      leftColumn: ["metricas_1rm", "routine_workbench", "ejercicios_por_dia"],
      rightColumn: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
    });
    // Un cliente viejo lo sigue leyendo: las dos columnas están, con todos los paneles.
    expect(parsearComoClienteV2(guardado())).toMatchObject({
      leftColumn: ["metricas_1rm", "routine_workbench", "ejercicios_por_dia"],
      rightColumn: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
    });
    expect(parsearCanvasLayout(guardado())).not.toBeNull();
  });

  it("GIVEN un coach que ocultó «Puesta a punto» WHEN vuelve a abrir la ficha THEN sigue oculto: no vuelve a entrar", async () => {
    db.filas.set(
      COACH,
      layout(["routine_workbench", "metricas_1rm"], ["salud_anamnesis", "puesta_a_punto", "administracion", "activity_feed"], {
        visible: { puesta_a_punto: false },
      }),
    );
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    expect(ficha.queryByTestId("isla-puesta-a-punto")).toBeNull();
    expect(ordenColumna(ficha, "right")).toEqual(["isla-salud-anamnesis", "isla-administrativa", "isla-activity-feed"]);

    // Y al guardar otro cambio queda una sola vez, donde él lo dejó, todavía oculto.
    subirCargas(ficha);
    await vi.advanceTimersByTimeAsync(1000);
    expect(guardado()?.rightColumn).toEqual(["salud_anamnesis", "puesta_a_punto", "administracion", "activity_feed"]);
    expect(guardado()?.visible?.puesta_a_punto).toBe(false);
  });

  it("GIVEN un layout guardado por una versión más nueva (un panel que acá no existe) WHEN este cliente lo abre y guarda THEN no lo pierde ni deja un hueco", async () => {
    db.filas.set(
      COACH,
      layout(["routine_workbench", "panel_futuro", "metricas_1rm"], ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"], {
        visible: { panel_futuro: false },
        collapsed: { panel_futuro: true },
      }),
    );
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    // Se dibujan solo los paneles que este cliente conoce: sin bloque vacío en el medio.
    // «Ejercicios por día» (que ese layout tampoco traía) entra en su lugar por defecto, el tercero de la columna.
    expect(ordenColumna(ficha, "left")).toEqual(["isla-routine-workbench", "isla-ejercicios-por-dia", "isla-metricas-1rm"]);
    expect(bloquesDe(ficha, "left")).toBe(3);
    expect(bloquesDe(ficha, "right")).toBe(4);

    subirCargas(ficha);
    await vi.advanceTimersByTimeAsync(1000);
    expect(guardado()?.leftColumn).toContain("panel_futuro");
    // Los dos de siempre, el del futuro y «Ejercicios por día».
    expect(guardado()?.leftColumn).toContain("ejercicios_por_dia");
    expect(guardado()?.leftColumn).toHaveLength(4);
    expect(guardado()?.visible).toMatchObject({ panel_futuro: false });
    expect(guardado()?.collapsed).toMatchObject({ panel_futuro: true });
  });

  it("GIVEN un layout del futuro con un panel visible que acá no existe WHEN se dibuja THEN tampoco deja un bloque vacío", async () => {
    db.filas.set(COACH, layout(["routine_workbench", "metricas_1rm"], ["puesta_a_punto", "panel_futuro", "salud_anamnesis", "administracion", "activity_feed"]));
    const ficha = abrirFicha();
    await vi.waitFor(() => expect(db.lecturas).toBe(1));
    await Promise.resolve();
    expect(bloquesDe(ficha, "right")).toBe(4);
  });

  it("GIVEN paneles ocultos WHEN se abre el menú THEN el contador cuenta sobre los ocho paneles que existen acá", async () => {
    db.filas.set(
      COACH,
      layout(VIGENTE.left, VIGENTE.right, { visible: { puesta_a_punto: false, panel_futuro: false } }),
    );
    const ficha = render(<StudentDetail {...props} headerMenuOpen />);
    await vi.waitFor(() => expect(ficha.queryByTestId("isla-puesta-a-punto")).toBeNull());
    // Siete de ocho (ocho desde «Ejercicios por día»): el oculto resta; el panel de otra versión no cuenta ni para un lado ni para el otro.
    expect(ficha.getByTestId("btn-configurar-islas").textContent).toBe("Personalizar paneles (7/8)");
  });

  it("GIVEN «Restablecer» WHEN se guarda el orden por defecto THEN incluye el panel nuevo, a la vista y desplegado", async () => {
    vi.useFakeTimers();
    const ficha = abrirFicha();
    await vi.advanceTimersByTimeAsync(0);
    fireEvent.click(ficha.getByRole("button", { name: "Personalizar el orden de los paneles" }));
    fireEvent.click(ficha.getByRole("button", { name: "Restablecer" }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(guardado()).toMatchObject({
      leftColumn: [...VIGENTE.left, "ejercicios_por_dia"],
      rightColumn: VIGENTE.right,
      visible: { puesta_a_punto: true, ejercicios_por_dia: true },
      collapsed: { puesta_a_punto: false, ejercicios_por_dia: false },
    });
    expect(guardado()?.order).toContain("puesta_a_punto");
    expect(guardado()?.order).toContain("ejercicios_por_dia");
  });
});
