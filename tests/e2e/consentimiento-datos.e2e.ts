import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// GOZS-1117: consentimiento de datos (Ley 25.326). Ruta pública + pantalla bloqueante.

const STUB_URL = process.env.E2E_STUB_URL || "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL || "http://localhost:3100";
const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const LUCIA_ID: string = FIXTURE_BASE.user.id;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function sessionCookie() {
  return {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
      sub: LUCIA_ID,
      exp: 4102444800,
      role: "authenticated",
    })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: FIXTURE_BASE.user,
  };
}

test.describe("@smoke GOZS-1117 · consentimiento de datos", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("visitante sin sesión abre /legal/privacidad: 200, sin redirect a login", async ({ page }) => {
    const res = await page.goto("/legal/privacidad");
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe("/legal/privacidad");
    await expect(page.getByTestId("legal-privacidad")).toContainText("Tus derechos:");
  });

  test("alumno existente sin consentimiento ve la pantalla bloqueante y acepta solo tratamiento", async ({
    page,
    request,
  }) => {
    // Sin filas de consentimiento para el alumno (ya hizo el onboarding).
    await request.put(`${STUB_URL}/__e2e/fixtures`, {
      data: { ...FIXTURE_BASE, consentimientos_datos: [] },
    });
    await request.delete(`${STUB_URL}/__llamadas`);
    await page.context().addCookies([
      { name: "sb-localhost-auth-token", value: `base64-${b64url(sessionCookie())}`, url: APP_URL },
    ]);
    await page.addInitScript(
      ({ userId }) => {
        window.localStorage.setItem(
          `gozster-athlete-store:${userId}`,
          JSON.stringify({ state: { onboardingCompletado: true }, version: 2 }),
        );
      },
      { userId: LUCIA_ID },
    );

    await page.goto("/athlete");
    const pantalla = page.getByTestId("consentimiento-pantalla");
    await expect(pantalla).toBeVisible();
    const aceptar = page.getByTestId("consentimiento-aceptar");
    await expect(aceptar).toBeDisabled();
    await expect(page.getByTestId("consentimiento-check-tratamiento")).not.toBeChecked();
    await expect(page.getByTestId("consentimiento-check-salud")).not.toBeChecked();

    await page.getByTestId("consentimiento-check-tratamiento").check();
    await aceptar.click();
    await expect(pantalla).toBeHidden();

    await expect
      .poll(async () => {
        const { llamadas } = await (await request.get(`${STUB_URL}/__llamadas`)).json();
        return llamadas.find(
          (l: { method: string; path: string }) =>
            l.method === "POST" && l.path === "/rest/v1/consentimientos_datos",
        )?.body;
      })
      .toMatchObject({ user_id: LUCIA_ID, acepta_tratamiento: true, acepta_datos_salud: false });
  });
});
