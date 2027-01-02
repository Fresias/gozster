/**
 * GOZS-1909 — Etiqueta DEV y chip de organización bajo la barra de estado de iOS.
 *
 * Igual que GOZS-1689, el inset real se emula con `Emulation.setSafeAreaInsetsOverride` (CDP), así que la
 * etiqueta pasa por el mismo `env(safe-area-inset-top)` que en Safari. El servidor E2E corre en desarrollo:
 * la etiqueta se ve (`DEV`). Inicio con un superadmin cuya organización tiene nombre largo (el «GOZS…» de la
 * captura de Gabriel): el chip no se recorta a 44 px ni queda debajo de 💡.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL, STUDIO_COACH_ID } from "./helpers/studio-v3";

const ORG = "00001909-0000-4000-8000-00000000000a";
const NOMBRE_ORG = "GOZS Entrenamiento Funcional Palermo";

async function fijarZonaSegura(page: Page, top: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { top, bottom: 0 } } as never);
}

async function abrirInicioSuperadmin(page: Page): Promise<void> {
  const bundle = await prepararStudio(page, "dark");
  const base = bundle.fixtures as Record<string, unknown>;
  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      ...base,
      contexto_org: { es_superadmin: true, rol: "HEAD_COACH", organizacion_id: ORG },
      organizaciones: [{ id: ORG, nombre: NOMBRE_ORG, slug: "gozs-palermo", deleted_at: null }],
      organizacion_miembros: [
        { id: "m-1909", organizacion_id: ORG, perfil_id: STUDIO_COACH_ID, rol: "HEAD_COACH", estado: "ACTIVO", ve_finanzas: true },
      ],
      organizacion_features: [],
    },
  });
  expect(res.ok(), "publicar fixtures en el stub").toBe(true);
  await abrirStudio(page, "/studio");
}

async function caja(page: Page, testId: string) {
  const loc = page.getByTestId(testId).first();
  await expect(loc).toBeVisible();
  const c = await loc.boundingBox();
  expect(c, `sin caja para ${testId}`).not.toBeNull();
  return c!;
}

test.describe("@mobile GOZS-1909 · etiqueta DEV y chip del encabezado con zona segura", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  for (const inset of [47, 59] as const) {
    test(`inset ${inset}: la etiqueta DEV queda entera debajo de la barra de estado`, async ({ page }) => {
      await page.setViewportSize({ width: 393, height: 852 });
      await fijarZonaSegura(page, inset);
      await abrirInicioSuperadmin(page);

      const etiqueta = await caja(page, "dev-env-badge");
      // Debajo del reloj y la señal, colgada del borde inferior de la barra de 48.
      expect(etiqueta.y).toBeCloseTo(inset + 40, 0);
      await expect(page.getByTestId("dev-env-badge")).toHaveText("DEV");
      // No tapa el nombre de la organización ni los íconos de la fila.
      const nombre = await page.getByTestId("studio-mobile-header").getByTestId("selector-org").locator("span.truncate").boundingBox();
      expect(nombre).not.toBeNull();
      expect(etiqueta.y).toBeGreaterThanOrEqual(nombre!.y + nombre!.height);
      for (const id of ["mobile-novedades-btn", "mobile-search-btn"]) {
        const b = await caja(page, id);
        const cruza = etiqueta.x < b.x + b.width && b.x < etiqueta.x + etiqueta.width;
        if (cruza) expect(etiqueta.y, `${id} tapado`).toBeGreaterThanOrEqual(b.y + b.height - 8);
      }
    });
  }

  test("sin inset (escritorio, navegador, Android): la etiqueta sigue a 4 px del borde", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await fijarZonaSegura(page, 0);
    await abrirInicioSuperadmin(page);
    expect((await caja(page, "dev-env-badge")).y).toBeCloseTo(4, 0);
    expect((await caja(page, "studio-mobile-header")).y).toBeCloseTo(0, 0);
  });

  test("Inicio móvil: el chip de organización se ve entero y no queda tapado por 💡 ni 🔍", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await fijarZonaSegura(page, 59);
    await abrirInicioSuperadmin(page);

    const cab = page.getByTestId("studio-mobile-header");
    const chip = cab.getByTestId("selector-org");
    const c = await chip.boundingBox();
    expect(c).not.toBeNull();
    const ideas = await caja(page, "mobile-novedades-btn");
    const buscar = await caja(page, "mobile-search-btn");

    // No se solapa: el chip termina antes de que empiece 💡, y 💡 antes de 🔍.
    expect(c!.x + c!.width).toBeLessThanOrEqual(ideas.x + 0.5);
    expect(ideas.x + ideas.width).toBeLessThanOrEqual(buscar.x + 0.5);
    // Más ancho que los íconos (antes quedaba forzado a 44 px) y dentro del tope de 40vw.
    expect(c!.width).toBeGreaterThan(60);
    expect(c!.width).toBeLessThanOrEqual(393 * 0.4 + 0.5);
    // El contenido no se desborda fuera del botón: el nombre largo se corta con puntos suspensivos.
    const desborde = await chip.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(desborde).toBeLessThanOrEqual(1);
    await expect(chip).toHaveAccessibleName(`Organización: ${NOMBRE_ORG}`);
    // Debajo de la barra de estado.
    expect(c!.y).toBeGreaterThanOrEqual(59);
  });
});
