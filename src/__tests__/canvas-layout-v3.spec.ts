import { beforeEach, describe, expect, it, vi } from "vitest";

// Layout v3 de la ficha (la v2 más el ancho por panel): lectura tolerante de las dos formas, paso de v2 a v3,
// compatibilidad con un cliente de la versión anterior y tope de tamaño de la fila.

const red = vi.hoisted(() => ({ uid: "coach-v3" as string | null, upserts: [] as unknown[] }));

vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  resolverUsuarioSesionLocal: vi.fn(async () => red.uid),
}));
vi.mock("@/lib/supabase/perezoso", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/perezoso")>()),
  obtenerSupabase: vi.fn(async () => ({
    from: () => ({
      upsert: async (fila: { layout: unknown }) => {
        red.upserts.push(fila.layout);
        return { error: null };
      },
    }),
  })),
}));

import { COLUMNAS_V2, guardarComoClienteV2, parsearComoClienteV2 } from "@/__tests__/helpers/canvas-cliente-v2";
import {
  ANCHO_PANEL_POR_DEFECTO,
  PANELES_FICHA,
  disposicionDesdeLayout,
  layoutDeDisposicion,
} from "@/components/coach/student-detail/use-canvas-ficha";
import {
  TOPE_LAYOUT_BYTES,
  guardarCanvasLayoutEntrenador,
  layoutDentroDelTope,
  parsearCanvasLayout,
  type CanvasLayoutV3,
} from "@/lib/canvas-layout-entrenador";
import { anchosDe, cambiarAnchoPanel, columnasDe, moverPanel, tramosDe, type PanelFicha } from "@/lib/canvas-paneles-ficha";

const IZQ = ["routine_workbench", "metricas_1rm"];
const DER = ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"];
const todos = (valor: boolean) => Object.fromEntries(PANELES_FICHA.map((id) => [id, valor]));

// Los seis paneles de la grilla cuando se escribió este spec. Si otra pieza suma un panel, la reconciliación lo
// mete en toda ficha: las comparaciones miran solo estos seis, así un panel nuevo (medio) no las rompe.
const DE_HOY = [...IZQ, ...DER];
const deHoy = (ids: readonly string[]) => ids.filter((id) => DE_HOY.includes(id));
const columnasDeHoy = (paneles: readonly PanelFicha[]) => ({ left: deHoy(columnasDe(paneles).left), right: deHoy(columnasDe(paneles).right) });

/** Un layout guardado por la versión anterior, con el orden y lo oculto de un coach. */
const V2_DE_UN_COACH = {
  version: 2,
  leftColumn: ["metricas_1rm", "salud_anamnesis"],
  rightColumn: ["activity_feed", "routine_workbench", "administracion", "puesta_a_punto"],
  order: ["timeline", "metricas_1rm", "salud_anamnesis", "activity_feed", "routine_workbench", "administracion", "puesta_a_punto"],
  collapsed: { ...todos(false), salud_anamnesis: true },
  visible: { ...todos(true), administracion: false, timeline: false },
  feedRail: true,
};

const leer = (valor: unknown) => {
  const layout = parsearCanvasLayout(valor);
  if (!layout) throw new Error("no se pudo leer el layout");
  return layout;
};
const ver = (paneles: readonly PanelFicha[]) =>
  tramosDe(paneles, (id) => DE_HOY.includes(id))
    .map((t) => (t.tipo === "entero" ? `[${t.id}]` : `${t.left.join(" ")} | ${t.right.join(" ")}`))
    .join(" / ");
/** La ficha por defecto con algunos paneles a lo ancho, tal como la deja el coach. */
const fichaCon = (...enteros: string[]) =>
  enteros.reduce<PanelFicha[]>(
    (d, id) => cambiarAnchoPanel(d, id, "entero") ?? d,
    disposicionDesdeLayout(leer({ leftColumn: IZQ, rightColumn: DER })),
  );
const guardar = (paneles: readonly PanelFicha[], visible = todos(true), collapsed = todos(false)) =>
  JSON.parse(JSON.stringify(layoutDeDisposicion(paneles, collapsed, false, visible))) as CanvasLayoutV3;

describe("Layout v3 · lectura tolerante de las dos formas", () => {
  it("lee un layout v2 tal como lo guardó la versión anterior y lo entrega como v3, sin anchos", () => {
    const layout = leer(V2_DE_UN_COACH);
    expect(layout).toMatchObject({
      version: 3,
      leftColumn: V2_DE_UN_COACH.leftColumn,
      rightColumn: V2_DE_UN_COACH.rightColumn,
      order: V2_DE_UN_COACH.order,
      collapsed: V2_DE_UN_COACH.collapsed,
      visible: V2_DE_UN_COACH.visible,
      feedRail: true,
    });
    expect(layout.widths).toBeUndefined();
  });

  it("lee un layout v3 con el ancho de cada panel", () => {
    const layout = leer({ ...V2_DE_UN_COACH, version: 3, widths: { metricas_1rm: "entero", activity_feed: "medio" } });
    expect(layout.widths).toEqual({ metricas_1rm: "entero", activity_feed: "medio" });
  });

  it("sin las dos columnas no es un layout (ni v2 ni v3), y lo que no es un objeto tampoco", () => {
    for (const valor of [null, undefined, "x", 3, [], {}, { leftColumn: IZQ }, { rightColumn: DER }, { leftColumn: IZQ, rightColumn: [1] }, { leftColumn: "a", rightColumn: DER }, { widths: { metricas_1rm: "entero" }, order: IZQ }]) {
      expect(parsearCanvasLayout(valor), JSON.stringify(valor)).toBeNull();
    }
  });

  it("valida contra listas cerradas: anchos `medio` o `entero`, booleanos donde van booleanos", () => {
    const layout = leer({
      leftColumn: IZQ,
      rightColumn: DER,
      widths: { routine_workbench: "entero", metricas_1rm: 12, salud_anamnesis: "completo", administracion: null, activity_feed: "medio" },
      collapsed: { routine_workbench: true, metricas_1rm: "sí", salud_anamnesis: 1 },
      visible: { administracion: false, activity_feed: "false", puesta_a_punto: null },
      feedRail: "true",
      order: "timeline",
      otraCosa: { loQueSea: true },
    });
    expect(layout.widths).toEqual({ routine_workbench: "entero", activity_feed: "medio" });
    expect(layout.collapsed).toEqual({ routine_workbench: true });
    expect(layout.visible).toEqual({ administracion: false });
    expect(layout.feedRail).toBeUndefined();
    expect(layout.order).toBeUndefined();
    expect(Object.keys(layout).sort()).toEqual(["collapsed", "feedRail", "leftColumn", "order", "rightColumn", "version", "visible", "widths"]);
  });

  it("descarta ids que no tienen forma de id y los repetidos; conserva los de una versión más nueva", () => {
    const layout = leer({
      leftColumn: ["routine_workbench", "<img src=x>", "", "Con Mayúsculas", "panel_futuro", "routine_workbench", "x".repeat(41)],
      rightColumn: ["salud_anamnesis", "panel_futuro", "__proto__", "otro-panel-2"],
      widths: { panel_futuro: "entero", "<script>": "entero", otro_panel: "entero", ["y".repeat(60)]: "medio" },
      visible: { panel_futuro: false, "con espacio": false },
      order: ["timeline", "panel_futuro", "panel_futuro", "NO", "routine_workbench"],
    });
    expect(layout.leftColumn).toEqual(["routine_workbench", "panel_futuro"]);
    expect(layout.rightColumn).toEqual(["salud_anamnesis", "otro-panel-2"]);
    expect(layout.widths).toEqual({ panel_futuro: "entero", otro_panel: "entero" });
    expect(layout.visible).toEqual({ panel_futuro: false });
    expect(layout.order).toEqual(["timeline", "panel_futuro", "routine_workbench"]);
  });

  it("acota la cantidad de paneles: una lista enorme no pasa entera", () => {
    const muchos = Array.from({ length: 500 }, (_, i) => `panel_${i}`);
    const layout = leer({ leftColumn: muchos, rightColumn: muchos.map((id) => `${id}_b`), order: muchos });
    expect(layout.leftColumn.length + layout.rightColumn.length).toBeLessThanOrEqual(48);
    expect(layout.order!.length).toBeLessThanOrEqual(49);
  });
});

describe("Layout v3 · paso de v2 a v3", () => {
  it("conserva de cada coach las columnas, el orden, lo plegado y lo oculto; todos los paneles nacen medios", () => {
    const layout = leer(V2_DE_UN_COACH);
    const ficha = disposicionDesdeLayout(layout);
    expect(columnasDeHoy(ficha)).toEqual({ left: V2_DE_UN_COACH.leftColumn, right: V2_DE_UN_COACH.rightColumn });
    expect(ficha.filter((p) => DE_HOY.includes(p.id)).every((p) => p.ancho === "medio")).toBe(true);
    expect(tramosDe(ficha, (id) => DE_HOY.includes(id))).toHaveLength(1);
    // Lo plegado y lo oculto viajan aparte, sin cambios.
    expect(layout.collapsed).toEqual(V2_DE_UN_COACH.collapsed);
    expect(layout.visible).toEqual(V2_DE_UN_COACH.visible);

    // Y al guardar el primer cambio queda en la forma v3, con todo lo suyo adentro.
    const guardado = guardar(moverPanel(ficha, "salud_anamnesis", "arriba")!, V2_DE_UN_COACH.visible, V2_DE_UN_COACH.collapsed);
    expect(guardado).toMatchObject({
      version: 3,
      visible: { administracion: false, timeline: false },
      collapsed: { salud_anamnesis: true },
    });
    expect(deHoy(guardado.leftColumn)).toEqual(["salud_anamnesis", "metricas_1rm"]);
    expect(deHoy(guardado.rightColumn)).toEqual(V2_DE_UN_COACH.rightColumn);
    expect(DE_HOY.map((id) => guardado.widths![id])).toEqual(Array(6).fill("medio"));
  });

  it("el ancho por defecto de cada panel sale de una sola tabla: los seis de hoy nacen medios (la ficha se ve igual que antes)", () => {
    const enGrilla = PANELES_FICHA.filter((id) => id !== "timeline");
    // La tabla solo nombra paneles de la grilla, con anchos de la lista cerrada. Un panel sin línea nace medio.
    expect(Object.keys(ANCHO_PANEL_POR_DEFECTO).filter((id) => !enGrilla.includes(id))).toEqual([]);
    expect(Object.values(ANCHO_PANEL_POR_DEFECTO).filter((a) => a !== "medio" && a !== "entero")).toEqual([]);
    expect(DE_HOY.map((id) => ANCHO_PANEL_POR_DEFECTO[id])).toEqual(Array(6).fill("medio"));
    const porDefecto = disposicionDesdeLayout(leer({ leftColumn: [], rightColumn: [] }));
    expect(ver(porDefecto)).toBe(`${IZQ.join(" ")} | ${DER.join(" ")}`);
    // Toda la grilla está en la ficha por defecto, cada panel con el ancho de la tabla (o medio).
    expect(porDefecto.map((p) => p.id).sort()).toEqual([...enGrilla].sort());
    expect(porDefecto.every((p) => p.ancho === (ANCHO_PANEL_POR_DEFECTO[p.id] ?? "medio"))).toBe(true);
  });

  it("un layout v2 anterior a un panel lo recibe por reconciliación, en su lugar y con su ancho por defecto", () => {
    const sinPuesta = leer({ version: 2, leftColumn: ["metricas_1rm", "routine_workbench"], rightColumn: ["salud_anamnesis", "administracion", "activity_feed"] });
    const ficha = disposicionDesdeLayout(sinPuesta);
    expect(columnasDeHoy(ficha)).toEqual({ left: ["metricas_1rm", "routine_workbench"], right: DER });
    expect(ficha.find((p) => p.id === "puesta_a_punto")).toEqual({ id: "puesta_a_punto", lado: "right", ancho: "medio" });
  });

  it("un layout v3 con paneles a lo ancho, anterior a un panel: el nuevo entra sin correr los cortes", () => {
    // Guardado cuando no existía «Puesta a punto»: Cargas a lo ancho, entre Salud y Gestión.
    const guardado = {
      version: 3,
      leftColumn: ["routine_workbench", "metricas_1rm"],
      rightColumn: ["salud_anamnesis", "administracion", "activity_feed"],
      order: ["timeline", "routine_workbench", "salud_anamnesis", "metricas_1rm", "administracion", "activity_feed"],
      widths: { metricas_1rm: "entero" },
    };
    expect(ver(disposicionDesdeLayout(leer(guardado)))).toBe(
      "routine_workbench | puesta_a_punto salud_anamnesis / [metricas_1rm] /  | administracion activity_feed",
    );
  });

  it("un id de una versión más nueva se conserva con su ancho, y se vuelve a guardar igual", () => {
    const delFuturo = leer({
      version: 3,
      leftColumn: ["routine_workbench", "panel_futuro", "metricas_1rm"],
      rightColumn: DER,
      order: ["timeline", "routine_workbench", ...DER, "panel_futuro", "metricas_1rm"],
      widths: { panel_futuro: "entero" },
    });
    const ficha = disposicionDesdeLayout(delFuturo);
    expect(ficha.find((p) => p.id === "panel_futuro")).toMatchObject({ lado: "left", ancho: "entero" });
    const vuelto = guardar(ficha);
    // El del futuro queda donde estaba; «Ejercicios por día», que ese layout no traía, entra en su lugar por defecto.
    expect(vuelto.leftColumn).toEqual(["routine_workbench", "panel_futuro", "ejercicios_por_dia", "metricas_1rm"]);
    expect(vuelto.widths).toMatchObject({ panel_futuro: "entero" });
  });
});

describe("Layout v3 · lo guardado se vuelve a leer igual", () => {
  it("ida y vuelta: guardar y leer devuelve la misma ficha, con sus paneles a lo ancho en su lugar", () => {
    for (const ficha of [fichaCon(), fichaCon("routine_workbench"), fichaCon("metricas_1rm", "administracion"), fichaCon(...IZQ, ...DER)]) {
      expect(disposicionDesdeLayout(leer(guardar(ficha))), ver(ficha)).toEqual(ficha);
    }
  });

  it("lo que se guarda: versión 3, las dos columnas con todos los paneles, orden de lectura y ancho de cada uno", () => {
    const ficha = fichaCon("administracion");
    const guardado = guardar(ficha);
    expect(guardado.version).toBe(3);
    expect(deHoy(guardado.leftColumn)).toEqual(IZQ);
    expect(deHoy(guardado.rightColumn)).toEqual(DER); // el entero sigue en su columna de origen
    expect(guardado.order).toEqual(["timeline", ...ficha.map((p) => p.id)]);
    expect(deHoy(guardado.order!)).toEqual([...IZQ, "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"]);
    expect(guardado.widths).toMatchObject({ ...ANCHO_PANEL_POR_DEFECTO, administracion: "entero" });
    expect(anchosDe(ficha)).toEqual(guardado.widths);
  });
});

describe("Layout v3 · compatibilidad con un cliente de la versión anterior (pestaña vieja abierta)", () => {
  const ficha = fichaCon("metricas_1rm", "salud_anamnesis");
  const visible = { ...todos(true), activity_feed: false };
  const collapsed = { ...todos(false), routine_workbench: true };
  const v3 = guardar(ficha, visible, collapsed);

  it("el cliente viejo no lo descarta: encuentra las dos columnas, con todos los paneles", () => {
    const leido = parsearComoClienteV2(v3);
    expect(leido).not.toBeNull();
    expect([...leido!.leftColumn, ...leido!.rightColumn].sort()).toEqual(ficha.map((p) => p.id).sort());
    expect(deHoy(leido!.leftColumn)).toEqual(IZQ);
    expect(deHoy(leido!.rightColumn)).toEqual(DER);
    expect(leido!.visible).toEqual(visible);
    expect(leido!.collapsed).toEqual(collapsed);
  });

  it("si el cliente viejo guarda encima, no se pierde ningún panel, ni el orden de cada columna, ni lo oculto", () => {
    // El coach, en la pestaña vieja, sube «Gestión administrativa» arriba de «Salud y molestias».
    const pisado = guardarComoClienteV2(v3, (c) => {
      const right = c.right.filter((id) => id !== "administracion");
      right.splice(right.indexOf("salud_anamnesis"), 0, "administracion");
      return { left: c.left, right };
    });
    expect(pisado).toMatchObject({ version: 2 });
    expect("widths" in pisado!).toBe(false);

    // El cliente nuevo lo vuelve a leer: todos los paneles, en el orden que quedó, con lo oculto y lo plegado.
    const releido = leer(JSON.parse(JSON.stringify(pisado)));
    const vuelta = disposicionDesdeLayout(releido);
    expect(columnasDeHoy(vuelta)).toEqual({ left: IZQ, right: ["puesta_a_punto", "administracion", "salud_anamnesis", "activity_feed"] });
    expect(vuelta.map((p) => p.id).sort()).toEqual(ficha.map((p) => p.id).sort());
    expect(releido.visible).toMatchObject({ activity_feed: false });
    expect(releido.collapsed).toMatchObject({ routine_workbench: true });
    // Lo único que ese cliente no sabe escribir es el ancho: vuelve al valor por defecto de cada panel.
    expect(vuelta.every((p) => p.ancho === (ANCHO_PANEL_POR_DEFECTO[p.id] ?? "medio"))).toBe(true);
  });

  it("lo que guarda el cliente viejo sin tocar nada también se lee completo", () => {
    const pisado = guardarComoClienteV2(v3);
    expect(columnasDeHoy(disposicionDesdeLayout(leer(pisado)))).toEqual(COLUMNAS_V2);
  });

  it("un layout sin columnas (lo que el cliente viejo descartaría y pisaría) nunca se escribe", () => {
    for (const d of [fichaCon(), fichaCon(...IZQ, ...DER), [] as PanelFicha[]]) {
      const guardado = guardar(d);
      expect(Array.isArray(guardado.leftColumn) && Array.isArray(guardado.rightColumn)).toBe(true);
      expect(parsearComoClienteV2(guardado)).not.toBeNull();
    }
  });
});

describe("Layout v3 · tope de tamaño de la fila (CHECK de 8 KB en la base)", () => {
  beforeEach(() => {
    red.uid = "coach-v3";
    red.upserts.length = 0;
  });

  const bytes = (valor: unknown) => new TextEncoder().encode(JSON.stringify(valor)).length;

  it("el tope del cliente deja margen bajo los 8 KB de la base", () => {
    expect(TOPE_LAYOUT_BYTES).toBeLessThan(8192);
    expect(TOPE_LAYOUT_BYTES).toBeGreaterThanOrEqual(4096);
  });

  it("el layout real más cargado (todo a lo ancho, plegado y oculto) pesa menos de 1 KB", () => {
    const completo = guardar(fichaCon(...IZQ, ...DER), todos(false), todos(true));
    expect(bytes(completo)).toBeLessThan(1024);
    expect(layoutDentroDelTope(completo)).toBe(true);
  });

  it("con el triple de paneles (los que van a sumar otras piezas) sigue lejos del tope", () => {
    const ids = Array.from({ length: 21 }, (_, i) => `panel_nuevo_de_la_ficha_${i}`);
    const layout = leer({ leftColumn: ids.slice(0, 10), rightColumn: ids.slice(10) });
    const mapa = (valor: boolean) => Object.fromEntries(ids.map((id) => [id, valor]));
    const guardado = layoutDeDisposicion(disposicionDesdeLayout(layout), mapa(true), true, mapa(false));
    expect(bytes(guardado)).toBeLessThan(TOPE_LAYOUT_BYTES);
  });

  it("un layout que pasa el tope no se manda a la base", async () => {
    const enorme = { version: 3, leftColumn: IZQ, rightColumn: DER, visible: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`panel_${i}_${"x".repeat(20)}`, true])) };
    expect(layoutDentroDelTope(enorme)).toBe(false);
    expect(await guardarCanvasLayoutEntrenador(enorme as unknown as CanvasLayoutV3)).toBe(false);
    expect(red.upserts).toHaveLength(0);

    expect(await guardarCanvasLayoutEntrenador(guardar(fichaCon("metricas_1rm")))).toBe(true);
    expect(red.upserts).toHaveLength(1);
  });

  it("el tope se mide en bytes, no en caracteres", () => {
    const base = { version: 3, leftColumn: IZQ, rightColumn: DER };
    const relleno = (texto: string) => ({ ...base, nota: texto });
    const sobra = TOPE_LAYOUT_BYTES - bytes(relleno(""));
    expect(layoutDentroDelTope(relleno("a".repeat(sobra)))).toBe(true);
    expect(layoutDentroDelTope(relleno("a".repeat(sobra + 1)))).toBe(false);
    // «ñ» ocupa dos bytes: la mitad de letras ya llena el mismo lugar.
    expect(layoutDentroDelTope(relleno("ñ".repeat(Math.floor(sobra / 2))))).toBe(true);
    expect(layoutDentroDelTope(relleno("ñ".repeat(Math.floor(sobra / 2) + 1)))).toBe(false);
  });

  it("lo que se lee de la base ya saneado y se vuelve a guardar no crece: se guardan solo las claves conocidas", () => {
    const sucio = { ...V2_DE_UN_COACH, basura: "x".repeat(5000), widths: { metricas_1rm: "entero", ["z".repeat(200)]: "entero" } };
    const layout = leer(sucio);
    const guardado = layoutDeDisposicion(disposicionDesdeLayout(layout), layout.collapsed ?? {}, layout.feedRail ?? false, layout.visible ?? {});
    expect(bytes(guardado)).toBeLessThan(1024);
    expect(JSON.stringify(guardado)).not.toContain("basura");
  });
});
