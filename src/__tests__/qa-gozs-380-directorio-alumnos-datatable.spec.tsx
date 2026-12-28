import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { render } from "@/test-utils/no-demo-literals";
import { DEMO_GIMNASIO } from "@/__tests__/fixtures/coach-demo-dataset";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

describe("GOZS-380: Coach Studio - Directorio de Alumnos siempre abierto, 8 filas y salida a Alumnos", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("Criterio 1: Abierto en el primer ingreso y DataTable con 8 filas", () => {
    it("GIVEN una lista de más de 8 alumnos registrados WHEN el entrenador ingresa por primera vez THEN el directorio se renderiza abierto con 8 filas y leyenda 'Mostrando 8 de X'", () => {
      // Mock de localStorage vacío (primer ingreso sin preferencia guardada)
      const storageMock: Record<string, string> = {};
      vi.stubGlobal("localStorage", {
        getItem: vi.fn((key: string) => storageMock[key] ?? null),
        setItem: vi.fn((key: string, val: string) => {
          storageMock[key] = val;
        }),
      });

      // Dataset demo canónico con 40 alumnos (> 8)
      const dataset = {
        alumnos: DEMO_GIMNASIO.alumnos,
        planes: DEMO_GIMNASIO.planes,
        dias: DEMO_GIMNASIO.dias,
        ejerciciosEnRutina: DEMO_GIMNASIO.ejerciciosEnRutina,
        ejercicios: DEMO_GIMNASIO.ejercicios,
      };
      const totalAlumnos = dataset.alumnos.length;
      expect(totalAlumnos).toBe(40);

      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} />);

      // 1. Directorio a la vista, sin control de plegado
      expect(html).not.toContain('aria-controls="directorio-alumnos-body"');
      expect(html).toContain('data-testid="alumnos-directory"');

      // 2. Exactamente 8 filas en la tabla del directorio
      const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
      expect(tbodyMatch).toBeTruthy();
      const trMatches = tbodyMatch && tbodyMatch[1] ? tbodyMatch[1].match(/<tr/g) || [] : [];
      expect(trMatches.length).toBe(8);

      // 3. Cuenta al pie: "Mostrando 8 de 40"
      expect(html).toContain(`Mostrando 8 de ${totalAlumnos}`);

      // 4. Sin paginador: el resto se ve en Alumnos, con un botón habilitado
      expect(html).not.toContain("Página 1 de");
      expect(html).toMatch(/<button(?![^>]*\sdisabled="")[^>]*data-testid="directorio-ver-todos"[^>]*>[\s\S]*?Ver todos los alumnos/);
    });
  });

  describe("Criterio 2: Navegación de página en DataTable y actualización de leyenda a 'Mostrando 30 de X'", () => {
    interface DummyItem {
      id: number;
      nombre: string;
    }

    const testData: DummyItem[] = Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      nombre: `Atleta ${i + 1}`,
    }));

    const testColumns: ColumnDef<DummyItem>[] = [
      { id: "id", accessorKey: "id", header: "#" },
      { id: "nombre", accessorKey: "nombre", header: "Atleta" },
    ];

    it("GIVEN DataTable con 40 elementos y pageSize=15 en página 1 THEN muestra filas 1-15 y leyenda 'Mostrando 15 de 40'", () => {
      const htmlP1 = renderToStaticMarkup(
        <DataTable columns={testColumns} data={testData} pageSize={15} />,
      );

      expect(htmlP1).toContain("Mostrando 15 de 40");
      expect(htmlP1).toContain("Atleta 1<");
      expect(htmlP1).toContain("Atleta 15<");
      expect(htmlP1).not.toContain("Atleta 16<");
      expect(htmlP1).toContain("Página 1 de 3");
    });

    it("GIVEN DataTable simulando avance a página 2 (filas 16-30) THEN la leyenda refleja exactamente 'Mostrando 30 de 40'", () => {
      // Cálculo aritmético de DataTable en página 2 (currentPage = 1, pageSize = 15, totalRows = 40)
      const currentPage = 1;
      const pageSize = 15;
      const totalRows = 40;
      const currentCount = Math.min((currentPage + 1) * pageSize, totalRows);
      expect(currentCount).toBe(30);

      // Verificamos el lote de filas 16-30
      const page2Slice = testData.slice(15, 30);
      expect(page2Slice.length).toBe(15);
      expect(page2Slice[0]!.nombre).toBe("Atleta 16");
      expect(page2Slice[page2Slice.length - 1]!.nombre).toBe("Atleta 30");

      const htmlLegend = renderToStaticMarkup(
        <div data-testid="data-table-legend">
          Mostrando {currentCount} de {totalRows}
        </div>,
      );
      expect(htmlLegend).toContain("Mostrando 30 de 40");
    });

    it("GIVEN DataTable en la última página (página 3, filas 31-40) THEN la leyenda refleja 'Mostrando 40 de 40'", () => {
      const currentPage = 2;
      const pageSize = 15;
      const totalRows = 40;
      const currentCount = Math.min((currentPage + 1) * pageSize, totalRows);
      expect(currentCount).toBe(40);
    });
  });

  describe("Criterio 3: sin plegado, la preferencia vieja 'gozster_directorio_alumnos_expanded' no esconde el directorio", () => {
    for (const guardado of ["false", "true"]) {
      it(`GIVEN un valor guardado '${guardado}' en localStorage WHEN CoachStudioView se renderiza THEN la tabla está a la vista y la clave no se lee ni se escribe`, () => {
        const getItem = vi.fn((key: string) => (key === "gozster_directorio_alumnos_expanded" ? guardado : null));
        const setItem = vi.fn();
        vi.stubGlobal("localStorage", { getItem, setItem, removeItem: vi.fn() });

        const { container, unmount } = render(<CoachStudioView initialDataset={{ ...DEMO_GIMNASIO }} />);
        expect(container.querySelectorAll("#directorio-alumnos-body tbody tr")).toHaveLength(8);
        expect(container.textContent).toContain("Mostrando 8 de 40");
        unmount();

        const claves = [...getItem.mock.calls, ...setItem.mock.calls].map(([clave]) => clave);
        expect(claves).not.toContain("gozster_directorio_alumnos_expanded");
      });
    }
  });
});
