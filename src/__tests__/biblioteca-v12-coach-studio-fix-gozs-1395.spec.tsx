import * as fs from "node:fs";
import * as path from "node:path";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const { addTransitionTypeSpy, viewTransitionRenderSpy } = vi.hoisted(() => ({
  addTransitionTypeSpy: vi.fn(),
  viewTransitionRenderSpy: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const ActualViewTransition = (actual as Record<string, unknown>).ViewTransition as
    | React.ComponentType<{ children?: React.ReactNode }>
    | undefined;
  return {
    ...actual,
    addTransitionType: (tipo: string) => {
      addTransitionTypeSpy(tipo);
      if (typeof actual.addTransitionType === "function") {
        actual.addTransitionType(tipo);
      }
    },
    ViewTransition: (props: Record<string, unknown>) => {
      viewTransitionRenderSpy(props);
      return ActualViewTransition
        ? actual.createElement(ActualViewTransition, props)
        : (props.children as React.ReactNode);
    },
  };
});
import {
  EjerciciosLibraryTab,
  LOTE_EJERCICIOS_BIBLIOTECA,
  UMBRAL_VIEW_TRANSITION_FILTRO,
} from "@/components/coach/ejercicios-library-tab";
import { ExercisePreviewModal } from "@/components/coach/routine-builder/exercise-preview-modal";
import { QuickSwapModal } from "@/components/coach/quick-swap-modal";
import { RoutineBuilderWeeklyBoard } from "@/components/coach/routine-builder/routine-builder-weekly-board";
import { Chip } from "@/components/ui/chip";
import { filtrarCatalogoEjercicios } from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1395" } }, error: null }),
    },
    from: () => ({
      insert: vi.fn().mockResolvedValue({ error: null }),
      update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
      delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    }),
  }),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1395" } }, error: null }),
    },
    from: () => ({
      select: () => ({
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    }),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

vi.mock("@/services/plan-alumno-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/plan-alumno-service")>();
  return {
    ...actual,
    fetchPlanAlumno: vi.fn(async () => null),
  };
});
vi.mock("@/services/sustitutos-molestia-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/sustitutos-molestia-service")>();
  return {
    ...actual,
    fetchSustitutosYAvisosMolestia: vi.fn(async () => null),
  };
});

const JSON_PATH = path.resolve(
  __dirname,
  "../../supabase/seed_data/Enciclopedia_Ejercicios_GOZS_BASE_MAESTRA_v1.2_saneada_v2.json",
);
const rawV12 = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8")) as {
  ejercicios: Array<{
    id: string;
    bloque_num: number;
    bloque: string;
    patron_movimiento: string;
    familia: string;
    ejercicio: string;
    material: string;
    equipamiento_tags: string[];
    lateralidad: string;
    apoyo_agarre_posicion: string;
    nivel: string;
    tipo_contraccion: string;
    enfoque: string;
    alto_rendimiento: boolean;
    musculos_principales: string[];
    musculos_secundarios: string[];
    grupo_muscular_macro: string[];
    regresiones_ids: string[];
    progresiones_ids: string[];
    que_cambia: string;
    tipo_registro: string;
    genera_pr: boolean;
    cuidar_molestia: string[];
    alias_busqueda: string[];
    video_1: { url: string } | null;
    video_2: { url: string } | null;
    estado_video: string;
  }>;
};

const CATALOGO_V12: Ejercicio[] = rawV12.ejercicios.map((e) => ({
  id: `uuid-${e.id}`,
  codigo: e.id,
  archivado: false,
  nombre: e.ejercicio,
  comentario: e.que_cambia,
  url_video: e.video_1?.url ?? null,
  url_video_2: e.video_2?.url ?? null,
  estado_video: e.estado_video,
  bloque_num: e.bloque_num,
  bloque: e.bloque,
  patron_movimiento: e.patron_movimiento,
  familia: e.familia,
  material: e.material,
  equipamiento_tags: e.equipamiento_tags,
  lateralidad: e.lateralidad,
  apoyo_agarre_posicion: e.apoyo_agarre_posicion,
  nivel: e.nivel,
  tipo_contraccion: e.tipo_contraccion,
  enfoque: e.enfoque,
  alto_rendimiento: e.alto_rendimiento,
  musculos_principales: e.musculos_principales,
  musculos_secundarios: e.musculos_secundarios,
  grupo_muscular_macro: e.grupo_muscular_macro,
  que_cambia: e.que_cambia,
  tipo_registro: e.tipo_registro,
  genera_pr: e.genera_pr,
  cuidar_molestia: e.cuidar_molestia,
  alias_busqueda: e.alias_busqueda,
  regresiones_codigos: e.regresiones_ids,
  progresiones_codigos: e.progresiones_ids,
  usa_barra: ["RD20", "EH30", "BC21", "EV03", "TH17", "RD145"].includes(e.id),
  creado_por: null,
  created_at: "2026-12-11T00:00:00Z",
  updated_at: "2026-12-11T00:00:00Z",
}));

const EJ_ARCHIVADO: Ejercicio = {
  id: "uuid-arch-1395",
  codigo: null,
  archivado: true,
  nombre: "Rotaciones de hombro con disco",
  comentario: null,
  url_video: null,
  musculos_principales: ["Hombros"],
  musculos_secundarios: [],
  creado_por: null,
  created_at: "2026-10-30T00:00:00Z",
  updated_at: "2026-12-11T00:00:00Z",
};

const EJ_PROPIO: Ejercicio = {
  id: "uuid-propio-1395",
  codigo: null,
  archivado: false,
  nombre: "Press artesanal del coach",
  comentario: null,
  url_video: null,
  musculos_principales: ["Pecho"],
  musculos_secundarios: [],
  creado_por: "coach-1395",
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const CATALOGO_MIXTO: Ejercicio[] = [...CATALOGO_V12, EJ_ARCHIVADO, EJ_PROPIO];
const porCodigo = (c: string) => CATALOGO_V12.find((e) => e.codigo === c)!;

function buscarPorTestIdPrefijo(root: HTMLElement, prefijo: string): HTMLElement[] {
  return Array.from(root.querySelectorAll("[data-testid]")).filter((el) =>
    (el.getAttribute("data-testid") ?? "").startsWith(prefijo),
  ) as HTMLElement[];
}

describe("GOZS-1395 · Hallazgo 1: paginación por lotes y umbral de ViewTransition en EjerciciosLibraryTab", () => {
  it("con los 825 ejercicios v1.2 renderiza el primer lote, desactiva ViewTransition de filtro, pagina con Mostrar más y reinicia al filtrar o limpiar", () => {
    addTransitionTypeSpy.mockClear();
    viewTransitionRenderSpy.mockClear();
    const r = render(
      <EjerciciosLibraryTab
        ejercicios={CATALOGO_MIXTO}
        ejerciciosEnRutina={[]}
        currentUserId="coach-1395"
      />,
    );

    const lista = r.getByTestId("ejercicios-list");
    expect(lista.getAttribute("data-vt-filtro")).toBe("false");
    expect(viewTransitionRenderSpy).not.toHaveBeenCalled();
    expect(buscarPorTestIdPrefijo(lista, "ejercicio-card-").length).toBe(
      LOTE_EJERCICIOS_BIBLIOTECA,
    );
    expect(r.getByTestId("ejercicios-conteo").textContent).toContain(
      `Mostrando ${LOTE_EJERCICIOS_BIBLIOTECA} de 826 ejercicios`,
    );

    // Cargar segundo lote incremental
    fireEvent.click(r.getByTestId("btn-mostrar-mas-ejercicios"));
    expect(buscarPorTestIdPrefijo(r.getByTestId("ejercicios-list"), "ejercicio-card-").length).toBe(
      LOTE_EJERCICIOS_BIBLIOTECA * 2,
    );
    expect(r.getByTestId("ejercicios-conteo").textContent).toContain(
      `Mostrando ${LOTE_EJERCICIOS_BIBLIOTECA * 2} de 826 ejercicios`,
    );

    // Filtrar por "Bíceps y antebrazo" no dispara addTransitionType("filtro") ni monta ViewTransition y reinicia al primer lote
    addTransitionTypeSpy.mockClear();
    viewTransitionRenderSpy.mockClear();
    const esperadosBiceps = filtrarCatalogoEjercicios(CATALOGO_MIXTO, {
      grupoMuscular: "Bíceps y antebrazo",
      incluirArchivados: false,
    }).length;
    fireEvent.click(r.getByTestId("filtro-musculo-biceps-y-antebrazo"));
    expect(addTransitionTypeSpy).not.toHaveBeenCalled();
    expect(viewTransitionRenderSpy).not.toHaveBeenCalled();
    expect(buscarPorTestIdPrefijo(r.getByTestId("ejercicios-list"), "ejercicio-card-").length).toBe(
      Math.min(LOTE_EJERCICIOS_BIBLIOTECA, esperadosBiceps),
    );
    expect(r.getByTestId("ejercicios-conteo").textContent).toContain(String(esperadosBiceps));
    expect(r.getByTestId("ejercicios-conteo").textContent).toContain("826 activos");

    // Limpiar filtros vuelve a 826 totales mostrando el primer lote, sin ViewTransition de filtro
    fireEvent.click(r.getByTestId("btn-limpiar-filtros-ejercicios"));
    expect(addTransitionTypeSpy).not.toHaveBeenCalled();
    expect(viewTransitionRenderSpy).not.toHaveBeenCalled();
    expect(buscarPorTestIdPrefijo(r.getByTestId("ejercicios-list"), "ejercicio-card-").length).toBe(
      LOTE_EJERCICIOS_BIBLIOTECA,
    );
    expect(r.getByTestId("ejercicios-conteo").textContent).toContain(
      `Mostrando ${LOTE_EJERCICIOS_BIBLIOTECA} de 826 ejercicios`,
    );

    // Búsqueda por código de 5 caracteres ("RD145") encuentra el ejercicio fuera del primer lote
    fireEvent.change(r.getByTestId("search-ejercicios-input"), { target: { value: "RD145" } });
    expect(buscarPorTestIdPrefijo(r.getByTestId("ejercicios-list"), "ejercicio-card-").length).toBe(1);
    expect(r.getByTestId(`ejercicio-codigo-${porCodigo("RD145").id}`).textContent).toBe("RD145");
  });

  it("en listas cortas (<= umbral) mantiene todas las tarjetas en el primer lote y conserva ViewTransition + addTransitionType('filtro')", () => {
    const listaCorta = CATALOGO_V12.slice(0, Math.min(8, UMBRAL_VIEW_TRANSITION_FILTRO));
    addTransitionTypeSpy.mockClear();
    viewTransitionRenderSpy.mockClear();

    const r = render(
      <EjerciciosLibraryTab
        ejercicios={listaCorta}
        ejerciciosEnRutina={[]}
        currentUserId="coach-1395"
      />,
    );

    const lista = r.getByTestId("ejercicios-list");
    expect(lista.getAttribute("data-vt-filtro")).toBe("true");
    expect(buscarPorTestIdPrefijo(lista, "ejercicio-card-").length).toBe(listaCorta.length);
    expect(r.queryByTestId("btn-mostrar-mas-ejercicios")).toBeNull();
    // 2 <ViewTransition> por tarjeta (tarjeta + nombre compartido del visor)
    expect(viewTransitionRenderSpy).toHaveBeenCalledTimes(listaCorta.length * 2);

    addTransitionTypeSpy.mockClear();
    fireEvent.click(r.getByTestId("filtro-musculo-biceps-y-antebrazo"));
    expect(addTransitionTypeSpy).toHaveBeenCalledWith("filtro");
  });
});

describe("GOZS-1395 · Hallazgo 2: VideoFrame en ExercisePreviewModal sin space-y-4 redundante ni colapso en Grid", () => {
  it("elimina space-y-4 de DialogBody y asigna ancho completo al VideoFrame en Video 1 y Video 2", () => {
    const bc01 = porCodigo("BC01");
    const r = render(
      <ExercisePreviewModal
        exercise={bc01}
        isOpen
        onClose={vi.fn()}
        catalogoEjercicios={CATALOGO_V12}
      />,
    );

    const modal = r.getByTestId("exercise-preview-modal");
    const cuerpo = modal.querySelector(".s-dialogo__cuerpo");
    expect(cuerpo).toBeTruthy();
    expect(cuerpo?.className).not.toContain("space-y-4");

    const frame1 = r.getByTestId("exercise-preview-video-frame");
    expect(frame1.className).toContain("s-video");
    expect(frame1.className).toContain("w-full");

    fireEvent.click(r.getByTestId("exercise-preview-video-tab-2"));
    const frame2 = r.getByTestId("exercise-preview-video-frame");
    expect(frame2.className).toContain("s-video");
    expect(frame2.className).toContain("w-full");
  });
});

describe("GOZS-1395 · Hallazgo 3: chips de código v1.2 de ancho automático y fuente monoespaciada", () => {
  it("reemplaza variant='key' (.s-chip--tecla) por outline + font-mono en Biblioteca, ExercisePreviewModal y QuickSwapModal, conservando key para atajos de 1 letra", () => {
    const muestra = [porCodigo("BC01"), porCodigo("PO55"), porCodigo("AI33"), porCodigo("RD145")];

    // 1. EjerciciosLibraryTab
    const lib = render(<EjerciciosLibraryTab ejercicios={muestra} ejerciciosEnRutina={[]} />);
    for (const ej of muestra) {
      const chip = lib.getByTestId(`ejercicio-codigo-${ej.id}`);
      expect(chip.textContent).toBe(ej.codigo);
      expect(chip.className).toContain("s-chip--contorno");
      expect(chip.className).toContain("font-mono");
      expect(chip.className).not.toContain("s-chip--tecla");
    }
    lib.unmount();

    // 2. ExercisePreviewModal
    const preview = render(
      <ExercisePreviewModal
        exercise={porCodigo("RD145")}
        isOpen
        onClose={vi.fn()}
        catalogoEjercicios={CATALOGO_V12}
      />,
    );
    const previewChip = preview.getByTestId("exercise-preview-codigo");
    expect(previewChip.textContent).toBe("RD145");
    expect(previewChip.className).toContain("s-chip--contorno");
    expect(previewChip.className).toContain("font-mono");
    expect(previewChip.className).not.toContain("s-chip--tecla");
    preview.unmount();

    // 3. QuickSwapModal
    const ai33 = porCodigo("AI33");
    const swap = render(
      <QuickSwapModal
        isOpen
        onClose={vi.fn()}
        alumnoNombre="Atleta Demo"
        alumnoId="al-1"
        ejercicioActual={ai33.nombre}
        ejercicioActualId={ai33.id}
        zona="Ingle / aductor"
        catalogoEjercicios={CATALOGO_MIXTO}
        onSwapSuccess={vi.fn()}
      />,
    );
    const swapChips = buscarPorTestIdPrefijo(swap.container, "quick-swap-codigo-");
    expect(swapChips.length).toBeGreaterThan(0);
    for (const chip of swapChips) {
      expect(chip.className).toContain("s-chip--contorno");
      expect(chip.className).toContain("font-mono");
      expect(chip.className).not.toContain("s-chip--tecla");
    }
    swap.unmount();

    // 4. Keycap de 1 letra sigue usando .s-chip--tecla intacto
    const keycap = render(<Chip variant="key" data-testid="atajo-tecla">F</Chip>);
    expect(keycap.getByTestId("atajo-tecla").className).toContain("s-chip--tecla");
  });
});

describe("GOZS-1395 · Hallazgo 4: contador móvil del Tablero Semanal excluye ejercicios archivados", () => {
  it("muestra únicamente la cantidad de ejercicios activos en Biblioteca (N)", () => {
    const arch2: Ejercicio = { ...EJ_ARCHIVADO, id: "uuid-arch-2", nombre: "Ejercicio archivado 2" };
    const r = render(
      <RoutineBuilderWeeklyBoard
        isOpen
        embedded
        onClose={vi.fn()}
        catalogoEjercicios={[porCodigo("BC01"), porCodigo("PO55"), EJ_PROPIO, EJ_ARCHIVADO, arch2]}
      />,
    );

    const btnMovil = r.getByTestId("board-toggle-catalog-drawer");
    expect(btnMovil.textContent).toContain("Biblioteca (3)");
    expect(btnMovil.textContent).not.toContain("Biblioteca (5)");
    r.unmount();

    // También con el catálogo v1.2 completo (825 oficiales + 1 propio + 1 archivado = 826 activos)
    const full = render(
      <RoutineBuilderWeeklyBoard
        isOpen
        embedded
        onClose={vi.fn()}
        catalogoEjercicios={CATALOGO_MIXTO}
      />,
    );
    expect(full.getByTestId("board-toggle-catalog-drawer").textContent).toContain("Biblioteca (826)");
    expect(full.getByTestId("board-toggle-catalog-drawer").textContent).not.toContain("Biblioteca (827)");
  });
});
