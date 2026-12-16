import * as React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { IslaSaludAnamnesis } from "@/components/coach/student-detail/islas/isla-salud-anamnesis";
import * as dolorModule from "@/lib/dolor";
import {
  assertNoDemoLiteralsInLiveMode,
  fireEvent,
  render,
} from "@/test-utils/no-demo-literals";

const UUID_REPORTE = "6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Espía actualizarEstadoDolor y la hace pasar por un cliente RPC falso. */
function espiarRpc(rpcImpl: (...args: any[]) => Promise<any>) {
  const rpcMock = vi.fn(rpcImpl);
  const original = dolorModule.actualizarEstadoDolor;
  const spy = vi
    .spyOn(dolorModule, "actualizarEstadoDolor")
    .mockImplementation((params) => original(params, { rpc: rpcMock }));
  return { rpcMock, spy };
}

/** Las mismas props que pasa student-detail.tsx cuando el alumno no tiene dolor activo. */
function renderSinDolor(alumnoId: string) {
  return render(
    <IslaSaludAnamnesis
      isCollapsed={false}
      onToggleCollapse={vi.fn()}
      alumnoId={alumnoId}
      dolorActivo={null}
      evaDolorActual={0}
      zonaDolorActual="Ninguna"
      reporteId={undefined}
    />
  );
}

function renderConDolor(notas_profesor: string | null = null) {
  return render(
    <IslaSaludAnamnesis
      isCollapsed={false}
      onToggleCollapse={vi.fn()}
      alumnoId="alumno-1551"
      dolorActivo={{
        id: UUID_REPORTE,
        alumno_id: "alumno-1551",
        eva: 5,
        zona_articular: "Rodilla izquierda",
        ejercicio_nombre: "Sentadilla goblet",
        fecha_reporte: "15 dic 10:00",
        estado: "PENDIENTE",
        notas_profesor,
      }}
    />
  );
}

describe("GOZS-1551: Nota de intervención sin dolor activo no usa un id sintético", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("GIVEN un alumno sin dolor activo WHEN el coach abre la isla Salud y sale del campo THEN la nota no es editable y no hay llamadas a actualizar_estado_dolor ni ids reporte-*", async () => {
    const { rpcMock, spy } = espiarRpc(async () => ({ data: null, error: null }));
    const { container, getByTestId } = renderSinDolor("alumno-sin-dolor");

    assertNoDemoLiteralsInLiveMode(container);
    expect(getByTestId("alert-salud-empty").textContent).toContain("Sin dolores activos");

    const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(true);

    // Aunque llegue un change + blur (p. ej. por un E2E que fuerza el valor), no se persiste nada.
    fireEvent.change(textarea, { target: { value: "Nota que no tiene dónde guardarse" } });
    await fireEvent.blur(textarea);

    expect(spy).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain("reporte-alumno-sin-dolor");
    expect(container.textContent).not.toContain("Guardado");
  });

  it("GIVEN un alumno con dolor activo WHEN el coach escribe y sale del campo THEN la RPC recibe el uuid real y, al recargar con la nota persistida, el campo la muestra", async () => {
    const nota = "Bajar 10% la carga y controlar valgo";
    const { rpcMock } = espiarRpc(async () => ({
      data: { id: UUID_REPORTE, notas_profesor: nota },
      error: null,
    }));
    const { getByTestId } = renderConDolor();

    const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(false);
    fireEvent.change(textarea, { target: { value: nota } });
    await fireEvent.blur(textarea);

    expect(rpcMock).toHaveBeenCalledTimes(1);
    const [nombre, args] = rpcMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(nombre).toBe("actualizar_estado_dolor");
    expect(args.p_reporte_id).toBe(UUID_REPORTE);
    expect(args.p_reporte_id).toMatch(UUID_REGEX);
    expect(args.p_nota).toBe(nota);
    expect(getByTestId("nota-intervencion-guardado").textContent).toContain("Guardado");

    // "F5": la ficha se vuelve a montar con lo que devuelve v_dolor_activo (notas_profesor).
    const recarga = renderConDolor(nota);
    expect((recarga.getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement).value).toBe(nota);
  });

  it("GIVEN que actualizar_estado_dolor responde error del servidor WHEN el coach sale del campo THEN se ve el error en la isla y no queda 'Guardado'", async () => {
    espiarRpc(async () => ({
      data: null,
      error: { message: "invalid input syntax for type uuid" },
    }));
    const { container, getByTestId, queryByTestId } = renderConDolor();

    const textarea = getByTestId("nota-intervencion-textarea");
    fireEvent.change(textarea, { target: { value: "Nota que falla" } });
    await fireEvent.blur(textarea);

    expect(getByTestId("salud-error-alert").textContent).toContain("invalid input syntax for type uuid");
    expect(queryByTestId("nota-intervencion-guardado")).toBeNull();
    expect(container.textContent).not.toContain("Guardado");
  });

  it("GIVEN sin red (la RPC rechaza con Failed to fetch) WHEN el coach sale del campo THEN se ve el error y no queda 'Guardado'", async () => {
    espiarRpc(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { getByTestId, queryByTestId } = renderConDolor();

    const textarea = getByTestId("nota-intervencion-textarea");
    fireEvent.change(textarea, { target: { value: "Nota offline" } });
    await fireEvent.blur(textarea);

    expect(getByTestId("salud-error-alert").textContent).toContain("Failed to fetch");
    expect(queryByTestId("nota-intervencion-guardado")).toBeNull();
  });
});
