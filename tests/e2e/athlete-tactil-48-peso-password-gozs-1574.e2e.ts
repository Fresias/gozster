// GOZS-1574 (C7, C8 de T08c/GOZS-1569): con puntero grueso a 390×664 (iPhone 14), el input y el botón
// "Actualizar" del recordatorio de peso corporal y el botón "Mostrar contraseña" del cambio forzado
// tienen un área táctil de al menos 48×48 px.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { APP_URL, FIXTURE_BASE, prepararEntorno, STUB_URL } from "./helpers/athlete-v7-recetas";

const MIN = 48;

async function conTelefono(browser: Browser, fn: (page: Page) => Promise<void>) {
  const context = await browser.newContext({
    baseURL: APP_URL,
    viewport: { width: 390, height: 664 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await fn(page);
  } finally {
    await page.request.delete(`${STUB_URL}/__e2e/fixtures`);
    await context.close();
  }
}

async function esperarPunteroGrueso(page: Page) {
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "pointer: coarse").toBe(true);
}

async function esperarAreaTactil(control: Locator, nombre: string) {
  await expect(control).toBeVisible();
  const caja = await control.boundingBox();
  expect(caja, `${nombre}: tiene caja`).not.toBeNull();
  expect(caja!.width, `${nombre}: ancho ${caja!.width}`).toBeGreaterThanOrEqual(MIN);
  expect(caja!.height, `${nombre}: alto ${caja!.height}`).toBeGreaterThanOrEqual(MIN);
}

test.describe("GOZS-1574 · áreas táctiles de 48 px en Athlete", () => {
  test("C7 · recordatorio de peso corporal: input y 'Actualizar' miden ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, async (page) => {
      // Sin peso registrado el Inicio muestra el recordatorio (diasSinActualizarPeso = 999).
      const fixture = structuredClone(FIXTURE_BASE);
      fixture.alumnos[0].peso_corporal_kg = null;
      fixture.perfil.peso_corporal_kg = null;
      await prepararEntorno(page, { tema: "light", fixture });
      await page.goto("/athlete");
      await esperarPunteroGrueso(page);

      await expect(page.getByTestId("recordatorio-peso-card")).toBeVisible({ timeout: 45_000 });
      await esperarAreaTactil(page.getByTestId("input-peso-corporal"), "input-peso-corporal");
      // Con un valor el botón se habilita: se mide en el estado en que el alumno lo toca.
      await page.getByTestId("input-peso-corporal").fill("62.5");
      await esperarAreaTactil(page.getByTestId("btn-guardar-peso-corporal"), "btn-guardar-peso-corporal");
    });
  });

  test("C8 · cambio forzado de contraseña: 'Mostrar contraseña' mide ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, async (page) => {
      const fixture = structuredClone(FIXTURE_BASE);
      fixture.user.app_metadata = { must_change_password: true };
      await prepararEntorno(page, { tema: "light", fixture });
      // La cookie de sesión también lleva la bandera: el middleware fuerza el cambio.
      const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const cookie = (await page.context().cookies(APP_URL)).find((c) => c.name === "sb-localhost-auth-token");
      const sesion = JSON.parse(Buffer.from(cookie!.value.replace(/^base64-/, ""), "base64url").toString());
      sesion.user = fixture.user;
      await page.context().addCookies([
        { name: "sb-localhost-auth-token", value: `base64-${b64url(sesion)}`, url: APP_URL },
      ]);

      await page.goto("/athlete");
      await expect(page).toHaveURL(/\/login\?forceChange=1$/, { timeout: 45_000 });
      await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
      await esperarPunteroGrueso(page);

      const ojo = page.getByRole("button", { name: "Mostrar contraseña" });
      await esperarAreaTactil(ojo, "Mostrar contraseña");
      await ojo.click();
      await esperarAreaTactil(page.getByRole("button", { name: "Ocultar contraseña" }), "Ocultar contraseña");
    });
  });
});
