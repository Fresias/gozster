/**
 * ADR-007 T10b (GOZS-1560) — Reapertura de /studio con el SW sirviendo el documento y el Inicio
 * pintado antes de hidratar, sobre `next start` y `tests/e2e/supabase-stub.mjs`.
 *
 * Un observador instalado antes de que llegue el HTML mira `<main>` en cada mutación y en cada
 * cuadro: cuándo quedan visibles el h1 y el nombre de un alumno (ms desde el inicio de la
 * navegación), si alguna vez hubo `aria-busy="true"` o `.animate-pulse` dentro de `<main>`, y cuándo
 * se cargó React (hook de DevTools). Los tiempos se anotan en el reporte (la meta de producto, < 80
 * ms, la mide el dogfood en gozster-dev; acá la máquina es compartida y solo se corta la regresión
 * grosera, igual que GOZS-1554).
 *
 * Escenario 1 (criterios 1 y 2): Prueba A, 6 recargas cada 3–4 s con el documento servido por el SW.
 * Escenario 2 (R-01): al cerrar sesión no queda documento, snapshot ni pintura previa; con otra
 * cuenta no aparece nada de la anterior antes de hidratar.
 * Escenario 3 (GOZS-1580, T10f): guardia de presupuesto de la reapertura (DCL y UI útil) y, desde
 * GOZS-1608, guardia determinista de la salida: recargar desde /studio guarda la pintura una sola vez.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, APP_URL, prepararStudio } from "./helpers/studio-v3";
import { menuCuenta } from "./helpers/vidrio";

interface Medida {
  h1: number | null;
  nombre: number | null;
  ocupado: string[];
  react: number | null;
  nombresVistos: string[];
}

const CACHE_DOCS = "gozs-shell-docs-v2";

async function instalarObservador(page: Page, nombres: string[]): Promise<void> {
  await page.addInitScript((nombresAlumnos: string[]) => {
    const w = window as unknown as { __m: Medida; __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown };
    const m: Medida = { h1: null, nombre: null, ocupado: [], react: null, nombresVistos: [] };
    w.__m = m;
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject() {
        if (m.react === null) m.react = performance.now();
        return 1;
      },
      onCommitFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
    const visible = (el: Element | null) =>
      !!el && (el as HTMLElement).checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions) && el.getBoundingClientRect().height > 0;
    const revisar = (origen: string) => {
      const main = document.querySelector("main");
      if (!main) return;
      const ocupado = main.querySelector('[aria-busy="true"], .animate-pulse');
      if (ocupado && m.ocupado.length < 5) {
        m.ocupado.push(`${origen}@${performance.now().toFixed(0)}: ${ocupado.outerHTML.slice(0, 160)}`);
      }
      if (m.h1 === null && [...main.querySelectorAll("h1")].some(visible)) m.h1 = performance.now();
      const texto = main.innerText ?? "";
      for (const n of nombresAlumnos) {
        if (texto.includes(n) && !m.nombresVistos.includes(n)) m.nombresVistos.push(n);
      }
      if (m.nombre === null && nombresAlumnos.some((n) => texto.includes(n))) m.nombre = performance.now();
    };
    new MutationObserver(() => revisar("mutación")).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-busy", "class"],
    });
    const cuadro = () => {
      revisar("cuadro");
      if (performance.now() < 4_000) requestAnimationFrame(cuadro);
    };
    requestAnimationFrame(cuadro);
  }, nombres);
}

const medida = (page: Page) => page.evaluate(() => (window as unknown as { __m: Medida }).__m);

/** Nombres en el orden del directorio: Inicio muestra los primeros 8. */
const nombresDelDirectorio = (alumnos: { nombre_completo: string | null }[]) =>
  (alumnos.map((a) => a.nombre_completo).filter(Boolean) as string[]).sort((a, b) => a.localeCompare(b, "es"));

/** Registra el SW, deja la página controlada y el documento de /studio y la pintura previa guardados. */
async function abrirConDocumentoGuardado(page: Page, nombres: string[]) {
  await abrirStudio(page, "/studio");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // Esta navegación ya pasa por el SW (guarda el documento) y deja el snapshot y la pintura previa.
  await page.reload();
  await expect(page.getByTestId("alumnos-directory")).toContainText(nombres[0]!);
  await page.waitForLoadState("networkidle");
  await expect
    .poll(() => page.evaluate(async (n) => !!(await (await caches.open(n)).match("/studio")), CACHE_DOCS), {
      timeout: 20_000,
    })
    .toBe(true);
}

test.describe("ADR-007 T10b (GOZS-1560) · reapertura de /studio con SW y pintura previa", () => {
  test("Prueba A: 6 recargas — h1 y alumno antes de hidratar, 0 aria-busy/animate-pulse en main, 1 sync_studio", async ({ page }) => {
    const { alumnos } = await prepararStudio(page, "light");
    const nombres = nombresDelDirectorio(alumnos);
    await instalarObservador(page, nombres);
    await abrirConDocumentoGuardado(page, nombres);

    const supabase: string[] = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.pathname.startsWith("/rest/v1/")) supabase.push(url.pathname.replace("/rest/v1/", ""));
    });

    const notas: string[] = [];
    const cargas: number[] = [];
    for (let i = 1; i <= 6; i++) {
      supabase.length = 0;
      // Navegación del documento: la tiene que responder el SW, no la red.
      const doc = page.waitForResponse((r) => new URL(r.url()).pathname === "/studio" && r.request().isNavigationRequest());
      await page.reload();
      const respuestaDoc = await doc;
      await expect(page.getByTestId("alumnos-directory")).toContainText(nombres[0]!);
      await page.waitForLoadState("networkidle");
      const m = await medida(page);
      const util = Math.max(m.h1 ?? Infinity, m.nombre ?? Infinity);
      cargas.push(util);
      notas.push(
        `carga ${i}: sw=${respuestaDoc.fromServiceWorker()} h1=${m.h1?.toFixed(0)} alumno=${m.nombre?.toFixed(0)} react=${m.react?.toFixed(0)} ocupado=${m.ocupado.length} rpc=[${supabase.join(",")}]`,
      );

      expect(respuestaDoc.fromServiceWorker(), `carga ${i}: el documento no salió del SW`).toBe(true);
      expect(m.ocupado, `carga ${i}: aria-busy/animate-pulse en main`).toEqual([]);
      // Pintado antes de que React se cargue (y por lo tanto antes de hidratar).
      expect(m.h1, `carga ${i}: h1 sin pintar`).not.toBeNull();
      expect(m.nombre, `carga ${i}: alumno sin pintar`).not.toBeNull();
      expect(util, `carga ${i}: la UI útil esperó a React`).toBeLessThan(m.react ?? Infinity);
      // Exactamente 1 sync_studio y antes que cualquier otra lectura a Supabase.
      const syncs = supabase.filter((p) => p === "rpc/sync_studio");
      expect(syncs, notas[i - 1]).toHaveLength(1);
      expect(supabase[0], notas[i - 1]).toBe("rpc/sync_studio");
      // Los bloques del Inicio viajan en sync_studio: sin lecturas aparte.
      for (const suelta of ["v_dolor_activo", "rpc/obtener_kpis_negocio", "rpc/obtener_alumnos_estancados", "clases", "perfiles"]) {
        expect(supabase, notas[i - 1]).not.toContain(suelta);
      }
      await page.waitForTimeout(3_000 + (i % 2) * 1_000); // harness-allow: Prueba A, recargas cada 3–4 s (criterio del issue)
    }
    const ordenadas = [...cargas].sort((a, b) => a - b);
    const mediana = (ordenadas[2]! + ordenadas[3]!) / 2;
    notas.push(`mediana=${mediana.toFixed(0)} ms máx=${ordenadas.at(-1)!.toFixed(0)} ms`);
    test.info().annotations.push({ type: "medida", description: notas.join(" | ") });
    console.log(`[GOZS-1560] ${notas.join("\n")}`);
    // Corte de regresión grosera en máquina compartida (la meta < 80/120/350 ms la decide el dogfood).
    expect(mediana, notas.join(" | ")).toBeLessThan(350);
    // Sin degradación entre las cargas 2 y 6.
    expect(Math.max(...cargas.slice(1)) - Math.min(...cargas.slice(1)), notas.join(" | ")).toBeLessThan(250);
  });

  test("R-01: cerrar sesión purga documento, snapshot y pintura previa; otra cuenta no ve nada de la anterior", async ({ page, context }) => {
    const { alumnos } = await prepararStudio(page, "light");
    const nombres = nombresDelDirectorio(alumnos);
    await instalarObservador(page, nombres);
    await abrirConDocumentoGuardado(page, nombres);
    // Al salir de la página queda la copia del Inicio de esta cuenta.
    await page.reload();
    await expect(page.getByTestId("alumnos-directory")).toContainText(nombres[0]!);
    expect(await page.evaluate(() => window.localStorage.getItem("gozs:studio-prepintado"))).not.toBeNull();

    const menu = page.getByTestId("studio-account-menu").getByRole("button", { name: /Menú de cuenta/i });
    await menu.click();
    await menuCuenta(page).getByRole("menuitem", { name: /Cerrar sesión/i }).click();
    await page.waitForURL("**/login**");
    const restos = await page.evaluate(async () => ({
      prepintado: window.localStorage.getItem("gozs:studio-prepintado"),
      caches: await caches.keys(),
    }));
    expect(restos.prepintado).toBeNull();
    expect(restos.caches.filter((c) => c.startsWith("gozs-shell-docs") || c.startsWith("gozs-studio-snapshot"))).toEqual([]);

    // Entra otra cuenta en el mismo navegador: nada de la anterior antes de hidratar.
    const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const OTRA = "0b0b0b0b-0000-4000-8000-0000000000bb";
    await context.addCookies([
      {
        name: "sb-localhost-auth-token",
        value: `base64-${b64url({
          access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: OTRA, exp: 4102444800, role: "authenticated" })}.sig`,
          refresh_token: "e2e-refresh-otra",
          expires_at: 4102444800,
          expires_in: 3600,
          token_type: "bearer",
          user: { id: OTRA, email: "otra@gozster.test", app_metadata: { rol: "ENTRENADOR" } },
        })}`,
        url: APP_URL,
      },
    ]);
    await page.goto(`${APP_URL}/studio`, { waitUntil: "commit" });
    await page.waitForFunction(() => (window as unknown as { __m: Medida }).__m.react !== null, null, { timeout: 30_000 });
    const m = await medida(page);
    // Lo que se vio antes de que React se cargue no puede traer alumnos de la cuenta anterior.
    expect(m.nombre === null || (m.react !== null && m.nombre > m.react), JSON.stringify(m)).toBe(true);
  });

  /**
   * GOZS-1580 (ADR-007 T10f): presupuesto de la reapertura, candidato 2 de T08d. 17 recargas con el
   * documento del SW y la pintura previa; falla si la mediana de `domContentLoadedEventEnd` pasa de
   * 40 ms o la de UI útil (h1 + una fila de alumno visibles) pasa de 80 ms.
   *
   * La UI útil se mira SOLO en `requestAnimationFrame`. Un MutationObserver que lee
   * `getBoundingClientRect`/`checkVisibility` en cada mutación (como el de la Prueba A) fuerza estilo y
   * layout de la pintura previa en medio del parseo: mete ~15–25 ms dentro del DCL que sin el
   * observador no existen (bisect de T10f), así que el instrumento inflaría lo que mide.
   *
   * GOZS-1608: cada recarga sale de `/studio`, y lo que hace el documento que se va demora al nuevo. Los
   * tiempos dependen de la máquina; la cantidad de guardados al salir, no: tiene que ser exactamente 1.
   */
  test("presupuesto: mediana de DCL ≤ 40 ms y de UI útil ≤ 80 ms en 17 reaperturas, sin esqueletos", async ({ page }) => {
    test.setTimeout(150_000);
    const { alumnos } = await prepararStudio(page, "light");
    const nombres = nombresDelDirectorio(alumnos);
    await page.addInitScript((nombresAlumnos: string[]) => {
      const w = window as unknown as { __p: { util: number | null; ocupado: number } };
      const p = { util: null as number | null, ocupado: 0 };
      w.__p = p;
      // Guardados de la pintura previa: se cuentan en sessionStorage para leerlos desde el documento nuevo.
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (clave: string, valor: string) {
        if (clave === "gozs:studio-prepintado") {
          setItem.call(sessionStorage, "e2e-guardados", String(Number(sessionStorage.getItem("e2e-guardados") ?? 0) + 1));
        }
        return setItem.call(this, clave, valor);
      };
      const cuadro = () => {
        const main = document.querySelector("main");
        if (main) {
          if (main.querySelector('[aria-busy="true"], .animate-pulse')) p.ocupado++;
          if (p.util === null) {
            const h1 = [...main.querySelectorAll("h1")].some((el) => el.getBoundingClientRect().height > 0);
            const fila = [...main.querySelectorAll("tbody tr")].some(
              (tr) => tr.getBoundingClientRect().height > 0 && nombresAlumnos.some((n) => (tr.textContent ?? "").includes(n)),
            );
            if (h1 && fila) p.util = performance.now();
          }
        }
        if (performance.now() < 4_000) requestAnimationFrame(cuadro);
      };
      requestAnimationFrame(cuadro);
    }, nombres);
    await abrirConDocumentoGuardado(page, nombres);

    const supabase: string[] = [];
    let rsc = 0;
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.pathname.startsWith("/rest/v1/")) supabase.push(url.pathname.replace("/rest/v1/", ""));
      if (url.searchParams.has("_rsc")) rsc++;
    });

    const dcl: number[] = [];
    const util: number[] = [];
    const notas: string[] = [];
    for (let i = 1; i <= 17; i++) {
      supabase.length = 0;
      rsc = 0;
      const doc = page.waitForResponse((r) => new URL(r.url()).pathname === "/studio" && r.request().isNavigationRequest());
      await page.evaluate(() => sessionStorage.removeItem("e2e-guardados"));
      await page.reload();
      const respuestaDoc = await doc;
      await expect(page.getByTestId("alumnos-directory")).toContainText(nombres[0]!);
      await page.waitForLoadState("networkidle");
      const m = await page.evaluate(() => ({
        dcl: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).domContentLoadedEventEnd,
        salida: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).unloadEventStart,
        guardados: Number(sessionStorage.getItem("e2e-guardados") ?? 0),
        ...(window as unknown as { __p: { util: number | null; ocupado: number } }).__p,
      }));
      dcl.push(m.dcl);
      util.push(m.util ?? Infinity);
      const nota = `carga ${i}: dcl=${m.dcl.toFixed(1)} util=${m.util?.toFixed(1)} salida=${m.salida.toFixed(1)} guardados=${m.guardados} sw=${respuestaDoc.fromServiceWorker()} ocupado=${m.ocupado} rsc=${rsc} rpc=[${supabase.join(",")}]`;
      notas.push(nota);
      expect(respuestaDoc.fromServiceWorker(), nota).toBe(true);
      expect(m.ocupado, nota).toBe(0);
      expect(m.guardados, nota).toBe(1);
      expect(supabase.filter((p) => p === "rpc/sync_studio"), nota).toHaveLength(1);
      expect(rsc, nota).toBe(0);
    }
    const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const resumen = `mediana DCL=${mediana(dcl).toFixed(1)} ms · mediana UI útil=${mediana(util).toFixed(1)} ms`;
    test.info().annotations.push({ type: "medida", description: `${resumen} | ${notas.join(" | ")}` });
    console.log(`[GOZS-1580] ${resumen}\n${notas.join("\n")}`);
    expect(mediana(dcl), resumen).toBeLessThanOrEqual(40);
    expect(mediana(util), resumen).toBeLessThanOrEqual(80);
  });
});
