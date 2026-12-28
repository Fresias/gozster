import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { EjerciciosLibraryTab } from "@/components/coach/ejercicios-library-tab";
import { FiltrosPrincipalesEjercicios } from "@/components/coach/filtros-principales-ejercicios";
import {
  agruparFacetas,
  coincideFiltrosPrincipales,
  facetasDesdeCatalogo,
  FILTROS_PRINCIPALES_VACIOS,
  valoresDeEnfoque,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";
import type { FiltrosBiblioteca, PaginaBiblioteca } from "@/services/biblioteca-ejercicios-service";
import type { Ejercicio } from "@/types/database.types";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

vi.mock("@/lib/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock("@/lib/supabase/browser", () => ({
  SUPABASE_URL: "https://ejemplo.supabase.co",
  SUPABASE_ANON_KEY: "clave-de-prueba",
  createClient: () => ({
    from: () => ({
      insert: () => Promise.resolve({ data: null, error: null }),
      update: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
      delete: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
    }),
  }),
}));

// GOZS-1501: pestaña Ejercicios. Filtros principales patrón (bloque → sub-patrón) y enfoque, leídos
// de los datos; la lista sale de una página del servidor; editar solo lo propio.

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

const CATALOGO: Ejercicio[] = [
  ej("pmr", "Peso muerto rumano", { bloque_num: 1, bloque: "Bisagra de cadera", patron_movimiento: "Bisagra de cadera", enfoque: "Fuerza" }),
  ej("hip", "Hip thrust", { bloque_num: 1, bloque: "Bisagra de cadera", patron_movimiento: "Bisagra de cadera", enfoque: "Hipertrofia" }),
  ej("swing", "Swing ruso", { bloque_num: 8, bloque: "Potencia, balísticos y pliometría", patron_movimiento: "Balísticos y derivados olímpicos", enfoque: "Potencia" }),
  ej("salto", "Salto al cajón", { bloque_num: 8, bloque: "Potencia, balísticos y pliometría", patron_movimiento: "Pliometría horizontal, lateral y unilateral", enfoque: "Potencia" }),
  ej("cat", "Cat-camel", { bloque_num: 10, bloque: "Movilidad, prehab y flexibilidad", patron_movimiento: "Columna torácica y cuello", enfoque: "Control y estabilidad" }),
  ej("arch", "Archivado", { bloque_num: 12, bloque: "Bloque archivado", patron_movimiento: "X", archivado: true }),
];

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** Servidor falso: filtra con la misma regla que la RPC y devuelve páginas de `limite`. */
function servidorFalso(catalogo: Ejercicio[], limite = 48) {
  const llamadas: Array<{ filtros: FiltrosBiblioteca; offset: number }> = [];
  const buscarPagina = vi.fn(async (filtros: FiltrosBiblioteca, offset: number): Promise<PaginaBiblioteca> => {
    llamadas.push({ filtros, offset });
    const filtrados = catalogo.filter(
      (e) =>
        !e.archivado &&
        coincideFiltrosPrincipales(e, {
          bloque: filtros.bloque ?? null,
          patron: filtros.patron ?? null,
          enfoque: filtros.enfoque ?? null,
        }),
    );
    return { items: filtrados.slice(offset, offset + limite), total: filtrados.length, facetas: facetasDesdeCatalogo(catalogo) };
  });
  return { buscarPagina, llamadas };
}

/** Nombres de las tarjetas renderizadas, en el orden de `posibles`. */
const nombresVisibles = (
  q: { queryByTestId: (id: string) => HTMLElement | null },
  posibles: readonly Ejercicio[] = CATALOGO,
) => posibles.map((e) => q.queryByTestId(`ejercicio-nombre-${e.id}`)?.textContent ?? null).filter(Boolean);

describe("GOZS-1501 · filtros principales (lib)", () => {
  it("las facetas bloque → patrón salen de los datos, sin archivados, ordenadas por número", () => {
    const facetas = facetasDesdeCatalogo(CATALOGO);
    expect(facetas.map((b) => b.num)).toEqual([1, 8, 10]);
    expect(facetas.find((b) => b.num === 8)!.patrones.map((p) => p.nombre)).toEqual([
      "Balísticos y derivados olímpicos",
      "Pliometría horizontal, lateral y unilateral",
    ]);
  });

  it("si mañana los bloques son 9 con otros nombres (GOZS-1520), las facetas los siguen sin tocar código", () => {
    const facetas = agruparFacetas([
      { bloque_num: 9, bloque: "Potencia", patron_movimiento: "Balísticos", total: 3 },
      { bloque_num: 2, bloque: "Bisagra", patron_movimiento: "Bisagra bilateral", total: 4 },
      { bloque_num: 2, bloque: "Bisagra", patron_movimiento: "Bisagra unilateral", total: 1 },
    ]);
    expect(facetas.map((b) => [b.num, b.nombre, b.total])).toEqual([
      [2, "Bisagra", 5],
      [9, "Potencia", 3],
    ]);
  });

  it("enfoque agrupado: 'Fuerza e hipertrofia' cuenta como Fuerza y como Hipertrofia; un chip desconocido no filtra", () => {
    expect(valoresDeEnfoque("fuerza")).toContain("Fuerza e hipertrofia");
    expect(valoresDeEnfoque("hipertrofia")).toContain("Fuerza e hipertrofia");
    expect(valoresDeEnfoque("inexistente")).toBeNull();
    const fh = ej("x", "X", { bloque_num: 1, enfoque: "Fuerza e hipertrofia" });
    expect(coincideFiltrosPrincipales(fh, { bloque: 1, patron: null, enfoque: "fuerza" })).toBe(true);
    expect(coincideFiltrosPrincipales(fh, { bloque: 1, patron: null, enfoque: "potencia" })).toBe(false);
  });

  it("bloque Potencia + enfoque Potencia deja solo esos; bloque Bisagra + enfoque Fuerza solo el rumano", () => {
    const f = (v: FiltrosPrincipales) => CATALOGO.filter((e) => !e.archivado && coincideFiltrosPrincipales(e, v)).map((e) => e.id);
    expect(f({ bloque: 8, patron: null, enfoque: "potencia" })).toEqual(["swing", "salto"]);
    expect(f({ bloque: 1, patron: null, enfoque: "fuerza" })).toEqual(["pmr"]);
    expect(f({ bloque: 8, patron: "Balísticos y derivados olímpicos", enfoque: null })).toEqual(["swing"]);
  });
});

describe("GOZS-1501 · chips de filtros principales", () => {
  it("al elegir un bloque con varios patrones aparecen sus sub-chips; tocar el activo lo apaga", () => {
    const onChange = vi.fn();
    const facetas = facetasDesdeCatalogo(CATALOGO);
    const { getByTestId, queryByTestId, rerender } = render(
      <FiltrosPrincipalesEjercicios facetas={facetas} valor={FILTROS_PRINCIPALES_VACIOS} onChange={onChange} testIdPrefix="t" />,
    );
    expect(queryByTestId("t-subpatron")).toBeNull();
    fireEvent.click(getByTestId("t-bloque-8"));
    expect(onChange).toHaveBeenLastCalledWith({ bloque: 8, patron: null, enfoque: null });

    rerender(
      <FiltrosPrincipalesEjercicios facetas={facetas} valor={{ bloque: 8, patron: null, enfoque: null }} onChange={onChange} testIdPrefix="t" />,
    );
    expect(getByTestId("t-subpatron").textContent).toContain("Balísticos y derivados olímpicos");
    fireEvent.click(getByTestId("t-bloque-8"));
    expect(onChange).toHaveBeenLastCalledWith({ bloque: null, patron: null, enfoque: null });
  });
});

describe("GOZS-1501 · pestaña Ejercicios en modo servidor", () => {
  it("GIVEN abro Ejercicios WHEN filtro bloque Potencia y enfoque Potencia THEN veo solo esos y el pedido lleva los filtros", async () => {
    const { buscarPagina, llamadas } = servidorFalso(CATALOGO);
    const vista = render(
      <EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} buscarPagina={buscarPagina} />,
    );
    await flush();
    expect(nombresVisibles(vista)).toHaveLength(5);

    fireEvent.click(vista.getByTestId("biblioteca-bloque-8"));
    await flush();
    fireEvent.click(vista.getByTestId("biblioteca-enfoque-potencia"));
    await flush();

    expect(nombresVisibles(vista)).toEqual(["Swing ruso", "Salto al cajón"]);
    expect(llamadas.at(-1)!.filtros).toMatchObject({ bloque: 8, enfoque: "potencia", patron: null });
    expect(vista.getByTestId("ejercicios-conteo").textContent).toContain("2 ejercicios");
  });

  it("bloque Bisagra + enfoque Fuerza: solo el peso muerto rumano", async () => {
    const { buscarPagina } = servidorFalso(CATALOGO);
    const vista = render(
      <EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} buscarPagina={buscarPagina} />,
    );
    await flush();
    fireEvent.click(vista.getByTestId("biblioteca-bloque-1"));
    await flush();
    fireEvent.click(vista.getByTestId("biblioteca-enfoque-fuerza"));
    await flush();
    expect(nombresVisibles(vista)).toEqual(["Peso muerto rumano"]);
  });

  it("la lista es paginada: muestra la primera página y «Ver más ejercicios» pide la siguiente con offset", async () => {
    const muchos = Array.from({ length: 5 }, (_, i) =>
      ej(`p${i}`, `Potencia ${i}`, { bloque_num: 8, bloque: "Potencia", patron_movimiento: "Balísticos", enfoque: "Potencia" }),
    );
    const { buscarPagina, llamadas } = servidorFalso(muchos, 2);
    const vista = render(
      <EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} buscarPagina={buscarPagina} />,
    );
    await flush();
    expect(nombresVisibles(vista, muchos)).toEqual(["Potencia 0", "Potencia 1"]);
    fireEvent.click(vista.getByTestId("btn-mostrar-mas-ejercicios"));
    await flush();
    expect(llamadas.at(-1)!.offset).toBe(2);
    expect(nombresVisibles(vista, muchos)).toEqual(["Potencia 0", "Potencia 1", "Potencia 2", "Potencia 3"]);
  });

  it("los secundarios grupo muscular y equipamiento viajan al servidor", async () => {
    const { buscarPagina, llamadas } = servidorFalso(CATALOGO);
    const { getByTestId } = render(
      <EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} buscarPagina={buscarPagina} />,
    );
    await flush();
    fireEvent.change(getByTestId("biblioteca-filtro-grupo"), { target: { value: "Glúteos" } });
    await flush();
    fireEvent.change(getByTestId("biblioteca-filtro-equipamiento"), { target: { value: "Kettlebell" } });
    await flush();
    expect(llamadas.at(-1)!.filtros).toMatchObject({ grupo: "Glúteos", equipamiento: "Kettlebell" });
  });

  it("si el servidor falla se ve el error con reintento, no una lista vacía", async () => {
    const buscarPagina = vi.fn().mockRejectedValue(new Error("caído"));
    const { getByTestId } = render(
      <EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} buscarPagina={buscarPagina} />,
    );
    await flush();
    expect(getByTestId("ejercicios-load-error").textContent).toContain("No pudimos cargar");
  });

  it("solo muestra Editar/Eliminar en lo que se puede editar (propio); el catálogo global no", async () => {
    const propio = ej("mio", "Mi swing", { bloque_num: 8, enfoque: "Potencia", creado_por: "coach-a" });
    const { buscarPagina } = servidorFalso([...CATALOGO, propio]);
    const { queryByTestId } = render(
      <EjerciciosLibraryTab
        ejercicios={[]}
        ejerciciosEnRutina={[]}
        currentUserId="coach-a"
        buscarPagina={buscarPagina}
        puedeEditar={(e) => e.creado_por === "coach-a"}
      />,
    );
    await flush();
    expect(queryByTestId("btn-acciones-ejercicio-mio")).not.toBeNull();
    expect(queryByTestId("btn-acciones-ejercicio-swing")).toBeNull();
  });

  it("GIVEN creo un ejercicio propio THEN se avisa al catálogo compartido y la página se vuelve a pedir", async () => {
    const { buscarPagina } = servidorFalso(CATALOGO);
    const onCreated = vi.fn();
    const { getByTestId } = render(
      <EjerciciosLibraryTab
        ejercicios={CATALOGO}
        ejerciciosEnRutina={[]}
        currentUserId="coach-a"
        buscarPagina={buscarPagina}
        onEjercicioCreated={onCreated}
      />,
    );
    await flush();
    const pedidosAntes = buscarPagina.mock.calls.length;
    fireEvent.click(getByTestId("btn-nuevo-ejercicio"));
    fireEvent.change(getByTestId("input-ejercicio-nombre"), { target: { value: "Swing a una mano propio" } });
    fireEvent.click(getByTestId("btn-guardar-ejercicio"));
    await flush();
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect((onCreated.mock.calls[0]![0] as Ejercicio).creado_por).toBe("coach-a");
    expect(buscarPagina.mock.calls.length).toBeGreaterThan(pedidosAntes);
  });
});

describe("GOZS-1501 · el constructor reutiliza los mismos filtros", () => {
  it("el panel de la vista semanal filtra con los chips patrón + enfoque y muestra el ejercicio propio recién creado", async () => {
    const { RoutineBuilderWeeklyBoard } = await import("@/components/coach/routine-builder/routine-builder-weekly-board");
    const propioNuevo = ej("nuevo", "Swing a una mano propio", {
      bloque_num: 8,
      bloque: "Potencia, balísticos y pliometría",
      patron_movimiento: "Balísticos y derivados olímpicos",
      enfoque: "Potencia",
      creado_por: "coach-a",
    });
    const catalogo = [...CATALOGO, propioNuevo];
    const vista = render(<RoutineBuilderWeeklyBoard isOpen catalogoEjercicios={catalogo} alumnoNombre="Alumno" />);
    const visibles = () => catalogo.filter((e) => vista.queryByTestId(`board-catalog-item-${e.id}`)).map((e) => e.id);

    expect(visibles()).toContain("nuevo");
    fireEvent.click(vista.getByTestId("board-bloque-8"));
    fireEvent.click(vista.getByTestId("board-enfoque-potencia"));
    expect(visibles()).toEqual(["swing", "salto", "nuevo"]);

    fireEvent.click(vista.getByTestId("board-bloque-1"));
    fireEvent.click(vista.getByTestId("board-enfoque-fuerza"));
    expect(visibles()).toEqual(["pmr"]);
  });
});
