import { expect, test, type Page, type Route } from "@playwright/test";
import { construirFixturesStudio } from "./helpers/studio-fixtures";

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

/** Sin alumnos, Inicio pide los KPI aparte; con los datos completos vienen en `sync_studio`. */
const SIN_ALUMNOS = { rol: "ADMIN", alumnos: [], contrataciones: [] };

async function prepararCoach(page: Page, data: unknown = construirFixturesStudio().fixtures) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data });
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
/** Cachés del service worker: el documento de Studio sin datos (ADR-007), sus archivos y los íconos. No son de la cuenta. */
const CACHE_DEL_SW = /^gozs-(shell|static)-/;

/**
 * Todo lo que el navegador guarda y nombra a la cuenta: su id, su correo o alguno de sus alumnos. Lee el contenido
 * de localStorage, sessionStorage, las cookies, cada entrada de la Cache API (también las del service worker) e IndexedDB.
 */
async function restosDeLaCuenta(page: Page) {
  const alumnos = construirFixturesStudio().fixtures.alumnos as { id: string; nombre_completo: string }[];
  const marcas = [COACH_ID, SESSION.user.email, ...alumnos.flatMap((a) => [a.id, a.nombre_completo])];
  return page.evaluate(
    async ({ marcas, prepintado }) => {
      const donde: string[] = [];
      const revisar = (lugar: string, texto: string) => {
        if (marcas.some((m) => texto.includes(m))) donde.push(lugar);
      };
      for (const [nombre, almacen] of [["localStorage", localStorage], ["sessionStorage", sessionStorage]] as const) {
        for (const k of Object.keys(almacen)) revisar(`${nombre} ${k}`, `${k} ${almacen.getItem(k)}`);
      }
      if (localStorage.getItem(prepintado) !== null) donde.push(`localStorage ${prepintado}`);
      if (/sb-[^=;]*auth-token/.test(document.cookie)) donde.push("cookie de sesión");
      const cachesAbiertas = await caches.keys();
      for (const nombre of cachesAbiertas) {
        const cache = await caches.open(nombre);
        for (const pedido of await cache.keys()) {
          revisar(`caché ${nombre}`, `${pedido.url} ${await (await cache.match(pedido))!.text()}`);
        }
      }
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise<IDBDatabase>((ok, mal) => {
          const pedido = indexedDB.open(name!);
          pedido.onsuccess = () => ok(pedido.result);
          pedido.onerror = () => mal(pedido.error);
        });
        for (const tabla of db.objectStoreNames) {
          const filas = await new Promise<unknown[]>((ok, mal) => {
            const pedido = db.transaction(tabla).objectStore(tabla).getAll();
            pedido.onsuccess = () => ok(pedido.result);
            pedido.onerror = () => mal(pedido.error);
          });
          revisar(`IndexedDB ${name}/${tabla}`, JSON.stringify(filas));
        }
        db.close();
      }
      return { donde: [...new Set(donde)], cachesAbiertas };
    },
    { marcas, prepintado: CLAVE_PREPINTADO },
  );
}

/** En /login, con el aviso, y sin snapshot de la cuenta del coach. */
async function esperarLoginSinSnapshot(page: Page) {
  await page.waitForURL(/\/login\?sesionExpirada=1/, { timeout: 30_000 });
  await expect(page.getByTestId("login-sesion-expirada")).toContainText("Tu sesión expiró");
  const { donde, cachesAbiertas } = await restosDeLaCuenta(page);
  expect(donde, "datos de la cuenta que sobreviven al cierre").toEqual([]);
  // El service worker sigue vivo y vuelve a guardar el armazón y los archivos de /login: nada más puede quedar.
  expect(cachesAbiertas.filter((c) => !CACHE_DEL_SW.test(c))).toEqual([]);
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
      .poll(async () => (await restosDeLaCuenta(page)).donde, { timeout: 15_000 })
      .toEqual(expect.arrayContaining(["caché gozs-studio-snapshot-v1", "cookie de sesión", `localStorage gozster-cobros:${COACH_ID}`]));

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
    await prepararCoach(page, SIN_ALUMNOS);
    await page.route("**/rest/v1/rpc/obtener_kpis_negocio*", (route) =>
      responder(route, 401, { code: "PGRST301", message: "JWT expired", details: null, hint: null }),
    );
    await page.goto("/studio");
    await esperarLoginSinSnapshot(page);
    await expect(page.getByText("No pudimos cargar los datos")).toHaveCount(0);
  });
});
