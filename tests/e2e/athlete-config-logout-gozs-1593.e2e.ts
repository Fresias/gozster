import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * GOZS-1593: Configuración en el encabezado de toda vista de /athlete (salvo durante el
 * entrenamiento) y confirmación al cerrar sesión, con aviso si hay datos sin sincronizar.
 */
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const LUCIA_ID: string = FIXTURE_BASE.user.id;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function cookieSesion() {
  return {
    name: "sb-localhost-auth-token",
    value: `base64-${b64url({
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
    })}`,
    url: APP_URL,
  };
}

async function prepararAlumna(page: Page, { nombrePendiente = false } = {}) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: FIXTURE_BASE });
  await page.context().addCookies([cookieSesion()]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-11-17T10:00:00-03:00"));
  const storeSeed = {
    state: {
      onboardingCompletado: true,
      nivelVistaAlumno: "SIMPLE",
      membershipStatus: "ACTIVE",
      // Un cambio guardado en el teléfono que todavía no llegó al servidor.
      ...(nombrePendiente ? { nombrePreferido: "Lu", nombrePreferidoPendiente: "Lu" } : {}),
    },
    version: 2,
  };
  await page.addInitScript(
    ({ userId, storeJson }) => {
      window.localStorage.setItem(`gozster-athlete-store:${userId}`, storeJson);
    },
    { userId: LUCIA_ID, storeJson: JSON.stringify(storeSeed) },
  );
}

/** Simula el aviso del SW: guardó completo un build distinto del de la página. */
async function avisarVersionNueva(page: Page) {
  await page.evaluate(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="gozs-build"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "gozs-build";
      document.head.appendChild(meta);
    }
    meta.content = "build-pagina";
    navigator.serviceWorker.dispatchEvent(
      new MessageEvent("message", { data: { type: "gozs:version-guardada", build: "build-nuevo" } }),
    );
  });
  await expect(page.getByTestId("aviso-version-nueva")).toBeVisible();
}

test.describe("@mobile GOZS-1593 · Configuración y cerrar sesión en Athlete", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("Configuración visible en Inicio y en las pestañas; oculta durante el entrenamiento", async ({ page }) => {
    await prepararAlumna(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });

    const config = page.getByTestId("athlete-config-btn");
    await expect(config).toBeVisible();
    await config.click();
    await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
    await expect(page.getByTestId("config-nombre-input")).toBeVisible();
    await page.getByTestId("config-cerrar-btn").click();
    await expect(page.getByRole("dialog", { name: "Configuración" })).toBeHidden();

    await page.getByTestId("nav-inferior").getByRole("link", { name: "Historial" }).click();
    await expect(page.getByTestId("historial-sesiones-container")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("athlete-config-btn")).toBeVisible();

    await page
      .getByTestId("nav-inferior")
      .getByRole("link", { name: "Entrenar" })
      .click({ position: { x: 64, y: 16 } });
    await page.getByTestId("empezar-dia-btn").click();
    await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("athlete-config-btn")).toBeHidden();
  });

  test("cerrar sesión pide confirmación y se puede cancelar sin salir", async ({ page }) => {
    await prepararAlumna(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });

    await page.getByTestId("athlete-cerrar-sesion-btn").click();
    const dialogo = page.getByTestId("confirmar-cerrar-sesion");
    await expect(dialogo).toBeVisible();
    await expect(page.getByTestId("confirmar-cerrar-sesion-pendientes")).toHaveCount(0);

    await page.getByTestId("cancelar-cerrar-sesion-btn").click();
    await expect(dialogo).toBeHidden();
    await expect(page).toHaveURL(/\/athlete$/);
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible();
  });

  test("con datos sin sincronizar avisa antes de confirmar; confirmar va a /login", async ({ page }) => {
    await prepararAlumna(page, { nombrePendiente: true });
    // El servidor no responde al guardado del nombre: queda pendiente en el teléfono.
    await page.route("**/rest/v1/rpc/actualizar_nombre_preferido**", (route) => route.abort("failed"));
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });

    await page.getByTestId("athlete-cerrar-sesion-btn").click();
    await expect(page.getByTestId("confirmar-cerrar-sesion-pendientes")).toContainText("1 cambio sin sincronizar");

    await page.getByTestId("confirmar-cerrar-sesion-btn").click();
    await page.waitForURL(/\/login/, { timeout: 25_000 });
  });

  test("TRAMPA: con el aviso de versión nueva visible, Configuración, Cerrar sesión y los controles del entrenamiento se pueden tocar", async ({
    page,
  }) => {
    await prepararAlumna(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await avisarVersionNueva(page);

    // El aviso no se superpone con el encabezado.
    const aviso = (await page.getByTestId("aviso-version-nueva").boundingBox())!;
    const encabezado = (await page.locator("header.a-ahead").boundingBox())!;
    expect(aviso.y).toBeGreaterThanOrEqual(encabezado.y + encabezado.height - 0.5);

    await page.getByTestId("athlete-config-btn").click({ timeout: 5_000 });
    await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
    await page.getByTestId("config-cerrar-btn").click();

    await page.getByTestId("athlete-cerrar-sesion-btn").click({ timeout: 5_000 });
    await expect(page.getByTestId("confirmar-cerrar-sesion")).toBeVisible();
    await page.getByTestId("cancelar-cerrar-sesion-btn").click();
    await expect(page.getByTestId("aviso-version-nueva")).toBeVisible();

    // Entrenando: "‹ Mis días" y el engranaje de la rutina siguen accesibles con el aviso.
    await page.getByTestId("empezar-dia-btn").click();
    await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("aviso-version-nueva")).toBeVisible();
    await page.getByTestId("athlete-settings-btn").click({ timeout: 5_000 });
    await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
    await page.getByTestId("config-cerrar-btn").click();
    await page.getByTestId("volver-a-mis-dias-btn").click({ timeout: 5_000 });
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible();

    // "Ahora no" lo oculta sin recargar.
    await page.getByTestId("aviso-version-nueva-ahora-no").click();
    await expect(page.getByTestId("aviso-version-nueva")).toHaveCount(0);
  });
});
