"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, Eye, EyeOff, Lock, ShieldCheck, type IconProps } from "@/components/ui/icons";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import { useEsMovil } from "@/components/coach/glass/studio-button";
import {
  alumnosQueVe,
  cuentaNivel,
  dibujoAcceso,
  DIAS_VE_FINANZAS,
  fraseAcceso,
  motivoBloqueo,
  NIVELES,
  nivelDe,
  nombreCorto,
  ROTULO_PASTILLA,
  ultimoDiaVeFinanzas,
  type DiasVeFinanzas,
  type NivelAcceso,
} from "@/lib/acceso-equipo";
import { fechaCorta } from "@/lib/fechas-ar";
import type { PermisosStudio } from "@/lib/permisos-org";
import type { MiembroEquipo, PedidoBajaHeadCoach, ResultadoOrg } from "@/services/organizacion-service";

const ICONO: Readonly<Record<NivelAcceso, (props: IconProps) => React.ReactElement>> = {
  coach: EyeOff,
  finanzas: Eye,
  head: ShieldCheck,
};

/** Sin señal no se cambia nada del equipo: el panel se puede leer, los niveles quedan bloqueados. */
const MOTIVO_SIN_CONEXION = "Sin conexión: los cambios del equipo se hacen con señal";

export interface AccionesAcceso {
  /** `dias` es una opción de la lista cerrada; sin valor, sin fecha de fin. */
  fijarFinanzas: (perfilId: string, habilitado: boolean, dias?: DiasVeFinanzas | null) => Promise<ResultadoOrg<unknown>>;
  cambiarRol: (perfilId: string, rol: "HEAD_COACH" | "COACH") => Promise<ResultadoOrg<unknown>>;
}

export interface AccesoMiembroProps {
  miembro: MiembroEquipo;
  /** Alumnos de la organización; `null` si la base todavía no lo informa. */
  totalAlumnos: number | null;
  orgNombre: string;
  /** Head coaches activos de la organización. */
  headCoaches: number;
  /** Pedido de baja de esta persona, si es head coach y tiene uno. */
  pedido: PedidoBajaHeadCoach | null;
  permisos: PermisosStudio;
  yoId: string | null;
  sinConexion: boolean;
  ahora: number;
  acciones: AccionesAcceso;
  /** Lleva al flujo de baja de un head coach que ya existe: pedirla, o ver el pedido en curso. */
  onBaja: () => void;
}

/** Lo que dice la pastilla, y lo que oye un lector de pantalla: nivel y, si hay, hasta cuándo. */
export function rotuloAcceso(m: Pick<MiembroEquipo, "rol" | "veFinanzas" | "veFinanzasHasta">): { nivel: NivelAcceso; texto: string; hasta: string | null } {
  const nivel = nivelDe(m);
  const hasta = nivel === "finanzas" && m.veFinanzasHasta ? `hasta el ${fechaCorta(m.veFinanzasHasta)}` : null;
  return { nivel, texto: ROTULO_PASTILLA[nivel], hasta };
}

interface PanelProps extends Omit<AccesoMiembroProps, "permisos"> {
  /** Quien mira saltea la votación de baja de un head coach (superadmin). */
  sinVotacion: boolean;
  fraseId: string;
  onOcupado: (ocupado: boolean) => void;
  onListo: () => void;
}

type Guardando = `dias-${number}` | "sin-fecha" | "quitar" | "rol" | null;

/**
 * Los tres niveles como grupo de radios, la frase que dice qué ve la persona con el nivel marcado y la tira.
 * Marcar un nivel no guarda: «Coach con finanzas» pregunta hasta cuándo, quitar finanzas pide un botón y
 * cambiar de rol pide confirmar. Un nivel que quien mira no puede dar sigue a la vista y recibe foco, con su motivo.
 * Hay un panel por fila: sus botones van `plano` (lo que se repite por fila no lleva vidrio).
 */
function PanelAcceso({
  miembro,
  totalAlumnos,
  orgNombre,
  headCoaches,
  pedido,
  yoId,
  sinConexion,
  ahora,
  acciones,
  onBaja,
  sinVotacion,
  fraseId,
  onOcupado,
  onListo,
}: PanelProps) {
  const actual = nivelDe(miembro);
  const [eleccion, setEleccion] = React.useState<NivelAcceso>(actual);
  const [cambiandoFecha, setCambiandoFecha] = React.useState(false);
  const [confirmarRol, setConfirmarRol] = React.useState<"HEAD_COACH" | "COACH" | null>(null);
  const [guardando, setGuardando] = React.useState<Guardando>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [errorRol, setErrorRol] = React.useState<string | null>(null);
  const enCurso = React.useRef(false);
  const grupo = React.useId();
  const motivoId = `${grupo}-motivo`;
  const preguntaId = `${grupo}-pregunta`;

  const esYo = miembro.perfilId === yoId;
  const esHead = miembro.rol === "HEAD_COACH";
  const quien = nombreCorto(miembro.nombre);
  const ocupado = guardando !== null;

  const motivoDe = (destino: NivelAcceso): string | null => {
    if (destino === actual) return null;
    if (sinConexion) return MOTIVO_SIN_CONEXION;
    return motivoBloqueo({ miembro, destino, esYo, sinVotacion, headCoaches });
  };
  // A lo sumo hay un motivo por panel: todos los niveles bloqueados de una persona lo comparten.
  const motivo = NIVELES.map((n) => motivoDe(n.id)).find((m) => m !== null) ?? null;
  // «Pedí su baja» tiene que llevar a algún lado: al pedido que ya existe o al flujo que lo crea.
  const ofrecerBaja = !sinConexion && esHead && !esYo && !sinVotacion && (pedido !== null || headCoaches > 1);

  const volver = () => {
    setEleccion(actual);
    setCambiandoFecha(false);
    setConfirmarRol(null);
  };

  const elegir = (destino: NivelAcceso) => {
    if (ocupado || motivoDe(destino) !== null) return;
    setError(null);
    setErrorRol(null);
    setEleccion(destino);
    setCambiandoFecha(false);
    if (destino === actual) return;
    if (destino === "head") setConfirmarRol("HEAD_COACH");
    else if (esHead) setConfirmarRol("COACH");
  };

  /** Un envío por vez: el segundo clic mientras guarda no hace nada. */
  const correr = async (clave: Exclude<Guardando, null>, accion: () => Promise<ResultadoOrg<unknown>>, alFallar: (mensaje: string) => void) => {
    if (enCurso.current) return;
    enCurso.current = true;
    setGuardando(clave);
    onOcupado(true);
    setError(null);
    setErrorRol(null);
    try {
      const r = await accion();
      if (r.ok) onListo();
      else alFallar(r.error.mensaje);
    } finally {
      enCurso.current = false;
      setGuardando(null);
      onOcupado(false);
    }
  };

  // Si la base rechaza, el control vuelve al nivel que la persona tiene y el motivo se lee acá adentro.
  const falloFinanzas = (mensaje: string) => {
    volver();
    setError(mensaje);
  };
  const habilitar = (dias: DiasVeFinanzas | null) =>
    void correr(dias === null ? "sin-fecha" : `dias-${dias}`, () => acciones.fijarFinanzas(miembro.perfilId, true, dias), falloFinanzas);
  const quitar = () => void correr("quitar", () => acciones.fijarFinanzas(miembro.perfilId, false), falloFinanzas);
  const cambiarRol = () => {
    const rol = confirmarRol;
    if (!rol) return;
    void correr("rol", () => acciones.cambiarRol(miembro.perfilId, rol), (mensaje) => {
      // La confirmación sigue abierta con el motivo, para reintentar o cancelar; el radio ya volvió.
      setEleccion(actual);
      setErrorRol(mensaje);
    });
  };

  const ve = alumnosQueVe(miembro, eleccion, totalAlumnos);
  const dibujo = dibujoAcceso(ve, totalAlumnos);
  const marca = eleccion === "coach" ? "alumno" : "cuota";
  const frase = fraseAcceso(miembro, eleccion, totalAlumnos, orgNombre);

  const bajoLaOpcion = (nivel: NivelAcceso): React.ReactNode => {
    if (nivel === "finanzas" && (actual !== "finanzas" || cambiandoFecha)) {
      return (
        <div className="s-acceso__pregunta" data-testid="acceso-pregunta-fin">
          <p id={preguntaId}>¿Hasta cuándo ve finanzas?</p>
          <div className="s-acceso__botones" role="group" aria-labelledby={preguntaId}>
            {DIAS_VE_FINANZAS.map((dias) => (
              <StudioButton
                plano
                key={dias}
                size="sm"
                loading={guardando === `dias-${dias}`}
                disabled={ocupado}
                onClick={() => habilitar(dias)}
                data-testid={`acceso-fin-${dias}`}
              >
                {guardando === `dias-${dias}` ? "Guardando…" : `Por ${dias} días, hasta el ${fechaCorta(ultimoDiaVeFinanzas(ahora, dias))}`}
              </StudioButton>
            ))}
            <StudioButton
              plano
              variant="outline"
              size="sm"
              loading={guardando === "sin-fecha"}
              disabled={ocupado}
              onClick={() => habilitar(null)}
              data-testid="acceso-fin-sin-fecha"
            >
              {guardando === "sin-fecha" ? "Guardando…" : "Sin fecha de fin"}
            </StudioButton>
            <StudioButton plano variant="ghost" size="sm" disabled={ocupado} onClick={volver} data-testid="acceso-cancelar">
              Cancelar
            </StudioButton>
          </div>
        </div>
      );
    }
    if (nivel === "finanzas") {
      return (
        <div className="s-acceso__pregunta" data-testid="acceso-fin-actual">
          <p>{miembro.veFinanzasHasta ? `Ve finanzas hasta el ${fechaCorta(miembro.veFinanzasHasta)}.` : "Ve finanzas sin fecha de fin."}</p>
          {sinConexion ? null : (
            <div className="s-acceso__botones">
              <StudioButton plano variant="outline" size="sm" onClick={() => setCambiandoFecha(true)} data-testid="acceso-cambiar-fecha">
                Cambiar la fecha
              </StudioButton>
            </div>
          )}
        </div>
      );
    }
    if (nivel === "coach" && actual === "finanzas") {
      return (
        <div className="s-acceso__pregunta" data-testid="acceso-pregunta-quitar">
          <p>
            ¿Quitarle las finanzas a {quien}? Deja de ver las cuotas de sus alumnos.
          </p>
          <div className="s-acceso__botones">
            <StudioButton plano size="sm" loading={guardando === "quitar"} disabled={ocupado} onClick={quitar} data-testid="acceso-quitar-finanzas">
              {guardando === "quitar" ? "Quitando…" : "Quitar finanzas"}
            </StudioButton>
            <StudioButton plano variant="ghost" size="sm" disabled={ocupado} onClick={volver} data-testid="acceso-cancelar">
              Cancelar
            </StudioButton>
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="s-acceso__cuerpo" data-testid={`acceso-panel-${miembro.perfilId}`}>
      <OptionCardGroup className="s-acceso__modos" aria-label="Nivel de acceso">
        {NIVELES.map((n) => {
          const Icono = ICONO[n.id];
          const bloqueado = motivoDe(n.id) !== null;
          return (
            <OptionCard
              key={n.id}
              name={grupo}
              value={n.id}
              className="s-acceso__modo"
              checked={eleccion === n.id}
              onChange={() => elegir(n.id)}
              autoFocus={n.id === actual}
              aria-disabled={bloqueado || undefined}
              aria-describedby={bloqueado ? motivoId : undefined}
              title={
                <>
                  <span className="s-acceso__nombre">
                    <Icono className="s-ic" />
                    {n.nombre}
                    {bloqueado ? <Lock className="s-ic" /> : null}
                  </span>
                  <span className="s-acceso__cuenta">{cuentaNivel(miembro, n.id, totalAlumnos)}</span>
                </>
              }
              description={n.linea}
              data-testid={`acceso-nivel-${n.id}`}
            >
              {bajoLaOpcion(n.id)}
            </OptionCard>
          );
        })}
      </OptionCardGroup>

      {motivo ? (
        <div className="s-acceso__motivo" id={motivoId} data-testid="acceso-motivo">
          <Lock className="s-ic" />
          <p>{motivo}.</p>
          {ofrecerBaja ? (
            <StudioButton plano variant="outline" size="sm" onClick={onBaja} data-testid="acceso-pedir-baja">
              {pedido ? "Ver el pedido de baja" : "Pedir baja"}
            </StudioButton>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <Alert variant="destructive" data-testid="miembro-ve-finanzas-error">
          {error}
        </Alert>
      ) : null}

      <div className="s-acceso__pie">
        {dibujo ? (
          // La frase de abajo dice lo mismo con palabras: la tira no se anuncia.
          <div className="s-acceso__marcas" aria-hidden="true" data-modo={dibujo.modo} data-testid="acceso-tira">
            {dibujo.modo === "marcas" ? (
              Array.from({ length: dibujo.total }, (_, i) => (
                <span key={i} className="s-acceso__marca" data-ve={i < dibujo.ve ? marca : "no"} />
              ))
            ) : (
              <>
                {dibujo.ve > 0 ? (
                  <span className="s-acceso__marca" data-ve={marca} style={{ "--s-acceso-peso": dibujo.ve } as React.CSSProperties} />
                ) : null}
                {dibujo.ve < dibujo.total ? (
                  <span className="s-acceso__marca" data-ve="no" style={{ "--s-acceso-peso": dibujo.total - dibujo.ve } as React.CSSProperties} />
                ) : null}
              </>
            )}
          </div>
        ) : null}
        <p className="s-acceso__frase" id={fraseId} aria-live="polite" data-testid="acceso-frase">
          <strong>{frase.fuerte}</strong> {frase.resto}
        </p>
      </div>

      <ConfirmacionStudio
        open={confirmarRol !== null}
        onOpenChange={(abierta) => {
          if (abierta) return;
          volver();
          setErrorRol(null);
        }}
        title={`¿Cambiar el rol de ${miembro.nombre}?`}
        description={
          confirmarRol === "COACH"
            ? "Pasa a ver solo sus alumnos asignados."
            : "Pasa a gestionar el equipo y ver las finanzas de la organización. Para volver atrás hace falta la mayoría de los head coaches."
        }
        confirmLabel="Cambiar rol"
        busyLabel="Cambiando…"
        busy={guardando === "rol"}
        error={errorRol}
        onConfirm={cambiarRol}
        data-testid="confirmar-cambiar-rol"
      />
    </div>
  );
}

/**
 * Equipo · acceso por persona: la pastilla con el nivel de alguien del equipo y el panel que lo cambia.
 * En escritorio el panel es un `Popover`; bajo 768 px, la hoja inferior de `Sheet`. Quien no gestiona el
 * equipo ve el nivel escrito y nada más.
 */
export function AccesoMiembro(props: AccesoMiembroProps) {
  const { miembro, permisos } = props;
  const [abierto, setAbierto] = React.useState(false);
  const [ocupado, setOcupado] = React.useState(false);
  const esMovil = useEsMovil();
  const raiz = React.useRef<HTMLDivElement>(null);
  const fraseId = `${React.useId()}-frase`;
  const { nivel, texto, hasta } = rotuloAcceso(miembro);
  const Icono = ICONO[nivel];

  if (!permisos.gestionarEquipo) {
    return (
      <Badge variant={nivel === "head" ? "default" : "neutral"} data-testid={`acceso-${miembro.perfilId}`}>
        {hasta ? `${texto} ${hasta}` : texto}
      </Badge>
    );
  }

  // Guardando no se cierra: la respuesta tiene que encontrar el panel abierto para mostrar su error.
  const abrirOCerrar = (siguiente: boolean) => {
    if (!siguiente && ocupado) return;
    setAbierto(siguiente);
  };
  const alListo = () => {
    setAbierto(false);
    raiz.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
  };
  const titulo = `Acceso de ${miembro.nombre}`;
  const panel = (
    <PanelAcceso
      {...props}
      sinVotacion={permisos.bajaDirectaHeadCoach}
      fraseId={fraseId}
      onOcupado={setOcupado}
      onListo={alListo}
      onBaja={() => {
        setAbierto(false);
        props.onBaja();
      }}
    />
  );

  return (
    <div ref={raiz} className="s-acceso">
      <Popover open={abierto && !esMovil} onOpenChange={abrirOCerrar}>
        <PopoverTrigger
          className="s-acceso__pastilla"
          data-nivel={nivel}
          aria-haspopup="dialog"
          aria-expanded={abierto}
          aria-label={hasta ? `${titulo}: ${texto} ${hasta}` : `${titulo}: ${texto}`}
          data-testid={`acceso-${miembro.perfilId}`}
        >
          <Icono className="s-ic" />
          <span>{texto}</span>
          {hasta ? <span className="s-acceso__hasta">· {hasta}</span> : null}
          <ChevronDown className="s-ic" />
        </PopoverTrigger>
        <PopoverContent align="end" role="dialog" aria-label={titulo} aria-describedby={fraseId} className="s-acceso__panel">
          {panel}
        </PopoverContent>
      </Popover>
      {esMovil ? (
        <Sheet open={abierto} onOpenChange={abrirOCerrar} busy={ocupado}>
          <SheetContent side="right" data-testid={`acceso-hoja-${miembro.perfilId}`}>
            <SheetHeader>
              <SheetTitle>{titulo}</SheetTitle>
            </SheetHeader>
            <SheetBody>{panel}</SheetBody>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}
