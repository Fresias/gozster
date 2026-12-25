import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { buscadorEncabezado, resultadoBuscador } from "./helpers/vidrio";

// GOZS-1692 · En notebooks (1366×768 y 1280×720) el pie del diálogo «Registrar Pago de Cuota»
// quedaba recortado: el <form> intermedio no seguía la columna flex del .s-dialogo.
// Fixtures 100 % sintéticos; RPCs y Edge Functions interceptadas con page.route.
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

const COACH_ID = "00000000-0000-4000-8000-000000000001";
const ALUMNO_ID = "bbbbbbbb-0000-4000-8000-000000001692";
const CONTRATACION_ID = "cccccccc-0000-4000-8000-000000001692";
const ALUMNO_NOMBRE = "Alumno Sintético Pago";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SESSION = {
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
    app_metadata: {},
    user_metadata: {},
  },
};

const ALUMNO = {
  id: ALUMNO_ID,
  nombre_completo: ALUMNO_NOMBRE,
  email: "alumno.pago@example.test",
  telefono: "+54 9 11 0000-0000",
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  peso_corporal_kg: 70,
  sexo: "F",
  profesor_asignado_id: COACH_ID,
  fecha_baja: null,
  fecha_vencimiento_cuota: "2026-12-10",
  ultimo_entreno_at: null,
  created_at: "2026-09-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
};

const CONTRATACION = {
  id: CONTRATACION_ID,
  alumno_id: ALUMNO_ID,
  tipo_servicio: "MEMBRESIA",
  estado: "ACTIVA",
  dia_vencimiento: 10,
  fecha_inicio: "2026-11-10",
  fecha_fin: "2026-12-10",
  plan_membresia_id: null,
  actividad: "RUTINAS",
  precio_pactado: 15000,
};

const CORS = {
  "access-control-allow-origin": APP_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

async function responder(route: Route, status: number, body: unknown, onBody?: (b: unknown) => void) {
  const req = route.request();
  if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  onBody?.(req.postDataJSON());
  return route.fulfill({
    status,
    headers: { ...CORS, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Mismo camino que qa-prelaunch-studio-flujos: alta interceptada → buscador → ficha del alumno. */
async function abrirFicha(page: Page) {
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: { rol: "ADMIN", alumnos: [ALUMNO], contrataciones: [CONTRATACION] },
  });
  await page.context().addCookies([
    { name: "sb-localhost-auth-token", value: `base64-${b64url(SESSION)}`, url: APP_URL },
  ]);
  await page.route("**/rest/v1/perfiles?*", (route) => {
    const req = route.request();
    if (req.method() !== "GET" || !decodeURIComponent(req.url()).includes("rol.eq.ALUMNO")) return route.continue();
    return responder(route, 200, [ALUMNO]);
  });
  await page.route("**/functions/v1/alta-alumno-directa", (route) =>
    responder(route, 201, {
      alumno_id: ALUMNO_ID,
      email: ALUMNO.email,
      password_temporal: "Temp-Alta-1692x",
      email_enviado: false,
      mensaje: "Alumno creado.",
    }),
  );
  await page.goto("/studio");
  await expect(page.getByTestId("open-invite-student-btn")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("open-invite-student-btn").click();
  await page.getByTestId("alta-email").fill(ALUMNO.email);
  await page.getByTestId("alta-monto-suscripcion").fill("15000");
  await page.getByTestId("invite-student-submit").click();
  await expect(page.getByTestId("alta-alumno-success")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Listo", exact: true }).click();

  const buscador = buscadorEncabezado(page);
  await expect(buscador).toBeVisible({ timeout: 45_000 });
  await buscador.click();
  await buscador.fill("Sintético");
  await resultadoBuscador(page, { id: ALUMNO_ID, nombre: ALUMNO_NOMBRE }).click();
  await expect(page.getByTestId("student-detail-header")).toContainText(ALUMNO_NOMBRE, { timeout: 15_000 });
}

/** El control entra completo en el viewport y es el elemento que recibe el clic en su centro. */
async function esperarAlcanzable(page: Page, control: Locator, sinScrollDePagina = true) {
  const caja = await control.boundingBox();
  expect(caja, "el control no tiene caja").not.toBeNull();
  const vp = page.viewportSize()!;
  expect(caja!.y).toBeGreaterThanOrEqual(0);
  expect(caja!.y + caja!.height).toBeLessThanOrEqual(vp.height);
  expect(caja!.x + caja!.width).toBeLessThanOrEqual(vp.width);
  // Accionabilidad de Playwright (visible, estable, habilitado, recibe el clic) sin desplazar la página.
  const scrollAntes = await page.evaluate(() => window.scrollY);
  await control.click({ trial: true });
  if (sinScrollDePagina) expect(await page.evaluate(() => window.scrollY)).toBe(scrollAntes);
}

test.describe("GOZS-1692 · diálogo Registrar pago en notebook", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    test(`${viewport.width}x${viewport.height}: Confirmar pago y Cancelar visibles; el cuerpo scrollea; confirmar cierra y actualiza`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const renovar: unknown[] = [];
      await page.route("**/rest/v1/rpc/renovar_contratacion", (route) =>
        responder(route, 200, [{ fecha_fin: "2027-01-10", estado: "ACTIVA" }], (b) => renovar.push(b)),
      );
      await abrirFicha(page);

      await page.getByText("Más gestión de la membresía", { exact: true }).click();
      await page.getByTestId("btn-registrar-pago").filter({ visible: true }).first().click();
      const dialogo = page.getByTestId("dialog-registrar-pago");
      await expect(dialogo).toBeVisible();
      // Se mide con la entrada (escala) terminada.
      await dialogo.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));

      // El diálogo no se sale del viewport y su pie queda adentro del diálogo.
      const cajaDialogo = (await dialogo.boundingBox())!;
      expect(cajaDialogo.y + cajaDialogo.height).toBeLessThanOrEqual(viewport.height);
      const confirmar = dialogo.getByTestId("btn-confirmar-pago");
      const cancelar = dialogo.getByTestId("btn-cancelar-pago");
      for (const boton of [confirmar, cancelar]) {
        const caja = (await boton.boundingBox())!;
        expect(caja.y + caja.height).toBeLessThanOrEqual(cajaDialogo.y + cajaDialogo.height);
        await esperarAlcanzable(page, boton);
      }

      // Con contenido que excede la altura, el cuerpo es el que se desplaza y el pie no se mueve.
      const cuerpo = dialogo.locator(".s-dialogo__cuerpo");
      await cuerpo.evaluate((el) => {
        const relleno = document.createElement("div");
        relleno.setAttribute("data-relleno-e2e", "");
        relleno.style.height = "1200px";
        el.appendChild(relleno);
      });
      const scroll = await cuerpo.evaluate((el) => ({
        overflowY: getComputedStyle(el).overflowY,
        desborda: el.scrollHeight > el.clientHeight,
      }));
      expect(scroll).toEqual({ overflowY: "auto", desborda: true });
      await esperarAlcanzable(page, confirmar);
      await cuerpo.evaluate((el) => el.querySelector("[data-relleno-e2e]")?.remove());

      await dialogo.getByTestId("input-monto-pago").fill("15000");
      await dialogo.getByTestId("btn-medio-efectivo").check({ force: true });
      await confirmar.click();

      await expect(dialogo).toBeHidden({ timeout: 15_000 });
      expect(renovar).toHaveLength(1);
      expect(renovar[0]).toMatchObject({ p_contratacion_id: CONTRATACION_ID, p_monto: 15000, p_medio_pago: "EFECTIVO" });
      // El estado de cuota de la ficha pasa de vencida a al día con el nuevo vencimiento.
      await expect(page.getByTestId("ficha-estado-pago")).toHaveText("Al día", { timeout: 15_000 });
      await expect(page.getByText(/Pagada · vence 10 ene 2027/).first()).toBeVisible();
    });
  }

  test("1366x768: «Registrar pago» de Contratación es alcanzable y abre la misma hoja", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const renovar: unknown[] = [];
    await page.route("**/rest/v1/rpc/renovar_contratacion", (route) =>
      responder(route, 200, [{ fecha_fin: "2027-01-10", estado: "ACTIVA" }], (b) => renovar.push(b)),
    );
    await abrirFicha(page);
    await page.getByText("Más gestión de la membresía", { exact: true }).click();
    await page.getByRole("tab", { name: /Contratación & Renovación/ }).click();

    const boton = page.getByTestId("renovacion-confirmar");
    await expect(boton).toBeVisible();
    // Se mide con el despliegue de «Más gestión» terminado: mientras crece, el botón se sigue moviendo.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((x) => x.effect?.getComputedTiming().iterations !== Infinity)
          .map((x) => x.finished),
      ),
    );
    // En la página (no es un modal) se llega desplazando: lo que importa es que no quede tapado ni recortado.
    await boton.scrollIntoViewIfNeeded();
    await esperarAlcanzable(page, boton, false);
    await boton.click();
    const hoja = page.getByTestId("dialog-registrar-pago");
    await expect(hoja.getByTestId("pago-cuota")).toContainText("10 dic 2026");
    await hoja.getByTestId("btn-confirmar-pago").click();
    await expect(page.getByTestId("fecha-vencimiento")).toContainText("2027", { timeout: 15_000 });
    expect(renovar).toHaveLength(1);
  });
});
