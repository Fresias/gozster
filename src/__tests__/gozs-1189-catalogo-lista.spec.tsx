import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogoEjerciciosLista } from "@/components/coach/routine-builder/catalogo-ejercicios-lista";
import type { Ejercicio } from "@/types/database.types";

const ej: Ejercicio = {
  id: "ej-1",
  nombre: "Press de Banca Plano",
  comentario: null,
  musculos_principales: ["Pectoral"],
  musculos_secundarios: [],
  creado_por: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  url_video: null,
};

const render = (ejercicios: Ejercicio[], busqueda: string) =>
  renderToStaticMarkup(
    createElement(CatalogoEjerciciosLista, {
      ejercicios,
      busqueda,
      onPreview: vi.fn(),
      onAgregar: vi.fn(),
    })
  );

describe("GOZS-1189 lista del catálogo del constructor", () => {
  it("sin coincidencias muestra el estado vacío con el texto buscado", () => {
    const html = render([], "zzz");
    expect(html).toContain('data-testid="catalog-empty-state"');
    expect(html).toContain("No se encontraron ejercicios para");
    expect(html).toContain("zzz");
  });

  it("con resultados no muestra estado vacío y el nombre va en su propio nodo", () => {
    const html = render([ej], "pectoral");
    expect(html).not.toContain("catalog-empty-state");
    expect(html).toContain("<span>Press de Banca Plano</span>");
    // Studio v3 (I4, I8): el 🎬 pasa al ícono Clapperboard del juego, oculto al lector.
    expect(html).not.toContain("🎬");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
});
