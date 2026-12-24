import { expect, test, type APIRequestContext } from "@playwright/test";
import { APP_URL, RUTAS_STUDIO, STUB_URL, abrirStudio, construirFixturesStudio, prepararStudio } from "./helpers/studio-v3";

// GOZS-1444 (T-20, escenario trampa R-01): con cacheComponents, el documento de /studio empieza con el
// armazón prerenderizado (el mismo archivo para todos) y sigue con el stream de cada entrenador. Dos
// entrenadores distintos reciben el mismo armazón byte a byte, sin el nombre ni el email de ninguno; los
// datos de cada uno llegan solo en su propio stream.

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

type Coach = { id: string; email: string; nombre: string };

const ALFA: Coach = { id: "00000000-0000-4000-8000-00000000a1fa", email: "alfa-1444@gozster.test", nombre: "Entrenadora Alfa Unica" };
const BETA: Coach = { id: "00000000-0000-4000-8000-00000000be7a", email: "beta-1444@gozster.test", nombre: "Entrenador Beta Unico" };

function cookieDe(c: Coach): string {
  const sesion = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: c.id, exp: 4102444800, role: "authenticated" })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: { id: c.id, aud: "authenticated", role: "authenticated", email: c.email, app_metadata: {}, user_metadata: {} },
  };
  return `sb-localhost-auth-token=base64-${b64url(sesion)}`;
}

/** El stub atiende a un usuario activo por vez: se lo cambia antes de cada pedido. */
async function documentoDe(request: APIRequestContext, c: Coach): Promise<string> {
  const { fixtures } = construirFixturesStudio({});
  const perfil = { ...(fixtures.perfil as Record<string, unknown>), id: c.id, email: c.email, nombre_completo: c.nombre };
  await request.put(`${STUB_URL}/__e2e/fixtures`, { data: { ...fixtures, user: { id: c.id, email: c.email }, perfil } });
  const res = await request.get(`${APP_URL}/studio`, { headers: { cookie: cookieDe(c) }, maxRedirects: 0 });
  expect(res.status()).toBe(200);
  return res.text();
}

/**
 * Emails permitidos en el armazón compartido. `coach@gozster.ar` es el texto fijo del menú de cuenta mientras
 * no hay sesión hidratada (`studio-shell.tsx`: `userEmail || "coach@gozster.ar"`): el mismo para todos, no
 * una fuga. Cualquier otro email en el armazón sí lo es.
 */
const EMAILS_PERMITIDOS_EN_ARMAZON: ReadonlySet<string> = new Set(["coach@gozster.ar"]);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g;

function prefijoComun(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

test.describe("GOZS-1444 · armazón estático de Studio sin datos de nadie", () => {
  test("dos entrenadores reciben el mismo armazón estático con 0 datos de usuario en SSR (ADR-007 T06)", async ({ request }) => {
    const alfa = await documentoDe(request, ALFA);
    const beta = await documentoDe(request, BETA);
    const armazon = prefijoComun(alfa, beta);

    // El tramo común es el armazón de verdad: navegación de Studio y lugar de la sección. GOZS-1554: en
    // /studio es el marcador neutro de carga local; el esqueleto solo lo monta el navegador sin snapshot.
    expect(armazon).toContain('aria-label="Navegación Coach Studio"');
    expect(armazon).toContain('data-testid="studio-carga-local"');
    expect(armazon).not.toContain('data-testid="studio-loading-skeleton"');
    // ADR-007 T06: 0 llamadas a Supabase en SSR → ningún dato personal en ningún documento HTML.
    for (const doc of [armazon, alfa, beta]) {
      for (const dato of [ALFA.nombre, ALFA.email, ALFA.id, BETA.nombre, BETA.email, BETA.id]) {
        expect(doc, dato).not.toContain(dato);
      }
      expect([...new Set(doc.match(EMAIL) ?? [])].filter((e) => !EMAILS_PERMITIDOS_EN_ARMAZON.has(e))).toEqual([]);
    }
  });

  // El armazón se hidrata primero y la sección (stream) después: el límite de carga de `ConDatos` tiene
  // que decidirse igual que en el servidor aunque el dataset ya haya llegado (React #418 si no).
  test("F5 en cada sección: el armazón y el stream hidratan sin errores", async ({ page }) => {
    const errores: string[] = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await prepararStudio(page, "light");
    for (const ruta of RUTAS_STUDIO.map((r) => r.ruta)) {
      await abrirStudio(page, ruta);
      await expect(page.locator("main h1").first()).toBeVisible();
      expect(errores, ruta).toEqual([]);
    }
  });

  // El servidor ya mandó el esqueleto de Ranking con su título: al hidratar no puede volver a una pantalla vacía.
  test("Ranking: el título no desaparece entre el HTML y los datos", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.addInitScript(() => {
      const w = window as unknown as { __titulo: string[] };
      w.__titulo = [];
      const mirar = () => {
        const hay = [...document.querySelectorAll<HTMLElement>("main h1")].some((h) => h.offsetParent !== null);
        const paso = hay ? "título" : "vacío";
        if (w.__titulo.at(-1) !== paso) w.__titulo.push(paso);
        requestAnimationFrame(mirar);
      };
      requestAnimationFrame(mirar);
    });
    await abrirStudio(page, "/studio/ranking-funcional");
    const pasos = await page.evaluate(() => (window as unknown as { __titulo: string[] }).__titulo);
    expect(pasos.slice(pasos.indexOf("título"))).toEqual(["título"]);
  });

  // cacheComponents conserva la sección anterior con <Activity>: un menú abierto al salir no tiene que
  // reaparecer abierto al volver (Atrás/Adelante no hace clic afuera, que es lo que lo cierra).
  test("un menú abierto en una sección no sigue abierto al volver a ella", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
    await page.getByRole("navigation", { name: "Navegación Coach Studio" }).getByRole("link", { name: "Rutinas", exact: true }).click();
    await page.getByTestId("rutina-acciones-btn").first().click();
    // GOZS-1567: Inicio queda montado y oculto; su menú cerrado (`hidden`) sigue en el DOM.
    await expect(page.locator('main [role="menu"]:visible')).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await expect(page.locator('[role="menu"]:visible')).toHaveCount(0);
    await page.goForward();
    await expect(page.getByTestId("rutina-acciones-btn").first()).toBeVisible();
    await expect(page.locator('main [role="menu"]:visible')).toHaveCount(0);
  });

  // Con PPR el límite de carga de la sección sigue puesto después de hidratar: un modal diferido que suspende
  // al abrirse no puede volver la página al esqueleto (cada modal lleva su propio límite).
  test("abrir el alta en la primera carga no vuelve al esqueleto", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await page.evaluate(() => {
      const w = window as unknown as { __esqueleto: boolean };
      w.__esqueleto = false;
      new MutationObserver(() => {
        if (document.querySelector('main [data-testid="studio-loading-skeleton"]')) w.__esqueleto = true;
      }).observe(document.body, { subtree: true, childList: true });
    });
    await page.getByTestId("open-invite-student-btn").click();
    await expect(page.getByTestId("alta-alumno-dialog")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __esqueleto: boolean }).__esqueleto)).toBe(false);
  });

  test("sin sesión /studio redirige a /login y no entrega el armazón", async ({ request }) => {
    const res = await request.get(`${APP_URL}/studio`, { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(new URL(res.headers()["location"] ?? "", APP_URL).pathname).toBe("/login");
    expect(await res.text()).not.toContain("Navegación Coach Studio");
  });
});
