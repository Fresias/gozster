import * as fs from "node:fs";
import * as path from "node:path";
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const iframeSrc = (el: HTMLElement): string =>
  el.getAttribute("src") ?? (el as HTMLIFrameElement).src ?? "";
import {
  BLOQUES_CATALOGO_V12,
  buscarCoincidenciasOficiales,
  EQUIPAMIENTO_TAGS_V12,
  esEjercicioPropio,
  filtrarCatalogoEjercicios,
  GRUPOS_MUSCULARES_MACRO_V12,
  obtenerEjerciciosArchivadosEnRutina,
  obtenerSustitutosPorMolestia,
  resolverRelacionesEjercicio,
  TEXTO_EJERCICIO_PROPIO,
  TEXTO_RUTINA_CON_ARCHIVADOS,
} from "@/lib/catalogo-ejercicios-v12";
import { AVISOS_POR_BLOQUE_V12, SUSTITUTOS_MOLESTIA_V12 } from "@/lib/sustitutos-molestia-v12";
import { EjerciciosLibraryTab } from "@/components/coach/ejercicios-library-tab";
import { ExercisePreviewModal } from "@/components/coach/routine-builder/exercise-preview-modal";
import { RoutineBuilderModal } from "@/components/coach/routine-builder/routine-builder-modal";
import { RoutineBuilderWeeklyBoard } from "@/components/coach/routine-builder/routine-builder-weekly-board";
import { QuickSwapModal } from "@/components/coach/quick-swap-modal";
import { ExerciseVideoModal } from "@/components/athlete/exercise-video-modal";
import { ExercisePreviewCard } from "@/components/athlete/exercise-preview-card";
import { useAthleteStore, type LiveWorkoutExercise } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { claveDia } from "@/lib/clases";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1391" } }, error: null }),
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
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1391" } }, error: null }),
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

// Cargar el JSON saneado real (825 ejercicios) como fixture fiel de la Biblioteca Maestra v1.2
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

// GOZS-1520: el catálogo vigente usa la taxonomía de 9 bloques (misma asignación que la migración 20261226120000).
const TAXONOMIA_9 = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../supabase/seed_data/taxonomia-9-bloques-gozs-1520.json"), "utf-8"),
) as {
  bloques: Array<{ num: number; nombre: string }>;
  asignacion_codigo_a_bloque_num_y_patron: Record<string, [number, string]>;
};
const bloqueVigente = (codigo: string) => {
  const [num, patron] = TAXONOMIA_9.asignacion_codigo_a_bloque_num_y_patron[codigo]!;
  return { num, nombre: TAXONOMIA_9.bloques.find((b) => b.num === num)!.nombre, patron };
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
  bloque_num: bloqueVigente(e.id).num,
  bloque: bloqueVigente(e.id).nombre,
  patron_movimiento: bloqueVigente(e.id).patron,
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
  id: "uuid-arch-1",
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
  id: "uuid-propio-1",
  codigo: null,
  archivado: false,
  nombre: "Press artesanal del coach",
  comentario: "Variante casera",
  url_video: null,
  musculos_principales: ["Pecho"],
  musculos_secundarios: [],
  creado_por: "coach-1391",
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const CATALOGO_MIXTO: Ejercicio[] = [...CATALOGO_V12, EJ_ARCHIVADO, EJ_PROPIO];
const porCodigo = (c: string) => CATALOGO_V12.find((e) => e.codigo === c)!;

describe("GOZS-1391 · Taxonomía, filtros v1.2, sustitutos por molestia y búsqueda", () => {
  it("cubre los 9 bloques, 12 tags de equipamiento, 12 grupos macro, niveles, unilateral, alto rendimiento y excluye archivados", () => {
    expect(BLOQUES_CATALOGO_V12).toHaveLength(9);
    expect(EQUIPAMIENTO_TAGS_V12).toHaveLength(12);
    expect(GRUPOS_MUSCULARES_MACRO_V12).toHaveLength(12);
    expect(GRUPOS_MUSCULARES_MACRO_V12).toContain("Bíceps y antebrazo");
    expect(GRUPOS_MUSCULARES_MACRO_V12).not.toContain("Bíceps");

    // Excluye archivados por defecto
    const activos = filtrarCatalogoEjercicios(CATALOGO_MIXTO);
    expect(activos.some((e) => e.id === EJ_ARCHIVADO.id)).toBe(false);
    expect(activos).toHaveLength(826); // 825 oficiales + 1 propio

    // Cada uno de los 12 tags de equipamiento devuelve ejercicios coherentes
    for (const tag of EQUIPAMIENTO_TAGS_V12) {
      const res = filtrarCatalogoEjercicios(CATALOGO_MIXTO, { equipamiento: tag });
      expect(res.length, `Equipamiento ${tag}`).toBeGreaterThan(0);
      expect(res.every((e) => e.equipamiento_tags?.includes(tag) && e.archivado !== true)).toBe(true);
    }

    // Cada uno de los 12 grupos musculares macro devuelve ejercicios coherentes
    for (const macro of GRUPOS_MUSCULARES_MACRO_V12) {
      const res = filtrarCatalogoEjercicios(CATALOGO_MIXTO, { grupoMuscular: macro });
      expect(res.length, `Grupo macro ${macro}`).toBeGreaterThan(0);
      expect(res.every((e) => e.archivado !== true)).toBe(true);
    }

    // Nivel, unilateral, alto rendimiento y familia
    const avanzadosUni = filtrarCatalogoEjercicios(CATALOGO_MIXTO, {
      bloque: 2,
      nivel: "Avanzado",
      soloUnilateral: true,
    });
    expect(avanzadosUni.length).toBeGreaterThan(0);
    expect(avanzadosUni.every((e) => e.bloque_num === 2 && e.nivel === "Avanzado")).toBe(true);

    const ar = filtrarCatalogoEjercicios(CATALOGO_MIXTO, { soloAltoRendimiento: true });
    expect(ar.length).toBeGreaterThan(0);
    expect(ar.every((e) => e.alto_rendimiento === true)).toBe(true);
  });

  it("excluye exactamente por cuidar_molestia (incluidos 'Ingle / aductor' y 'Cadera / flexores') y busca por nombre, alias y código", () => {
    for (const zona of ["Ingle / aductor", "Cadera / flexores", "Espalda baja", "Rodilla"]) {
      const conEsaMolestia = CATALOGO_V12.filter((e) => e.cuidar_molestia?.includes(zona));
      expect(conEsaMolestia.length, `Ejercicios con cuidar_molestia=${zona}`).toBeGreaterThan(0);

      const excluidos = filtrarCatalogoEjercicios(CATALOGO_MIXTO, { excluirMolestia: zona });
      expect(excluidos.some((e) => e.cuidar_molestia?.includes(zona))).toBe(false);
      expect(excluidos.length).toBe(826 - conEsaMolestia.length);
    }

    // Búsqueda por código, alias y nombre
    expect(filtrarCatalogoEjercicios(CATALOGO_MIXTO, { busqueda: "RD40" }).map((e) => e.codigo)).toContain("RD40");
    expect(filtrarCatalogoEjercicios(CATALOGO_MIXTO, { busqueda: "squat-to-stand" }).map((e) => e.codigo)).toContain("MO73");
    expect(filtrarCatalogoEjercicios(CATALOGO_MIXTO, { busqueda: "wrist curl" }).map((e) => e.codigo)).toEqual(
      expect.arrayContaining(["BI27", "BI28"]),
    );
  });

  it("las 56 reglas de sustitutos_por_molestia y los 9 avisos_por_bloque resuelven sustitutos activos sin discrepancias de nombres", () => {
    expect(SUSTITUTOS_MOLESTIA_V12).toHaveLength(56);
    expect(AVISOS_POR_BLOQUE_V12).toHaveLength(9);

    for (const regla of SUSTITUTOS_MOLESTIA_V12) {
      // Buscar un ejercicio del mismo bloque que no esté en opciones_codigos (o cualquiera del bloque)
      const ejemploBloque = CATALOGO_V12.find((e) => e.bloque_num === regla.bloque_num)!;
      const res = obtenerSustitutosPorMolestia({
        ejercicioActual: ejemploBloque,
        zonaMolestia: regla.zona_molestia,
        catalogo: CATALOGO_MIXTO,
      });
      expect(res.reglaAplicada?.zona_molestia, `${regla.bloque} · ${regla.zona_molestia}`).toBe(
        regla.zona_molestia,
      );
      expect(res.sustitutos.length, `${regla.bloque} · ${regla.zona_molestia}`).toBeGreaterThan(0);
      expect(res.sustitutos.every((s) => s.archivado !== true)).toBe(true);
      expect(res.avisoBloque).toBeTruthy();
    }
  });
});

describe("GOZS-1391 · Ficha con 2 videos, regresiones/progresiones navegables y Quick Swap", () => {
  it("ExercisePreviewModal permite alternar Video 1 / Video 2 y navegar regresiones/progresiones con botón Volver", () => {
    const bc01 = porCodigo("BC01"); // tiene video_1, video_2 y progresiones_codigos
    expect(bc01.url_video).toBeTruthy();
    expect(bc01.url_video_2).toBeTruthy();
    const { progresiones } = resolverRelacionesEjercicio(bc01, CATALOGO_V12);
    expect(progresiones.length).toBeGreaterThan(0);
    const primeraProg = progresiones[0]!;

    const r = render(
      <ExercisePreviewModal
        exercise={bc01}
        isOpen
        onClose={vi.fn()}
        catalogoEjercicios={CATALOGO_V12}
      />,
    );

    const iframe1 = r.getByTestId("exercise-preview-iframe");
    expect(iframeSrc(iframe1)).toContain("0PJfAdtzGSs");

    // Cambiar a Video 2
    fireEvent.click(r.getByTestId("exercise-preview-video-tab-2"));
    const iframe2 = r.getByTestId("exercise-preview-iframe");
    expect(iframeSrc(iframe2)).toContain("WRIXirnZVgk");

    // Navegar a la primera progresión y volver
    fireEvent.click(r.getByTestId(`nav-progresion-${primeraProg.codigo}`));
    expect(r.getByTestId("exercise-preview-modal").textContent).toContain(primeraProg.nombre);
    expect(r.getByTestId("exercise-preview-nav-back")).toBeTruthy();

    fireEvent.click(r.getByTestId("exercise-preview-nav-back"));
    expect(r.getByTestId("exercise-preview-modal").textContent).toContain(bc01.nombre);
  });

  it("QuickSwapModal carga los sustitutos oficiales para 'Ingle / aductor' y 'Cadera / flexores' con aviso del bloque", () => {
    const ai33 = porCodigo("AI33"); // Bloque 7 - Accesorios de tren inferior (regla 'Ingle / aductor')
    const cr10 = porCodigo("CR10"); // Bloque 5 - Core y zona media (regla 'Cadera / flexores')

    const rIngle = render(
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

    expect(rIngle.getByTestId("quick-swap-aviso-bloque").textContent).toContain("Sugerencias iniciales");
    expect(rIngle.getByTestId("biomechanical-safety-notice").textContent).toContain(
      "La similitud biomecánica no garantiza seguridad automática",
    );
    const reglaIngle = SUSTITUTOS_MOLESTIA_V12.find(
      (x) => x.bloque_num === ai33.bloque_num && x.zona_molestia === "Ingle / aductor",
    )!;
    const esperadoIngle = porCodigo(reglaIngle.opciones_codigos[0]!);
    expect(rIngle.getByTestId("alternatives-catalog-list").textContent).toContain(esperadoIngle.nombre);

    // Verificar que tampoco aparece el ejercicio archivado al buscarlo
    fireEvent.change(rIngle.getByTestId("quick-swap-search-input"), {
      target: { value: "Rotaciones de hombro con disco" },
    });
    expect(rIngle.getByTestId("alternatives-catalog-list").textContent).not.toContain(
      "Rotaciones de hombro con disco",
    );
    rIngle.unmount();

    // Bloque 5 - Core y zona media con zona 'Cadera / flexores'
    const rCadera = render(
      <QuickSwapModal
        isOpen
        onClose={vi.fn()}
        alumnoNombre="Atleta Demo"
        alumnoId="al-1"
        ejercicioActual={cr10.nombre}
        ejercicioActualId={cr10.id}
        zona="Cadera / flexores"
        catalogoEjercicios={CATALOGO_MIXTO}
        onSwapSuccess={vi.fn()}
      />,
    );
    expect(rCadera.getByTestId("quick-swap-aviso-bloque").textContent).toContain("Sugerencias iniciales");
    const reglaCadera = SUSTITUTOS_MOLESTIA_V12.find(
      (x) => x.bloque_num === cr10.bloque_num && x.zona_molestia === "Cadera / flexores",
    )!;
    const esperadoCadera = porCodigo(reglaCadera.opciones_codigos[0]!);
    expect(rCadera.getByTestId("alternatives-catalog-list").textContent).toContain(esperadoCadera.nombre);
    rCadera.unmount();
  });
});

describe("GOZS-1391 · Ejercicios propios (!), sugerencias oficiales y aviso de archivados en rutinas", () => {
  it("EjerciciosLibraryTab oculta archivados, muestra (!) en propios, filtra por v1.2 y sugiere oficiales al crear uno propio", () => {
    const muestra = [porCodigo("RD40"), porCodigo("BC21"), porCodigo("AI33"), porCodigo("BI27"), EJ_ARCHIVADO, EJ_PROPIO];
    const r = render(
      <EjerciciosLibraryTab
        ejercicios={muestra}
        ejerciciosEnRutina={[]}
        currentUserId="coach-1391"
      />,
    );

    // Chip oficial "Bíceps y antebrazo" presente dentro de los 12 grupos macro y funcional
    const chipBiceps = r.getByTestId("filtro-musculo-biceps-y-antebrazo");
    expect(chipBiceps.textContent).toContain("Bíceps y antebrazo");
    fireEvent.click(chipBiceps);
    expect(r.queryByTestId(`ejercicio-card-${porCodigo("BI27").id}`)).toBeTruthy();
    expect(r.queryByTestId(`ejercicio-card-${porCodigo("RD40").id}`)).toBeNull();
    fireEvent.click(r.getByTestId("filtro-musculo-todos"));

    // Archivado excluido del catálogo seleccionable
    expect(r.queryByTestId(`ejercicio-card-${EJ_ARCHIVADO.id}`)).toBeNull();
    // Propio visible con indicador (!) y texto exacto
    const chipPropio = r.getByTestId(`indicador-propio-${EJ_PROPIO.id}`);
    expect(chipPropio.textContent).toContain("(!)");
    expect(chipPropio.textContent).toContain(TEXTO_EJERCICIO_PROPIO);
    expect(esEjercicioPropio(EJ_PROPIO)).toBe(true);

    // Filtrar por equipamiento 'Máquina' deja solo los de máquina
    fireEvent.change(r.getByTestId("filtro-equipamiento"), { target: { value: "Máquina" } });
    expect(r.queryByTestId(`ejercicio-card-${porCodigo("RD40").id}`)).toBeTruthy();
    expect(r.queryByTestId(`ejercicio-card-${porCodigo("BC21").id}`)).toBeNull();

    // Abrir modal 'Nuevo ejercicio' y escribir un nombre parecido -> sugerencias de biblioteca oficial
    fireEvent.click(r.getByTestId("btn-nuevo-ejercicio"));
    fireEvent.change(r.getByTestId("input-ejercicio-nombre"), {
      target: { value: "Prensa de piernas" },
    });
    const sug = r.getByTestId("sugerencias-biblioteca-oficial");
    expect(sug.textContent).toContain("RD40");
    expect(sug.textContent).toContain("Prensa de piernas a 45°");

    // Verificación directa de la función de sugerencias sobre los 825 ejercicios
    const matches = buscarCoincidenciasOficiales("peso muerto rumano barra", CATALOGO_MIXTO);
    expect(matches.map((m) => m.codigo)).toContain("BC20");
  });

  it("RoutineBuilderModal y RoutineBuilderWeeklyBoard muestran el aviso de ejercicios archivados y el indicador (!) en propios", () => {
    const plan: PlanEntrenamiento = {
      id: "plan-arch-1",
      profesor_id: "coach-1391",
      alumno_id: null,
      nombre: "Rutina con archivado y propio",
      estado: "ACTIVO",
      tipo: "PLANTILLA",
      comentarios: "",
      fecha_inicio: "2026-12-10",
      fecha_fin: null,
      etiqueta: null,
      tags: [],
      plan_origen_id: null,
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    };
    const dias: DiaRutina[] = [
      {
        id: "dia-1",
        plan_id: plan.id,
        nombre: "Día 1",
        orden: 1,
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
      },
    ];
    const eer: EjercicioEnRutina[] = [
      {
        id: "eer-arch",
        dia_id: "dia-1",
        ejercicio_id: EJ_ARCHIVADO.id,
        orden: 1,
        series: 3,
        repeticiones: "12",
        descanso_segundos: 60,
        rpe_objetivo: "7",
        notas: null,
        es_superserie: false,
        grupo_superserie: null,
        tempo: null,
        tempo_activo: false,
        force_rpe_required: false,
        tipo_serie: "NORMAL",
        tipo_medicion: "REPS",
        tiempo_objetivo_segundos: null,
        es_unilateral: false,
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
      },
      {
        id: "eer-propio",
        dia_id: "dia-1",
        ejercicio_id: EJ_PROPIO.id,
        orden: 2,
        series: 3,
        repeticiones: "10",
        descanso_segundos: 90,
        rpe_objetivo: "8",
        notas: null,
        es_superserie: false,
        grupo_superserie: null,
        tempo: null,
        tempo_activo: false,
        force_rpe_required: false,
        tipo_serie: "NORMAL",
        tipo_medicion: "REPS",
        tiempo_objetivo_segundos: null,
        es_unilateral: false,
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
      },
    ];

    const muestraCat = [porCodigo("RD40"), EJ_ARCHIVADO, EJ_PROPIO];
    expect(obtenerEjerciciosArchivadosEnRutina([EJ_ARCHIVADO.id, EJ_PROPIO.id], muestraCat)).toEqual([
      EJ_ARCHIVADO,
    ]);

    // 1. Vista clásica (RoutineBuilderModal)
    const modal = render(
      <RoutineBuilderModal
        isOpen
        embedded
        onClose={vi.fn()}
        catalogoEjercicios={muestraCat}
        planInicial={plan}
        diasIniciales={dias}
        ejerciciosEnRutinaIniciales={eer}
      />,
    );
    const alertaModal = modal.getByTestId("alerta-rutina-ejercicios-archivados");
    expect(alertaModal.textContent).toContain(TEXTO_RUTINA_CON_ARCHIVADOS);
    expect(alertaModal.textContent).toContain(EJ_ARCHIVADO.nombre);
    expect(modal.getByTestId("badge-archivado-eer-arch")).toBeTruthy();
    expect(modal.getByTestId("indicador-propio-eer-propio").textContent).toContain(
      TEXTO_EJERCICIO_PROPIO,
    );
    modal.unmount();

    // 2. Vista tablero semanal (RoutineBuilderWeeklyBoard)
    const board = render(
      <RoutineBuilderWeeklyBoard
        isOpen
        embedded
        onClose={vi.fn()}
        catalogoEjercicios={muestraCat}
        planInicial={plan}
        diasIniciales={dias}
        ejerciciosEnRutinaIniciales={eer}
      />,
    );
    const alertaBoard = board.getByTestId("alerta-rutina-ejercicios-archivados");
    expect(alertaBoard.textContent).toContain(TEXTO_RUTINA_CON_ARCHIVADOS);
    expect(board.getByTestId("board-badge-archivado-eer-arch")).toBeTruthy();
    expect(board.getByTestId("board-indicador-propio-eer-propio").textContent).toContain(
      TEXTO_EJERCICIO_PROPIO,
    );
    // El ejercicio archivado NO está en el panel seleccionable del tablero
    expect(board.queryByTestId(`board-catalog-item-${EJ_ARCHIVADO.id}`)).toBeNull();
    expect(board.queryByTestId(`board-catalog-item-${porCodigo("RD40").id}`)).toBeTruthy();
  });
});

describe("GOZS-1391 · Athlete App: 2 videos, nombre actualizado y resiliencia con caché offline / series pendientes", () => {
  beforeEach(() => {
    useAthleteStore.getState().resetSessionToDefaults();
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
  });

  it("ExerciseVideoModal y ExercisePreviewCard soportan video_1 y video_2 y no se rompen con caché legado sin url_video_2", () => {
    const ejDosVideos: LiveWorkoutExercise = {
      id: "er-1",
      ejercicio_id: "uuid-BC01",
      codigo: "BC01",
      nombre: "Bisagra con bastón o pared",
      musculos_principales: ["Glúteos", "isquiosurales"],
      descanso_segundos: 90,
      rpe_objetivo: 7,
      repeticiones_objetivo: "10",
      series: [],
      url_video: "https://www.youtube.com/watch?v=0PJfAdtzGSs",
      url_video_2: "https://www.youtube.com/watch?v=WRIXirnZVgk",
      notas: "Espalda neutra",
    };

    const modal = render(<ExerciseVideoModal exercise={ejDosVideos} isOpen onClose={vi.fn()} />);
    expect(iframeSrc(modal.getByTestId("youtube-iframe"))).toContain("0PJfAdtzGSs");
    fireEvent.click(modal.getByTestId("athlete-video-tab-2"));
    expect(iframeSrc(modal.getByTestId("youtube-iframe"))).toContain("WRIXirnZVgk");
    modal.unmount();

    const preview = render(<ExercisePreviewCard exercise={ejDosVideos} onClose={vi.fn()} />);
    expect(iframeSrc(preview.getByTestId("exercise-preview-video"))).toContain(
      "0PJfAdtzGSs",
    );
    fireEvent.click(preview.getByTestId("exercise-preview-video-tab-2"));
    expect(iframeSrc(preview.getByTestId("exercise-preview-video"))).toContain(
      "WRIXirnZVgk",
    );
    preview.unmount();

    // Caché legado sin url_video_2 (undefined) -> funciona sin switcher ni crash
    const ejLegadoCache: LiveWorkoutExercise = {
      ...ejDosVideos,
      url_video_2: undefined,
    };
    const modalLegado = render(
      <ExerciseVideoModal exercise={ejLegadoCache} isOpen onClose={vi.fn()} />,
    );
    expect(modalLegado.queryByTestId("athlete-video-switcher")).toBeNull();
    expect(iframeSrc(modalLegado.getByTestId("youtube-iframe"))).toContain(
      "0PJfAdtzGSs",
    );
  });

  it("al recargar la rutina v1.2 sobre una sesión offline con series pendientes, actualiza nombre y videos sin perder series ni la cola", () => {
    const ALUMNO = "11111111-1111-4111-8111-111111111391";
    const PLAN = "22222222-2222-4222-8222-222222221391";
    const DIA = "33333333-3333-4333-8333-333333331391";
    const EJ_UUID = "44444444-4444-4444-8444-444444441391"; // UUID preservado tras fusión
    const ER_ID = "55555555-5555-4555-8555-555555551391";
    const SESION = "66666666-6666-4666-8666-666666661391";

    // Sesión en curso persistida en caché offline ANTES de v1.2 (nombre viejo, 1 video, 1 serie completada)
    const serieHecha = {
      numero_serie: 1,
      peso_kg: 120,
      reps_hechas: 10,
      rpe_real: 8,
      completada: true,
      estimated1RM: 160,
      set_type: "NORMAL" as const,
    };
    const seriePendiente = {
      numero_serie: 2,
      peso_kg: 120,
      reps_hechas: 10,
      rpe_real: null,
      completada: false,
      estimated1RM: 160,
      set_type: "NORMAL" as const,
    };

    useOfflineQueueStore.setState({
      isOnline: false,
      pendingEvents: [
        {
          id: "evt-offline-1",
          action: "WORKOUT_SET_COMPLETED",
          createdAt: new Date().toISOString(),
          payload: {
            sesionId: SESION,
            alumnoId: ALUMNO,
            diaId: DIA,
            fecha: claveDia(new Date()),
            ejercicioId: EJ_UUID,
            numeroSerie: 1,
            pesoKg: 120,
            repsHechas: 10,
            rpeReal: 8,
            completada: true,
          },
        },
      ],
    });

    // Plan actualizado con v1.2 (mismo UUID, nombre oficial y 2 videos)
    const planActualizado = {
      alumnos: [{ id: ALUMNO, nombre_completo: "Atleta Offline", nivel_vista_alumno: "SIMPLE" }],
      planes: [{ id: PLAN, alumno_id: ALUMNO, nombre: "Fuerza", estado: "ACTIVO" }],
      dias: [{ id: DIA, plan_id: PLAN, orden: 1, nombre: "Día Piernas" }],
      ejerciciosEnRutina: [
        {
          id: ER_ID,
          dia_id: DIA,
          ejercicio_id: EJ_UUID,
          orden: 1,
          series: 2,
          repeticiones: "10",
          descanso_segundos: 90,
          rpe_objetivo: 8,
        },
      ],
      ejercicios: [
        {
          id: EJ_UUID,
          codigo: "RD40",
          nombre: "Prensa de piernas a 45°",
          musculos_principales: ["Cuádriceps", "glúteos"],
          url_video: "https://www.youtube.com/watch?v=0PJfAdtzGSs",
          url_video_2: "https://www.youtube.com/watch?v=WRIXirnZVgk",
          usa_barra: false,
        },
      ],
    };

    useAthleteStore.setState({
      sesionesCompletadas: [],
      historialSesiones: [],
      planAlumno: planActualizado as any,
      currentSession: {
        id: SESION,
        nombre_rutina: "Atleta Offline: Día Piernas",
        fecha: claveDia(new Date()),
        studentId: ALUMNO,
        studentName: "Atleta Offline",
        dia_id: DIA,
        ejercicios: [
          {
            id: ER_ID,
            ejercicio_id: EJ_UUID,
            nombre: "Prensa 45°",
            musculos_principales: ["Piernas"],
            descanso_segundos: 90,
            rpe_objetivo: 8,
            repeticiones_objetivo: "10",
            series: [serieHecha, seriePendiente],
            url_video: "https://www.youtube.com/watch?v=oldVideoId11",
            notas: "Nota del coach",
            usa_barra: false,
          },
        ],
        molestias: [],
      },
    });

    expect(useAthleteStore.getState().loadStudentSession(ALUMNO, DIA)).toBe(true);

    const { currentSession } = useAthleteStore.getState();
    expect(currentSession.id).toBe(SESION);
    const ej = currentSession.ejercicios[0]!;
    expect(ej.ejercicio_id).toBe(EJ_UUID);
    expect(ej.codigo).toBe("RD40");
    expect(ej.nombre).toBe("Prensa de piernas a 45°");
    expect(ej.url_video).toBe("https://www.youtube.com/watch?v=0PJfAdtzGSs");
    expect(ej.url_video_2).toBe("https://www.youtube.com/watch?v=WRIXirnZVgk");
    // Series completadas y cola offline intactas
    expect(ej.series).toEqual([serieHecha, seriePendiente]);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(1);
    expect(useOfflineQueueStore.getState().pendingEvents[0]!.payload.ejercicioId).toBe(EJ_UUID);
  });
});
