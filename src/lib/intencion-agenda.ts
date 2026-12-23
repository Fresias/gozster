import { claveDia, rangoInicialAgenda } from "@/lib/clases";
import { cargarFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";

/**
 * GOZS-1449 (T-25) · Lo que «pedir en la intención» adelanta de Agenda. Vive aparte para que el store
 * de clases no viaje en el armazón de las secciones que no lo usan: `intencion-studio` lo importa al
 * señalar Agenda.
 *
 * La misma lectura que hace Agenda al abrirse: la sección la encuentra en curso o ya hecha.
 */
export function adelantarAgenda(ahora: number): void {
  const { vista, testAhora, cargarAgenda } = useClasesStore.getState();
  const rango = rangoInicialAgenda(vista, testAhora ? new Date(testAhora) : new Date(ahora));
  if (!rango) return;
  // GOZS-1670: en Mes, la misma lectura sin detalle que hace la sección.
  void (vista === "mes" ? cargarAgenda(rango, { detalle: false }) : cargarAgenda(rango)).catch(() => {});
  // Feriados de los años visibles: Agenda los pide al abrirse y `cargarFeriados` comparte la lectura.
  const anios = new Set([rango.desde, new Date(new Date(rango.hasta).getTime() - 1)].map((d) => Number(claveDia(d).slice(0, 4))));
  for (const anio of anios) void cargarFeriados(anio).catch(() => {});
}
