"use client";

import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { Check, CloudOff, Download } from "@/components/athlete/icons";
import { usePresencia } from "@/components/athlete/use-presencia";
import { NOMBRE_ARCHIVO_ICS, generarIcsSemanal, primerDiaDelEvento, urlDescargaIcs } from "@/lib/calendario-ics";
import {
  DIAS_SEMANA,
  HORAS_FRECUENTES,
  HORA_POR_DEFECTO,
  alternarDia,
  compararConRutina,
  diasDeRutinaActiva,
  mismosDiasEntreno,
  moverHora,
  resumenDiasEntreno,
  type DiasEntreno,
} from "@/lib/dias-entreno";
import { fechaCorta } from "@/lib/fechas-ar";
import { useAthleteStore } from "@/store/use-athlete-store";
import { diasEntrenoDe, diasEntrenoSinEnviar, useDiasEntrenoStore } from "@/store/use-dias-entreno-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

type Novedad = { tipo: "ok" | "cola" | "error"; texto: string; desde?: string } | null;

const TITULO_ID = "dias-entreno-titulo";
const RESUMEN_ID = "dias-entreno-resumen";
const HORA_ID = "dias-entreno-hora";

/**
 * Hoja «¿Qué días vas a entrenar?» (Alumno · días y calendario).
 *
 * - Guardar es siempre lo primero. El archivo de calendario se ofrece recién cuando lo que está en
 *   pantalla ya está guardado, como acción secundaria.
 * - La hoja no promete avisos: el calendario del teléfono es solo una exportación y dice que no
 *   se actualiza solo.
 * - «Días guardados» es un aviso ok (`.v-aviso--ok`, tokens `--a-ok-*`) con la fecha del primer
 *   entrenamiento en formato «4 ene 2027» (v10 · pieza 05).
 * - Se cierra con la cruz, el gesto de fondo, Escape o Atrás (`AthleteSheet`): no hay otro botón de cerrar.
 * - Sin señal, lo elegido queda en el teléfono y viaja por la cola offline.
 */
export function DiasEntrenoSheet() {
  const abierta = useDiasEntrenoStore((s) => s.hojaAbierta);
  const abiertaEn = useDiasEntrenoStore((s) => s.hojaAbiertaEn);
  const cerrarHoja = useDiasEntrenoStore((s) => s.cerrarHoja);
  const alumnoId = useAthleteStore((s) => s.planAlumno?.alumnos[0]?.id ?? null);

  return (
    <AthleteSheet
      isOpen={abierta && Boolean(alumnoId)}
      onClose={cerrarHoja}
      title="¿Qué días vas a entrenar?"
      titleId={TITULO_ID}
      closeAriaLabel="Cerrar"
      dialogTestId="dias-entreno-hoja"
      closeTestId="dias-entreno-cerrar"
    >
      {alumnoId ? <ContenidoDiasEntreno key={abiertaEn ?? "hoja"} alumnoId={alumnoId} abiertaEn={abiertaEn} /> : null}
    </AthleteSheet>
  );
}

function ContenidoDiasEntreno({ alumnoId, abiertaEn }: { alumnoId: string; abiertaEn: string | null }) {
  const guardados = useDiasEntrenoStore((s) => diasEntrenoDe(s, alumnoId));
  const sinEnviar = useDiasEntrenoStore((s) => diasEntrenoSinEnviar(s));
  const uidCalendario = useDiasEntrenoStore((s) => s.uidCalendario);
  const guardar = useDiasEntrenoStore((s) => s.guardar);
  const diasRutina = useAthleteStore((s) => diasDeRutinaActiva(s.planAlumno));
  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  const [dias, setDias] = React.useState<number[]>(() => guardados?.dias ?? []);
  const [hora, setHora] = React.useState<string>(() => guardados?.hora ?? HORA_POR_DEFECTO);
  const [otraHora, setOtraHora] = React.useState<boolean>(() => !HORAS_FRECUENTES.includes(guardados?.hora ?? HORA_POR_DEFECTO));
  const [guardando, setGuardando] = React.useState(false);
  const [novedad, setNovedad] = React.useState<Novedad>(null);

  const sinDias = dias.length === 0;
  const enPantalla: DiasEntreno | null = sinDias ? null : { dias, hora };
  const sinCambios = mismosDiasEntreno(enPantalla, guardados);
  const quita = sinDias && guardados !== null;
  const bloqueado = guardando || sinCambios;

  const stepper = usePresencia(otraHora ? true : null, "--a-mo-sale-corta-dur");
  // El archivo se ofrece solo sobre lo que ya está guardado. La fecha sale de cuándo se abrió la hoja
  // (la fija el store al abrir): acá no se lee el reloj.
  const archivo =
    guardados && sinCambios && abiertaEn && uidCalendario
      ? generarIcsSemanal({ uid: uidCalendario, dias: guardados.dias, hora: guardados.hora, desde: new Date(abiertaEn) })
      : null;
  const exportar = usePresencia(archivo, "--a-mo-sale-corta-dur");

  const tocarDia = (iso: number) => {
    setDias((prev) => alternarDia(prev, iso));
    setNovedad(null);
  };
  const elegirHora = (h: string) => {
    setHora(h);
    setOtraHora(false);
    setNovedad(null);
  };
  const correrHora = (pasos: number) => {
    setHora((prev) => moverHora(prev, pasos));
    setNovedad(null);
  };

  const onGuardar = async () => {
    if (bloqueado) return;
    setGuardando(true);
    setNovedad(null);
    const resultado = await guardar(alumnoId, enPantalla);
    setGuardando(false);
    if (resultado === "rechazado") {
      setNovedad({
        tipo: "error",
        texto: enPantalla ? "No pudimos guardar tus días. Probá de nuevo." : "No pudimos quitar tus días. Probá de nuevo.",
      });
      return;
    }
    if (resultado === "en_cola") {
      setNovedad({ tipo: "cola", texto: "Guardado en este teléfono. Lo enviamos cuando vuelva la señal." });
      return;
    }
    if (!enPantalla) {
      setNovedad({ tipo: "ok", texto: "Listo, quitamos tus días." });
      return;
    }
    // Desde cuándo vale: el primer día elegido a partir de que se abrió la hoja (no se lee el reloj acá).
    const primero = abiertaEn ? primerDiaDelEvento(enPantalla.dias, new Date(abiertaEn)) : null;
    const desde = primero
      ? fechaCorta(`${primero.anio}-${String(primero.mes).padStart(2, "0")}-${String(primero.dia).padStart(2, "0")}`, "")
      : "";
    setNovedad({ tipo: "ok", texto: "Días guardados. Tu coach ya los ve.", desde: desde || undefined });
  };

  const rotulo = guardando
    ? quita
      ? "Quitando…"
      : "Guardando…"
    : quita
      ? "Quitar mis días"
      : guardados && sinCambios
        ? "Días guardados"
        : guardados
          ? "Guardar cambios"
          : "Guardar mis días";

  const resumen = quita ? "Sin días elegidos" : resumenDiasEntreno(dias, hora);
  const detalle = quita ? "Si los quitás, tu coach deja de verlos." : compararConRutina(dias.length, diasRutina);
  // Lo que quedó en la cola se dice mientras siga ahí, aunque la hoja se haya vuelto a abrir.
  const pendiente = novedad === null && sinEnviar && sinCambios;

  return (
    <div className="a-agenda-dias" data-testid="dias-entreno-contenido">
      <p className="a-t-sec a-muted a-agenda-dias__bajada" data-testid="dias-entreno-bajada">
        Tu coach los ve.
      </p>

      <div aria-label="Días de la semana" className="a-chips a-agenda-dias__semana" role="group">
        {DIAS_SEMANA.map((d) => (
          <button
            key={d.iso}
            type="button"
            aria-pressed={dias.includes(d.iso)}
            aria-label={d.nombre}
            onClick={() => tocarDia(d.iso)}
            data-testid={`dias-entreno-dia-${d.iso}`}
          >
            {d.corto}
          </button>
        ))}
      </div>

      <div className="a-agenda-dias__rotulo">
        <span className="a-t-label a-muted" id={HORA_ID}>
          A qué hora
        </span>
        {stepper.item && (
          <div
            className="a-mini-step a-agenda-dias__otra"
            role="group"
            aria-label="Otra hora"
            data-saliendo={stepper.saliendo ? "" : undefined}
          >
            <button type="button" aria-label="Media hora antes" onClick={() => correrHora(-1)} data-testid="dias-entreno-hora-menos">
              −
            </button>
            <span className="a-mini-val a-t-bs" aria-live="polite" data-testid="dias-entreno-hora-valor">
              {hora}
            </span>
            <button type="button" aria-label="Media hora después" onClick={() => correrHora(1)} data-testid="dias-entreno-hora-mas">
              +
            </button>
          </div>
        )}
      </div>
      <div aria-labelledby={HORA_ID} className="a-chips a-agenda-dias__horas" role="group">
        {HORAS_FRECUENTES.map((h) => (
          <button key={h} type="button" aria-pressed={!otraHora && hora === h} onClick={() => elegirHora(h)}>
            {h}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={otraHora}
          onClick={() => {
            setOtraHora(true);
            setNovedad(null);
          }}
          data-testid="dias-entreno-otra-hora"
        >
          Otra
        </button>
      </div>

      <div className="a-agenda-dias__resumen" id={RESUMEN_ID} aria-live="polite" data-testid="dias-entreno-resumen">
        <b className="a-t-bs">{resumen}</b>
        <small className="a-t-sec a-muted">{detalle}</small>
      </div>

      <button
        type="button"
        className="a-btn a-gym"
        onClick={() => void onGuardar()}
        disabled={bloqueado}
        aria-busy={guardando}
        aria-describedby={RESUMEN_ID}
        data-testid="dias-entreno-guardar"
      >
        {!guardando && guardados && sinCambios && <Check width={18} height={18} className="a-i" />}
        <span>{rotulo}</span>
      </button>

      <div className="a-agenda-dias__novedad" role="status" aria-live="polite" data-testid="dias-entreno-novedad">
        {novedad?.tipo === "error" ? null : novedad?.tipo === "ok" && novedad.desde ? (
          <span className="a-t-sec v-aviso v-aviso--ok" data-tipo="ok" data-testid="dias-entreno-ok">
            <Check width={16} height={16} className="a-i" />
            <span>
              {novedad.texto}{" "}
              <span data-testid="dias-entreno-desde">Vale desde el {novedad.desde}.</span>
            </span>
          </span>
        ) : novedad ? (
          <span className="a-t-sec" data-tipo={novedad.tipo}>
            {novedad.tipo === "cola" && <CloudOff width={16} height={16} className="a-i" />}
            {novedad.texto}
          </span>
        ) : pendiente ? (
          <span className="a-t-sec" data-tipo="cola">
            <CloudOff width={16} height={16} className="a-i" />
            {isOnline ? "Guardado en este teléfono. Todavía lo estamos enviando." : "Guardado en este teléfono. Lo enviamos cuando vuelva la señal."}
          </span>
        ) : !isOnline && !bloqueado ? (
          <span className="a-t-sec" data-tipo="cola">
            <CloudOff width={16} height={16} className="a-i" />
            Sin señal: lo guardamos en este teléfono y lo enviamos después.
          </span>
        ) : null}
      </div>
      {novedad?.tipo === "error" && (
        <div className="a-info a-t-sec a-agenda-dias__error" role="alert" data-testid="dias-entreno-error">
          <span>{novedad.texto}</span>
          <button type="button" className="a-link" onClick={() => void onGuardar()} data-testid="dias-entreno-reintentar">
            Reintentar
          </button>
        </div>
      )}

      {exportar.item && (
        <div className="a-agenda-dias__exportar" data-saliendo={exportar.saliendo ? "" : undefined} data-testid="dias-entreno-exportar">
          <span className="a-t-label a-muted">Si querés, también en tu calendario</span>
          <a
            className="a-btn a-soft"
            href={urlDescargaIcs(exportar.item)}
            download={NOMBRE_ARCHIVO_ICS}
            data-testid="dias-entreno-archivo"
          >
            <Download width={18} height={18} className="a-i" />
            <span>Guardar archivo de calendario</span>
          </a>
          <p className="a-t-sec a-muted">
            Abrí el archivo con tu calendario (Google, Apple, Outlook u otro). Si después cambiás tus días, tu calendario no se
            actualiza solo: borrá el evento anterior y guardá el archivo de nuevo.
          </p>
        </div>
      )}
    </div>
  );
}
