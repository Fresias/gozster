import { expect, test } from "@playwright/test";
import { FIXTURE_BASE, prepararEntorno, STUB_URL } from "./helpers/athlete-v7-recetas";

// GOZS-1117 · consentimiento de datos (Ley 25.326): ruta pública y gate bloqueante en Athlete App.

test.describe("@smoke GOZS-1117 · consentimiento de datos", () => {
  test("un visitante sin sesión abre /legal/privacidad: 200, sin redirect a login", async ({ page }) => {
    await page.context().clearCookies();
    const res = await page.goto("/legal/privacidad");
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe("/legal/privacidad");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Consentimiento para el tratamiento de datos personales");
    await expect(page.getByText("AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA", { exact: false })).toBeVisible();
  });

  test("un alumno existente sin consentimiento queda bloqueado hasta aceptar el tratamiento", async ({ page }) => {
    const fixture = { ...structuredClone(FIXTURE_BASE), consentimientos_datos: [] };
    await prepararEntorno(page, { tema: "light", fixture, onboardingCompletado: true });
    await page.goto("/athlete");

    const gate = page.getByTestId("consentimiento-gate");
    await expect(gate).toBeVisible({ timeout: 25_000 });
    const aceptar = page.getByTestId("consentimiento-aceptar");
    await expect(page.getByTestId("consentimiento-check-tratamiento")).not.toBeChecked();
    await expect(page.getByTestId("consentimiento-check-salud")).not.toBeChecked();
    await expect(aceptar).toBeDisabled();

    await page.getByTestId("consentimiento-check-tratamiento").check();
    await aceptar.click();
    await expect(gate).toBeHidden();

    const { llamadas } = (await (await page.request.get(`${STUB_URL}/__llamadas`)).json()) as {
      llamadas: Array<{ method: string; path: string; body: unknown }>;
    };
    const insert = llamadas.find((l) => l.method === "POST" && l.path === "/rest/v1/consentimientos_datos");
    const fila = Array.isArray(insert?.body) ? insert?.body[0] : insert?.body;
    expect(fila).toMatchObject({ acepta_tratamiento: true, acepta_datos_salud: false });
  });
});
