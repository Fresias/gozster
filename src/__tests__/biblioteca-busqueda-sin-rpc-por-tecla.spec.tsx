import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Ejercicio } from "@/types/database.types";

// OPT-11 (a) (GOZS-1646): con el catálogo ya en memoria, la pestaña Ejercicios filtra y busca en el
// cliente con las reglas de `buscar_ejercicios_biblioteca`: ningún pedido por tecla. La RPC queda de
// respaldo mientras el catálogo no llegó, y una respuesta vieja no pisa a la vigente.

const espias = vi.hoisted(() => ({ rpc: vi.fn() }));
const estado = vi.hoisted(() => ({ dataset: null as unknown as LiveSupabaseDataset }));

vi.mock("@/lib/studio-hidratacion", () => ({ useCatalogoBajoDemanda: () => {} }));
vi.mock("@/components/coach/secciones/base", () => ({
  ConDatos: ({ children }: { children: React.ReactNode }) => children,
  useDatos: () => ({ dataset: estado.dataset }),
}));
vi.mock("@/components/coach/studio-datos", async () => {
  const React = await import("react");
  return { useDatasetVivo: (inicial: LiveSupabaseDataset) => React.useState(inicial) };
});
vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: espias.rpc } }));
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://ejemplo.supabase.co",
  SUPABASE_ANON_KEY: "clave-de-prueba",
  createClient: () => ({}),
}));

import { EjerciciosStudio } from "@/components/coach/secciones/ejercicios-studio";
import { buscarEnCatalogo } from "@/services/biblioteca-ejercicios-service";

const ej = (id: string, nombre: string, extra: Partial<Ejercicio> = {}): Ejercicio => ({
  id,
  nombre,
  comentario: null,
  url_video: null,
  musculos_principales: [],
  musculos_secundarios: [],
  creado_por: null,
  archivado: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

const PIERNA = { bloque_num: 2, bloque: "Dominante de rodilla", patron_movimiento: "Sentadilla" };
const CATALOGO: Ejercicio[] = [
  ej("bulg", "Sentadilla búlgara", { ...PIERNA, enfoque: "Hipertrofia", grupo_muscular_macro: ["Cuádriceps"] }),
  ej("sent", "Sentadilla", { ...PIERNA, enfoque: "Fuerza", grupo_muscular_macro: ["Cuádriceps"] }),
  ej("goblet", "Goblet sentadilla", { ...PIERNA, enfoque: "Fuerza", equipamiento_tags: ["Kettlebell"] }),
  ej("prensa", "Prensa de piernas", { ...PIERNA, enfoque: "Hipertrofia", alias_busqueda: ["sentadilla en maquina"] }),
  ej("press", "Press banca", { bloque_num: 4, bloque: "Empuje horizontal", patron_movimiento: "Empuje", enfoque: "Fuerza" }),
  ej("vieja", "Sentadilla vieja", { ...PIERNA, archivado: true }),
];

const nombres = (v: { container: Element }) =>
  Array.from(v.container.querySelectorAll("h4"))
    .filter((n) => n.getAttribute("data-testid")?.startsWith("ejercicio-nombre-"))
    .map((n) => n.textContent);

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

function conCatalogo(ejercicios: Ejercicio[]) {
  estado.dataset = {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios,
    currentUserId: "coach-1",
    currentUserRol: "ENTRENADOR",
  };
}

beforeEach(() => {
  espias.rpc.mockReset();
});

describe("OPT-11 (a) · búsqueda en memoria con las reglas de la RPC", () => {
  it("orden: nombre exacto, empieza con, contiene, otro campo (alias); sin tildes ni archivados", () => {
    const r = buscarEnCatalogo(CATALOGO, { busqueda: "SENTADÍLLA" });
    expect(r.items.map((e) => e.id)).toEqual(["sent", "bulg", "goblet", "prensa"]);
    expect(r.total).toBe(4);
  });

  it("cada palabra tiene que aparecer; filtros exactos de bloque, enfoque, grupo y equipamiento", () => {
    expect(buscarEnCatalogo(CATALOGO, { busqueda: "sentadilla bulg" }).items.map((e) => e.id)).toEqual(["bulg"]);
    expect(buscarEnCatalogo(CATALOGO, { bloque: 4 }).items.map((e) => e.id)).toEqual(["press"]);
    expect(buscarEnCatalogo(CATALOGO, { enfoque: "hipertrofia" }).items.map((e) => e.id)).toEqual(["prensa", "bulg"]);
    expect(buscarEnCatalogo(CATALOGO, { grupo: "Cuádriceps" }).items.map((e) => e.id)).toEqual(["sent", "bulg"]);
    expect(buscarEnCatalogo(CATALOGO, { equipamiento: "Kettlebell" }).items.map((e) => e.id)).toEqual(["goblet"]);
  });

  it("pagina con offset y límite 1..100; las facetas salen de todos los activos, no de los filtros", () => {
    const r = buscarEnCatalogo(CATALOGO, { busqueda: "sentadilla" }, 1, 2);
    expect(r.items.map((e) => e.id)).toEqual(["bulg", "goblet"]);
    expect(r.total).toBe(4);
    expect(r.facetas.map((f) => f.num)).toEqual([2, 4]);
    expect(buscarEnCatalogo(CATALOGO, {}, 0, 0).items).toHaveLength(1);
  });
});

describe("OPT-11 (a) · pestaña Ejercicios", () => {
  it("GIVEN el catálogo en memoria WHEN escribo 'sentadilla' letra por letra THEN no hay pedidos a la RPC y veo las coincidencias", async () => {
    conCatalogo(CATALOGO);
    const v = render(<EjerciciosStudio />);
    await vi.waitFor(() => expect(v.getByTestId("search-ejercicios-input")).toBeTruthy());
    await flush();
    const input = v.getByTestId("search-ejercicios-input") as HTMLInputElement;
    let texto = "";
    for (const letra of "sentadilla") {
      texto += letra;
      fireEvent.change(input, { target: { value: texto } });
      await flush();
    }
    expect(espias.rpc).not.toHaveBeenCalled();
    expect(nombres(v)).toEqual(["Sentadilla", "Sentadilla búlgara", "Goblet sentadilla", "Prensa de piernas"]);
  });

  it("sin catálogo todavía, la página sale de la RPC (respaldo)", async () => {
    conCatalogo([]);
    espias.rpc.mockResolvedValue({ data: { total: 1, items: [CATALOGO[4]], facetas: [] }, error: null });
    const v = render(<EjerciciosStudio />);
    await vi.waitFor(() => expect(espias.rpc).toHaveBeenCalledWith("buscar_ejercicios_biblioteca", expect.anything()));
    await vi.waitFor(() => expect(nombres(v)).toEqual(["Press banca"]));
  });

  it("una respuesta vieja no pisa la búsqueda vigente", async () => {
    conCatalogo([]);
    const pendientes = new Map<string, (r: unknown) => void>();
    espias.rpc.mockImplementation(
      (_fn: string, args: { p_busqueda?: string }) =>
        new Promise((resolve) => pendientes.set(args.p_busqueda ?? "", resolve)),
    );
    const v = render(<EjerciciosStudio />);
    await vi.waitFor(() => expect(pendientes.has("")).toBe(true));
    const input = v.getByTestId("search-ejercicios-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "pre" } });
    await vi.waitFor(() => expect(pendientes.has("pre")).toBe(true));
    fireEvent.change(input, { target: { value: "press" } });
    await vi.waitFor(() => expect(pendientes.has("press")).toBe(true));

    // "press" responde primero; "pre" llega tarde con otro resultado.
    pendientes.get("press")!({ data: { total: 1, items: [CATALOGO[4]], facetas: [] }, error: null });
    await flush();
    pendientes.get("pre")!({ data: { total: 1, items: [CATALOGO[3]], facetas: [] }, error: null });
    await flush();
    expect(nombres(v)).toEqual(["Press banca"]);
  });
});
