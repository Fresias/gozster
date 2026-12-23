import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvisosStudio, useAvisoPasajero } from "@/components/coach/avisos-studio";
import { ConfirmarDescarte, ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { RegistrarPagoHoja, type RegistrarPagoHojaProps } from "@/components/coach/registrar-pago-hoja";
import { Dialog, DialogContent, DialogForm, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetForm, SheetTitle } from "@/components/ui/sheet";
import { removeToast, toastStore } from "@/components/ui/toast";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const COACH = path.resolve(__dirname, "../components/coach");

function archivos(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = path.join(dir, e.name);
    return e.isDirectory() ? archivos(ruta) : e.name.endsWith(".tsx") ? [ruta] : [];
  });
}

/** El renderizador de pruebas no emite `submit`: se llama al manejador del formulario. */
function enviarForm(form: HTMLElement) {
  return (form as any).__reactProps.onSubmit({ preventDefault: () => {} });
}

describe("Etapa 4 · ventanas del sistema", () => {
  it.each([
    ["Dialog", Dialog, DialogContent, DialogTitle],
    ["Sheet", Sheet, SheetContent, SheetTitle],
  ] as const)("%s toma su nombre accesible del título, sin pasarlo a mano", (_n, Raiz, Contenido, Titulo) => {
    const html = renderToStaticMarkup(
      <Raiz open>
        <Contenido>
          <Titulo>Editar clase</Titulo>
        </Contenido>
      </Raiz>,
    );
    const id = html.match(/<dialog[^>]*aria-labelledby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<h2 id="${id}"`);
  });

  it.each([
    ["Dialog", Dialog, DialogContent, DialogForm],
    ["Sheet", Sheet, SheetContent, SheetForm],
  ] as const)("%s ocupado no se cierra ni envía de nuevo el formulario", (_n, Raiz, Contenido, Formulario) => {
    const cerrar = vi.fn();
    const enviar = vi.fn();
    const ventana = (busy: boolean) => (
      <Raiz open onOpenChange={cerrar} busy={busy}>
        <Contenido closeTestId="x">
          <Formulario onSubmit={enviar} data-testid="form">
            <input />
          </Formulario>
        </Contenido>
      </Raiz>
    );
    const r = render(ventana(true));
    expect(r.getByTestId("x").hasAttribute("disabled")).toBe(true);
    enviarForm(r.getByTestId("form"));
    expect(enviar).not.toHaveBeenCalled();
    expect(cerrar).not.toHaveBeenCalled();

    const libre = render(ventana(false));
    enviarForm(libre.getByTestId("form"));
    fireEvent.click(libre.getByTestId("x"));
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(cerrar).toHaveBeenCalledWith(false);
  });

  it("no queda ninguna ventana armada a mano en Studio", () => {
    for (const f of archivos(COACH)) {
      const lineas = fs.readFileSync(f, "utf8").split("\n");
      const codigo = lineas.filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
      expect(codigo, f).not.toMatch(/<dialog\s/);
      expect(codigo, f).not.toMatch(/<form[^>]*className="contents"/);
      expect(codigo, f).not.toContain("useVolverFoco(");
    }
  });
});

describe("Etapa 4 · confirmaciones", () => {
  const base = { open: true, onOpenChange: vi.fn(), title: "¿Eliminar?", confirmLabel: "Eliminar plan", onConfirm: vi.fn() };

  it("conserva los data-testid propios y muestra el error sin cerrarse", () => {
    const html = renderToStaticMarkup(
      <ConfirmacionStudio
        {...base}
        error="No pudimos eliminar el plan."
        testIds={{ cancel: "c", confirm: "ok", error: "e" }}
        data-testid="d"
      />,
    );
    for (const id of ["c", "ok", "e", "d"]) expect(html).toContain(`data-testid="${id}"`);
    expect(html).not.toContain('data-testid="d-confirmar"');
    expect(html).toContain("No pudimos eliminar el plan.");
  });

  it("guardando muestra el verbo en curso, y bloqueada no deja confirmar", () => {
    expect(renderToStaticMarkup(<ConfirmacionStudio {...base} busy busyLabel="Eliminando…" />)).toContain("Eliminando…");
    const r = render(<ConfirmacionStudio {...base} confirmDisabled data-testid="d" />);
    expect(r.getByTestId("d-confirmar").hasAttribute("disabled")).toBe(true);
    expect(r.getByTestId("d-cancelar").hasAttribute("disabled")).toBe(false);
  });

  it("descartar: la misma pregunta, con «Seguir editando» y «Descartar cambios»", () => {
    const seguir = vi.fn();
    const descartar = vi.fn();
    const r = render(<ConfirmarDescarte open onSeguir={seguir} onDescartar={descartar} data-testid="q" />);
    fireEvent.click(r.getByTestId("q-cancelar"));
    expect(seguir).toHaveBeenCalledTimes(1);
    expect(descartar).not.toHaveBeenCalled();
    fireEvent.click(r.getByTestId("q-confirmar"));
    expect(descartar).toHaveBeenCalledTimes(1);
  });
});

describe("Etapa 4 · un solo «Registrar pago»", () => {
  const props = (extra: Partial<RegistrarPagoHojaProps> = {}): RegistrarPagoHojaProps => ({
    open: true,
    onOpenChange: vi.fn(),
    pago: { alumnoNombre: "Persona Uno", concepto: "Funcional", diaVencimiento: 10, monto: 25000, montoLista: 30000 },
    guardando: false,
    onConfirmar: vi.fn(),
    formatearDinero: (m) => `$${m.toLocaleString("es-AR")}`,
    tituloId: "t",
    testIds: { monto: "m", transferencia: "tr", efectivo: "ef", nota: "n", cancelar: "ca", confirmar: "co" },
    "data-testid": "hoja",
    ...extra,
  });

  it("manda monto y medio, y avisa el descuento contra el precio de lista", () => {
    const onConfirmar = vi.fn();
    const r = render(<RegistrarPagoHoja {...props({ onConfirmar })} />);
    expect(r.getByTestId("aviso-descuento-detectado").textContent).toContain("$5.000");
    enviarForm(r.getByTestId("sheet-registrar-pago-form"));
    expect(onConfirmar).toHaveBeenCalledWith(expect.objectContaining({ monto: 25000, medio: "TRANSFERENCIA" }));
  });

  it("solo ofrece fecha y nota donde se guardan", () => {
    const sin = renderToStaticMarkup(<RegistrarPagoHoja {...props()} />);
    expect(sin).not.toContain('data-testid="input-pago-fecha"');
    expect(sin).not.toContain('data-testid="n"');
    const con = renderToStaticMarkup(<RegistrarPagoHoja {...props({ conFecha: true, conNota: true })} />);
    expect(con).toContain('data-testid="input-pago-fecha"');
    expect(con).toContain('data-testid="n"');
  });

  it("la fecha de cobro puede ser de otro día, pero no futura", () => {
    const onConfirmar = vi.fn();
    const r = render(<RegistrarPagoHoja {...props({ conFecha: true, onConfirmar })} />);
    const fecha = r.getByTestId("input-pago-fecha") as HTMLInputElement;
    const cambiar = (valor: string) => fireEvent.change(fecha, { target: { value: valor } });
    cambiar("2999-01-01");
    expect(r.getByTestId("error-pago-fecha").textContent).toContain("no puede ser futura");
    enviarForm(r.getByTestId("sheet-registrar-pago-form"));
    expect(onConfirmar).not.toHaveBeenCalled();
    cambiar("2026-01-15");
    enviarForm(r.getByTestId("sheet-registrar-pago-form"));
    expect(onConfirmar).toHaveBeenCalledWith(expect.objectContaining({ fecha: "2026-01-15" }));
  });

  it("$0 vale en la ficha (cuota bonificada) y no en Cobros", () => {
    const pago = { ...props().pago!, monto: 0, montoLista: undefined };
    const cobros = renderToStaticMarkup(<RegistrarPagoHoja {...props({ pago })} />);
    expect(cobros).toContain('data-testid="error-pago-monto"');
    const ficha = renderToStaticMarkup(<RegistrarPagoHoja {...props({ pago, permiteCero: true })} />);
    expect(ficha).not.toContain('data-testid="error-pago-monto"');
  });
});

describe("Etapa 4 · un solo canal de avisos pasajeros", () => {
  afterEach(() => {
    removeToast();
    useCoachStudioStore.setState({ toast: null });
  });

  it.each([
    ["success", "success"],
    ["info", "neutral"],
    ["warning", "error"],
  ] as const)("el aviso «%s» del store sale una vez como «%s» y no se repite al volver", (type, variant) => {
    useCoachStudioStore.setState({ toast: { id: "t-1", type, title: "Plan actualizado", message: "Ya se ve." } });
    render(<AvisosStudio />);
    expect(toastStore.getSnapshot()).toHaveLength(1);
    expect(toastStore.getSnapshot()[0]).toMatchObject({ message: "Plan actualizado. Ya se ve.", variant });
    expect(useCoachStudioStore.getState().toast).toBeNull();
    render(<AvisosStudio />);
    expect(toastStore.getSnapshot()).toHaveLength(1);
  });

  it("el mensaje de otro store pasa al canal y se limpia", () => {
    const limpiar = vi.fn();
    function Prueba({ mensaje }: { mensaje: string | null }) {
      useAvisoPasajero(mensaje, limpiar, { testId: "aviso-prueba" });
      return null;
    }
    render(<Prueba mensaje={null} />);
    expect(limpiar).not.toHaveBeenCalled();
    render(<Prueba mensaje="Clase creada." />);
    expect(limpiar).toHaveBeenCalledTimes(1);
    expect(toastStore.getSnapshot()[0]).toMatchObject({ message: "Clase creada.", "data-testid": "aviso-prueba" });
  });
});
