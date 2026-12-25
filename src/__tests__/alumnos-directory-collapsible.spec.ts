import { fuenteInicio } from "@/__tests__/helpers/fuente-inicio";
import { describe, expect, it } from "vitest";

const view = fuenteInicio();

describe("GOZS-131 / GOZS-380: directorio de alumnos de Inicio, siempre abierto y con DataTable", () => {
  it("no se pliega ni guarda preferencia: ni estado, ni prop, ni clave de localStorage", () => {
    expect(view).not.toContain("initialAlumnosExpanded");
    expect(view).not.toContain("isAlumnosExpanded");
    expect(view).not.toContain("gozster_directorio_alumnos_expanded");
    expect(view).not.toContain('aria-controls="directorio-alumnos-body"');
  });

  it("el cuerpo con la tabla se monta sin condición", () => {
    expect(view).toMatch(/<div\s+id="directorio-alumnos-body"[^>]*>\s*<TablaAlumnos/);
    expect(view).not.toMatch(/&& \(\s*<div\s+id="directorio-alumnos-body"/);
  });

  it("el encabezado titula la tarjeta y lleva el total de activos", () => {
    expect(view).toMatch(/aria-labelledby="dir-t"/);
    expect(view).toMatch(/<h2 id="dir-t"[^>]*>\s*Alumnos\s*<\/h2>/);
    expect(view).toContain('{conteosChips.ALL} {conteosChips.ALL === 1 ? "activo" : "activos"}');
    // GOZS-1445: en modo real el total sale de `contar_alumnos` (directorio-alumnos-paginado.spec.tsx).
    expect(view).toContain("ALL: conteoDirectorio?.todos");
    expect(view).toContain('{ id: "ALL", testId: "chip-filtro-todos", label: "Todos" }');
    expect(view).toContain("count={conteosChips[chip.id]}");
  });

  it("la card envolvente aplica siempre", () => {
    // K4 (GOZS-1222): la tarjeta del directorio es `Card`.
    expect(view).toMatch(/<Card\s+id="alumnos-directory"/);
  });

  it("el título interno 'Alumnos' del cuadro no se duplica", () => {
    expect(view).not.toContain('"Alumnos" : "Cuadro 1.1"');
    expect(view).not.toContain("Cuadro 1.1</span>");
  });

  it("utiliza la primitiva DataTable sin paginador: 8 filas y la salida a Alumnos", () => {
    expect(view).toContain("<DataTable");
    expect(view).toContain("columns={crearColumnasAlumnos(contexto)}");
    expect(view).toContain("const FILAS_INICIO = 8;");
    expect(view).toContain("tramo={FILAS_INICIO}");
    expect(view).toContain("filasMontadas={tramo}");
    expect(view).toContain("showPagination={false}");
    expect(view).toContain('data-testid="directorio-ver-todos"');
    expect(view).toContain("onClick={() => navegar(rutaTodosLosAlumnos)}");
  });
});
