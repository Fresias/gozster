import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const view = fs.readFileSync(
  path.resolve(__dirname, "../components/coach/coach-studio-view.tsx"),
  "utf-8",
);

describe("GOZS-131 / GOZS-380: tabla de alumnos colapsable, abierta por defecto y con DataTable", () => {
  it("el estado arranca abierto por defecto (reversión GOZS-131 / GOZS-380) y persiste en localStorage", () => {
    expect(view).toContain("initialAlumnosExpanded = true");
    expect(view).toContain(
      "const [isAlumnosExpanded, setIsAlumnosExpanded] = React.useState(initialAlumnosExpanded);",
    );
    expect(view).toContain("gozster_directorio_alumnos_expanded");
  });

  it("el cuerpo depende del toggle", () => {
    expect(view).toContain("const showAlumnosBody = isAlumnosExpanded;");
    expect(view).toContain("{showAlumnosBody && (");
  });

  it("el header colapsable existe, con contador del total y aria-expanded", () => {
    expect(view).toMatch(/<StudioButton[^>]*onClick=\{\(\) => setIsAlumnosExpanded/);
    expect(view).toContain("aria-expanded={isAlumnosExpanded}");
    // Objetivo Inicio.html: el título "Alumnos" abre la toolbar; el total vive en el chip "Todos {n}"
    expect(view).toContain('aria-controls="directorio-alumnos-body"');
    // GOZS-1445: en modo real el total sale de `contar_alumnos` (directorio-alumnos-paginado.spec.tsx).
    expect(view).toContain('label: "Todos", count: directorioEnBase ? conteoDirectorio?.todos : alumnos.length');
  });

  it("la card envolvente aplica siempre", () => {
    // K4 (GOZS-1222): la tarjeta del directorio es `Card`.
    expect(view).toMatch(/<Card\s+id="alumnos-directory"/);
  });

  it("el título interno 'Alumnos' del cuadro no se duplica", () => {
    expect(view).not.toContain('"Alumnos" : "Cuadro 1.1"');
    expect(view).not.toContain("Cuadro 1.1</span>");
  });

  it("utiliza la primitiva DataTable; en modo real sin paginador (páginas de la base y scroll, GOZS-1445)", () => {
    expect(view).toContain("<DataTable");
    expect(view).toContain("columns={columnsAlumnos}");
    expect(view).toContain("pageSize={15}");
    expect(view).toContain("showPagination={!directorioEnBase}");
  });

  it("persiste la preferencia de colapso/apertura manual en localStorage bajo 'gozster_directorio_alumnos_expanded'", () => {
    expect(view).toContain('localStorage.getItem("gozster_directorio_alumnos_expanded")');
    expect(view).toContain('localStorage.setItem("gozster_directorio_alumnos_expanded"');
  });
});
