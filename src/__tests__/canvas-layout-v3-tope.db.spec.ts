import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { parsearComoClienteV2 } from "./helpers/canvas-cliente-v2";
import { PANELES_FICHA, disposicionDesdeLayout, layoutDeDisposicion } from "@/lib/ficha-paneles-registro";
import { TOPE_LAYOUT_BYTES, layoutDentroDelTope, parsearCanvasLayout } from "@/lib/canvas-layout-entrenador";
import { cambiarAnchoPanel, columnasDe, type PanelFicha } from "@/lib/canvas-paneles-ficha";

// Layout v3 de la ficha contra la tabla de verdad (`canvas_layout_entrenador`, con su CHECK de 8 KB y su RLS):
// lo que el cliente deja pasar entra en la fila, y lo que vuelve de la base se lee igual en las dos formas.

const COACH = "00000000-0000-4000-8000-0000000030a1";
const TOPE_BASE = 8192;

let db: PGlite;

async function comoCoach<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("RESET ROLE");
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
  await db.exec("SET ROLE authenticated");
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("RESET ROLE");
  }
}

/** El mismo upsert que hace el cliente: una fila por entrenador. Devuelve cuánto ocupa el `jsonb` guardado. */
async function guardar(layout: unknown): Promise<number> {
  const filas = await comoCoach<{ bytes: number }>(
    `INSERT INTO public.canvas_layout_entrenador (entrenador_id, layout)
     VALUES ((SELECT auth.uid()), $1::jsonb)
     ON CONFLICT (entrenador_id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()
     RETURNING pg_column_size(layout) AS bytes`,
    [JSON.stringify(layout)],
  );
  return Number(filas[0]!.bytes);
}
const leerFila = async () => (await comoCoach<{ layout: unknown }>("SELECT layout FROM public.canvas_layout_entrenador"))[0]!.layout;

const bytesTexto = (valor: unknown) => new TextEncoder().encode(JSON.stringify(valor)).length;

/**
 * Una ficha con `n` paneles más (ids de `largo` letras) además de los de hoy, todos a lo ancho, plegados y
 * ocultos: lo más pesado que puede escribir el cliente.
 */
function fichaDe(n: number, largo: number) {
  const ids = Array.from({ length: n }, (_, i) => `p${String(i).padStart(2, "0")}`.padEnd(largo, "x").slice(0, Math.max(largo, 3)));
  const layout = parsearCanvasLayout({ leftColumn: ids.filter((_, i) => i % 2 === 0), rightColumn: ids.filter((_, i) => i % 2 === 1) })!;
  let paneles: PanelFicha[] = disposicionDesdeLayout(layout);
  for (const id of ids) paneles = cambiarAnchoPanel(paneles, id, "entero") ?? paneles;
  const mapa = (valor: boolean) => Object.fromEntries(ids.map((id) => [id, valor]));
  return layoutDeDisposicion(paneles, mapa(true), true, mapa(false));
}

describe("Layout v3 · contra la tabla canvas_layout_entrenador", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'coach.v3@gozster.local')`);
  });

  afterAll(async () => {
    await db?.close();
  });

  it("el layout v3 de la ficha por defecto, con algo a lo ancho, se guarda y vuelve igual en las dos formas", async () => {
    const ficha = cambiarAnchoPanel(disposicionDesdeLayout(parsearCanvasLayout({ leftColumn: [], rightColumn: [] })!), "administracion", "entero")!;
    const layout = layoutDeDisposicion(ficha, { routine_workbench: true }, false, { activity_feed: false });
    const enBase = await guardar(layout);
    expect(enBase).toBeLessThan(1024);

    const vuelto = await leerFila();
    // La base reordena las claves del objeto, no las listas: el orden de lectura llega intacto.
    expect(disposicionDesdeLayout(parsearCanvasLayout(vuelto)!)).toEqual(ficha);
    expect(parsearCanvasLayout(vuelto)).toMatchObject({ version: 3, widths: { administracion: "entero" }, visible: { activity_feed: false } });
    // Un cliente de la versión anterior encuentra las dos columnas con todos los paneles.
    const viejo = parsearComoClienteV2(vuelto);
    expect(viejo).toMatchObject({ leftColumn: columnasDe(ficha).left, rightColumn: columnasDe(ficha).right });
    // Todos los paneles de la grilla («Sesiones» vive en Registros, fuera de las columnas).
    expect([...viejo!.leftColumn, ...viejo!.rightColumn]).toHaveLength(PANELES_FICHA.length - 1);
  });

  it("todo layout que el cliente deja pasar entra en la fila: el `jsonb` queda bajo los 8 KB del CHECK", async () => {
    let mayor = 0;
    let dejadosPasar = 0;
    let frenados = 0;
    for (const n of [7, 14, 21, 32, 48]) {
      for (const largo of [3, 8, 16, 24, 32, 40]) {
        const layout = fichaDe(n, largo);
        if (!layoutDentroDelTope(layout)) {
          frenados += 1;
          continue;
        }
        dejadosPasar += 1;
        const enBase = await guardar(layout);
        mayor = Math.max(mayor, enBase);
        expect(enBase, `${n} paneles más, de ${largo} letras`).toBeLessThanOrEqual(TOPE_BASE);
        // Una lista de textos y booleanos ocupa en `jsonb` apenas más que su texto: de ahí el margen del tope.
        expect(enBase).toBeLessThanOrEqual(Math.ceil(bytesTexto(layout) * 1.34) + 64);
      }
    }
    // El barrido prueba las dos cosas: lo que pasa (la mayoría) y lo que el cliente frena antes de mandarlo.
    expect(dejadosPasar).toBeGreaterThanOrEqual(15);
    expect(frenados).toBeGreaterThanOrEqual(3);
    expect(mayor).toBeGreaterThan(TOPE_LAYOUT_BYTES / 2);
    expect(mayor).toBeLessThan(TOPE_BASE);
  });

  it("lo que el cliente frena es lo que la base habría rechazado o estaba por rechazar", async () => {
    const enorme = fichaDe(48, 40);
    expect(layoutDentroDelTope(enorme)).toBe(false);
    await expect(guardar(enorme)).rejects.toThrow(/canvas_layout_entrenador_layout_objeto_chico/);
    // La fila anterior sigue ahí: un guardado rechazado no borra el layout del coach.
    expect(parsearCanvasLayout(await leerFila())).not.toBeNull();
  });

  it("el layout real más cargado (los siete paneles de hoy, todo a lo ancho, plegado y oculto) usa menos de un sexto del lugar", async () => {
    let paneles = disposicionDesdeLayout(parsearCanvasLayout({ leftColumn: [], rightColumn: [] })!);
    for (const { id } of [...paneles]) paneles = cambiarAnchoPanel(paneles, id, "entero") ?? paneles;
    const mapa = (valor: boolean) => Object.fromEntries(PANELES_FICHA.map((id) => [id, valor]));
    const real = layoutDeDisposicion(paneles, mapa(true), true, mapa(false));
    expect(layoutDentroDelTope(real)).toBe(true);
    const enBase = await guardar(real);
    expect(enBase).toBeLessThan(TOPE_BASE / 6);
    // Con el triple de paneles (los que sumen otras piezas) sigue sobrando más de la mitad.
    expect(enBase * 3).toBeLessThan(TOPE_BASE / 2);
  });
});
