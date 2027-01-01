import { expect, test } from "@playwright/test";
import { entrar } from "./login";

test.describe("Roles y organización activa (datos reales)", () => {
  test("head coach ve Equipo; el coach no (redirige a Inicio)", async ({ browser }) => {
    const hc = await (await browser.newContext()).newPage();
    await entrar(hc, "laura.norte", /\/studio/);
    await hc.goto("/studio/equipo");
    await expect(hc.getByTestId("equipo-invitar")).toBeVisible({ timeout: 30_000 });

    const coach = await (await browser.newContext()).newPage();
    await entrar(coach, "coach.norte", /\/studio/);
    await coach.goto("/studio/equipo");
    await expect(coach).toHaveURL(/\/studio\/?$/);
    await expect(coach.getByTestId("equipo-invitar")).toHaveCount(0);
  });

  test("un alumno no entra a Studio", async ({ page }) => {
    await entrar(page, "ana.norte", /\/athlete/);
    await page.goto("/studio");
    await expect(page).not.toHaveURL(/\/studio/);
  });

  // HALLAZGO (GOZS-1883): el menú del selector de organización se abre hacia arriba desde el disparador del
  // sidebar y queda fuera de pantalla (listbox y=-130 a 1440x900): no se puede elegir otra organización con el
  // mouse. Además el superadmin entra con la org GOZS y Equipo dice «No pudimos cargar el equipo».
  // Habilitar cuando se corrija.
  // harness-allow: hallazgo de producto documentado en GOZS-1883
  test.fixme("el superadmin cambia de organización activa y lo que ve cambia", async ({ page }) => {
    await entrar(page, "superadmin", /\/studio/);
    await page.goto("/studio/equipo");
    await expect(page.getByTestId("equipo-invitar")).toBeVisible({ timeout: 30_000 });
    const miembrosNorte = await page.getByText("Laura").count();
    await page.getByTestId("selector-org").first().click();
    await page.getByRole("listbox", { name: "Organizaciones" }).getByRole("button", { name: /Local Sur/ }).click();
    await expect(page.getByText(/Martín|Martin/).first()).toBeVisible({ timeout: 30_000 });
    expect(miembrosNorte).toBeGreaterThan(0);
  });
});
