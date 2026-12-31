import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL, STUDIO_COACH_ID } from "./helpers/studio-v3";

/**
 * GOZS-1841: panel «Plataforma» del superadmin. El stub aplica las mismas reglas que la base
 * (`crear_organizacion`, `fijar_organizacion_activa`, `mover_persona_org` solo para superadmin).
 */

const GOZS = "0000a841-0000-4000-8000-000000000001";
const PIRULO = "0000a841-0000-4000-8000-000000000002";
const NICO = "0000a841-0000-4000-8000-0000000000a1";

type Extra = { superadmin: boolean; rol?: string | null; conPirulo?: boolean };

async function preparar(page: Page, { superadmin, rol = null, conPirulo = false }: Extra) {
  const bundle = await prepararStudio(page);
  const base = bundle.fixtures as Record<string, unknown>;
  const perfiles = Array.isArray(base.perfiles) ? (base.perfiles as unknown[]) : [];
  const organizaciones = [{ id: GOZS, nombre: "GOZS", slug: "gozs", deleted_at: null }];
  if (conPirulo) organizaciones.push({ id: PIRULO, nombre: "PIRULO", slug: "pirulo", deleted_at: null });
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      ...base,
      contexto_org: { es_superadmin: superadmin, rol, organizacion_id: GOZS },
      organizaciones,
      organizacion_miembros: [
        { id: "m-hc", organizacion_id: GOZS, perfil_id: STUDIO_COACH_ID, rol: "HEAD_COACH", estado: "ACTIVO", ve_finanzas: true },
        { id: "m-nico", organizacion_id: GOZS, perfil_id: NICO, rol: "COACH", estado: "ACTIVO", ve_finanzas: false },
      ],
      organizacion_features: [{ id: "f-gozs", organizacion_id: GOZS, feature: "CATALOGO_EJERCICIOS", habilitado: true }],
      perfiles: [...perfiles, { id: NICO, nombre_completo: "Nico Gómez", email: "nico@ficticio.ar", rol: "ENTRENADOR" }],
    },
  });
}

async function llamadas(page: Page): Promise<Array<{ method: string; path: string; query: string; body: unknown }>> {
  const r = await page.request.get(`${STUB_URL}/__llamadas`);
  return ((await r.json()) as { llamadas: Array<{ method: string; path: string; query: string; body: unknown }> }).llamadas;
}

test.describe("GOZS-1841 · Panel Plataforma", () => {
  test("superadmin: ve «Plataforma» aparte en la barra izquierda y abre el panel", async ({ page }) => {
    await preparar(page, { superadmin: true });
    await abrirStudio(page, "/studio");
    const enlace = page.getByTestId("sidebar-plataforma-link");
    await expect(enlace).toBeVisible();
    await enlace.click();
    await expect(page).toHaveURL(/\/studio\/plataforma$/);
    await expect(page.getByTestId("plataforma-panel")).toBeVisible();
    await expect(page.getByTestId("plataforma-banda")).toContainText("Estás operando GOZS");
    await expect(enlace).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveTitle("Plataforma | Coach Studio GOZSter");
  });

  for (const rol of ["HEAD_COACH", "COACH"] as const) {
    test(`${rol}: no ve el botón y la ruta lo devuelve a /studio`, async ({ page }) => {
      await preparar(page, { superadmin: false, rol });
      await abrirStudio(page, "/studio");
      await expect(page.locator("nav[aria-label='Navegación Coach Studio']")).toBeVisible();
      await expect(page.getByTestId("sidebar-plataforma-link")).toHaveCount(0);
      await page.goto("/studio/plataforma");
      await expect(page).toHaveURL(/\/studio$/);
      await expect(page.getByTestId("plataforma-panel")).toHaveCount(0);
    });
  }

  test("la base rechaza las RPC de plataforma a quien no es superadmin", async ({ page }) => {
    await preparar(page, { superadmin: false, rol: "HEAD_COACH" });
    const r = await page.request.post(`${STUB_URL}/rest/v1/rpc/crear_organizacion`, {
      data: { p_nombre: "PIRULO", p_slug: "pirulo" },
    });
    expect(r.status()).toBe(403);
    expect((await r.json()).code).toBe("42501");
  });

  test("crea PIRULO, aparece en la lista y la fija como activa", async ({ page }) => {
    await preparar(page, { superadmin: true });
    await abrirStudio(page, "/studio/plataforma");
    await page.getByTestId("plataforma-nueva").click();
    await page.getByTestId("plataforma-nueva-nombre").fill("PIRULO");
    await expect(page.getByTestId("plataforma-nueva-slug")).toHaveValue("pirulo");
    await page.getByTestId("plataforma-nueva-crear").click();
    await expect(page.getByTestId("plataforma-org-pirulo")).toBeVisible();
    await expect(page.getByTestId("plataforma-detalle-nombre")).toHaveText("PIRULO");

    await page.getByTestId("plataforma-operar").click();
    await expect(page.getByTestId("plataforma-banda")).toContainText("Estás operando PIRULO");
    await expect(page.getByTestId("plataforma-detalle-activa")).toBeVisible();
    const fijar = (await llamadas(page)).filter((l) => l.path.endsWith("/rpc/fijar_organizacion_activa"));
    expect(fijar.length).toBeGreaterThan(0);
  });

  test("mueve a una persona de GOZS a PIRULO: deja de estar en GOZS y aparece en PIRULO", async ({ page }) => {
    await preparar(page, { superadmin: true, conPirulo: true });
    await abrirStudio(page, "/studio/plataforma");
    await expect(page.getByTestId(`plataforma-miembro-${NICO}`)).toBeVisible();

    await page.getByTestId("plataforma-tab-personas").click();
    await page.getByTestId("plataforma-personas-buscar").fill("Nico");
    await page.getByTestId(`plataforma-mover-${NICO}`).click();
    await expect(page.getByTestId("plataforma-mover-efectos")).toContainText("Pierde los vínculos con sus alumnos");
    await page.getByTestId("plataforma-mover-destino").selectOption(PIRULO);
    await page.getByTestId("plataforma-mover-confirmar").click();
    await expect(page.getByTestId(`plataforma-persona-${NICO}`)).toHaveCount(0);

    await page.getByTestId("plataforma-tab-organizaciones").click();
    await page.getByTestId("plataforma-org-gozs").click();
    await expect(page.getByTestId("plataforma-equipo")).toBeVisible();
    await expect(page.getByTestId(`plataforma-miembro-${NICO}`)).toHaveCount(0);
    await page.getByTestId("plataforma-org-pirulo").click();
    await expect(page.getByTestId(`plataforma-miembro-${NICO}`)).toBeVisible();
  });

  test("activa el catálogo para PIRULO; GOZS no cambia", async ({ page }) => {
    await preparar(page, { superadmin: true, conPirulo: true });
    await abrirStudio(page, "/studio/plataforma");
    await page.getByTestId("plataforma-org-pirulo").click();
    await expect(page.getByTestId("plataforma-catalogo-estado")).toHaveText("Deshabilitado");
    await page.getByTestId("plataforma-catalogo").click();
    await expect(page.getByTestId("plataforma-catalogo-estado")).toHaveText("Habilitado");

    const escrituras = (await llamadas(page)).filter((l) => l.path.endsWith("/organizacion_features") && l.method !== "GET");
    expect(escrituras.length).toBe(1);
    expect(escrituras[0]?.body).toMatchObject({ organizacion_id: PIRULO, habilitado: true });

    await page.getByTestId("plataforma-org-gozs").click();
    await expect(page.getByTestId("plataforma-catalogo-estado")).toHaveText("Habilitado");
    await page.getByTestId("plataforma-org-pirulo").click();
    await expect(page.getByTestId("plataforma-catalogo-estado")).toHaveText("Habilitado");
  });
});
