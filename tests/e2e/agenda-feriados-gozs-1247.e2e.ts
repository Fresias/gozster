import { expect, test, type Page } from "@playwright/test";
import { claveDia, diasDeLaSemana } from "@/lib/clases";

// GOZS-1247: Agenda — feriados_en_rango sin bucle de RPC, cambio de año dic→ene y networkidle con fixtures.feriados.
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const COACH_ID = "00000000-0000-4000-8000-000000000001";
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

interface LlamadaStub {
  method: string;
  path: string;
  body?: { p_desde?: string; p_hasta?: string };
}

async function prepararAgendaConFeriados(
  page: Page,
  feriados: Array<{ fecha: string; nombre: string; tipo?: string; hay_clases?: boolean }>,
) {
  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      rol: "ADMIN",
      alumnos: [],
      clases: [],
      reservas: [],
      clases_profesores: [],
      feriados,
    },
  });
  expect(res.ok()).toBe(true);

  const sesion = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
      sub: COACH_ID,
      exp: 4102444800,
      role: "authenticated",
    })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: COACH_ID,
      aud: "authenticated",
      role: "authenticated",
      email: "coach-e2e@gozster.test",
      app_metadata: { rol: "ADMIN" },
      user_metadata: {},
    },
  };

  await page.context().addCookies([
    {
      name: "sb-localhost-auth-token",
      value: `base64-${b64url(sesion)}`,
      url: APP_URL,
    },
  ]);
}

async function obtenerLlamadasFeriados(page: Page): Promise<LlamadaStub[]> {
  const res = await page.request.get(`${STUB_URL}/__llamadas`);
  expect(res.ok()).toBe(true);
  const json = (await res.json()) as { llamadas?: LlamadaStub[] };
  return (json.llamadas ?? []).filter((l) => l.path === "/rest/v1/rpc/feriados_en_rango");
}

test.describe("GOZS-1247 · Agenda: feriados_en_rango estable y navegación de año", () => {
  const pageErrors: string[] = [];

  test.beforeEach(({ page }) => {
    pageErrors.length = 0;
    page.on("pageerror", (e) => pageErrors.push(e.message));
  });

  test.afterEach(async ({ request }) => {
    expect(pageErrors, "pageerror inesperados").toEqual([]);
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("GIVEN /studio/agenda con fixtures.feriados WHEN llega a networkidle y pasan 10 s sin interacción THEN muestra el feriado y hace como máximo 1 RPC por año visible", async ({
    page,
  }) => {
    const ahora = new Date();
    const hoyClave = claveDia(ahora);
    const semanaActual = diasDeLaSemana(ahora);
    const aniosIniciales = Array.from(
      new Set(semanaActual.map((d) => Number(d.clave.slice(0, 4)))),
    ).sort((a, b) => a - b);

    // Instalar reloj virtual alineado al instante actual (sin desfase SSR/CSR) para avanzar 10 s sin sleep.
    await page.clock.install();
    await prepararAgendaConFeriados(page, [
      { fecha: hoyClave, nombre: "Feriado Sembrado E2E", tipo: "INAMOVIBLE", hay_clases: false },
    ]);

    await page.goto("/studio/agenda", { waitUntil: "networkidle" });
    await expect(page.getByTestId("class-agenda")).toBeVisible({ timeout: 30_000 });

    // El feriado sembrado para hoy se muestra marcado en la grilla semanal.
    const celdaFeriado = page.locator('[data-feriado="true"][title="Feriado Sembrado E2E"]');
    await expect(celdaFeriado).toBeVisible();

    // Avanzar 10 s sin interacción y confirmar estabilidad de red y <= 1 llamada por año visible.
    await page.clock.runFor(10_000);
    await page.waitForLoadState("networkidle");

    const llamadas = await obtenerLlamadasFeriados(page);
    const aniosLlamados = llamadas
      .map((l) => Number(l.body?.p_desde?.slice(0, 4)))
      .sort((a, b) => a - b);
    expect(aniosLlamados).toEqual(aniosIniciales);
  });

  test("GIVEN la agenda en diciembre WHEN el coach navega a enero del año siguiente THEN carga los feriados del año nuevo (1 llamada) y los marca en la grilla", async ({
    page,
  }) => {
    const ahora = new Date();
    const semanaActual = diasDeLaSemana(ahora);
    const aniosIniciales = Array.from(
      new Set(semanaActual.map((d) => Number(d.clave.slice(0, 4)))),
    ).sort((a, b) => a - b);
    // Si la semana actual ya cruza dic→ene (28..31 dic), tomamos el diciembre siguiente como origen
    // para que el año nuevo no haya sido consultado todavía en el montaje inicial.
    const anioOrigen = aniosIniciales.length > 1 ? aniosIniciales[aniosIniciales.length - 1]! : aniosIniciales[0]!;
    const anioNuevo = anioOrigen + 1;

    await prepararAgendaConFeriados(page, [
      { fecha: `${anioOrigen}-12-25`, nombre: "Navidad", tipo: "INAMOVIBLE", hay_clases: false },
      { fecha: `${anioNuevo}-01-01`, nombre: "Año Nuevo", tipo: "INAMOVIBLE", hay_clases: false },
    ]);

    await page.goto("/studio/agenda", { waitUntil: "networkidle" });
    await expect(page.getByTestId("class-agenda")).toBeVisible({ timeout: 30_000 });

    // Avanzar rápidamente hasta noviembre de `anioOrigen` (vista mes) sin tocar todavía `anioNuevo`.
    const hoyMes = Number(claveDia(ahora).slice(5, 7));
    const hoyAnio = Number(claveDia(ahora).slice(0, 4));
    const mesesHastaNov = (anioOrigen - hoyAnio) * 12 + (11 - hoyMes);
    if (mesesHastaNov > 0) {
      await page.getByTestId("view-month-btn").click();
      for (let i = 0; i < mesesHastaNov; i++) {
        await page.getByTestId("next-week-btn").click();
      }
      await page.getByTestId("view-week-btn").click();
    }

    // Avanzar semana a semana en diciembre hasta ver Navidad (25 dic) todavía sin haber pedido `anioNuevo`.
    const celdaNavidad = page.locator('[data-feriado="true"][title="Navidad"]');
    for (let pasos = 0; pasos < 8; pasos++) {
      if ((await celdaNavidad.count()) > 0) break;
      await page.getByTestId("next-week-btn").click();
    }
    await expect(celdaNavidad).toBeVisible();
    await page.waitForLoadState("networkidle");

    const llamadasAntesDeEnero = await obtenerLlamadasFeriados(page);
    expect(
      llamadasAntesDeEnero.filter((l) => l.body?.p_desde === `${anioNuevo}-01-01`),
    ).toHaveLength(0);

    // Cruzar a la semana de enero del año nuevo (28 dic .. 3 ene): debe disparar 1 RPC de `anioNuevo` y marcar Año Nuevo.
    await page.getByTestId("next-week-btn").click();
    await expect(page.locator('[data-feriado="true"][title="Año Nuevo"]')).toBeVisible();
    await page.waitForLoadState("networkidle");

    // Avanzar otra semana en enero y volver a diciembre: sin llamadas duplicadas.
    await page.getByTestId("next-week-btn").click();
    await page.getByTestId("prev-week-btn").click();
    await page.waitForLoadState("networkidle");

    const llamadasFinales = await obtenerLlamadasFeriados(page);
    const llamadasAnioNuevo = llamadasFinales.filter(
      (l) => l.body?.p_desde === `${anioNuevo}-01-01` && l.body?.p_hasta === `${anioNuevo}-12-31`,
    );
    expect(llamadasAnioNuevo).toHaveLength(1);
    const llamadasAnioOrigen = llamadasFinales.filter(
      (l) => l.body?.p_desde === `${anioOrigen}-01-01` && l.body?.p_hasta === `${anioOrigen}-12-31`,
    );
    expect(llamadasAnioOrigen).toHaveLength(1);
  });
});
