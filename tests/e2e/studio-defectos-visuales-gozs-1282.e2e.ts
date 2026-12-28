import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1282 · Defectos visuales menores de Studio (Inicio, Rutinas, Cobros, Ingresos).
 * Cada prueba mide lo que se ve en el navegador: texto recortado, solapes y saltos de línea.
 * Las de escritorio corren en `desktop` (1440); las `@mobile`, en `mobile` (390, táctil).
 */

/** Texto del elemento que no se ve: recortado por su propia caja o por un ancestro con `overflow`. */
async function textoRecortado(el: Locator): Promise<boolean> {
  return el.evaluate((nodo) => {
    if (nodo.scrollWidth > nodo.clientWidth + 1) return true;
    const rango = document.createRange();
    rango.selectNodeContents(nodo);
    const texto = rango.getBoundingClientRect();
    for (let p = nodo.parentElement; p; p = p.parentElement) {
      const estilo = getComputedStyle(p);
      if (estilo.overflowX === "visible" && estilo.overflow === "visible") continue;
      const caja = p.getBoundingClientRect();
      if (texto.left < caja.left - 1 || texto.right > caja.right + 1) return true;
    }
    return false;
  });
}

/** Separadores «·» que quedan al final de una línea (el texto que sigue arranca en la línea de abajo). */
async function separadoresColgando(contenedor: Locator): Promise<string[]> {
  return contenedor.evaluate((raiz) => {
    const colgando: string[] = [];
    for (const tarjeta of Array.from(raiz.children)) {
      const letras: { c: string; top: number; bottom: number }[] = [];
      const recorrido = document.createTreeWalker(tarjeta, NodeFilter.SHOW_TEXT);
      for (let n = recorrido.nextNode(); n; n = recorrido.nextNode()) {
        const padre = n.parentElement;
        if (!padre || padre.closest(".sr-only") || !padre.getClientRects().length) continue;
        const texto = n.textContent ?? "";
        for (let i = 0; i < texto.length; i++) {
          if (!texto[i]!.trim()) continue;
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 1);
          const caja = r.getBoundingClientRect();
          if (caja.width === 0 && caja.height === 0) continue;
          letras.push({ c: texto[i]!, top: caja.top, bottom: caja.bottom });
        }
      }
      letras.forEach((l, i) => {
        if (l.c !== "·") return;
        const siguiente = letras[i + 1];
        if (!siguiente || siguiente.top >= l.bottom - 2) colgando.push((tarjeta.textContent ?? "").trim());
      });
    }
    return colgando;
  });
}

async function abrirInicio(page: Page) {
  await prepararStudio(page, "light");
  await abrirStudio(page, "/studio");
}

test.describe("GOZS-1282 · Studio a 1440", () => {
  test("Inicio: los nombres del directorio se ven enteros", async ({ page }) => {
    await abrirInicio(page);
    const nombres = page.locator("#directorio-alumnos-body .s-persona__nombre");
    await expect(nombres.first()).toBeVisible();
    const cortados: string[] = [];
    for (const nombre of await nombres.all()) {
      if (await textoRecortado(nombre)) cortados.push((await nombre.textContent()) ?? "");
    }
    expect(cortados, "nombres truncados con la columna Rutina sobrada").toEqual([]);
  });

  test("Inicio: los avatares de «Sin entrenar» muestran las iniciales enteras", async ({ page }) => {
    await abrirInicio(page);
    await page.getByTestId("revisar-filtro-sin_entrenar").click();
    // Ya no van apilados: uno por fila de «Para revisar hoy».
    const filas = page.getByTestId("para-revisar-hoy-list").getByTestId("revisar-item-sin-entrenar");
    await expect(filas.first()).toBeVisible();
    const avatares = filas.locator(".s-avatar");
    await expect(avatares).toHaveCount(await filas.count());
    const tapadas = await avatares.evaluateAll((els) =>
      els.flatMap((av) => {
        const rango = document.createRange();
        // El texto, no la caja de `AvatarFallback`, que ocupa todo el círculo.
        rango.selectNodeContents(document.createTreeWalker(av, NodeFilter.SHOW_TEXT).nextNode()!);
        const letras = rango.getBoundingClientRect();
        const caja = av.getBoundingClientRect();
        const nombre = av.parentElement!.querySelector(".s-persona__nombre")!.getBoundingClientRect();
        const entra = letras.left >= caja.left && letras.right <= caja.right && caja.right <= nombre.left;
        return entra ? [] : [`${av.textContent}: ${letras.left.toFixed(1)}–${letras.right.toFixed(1)} en ${caja.left.toFixed(1)}–${caja.right.toFixed(1)}`];
      }),
    );
    expect(tapadas).toEqual([]);
  });

  test("Inicio: la modalidad va escrita, sin letras sueltas ni leyenda", async ({ page }) => {
    await abrirInicio(page);
    const directorio = page.locator("#directorio-alumnos-body");
    for (const modalidad of ["Funcional", "Boxeo", "Rutina online"]) {
      await expect(directorio.getByText(modalidad).first()).toBeVisible();
    }
    await expect(directorio.getByText(/^[FBP]$/)).toHaveCount(0);
    await expect(page.getByTestId("activity-labels-leyenda")).toHaveCount(0);
  });

  test("Rutinas: todas las pestañas de filtro entran sin cortarse", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/rutinas");
    const tira = page.getByTestId("rutinas-sub-tabs");
    await expect(page.getByTestId("tab-archivadas")).toBeVisible();
    const desborde = await tira.evaluate((el) => {
      const cont = el.closest(".s-desplaza") as HTMLElement;
      return cont.scrollWidth - cont.clientWidth;
    });
    expect(desborde, "la fila de filtros se desplaza sin indicio").toBeLessThanOrEqual(1);
    expect(await textoRecortado(page.getByTestId("tab-archivadas"))).toBe(false);
  });

  test("Ingresos: «Detalle» se ve completo y la cabecera sigue el patrón de Studio", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/ingresos");
    const detalle = page.getByTestId("ingresos-detalle");
    await expect(detalle).toBeVisible();
    const celdas = await detalle.locator("thead th, tbody td, tfoot td").all();
    expect(celdas.length).toBeGreaterThan(0);
    for (const celda of celdas) {
      expect(await textoRecortado(celda), (await celda.textContent()) ?? "").toBe(false);
    }
    // Barra superior con el nombre de la sección y una sola miga (ninguna dentro de la página).
    await expect(page.locator("header.s-cab--escritorio .s-cab__titulo")).toHaveText("Cobros");
    await expect(page.locator("main nav[aria-label='Ruta de navegación']")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Cobros" })).toBeVisible();
  });
});

test.describe("GOZS-1282 · Studio a 390 @mobile", () => {
  // GOZS-1746: en el celular el alta vive solo en la pestaña Alumnos; Inicio no la muestra.
  test("Alumnos: «Alta de alumno» se ve y se puede tocar (y no está en Inicio)", async ({ page }) => {
    await abrirInicio(page);
    await expect(page.getByTestId("inicio-movil")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("open-invite-student-btn")).toHaveCount(0);
    await abrirStudio(page, "/studio/alumnos");
    const alta = page.getByTestId("gestion-alta-alumno");
    await expect(alta).toBeVisible();
    await expect(alta).toBeInViewport();
    const caja = (await alta.boundingBox())!;
    expect(caja.height).toBeGreaterThanOrEqual(44);
    await alta.tap();
    await expect(page.getByRole("dialog", { name: "Alta de alumno" })).toBeVisible();
  });

  test("Cobros: ningún separador queda colgando al final de línea", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/cobros");
    const kpis = page.getByTestId("cobros-kpis");
    await expect(kpis.getByTestId("btn-abrir-kpi-anual")).toBeVisible();
    expect(await separadoresColgando(kpis)).toEqual([]);
  });
});
