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

function prefijoComun(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

test.describe("GOZS-1444 · armazón estático de Studio sin datos de nadie", () => {
  test("dos entrenadores reciben el mismo armazón y cada uno solo sus datos en su stream", async ({ request }) => {
    const alfa = await documentoDe(request, ALFA);
    const beta = await documentoDe(request, BETA);
    const armazon = prefijoComun(alfa, beta);

    // El tramo común es el armazón de verdad: navegación de Studio y esqueleto de la sección.
    expect(armazon).toContain('aria-label="Navegación Coach Studio"');
    expect(armazon).toContain('data-testid="studio-loading-skeleton"');
    // Ningún dato de ninguno de los dos en el armazón.
    for (const dato of [ALFA.nombre, ALFA.email, ALFA.id, BETA.nombre, BETA.email, BETA.id]) {
      expect(armazon, dato).not.toContain(dato);
    }
    // Cada uno recibe lo suyo en su stream, y nada del otro.
    expect(alfa.slice(armazon.length)).toContain(ALFA.nombre);
    expect(alfa).not.toContain(BETA.nombre);
    expect(beta.slice(armazon.length)).toContain(BETA.nombre);
    expect(beta).not.toContain(ALFA.nombre);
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

  test("sin sesión /studio redirige a /login y no entrega el armazón", async ({ request }) => {
    const res = await request.get(`${APP_URL}/studio`, { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(new URL(res.headers()["location"] ?? "", APP_URL).pathname).toBe("/login");
    expect(await res.text()).not.toContain("Navegación Coach Studio");
  });
});
