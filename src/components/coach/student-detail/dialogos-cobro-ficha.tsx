import { AgregarActividadModal } from "@/components/coach/agregar-actividad-modal";
import { ModalAsignarPlan } from "@/components/coach/modal-asignar-plan";
import { RegistrarPagoHoja } from "@/components/coach/registrar-pago-hoja";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import type { FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { formatearDinero } from "@/lib/formato";

const TEST_IDS_PAGO = {
  monto: "input-monto-pago",
  transferencia: "btn-medio-transferencia",
  efectivo: "btn-medio-efectivo",
  nota: "input-nota-pago",
  cancelar: "btn-cancelar-pago",
  confirmar: "btn-confirmar-pago",
} as const;

interface DialogosCobroFichaProps extends Pick<StudentDetailProps, "alumno" | "onRegistrarRenovacion"> {
  finanzas: FichaFinanzas;
  puedeVerFinanzas: boolean;
}

/** Registrar pago, asignar plan y agregar actividad. */
export function DialogosCobroFicha({
  alumno,
  finanzas,
  puedeVerFinanzas,
  onRegistrarRenovacion,
}: DialogosCobroFichaProps) {
  const {
    contratacion,
    cobroItem,
    planesCobros,
    todasContratacionesAlumno,
    actividadesContratadas,
    actividadFrecuencia,
    montoSuscripcion,
    pago: {
      abierto: pagoAbierto,
      setAbierto: setPagoAbierto,
      registrando: isRegistrandoPago,
      error: errorPago,
      confirmar: handleConfirmarRegistroPago,
    },
    planes: {
      asignarAbierto: modalAsignarPlanAbierto,
      setAsignarAbierto: setModalAsignarPlanAbierto,
      agregarAbierto: modalAgregarActividadAbierto,
      setAgregarAbierto: setModalAgregarActividadAbierto,
      vincular: vincularPlanMembresiaAlumno,
    },
  } = finanzas;

  return (
    <>
      {/* DIÁLOGO ACCESIBLE PARA REGISTRAR PAGO (GOZS-247) */}
      {puedeVerFinanzas && (
      <RegistrarPagoHoja
        open={pagoAbierto}
        onOpenChange={setPagoAbierto}
        forceMount
        pago={{
          alumnoNombre: alumno.nombre_completo,
          concepto: actividadFrecuencia.etiqueta,
          diaVencimiento: contratacion.dia_vencimiento,
          monto: montoSuscripcion.monto,
          montoLista: cobroItem?.montoLista,
        }}
        guardando={isRegistrandoPago}
        error={errorPago}
        onConfirmar={(valores) => void handleConfirmarRegistroPago(valores)}
        formatearDinero={formatearDinero}
        // La renovación (RPC `renovar_contratacion`) no guarda nota: el campo va solo donde se registra.
        conNota={!onRegistrarRenovacion}
        permiteCero
        tituloId="dialog-registrar-pago-titulo"
        testIds={TEST_IDS_PAGO}
        data-testid="dialog-registrar-pago"
      />
      )}

      {/* Modal Asignar o cambiar plan de Membresía (Multiactividad GOZS-362 / GOZS-642) */}
      {puedeVerFinanzas && (
      <ModalAsignarPlan
        abierto={modalAsignarPlanAbierto}
        onCerrar={() => setModalAsignarPlanAbierto(false)}
        alumnoId={alumno.id}
        alumnoNombre={alumno.nombre_completo}
        planesDisponibles={planesCobros.filter((p) => p.activo !== false)}
        tienePlanesActivos={todasContratacionesAlumno.length > 0}
        onConfirmar={async ({ alumnoId, planId, actividad, esAdicional, monto, pagado, medioPago, concepto, notas }) => {
          await vincularPlanMembresiaAlumno({
            alumnoId,
            planId: planId || null,
            actividad,
            monto,
            pagado,
            medioPago,
            esAdicional,
            concepto,
            notas,
          });
          setModalAsignarPlanAbierto(false);
        }}
      />
      )}
      {/* GOZS-1586: sumar una actividad en paralelo, con el selector y el plan sugerido del alta. */}
      {puedeVerFinanzas && (
      <AgregarActividadModal
        abierto={modalAgregarActividadAbierto}
        onCerrar={() => setModalAgregarActividadAbierto(false)}
        alumnoNombre={alumno.nombre_completo}
        planes={planesCobros}
        actividadesActuales={actividadesContratadas}
        onConfirmar={async (nuevas) => {
          for (const n of nuevas) {
            await vincularPlanMembresiaAlumno({
              alumnoId: alumno.id,
              planId: n.planId,
              actividad: n.actividad,
              monto: n.monto,
              esAdicional: true,
              concepto: n.planNombre ?? undefined,
              vecesPorSemana: n.vecesPorSemana,
              paseLibre: n.paseLibre,
            });
          }
        }}
      />
      )}
    </>
  );
}
