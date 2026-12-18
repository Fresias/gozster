import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * GOZS-1441 (T-10): shell de /athlete servido por el service worker desde caché, con reemplazo
 * atómico por build. Es el único E2E con el SW activo (studio-alta-transicion y studio-ficha-cascada
 * lo bloquean a propósito). En `next start` el SW lo registra la app; en `next dev` lo registra el
 * test, porque la app solo lo registra en producción.
 */
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
const LUCIA_ID: string = FIXTURE_BASE.user.id;
const LUCIA_EMAIL: string = FIXTURE_BASE.user.email;
const CACHE_DOCS = "gozs-shell-docs-v2";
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

async function prepararAlumna(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: FIXTURE_BASE });
  await page.context().addCookies([cookieSesion()]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const storeSeed = {
    state: { onboardingCompletado: true, nivelVistaAlumno: "SIMPLE", membershipStatus: "ACTIVE" },
    version: 2,
  };
  await page.addInitScript(
    ({ userId, storeJson }) => {
      if (!window.localStorage.getItem(`gozster-athlete-store:${userId}`)) {
        window.localStorage.setItem(`gozster-athlete-store:${userId}`, storeJson);
      }
    },
    { userId: LUCIA_ID, storeJson: JSON.stringify(storeSeed) },
  );
}

const planVisible = (page: Page) => expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });

/** Abre /athlete, deja al SW controlando la página y el shell de /athlete guardado. */
async function abrirConShellGuardado(page: Page) {
  await page.goto("/athlete");
  await planVisible(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // La primera carga no estaba controlada: esta navegación ya pasa por el SW y guarda el shell.
  await page.reload();
  await planVisible(page);
  await expect
    .poll(() => page.evaluate(async (nombre) => !!(await (await caches.open(nombre)).match("/athlete")), CACHE_DOCS), {
      timeout: 20_000,
    })
    .toBe(true);
}

const shellGuardado = (page: Page) =>
  page.evaluate(async (nombre) => {
    const r = await (await caches.open(nombre)).match("/athlete");
    return r ? r.text() : null;
  }, CACHE_DOCS);

/** Cuenta los pedidos a /_next/static/ que llegan a la red (los que el SW sirve de caché no pasan por acá). */
async function contarEstaticosEnRed(context: BrowserContext) {
  const pedidos: string[] = [];
  await context.route("**/_next/static/**", (route) => {
    pedidos.push(new URL(route.request().url()).pathname);
    return route.continue();
  });
  return pedidos;
}

test.describe("@mobile GOZS-1441 · shell de /athlete desde el service worker", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("el HTML de /athlete no trae datos de la alumna", async ({ page }) => {
    await prepararAlumna(page);
    const res = await page.request.get("/athlete");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('name="gozs-build"');
    expect(html).not.toContain(LUCIA_ID);
    expect(html).not.toContain(LUCIA_EMAIL);
    for (const alumno of FIXTURE_BASE.alumnos as Array<{ nombre_completo?: string }>) {
      if (alumno.nombre_completo) expect(html).not.toContain(alumno.nombre_completo);
    }
  });

  test("apertura repetida sin red: el documento sale del SW y se ve el plan", async ({ page, context }) => {
    await prepararAlumna(page);
    await abrirConShellGuardado(page);

    await context.setOffline(true);
    const inicio = Date.now();
    const respuesta = await page.reload();
    await planVisible(page);
    const ms = Date.now() - inicio;
    test.info().annotations.push({ type: "plan-visible-sin-red-ms", description: String(ms) });

    expect(respuesta?.fromServiceWorker()).toBe(true);
    await context.setOffline(false);
  });

  test("apertura repetida con señal: ningún pedido a /_next/static/ llega a la red", async ({ page, context }) => {
    await prepararAlumna(page);
    await abrirConShellGuardado(page);
    // "Ya abrió la app" incluye lo que se pide después de pintar (el prefetch de las otras pestañas,
    // que corre en reposo): un idle callback posterior corre después del de la app; después se espera
    // a que el caché de estáticos deje de crecer.
    await page.evaluate(() => new Promise((r) => requestIdleCallback(() => r(null), { timeout: 10_000 })));
    let anterior = -1;
    let estable = 0;
    await expect
      .poll(
        async () => {
          const n = await page.evaluate(async () => {
            let total = 0;
            for (const k of await caches.keys()) if (k.startsWith("gozs-static-")) total += (await (await caches.open(k)).keys()).length;
            return total;
          });
          estable = n === anterior ? estable + 1 : 0;
          anterior = n;
          return estable;
        },
        { intervals: [1_000], timeout: 30_000 },
      )
      .toBeGreaterThanOrEqual(2);

    const pedidos = await contarEstaticosEnRed(context);
    const respuesta = await page.reload();
    await planVisible(page);
    await page.waitForLoadState("networkidle");

    expect(respuesta?.fromServiceWorker()).toBe(true);
    expect(pedidos).toEqual([]);
  });

  test("TRAMPA: deploy nuevo con un archivo que no baja → sin red sigue el shell anterior, no una pantalla rota", async ({
    page,
    context,
  }) => {
    await prepararAlumna(page);
    await abrirConShellGuardado(page);
    const anterior = await shellGuardado(page);

    // La revalidación trae el documento de un "deploy nuevo" que referencia un chunk que da 404.
    await context.route("**/athlete", async (route) => {
      const res = await route.fetch();
      const html = (await res.text())
        .replace(/name="gozs-build" content="[^"]*"/, 'name="gozs-build" content="deploy-roto"')
        .replace("</head>", '<script src="/_next/static/chunks/no-existe-gozs-1441.js"></script></head>');
      await route.fulfill({ response: res, body: html });
    });
    const pedidosRotos: string[] = [];
    await context.route("**/_next/static/chunks/no-existe-gozs-1441.js", (route) => {
      pedidosRotos.push(route.request().url());
      return route.continue();
    });
    await page.reload();
    await planVisible(page);
    // El SW intentó completar el shell nuevo y el archivo dio 404.
    await expect.poll(() => pedidosRotos.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await context.unroute("**/athlete");

    await expect.poll(() => shellGuardado(page), { timeout: 10_000 }).toBe(anterior);

    await context.setOffline(true);
    await page.reload();
    await planVisible(page);
    await context.setOffline(false);
  });

  test("TRAMPA: sesión vencida con el shell en caché → termina en /login, sin plan en pantalla ni login guardado como shell", async ({
    page,
    context,
  }) => {
    await prepararAlumna(page);
    await abrirConShellGuardado(page);

    await context.clearCookies();
    await page.reload();

    await page.waitForURL(/\/login/, { timeout: 25_000 });
    await expect(page.getByTestId("inicio-mis-dias-container")).toHaveCount(0);
    const guardado = await shellGuardado(page);
    expect(guardado).not.toBeNull();
    expect(guardado).not.toContain('data-testid="reset-form"');
    expect(guardado).toContain('name="gozs-build"');
  });

  test("cerrar sesión borra el shell guardado", async ({ page }) => {
    await prepararAlumna(page);
    await abrirConShellGuardado(page);

    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    // GOZS-1593: cerrar sesión pide confirmación.
    await page.getByTestId("confirmar-cerrar-sesion-btn").click();
    await page.waitForURL(/\/login/, { timeout: 25_000 });

    expect(await page.evaluate((nombre) => caches.has(nombre), CACHE_DOCS)).toBe(false);
  });
});
