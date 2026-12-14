import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

/**
 * GOZS-1491 · Ficha de ejercicio (ExercisePreviewModal) en desktop: el pie con
 * "Cerrar" y "Añadir"/"Sustituir" queda fijo, completo y sin superponerse; el
 * contenido largo hace scroll dentro del cuerpo.
 */

const LARGO = Array.from(
  { length: 40 },
  (_, i) =>
    `Paso ${i + 1}: mantené la espalda neutra, el core activo y controlá la bajada durante tres segundos antes de empujar.`,
).join("\n");

const EJERCICIO_ID = "40001491-0000-4000-8000-000000000001";

const ejercicioLargo = {
  id: EJERCICIO_ID,
  codigo: "BC91",
  archivado: false,
  nombre: "Sentadilla búlgara con mancuernas y pausa isométrica",
  comentario: LARGO,
  url_video: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  url_video_2: "https://www.youtube.com/watch?v=oHg5SJYRHA0",
  bloque: "Tren inferior",
  familia: "Sentadilla unilateral",
  nivel: "Intermedio",
  musculos_principales: ["Cuádriceps", "Glúteos"],
  musculos_secundarios: ["Isquiotibiales", "Aductores", "Core"],
  grupo_muscular_macro: ["Piernas"],
  equipamiento_tags: ["Mancuernas", "Banco"],
  cuidar_molestia: ["Rodilla", "Cadera", "Tobillo"],
  creado_por: null,
  created_at: "2026-12-14T00:00:00Z",
  updated_at: "2026-12-14T00:00:00Z",
};

const VIEWPORTS = [
  { nombre: "1366x768", width: 1366, height: 768 },
  { nombre: "1920x1080", width: 1920, height: 1080 },
  // Ventana baja: 1366x768 con zoom 125 % y la barra del navegador (trampa)
  { nombre: "1092x520", width: 1092, height: 520 },
] as const;

async function verificarPie(page: Page, botones: string[], contexto: string) {
  // Medir con el layout asentado: la entrada del diálogo anima transform (scale) y altera los rects.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== "running"),
  );
  const r = await page.evaluate((ids) => {
    const modal = document.querySelector('[data-testid="exercise-preview-modal"]')!;
    const cuerpo = modal.querySelector(".s-dialogo__cuerpo") as HTMLElement;
    const rects = ids.map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
      const b = el.getBoundingClientRect();
      return {
        id,
        top: b.top,
        bottom: b.bottom,
        left: b.left,
        right: b.right,
        recortado: el.scrollWidth > el.clientWidth + 1,
      };
    });
    return {
      vh: window.innerHeight,
      vw: window.innerWidth,
      modal: modal.getBoundingClientRect().toJSON() as DOMRect,
      cuerpoScroll: cuerpo.scrollHeight > cuerpo.clientHeight,
      rects,
    };
  }, botones);

  expect(r.cuerpoScroll, `${contexto}: el cuerpo tiene scroll propio`).toBe(true);
  expect(r.modal.bottom, `${contexto}: el modal entra en la ventana`).toBeLessThanOrEqual(r.vh);
  for (const b of r.rects) {
    expect(b.top, `${contexto}: ${b.id} arriba dentro del modal`).toBeGreaterThanOrEqual(r.modal.top);
    expect(b.bottom, `${contexto}: ${b.id} no se corta por abajo`).toBeLessThanOrEqual(
      Math.min(r.vh, r.modal.bottom),
    );
    expect(b.right, `${contexto}: ${b.id} no se corta a la derecha`).toBeLessThanOrEqual(r.modal.right);
    expect(b.recortado, `${contexto}: ${b.id} texto completo`).toBe(false);
  }
  for (let i = 0; i < r.rects.length; i++) {
    for (let j = i + 1; j < r.rects.length; j++) {
      const a = r.rects[i];
      const b = r.rects[j];
      const sePisan =
        a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
      expect(sePisan, `${contexto}: ${a.id} se superpone con ${b.id}`).toBe(false);
    }
  }
  for (const id of botones) {
    await expect(page.getByTestId(id), `${contexto}: ${id} visible`).toBeInViewport({ ratio: 1 });
  }
}

test.describe("GOZS-1491 · Pie de la ficha de ejercicio en desktop", () => {
  test("Cerrar y Añadir/Sustituir quedan fijos, completos y sin superponerse con descripción larga y video", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    const bundle = await prepararStudio(page, "light");
    bundle.fixtures.ejercicios = [ejercicioLargo];
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: bundle.fixtures });
    await page.setViewportSize({ width: 1366, height: 768 });
    await abrirStudio(page, "/studio/rutinas");
    await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });

    await page.getByTestId("tab-constructor-visual").click();
    await page.getByRole("button", { name: "Agregar Día" }).first().click();
    await page.getByTestId("open-exercise-catalog-btn").click();
    await expect(page.getByTestId("catalog-search-input")).toBeVisible();

    // 1. Desde el catálogo: Cerrar + Añadir a la Rutina
    await page.getByTestId(`catalog-preview-${EJERCICIO_ID}`).click();
    await expect(page.getByTestId("exercise-preview-modal")).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await verificarPie(
        page,
        ["close-exercise-preview-btn", "exercise-preview-add-btn"],
        `Catálogo @ ${vp.nombre}`,
      );
    }
    // Agregar desde la ficha confirma que el botón del pie es usable
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByTestId("exercise-preview-add-btn").click();
    await expect(page.getByTestId("exercise-preview-modal")).toHaveCount(0);

    // 2. Desde un ejercicio de la rutina: Cerrar + Sustituir por molestia
    const catalogoAbierto = page.getByTestId("catalog-search-input");
    if (await catalogoAbierto.isVisible()) await page.keyboard.press("Escape");
    await page.locator('[data-testid^="preview-btn-"]').first().click();
    await expect(page.getByTestId("exercise-preview-modal")).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await verificarPie(
        page,
        ["close-exercise-preview-btn", "exercise-preview-quick-swap-btn"],
        `Rutina @ ${vp.nombre}`,
      );
    }
    await page.getByTestId("close-exercise-preview-btn").click();
    await expect(page.getByTestId("exercise-preview-modal")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });
});
