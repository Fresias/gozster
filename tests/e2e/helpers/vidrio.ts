import { expect, type Locator, type Page } from "@playwright/test";
import { vidrioPedido } from "../e2e-build-guard";

/**
 * Studio corre con el vidrio prendido o apagado (`NEXT_PUBLIC_STUDIO_GLASS`, se decide al compilar) y la suite
 * tiene que pasar en los dos modos. Acá vive lo que cambia de forma: el buscador del encabezado y las pestañas.
 * Cada ayudante apunta a UN control del modo en curso, nunca a «cualquiera de los dos».
 */
export const VIDRIO = vidrioPedido();

/** Campo de búsqueda del encabezado. Con vidrio es el buscador en capas (alumnos y rutinas). */
export function buscadorEncabezado(page: Page): Locator {
  return VIDRIO
    ? page.locator(".s-cab--vidrio .s-cab__busca").getByRole("combobox", { name: "Buscar alumno o rutina", exact: true })
    : page.getByTestId("studio-quick-search-input");
}

/** Resultado del buscador del encabezado: por id sin vidrio; por nombre con vidrio, que no lleva ids en el DOM. */
export function resultadoBuscador(page: Page, alumno: { id: string; nombre: string }): Locator {
  return VIDRIO
    ? page.getByRole("option", { name: alumno.nombre }).first()
    : page.getByTestId(`search-result-${alumno.id}`).first();
}

/** Rol de cada opción de unas pestañas: con vidrio son un grupo de opciones (`radiogroup`). */
export const ROL_PESTANA = VIDRIO ? "radio" : "tab";
/** Rol del contenedor de esas pestañas. */
export const ROL_PESTANAS = VIDRIO ? "radiogroup" : "tablist";
/** Atributo que dice cuál está elegida. */
export const PESTANA_ELEGIDA = VIDRIO ? "aria-checked" : "aria-selected";

/** Pestaña por nombre, dentro de `raiz`. */
export function pestana(raiz: Page | Locator, nombre: string | RegExp): Locator {
  return raiz.getByRole(ROL_PESTANA, { name: nombre });
}

/** Pestaña por `data-testid`: con vidrio lo lleva el rótulo y el estado está en la opción que lo contiene. */
export function pestanaPorTestId(page: Page, testId: string): Locator {
  const marcado = page.getByTestId(testId);
  return VIDRIO ? page.getByRole("radio").filter({ has: marcado }) : marcado;
}

export async function esperarPestanaElegida(opcion: Locator, elegida = true): Promise<void> {
  await expect(opcion).toHaveAttribute(PESTANA_ELEGIDA, String(elegida));
}

/** Elige una opción de un filtro (`StudioSelect`): con vidrio no es un `<select>`, se abre y se toca la opción. */
export async function elegirEnFiltro(page: Page, testId: string, opcion: string): Promise<void> {
  const filtro = page.getByTestId(testId);
  if (!VIDRIO) {
    await filtro.selectOption(opcion);
    return;
  }
  await filtro.getByRole("combobox").click();
  await page.getByRole("option", { name: opcion, exact: true }).click();
  await expect(filtro).toContainText(opcion);
}

/** Menú de cuenta ya abierto. Sin vidrio va en la capa `#s-capas`; con vidrio, junto a su botón (el riel no recorta). */
export function menuCuenta(page: Page): Locator {
  return VIDRIO
    ? page.getByTestId("studio-account-menu").getByRole("menu")
    : page.locator('#s-capas [role="menu"][aria-label="Opciones de cuenta"]');
}

/** Aviso flotante: por id sin vidrio; por su texto con vidrio, que no lleva ids en el DOM. */
export function aviso(page: Page, testId: string, texto: string): Locator {
  return VIDRIO ? page.getByTestId("studio-avisos").getByRole("listitem").filter({ hasText: texto }) : page.getByTestId(testId);
}
