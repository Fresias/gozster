import { expect, test, type Page, type Route } from "@playwright/test";

// GOZS-1576 (C5): una sesión revocada en otro navegador (401) lleva a /login con «Tu sesión expiró» y purga
// el snapshot; un 403 real (entrenador con sesión vigente y sin permiso) sigue mostrando el mensaje de permisos.
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

const COACH_ID = "00000000-0000-4000-8000-000000000001";
const EMAIL_ALTA = "alta.c5@example.test";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SESSION = {
  access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: COACH_ID, exp: 4102444800, role: "authenticated" })}.sig`,
  refresh_token: "e2e-refresh",
  expires_at: 4102444800,
  expires_in: 3600,
  token_type: "bearer",
  user: { id: COACH_ID, aud: "authenticated", role: "authenticated", email: "coach-e2e@gozster.test", app_metadata: {}, user_metadata: {} },
};

const CORS = {
  "access-control-allow-origin": APP_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

async function responder(route: Route, status: number, body: unknown) {
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  return route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });
}

async function prepararCoach(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: { rol: "ADMIN", alumnos: [], contrataciones: [] } });
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(SESSION)}`, url: APP_URL }]);
}

async function abrirStudio(page: Page) {
  await page.goto("/studio");
  await expect(page.getByTestId("open-invite-student-btn")).toBeVisible({ timeout: 45_000 });
}

async function intentarAlta(page: Page) {
  await page.getByTestId("open-invite-student-btn").click();
  await page.getByTestId("alta-email").fill(EMAIL_ALTA);
  await page.getByTestId("alta-monto-suscripcion").fill("15000");
  await page.getByTestId("invite-student-submit").click();
}

const CLAVE_PREPINTADO = "gozs:studio-prepintado";

/** Lo que queda persistido de la cuenta: claves con su id, el prepintado de Studio y la Cache API (snapshot). */
async function restosDeLaCuenta(page: Page) {
  return page.evaluate(
    async ({ id, prepintado }) => ({
      claves: Object.keys(localStorage).filter((k) => k.includes(id) || k === prepintado),
      cachesAbiertas: typeof caches === "undefined" ? [] : await caches.keys(),
    }),
    { id: COACH_ID, prepintado: CLAVE_PREPINTADO },
  );
}

/** En /login, con el aviso, y sin snapshot de la cuenta del coach. */
async function esperarLoginSinSnapshot(page: Page) {
  await page.waitForURL(/\/login\?sesionExpirada=1/, { timeout: 30_000 });
  await expect(page.getByTestId("login-sesion-expirada")).toContainText("Tu sesión expiró");
  expect(await restosDeLaCuenta(page)).toEqual({ claves: [], cachesAbiertas: [] });
}

test.describe("GOZS-1576 · sesión vencida vs. falta de permiso", () => {
  test("alta con la sesión revocada (401) → «Tu sesión expiró» en /login, sin snapshot", async ({ page }) => {
    await prepararCoach(page);
    await page.route("**/functions/v1/alta-alumno-directa", (route) =>
      responder(route, 401, { error: "Sesión inválida" }),
    );
    await abrirStudio(page);
    // El snapshot de la cuenta existe antes del cierre: la purga se verifica sobre algo real.
    await page.evaluate((id) => localStorage.setItem(`gozster-cobros:${id}`, "{}"), COACH_ID);
    await expect
      .poll(async () => (await restosDeLaCuenta(page)).cachesAbiertas.length, { timeout: 15_000 })
      .toBeGreaterThan(0);

    await intentarAlta(page);
    await esperarLoginSinSnapshot(page);
  });

  test("trampa: alta sin permiso (403) con sesión vigente → mensaje de permisos y la sesión sigue", async ({ page }) => {
    await prepararCoach(page);
    await page.route("**/functions/v1/alta-alumno-directa", (route) => responder(route, 403, { error: "No autorizado" }));
    await abrirStudio(page);

    await intentarAlta(page);
    await expect(page.getByText("No tenés permisos para dar de alta alumnos.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Tu sesión expiró")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/studio");
  });

  test("KPI con el JWT revocado (PGRST301) → «Tu sesión expiró» en /login, no «No se pudieron cargar los datos»", async ({ page }) => {
    await prepararCoach(page);
    await page.route("**/rest/v1/rpc/obtener_kpis_negocio*", (route) =>
      responder(route, 401, { code: "PGRST301", message: "JWT expired", details: null, hint: null }),
    );
    await page.goto("/studio");
    await esperarLoginSinSnapshot(page);
    await expect(page.getByText("No se pudieron cargar los datos")).toHaveCount(0);
  });
});
