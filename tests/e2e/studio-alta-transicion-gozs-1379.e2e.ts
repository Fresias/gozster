import { expect, test, type Page, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1379 (F3 de GOZS-1298, filas 18 y 19) · Alta de alumno: formulario → resultado.
 *
 * Se mide en el navegador, cuadro a cuadro mientras dura la transición: los tipos activos con
 * `:active-view-transition-type()` y cada animación de `::view-transition-*` con getAnimations() (duración,
 * retardo, curva real y alto de la caja). Los valores esperados son los de la ficha 14 de `anexo/ANIMACIONES.md`,
 * sin escalar (D2): la caja cambia de alto 500 ms con «Entra», lo viejo se funde 150 ms y lo nuevo 250 ms desde los 150.
 *
 * WebKit (`@webkit`, GOZS-1385): Studio no anima (lib/transicion-soporte.ts), así que ahí se prueba que el alta llega
 * al resultado sin ninguna transición de vista. Los tiempos de la ficha 14 se miden solo en Chromium.
 */

// GOZS-1385: con el service worker de la PWA controlando la página, WebKit no le pasa los fetch a `page.route` y la
// Edge Function interceptada nunca responde (el stub devuelve `{}` y el alta muestra «no recibimos las credenciales»).
test.use({ serviceWorkers: "block" });

const ENTRA = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const EMAIL_ALTA = "alta.transicion@example.test";
const TIPOS = ["alta-ok", "ficha-entra", "ficha-sale", "revela", "adelante", "atras", "segmentado"];

interface Pieza {
  pseudo: string;
  nombre: string;
  duracion: number;
  retardo: number;
  easing: string;
  altos: string[];
}

interface Medida {
  tipos: string[];
  piezas: Pieza[];
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

/** La Edge Function del alta, interceptada: devuelve un alumno que ya está en la lista del stub. */
async function interceptarAlta(page: Page, alumnoId: string): Promise<void> {
  await page.route("**/functions/v1/alta-alumno-directa", (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({
      status: 201,
      headers: { ...CORS, "content-type": "application/json" },
      body: JSON.stringify({
        alumno_id: alumnoId,
        email: EMAIL_ALTA,
        password_temporal: "Temporal-1379",
        email_enviado: false,
        mensaje: "Alumno creado.",
      }),
    });
  });
}

/** Muestrea hasta que la transición que arrancó termina (o hasta `ventanaMs` si no arranca ninguna). */
async function empezarMuestreo(page: Page, ventanaMs = 15_000): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposPosibles }) => {
      const w = window as unknown as { __vt1379?: { tipos: string[]; piezas: unknown[]; fin: boolean } };
      const medida = { tipos: [] as string[], piezas: [] as unknown[], fin: false };
      w.__vt1379 = medida;
      const tipos = new Set<string>();
      const piezas = new Map<string, unknown>();
      const fin = performance.now() + ventana;
      let vista = false;
      const cuadro = () => {
        let activa = false;
        for (const t of tiposPosibles) {
          try {
            if (document.documentElement.matches(`:active-view-transition-type(${t})`)) {
              tipos.add(t);
              activa = true;
            }
          } catch {
            /* sin soporte del selector: queda vacío y la aserción lo muestra */
          }
        }
        for (const a of document.getAnimations()) {
          const e = a.effect as KeyframeEffect | null;
          const pseudo = e?.pseudoElement ?? "";
          if (!pseudo.startsWith("::view-transition")) continue;
          const nombre = (a as CSSAnimation).animationName ?? "";
          const clave = `${pseudo}|${nombre}`;
          if (piezas.has(clave)) continue;
          const t = e!.getComputedTiming();
          const cuadros = e!.getKeyframes();
          piezas.set(clave, {
            pseudo,
            nombre,
            duracion: Number(t.duration),
            retardo: Number(t.delay),
            easing: String(cuadros[0]?.easing ?? "linear"),
            altos: cuadros.map((k) => String((k as Record<string, unknown>).height ?? "")),
          });
        }
        if (activa) vista = true;
        const terminada = vista && !activa;
        if (!terminada && performance.now() < fin) {
          requestAnimationFrame(cuadro);
        } else {
          medida.tipos = [...tipos];
          medida.piezas = [...piezas.values()];
          medida.fin = true;
        }
      };
      requestAnimationFrame(cuadro);
    },
    { ventana: ventanaMs, tiposPosibles: TIPOS },
  );
}

async function medir(page: Page, accion: () => Promise<void>): Promise<Medida> {
  await empezarMuestreo(page);
  await accion();
  await page.waitForFunction(() => (window as unknown as { __vt1379?: { fin: boolean } }).__vt1379?.fin === true, null, {
    timeout: 30_000,
  });
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1379: Medida }).__vt1379;
    return { tipos: m.tipos, piezas: m.piezas };
  });
}

function una(m: Medida, pseudo: string): Pieza {
  const p = m.piezas.find((x) => x.pseudo === pseudo);
  expect(p, `falta ${pseudo} en ${JSON.stringify(m.piezas.map((x) => `${x.pseudo}|${x.nombre}`))}`).toBeDefined();
  return p!;
}

/** Piezas que duran o esperan algo. */
function conTiempo(m: Medida): Pieza[] {
  return m.piezas.filter((p) => p.duracion > 0 || p.retardo > 0);
}

/** Abre Studio con el directorio cargado, el diálogo de alta abierto y el formulario completo. */
async function abrirAltaCompleta(page: Page): Promise<string> {
  const { ids } = await prepararStudio(page, "light");
  await interceptarAlta(page, ids.ceciliaId);
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("open-invite-student-btn").click();
  await expect(page.getByTestId("alta-alumno-dialog")).toBeVisible();
  await page.getByTestId("alta-email").fill(EMAIL_ALTA);
  await page.getByTestId("alta-monto-suscripcion").fill("15000");
  // El diálogo terminó de entrar (CSS, fuera de la transición de vista).
  await expect.poll(() => page.getByTestId("alta-alumno-dialog").evaluate((el) => el.getAnimations().length)).toBe(0);
  return ids.ceciliaId;
}

test.describe("GOZS-1379 · Alta: formulario → resultado", () => {
  test("@webkit ficha 14 (trampa): el resultado llega en una Transition `alta-ok`; la caja cambia de alto 500 ms con «Entra», lo viejo sale 150 ms y lo nuevo entra 250 ms desde los 150 ms", async ({ page, browserName }) => {
    await abrirAltaCompleta(page);

    const m = await medir(page, () => page.getByTestId("invite-student-submit").click());
    await expect(page.getByTestId("alta-alumno-success")).toBeVisible();

    if (browserName === "webkit") {
      // Sin transición de vista: el resultado aparece igual y no corre ninguna pieza `::view-transition-*`.
      expect(m.tipos).toEqual([]);
      expect(m.piezas).toEqual([]);
      return;
    }
    expect(m.tipos, "el paso a resultado (después de los await) tiene que ir en startTransition con su tipo").toEqual(["alta-ok"]);
    const grupo = una(m, "::view-transition-group(s-vt-caja)");
    expect([grupo.duracion, grupo.retardo, grupo.easing]).toEqual([500, 0, ENTRA]);
    expect(grupo.altos.length, "el grupo anima el alto de la caja").toBeGreaterThan(1);
    expect(grupo.altos[0], "la caja del formulario y la del resultado no miden lo mismo").not.toBe(grupo.altos[grupo.altos.length - 1]);
    const sale = una(m, "::view-transition-old(s-vt-caja)");
    expect([sale.nombre, sale.duracion, sale.retardo, sale.easing]).toEqual(["s-vt-funde-sale", 150, 0, "linear"]);
    const entra = una(m, "::view-transition-new(s-vt-caja)");
    expect([entra.nombre, entra.duracion, entra.retardo, entra.easing]).toEqual(["s-vt-funde-entra", 250, 150, "linear"]);

    // El marco de la caja (borde y fondo) cambia de alto igual que el contenido y no se funde: queda opaco.
    const marco = una(m, "::view-transition-group(s-vt-caja-marco)");
    expect([marco.duracion, marco.retardo, marco.easing]).toEqual([500, 0, ENTRA]);
    expect(marco.altos[0]).not.toBe(marco.altos[marco.altos.length - 1]);
    expect(m.piezas.filter((p) => /^::view-transition-(old|new)\(s-vt-caja-marco\)$/.test(p.pseudo) && p.duracion > 0)).toEqual([]);

    // Punto 2: con el diálogo abierto, ningún otro grupo con nombre (encabezado, límite de la página) se pinta por
    // encima del velo. `root` es el documento entero, velo incluido, y queda debajo de todos los grupos.
    const grupos = [...new Set(m.piezas.filter((p) => p.pseudo.startsWith("::view-transition-group(")).map((p) => p.pseudo))];
    expect(grupos.filter((g) => g !== "::view-transition-group(root)").sort()).toEqual([
      "::view-transition-group(s-vt-caja)",
      "::view-transition-group(s-vt-caja-marco)",
    ]);
    expect(conTiempo(m).every((p) => /\(s-vt-caja(-marco)?\)$/.test(p.pseudo)), JSON.stringify(conTiempo(m))).toBe(true);
  });

  // En el iPhone el directorio no es una tabla (`tr`): la fila nueva se prueba en Safari de escritorio.
  test("@safari-escritorio fila 19 (M11): al cerrar con «Listo», la fila del alumno dado de alta entra con `[data-nuevo]` y la animación de M11", async ({ page }) => {
    const alumnoId = await abrirAltaCompleta(page);
    await page.getByTestId("invite-student-submit").click();
    await expect(page.getByTestId("alta-alumno-success")).toBeVisible();
    // Mientras el diálogo está abierto la fila no se marca: quedaría tapada por el velo.
    await expect(page.locator('#directorio-alumnos-body [data-nuevo="true"]')).toHaveCount(0);

    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await expect(page.getByTestId("alta-alumno-dialog")).toBeHidden();
    const nueva = page.locator('#directorio-alumnos-body tr[data-nuevo="true"]');
    await expect(nueva).toHaveCount(1);
    await expect(nueva).toContainText("Cecilia");
    expect(await nueva.evaluate((el) => getComputedStyle(el).animationName)).toContain("s-item-entra");
    expect(alumnoId).toBeTruthy();
  });

  test("@webkit con reducir movimiento la transición `alta-ok` se dispara pero no hay ninguna animación de `::view-transition-*`", async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrirAltaCompleta(page);

    const m = await medir(page, () => page.getByTestId("invite-student-submit").click());
    await expect(page.getByTestId("alta-alumno-success")).toBeVisible();
    // En WebKit no hay transición de vista (lib/transicion-soporte.ts).
    expect(m.tipos).toEqual(browserName === "webkit" ? [] : ["alta-ok"]);
    expect(conTiempo(m)).toEqual([]);
  });
});
