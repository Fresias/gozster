import * as React from "react";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Pagos en Coach Studio (auditoría del 24/12/2026). «Registrar pago» de la ficha mostraba la cuota impaga más
 * vieja y cobraba otra (la del mes de `fecha_fin`). Escenario trampa: alta del 24/12 sin pagar, con la vigencia
 * hasta el 24/01: el pago es de la cuota de diciembre, no de la de enero.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

const red = vi.hoisted(() => ({
  registrar: vi.fn(),
  renovar: vi.fn(),
  leerFicha: vi.fn(),
  userId: "33333333-3333-4333-8333-333333333333" as string | null,
}));
vi.mock("@/services/cobros-service", async (orig) => ({ ...(await orig<object>()), registrarPagoReal: red.registrar }));
vi.mock("@/services/contrataciones-service", async (orig) => ({
  ...(await orig<object>()),
  renovarContratacionRpc: red.renovar,
}));
vi.mock("@/services/alumnos-service", async (orig) => ({
  ...(await orig<object>()),
  fetchFichaAlumnoComercialLazy: red.leerFicha,
}));
vi.mock("@/lib/identidad-alumno", async (orig) => ({
  ...(await orig<object>()),
  obtenerIdentidadAlumno: async () => ({ userId: red.userId }),
}));

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { IngresosPanel } from "@/components/coach/ingresos-panel";
import { RegistrarPagoHoja, type RegistrarPagoHojaProps } from "@/components/coach/registrar-pago-hoja";
import { ContratacionPanel } from "@/components/coach/student-detail/contratacion-panel";
import { DialogosCobroFicha } from "@/components/coach/student-detail/dialogos-cobro-ficha";
import { SuscripcionCard } from "@/components/coach/student-detail/suscripcion-card";
import { useFichaFinanzas, type FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { mapearCobrosDataset, useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { Cobro, Contratacion, Pago, Perfil } from "@/types/database.types";

const ALUMNO = "11111111-1111-4111-8111-111111111111";
const FUNCIONAL = "22222222-2222-4222-8222-222222222221";
const BOXEO = "22222222-2222-4222-8222-222222222222";
const CUOTA_DIC = "44444444-4444-4444-8444-444444444412";
const CUOTA_BOXEO = "44444444-4444-4444-8444-444444444422";

const alumno = {
  id: ALUMNO,
  nombre_completo: "Persona Uno",
  email: "uno@test.local",
  telefono: null,
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  fecha_vencimiento_cuota: null,
  created_at: "2026-12-24T10:00:00Z",
  updated_at: "2026-12-24T10:00:00Z",
} as unknown as Perfil;

const contrato = (id: string, extra: Partial<Contratacion> = {}): Contratacion =>
  ({
    id,
    alumno_id: ALUMNO,
    tipo_servicio: "PRESENCIAL",
    estado: "VIGENTE",
    dia_vencimiento: 24,
    fecha_inicio: "2026-12-24",
    fecha_fin: "2027-01-24",
    dias_aviso_previo: 5,
    precio_pactado: 50000,
    plan_membresia_id: null,
    actividad: id === BOXEO ? "BOXEO" : "FUNCIONAL",
    created_at: "2026-12-24T10:00:00Z",
    updated_at: "2026-12-24T10:00:00Z",
    ...extra,
  }) as Contratacion;

const cuota = (extra: Partial<CobroItem> = {}): CobroItem => ({
  id: CUOTA_DIC,
  alumnoId: ALUMNO,
  alumnoNombre: "Persona Uno",
  alumnoEmail: "uno@test.local",
  alumnoTelefono: null,
  contratacionId: FUNCIONAL,
  servicioNombre: "Funcional",
  actividad: "FUNCIONAL",
  monto: 50000,
  montoLista: 50000,
  diaVencimiento: 24,
  fechaVencimiento: "2026-12-24",
  vigenciaHasta: "2027-01-24",
  estado: "PENDIENTE",
  ...extra,
});

/** La misma cuota como fila de la base. */
const fila = (c: CobroItem): Cobro =>
  ({
    id: c.id,
    alumno_id: c.alumnoId,
    contratacion_id: c.contratacionId,
    periodo: `${c.fechaVencimiento.slice(0, 7)}-01`,
    monto: c.monto,
    fecha_vencimiento: c.fechaVencimiento,
    estado: c.estado === "PAGADO" ? "PAGADO" : "PENDIENTE",
    concepto: c.servicioNombre,
    notas: null,
  }) as unknown as Cobro;

const leido = (contrataciones: Contratacion[], cobros: CobroItem[]) => ({
  contrataciones,
  cobros: cobros.map(fila),
  alumnoActividades: [],
  estadosAlumno: undefined,
  completa: true,
});

let finanzas: FichaFinanzas;
function Ficha({ contratacion = null }: { contratacion?: Contratacion | null }) {
  const registrarRenovacion = useCoachStudioStore((s) => s.registrarRenovacionManual);
  finanzas = useFichaFinanzas({
    alumno,
    rutinaActiva: null,
    historialPlanes: [],
    contratacionProp: contratacion,
    onRegistrarRenovacion: registrarRenovacion as never,
    onExtenderExcepcional: undefined,
    puedeVerFinanzas: true,
    isLiveDatabase: true,
    isLiveStudent: true,
    setErrorAccion: () => {},
  });
  return (
    <>
      <SuscripcionCard alumno={alumno} finanzas={finanzas} />
      <ContratacionPanel
        finanzas={finanzas}
        rutinaActiva={null}
        isLiveStudent
        errorAccion={null}
      />
      <DialogosCobroFicha
        alumno={alumno}
        finanzas={finanzas}
        puedeVerFinanzas
      />
    </>
  );
}

const enviar = (form: HTMLElement) => (form as any).__reactProps.onSubmit({ preventDefault: () => {} });
const confirmar = (ui: ReturnType<typeof render>) =>
  act(async () => {
    enviar(ui.getByTestId("sheet-registrar-pago-form"));
    await vi.waitFor(() => expect(finanzas.pago.registrando).toBe(false));
  });

beforeEach(() => {
  red.registrar.mockReset();
  red.renovar.mockReset();
  red.leerFicha.mockReset();
  red.userId = "33333333-3333-4333-8333-333333333333";
  red.registrar.mockImplementation(async (p: { cobroId: string; monto: number }) => {
    const c = useCobrosStore.getState().cobros.find((x) => x.id === p.cobroId)!;
    return { ...fila(c), estado: "PAGADO", monto: p.monto, fecha_vencimiento: "2026-12-24" };
  });
  red.renovar.mockResolvedValue({ fechaFin: "2027-02-24", estado: "VIGENTE" });
  red.leerFicha.mockResolvedValue(null);
  useCobrosStore.setState({ cobros: [], planes: [], pagosHistorial: [], error: null, isLiveMode: true, accionEnCurso: null });
  useCoachStudioStore.setState({
    alumnos: [alumno],
    contrataciones: [contrato(FUNCIONAL)],
    alumnoActividades: [],
    estadosAlumno: null as never,
    isLiveDatabase: true,
  });
});

describe("1 · la ficha paga la cuota que muestra", () => {
  it("TRAMPA · alta del 24/12 sin pagar: paga la cuota de diciembre por su id y no renueva enero", async () => {
    useCobrosStore.setState({ cobros: [cuota()] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    expect(ui.getByTestId("dialog-registrar-pago").textContent).toContain("24 dic 2026");
    await confirmar(ui);
    expect(red.renovar).not.toHaveBeenCalled();
    expect(red.registrar).toHaveBeenCalledTimes(1);
    expect(red.registrar.mock.calls[0]![0]).toMatchObject({ cobroId: CUOTA_DIC, monto: 50000 });
  });

  it("varias actividades: paga la más vieja aunque sea de otra contratación, y sigue sin decir «Al día»", async () => {
    const boxeo = cuota({ id: CUOTA_BOXEO, contratacionId: BOXEO, servicioNombre: "Boxeo", monto: 30000, fechaVencimiento: "2026-11-20" });
    useCoachStudioStore.setState({ contrataciones: [contrato(FUNCIONAL), contrato(BOXEO)] });
    useCobrosStore.setState({ cobros: [cuota(), boxeo] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    const hoja = ui.getByTestId("dialog-registrar-pago").textContent;
    expect(hoja).toContain("Boxeo");
    expect(hoja).toContain("20 nov 2026");
    await confirmar(ui);
    expect(red.registrar.mock.calls[0]![0]).toMatchObject({ cobroId: CUOTA_BOXEO, monto: 30000 });
    expect(finanzas.estadoCuotaFicha).not.toBe("AL_DIA");
    expect(finanzas.estadoPagoInfo.pago).toBe(false);
  });

  it("sin cuotas impagas renueva la contratación y dice qué vencimiento paga", async () => {
    useCobrosStore.setState({ cobros: [cuota({ estado: "PAGADO" })] });
    red.leerFicha.mockResolvedValue(leido([contrato(FUNCIONAL)], [cuota({ estado: "PAGADO" })]));
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    expect(ui.getByTestId("dialog-registrar-pago").textContent).toContain("24 ene 2027");
    await confirmar(ui);
    expect(red.registrar).not.toHaveBeenCalled();
    expect(red.renovar).toHaveBeenCalledTimes(1);
    expect(finanzas.estadoCuotaFicha).toBe("AL_DIA");
  });

  it("TRAMPA · las cuotas no estaban leídas: antes de renovar se releen y, si hay una impaga, no cobra otra", async () => {
    red.leerFicha.mockResolvedValue(leido([contrato(FUNCIONAL)], [cuota()]));
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    await confirmar(ui);
    expect(red.renovar).not.toHaveBeenCalled();
    expect(red.registrar).not.toHaveBeenCalled();
    expect(ui.getByTestId("dialog-registrar-pago").textContent).toContain("24 dic 2026");
    await confirmar(ui);
    expect(red.registrar.mock.calls[0]![0]).toMatchObject({ cobroId: CUOTA_DIC });
  });

  it("TRAMPA · la renovación anterior entró pero se perdió la respuesta: reintentar no cobra otro mes", async () => {
    useCobrosStore.setState({ cobros: [cuota({ estado: "PAGADO" })] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    red.leerFicha.mockResolvedValue(leido([contrato(FUNCIONAL, { fecha_fin: "2027-02-24" })], [cuota({ estado: "PAGADO" })]));
    await confirmar(ui);
    await confirmar(ui);
    expect(red.renovar).not.toHaveBeenCalled();
    expect(finanzas.pago.error).toMatch(/ya/i);
  });

  it("si no se pueden releer las cuotas, no renueva a ciegas", async () => {
    useCobrosStore.setState({ cobros: [cuota({ estado: "PAGADO" })] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    await confirmar(ui);
    expect(red.renovar).not.toHaveBeenCalled();
    expect(finanzas.pago.error).toMatch(/conexión/);
  });

  it("doble envío en el mismo instante: un solo pago", async () => {
    useCobrosStore.setState({ cobros: [cuota()] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    const form = ui.getByTestId("sheet-registrar-pago-form");
    await act(async () => {
      enviar(form);
      enviar(form);
      await vi.waitFor(() => expect(finanzas.pago.registrando).toBe(false));
    });
    expect(red.registrar.mock.calls.length + red.renovar.mock.calls.length).toBe(1);
  });

  it("con la sesión vencida no da por pagada una cuota que no se guardó", async () => {
    red.userId = null;
    useCobrosStore.setState({ cobros: [cuota()] });
    await expect(
      useCobrosStore.getState().registrarPago({ contratacionId: FUNCIONAL, cobroId: CUOTA_DIC, monto: 50000, medioPago: "EFECTIVO" }),
    ).rejects.toThrow();
    expect(useCobrosStore.getState().cobros[0]!.estado).toBe("PENDIENTE");
    expect(useCobrosStore.getState().accionEnCurso).toBeNull();
  });
});

describe("2 y 3 · la hoja: monto al día y mayor a 0", () => {
  const props = (monto: number): RegistrarPagoHojaProps => ({
    open: true,
    onOpenChange: vi.fn(),
    pago: { alumnoNombre: "Persona Uno", concepto: "Funcional", diaVencimiento: 24, monto },
    guardando: false,
    onConfirmar: vi.fn(),
    formatearDinero: String,
    tituloId: "t",
    testIds: { monto: "m", transferencia: "tr", efectivo: "ef", nota: "n", cancelar: "ca", confirmar: "co" },
    "data-testid": "hoja",
  });
  const valor = (ui: ReturnType<typeof render>) => String((ui.getByTestId("m") as HTMLInputElement).value);

  it("si las cuotas cargan con la hoja abierta, el monto se actualiza; lo que escribió el coach no se pisa", () => {
    const ui = render(<RegistrarPagoHoja {...props(0)} />);
    ui.rerender(<RegistrarPagoHoja {...props(50000)} />);
    expect(valor(ui)).toBe("50000");
    fireEvent.change(ui.getByTestId("m"), { target: { value: "42000" } });
    ui.rerender(<RegistrarPagoHoja {...props(60000)} />);
    expect(valor(ui)).toBe("42000");
  });

  it("la ficha no ofrece $0: la base lo rechaza", () => {
    useCobrosStore.setState({ cobros: [cuota({ monto: 0, montoLista: 0 })] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    expect(ui.getByTestId("error-pago-monto").textContent).toBe("El monto debe ser mayor a 0");
    expect(ui.getByTestId("btn-confirmar-pago").hasAttribute("disabled")).toBe(true);
  });

  it("los errores de negocio se muestran con su motivo; los de red, con el aviso de conexión", async () => {
    useCobrosStore.setState({ cobros: [cuota()] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    fireEvent.click(ui.getByTestId("btn-registrar-pago"));
    red.registrar.mockRejectedValueOnce(new Error("El cobro ya está pagado"));
    red.renovar.mockRejectedValueOnce(new Error("El cobro ya está pagado"));
    await confirmar(ui);
    expect(finanzas.pago.error).toBe("El cobro ya está pagado");
    red.registrar.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    red.renovar.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await confirmar(ui);
    expect(finanzas.pago.error).toMatch(/Revisá tu conexión/);
  });

  it("Cobros también muestra el motivo", async () => {
    red.registrar.mockRejectedValueOnce(new Error("El cobro ya está pagado"));
    useCobrosStore.setState({ cobros: [cuota()], cuotasFrescas: true });
    const ui = render(<CobrosPanel initialSheetPagoOpen initialCobroSeleccionado={cuota()} />);
    await act(async () => {
      enviar(ui.getByTestId("sheet-registrar-pago-form"));
      await vi.waitFor(() => expect(ui.getByTestId("registrar-pago-dialog").textContent).toContain("El cobro ya está pagado"));
    });
  });
});

describe("4 · un solo formulario de pago en la ficha", () => {
  it("«Contratación» abre la misma hoja", () => {
    useCobrosStore.setState({ cobros: [cuota()] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    expect(ui.queryByTestId("renovacion-monto")).toBeNull();
    fireEvent.click(ui.getByTestId("renovacion-confirmar"));
    expect(finanzas.pago.abierto).toBe(true);
    expect(red.renovar).not.toHaveBeenCalled();
  });
});

describe("4b · después de pagar", () => {
  it("«Contratación» pasa a la cuota que sigue, no se queda con la ya pagada", async () => {
    useCobrosStore.setState({ cobros: [cuota(), cuota({ id: CUOTA_BOXEO, contratacionId: BOXEO, fechaVencimiento: "2026-11-20" })] });
    const ui = render(<Ficha contratacion={contrato(FUNCIONAL)} />);
    expect(ui.getByTestId("renovacion-manual").textContent).toContain("20 nov 2026");
    fireEvent.click(ui.getByTestId("renovacion-confirmar"));
    await confirmar(ui);
    expect(ui.getByTestId("renovacion-manual").textContent).toContain("24 dic 2026");
  });
});

describe("5 · descuentos sin acciones que no se guardan", () => {
  it("la vista de descuentos no ofrece «Recuperar monto lista»", () => {
    const conDescuento = cuota({ estado: "PAGADO", monto: 40000, montoLista: 50000, descuento: 10000 });
    useCobrosStore.setState({ cobros: [conDescuento] });
    const ui = render(<CobrosPanel initialFiltroEstado="DESCUENTOS" />);
    expect(ui.getByTestId("vista-recuperar-descuentos").textContent).not.toMatch(/recuperar/i);
    expect(ui.queryByTestId("recuperar-monto-btn")).toBeNull();
    expect(useCobrosStore.getState()).not.toHaveProperty("recuperarMontoOriginal");
  });
});

describe("6 · hora del comprobante", () => {
  const pagar = (fechaPago?: string) => {
    useCobrosStore.setState({ cobros: [cuota()] });
    return useCobrosStore.getState().registrarPago({ contratacionId: FUNCIONAL, cobroId: CUOTA_DIC, monto: 50000, medioPago: "EFECTIVO", fechaPago });
  };

  it("de hoy lleva la hora real; de otro día, solo la fecha", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T21:47:00-03:00") });
    try {
      expect((await pagar("2026-12-24")).fechaPago).toBe("2026-12-25T00:47:00.000Z");
      expect((await pagar("2026-12-20")).fechaPago).toBe("2026-12-20");
    } finally {
      vi.useRealTimers();
    }
  });

  it("el recibo de otro día no inventa una hora", async () => {
    useCobrosStore.setState({ cobros: [cuota()], cuotasFrescas: true });
    const ui = render(<CobrosPanel initialSheetPagoOpen initialCobroSeleccionado={cuota()} />);
    fireEvent.change(ui.getByTestId("input-pago-fecha"), { target: { value: "2026-12-20" } });
    await act(async () => {
      enviar(ui.getByTestId("sheet-registrar-pago-form"));
      await vi.waitFor(() => expect(useCobrosStore.getState().comprobanteActivo).not.toBeNull());
    });
    const recibo = ui.getByTestId("comprobante-dialog").textContent;
    expect(recibo).toContain("Fecha:20 dic 2026");
    expect(recibo).not.toMatch(/20 dic 2026, \d/);
  });

  it("releer las cuotas del alumno no borra el recibo del pago recién cargado", async () => {
    await pagar();
    useCobrosStore.getState().fusionarCobrosAlumno({
      alumnoId: ALUMNO,
      cobros: [fila(cuota({ estado: "PAGADO" }))],
      contrataciones: [contrato(FUNCIONAL)],
    });
    expect(useCobrosStore.getState().obtenerComprobante(FUNCIONAL)?.monto).toBe(50000);
  });
});

describe("7 · «Registrar pago» pide el mismo permiso que ver montos", () => {
  const auxiliar = { currentUserId: "33333333-3333-4333-8333-333333333333", userRole: "ENTRENADOR" };

  it("Cuotas", () => {
    expect(renderToStaticMarkup(<CobrosPanel {...auxiliar} accesoFinanciero={false} />)).not.toContain("btn-registrar-pago-cabecera");
    // GOZS-1768: con acceso financiero el auxiliar ve montos en solo lectura; registrar pagos es del head coach.
    expect(renderToStaticMarkup(<CobrosPanel {...auxiliar} accesoFinanciero />)).not.toContain("btn-registrar-pago-cabecera");
    expect(renderToStaticMarkup(<CobrosPanel {...auxiliar} userRole="ADMIN" accesoFinanciero />)).toContain("btn-registrar-pago-cabecera");
  });

  it("Ingresos", () => {
    const detalle = { ingresos: null, pagosDeLaSesion: [], cuotas: [], fallo: false, onReintentar: () => {}, esActivo: () => true };
    const ver = (rol: string, acceso: boolean) =>
      renderToStaticMarkup(
        <IngresosPanel
          kpis={{ ...crearKpisNegocioVacios(rol), cobrado: acceso ? 0 : null }}
          detalle={detalle as never}
          onRegistrarPago={() => {}}
        />,
      );
    expect(ver("ENTRENADOR", false)).not.toContain("Registrar pago");
    expect(ver("ADMIN", true)).toContain("Registrar pago");
  });
});

describe("8 · «Próximo vencimiento» del recibo", () => {
  const CUOTA_ENE = "44444444-4444-4444-8444-444444444401";
  const pagar = (cobroId = CUOTA_DIC) =>
    useCobrosStore.getState().registrarPago({ contratacionId: FUNCIONAL, cobroId, monto: 50000, medioPago: "EFECTIVO" });

  it("cuota del alta: el siguiente es la vigencia, no la cuota que se acaba de pagar", async () => {
    useCobrosStore.setState({ cobros: [cuota()] });
    expect((await pagar()).proximoVencimiento).toBe("2027-01-24");
    expect(useCobrosStore.getState().obtenerComprobante(CUOTA_DIC)?.proximoVencimiento).toBe("2027-01-24");
  });

  it("si ya hay otra cuota sin pagar, el siguiente es esa", async () => {
    useCobrosStore.setState({ cobros: [cuota({ vigenciaHasta: "2027-02-24" }), cuota({ id: CUOTA_ENE, fechaVencimiento: "2027-01-24", vigenciaHasta: "2027-02-24" })] });
    expect((await pagar()).proximoVencimiento).toBe("2027-01-24");
  });

  it("TRAMPA · plan trimestral: la vigencia corre tres meses, como en la base", async () => {
    red.registrar.mockImplementation(async () => ({ ...fila(cuota()), estado: "PAGADO" }));
    useCobrosStore.setState({
      planes: [{ id: "plan-3", nombre: "Trimestral", precio: 1, duracion_meses: 3 } as never],
      cobros: [cuota({ planId: "plan-3", vigenciaHasta: "2026-12-24" })],
    });
    expect((await pagar()).proximoVencimiento).toBe("2027-03-24");
    expect(useCobrosStore.getState().cobros[0]!.vigenciaHasta).toBe("2027-03-24");
  });

  it("si no se conoce, no se muestra", async () => {
    useCobrosStore.setState({ cobros: [cuota({ vigenciaHasta: undefined })], cuotasFrescas: true });
    const ui = render(<CobrosPanel initialSheetPagoOpen initialCobroSeleccionado={cuota({ vigenciaHasta: undefined })} />);
    await act(async () => {
      enviar(ui.getByTestId("sheet-registrar-pago-form"));
      await vi.waitFor(() => expect(useCobrosStore.getState().comprobanteActivo).not.toBeNull());
    });
    expect(ui.getByTestId("comprobante-dialog").textContent).toContain("Total abonado");
    expect(ui.getByTestId("comprobante-dialog").textContent).not.toContain("Próximo vencimiento");
  });
});

describe("9 · cada cuota pagada muestra su propio pago", () => {
  const ENE = "44444444-4444-4444-8444-444444444401";
  const pago = (id: string, cobro_id: string | null, monto: number, dia: string): Pago =>
    ({ id, cobro_id, contratacion_id: FUNCIONAL, alumno_id: ALUMNO, monto, monto_lista: monto, monto_cobrado: monto, medio_pago: "EFECTIVO", estado: "CONFIRMADO", confirmado_at: `${dia}T15:00:00Z`, created_at: `${dia}T15:00:00Z`, nota: null }) as unknown as Pago;
  const mapear = (pagos: Pago[], cobros = [cuota({ estado: "PAGADO" }), cuota({ id: ENE, estado: "PAGADO", monto: 60000, fechaVencimiento: "2027-01-24" })]) =>
    Object.fromEntries(
      mapearCobrosDataset({ cobros: cobros.map(fila), contrataciones: [contrato(FUNCIONAL)], planesMembresia: [], alumnoActividades: [], pagos }).cobros.map((c) => [c.id, c.ultimoPago?.id]),
    );

  it("por cobro_id, no el último de la contratación", () => {
    expect(mapear([pago("p-ene", ENE, 60000, "2027-01-20"), pago("p-dic", CUOTA_DIC, 50000, "2026-12-24")])).toEqual({ [CUOTA_DIC]: "p-dic", [ENE]: "p-ene" });
  });

  it("TRAMPA · el pago de otra cuota no se le asigna a la que no tiene el suyo", () => {
    expect(mapear([pago("p-ene", ENE, 60000, "2027-01-20")])).toEqual({ [CUOTA_DIC]: undefined, [ENE]: "p-ene" });
  });

  it("un pago viejo sin cobro_id se usa solo si no hay duda", () => {
    const viejo = pago("viejo", null, 50000, "2026-12-24");
    expect(mapear([viejo, pago("p-ene", ENE, 60000, "2027-01-20")])).toEqual({ [CUOTA_DIC]: "viejo", [ENE]: "p-ene" });
    // Dos cuotas del mismo monto sin pago propio: no se adivina.
    const iguales = [cuota({ estado: "PAGADO" }), cuota({ id: ENE, estado: "PAGADO", fechaVencimiento: "2027-01-24" })];
    expect(mapear([viejo], iguales)).toEqual({ [CUOTA_DIC]: undefined, [ENE]: undefined });
  });

  it("el recibo se abre por cuota, y sin detalle la tabla lo dice", () => {
    const { cobros } = mapearCobrosDataset({
      cobros: [cuota({ estado: "PAGADO" }), cuota({ id: ENE, estado: "PAGADO", monto: 60000, fechaVencimiento: "2027-01-24" })].map(fila),
      contrataciones: [contrato(FUNCIONAL)],
      planesMembresia: [],
      alumnoActividades: [],
      pagos: [pago("p-ene", ENE, 60000, "2027-01-20"), pago("p-dic", CUOTA_DIC, 50000, "2026-12-24")],
    });
    useCobrosStore.setState({ cobros });
    expect(useCobrosStore.getState().obtenerComprobante(ENE)?.monto).toBe(60000);
    expect(useCobrosStore.getState().obtenerComprobante(CUOTA_DIC)?.monto).toBe(50000);
    useCobrosStore.setState({ cobros: [cuota({ estado: "PAGADO" })], cuotasFrescas: true });
    expect(render(<CobrosPanel />).getByTestId("cobros-table").textContent).toContain("Sin detalle");
  });
});

describe("9b · una cuota ya generada no cambia cuando sube el arancel", () => {
  const una = (extra: Partial<CobroItem>, pactado: number) =>
    mapearCobrosDataset({
      cobros: [fila(cuota(extra))],
      contrataciones: [contrato(FUNCIONAL, { precio_pactado: pactado })],
      planesMembresia: [],
      alumnoActividades: [],
      pagos: [],
    }).cobros[0]!;

  it("TRAMPA · pendiente a $50.000 con arancel nuevo de $55.000: no es un descuento", () => {
    expect(una({ monto: 50000 }, 55000)).toMatchObject({ monto: 50000, montoLista: 50000, descuento: undefined });
  });
});

describe("10 · textos que dicen lo que pasa", () => {
  it("sin permiso de montos, Cobros dice que falta permiso y no «Todos 0»", () => {
    const html = renderToStaticMarkup(
      <CobrosPanel currentUserId="33333333-3333-4333-8333-333333333333" userRole="ENTRENADOR" accesoFinanciero={false} />,
    );
    expect(html).toContain("Sin permiso para ver las cuotas");
    expect(html).not.toContain("No se encontraron cobros");
    expect(html).not.toContain("filtro-todos-btn");
  });

  it("el aviso general de precios no promete cambiar cuotas", () => {
    expect(renderToStaticMarkup(<CobrosPanel />)).not.toContain("cuotas generadas");
  });
});
