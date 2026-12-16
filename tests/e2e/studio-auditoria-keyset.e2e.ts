// GOZS-1447 (T-21c): «Historial de cambios» por páginas. «Ver cambios anteriores» pide la siguiente
// desde el navegador con el cursor de `vista_auditoria`. GOZS-1554 (ADR-007 T06b): la página es armazón
// estático y la primera página también la pide el navegador (sin cursor).
import { expect, test, type Page } from "@playwright/test";

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const STAFF_ID = "00000000-0000-4000-8000-000000000001";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

async function iniciarSesion(page: Page, fixtures: Record<string, unknown>) {
  const res = await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: { rol: "ADMIN", alumnos: [], ...fixtures } });
  expect(res.ok()).toBe(true);
  const sesion = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: STAFF_ID, exp: 4102444800, role: "authenticated" })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: STAFF_ID,
      aud: "authenticated",
      role: "authenticated",
      email: "coach-e2e@gozster.test",
      app_metadata: { rol: "ADMIN" },
      user_metadata: {},
    },
  };
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(sesion)}`, url: APP_URL }]);
}

// 120 cambios; del 46 al 55 comparten el mismo instante, así el borde de la primera página cae en el empate.
const AUDITORIA = Array.from({ length: 120 }, (_, i) => {
  const n = i + 1;
  const minutos = n >= 46 && n <= 55 ? 46 : n;
  return {
    id: `14470000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    entidad: "planes_entrenamiento",
    entidad_id: "14470000-0000-4000-8000-ffffffffffff",
    accion: "UPDATE",
    motivo: `Cambio sintético ${n}`,
    autorizado_por: STAFF_ID,
    valores_anteriores: null,
    valores_nuevos: null,
    created_at: new Date(Date.UTC(2026, 11, 1, 12, 0) - minutos * 60_000).toISOString(),
  };
});

test.describe("GOZS-1447 · Historial de cambios por páginas", () => {
  test("muestra 50, «Ver cambios anteriores» trae el resto sin repetir ni perder filas", async ({ page }) => {
    await iniciarSesion(page, { auditoria_cambios: AUDITORIA });
    const pedidosNavegador: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/rest/v1/rpc/vista_auditoria")) pedidosNavegador.push(r.postData() ?? "");
    });

    await page.goto("/studio/auditoria");
    const registros = page.getByTestId("auditoria-registro");
    await expect(registros).toHaveCount(50, { timeout: 60_000 });
    // La primera página la pide el navegador, una sola vez y sin cursor.
    expect(pedidosNavegador).toHaveLength(1);
    expect(JSON.parse(pedidosNavegador[0]!).p_cursor ?? null).toBeNull();

    const masAnteriores = page.getByTestId("auditoria-cargar-mas");
    await masAnteriores.click();
    await expect(registros).toHaveCount(100);
    await masAnteriores.click();
    await expect(registros).toHaveCount(120);
    await expect(masAnteriores).toHaveCount(0);
    expect(pedidosNavegador).toHaveLength(3);
    for (const cuerpo of pedidosNavegador.slice(1)) expect(JSON.parse(cuerpo).p_cursor).toBeTruthy();

    const motivos = await page.getByTestId("auditoria-registro").allInnerTexts();
    const numeros = motivos.map((t) => Number(/Cambio sintético (\d+)/.exec(t)?.[1]));
    expect(new Set(numeros).size).toBe(120);
    expect([...numeros].sort((a, b) => a - b)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
  });
});
