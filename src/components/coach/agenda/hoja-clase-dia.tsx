"use client";

import * as React from "react";
import { Check, Hourglass, Pencil, X } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { IconButton } from "@/components/ui/icon-button";
import { Progress } from "@/components/ui/progress";
import { StudioButton } from "@/components/coach/glass";
import { useAtraparFocoEnHoja } from "@/components/athlete/athlete-sheet";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type { Clase } from "@/types/database.types";
import { DetalleClase, type AccionesDetalleClase } from "./detalle-clase";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import { estadoBloque } from "./linea-tiempo-dia";
import type { Agenda } from "./use-agenda";
import { useReloj } from "./use-reloj";

/** Spec GOZS-1750 §2: alto de la hoja asomada (incluye pie y zona segura). */
export const ALTO_PEEK = 250;
export type Snap = "peek" | "expandido";

/**
 * Decide a qué altura va la hoja al soltar el arrastre (spec §2): desde expandido, más de 80 px o más de
 * 0,5 px/ms hacia abajo → asomada; desde asomada, más de 60 px hacia abajo cierra y más de 60 hacia arriba
 * expande. `null` = cerrar.
 */
export function snapAlSoltar(snap: Snap, dy: number, ms: number): Snap | null {
  const velocidad = ms > 0 ? dy / ms : 0;
  if (snap === "expandido") return dy > 80 || velocidad > 0.5 ? "peek" : "expandido";
  if (dy > 60) return null;
  if (dy < -60) return "expandido";
  return "peek";
}

const minutos = (iso: string) => {
  const { hora, minuto } = parseHoraMinutoLocal(iso);
  return hora * 60 + minuto;
};
const aHora = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");

interface HojaClaseDiaProps {
  agenda: Agenda;
  detalle: AccionesDetalleClase;
}

/**
 * GOZS-1748 · Hoja inferior de la clase en la vista Día del celular (spec GOZS-1750 §2). Asomada (250 px, sin
 * velo: la línea de tiempo sigue tocable) o expandida (85dvh, con velo y foco atrapado). Se cierra arrastrando
 * hacia abajo, tocando el velo, con ✕, con Esc o con el botón Atrás del sistema. Solo para clases programadas:
 * una cancelada abre la hoja de detalle de siempre (motivo y «Des-cancelar»).
 */
export function HojaClaseDia({ agenda, detalle }: HojaClaseDiaProps) {
  const { seleccionada, sheetDetalleAbierto, setSheetDetalleAbierto } = agenda;
  const abierta = sheetDetalleAbierto && seleccionada?.estado === "PROGRAMADA";
  if (!abierta || !seleccionada) return null;
  return (
    <ContenidoHoja
      key={seleccionada.id}
      clase={seleccionada}
      agenda={agenda}
      detalle={detalle}
      cerrar={() => setSheetDetalleAbierto(false)}
    />
  );
}

interface ContenidoHojaProps {
  clase: Clase;
  agenda: Agenda;
  detalle: AccionesDetalleClase;
  cerrar: () => void;
}

function ContenidoHoja({ clase, agenda, detalle, cerrar }: ContenidoHojaProps) {
  const { isOnline, ahoraFijoMs, hoy } = agenda;
  const { anotados, abrirDialogoEditar, entrenadorNombre } = detalle;
  const [snap, setSnap] = React.useState<Snap>("peek");
  const [pasandoLista, setPasandoLista] = React.useState(false);
  const [arrastre, setArrastre] = React.useState(0);
  const expandido = snap === "expandido";
  const hojaRef = React.useRef<HTMLElement | null>(null);
  const tituloRef = React.useRef<HTMLHeadingElement | null>(null);
  const inicioArrastre = React.useRef<{ y: number; t: number } | null>(null);
  const arrastro = React.useRef(false);

  const cerrarRef = React.useRef(cerrar);
  cerrarRef.current = cerrar;

  // Cerrar por ✕, velo, Esc o arrastre: si la hoja sumó una entrada al historial, se saca con «Atrás».
  const cerrarHoja = React.useCallback(() => {
    if (typeof window !== "undefined" && window.history?.state?.__gozsHojaClase) window.history.back();
    else cerrarRef.current();
  }, []);

  // Botón Atrás del sistema: la hoja suma una entrada (conservando el estado del router) y «Atrás» la cierra.
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.history?.pushState) return;
    window.history.pushState({ ...(window.history.state ?? {}), __gozsHojaClase: true }, "");
    const alVolver = () => cerrarRef.current();
    window.addEventListener("popstate", alVolver);
    return () => window.removeEventListener("popstate", alVolver);
  }, []);

  // Foco: al título al abrir y de vuelta al bloque al cerrar. Sin pull-to-refresh mientras está abierta.
  React.useEffect(() => {
    const activo = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const disparador = activo && !hojaRef.current?.contains(activo) ? activo : null;
    tituloRef.current?.focus?.({ preventScroll: true });
    // Asomada: la clase elegida queda visible por encima de la hoja.
    const caja = disparador?.getBoundingClientRect?.();
    if (caja && typeof window !== "undefined" && caja.bottom > window.innerHeight - ALTO_PEEK - 16) {
      window.scrollBy?.({ top: caja.bottom - (window.innerHeight - ALTO_PEEK - 16), behavior: "smooth" });
    }
    const raiz = typeof document !== "undefined" ? document.documentElement : null;
    const antes = raiz?.style?.overscrollBehaviorY;
    if (raiz?.style) raiz.style.overscrollBehaviorY = "none";
    return () => {
      if (raiz?.style) raiz.style.overscrollBehaviorY = antes ?? "";
      disparador?.focus?.({ preventScroll: true });
    };
  }, []);

  // Expandida: foco atrapado y Esc (hook común de hojas). Asomada: Esc sin atrapar el foco.
  useAtraparFocoEnHoja(expandido, hojaRef, tituloRef, cerrarHoja);
  React.useEffect(() => {
    if (expandido || typeof window === "undefined") return;
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape") cerrarHoja();
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [expandido, cerrarHoja]);

  // Arrastre desde el agarre y la cabecera (Pointer Events propios; los botones de la cabecera no arrastran).
  const manejadoresArrastre = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement)?.closest?.("button:not([data-agarre])")) return;
      inicioArrastre.current = { y: e.clientY, t: e.timeStamp };
      arrastro.current = false;
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const ini = inicioArrastre.current;
      if (!ini) return;
      const dy = e.clientY - ini.y;
      // Se captura el puntero recién al arrastrar: capturarlo al apoyar desvía el `click` del agarre.
      if (Math.abs(dy) > 6 && !arrastro.current) {
        arrastro.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      setArrastre(Math.max(0, dy));
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const ini = inicioArrastre.current;
      inicioArrastre.current = null;
      setArrastre(0);
      // El `click` que el navegador manda tras soltar llega antes: después de él, el próximo toque vale.
      setTimeout(() => (arrastro.current = false), 0);
      if (!ini || !arrastro.current) return;
      const destino = snapAlSoltar(snap, e.clientY - ini.y, e.timeStamp - ini.t);
      if (destino === null) cerrarHoja();
      else setSnap(destino);
    },
    onPointerCancel: () => {
      inicioArrastre.current = null;
      setArrastre(0);
    },
  };

  const inicioMin = minutos(clase.inicio);
  const finMin = inicioMin + (clase.duracion_minutos || 60);
  const ahoraMin = useReloj((ms) => minutos(new Date(ms).toISOString()), ahoraFijoMs);
  const estado = estadoBloque(clase, inicioMin, finMin, agenda.dia === hoy ? ahoraMin : null);
  const confirmados = anotados.filter((r) => r.estado === "ANOTADO" || r.estado === "AUSENTE");
  const enEspera = anotados
    .filter((r) => r.estado === "EN_ESPERA")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const capacidad = clase.capacidad;
  const ocupados = confirmados.length;
  const tono = capacidad === null ? "success" : ocupados > capacidad ? "error" : ocupados === capacidad ? "warning" : "success";
  const nombre = NOMBRE_ACTIVIDAD[clase.actividad];
  const idTitulo = `hoja-clase-${clase.id}`;
  const ayudaOffline = `hoja-clase-offline-${clase.id}`;

  const pasarLista = () => {
    setPasandoLista(true);
    setSnap("expandido");
  };

  return (
    <>
      {expandido && <div className="s-hoja-dia__velo" onClick={cerrarHoja} aria-hidden="true" data-testid="class-sheet-scrim" />}
      <section
        ref={hojaRef}
        role="dialog"
        aria-modal={expandido ? "true" : undefined}
        aria-labelledby={idTitulo}
        className="s-hoja-dia"
        data-snap={snap}
        data-arrastrando={arrastre > 0 ? "true" : undefined}
        style={arrastre > 0 ? { transform: `translateY(${arrastre}px)` } : undefined}
        data-testid="class-detail-sheet"
      >
        <div className="s-hoja-dia__agarre" {...manejadoresArrastre}>
          <IconButton
            data-agarre
            className="s-hoja-dia__asa"
            aria-label={expandido ? "Achicar la hoja" : "Expandir la hoja"}
            onClick={() => {
              if (arrastro.current) {
                arrastro.current = false;
                return;
              }
              setSnap(expandido ? "peek" : "expandido");
            }}
            data-testid="class-sheet-handle"
          >
            <span className="s-hoja-dia__asa-barra" aria-hidden="true" />
          </IconButton>
        </div>
        <header className="s-hoja-dia__cab" {...manejadoresArrastre}>
          <div className="s-hoja-dia__cab-txt">
            <div className="s-hoja-dia__titulo-fila">
              <i className="s-hoja-dia__marca" data-actividad={clase.actividad === "FUNCIONAL" ? "funcional" : "boxeo"} aria-hidden="true" />
              <h2 ref={tituloRef} id={idTitulo} tabIndex={-1} className="s-hoja-dia__titulo">
                {nombre}
              </h2>
              {estado === "en-curso" && <Chip variant="success">En curso</Chip>}
              {estado === "finalizada" && <Chip icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}>Finalizada</Chip>}
            </div>
            <p className="s-hoja-dia__sub">
              {aHora(inicioMin)}–{aHora(finMin)}
              {entrenadorNombre && entrenadorNombre !== "Sin asignar" ? ` · ${entrenadorNombre}` : ""}
            </p>
          </div>
          <IconButton className="s-hoja-dia__cerrar" onClick={cerrarHoja} aria-label="Cerrar" data-testid="class-sheet-close">
            <X className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>
        </header>

        <div className="s-hoja-dia__cupos" data-testid="class-sheet-capacity">
          <div className="s-hoja-dia__cupos-fila">
            <span className="s-hoja-dia__cupos-txt">
              {capacidad !== null ? `${ocupados} de ${capacidad} cupos` : `${ocupados} anotados · sin límite`}
            </span>
            {capacidad !== null && (
              <span className="s-hoja-dia__libres">
                {ocupados > capacidad ? `${ocupados - capacidad} de sobrecupo` : `${capacidad - ocupados} libres`}
              </span>
            )}
          </div>
          {capacidad !== null && (
            <Progress value={ocupados} max={Math.max(capacidad, 1)} tone={tono} aria-label="Cupos ocupados de la clase" />
          )}
        </div>

        {expandido && (
          <div className="s-hoja-dia__lista" data-testid="class-sheet-summary">
            {pasandoLista ? (
              <DetalleClase seleccionada={clase} {...detalle} plano />
            ) : (
              <>
                <SeccionAnotados titulo="Anotados" reservas={confirmados} />
                {enEspera.length > 0 && <SeccionAnotados titulo="En espera" reservas={enEspera} espera />}
              </>
            )}
          </div>
        )}

        <footer className="s-hoja-dia__pie" data-snap={snap}>
          {!isOnline && (
            <p id={ayudaOffline} className="s-hoja-dia__ayuda">
              Disponible con conexión
            </p>
          )}
          <div className="s-hoja-dia__acciones">
            {expandido ? (
              <StudioButton
                type="button"
                variant="outline"
                className="s-hoja-dia__editar"
                onClick={() => abrirDialogoEditar(clase)}
                disabled={!isOnline}
                aria-describedby={!isOnline ? ayudaOffline : undefined}
                data-testid="edit-class-dialog-btn"
              >
                <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                Editar
              </StudioButton>
            ) : (
              <IconButton
                className="s-hoja-dia__editar-ic"
                onClick={() => abrirDialogoEditar(clase)}
                disabled={!isOnline}
                aria-label="Editar"
                aria-describedby={!isOnline ? ayudaOffline : undefined}
                data-testid="edit-class-dialog-btn"
              >
                <Pencil className="s-ic s-ic-20" aria-hidden="true" />
              </IconButton>
            )}
            <StudioButton
              type="button"
              className="s-hoja-dia__lista-btn"
              onClick={pasandoLista ? () => setPasandoLista(false) : pasarLista}
              disabled={!isOnline}
              aria-describedby={!isOnline ? ayudaOffline : undefined}
              data-testid="class-sheet-roll-call-btn"
            >
              <Check className="s-ic s-ic-16" aria-hidden="true" />
              {pasandoLista ? "Listo" : "Pasar lista"}
            </StudioButton>
          </div>
        </footer>
      </section>
    </>
  );
}

function SeccionAnotados({ titulo, reservas, espera = false }: { titulo: string; reservas: ReservaAgenda[]; espera?: boolean }) {
  return (
    <section className="s-hoja-dia__seccion" aria-label={titulo}>
      <h3 className="s-hoja-dia__seccion-tit">
        <span>{titulo}</span>
        <span>{reservas.length}</span>
      </h3>
      {reservas.length === 0 ? (
        <p className="s-hoja-dia__vacio">Nadie anotado todavía.</p>
      ) : (
        <ul className="s-hoja-dia__filas">
          {reservas.map((r, i) => (
            <li key={r.id} className="s-hoja-dia__fila" data-testid="student-row">
              <span className="s-hoja-dia__avatar" aria-hidden="true">
                {iniciales(r.alumno_nombre)}
              </span>
              <span className="s-hoja-dia__nombre">{r.alumno_nombre}</span>
              {espera ? (
                <Chip variant="warning" icon={<Hourglass className="s-ic s-ic-16" aria-hidden="true" />} data-testid="reservation-state-badge">
                  En espera #{i + 1}
                </Chip>
              ) : r.estado === "AUSENTE" ? (
                <Chip variant="error" icon={<X className="s-ic s-ic-16" aria-hidden="true" />} data-testid="reservation-state-badge">
                  Ausente
                </Chip>
              ) : (
                <Chip variant="success" icon={<Check className="s-ic s-ic-16" aria-hidden="true" />} data-testid="reservation-state-badge">
                  Confirmado
                </Chip>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
