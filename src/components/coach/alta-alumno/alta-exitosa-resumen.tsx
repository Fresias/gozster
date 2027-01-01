"use client";

import * as React from "react";
import { AlertTriangle, ClipboardList, Dumbbell, Flame, Lock, Receipt, Smartphone, UserPlus } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { CopyField } from "@/components/ui/copy-field";
import { DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Stepper, type StepStatus, type StepperStep } from "@/components/ui/stepper";
import { StudioButton } from "@/components/coach/glass";
import { StudioBotonEstado } from "@/components/coach/glass/studio-boton-estado";
import { detalleFrecuenciaActividad } from "@/lib/alumno-actividades";
import { type AltaExitosa, resolverMensajeAlta } from "./datos-alta";
import {
  type AccesoCompartido,
  type EstadoPasoAlta,
  type IdPasoAlta,
  type InteraccionPasosAlta,
  type PasoAlta,
  alternarPasoAlta,
  cobroDelAlta,
  derivarPasosAlta,
  seguirPasoAlta,
} from "./pasos-alta";

export interface AltaExitosaResumenProps {
  alta: AltaExitosa;
  /** Nombre del alumno, para el título en voz del coach (GOZS-1850, v10 pieza 11). */
  nombre?: string;
  /** Alta de un entrenador auxiliar: solo tiene cuenta y acceso. */
  esAuxiliar?: boolean;
  /**
   * Quien da el alta registra pagos (head coach, ADR-008). Sin esto el paso de cobro y su monto no existen.
   * Por omisión se permite, igual que `puedeRegistrarCobro` en la ventana (render aislado, sin rol conocido).
   */
  conCobro?: boolean;
  /** Cómo compartió el acceso el coach. Lo lleva la ventana, que es la que pregunta antes de cerrar. */
  acceso?: AccesoCompartido | null;
  /** El coach ya avanzó del paso de acceso: la contraseña temporal no se vuelve a mostrar. */
  accesoCerrado?: boolean;
  /** La ventana todavía está sincronizando la lista: las acciones que salen del alta esperan. */
  ocupado?: boolean;
  /** El coach copió la contraseña desde su campo. */
  onAccesoCompartido?: (como: AccesoCompartido) => void;
  /** «Seguir» desde el paso de acceso. La ventana avisa si todavía no se compartió. */
  onCerrarAcceso?: () => void;
  /** «Listo»: termina y cierra. */
  onListo?: () => void;
  onOtraAlta?: () => void;
  /** Cierra el alta y abre la asignación de rutinas. Sin esto, el paso lleva a la ficha. */
  onAsignarRutina?: () => void;
  /** Cierra el alta y abre la ficha del alumno, donde hoy se asigna la rutina y se registra el pago. */
  onAbrirFicha?: () => void;
  /** Pide el cuestionario inicial; resuelve `true` si quedó pedido. */
  onPedirCuestionario?: () => Promise<boolean>;
  /** Acciones del paso «Compartir el acceso»: copiar las credenciales, WhatsApp y su error. */
  children?: React.ReactNode;
}

const ESTADO_STEPPER: Readonly<Record<EstadoPasoAlta, StepStatus>> = {
  hecho: "done",
  actual: "current",
  pendiente: "pending",
  omitido: "skipped",
};

const ICONO: Readonly<Record<IdPasoAlta, React.ReactNode>> = {
  cuenta: <UserPlus className="s-ic s-ic-16" />,
  acceso: <Lock className="s-ic s-ic-16" />,
  rutina: <Dumbbell className="s-ic s-ic-16" />,
  cobro: <Receipt className="s-ic s-ic-16" />,
  cuestionario: <ClipboardList className="s-ic s-ic-16" />,
};

const nombreActividad = (actividad: string) =>
  actividad === "FUNCIONAL" ? "Funcional" : actividad === "BOXEO" ? "Boxeo" : "Rutina online";

/**
 * Resultado del alta (K49): la cuenta ya existe y lo que sigue es una lista de pasos (K21 vertical).
 * Los pasos muestran lo que ya pasó en el formulario y ofrecen lo que falta; abrir el resultado no guarda nada.
 * Dibuja el cuerpo y el pie de la ventana: los botones del pie dependen del paso abierto.
 */
export function AltaExitosaResumen({
  alta,
  nombre,
  esAuxiliar = false,
  conCobro = true,
  acceso = null,
  accesoCerrado = false,
  ocupado = false,
  onAccesoCompartido,
  onCerrarAcceso,
  onListo,
  onOtraAlta,
  onAsignarRutina,
  onAbrirFicha,
  onPedirCuestionario,
  children,
}: AltaExitosaResumenProps) {
  const idBase = React.useId();
  const [despues, setDespues] = React.useState<InteraccionPasosAlta["despues"]>({});
  const [cuestionarioPedido, setCuestionarioPedido] = React.useState(false);
  const [pedido, setPedido] = React.useState<"reposo" | "curso" | "error">("reposo");
  const pidiendo = React.useRef(false);
  const [eligiendo, setEligiendo] = React.useState(false);
  const listoRef = React.useRef<HTMLButtonElement>(null);
  const seguirRef = React.useRef<HTMLButtonElement>(null);

  const interaccion: InteraccionPasosAlta = { acceso, accesoCerrado, despues, cuestionarioPedido };
  const { pasos, actual, tituloLista } = derivarPasosAlta(alta, { esAuxiliar, conCobro }, interaccion);
  const cobro = cobroDelAlta(alta);
  const advertencias = alta.advertencias ?? [];
  const conAlumno = Boolean(alta.alumno_id);
  const hayOmitibles = pasos.some((p) => p.omitible);
  const nombreLimpio = nombre?.trim();

  // Al cambiar el paso abierto, el control que tenía el foco puede haberse ido con su paso («Pedir
  // cuestionario», o «Seguir» en el último): el foco pasa al pie en vez de perderse fuera de la ventana.
  const pasoPrevio = React.useRef(actual);
  React.useEffect(() => {
    if (pasoPrevio.current === actual) return;
    pasoPrevio.current = actual;
    const activo = document.activeElement;
    if (!activo || activo === document.body || activo instanceof HTMLDialogElement) {
      (seguirRef.current ?? listoRef.current)?.focus();
    }
  }, [actual]);

  const seguir = () => {
    if (actual === "acceso") onCerrarAcceso?.();
    else setDespues(seguirPasoAlta(interaccion, actual).despues);
  };

  const pedirCuestionario = async () => {
    if (!onPedirCuestionario || pidiendo.current) return;
    pidiendo.current = true;
    setPedido("curso");
    const ok = await onPedirCuestionario().catch(() => false);
    pidiendo.current = false;
    if (ok) setCuestionarioPedido(true);
    setPedido(ok ? "reposo" : "error");
  };

  const irAFicha =
    conAlumno && onAbrirFicha ? (
      <div className="flex flex-wrap gap-2">
        <StudioButton
          type="button"
          variant="outline"
          size="sm"
          onClick={onAbrirFicha}
          disabled={ocupado}
          data-testid="alta-paso-ir-a-ficha"
        >
          Ir a su ficha
        </StudioButton>
      </div>
    ) : null;

  const contenido = (paso: PasoAlta): React.ReactNode => {
    if (paso.id === "cuenta") {
      const actividades = alta.actividades ?? [];
      const clases = alta.clases_fijas ?? [];
      if (actividades.length === 0 && clases.length === 0) return undefined;
      // Lo que quedó cargado con la cuenta, en un solo renglón de fichas (baja de renglón si no entra).
      return (
        <div className="flex flex-wrap gap-2">
          {actividades.length > 0 && (
            <div className="flex flex-wrap gap-2" data-testid="alta-success-actividades">
              <span className="s-sr">Actividades habilitadas: </span>
              {actividades.map((a) => (
                <Chip
                  key={a.actividad}
                  variant="neutral"
                  icon={
                    a.actividad === "FUNCIONAL" ? (
                      <Dumbbell className="s-ic s-ic-16" />
                    ) : a.actividad === "BOXEO" ? (
                      <Flame className="s-ic s-ic-16" />
                    ) : (
                      <Smartphone className="s-ic s-ic-16" />
                    )
                  }
                >
                  {nombreActividad(a.actividad)}
                  {" · "}
                  {detalleFrecuenciaActividad(a, "x/sem")}
                </Chip>
              ))}
            </div>
          )}
          {clases.length > 0 && (
            <div className="flex flex-wrap gap-2" data-testid="alta-success-clases-fijas">
              <span className="s-sr">Clases fijas vinculadas: </span>
              {clases.map((cf) => (
                <Chip key={cf.id} variant="neutral">
                  {cf.dia_nombre} {cf.hora_inicio} hs · {nombreActividad(cf.actividad)}
                </Chip>
              ))}
            </div>
          )}
        </div>
      );
    }
    // Solo el paso abierto muestra lo suyo: al avanzar, la contraseña temporal sale del documento.
    if (paso.id !== actual) return undefined;

    if (paso.id === "acceso") {
      return (
        <>
          <p className="s-t-sec text-muted-foreground">{resolverMensajeAlta(alta.mensaje)}</p>
          {/* Email y contraseña lado a lado si la caja da el ancho; en el celular, uno debajo del otro */}
          <div className="s-form s-form--2">
            <div className="grid grid-cols-1 gap-1">
              <p className="s-t-label text-subtle-foreground">Email</p>
              <CopyField value={alta.email} copyLabel="Copiar email" data-testid="alta-copiar-email" />
            </div>
            <div className="grid grid-cols-1 gap-1">
              <p className="s-t-label text-subtle-foreground">Contraseña temporal</p>
              <CopyField
                value={alta.password_temporal}
                copyLabel="Copiar contraseña temporal"
                onCopied={() => onAccesoCompartido?.("copiado")}
                data-testid="alta-copiar-password"
              />
            </div>
          </div>
          <p className="s-t-sec text-muted-foreground" data-testid="alta-password-aviso">
            La contraseña temporal se muestra solo en este paso y no queda guardada. Si la perdés, generás otra
            desde su ficha.
          </p>
          {children}
        </>
      );
    }

    if (paso.id === "rutina") {
      const asignarAca = conAlumno && onAsignarRutina;
      return (
        <>
          <p className="s-t-sec text-muted-foreground">
            Sin rutina, la app no le muestra qué entrenar.{" "}
            {asignarAca
              ? "Al asignarla se cierra el alta."
              : irAFicha
                ? "Se asigna desde su ficha: al ir, se cierra el alta."
                : "Se asigna desde su ficha."}
          </p>
          {asignarAca ? (
            <div className="flex flex-wrap gap-2">
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={onAsignarRutina}
                disabled={ocupado}
                data-testid="alta-paso-asignar-rutina"
              >
                Asignar rutina
              </StudioButton>
            </div>
          ) : (
            irAFicha
          )}
        </>
      );
    }

    if (paso.id === "cobro") {
      return (
        <>
          <p className="s-t-sec text-muted-foreground">
            {cobro === "por_cobrar"
              ? "La cuota quedó registrada sin pago. Cuando te pague, registrá el pago desde su ficha."
              : "La suscripción no quedó registrada. Asignale el plan desde su ficha."}
            {irAFicha ? " Al ir, se cierra el alta." : ""}
          </p>
          {irAFicha}
        </>
      );
    }

    return (
      <>
        <p className="s-t-sec text-muted-foreground">
          Si lo pedís, la app del alumno queda bloqueada hasta que responda objetivo, disponibilidad, lesiones y
          lugar. Sin pedirlo, entra directo. Se pide en el alta: la ficha solo muestra las respuestas.
        </p>
        {conAlumno && onPedirCuestionario ? (
          <div className="flex flex-wrap gap-2">
            <StudioBotonEstado
              type="button"
              variant="outline"
              size="sm"
              estado={pedido}
              rotulos={{ reposo: "Pedir cuestionario", curso: "Pidiendo…", hecho: "Cuestionario pedido" }}
              anuncios={{ error: "No pudimos pedir el cuestionario. Revisá la conexión y probá de nuevo." }}
              onClick={() => void pedirCuestionario()}
              data-testid="alta-paso-pedir-cuestionario"
            />
          </div>
        ) : null}
        {pedido === "error" ? (
          <p className="s-t-sec s-c-error" data-testid="alta-paso-cuestionario-error">
            No pudimos pedir el cuestionario. Revisá la conexión y probá de nuevo.
          </p>
        ) : null}
      </>
    );
  };

  const steps: StepperStep[] = pasos.map((paso) => {
    const idCasilla = `${idBase}-${paso.id}`;
    const conCasilla = eligiendo && paso.omitible;
    const chip = paso.opcional ? (
      <>
        {" "}
        <Chip variant="outline">Opcional</Chip>
      </>
    ) : null;
    return {
      id: paso.id,
      status: ESTADO_STEPPER[paso.estado],
      icon: ICONO[paso.id],
      marker: conCasilla ? (
        <Checkbox
          id={idCasilla}
          checked={paso.estado !== "omitido"}
          disabled={paso.fijo}
          onChange={(ev) => setDespues(alternarPasoAlta(interaccion, paso.id, ev.target.checked).despues)}
          data-testid={`alta-paso-casilla-${paso.id}`}
        />
      ) : undefined,
      label: conCasilla ? (
        <>
          <label htmlFor={idCasilla} className="cursor-pointer">
            {paso.titulo}
          </label>
          {chip}
        </>
      ) : (
        <>
          {paso.titulo}
          {chip}
        </>
      ),
      detail:
        paso.id === "cobro" && alta.cobro_inicial ? (
          <span data-testid="alta-success-cobro">{paso.dato}</span>
        ) : (
          paso.dato
        ),
      content: contenido(paso),
    };
  });

  return (
    <>
      <DialogBody>
        <div className="s-resultado s-resultado--pasos" data-testid="alta-alumno-success">
          {/* Persistencia parcial (G12): la cuenta existe, pero algunos datos no se guardaron */}
          {advertencias.length > 0 && (
            <Alert
              variant="warning"
              data-testid="alta-alumno-advertencias"
              icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
              className="w-full text-left"
            >
              <p className="s-t-strong">La cuenta se creó, pero quedaron datos sin guardar:</p>
              <ul className="list-disc space-y-1 pl-4">
                {advertencias.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
              <p>Podés completarlos desde la ficha del alumno.</p>
            </Alert>
          )}

          {/* GOZS-1850 (v10 pieza 11): el título en voz del coach, con el nombre si lo hay. */}
          <h3 className="s-alta-pasos__titulo" data-testid="alta-titulo">
            {nombreLimpio ? `¡${nombreLimpio} ya está en tu equipo!` : "¡Ya está en tu equipo!"}
          </h3>

          <div className="s-proximos__caja">
            <div className="s-proximos__barra">
              {/* «Paso 2 de 5»: se anuncia cuando cambia el paso abierto */}
              <p className="s-t-label" aria-live="polite" data-testid="alta-pasos-titulo">
                {tituloLista}
              </p>
              <span className="s-proximos__tramos" aria-hidden="true">
                {pasos.map((p) => (
                  <span key={p.id} className="s-proximos__tramo" data-estado={p.estado} />
                ))}
              </span>
              {hayOmitibles ? (
                <StudioButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEligiendo((v) => !v)}
                  data-testid="alta-pasos-omitir"
                >
                  {eligiendo ? "Volver a los pasos" : "Omitir pasos"}
                </StudioButton>
              ) : null}
            </div>
            {eligiendo ? (
              <p className="s-proximos__nota s-t-sec text-muted-foreground">
                Destildá lo que querés dejar para después. El último paso que queda no se omite.
              </p>
            ) : null}
            <Stepper
              orientation="vertical"
              aria-label="Próximos pasos"
              current={actual ?? undefined}
              steps={steps}
              labels={{ skipped: "para después" }}
              data-testid="alta-proximos-pasos"
            />
            {!esAuxiliar && !conCobro ? (
              <p className="s-proximos__nota s-t-sec text-muted-foreground" data-testid="alta-cobro-head-coach">
                {alta.aviso_head_coach
                  ? "Le avisamos al head coach de esta alta para que registre el cobro inicial."
                  : "El cobro inicial lo registra quien tiene acceso financiero."}
              </p>
            ) : null}
          </div>
        </div>
      </DialogBody>

      <DialogFooter className="s-dialogo__pie--entre">
        <StudioButton type="button" variant="outline" onClick={onOtraAlta} disabled={ocupado}>
          Dar de alta a otro alumno
        </StudioButton>
        <div className="s-proximos__pie">
          <StudioButton
            ref={listoRef}
            type="button"
            variant={actual ? "outline" : "default"}
            onClick={onListo}
            disabled={ocupado}
          >
            Listo
          </StudioButton>
          {actual ? (
            <StudioButton ref={seguirRef} type="button" onClick={seguir} data-testid="alta-pasos-seguir">
              Seguir
            </StudioButton>
          ) : null}
        </div>
      </DialogFooter>
    </>
  );
}
