/**
 * Formatos únicos de Coach Studio para cifras y nombres. Las fechas viven en `fechas-ar.ts` y la hora en
 * `hora-gimnasio.ts`. Ninguna pantalla de Studio arma su propio `Intl` ni usa `toLocale*`: lo traba el
 * contrato de texto (`studio-v3-texto.spec.ts`).
 */
const ENTERO = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const HASTA_1 = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const HASTA_2 = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const FIJO_2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** «$25.000»: sin espacio ni decimales. Los negativos llevan el signo adelante («-$3.000»). */
export function formatearDinero(monto: number): string {
  const entero = Math.round(monto);
  return entero < 0 ? `-$${ENTERO.format(-entero)}` : `$${ENTERO.format(entero)}`;
}

/** «80,4 %»: coma decimal, espacio y hasta un decimal. Recibe el porcentaje ya calculado (80.4, no 0.804). */
export function formatearPorcentaje(valor: number, decimales: 0 | 1 = 1): string {
  return `${(decimales === 0 ? ENTERO : HASTA_1).format(valor)} %`;
}

/** «1.250» o «82,5»: hasta `decimales` cifras después de la coma. */
export function formatearNumero(valor: number, decimales: 0 | 1 | 2 = 2): string {
  return (decimales === 0 ? ENTERO : decimales === 1 ? HASTA_1 : HASTA_2).format(valor);
}

/** «1,50»: siempre dos decimales, para comparar en columna. */
export function formatearRatio(valor: number): string {
  return FIJO_2.format(valor);
}

/** Primera letra en mayúscula; el resto queda igual. */
export function capitalizar(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Iniciales de una persona: «Abril Figueroa» → «AF»; con un solo nombre, una letra. */
export function iniciales(nombre: string | null | undefined): string {
  return (nombre ?? "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((parte) => (Array.from(parte)[0] ?? "").toUpperCase())
    .join("");
}
