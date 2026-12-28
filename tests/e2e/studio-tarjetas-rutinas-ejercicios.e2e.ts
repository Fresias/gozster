import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL, STUDIO_COACH_ID } from "./helpers/studio-v3";

// Tarjetas de Ejercicios y Rutinas: la ficha del ejercicio propio entra en el celular, y la animación de
// entrada termina de verdad (no queda retenida en cada tarjeta).

const PROPIO = "13950000-0000-4000-8000-000000009002";
const DETALLE = "Ejercicio propio: te sugerimos usar la biblioteca oficial";

async function preparar(page: Page) {
  const bundle = await prepararStudio(page);
  const ejercicios = (bundle.fixtures.ejercicios ?? []) as Record<string, unknown>[];
  bundle.fixtures.ejercicios = [
    { ...ejercicios[0], id: PROPIO, codigo: null, archivado: false, nombre: "Abdominal artesanal", musculos_principales: ["Core"], creado_por: STUDIO_COACH_ID },
    ...ejercicios,
  ] as typeof bundle.fixtures.ejercicios;
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: bundle.fixtures });
}

const retenidas = (page: Page) =>
  page.evaluate(
    () =>
      document.getAnimations().filter((a) => {
        const el = (a.effect as KeyframeEffect | null)?.target;
        return el instanceof Element && el.classList.contains("s-cambia");
      }).length,
  );

test.afterEach(async ({ request }) => {
  await request.delete(`${STUB_URL}/__e2e/fixtures`);
});

test("@mobile la ficha «Propio» no se sale de la tarjeta y conserva el detalle para lectores de pantalla", async ({ page }) => {
  await preparar(page);
  await abrirStudio(page, "/studio/ejercicios");
  const tarjeta = page.getByTestId(`ejercicio-card-${PROPIO}`);
  const ficha = page.getByTestId(`indicador-propio-${PROPIO}`);
  await ficha.scrollIntoViewIfNeeded();
  const [t, f] = [(await tarjeta.boundingBox())!, (await ficha.boundingBox())!];
  expect(f.x + f.width).toBeLessThanOrEqual(t.x + t.width);
  await expect(ficha).toContainText("Propio");
  await expect(ficha).toContainText(DETALLE);
});

for (const [ruta, tarjeta] of [["/studio/ejercicios", "ejercicios-list"], ["/studio/rutinas", "rutinas-library"]] as const) {
  test(`${ruta}: la animación de entrada de las tarjetas no queda retenida`, async ({ page }) => {
    await preparar(page);
    await abrirStudio(page, ruta);
    await expect(page.getByTestId(tarjeta).locator(".s-cambia").first()).toBeVisible();
    await expect.poll(() => retenidas(page), { timeout: 5_000 }).toBe(0);
  });
}
