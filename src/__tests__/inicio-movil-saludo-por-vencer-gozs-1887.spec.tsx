import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";
import { InicioMovilConectado } from "@/components/coach/inicio/inicio-movil-conectado";
import { agruparCuotas } from "@/components/coach/inicio/franja-cuotas";
import { useClasesStore } from "@/store/use-clases-store";
import { esCobroVencido, type CobroItem } from "@/store/use-cobros-store";
import { derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import { CUOTA, estadoDeCobro } from "@/lib/estado-cuota";
import { mapaEstadoCobros, resolverEstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import { claveDia } from "@/lib/hora-gimnasio";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import type { Clase, Perfil } from "@/types/database.types";

/**
 * GOZS-1887 (auditoría GOZS-1882).
 * 1) El saludo de Inicio en el celular («N clases hoy · N pendientes») quedaba en «—»: solo lo informaba el
 *    Inicio de escritorio. Se renderiza el Inicio del celular y se verifica que informa los dos números.
 * 2) Una cuota impaga que vence en 9 días es «Por vencer» en la Ficha, en Cobros y en la franja móvil.
 */
const hoy = new Date();
const hoyIso = claveDia(hoy);
const enNueveDias = claveDia(new Date(hoy.getTime() + 9 * 86_400_000));

function clase(id: string, inicio: string): Clase {
  return { id, inicio, estado: "PROGRAMADA", duracion_minutos: 60, capacidad: 10 } as unknown as Clase;
}

const alumno = (id: string, nombre: string) =>
  ({ id, nombre_completo: nombre, estado_membresia: "ACTIVA", fecha_vencimiento_cuota: null }) as unknown as Perfil;

function props(over: Partial<React.ComponentProps<typeof InicioMovilConectado>> = {}) {
  return {
    kpis: { alumnos_activos: 2, sin_entrenar_7d_ids: [] } as unknown as KpisNegocio,
    isLiveInicio: true,
    isOnline: true,
    activeRole: "ENTRENADOR",
    accesoFinanciero: false,
    veFinanzas: false,
    faltanAlumnos: false,
    conteoInicial: undefined,
    personas: [alumno("a1", "Ana Paz"), alumno("a2", "Beto Gil")],
    esCuotaAlDia: () => false,
    resolverEstadoCuota: () => null,
    sinEntrenarInicio: [],
    alumnosSinPlan: [alumno("a1", "Ana Paz"), alumno("a2", "Beto Gil")],
    molestiasActivas: [],
    cuotasParaRevisar: [],
    cobrosInicio: [],
    navegar: vi.fn(),
    setAssignRoutineTarget: vi.fn(),
    openChatForAlumno: vi.fn(),
    setConteoClasesHoy: vi.fn(),
    setTotalParaRevisar: vi.fn(),
    ...over,
  };
}

describe("GOZS-1887 · saludo de Inicio en el celular", () => {
  beforeEach(() => {
    const mediodia = new Date(hoy);
    mediodia.setHours(12, 0, 0, 0);
    useClasesStore.setState({
      clases: [clase("c1", mediodia.toISOString()), clase("c2", new Date(mediodia.getTime() + 3_600_000).toISOString())],
      clasesHoyCargadas: true,
      cargandoClasesHoy: false,
    });
  });
  afterEach(() => {
    useClasesStore.setState(useClasesStore.getInitialState(), true);
  });

  it("con las tarjetas cargadas informa «clases hoy» y «pendientes» con números, no null («—»)", () => {
    const p = props();
    render(<InicioMovilConectado {...p} />);
    expect(p.setConteoClasesHoy).toHaveBeenLastCalledWith(2);
    // Dos alumnos sin rutina: los mismos que cuenta la lista «Para hoy».
    expect(p.setTotalParaRevisar).toHaveBeenLastCalledWith(2);
  });

  it("mientras carga no inventa «pendientes»: el saludo sigue con «—» hasta tener datos", () => {
    const p = props({ kpis: null });
    render(<InicioMovilConectado {...p} />);
    expect(p.setTotalParaRevisar).not.toHaveBeenCalled();
  });
});

describe("GOZS-1887 · «Por vencer» es el mismo estado en Ficha, Cobros y la franja móvil", () => {
  const cobro = {
    id: "k1",
    alumnoId: "a1",
    alumnoNombre: "Ana Paz",
    estado: "PENDIENTE",
    fechaVencimiento: enNueveDias,
  } as unknown as CobroItem;

  it("GIVEN una cuota impaga que vence en 9 días WHEN se mira cada vista THEN las tres dicen «Por vencer»", () => {
    // Ficha
    expect(derivarEstadoPagoAlumno({ cobroItem: cobro }).etiquetaDetalle).toBe("Por vencer");
    // Cobros
    expect(CUOTA[estadoDeCobro(false, esCobroVencido(cobro, hoyIso))].rotulo).toBe("Por vencer");
    // Franja móvil: con el estado calculado en el cliente desde los cobros…
    const cobros = mapaEstadoCobros([{ alumnoId: "a1", estado: "PENDIENTE", fechaVencimiento: enNueveDias }], hoyIso);
    const ana = { id: "a1", nombre_completo: "Ana Paz", fecha_vencimiento_cuota: enNueveDias, estado_membresia: "ACTIVA" };
    const franjaCliente = agruparCuotas([ana], (a) => resolverEstadoCuotaDirectorio(a as Perfil, cobros, null));
    expect(franjaCliente.por_vencer.map((a) => a.alumnoId)).toEqual(["a1"]);
    expect(franjaCliente.al_dia).toEqual([]);
    // …y con la `cuota` que proyecta la base (`PENDIENTE` para todo cobro impago no vencido).
    expect(agruparCuotas([ana], () => "PENDIENTE").por_vencer.map((a) => a.alumnoId)).toEqual(["a1"]);
  });
});
