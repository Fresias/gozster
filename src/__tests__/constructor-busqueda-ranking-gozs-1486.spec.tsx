import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nivelCoincidenciaNombre, ordenarPorRelevanciaBusqueda } from "@/lib/buscar-ejercicio";
import { filtrarCatalogoEjercicios } from "@/lib/catalogo-ejercicios-v12";
import { CatalogoEjerciciosLista } from "@/components/coach/routine-builder/catalogo-ejercicios-lista";
import { ExerciseHoverPreview } from "@/components/coach/routine-builder/exercise-preview-modal";
import type { Ejercicio } from "@/types/database.types";

// GOZS-1486: la búsqueda del constructor pone primero el nombre exacto, después "empieza con",
// después "contiene" y al final lo que coincide por otro campo (alias, músculo, código).

const ej = (id: string, nombre: string, extra: Partial<Ejercicio> = {}): Ejercicio => ({
  id,
  nombre,
  comentario: null,
  url_video: null,
  musculos_principales: [],
  musculos_secundarios: [],
  creado_por: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

/** Lo mismo que hacen las dos vistas del constructor: filtrar y después ordenar. */
const buscar = (catalogo: Ejercicio[], q: string) =>
  ordenarPorRelevanciaBusqueda(filtrarCatalogoEjercicios(catalogo, { busqueda: q }), q).map((e) => e.nombre);

describe("GOZS-1486 · ranking de la búsqueda de ejercicios", () => {
  it("GIVEN Sentadilla, Sentadilla búlgara y Media sentadilla WHEN escribo 'sentadilla' THEN el primero es Sentadilla", () => {
    const catalogo = [ej("1", "Media sentadilla"), ej("2", "Sentadilla búlgara"), ej("3", "Sentadilla")];
    expect(buscar(catalogo, "sentadilla")).toEqual(["Sentadilla", "Sentadilla búlgara", "Media sentadilla"]);
  });

  it("trampa: 'remo' sin tilde pone Remo primero aunque 'Remo con mancuerna' venga antes en el catálogo (más usado o más viejo)", () => {
    const catalogo = [
      ej("1", "Remo con mancuerna", { created_at: "2020-01-01T00:00:00Z" }),
      ej("2", "Jalón con agarre de remo"),
      ej("3", "Remo", { created_at: "2026-12-01T00:00:00Z" }),
    ];
    expect(buscar(catalogo, "remo")).toEqual(["Remo", "Remo con mancuerna", "Jalón con agarre de remo"]);
  });

  it("no distingue mayúsculas ni tildes en ningún sentido", () => {
    const catalogo = [ej("1", "Remo con mancuerna"), ej("2", "Rémo")];
    expect(buscar(catalogo, "REMO")[0]).toBe("Rémo");
    expect(buscar([ej("1", "Press inclinado"), ej("2", "press")], "Préss")[0]).toBe("press");
  });

  it("lo que coincide solo por otro campo (alias, músculo) va después de cualquier coincidencia por nombre", () => {
    const catalogo = [
      ej("1", "Hip thrust", { alias_busqueda: ["puente de glúteo con barra"] }),
      ej("2", "Puente de glúteo"),
    ];
    expect(buscar(catalogo, "puente")).toEqual(["Puente de glúteo", "Hip thrust"]);
  });

  it("niveles: 0 exacto, 1 empieza con, 2 contiene, 3 otro campo", () => {
    expect(nivelCoincidenciaNombre("Sentadilla", "  SENTADILLA ")).toBe(0);
    expect(nivelCoincidenciaNombre("Sentadilla búlgara", "sentadilla")).toBe(1);
    expect(nivelCoincidenciaNombre("Media sentadilla", "sentadilla")).toBe(2);
    expect(nivelCoincidenciaNombre("Hip thrust", "gluteo")).toBe(3);
  });

  it("búsqueda vacía conserva el orden del catálogo", () => {
    const catalogo = [ej("1", "B"), ej("2", "A")];
    expect(ordenarPorRelevanciaBusqueda(catalogo, "  ").map((e) => e.nombre)).toEqual(["B", "A"]);
  });
});

describe("GOZS-1486 · vista previa al pasar el mouse", () => {
  it("muestra miniatura del video y datos clave del ejercicio", () => {
    const html = renderToStaticMarkup(
      createElement(ExerciseHoverPreview, {
        exercise: ej("1", "Press banca", {
          url_video: "https://www.youtube.com/watch?v=abcdefghijk",
          codigo: "PB01",
          nivel: "Intermedio",
          musculos_principales: ["Pectoral"],
          equipamiento_tags: ["Barra"],
        }),
      }),
    );
    expect(html).toContain('data-testid="exercise-hover-preview"');
    expect(html).toContain("https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg");
    expect(html).toContain("Press banca");
    expect(html).toContain("PB01");
    expect(html).toContain("Intermedio");
    expect(html).toContain("Pectoral");
    expect(html).toContain("Barra");
  });

  it("sin video muestra el marco vacío, no una imagen rota", () => {
    const html = renderToStaticMarkup(createElement(ExerciseHoverPreview, { exercise: ej("1", "Plancha") }));
    expect(html).toContain("Sin video en el catálogo");
    expect(html).not.toContain("<img");
  });

  it("la lista del catálogo reserva el panel de vista previa solo en desktop y conserva los test ids", () => {
    const html = renderToStaticMarkup(
      createElement(CatalogoEjerciciosLista, {
        ejercicios: [ej("e1", "Press banca")],
        busqueda: "press",
        onPreview: () => {},
        onAgregar: () => {},
      }),
    );
    expect(html).toContain('data-testid="catalog-add-e1"');
    expect(html).toContain('data-testid="catalog-preview-e1"');
    expect(html).toMatch(/class="hidden lg:block[^"]*"[^>]*><p[^>]*>Pasá el mouse sobre un ejercicio/);
  });
});
