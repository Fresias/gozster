/**
 * GOZS-1575 (B2 de T08b) — el alta no le ofrece el cobro inicial a quien no puede cobrar.
 *
 * Antes: un ENTRENADOR sin `perfiles.acceso_financiero` veía «Cobro Inicial & Suscripción», el alta
 * llamaba a `asignar_suscripcion_y_cobro`, la RPC respondía 403 (42501) y el resumen decía «No pudimos
 * registrar el cobro inicial».
 *
 * Escenario trampa: con permiso (ADMIN) el bloque sigue y el cobro inicial se registra como hoy.
 */

import { expect, test, type Page, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

const EMAIL_ALTA = "alta.sin.cobro@example.test";
const NUEVO_ID = "10000001-0000-4000-8000-000000001575";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

/** Edge Function del alta interceptada (201) y conteo de pedidos a la RPC de cobro. */
async function prepararAlta(page: Page): Promise<{ pedidosCobro: () => number }> {
  let pedidos = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/rpc/asignar_suscripcion_y_cobro")) pedidos += 1;
  });
  await page.route("**/functions/v1/alta-alumno-directa", (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({
      status: 201,
      headers: { ...CORS, "content-type": "application/json" },
      body: JSON.stringify({
        alumno_id: NUEVO_ID,
        email: EMAIL_ALTA,
        password_temporal: "Temporal-1575",
        email_enviado: false,
        mensaje: "Alumno creado.",
      }),
    });
  });
  return { pedidosCobro: () => pedidos };
}

async function abrirAlta(page: Page) {
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("open-invite-student-btn").click();
  await expect(page.getByTestId("alta-alumno-dialog")).toBeVisible();
}

test.describe("GOZS-1575 · cobro inicial del alta según acceso financiero", () => {
  test("ENTRENADOR sin acceso financiero: sin bloque de cobro, el alumno se crea y no se llama a la RPC de cobro", async ({ page }) => {
    const bundle = await prepararStudio(page, "light", { rol: "ENTRENADOR" });
    const fixtures = bundle.fixtures as Record<string, unknown>;
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
      data: { ...fixtures, perfil: { ...(fixtures.perfil as object), acceso_financiero: false } },
    });
    const { pedidosCobro } = await prepararAlta(page);

    await abrirAlta(page);
    await expect(page.getByTestId("seccion-cobro-inicial")).toHaveCount(0);
    await expect(page.getByTestId("alta-monto-suscripcion")).toHaveCount(0);
    await expect(page.getByTestId("alta-cobro-sin-permiso")).toHaveText(
      "El cobro inicial lo registra quien tiene acceso financiero.",
    );

    await page.getByTestId("alta-email").fill(EMAIL_ALTA);
    await expect(page.getByTestId("invite-student-submit")).toBeEnabled();
    await page.getByTestId("invite-student-submit").click();

    await expect(page.getByTestId("alta-alumno-success")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("alta-alumno-advertencias")).toHaveCount(0);
    await expect(page.getByTestId("alta-success-cobro")).toHaveCount(0);
    expect(pedidosCobro()).toBe(0);
  });

  test("TRAMPA: ADMIN ve el bloque de cobro y el cobro inicial se registra", async ({ page }) => {
    await prepararStudio(page, "light", { rol: "ADMIN" });
    const { pedidosCobro } = await prepararAlta(page);

    await abrirAlta(page);
    await expect(page.getByTestId("seccion-cobro-inicial")).toBeVisible();
    await expect(page.getByTestId("alta-cobro-sin-permiso")).toHaveCount(0);

    await page.getByTestId("alta-email").fill(EMAIL_ALTA);
    await page.getByTestId("alta-monto-suscripcion").fill("50000");
    await page.getByTestId("invite-student-submit").click();

    await expect(page.getByTestId("alta-alumno-success")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("alta-success-cobro")).toContainText("50.000");
    await expect(page.getByTestId("alta-alumno-advertencias")).toHaveCount(0);
    expect(pedidosCobro()).toBe(1);
  });
});
