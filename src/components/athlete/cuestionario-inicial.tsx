"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { DEFAULT_ATHLETE_ID, useAthleteStore } from "@/store/use-athlete-store";
import { Check, CloudOff, TriangleAlert } from "@/components/athlete/icons";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { AlumnoCuestionarioInicial } from "@/types/database.types";
import {
  aRegistroCuestionario,
  DIAS_OPCIONES,
  EXPERIENCIAS,
  LUGARES,
  MINUTOS_OPCIONES,
  OBJETIVOS,
  RESPUESTAS_VACIAS,
  resumenCuestionario,
  validarCuestionario,
  ZONAS_LESION,
  type CampoCuestionario,
  type RespuestasCuestionario,
  type ZonaLesion,
} from "@/lib/cuestionario-inicial";

interface CuestionarioInicialProps {
  athleteId?: string;
  athleteName?: string;
  onComplete?: () => void;
  /** GOZS-1495: el coach lo pidió en el alta; la app no deja avanzar hasta enviarlo. */
  obligatorio?: boolean;
}

/** Cuestionario inicial del alumno (GOZS-1495): opciones cerradas, se envía una vez y no se edita. */
export function CuestionarioInicial({
  athleteId,
  athleteName,
  onComplete,
  obligatorio = false,
}: CuestionarioInicialProps) {
  const currentSession = useAthleteStore((s) => s.currentSession);
  const planAlumno = useAthleteStore((s) => s.planAlumno);
  const cuestionarioInicial = useAthleteStore((s) => s.cuestionarioInicial);
  const setCuestionarioInicial = useAthleteStore((s) => s.setCuestionarioInicial);
  const saveCuestionarioInicial = useAthleteStore((s) => s.saveCuestionarioInicial);
  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  const effectiveAthleteId =
    athleteId ||
    planAlumno?.alumnos?.[0]?.id ||
    (currentSession.studentId && currentSession.studentId !== DEFAULT_ATHLETE_ID
      ? currentSession.studentId
      : undefined);
  const effectiveAthleteName =
    athleteName ||
    planAlumno?.alumnos?.[0]?.nombre_completo ||
    (currentSession.studentId !== DEFAULT_ATHLETE_ID ? currentSession.studentName : "") ||
    "";

  const [r, setR] = React.useState<RespuestasCuestionario>(RESPUESTAS_VACIAS);
  const [errores, setErrores] = React.useState<Partial<Record<CampoCuestionario, string>>>({});
  const [comentarios, setComentarios] = React.useState("");
  const [isSaving, setIsSaving] = React.useState(false);
  const savingRef = React.useRef(false);
  const [feedbackMessage, setFeedbackMessage] = React.useState<string | null>(null);
  /** GOZS-1847: el guardado falló; se muestra el aviso de error con reintento. */
  const [errorGuardado, setErrorGuardado] = React.useState<string | null>(null);

  // Si ya lo envió desde otro dispositivo, el servidor manda: se muestra el resumen.
  React.useEffect(() => {
    let isMounted = true;
    async function fetchCuestionario() {
      try {
        if (!supabase || !effectiveAthleteId) return;
        const { data, error } = await supabase
          .from("alumno_cuestionario_inicial")
          .select("*")
          .eq("alumno_id", effectiveAthleteId)
          .maybeSingle();
        if (!error && data && isMounted) setCuestionarioInicial(data as AlumnoCuestionarioInicial);
      } catch {
        // Sin señal: se conserva el estado local (incluido un envío todavía en la cola).
      }
    }
    void fetchCuestionario();
    return () => {
      isMounted = false;
    };
  }, [effectiveAthleteId, setCuestionarioInicial]);

  const cambiar = (parcial: Partial<RespuestasCuestionario>) => {
    setR((prev) => ({ ...prev, ...parcial }));
    setErrores({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    const errs = validarCuestionario(r);
    setErrores(errs);
    if (Object.keys(errs).length > 0) {
      setFeedbackMessage("Faltan respuestas: revisá los campos marcados.");
      return;
    }
    if (!effectiveAthleteId) {
      setFeedbackMessage("No pudimos identificar tu perfil de alumno. Volvé a iniciar sesión para guardar.");
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    setFeedbackMessage(null);
    setErrorGuardado(null);
    let res: { success: boolean; error?: string };
    try {
      res = await saveCuestionarioInicial({
        alumno_id: effectiveAthleteId,
        ...aRegistroCuestionario(r),
        respuestas_extra: { comentarios: comentarios.trim(), completado_por: effectiveAthleteName },
      });
    } catch {
      res = { success: false };
    } finally {
      // Si el guardado lanza, el botón no queda trabado en «Guardando…».
      savingRef.current = false;
      setIsSaving(false);
    }
    if (res.success) {
      setFeedbackMessage("Listo, guardamos tus respuestas. Tu coach ya puede verlas.");
      onComplete?.();
    } else {
      setErrorGuardado(res.error || "Tus respuestas siguen acá. Reintentá.");
    }
  };

  const error = (campo: CampoCuestionario) =>
    errores[campo] ? (
      <p role="alert" className="a-pain a-alta a-t-sec m-0" data-testid={`cuestionario-error-${campo}`}>
        <span>{errores[campo]}</span>
      </p>
    ) : null;

  const opcion = (
    testId: string,
    activo: boolean,
    onClick: () => void,
    texto: React.ReactNode,
    /** Tarjeta de lista (`a-qgroup`); sin esto es un chip de `a-chips` (44 px). */
    tarjeta = false,
  ) => (
    <button
      key={testId}
      type="button"
      className={tarjeta ? "a-opt" : undefined}
      aria-pressed={activo}
      onClick={onClick}
      data-testid={testId}
    >
      {tarjeta ? (
        <span className="a-t-bs">
          {activo && <Check width={20} height={20} className="a-i a-ck" aria-hidden="true" />}
          {texto}
        </span>
      ) : (
        texto
      )}
    </button>
  );

  if (cuestionarioInicial?.completado_at) {
    const res = resumenCuestionario(cuestionarioInicial);
    const comentario =
      typeof cuestionarioInicial.respuestas_extra === "object" && cuestionarioInicial.respuestas_extra !== null
        ? String((cuestionarioInicial.respuestas_extra as Record<string, unknown>).comentarios || "")
        : "";
    const filas: Array<[string, string | null, string]> = [
      ["Objetivo", res.objetivo, "objetivo"],
      ["Experiencia entrenando", res.experiencia ?? "Sin dato", "experiencia"],
      ["Disponibilidad", res.disponibilidad, "dias"],
      ["Lesiones o molestias", res.lesiones, "molestias"],
      ["Lugar", res.lugar, "lugar"],
    ];
    if (comentario) filas.push(["Comentarios", comentario, "comentarios"]);
    return (
      <div className="a-cuest" data-testid="cuestionario-inicial-container">
        {feedbackMessage && (
          <p role="status" className="a-info a-t-sec" data-testid="cuestionario-feedback-msg">
            {feedbackMessage}
          </p>
        )}
        <section className="a-card a-cuest-cab a-cuest-cab--hecho">
          <div className="a-cuest-titulo">
            <h1 className="a-t-h">Cuestionario inicial</h1>
            <span className="a-chip a-ok a-t-label" data-testid="cuestionario-completado-badge">
              <Check width={12} height={12} className="a-i" /> Completado
            </span>
          </div>
          <p className="a-t-sec a-muted m-0">
            Tu coach ve estas respuestas en el Coach Studio. Si algo cambió, contáselo por el chat.
          </p>
        </section>
        <div className="flex flex-col gap-3" data-testid="cuestionario-resumen-card">
          {filas.map(([titulo, valor, clave]) => (
            <div key={clave} className="a-card a-cuest-fila">
              <span className="a-t-label a-muted">{titulo}</span>
              <span className="a-t-bs" data-testid={`cuestionario-resumen-${clave}`}>{valor || "Sin respuesta"}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="a-cuest" data-testid="cuestionario-inicial-container">
      <form onSubmit={handleSubmit} noValidate aria-busy={isSaving} className="flex flex-col gap-3">
        <section className="a-card a-cuest-cab">
          <h1 className="a-t-h" id="cuestionario-inicial-titulo">Cuestionario inicial</h1>
          {obligatorio ? (
            <span className="a-t-sec a-muted" data-testid="cuestionario-obligatorio-badge">
              Tu coach te pidió completarlo antes de empezar. Son 5 preguntas y se envía una sola vez.
            </span>
          ) : (
            <span className="a-t-sec a-muted" data-testid="cuestionario-opcional-badge">
              Opcional. No bloquea tu entrenamiento: ayuda a tu coach a ajustar el plan. Se envía una sola vez.
            </span>
          )}
        </section>

        <p className="a-eb a-t-label">1 · Objetivo</p>
        <div className="a-qgroup" role="group" aria-label="Objetivo">
          {OBJETIVOS.map((o) => opcion(`opt-objetivo-${o}`, r.objetivo === o, () => cambiar({ objetivo: o }), o, true))}
        </div>
        {error("objetivo")}
        {r.objetivo === "Otro" && (
          <>
            <label className="a-t-label" htmlFor="cuestionario-objetivo-detalle">¿Cuál es tu objetivo?</label>
            <input
              id="cuestionario-objetivo-detalle"
              className="a-fin a-t-body"
              value={r.objetivoDetalle}
              onChange={(e) => cambiar({ objetivoDetalle: e.target.value })}
              data-testid="input-objetivo-detalle"
            />
            {error("objetivoDetalle")}
          </>
        )}

        <p className="a-eb a-t-label">2 · Experiencia entrenando</p>
        <div className="a-qgroup" role="group" aria-label="Experiencia entrenando">
          {EXPERIENCIAS.map((x) =>
            opcion(`opt-experiencia-${x.id}`, r.experiencia === x.id, () => cambiar({ experiencia: x.id }), x.label, true),
          )}
        </div>
        {error("experiencia")}
        <label className="a-consent-check" data-testid="label-entrena-fuerza">
          <input
            type="checkbox"
            checked={r.entrenaFuerza}
            onChange={(e) => cambiar({ entrenaFuerza: e.target.checked })}
            data-testid="checkbox-entrena-fuerza"
          />
          <span className="a-t-sec">Entreno fuerza actualmente</span>
        </label>
        <label className="a-t-label" htmlFor="cuestionario-disciplina">Deporte o disciplina (opcional)</label>
        <input
          id="cuestionario-disciplina"
          className="a-fin a-t-body"
          value={r.disciplina}
          onChange={(e) => cambiar({ disciplina: e.target.value })}
          placeholder="Por ejemplo: fútbol, crossfit, natación."
          data-testid="input-disciplina"
        />

        <p className="a-eb a-t-label">3 · Disponibilidad</p>
        <p className="a-t-sec a-muted m-0">Días por semana</p>
        <div className="a-chips" role="group" aria-label="Días por semana">
          {DIAS_OPCIONES.map((n) => opcion(`opt-dias-${n}`, r.dias === n, () => cambiar({ dias: n }), n))}
        </div>
        {error("dias")}
        <p className="a-t-sec a-muted m-0">Minutos por sesión</p>
        <div className="a-chips" role="group" aria-label="Minutos por sesión">
          {MINUTOS_OPCIONES.map((n) => opcion(`opt-minutos-${n}`, r.minutos === n, () => cambiar({ minutos: n }), `${n} min`))}
        </div>
        {error("minutos")}

        <p className="a-eb a-t-label">4 · ¿Tenés lesiones o molestias?</p>
        <div className="a-chips" role="group" aria-label="Lesiones o molestias">
          {opcion("opt-lesiones-no", r.tieneLesiones === false, () => cambiar({ tieneLesiones: false }), "No")}
          {opcion("opt-lesiones-si", r.tieneLesiones === true, () => cambiar({ tieneLesiones: true }), "Sí")}
        </div>
        {error("lesiones")}
        {r.tieneLesiones === true && (
          <>
            <p className="a-t-sec a-muted m-0">Zona del cuerpo (podés marcar varias)</p>
            <div className="a-chips" role="group" aria-label="Zona del cuerpo">
              {ZONAS_LESION.map((z) => {
                const marcada = r.zonas.includes(z.id);
                const zonas: ZonaLesion[] = marcada ? r.zonas.filter((x) => x !== z.id) : [...r.zonas, z.id];
                return opcion(`opt-zona-${z.id}`, marcada, () => cambiar({ zonas }), z.label);
              })}
            </div>
            {error("zonas")}
            <label className="a-t-label" htmlFor="cuestionario-molestias">Contanos más (opcional)</label>
            <textarea
              id="cuestionario-molestias"
              rows={3}
              value={r.lesionesDetalle}
              onChange={(e) => cambiar({ lesionesDetalle: e.target.value })}
              placeholder="Por ejemplo: molestia lumbar en sentadilla pesada."
              className="a-fin a-t-body"
              data-testid="input-molestias"
            />
          </>
        )}

        <p className="a-eb a-t-label">5 · ¿Dónde entrenás?</p>
        <div className="a-chips" role="group" aria-label="Lugar">
          {LUGARES.map((l) => opcion(`opt-lugar-${l.id}`, r.lugar === l.id, () => cambiar({ lugar: l.id }), l.label))}
        </div>
        {error("lugar")}
        {r.lugar === "OTRO" && (
          <>
            <label className="a-t-label" htmlFor="cuestionario-lugar-detalle">¿Dónde?</label>
            <input
              id="cuestionario-lugar-detalle"
              className="a-fin a-t-body"
              value={r.lugarDetalle}
              onChange={(e) => cambiar({ lugarDetalle: e.target.value })}
              data-testid="input-lugar-detalle"
            />
            {error("lugarDetalle")}
          </>
        )}

        <label className="a-eb a-t-label" htmlFor="cuestionario-comentarios">
          Comentarios para tu coach (opcional)
        </label>
        <textarea
          id="cuestionario-comentarios"
          rows={3}
          value={comentarios}
          onChange={(e) => setComentarios(e.target.value)}
          placeholder="Por ejemplo: prefiero entrenar a la tarde."
          className="a-fin a-t-body"
          data-testid="input-comentarios"
        />

        <div className="a-cuest-pie">
          {errorGuardado ? (
            <div role="alert" className="a-cuest-aviso a-cuest-aviso--er" data-testid="cuestionario-feedback-msg">
              <TriangleAlert className="a-i" aria-hidden="true" />
              <div>
                <strong className="a-t-bs">No se pudieron guardar tus respuestas</strong>
                <span className="a-t-sec">{errorGuardado}</span>
              </div>
            </div>
          ) : feedbackMessage ? (
            <p role="alert" className="a-info a-t-sec" data-testid="cuestionario-feedback-msg">
              {feedbackMessage}
            </p>
          ) : null}
          {!isOnline && (
            <div role="status" className="a-cuest-aviso a-cuest-aviso--av" data-testid="cuestionario-sin-conexion">
              <CloudOff className="a-i" aria-hidden="true" />
              <div>
                <strong className="a-t-bs">Sin conexión</strong>
                <span className="a-t-sec">Tus respuestas quedan en el teléfono y se envían al volver la señal.</span>
              </div>
            </div>
          )}
          <button type="submit" disabled={isSaving} className="a-btn a-gym" data-testid="submit-cuestionario-btn">
            {isSaving ? "Guardando…" : errorGuardado ? "Reintentar" : "Enviar respuestas"}
          </button>
        </div>
      </form>
    </div>
  );
}
