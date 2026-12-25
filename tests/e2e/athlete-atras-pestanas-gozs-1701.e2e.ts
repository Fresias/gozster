import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const LUCIA_ID: string = FIXTURE_BASE.user.id;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

async function prepararEntorno(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: structuredClone(FIXTURE_BASE) });
  await page.context().addCookies([
    {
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
    },
  ]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date("2026-11-17T10:00:00-03:00"));
  const json = JSON.stringify({
    state: {
      onboardingCompletado: true,
      mostrarTimerDescanso: true,
      nivelVistaAlumno: "SIMPLE",
      membershipStatus: "ACTIVE",
      currentSession: {
        id: "aaaaaaaa-1111-4111-8111-111111111101",
        nombre_rutina: "Lucía Fernández: DÍA 1",
        fecha: "2026-11-17",
        ejercicios: [],
        studentId: LUCIA_ID,
        studentName: "Lucía Fernández",
      },
    },
    version: 2,
  });
  await page.addInitScript(
    ({ userId, json }) => {
      if (!window.localStorage.getItem("__e2e_seeded")) {
        window.localStorage.setItem("__e2e_seeded", "1");
        window.localStorage.setItem(`gozster-athlete-store:${userId}`, json);
      }
    },
    { userId: LUCIA_ID, json },
  );
}

const pestanaActiva = (page: Page) =>
  page.getByTestId("nav-inferior").locator('a[aria-current="page"]');

async function irAPestana(page: Page, nombre: string, ruta: string) {
  await page.getByTestId("nav-inferior").getByRole("link", { name: nombre }).click();
  await expect(page).toHaveURL(new RegExp(`${ruta}$`));
  await expect(pestanaActiva(page)).toHaveText(nombre);
}

test.describe("@mobile @webkit GOZS-1701 · Atrás en Athlete", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("Atrás vuelve a la pestaña anterior, no al inicio; la entrada nace en el toque", async ({ page }) => {
    await prepararEntorno(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
    // Trampa: WebKit saltea al retroceder las entradas creadas fuera del gesto. Al terminar el clic
    // la URL de la pestaña ya tiene que estar en el historial (sin el arreglo, Next la escribe después).
    await page.evaluate(() => {
      window.addEventListener("click", () => {
        (window as unknown as { __rutaAlClic: string }).__rutaAlClic = window.location.pathname;
      });
    });

    await irAPestana(page, "Historial", "/athlete/historial");
    expect(await page.evaluate(() => (window as unknown as { __rutaAlClic: string }).__rutaAlClic)).toBe(
      "/athlete/historial",
    );
    await irAPestana(page, "Progreso", "/athlete/progreso");
    await irAPestana(page, "Clases", "/athlete/clases");
    // Una sola entrada por pestaña: Next reemplaza la del toque en vez de apilar otra.
    await page.goBack();
    await expect(page).toHaveURL(/\/athlete\/progreso$/);
    await expect(pestanaActiva(page)).toHaveText("Progreso");

    await page.goBack();
    await expect(page).toHaveURL(/\/athlete\/historial$/);
    await expect(pestanaActiva(page)).toHaveText("Historial");

    await page.goBack();
    await expect(page).toHaveURL(/\/athlete$/);
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible();
  });

  test("con un pop-up abierto, Atrás lo cierra y queda en la misma pestaña", async ({ page }) => {
    await prepararEntorno(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
    await irAPestana(page, "Historial", "/athlete/historial");

    await page.getByTestId("athlete-config-btn").click();
    await expect(page.getByTestId("config-nombre-input")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("config-nombre-input")).toBeHidden();
    await expect(page).toHaveURL(/\/athlete\/historial$/);
    await expect(pestanaActiva(page)).toHaveText("Historial");
  });

  test("en la primera pestaña, Atrás no sale de la app ni recarga", async ({ page }) => {
    await prepararEntorno(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible({ timeout: 25_000 });
    // Un toque cualquiera en la pantalla (sin navegar) arma el resguardo.
    await page.getByTestId("inicio-mis-dias-container").click({ position: { x: 2, y: 2 } });
    await page.evaluate(() => {
      (window as unknown as { __mismaPagina: boolean }).__mismaPagina = true;
    });

    await page.goBack();
    await expect(page).toHaveURL(/\/athlete$/);
    await expect(page.getByTestId("empezar-dia-btn")).toBeVisible();
    await expect(pestanaActiva(page)).toHaveText("Entrenar");
    expect(await page.evaluate(() => (window as unknown as { __mismaPagina?: boolean }).__mismaPagina)).toBe(true);
  });
});
