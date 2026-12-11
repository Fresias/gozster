import * as fs from "node:fs";
import * as path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL, STUDIO_COACH_ID } from "./helpers/studio-v3";

const JSON_PATH = path.resolve(
  __dirname,
  "../../supabase/seed_data/Enciclopedia_Ejercicios_GOZS_BASE_MAESTRA_v1.2_saneada_v2.json",
);

interface RawEjercicioV12 {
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
}

function uuidV12(n: number): string {
  return `40001395-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function construirCatalogoCompletoV12() {
  const raw = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8")) as {
    ejercicios: RawEjercicioV12[];
  };

  const oficiales = raw.ejercicios.map((e, idx) => ({
    id: uuidV12(idx + 1),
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

  const archivado = {
    id: uuidV12(9001),
    codigo: null,
    archivado: true,
    nombre: "Rotaciones de hombro con disco",
    comentario: null,
    url_video: null,
    url_video_2: null,
    musculos_principales: ["Hombros"],
    musculos_secundarios: [],
    grupo_muscular_macro: ["Hombros"],
    creado_por: null,
    created_at: "2026-10-30T00:00:00Z",
    updated_at: "2026-12-11T00:00:00Z",
  };

  const propio = {
    id: uuidV12(9002),
    codigo: null,
    archivado: false,
    nombre: "Press artesanal del coach",
    comentario: "Ejercicio propio de prueba",
    url_video: null,
    url_video_2: null,
    musculos_principales: ["Pecho"],
    musculos_secundarios: [],
    grupo_muscular_macro: ["Pecho"],
    creado_por: STUDIO_COACH_ID,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
  };

  return {
    oficiales,
    archivado,
    propio,
    todos: [...oficiales, archivado, propio],
    porCodigo: (codigo: string) => oficiales.find((e) => e.codigo === codigo)!,
    soloUnVideo: oficiales.find((e) => Boolean(e.url_video) && !e.url_video_2)!,
  };
}

async function prepararRutinasConCatalogoCompleto(page: Page) {
  const catalogo = construirCatalogoCompletoV12();
  const bundle = await prepararStudio(page, "light");
  bundle.fixtures.ejercicios = catalogo.todos;
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: bundle.fixtures });
  await abrirStudio(page, "/studio/rutinas");
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  return catalogo;
}

async function verificarChipSinRecorteNiSolape(chip: Locator, contexto: string) {
  await expect(chip, `${contexto}: chip visible`).toBeVisible();
  const medicion = await chip.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const padre = el.parentElement;
    const hermanos = padre ? Array.from(padre.children).filter((c) => c !== el) : [];
    const solapes: string[] = [];
    for (const h of hermanos) {
      const hr = h.getBoundingClientRect();
      if (hr.width === 0 || hr.height === 0) continue;
      const sePisan =
        rect.left < hr.right - 0.5 &&
        rect.right > hr.left + 0.5 &&
        rect.top < hr.bottom - 0.5 &&
        rect.bottom > hr.top + 0.5;
      if (sePisan) {
        solapes.push(`${h.textContent?.trim() ?? h.tagName} (${JSON.stringify(hr)})`);
      }
    }
    return {
      text: el.textContent?.trim() ?? "",
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      width: rect.width,
      height: rect.height,
      solapes,
    };
  });

  expect(
    medicion.scrollWidth,
    `${contexto} (${medicion.text}): scrollWidth ${medicion.scrollWidth} > clientWidth ${medicion.clientWidth}`,
  ).toBeLessThanOrEqual(medicion.clientWidth);
  expect(
    medicion.solapes,
    `${contexto} (${medicion.text}): solape con elementos contiguos`,
  ).toEqual([]);
}

async function verificarVideoSinSolape(page: Page, contexto: string) {
  const frame = page.getByTestId("exercise-preview-video-frame");
  const muscles = page.getByTestId("exercise-preview-muscles");
  const equip = page.getByTestId("exercise-preview-equipamiento");

  await expect(frame, `${contexto}: VideoFrame visible`).toBeVisible();
  await expect(muscles, `${contexto}: músculos visible`).toBeVisible();

  const rects = await page.evaluate(() => {
    const videoEl = document.querySelector('[data-testid="exercise-preview-video-frame"]')!;
    const musclesEl = document.querySelector('[data-testid="exercise-preview-muscles"]')!;
    const equipEl = document.querySelector('[data-testid="exercise-preview-equipamiento"]');
    const molestiasEl = document.querySelector('[data-testid="exercise-preview-molestias"]');
    const cuerpoEl = document.querySelector('[data-testid="exercise-preview-modal"] .s-dialogo__cuerpo');

    const v = videoEl.getBoundingClientRect();
    const m = musclesEl.getBoundingClientRect();
    const eq = equipEl ? equipEl.getBoundingClientRect() : null;
    const mol = molestiasEl ? molestiasEl.getBoundingClientRect() : null;
    return {
      video: { top: v.top, bottom: v.bottom, width: v.width, height: v.height },
      muscles: { top: m.top, bottom: m.bottom },
      equip: eq ? { top: eq.top, bottom: eq.bottom } : null,
      molestias: mol ? { top: mol.top, bottom: mol.bottom } : null,
      gridRows: cuerpoEl ? getComputedStyle(cuerpoEl).gridTemplateRows : "",
    };
  });

  // Relación 16:9 completa en flujo (sin colapsar a 16 px)
  expect(rects.video.height, `${contexto}: VideoFrame colapsado (${rects.gridRows})`).toBeGreaterThan(150);
  const ratio = rects.video.width / rects.video.height;
  expect(Math.abs(ratio - 16 / 9), `${contexto}: ratio ${ratio.toFixed(2)} fuera de 16:9`).toBeLessThan(0.15);

  // Cero solapamiento con Músculos, Equipamiento ni Molestias
  expect(
    rects.video.bottom,
    `${contexto}: video.bottom (${rects.video.bottom}) > muscles.top (${rects.muscles.top})`,
  ).toBeLessThanOrEqual(rects.muscles.top + 0.5);

  if (rects.equip) {
    expect(
      rects.video.bottom,
      `${contexto}: video.bottom (${rects.video.bottom}) > equip.top (${rects.equip.top})`,
    ).toBeLessThanOrEqual(rects.equip.top + 0.5);
  }
  if (rects.molestias) {
    expect(
      rects.video.bottom,
      `${contexto}: video.bottom (${rects.video.bottom}) > molestias.top (${rects.molestias.top})`,
    ).toBeLessThanOrEqual(rects.molestias.top + 0.5);
  }
}

const VIEWPORTS = [
  { nombre: "1440x900", width: 1440, height: 900 },
  { nombre: "768x1024", width: 768, height: 1024 },
  { nombre: "390x844", width: 390, height: 844 },
] as const;

test.describe("GOZS-1395 · Coach Studio con catálogo completo v1.2 (825 ejercicios)", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`);
  });

  test("Hallazgo 1: filtrar los 825 ejercicios en EjerciciosLibraryTab responde rápido, pagina por lotes y reinicia al filtrar o limpiar", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await prepararRutinasConCatalogoCompleto(page);
    await page.getByTestId("tab-biblioteca-ejercicios").click();
    await expect(page.getByTestId("ejercicios-list")).toBeVisible({ timeout: 30_000 });
    // Esperar a que termine la transición de cambio de pestaña antes de medir el primer filtro
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every(
          (a) =>
            !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") ||
            a.playState !== "running",
        ),
    );

    const tarjetas = page.getByTestId("ejercicios-list").locator('[data-testid^="ejercicio-card-"]');
    // Lote inicial paginado (48) y conteo real de 826 activos (825 oficiales + 1 propio; archivado fuera)
    await expect(tarjetas).toHaveCount(48);
    await expect(page.getByTestId("ejercicios-conteo")).toContainText("Mostrando 48 de 826 ejercicios");

    // Medir tiempo real de cada filtro (holgura CI < 1000 ms)
    const medirMs = async (etiqueta: string, accion: () => Promise<void>) => {
      const inicio = Date.now();
      await accion();
      const elapsed = Date.now() - inicio;
      expect(elapsed, `${etiqueta} tardó ${elapsed} ms`).toBeLessThan(1000);
      return elapsed;
    };

    const tBiceps = await medirMs("filtro Bíceps y antebrazo", async () => {
      await page.getByTestId("filtro-musculo-biceps-y-antebrazo").click();
      await expect(page.getByTestId("filtro-musculo-biceps-y-antebrazo")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("ejercicios-conteo")).toContainText("826 activos");
    });
    expect(await tarjetas.count()).toBeLessThanOrEqual(48);

    const tLimpiar1 = await medirMs("Limpiar filtros tras Bíceps", async () => {
      await page.getByTestId("btn-limpiar-filtros-ejercicios").click();
      await expect(page.getByTestId("ejercicios-conteo")).toContainText("Mostrando 48 de 826 ejercicios");
    });
    await expect(tarjetas).toHaveCount(48);

    // Cargar segundo lote con "Mostrar más" y confirmar que al filtrar se reinicia al primer lote
    await page.getByTestId("btn-mostrar-mas-ejercicios").click();
    await expect(tarjetas).toHaveCount(96);

    const tBloque = await medirMs("filtro bloque 1", async () => {
      await page.getByTestId("filtro-bloque").selectOption("1");
      await expect(page.getByTestId("ejercicios-conteo")).toContainText("(826 activos)");
    });
    expect(await tarjetas.count()).toBeLessThanOrEqual(48);

    const tEquip = await medirMs("filtro equipamiento Máquina", async () => {
      await page.getByTestId("filtro-equipamiento").selectOption("Máquina");
      await expect(page.getByTestId("filtro-equipamiento")).toHaveValue("Máquina");
    });

    const tMolestia = await medirMs("filtro excluir Rodilla", async () => {
      await page.getByTestId("filtro-excluir-molestia").selectOption("Rodilla");
      await expect(page.getByTestId("filtro-excluir-molestia")).toHaveValue("Rodilla");
    });

    const tLimpiar2 = await medirMs("Limpiar filtros final", async () => {
      await page.getByTestId("btn-limpiar-filtros-ejercicios").click();
      await expect(page.getByTestId("ejercicios-conteo")).toContainText("Mostrando 48 de 826 ejercicios");
    });

    console.log(
      `[GOZS-1395 perf 825 ejercicios] biceps=${tBiceps}ms limpiar1=${tLimpiar1}ms bloque=${tBloque}ms equip=${tEquip}ms molestia=${tMolestia}ms limpiar2=${tLimpiar2}ms`,
    );
    expect(pageErrors).toEqual([]);
  });

  test("Hallazgos 2, 3 y 4: VideoFrame 16:9 sin solape, chips de código v1.2 legibles y contador móvil consistente en 1440, 768 y 390 px", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    const catalogo = await prepararRutinasConCatalogoCompleto(page);
    const bc01 = catalogo.porCodigo("BC01");
    const ai33 = catalogo.porCodigo("AI33");
    const rd145 = catalogo.porCodigo("RD145");
    const unoSolo = catalogo.soloUnVideo;

    // 1. Verificar chips de código (4 y 5 caracteres) en Biblioteca en los 3 viewports
    await page.getByTestId("tab-biblioteca-ejercicios").click();
    await expect(page.getByTestId("ejercicios-list")).toBeVisible({ timeout: 30_000 });

    for (const codigo of ["BC01", "PO55", "AI33", "RD145"] as const) {
      const ej = catalogo.porCodigo(codigo);
      await page.getByTestId("search-ejercicios-input").fill(codigo);
      const chip = page.getByTestId(`ejercicio-codigo-${ej.id}`);
      await expect(chip).toBeVisible();
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await verificarChipSinRecorteNiSolape(chip, `Biblioteca ${codigo} @ ${vp.nombre}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("search-ejercicios-input").fill("");

    // 2. Ir al Constructor visual: verificar ExercisePreviewModal (1 video, 2 videos, scroll, chip código) y QuickSwapModal
    await page.getByTestId("tab-constructor-visual").click();
    await page.getByRole("button", { name: "Agregar Día" }).first().click();
    await expect(page.getByTestId("open-exercise-catalog-btn")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("open-exercise-catalog-btn").click();
    await expect(page.getByTestId("catalog-search-input")).toBeVisible();
    await expect(page.locator("#catalogo-maestro-titulo")).toContainText("(826)");

    // 2a. ExercisePreviewModal con BC01 (2 videos + músculos + equipamiento + molestias) en 1440, 768 y 390 px
    await page.getByTestId("catalog-search-input").fill("BC01");
    await page.getByTestId(`catalog-preview-${bc01.id}`).click();
    await expect(page.getByTestId("exercise-preview-modal")).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await verificarChipSinRecorteNiSolape(
        page.getByTestId("exercise-preview-codigo"),
        `ExercisePreviewModal BC01 @ ${vp.nombre}`,
      );
      await verificarVideoSinSolape(page, `ExercisePreviewModal BC01 Video 1 @ ${vp.nombre}`);

      // Alternar a Video 2
      await page.getByTestId("exercise-preview-video-tab-2").click();
      await expect(page.getByTestId("exercise-preview-video-tab-2")).toHaveAttribute("aria-pressed", "true");
      await verificarVideoSinSolape(page, `ExercisePreviewModal BC01 Video 2 @ ${vp.nombre}`);

      // Volver a Video 1 y hacer scroll en el cuerpo del diálogo
      await page.getByTestId("exercise-preview-video-tab-1").click();
      await page.evaluate(() => {
        const body = document.querySelector('[data-testid="exercise-preview-modal"] .s-dialogo__cuerpo');
        if (body) body.scrollTop = 120;
      });
      await verificarVideoSinSolape(page, `ExercisePreviewModal BC01 scroll @ ${vp.nombre}`);
      await page.evaluate(() => {
        const body = document.querySelector('[data-testid="exercise-preview-modal"] .s-dialogo__cuerpo');
        if (body) body.scrollTop = 0;
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("close-exercise-preview-btn").click();
    await expect(page.getByTestId("exercise-preview-modal")).toHaveCount(0);

    // 2b. ExercisePreviewModal con ejercicio de 1 solo video + código de 5 caracteres (RD145)
    await page.getByTestId("catalog-search-input").fill(unoSolo.codigo);
    await page.getByTestId(`catalog-preview-${unoSolo.id}`).click();
    await expect(page.getByTestId("exercise-preview-modal")).toBeVisible();
    await verificarVideoSinSolape(page, `ExercisePreviewModal 1-video ${unoSolo.codigo} @ 1440x900`);
    await page.getByTestId("close-exercise-preview-btn").click();
    await expect(page.getByTestId("exercise-preview-modal")).toHaveCount(0);

    await page.getByTestId("catalog-search-input").fill("RD145");
    await page.getByTestId(`catalog-preview-${rd145.id}`).click();
    await expect(page.getByTestId("exercise-preview-modal")).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await verificarChipSinRecorteNiSolape(
        page.getByTestId("exercise-preview-codigo"),
        `ExercisePreviewModal RD145 @ ${vp.nombre}`,
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("close-exercise-preview-btn").click();
    await expect(page.getByTestId("exercise-preview-modal")).toHaveCount(0);

    // 3. Agregar AI33 al día y abrir QuickSwapModal para validar chips de código v1.2 en 1440, 768 y 390 px
    await page.getByTestId("catalog-search-input").fill("AI33");
    await page.getByTestId(`catalog-add-${ai33.id}`).click();
    await expect(page.locator("#catalogo-maestro-titulo")).toHaveCount(0);

    const swapBtn = page.locator('[data-testid^="builder-quick-swap-btn-"]').first();
    await expect(swapBtn).toBeVisible();
    await swapBtn.click();
    await expect(page.getByTestId("quick-swap-modal")).toBeVisible();
    await page.getByTestId("quick-swap-zona-select").selectOption("Ingle / aductor");

    const swapChips = page.locator('[data-testid^="quick-swap-codigo-"]');
    await expect(swapChips.first()).toBeVisible();
    const cantSwapChips = Math.min(await swapChips.count(), 4);
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (let i = 0; i < cantSwapChips; i++) {
        await verificarChipSinRecorteNiSolape(swapChips.nth(i), `QuickSwapModal #${i} @ ${vp.nombre}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('[data-testid="quick-swap-modal"] button[aria-label="Cerrar"]').first().click();
    await expect(page.getByTestId("quick-swap-modal")).toHaveCount(0);

    // 4. Hallazgo 4: Contador móvil del Tablero Semanal cuenta solo ejercicios activos (826, no 827)
    await page.getByTestId("view-mode-board-btn").click();
    for (const vp of [VIEWPORTS[1], VIEWPORTS[2]]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const btnMovil = page.getByTestId("board-toggle-catalog-drawer");
      await expect(btnMovil, `Tablero Semanal botón Biblioteca @ ${vp.nombre}`).toBeVisible();
      await expect(btnMovil).toContainText("Biblioteca (826)");
      await expect(btnMovil).not.toContainText("Biblioteca (827)");
    }

    expect(pageErrors).toEqual([]);
  });
});
