import { expect, test, type APIRequestContext } from "@playwright/test";
import { entrar, PASS_LOCAL } from "./login";
import { sql } from "./db";

const PAGO = "10ca1000-0000-4000-8000-0000000000e3"; // pago informado por Ana (Norte), seed_local.sql
const COBRO = "10ca1000-0000-4000-8000-0000000000e2";
const API = "http://localhost:54321";
// Clave publicable por defecto del CLI de Supabase local (no es un secreto).
const ANON = "sb_publishable_ACJWlzQHlZjBrEguzhhbjA_SeOPJyGn";

async function token(request: APIRequestContext, usuario: string): Promise<string> {
  const r = await request.post(`${API}/auth/v1/token?grant_type=password`, {
    headers: { apikey: ANON },
    data: { email: `${usuario}@gozster.local`, password: PASS_LOCAL },
  });
  expect(r.ok(), `login de ${usuario}`).toBeTruthy();
  return (await r.json()).access_token;
}

async function rpc(request: APIRequestContext, usuario: string, fn: string, body: object) {
  const jwt = await token(request, usuario);
  return request.post(`${API}/rest/v1/rpc/${fn}`, { headers: { apikey: ANON, Authorization: `Bearer ${jwt}` }, data: body });
}

// El trigger private.pago_informado_inmutable impide volver atrás un pago resuelto: para dejar los datos
// como estaban se desactivan los triggers solo en esta sesión de psql (réplica).
function restaurarPago(cobroEstado: string) {
  sql(
    `set session_replication_role=replica; update pagos set estado='PENDIENTE', confirmado_por=null, confirmado_at=null, resuelto_por=null, resuelto_at=null, motivo_rechazo=null where id='${PAGO}'; update cobros set estado='${cobroEstado}' where id='${COBRO}'`,
  );
}

const estadoPago = () => sql(`select estado from pagos where id='${PAGO}'`);
const estadoCobro = () => sql(`select estado from cobros where id='${COBRO}'`);

test.describe.configure({ mode: "serial" });

test.describe("Pago informado → confirmar / rechazar (datos reales)", () => {
  let cobroOriginal = "";
  test.beforeAll(() => {
    cobroOriginal = estadoCobro();
    expect(estadoPago()).toBe("PENDIENTE");
  });
  test.afterAll(() => restaurarPago(cobroOriginal));

  test("el aviso de pago informado aparece en Actividad del head coach de Norte", async ({ page }) => {
    await entrar(page, "laura.norte", /\/studio/);
    await page.goto("/studio");
    await expect(page.getByTestId("actividad-lista")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-tipo="pago_informado"]').first()).toBeVisible();
    await expect(page.getByTestId("actividad-ir-a-cobros").first()).toBeVisible();
  });

  test("el coach (no head) y el head coach de otra org no pueden confirmar", async ({ request }) => {
    const coach = await rpc(request, "coach.norte", "confirmar_pago_informado", { p_pago_id: PAGO, p_arancel_visto: 30000 });
    expect(coach.status()).toBeGreaterThanOrEqual(400);
    const otraOrg = await rpc(request, "laura.sur", "confirmar_pago_informado", { p_pago_id: PAGO, p_arancel_visto: 30000 });
    expect(otraOrg.status()).toBeGreaterThanOrEqual(400);
    expect(estadoPago()).toBe("PENDIENTE");
  });

  test("rechazar: el pago queda rechazado con motivo y la cuota sigue sin pagar", async ({ request }) => {
    const r = await rpc(request, "laura.norte", "rechazar_pago_informado", { p_pago_id: PAGO, p_motivo: "Comprobante ilegible" });
    expect(r.ok(), await r.text()).toBeTruthy();
    expect(estadoPago()).not.toBe("PENDIENTE");
    expect(sql(`select motivo_rechazo from pagos where id='${PAGO}'`)).toBe("Comprobante ilegible");
    expect(estadoCobro()).not.toBe("PAGADO");
    restaurarPago(cobroOriginal);
  });

  test("confirmar: el pago queda CONFIRMADO y la cuota PAGADO", async ({ request }) => {
    const r = await rpc(request, "laura.norte", "confirmar_pago_informado", { p_pago_id: PAGO, p_arancel_visto: 30000 });
    expect(r.ok(), await r.text()).toBeTruthy();
    expect(estadoPago()).toBe("CONFIRMADO");
    expect(estadoCobro()).toBe("PAGADO");
  });
});
