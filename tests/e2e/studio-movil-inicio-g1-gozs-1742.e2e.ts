import { expect, test, type Locator, type Page } from "@playwright/test";
import { desbordeHorizontal, esperarSeccionRevelada } from "./helpers/studio-v3";

/**
 * GOZS-1742 · Studio móvil 3/3: Inicio G1 «los números son el filtro», a 393×852 con 150 alumnos.
 * Se mide la caja real: las 4 fichas entran en una fila sin desbordar y cada una es un objetivo ≥ 44 pt.
 */
const IPHONE = { width: 393, height: 852 };
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const STAFF_ID = "00000000-0000-4000-8000-000000000001";
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const uuid = (n: number) => `17420000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ALUMNOS = Array.from({ length: 150 }, (_, i) => ({
  id: uuid(i + 1),
  nombre_completo: `Alumno Sintético ${String(i + 1).padStart(3, "0")}`,
  email: `g1-${i + 1}@gozster.test`,
  telefono: null,
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: STAFF_ID,
  profesor_apoyo_id: null,
  apoyo_acceso_financiero: true,
  fecha_baja: null,
  fecha_vencimiento_cuota: null,
  ultimo_entreno_at: new Date(Date.now() - (i < 7 ? 10 : 2) * 86_400_000).toISOString(),
  created_at: "2026-09-01T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
}));

const KPIS = {
  ingresos: 3_400_000,
  ingresos_6m: [3_000_000, 3_100_000, 3_200_000, 3_250_000, 3_300_000, 3_400_000],
  ingresos_periodo_anterior: 3_300_000,
  cobranza_esperada: 3_920_000,
  cobranza_pendiente_monto: 520_000,
  cobranza_vencidas_cant: 0,
  sin_entrenar_7d_ids: ALUMNOS.slice(0, 7).map((a) => a.id),
  activos_fin: 150,
  altas: 0,
  bajas: 0,
  ingresos_presencial: 2_000_000,
  ingresos_online: 1_400_000,
  cobranza_vencida_monto: 0,
  cobranza_por_vencer_monto: 520_000,
  alumnos_al_dia: 0,
  alumnos_morosos: 0,
};

async function abrirInicioMovil(page: Page) {
  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      rol: "ADMIN",
      perfil: { nombre_completo: "Coach G1", rol: "ADMIN" },
      alumnos: ALUMNOS,
      planes_entrenamiento: [],
      dias_rutina: [],
      ejercicios_en_rutina: [],
      kpis_negocio: [KPIS],
    },
  });
  expect(res.ok(), "publicar fixtures en el stub").toBe(true);
  const sesion = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: STAFF_ID, exp: 4102444800, role: "authenticated" })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: { id: STAFF_ID, aud: "authenticated", role: "authenticated", email: "coach-e2e@gozster.test", app_metadata: { rol: "ADMIN" }, user_metadata: {} },
  };
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(sesion)}`, url: APP_URL }]);
  await page.setViewportSize(IPHONE);
  await page.goto("/studio");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("inicio-movil-lista")).toBeVisible({ timeout: 60_000 });
}

const caja = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b, "sin caja").not.toBeNull();
  return b!;
};

test.describe("Studio móvil · Inicio G1 (GOZS-1742) @mobile", () => {
  test("GIVEN 393×852 con 150 alumnos WHEN cargo Inicio THEN las 4 fichas caben en una fila sin desbordar y cada una mide ≥ 44 pt", async ({ page }) => {
    await abrirInicioMovil(page);

    const fichas = page.locator('[data-testid^="inicio-ficha-"]');
    await expect(fichas).toHaveCount(4);
    const cajas = await Promise.all([0, 1, 2, 3].map((i) => caja(fichas.nth(i))));
    for (const [i, b] of cajas.entries()) {
      expect(b.width, `ficha ${i} ancho`).toBeGreaterThanOrEqual(44);
      expect(b.height, `ficha ${i} alto`).toBeGreaterThanOrEqual(44);
      expect(Math.round(b.y), `ficha ${i} en la misma fila`).toBe(Math.round(cajas[0]!.y));
      expect(b.x + b.width, `ficha ${i} dentro de la pantalla`).toBeLessThanOrEqual(IPHONE.width);
      const cortada = await fichas.nth(i).locator(".s-inicio-ficha__valor").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(cortada, `ficha ${i}: número cortado`).toBe(false);
    }
    expect(await desbordeHorizontal(page)).toBe(0);

    // Conteos exactos hasta 999 y «Al día» en porcentaje.
    await expect(page.getByTestId("inicio-ficha-sin_entrenar")).toContainText("7");
    await expect(page.getByTestId("inicio-ficha-al_dia")).toContainText(/\d+%/);

    // Sin «Inicio»: el título de la cabecera es el cobrado del mes, compacto desde 7 cifras.
    await expect(page.getByTestId("studio-mobile-header-titulo")).toContainText("$3,4 M");
    await expect(page.getByTestId("studio-mobile-header-resumen")).toContainText("faltan $520.000");
    await page.screenshot({ path: "test-results/gozs-1742-inicio-g1.png", scale: "css" });
  });

  test("GIVEN toco una ficha THEN filtra con la ficha activa como título y al tocarla otra vez se limpia; la lista no pasa de 4 filas", async ({ page }) => {
    await abrirInicioMovil(page);
    const lista = page.getByTestId("inicio-movil-lista");
    const ficha = page.getByTestId("inicio-ficha-sin_entrenar");

    await ficha.click();
    await expect(ficha).toHaveAttribute("aria-pressed", "true");
    await expect(lista.locator('[data-testid^="inicio-fila-"]')).toHaveCount(4);
    await expect(lista.locator('[data-testid="inicio-fila-sin_entrenar"]')).toHaveCount(4);
    await expect(page.getByTestId("inicio-ver-mas")).toHaveText("Ver todos sin entrenar");
    // La ficha activa es el título: el bloque no tiene encabezado ni contador propio.
    await expect(page.getByTestId("inicio-movil").locator("h1, h2, h3")).toHaveCount(0);
    await page.screenshot({ path: "test-results/gozs-1742-inicio-g1a.png", scale: "css" });

    await ficha.click();
    await expect(ficha).toHaveAttribute("aria-pressed", "false");
  });

  test("GIVEN sin conexión THEN aviso con la hora de los datos, acciones que escriben inertes y las fichas filtran lo guardado", async ({ page, context }) => {
    await abrirInicioMovil(page);
    await context.setOffline(true);
    await expect(page.getByTestId("inicio-movil-offline")).toHaveText(/Sin conexión · datos de las \d{2}:\d{2}/);
    await expect(page.locator('[data-testid^="inicio-accion-"]').first()).toBeDisabled();
    await page.getByTestId("inicio-ficha-sin_entrenar").click();
    await expect(page.locator('[data-testid="inicio-fila-sin_entrenar"]').first()).toBeVisible();
    await context.setOffline(false);
  });
});
