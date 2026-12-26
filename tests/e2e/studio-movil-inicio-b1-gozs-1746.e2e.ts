import { expect, test, type Locator, type Page } from "@playwright/test";
import { desbordeHorizontal, esperarSeccionRevelada } from "./helpers/studio-v3";

/**
 * GOZS-1746 · Inicio móvil B1 «lo pendiente primero» (diseño GOZS-1744), a 393×852. Se mide la caja
 * real: tarjeta héroe con 3 fichas, «Al día» aparte, «Qué hacer» con la fila principal, colchón de 20 pt
 * sobre la barra inferior, toques ≥ 44 pt y nada fijo encima del contenido. Sin lista de alumnos ni alta.
 */
const IPHONE = { width: 393, height: 852 };
const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const STAFF_ID = "00000000-0000-4000-8000-000000000001";
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const uuid = (n: number) => `17460000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function armarAlumnos(n: number, sinEntrenar: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: uuid(i + 1),
    nombre_completo: `Alumno Sintético ${String(i + 1).padStart(3, "0")}`,
    email: `b1-${i + 1}@gozster.test`,
    telefono: null,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: STAFF_ID,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: true,
    fecha_baja: null,
    fecha_vencimiento_cuota: null,
    ultimo_entreno_at: new Date(Date.now() - (i < sinEntrenar ? 10 : 2) * 86_400_000).toISOString(),
    created_at: "2026-09-01T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
  }));
}

function armarKpis(alumnos: { id: string }[], sinEntrenar: number) {
  return {
    ingresos: 3_400_000,
    ingresos_6m: [3_000_000, 3_100_000, 3_200_000, 3_250_000, 3_300_000, 3_400_000],
    ingresos_periodo_anterior: 3_300_000,
    cobranza_esperada: 3_920_000,
    cobranza_pendiente_monto: 520_000,
    cobranza_vencidas_cant: 0,
    sin_entrenar_7d_ids: alumnos.slice(0, sinEntrenar).map((a) => a.id),
    activos_fin: alumnos.length,
    altas: 0,
    bajas: 0,
    ingresos_presencial: 2_000_000,
    ingresos_online: 1_400_000,
    cobranza_vencida_monto: 0,
    cobranza_por_vencer_monto: 520_000,
    alumnos_al_dia: 0,
    alumnos_morosos: 0,
  };
}

/** Sin planes en el stub, todos los alumnos activos quedan «Sin rutina»: `n` pendientes. */
async function abrirInicioMovil(page: Page, n: number, sinEntrenar: number) {
  const alumnos = armarAlumnos(n, sinEntrenar);
  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: {
      rol: "ADMIN",
      perfil: { nombre_completo: "Coach B1", rol: "ADMIN" },
      alumnos,
      planes_entrenamiento: [],
      dias_rutina: [],
      ejercicios_en_rutina: [],
      kpis_negocio: [armarKpis(alumnos, sinEntrenar)],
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

/** Distancia entre el final de la lista (o del cierre) y el borde de arriba de la barra inferior. */
async function colchonSobreBarra(page: Page, ultimo: Locator): Promise<number> {
  const barra = await caja(page.locator("nav.s-abajo, .s-abajo").first());
  const fin = await caja(ultimo);
  return barra.y - (fin.y + fin.height);
}

/** Controles de la vista por debajo de 44 pt (alto o ancho). */
async function controlesChicos(page: Page): Promise<string[]> {
  return page.getByTestId("inicio-movil").locator("button:visible").evaluateAll((els) =>
    els.flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.width < 44 || r.height < 44 ? [`${el.textContent?.trim()} ${Math.round(r.width)}×${Math.round(r.height)}`] : [];
    }),
  );
}

test.describe("Studio móvil · Inicio B1 (GOZS-1746) @mobile", () => {
  test("GIVEN 3 pendientes WHEN abro Inicio THEN héroe y 3 fichas en una tarjeta, «Al día» aparte en %, fila principal con botón de ancho completo y la lista termina ≥ 20 pt sobre la barra", async ({ page }) => {
    await abrirInicioMovil(page, 3, 1);

    // Sin lista de alumnos, sin alta flotante y sin título «Inicio».
    await expect(page.getByTestId("alumnos-directory")).toHaveCount(0);
    await expect(page.getByTestId("open-invite-student-btn")).toHaveCount(0);
    await expect(page.getByTestId("studio-mobile-header")).not.toContainText("Inicio");
    await expect(page.getByTestId("studio-mobile-header-titulo")).toContainText("$3,4 M");
    await expect(page.getByTestId("studio-mobile-header-resumen")).toHaveText(/^\S+ · faltan \$520\.000$/);

    const tarjeta = page.getByTestId("inicio-heroe");
    await expect(page.getByTestId("inicio-heroe-valor")).toHaveText("3");
    await expect(page.getByTestId("inicio-heroe-texto")).toHaveText("alumnos necesitan algo");
    const fichas = tarjeta.locator('[role="group"] button');
    await expect(fichas).toHaveCount(3);
    const cajas = await Promise.all([0, 1, 2].map((i) => caja(fichas.nth(i))));
    for (const [i, b] of cajas.entries()) {
      expect(Math.round(b.y), `ficha ${i} en la misma fila`).toBe(Math.round(cajas[0]!.y));
      expect(b.x + b.width, `ficha ${i} dentro de la pantalla`).toBeLessThanOrEqual(IPHONE.width);
    }
    const alDia = page.getByTestId("inicio-ficha-al_dia");
    await expect(alDia).toHaveText(/^\d+%al día$/);
    await expect(tarjeta.locator('[role="group"] [data-testid="inicio-ficha-al_dia"]')).toHaveCount(0);

    await expect(page.getByTestId("inicio-titulo")).toHaveText("Qué hacer");
    const filas = page.getByTestId("inicio-movil-lista").locator('[data-testid^="inicio-fila-sin"]');
    await expect(filas).toHaveCount(3);
    const principal = filas.first().locator(".s-inicio-fila__accion--principal");
    const bPrincipal = await caja(principal);
    const bLista = await caja(page.getByTestId("inicio-movil-lista"));
    expect(bPrincipal.height, "botón principal de 48").toBeGreaterThanOrEqual(48);
    expect(bPrincipal.width, "botón principal de ancho completo").toBeGreaterThan(bLista.width * 0.8);
    await expect(page.getByTestId("inicio-ver-mas")).toHaveCount(0);

    // Colchón de 20 pt sobre la barra inferior, sin hacer scroll; toques ≥ 44 pt; sin desborde.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await colchonSobreBarra(page, page.getByTestId("inicio-movil-lista")), "colchón sobre la barra").toBeGreaterThanOrEqual(20);
    expect(await controlesChicos(page)).toEqual([]);
    await expect(page.locator(".s-accion-flotante:visible")).toHaveCount(0);
    expect(await desbordeHorizontal(page)).toBe(0);
    await page.screenshot({ path: "test-results/gozs-1746-inicio-b1.png", scale: "css" });
  });

  test("GIVEN 150 pendientes THEN 4 filas y «Ver todos (150)», con 20 pt de colchón al final del scroll; AND tocar una ficha filtra héroe, título y lista y tocarla otra vez la desactiva", async ({ page }) => {
    await abrirInicioMovil(page, 150, 7);
    const lista = page.getByTestId("inicio-movil-lista");
    await expect(page.getByTestId("inicio-heroe-valor")).toHaveText("150");
    await expect(lista.locator('[data-testid^="inicio-fila-sin"]')).toHaveCount(4);
    const mas = page.getByTestId("inicio-ver-mas");
    await expect(mas).toHaveText("Ver todos (150)");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await colchonSobreBarra(page, lista), "colchón al final del scroll con «Ver todos»").toBeGreaterThanOrEqual(20);
    expect(await controlesChicos(page)).toEqual([]);

    const ficha = page.getByTestId("inicio-ficha-sin_entrenar");
    await ficha.click();
    await expect(ficha).toHaveAttribute("aria-pressed", "true");
    await expect(ficha.locator(".s-inicio-quitar")).toBeVisible();
    await expect(page.getByTestId("inicio-heroe-valor")).toHaveText("7");
    await expect(page.getByTestId("inicio-heroe-texto")).toHaveText("alumnos sin entrenar");
    await expect(page.getByTestId("inicio-titulo")).toHaveText("Sin entrenar");
    await expect(lista.locator('[data-testid="inicio-fila-sin_entrenar"]')).toHaveCount(4);
    await expect(mas).toHaveText("Ver todos (7)");
    await page.screenshot({ path: "test-results/gozs-1746-inicio-b1-filtro.png", scale: "css" });

    await ficha.click();
    await expect(ficha).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("inicio-heroe-valor")).toHaveText("150");
    await expect(page.getByTestId("inicio-titulo")).toHaveText("Qué hacer");

    const alDia = page.getByTestId("inicio-ficha-al_dia");
    await alDia.click();
    await expect(alDia).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("inicio-heroe-texto")).toHaveText("de tus alumnos al día");
    await expect(page.getByTestId("inicio-titulo")).toHaveText("Al día");
  });

  test("GIVEN sin conexión THEN aviso dorado con la hora de los datos sobre la tarjeta, acciones que escriben inertes, filtros sobre lo guardado y el colchón se mantiene", async ({ page, context }) => {
    await abrirInicioMovil(page, 3, 1);
    await context.setOffline(true);
    const aviso = page.getByTestId("inicio-movil-offline");
    await expect(aviso).toHaveText(/Sin conexión · datos de las \d{2}:\d{2}/);
    expect((await caja(aviso)).y).toBeLessThan((await caja(page.getByTestId("inicio-heroe"))).y);
    await expect(page.locator('[data-testid^="inicio-accion-"]').first()).toBeDisabled();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await colchonSobreBarra(page, page.getByTestId("inicio-movil-lista")), "colchón con el aviso").toBeGreaterThanOrEqual(20);
    await page.screenshot({ path: "test-results/gozs-1746-inicio-b1-offline.png", scale: "css" });
    await page.getByTestId("inicio-ficha-sin_entrenar").click();
    await expect(page.locator('[data-testid="inicio-fila-sin_entrenar"]')).toHaveCount(1);
    await context.setOffline(false);
  });
});
