import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// GOZS-1652 (OPT-01): al abrir /athlete en frío, los datos de consentimiento, molestias y chat llegan
// en el único pedido a `rpc/sync_alumno` (el stub devuelve esos tres bloques). No sale ninguna
// lectura suelta a `consentimientos_datos`, `alumno_historial_dolor` ni `conversaciones`.

const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const LUCIA_ID: string = FIXTURE_BASE.user.id;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const LECTURAS_SUELTAS = ["/rest/v1/consentimientos_datos", "/rest/v1/alumno_historial_dolor", "/rest/v1/conversaciones"];

type Peticion = { method: string; path: string; query: string };

async function peticiones(page: Page): Promise<Peticion[]> {
  const res = await page.request.get(`${STUB_URL}/__peticiones`);
  return ((await res.json()) as { peticiones: Peticion[] }).peticiones;
}

async function prepararArranqueEnFrio(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: FIXTURE_BASE });
  await page.context().addCookies([
    {
      name: "sb-localhost-auth-token",
      value: `base64-${b64url({
        access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: LUCIA_ID, exp: 4102444800, role: "authenticated" })}.sig`,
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
  const storeSeed = {
    state: {
      onboardingCompletado: true,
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
  };
  await page.addInitScript(
    ({ userId, storeJson }) => {
      window.localStorage.setItem(`gozster-athlete-store:${userId}`, storeJson);
    },
    { userId: LUCIA_ID, storeJson: JSON.stringify(storeSeed) },
  );
  await page.request.delete(`${STUB_URL}/__peticiones`);
}

test.describe("@mobile OPT-01 · arranque del alumno en 1 pedido", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("en frío sale 1 pedido a rpc/sync_alumno y 0 a consentimiento, molestias y chat", async ({ page }) => {
    await prepararArranqueEnFrio(page);
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await page.waitForLoadState("networkidle");

    const todas = await peticiones(page);
    const syncs = todas.filter((p) => p.path === "/rest/v1/rpc/sync_alumno");
    expect(syncs).toHaveLength(1);
    expect(todas.filter((p) => LECTURAS_SUELTAS.includes(p.path))).toEqual([]);
  });
});
