"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { AlertCircle, AlertTriangle, Check, ChevronLeft, CloudOff, Plus, X } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton, StudioIconButton, StudioInput, StudioSelect, StudioTabs } from "@/components/coach/glass";
import { claveDia, horaLocal } from "@/lib/clases";
import { PASO_PESO_PREDETERMINADO } from "@/lib/paso-peso";
import { cn } from "@/lib/utils";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  RANKING_GENERAL_ID,
  claveSugerido,
  resolverEstadoSincronizacionRanking,
  useRankingStore,
  type ActividadRanking,
  type RankingCalculadoItem,
  type VistaRanking,
} from "@/store/use-ranking-store";
import { SESSION_ACTIONS, useOfflineQueueStore } from "@/store/use-offline-queue";
import { useSesionSincronizando } from "@/store/athlete/sesion-sincronizando";
import type { Clase, Ejercicio, Perfil } from "@/types/database.types";

/**
 * GOZS-1588: Ranking de Studio en el celular (mockup aprobado en GOZS-1587). El entrenador carga récords en
 * vivo, durante la clase: actividad → clase/ejercicio → "Cargar récord" → alumno → carga y reps → Guardar.
 * Un alumno sin la actividad se puede cargar igual: el servidor (`registrar_marca_ranking`) lo inscribe en el
 * x1 mensual con la primera cuota becada. La web (`RankingFuncional`) no cambia.
 */

export const ACTIVIDADES_RANKING: ReadonlyArray<{ value: ActividadRanking; label: string; testId: string }> = [
  { value: "FUNCIONAL", label: "Funcional", testId: "ranking-actividad-funcional" },
  { value: "BOXEO", label: "Boxeo", testId: "ranking-actividad-boxeo" },
  { value: "RUTINAS", label: "Plan", testId: "ranking-actividad-plan" },
];

const NOMBRE_ACTIVIDAD: Record<string, string> = { FUNCIONAL: "Funcional", BOXEO: "Boxeo", RUTINAS: "Plan" };
const GENERAL = "";

/** Actividades del alumno según el directorio (`vista_alumnos.actividades`). */
export function actividadesDe(a: Perfil | undefined): string[] {
  const lista = (a as (Perfil & { actividades?: unknown }) | undefined)?.actividades;
  return Array.isArray(lista) ? lista.filter((x): x is string => typeof x === "string") : [];
}

/** Texto del aviso de inscripción automática (mockup GOZS-1587). */
export function textoInscripcion(actividad: ActividadRanking): string {
  return actividad === "RUTINAS"
    ? "Se guarda el récord y se lo inscribe en el plan mensual online. La primera cuota queda becada; desde el segundo mes se cobra normal."
    : `Se guarda el récord y se lo inscribe en ${NOMBRE_ACTIVIDAD[actividad]} x1. La primera cuota queda becada; desde el segundo mes se cobra normal.`;
}

/** Campo vacío no es 0: `null` si no hay un número válido. Acepta coma decimal. */
function aNumero(texto: string): number | null {
  const limpio = texto.trim().replace(",", ".");
  if (limpio === "") return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

const fmtKg = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const fmtRatio = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");

function etiquetaClase(c: Clase): string {
  const d = new Date(`${claveDia(c.inicio)}T12:00:00`);
  const dia = d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
  const mes = d.toLocaleDateString("es-AR", { month: "short" }).replace(".", "");
  return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} ${d.getDate()} ${mes} · ${horaLocal(c.inicio)}`;
}

function ajustar(texto: string, delta: number, min: number): string {
  const n = aNumero(texto) ?? 0;
  return String(Math.max(min, Math.round((n + delta) * 100) / 100));
}

function Stepper({
  etiqueta,
  unidad,
  valor,
  onValor,
  paso: delta,
  min,
  testId,
  decimal,
}: {
  etiqueta: string;
  unidad: string;
  valor: string;
  onValor: (v: string) => void;
  paso: number;
  min: number;
  testId: string;
  decimal: boolean;
}) {
  const pasoTxt = fmtKg.format(delta);
  const botonCls =
    "grid h-14 size-14 shrink-0 place-items-center rounded-2xl border-[1.5px] border-border bg-background font-mono text-base font-bold [touch-action:manipulation] select-none active:bg-muted";
  return (
    <div>
      <span className="mb-2 block text-sm text-muted-foreground">{etiqueta}</span>
      <div className="flex items-center gap-2">
        <Button
            variant="ghost"
          type="button"
          className={botonCls}
          aria-label={`Restar ${pasoTxt} ${unidad}`}
          data-testid={`${testId}-menos`}
          onClick={() => onValor(ajustar(valor, -delta, decimal ? 0 : 1))}
        >
          −{pasoTxt}
        </Button>
        <label className="flex min-h-[72px] flex-1 flex-col items-center justify-center rounded-2xl border-[1.5px] border-border px-2">
          <Input
            data-testid={testId}
            aria-label={etiqueta}
            inputMode={decimal ? "decimal" : "numeric"}
            enterKeyHint="done"
            autoComplete="off"
            value={valor}
            placeholder="0"
            onChange={(e) => onValor(e.target.value)}
            className="h-auto w-full border-0 bg-transparent text-center font-mono text-4xl shadow-none font-bold tabular-nums text-foreground outline-none"
          />
          <span className="text-sm text-muted-foreground">{unidad}</span>
        </label>
        <Button
            variant="ghost"
          type="button"
          className={botonCls}
          aria-label={`Sumar ${pasoTxt} ${unidad}`}
          data-testid={`${testId}-mas`}
          onClick={() => onValor(ajustar(valor, delta, decimal ? 0 : 1))}
        >
          +{pasoTxt}
        </Button>
      </div>
    </div>
  );
}

export interface RankingMovilProps {
  alumnosDisponibles?: Perfil[];
  ejerciciosDisponibles?: Ejercicio[];
  clasesDisponibles?: Clase[];
  vistaInicial?: { claseId: string | null; ejercicioId: string | null; vista: VistaRanking } | null;
  isLiveMode?: boolean;
  initialSyncError?: string | null;
}

type Paso = "elegir" | "cargar";

export function RankingMovil({
  alumnosDisponibles = [],
  ejerciciosDisponibles = [],
  clasesDisponibles = [],
  vistaInicial = null,
  isLiveMode = false,
  initialSyncError = null,
}: RankingMovilProps) {
  const { isOnline, isFlushing, pendingEvents } = useOfflineQueueStore();
  const syncingSessionId = useSesionSincronizando((s) => s.id);
  const {
    prs,
    perfilesActualizados,
    inscriptosPorClase,
    ejercicioSugerido,
    cargarVistaRanking,
    calcularRanking,
    registrarMarcaRanking,
    guardandoPrId,
    syncError,
    ultimaSincronizacionAt,
    error,
    aviso,
    limpiarAviso,
  } = useRankingStore();
  const [errorInicial, setErrorInicial] = React.useState<string | null>(initialSyncError);

  const estadoSync = resolverEstadoSincronizacionRanking({
    isOnline,
    isFlushing,
    hasPendingSeries: pendingEvents.some((e) => SESSION_ACTIONS.includes(e.action)),
    syncingSessionId,
    syncError: syncError ?? errorInicial,
    ultimaSincronizacionAt,
  });

  const [actividad, setActividad] = React.useState<ActividadRanking>("FUNCIONAL");
  const [claseId, setClaseId] = React.useState<string>(GENERAL);
  const [ejercicioElegido, setEjercicioElegido] = React.useState<string | null>(null);

  // "Plan" (rutinas online) no tiene clases: solo ranking general.
  const clases = React.useMemo(
    () => clasesDisponibles.filter((c) => c.actividad === actividad && c.estado !== "CANCELADA"),
    [clasesDisponibles, actividad],
  );
  const activeClaseId = clases.some((c) => c.id === claseId) ? claseId : GENERAL;
  const claseVista = activeClaseId || null;

  // La primera página que leyó el servidor entra al store (como en la web) antes de pedir otra.
  const sembrada = React.useRef(false);
  React.useEffect(() => {
    if (sembrada.current || !isLiveMode || !vistaInicial || initialSyncError !== null) return;
    sembrada.current = true;
    void cargarVistaRanking(vistaInicial.claseId, vistaInicial.ejercicioId, { inicial: vistaInicial.vista });
  }, [isLiveMode, vistaInicial, initialSyncError, cargarVistaRanking]);

  const ejercicioValido = (id: string | null | undefined) =>
    id && ejerciciosDisponibles.some((e) => e.id === id) ? id : null;
  const claveSug = claveSugerido(claseVista);
  const sugerido = claveSug in ejercicioSugerido ? ejercicioSugerido[claveSug] : null;
  const ejercicioId = ejercicioValido(ejercicioElegido) ?? ejercicioValido(sugerido) ?? ejerciciosDisponibles[0]?.id ?? null;
  const ejercicioAPedir = ejercicioValido(ejercicioElegido) ?? (claveSug in ejercicioSugerido ? ejercicioId : null);

  React.useEffect(() => {
    if (!isLiveMode) return;
    void cargarVistaRanking(claseVista, ejercicioAPedir);
  }, [isLiveMode, claseVista, ejercicioAPedir, cargarVistaRanking]);

  const alumnosPorId = React.useMemo(() => new Map(alumnosDisponibles.map((a) => [a.id, a])), [alumnosDisponibles]);
  const tieneActividad = React.useCallback(
    (alumnoId: string) => actividadesDe(alumnosPorId.get(alumnoId)).includes(actividad),
    [alumnosPorId, actividad],
  );

  const participantes = React.useMemo(
    () =>
      claseVista
        ? (inscriptosPorClase[claseVista] ?? []).filter((r) => r.estado === "ANOTADO" || r.estado === "AUSENTE")
        : [],
    [claseVista, inscriptosPorClase],
  );
  const modoClase = participantes.length > 0;
  const idsParticipantes = React.useMemo(() => new Set(participantes.map((p) => p.alumno_id)), [participantes]);

  // Ranking general de la actividad: las mejores marcas de los alumnos que la tienen.
  const ranking = React.useMemo(() => {
    if (!ejercicioId) return { hombres: [], mujeres: [], sinClasificar: [] };
    const r = calcularRanking({
      claseId: modoClase && claseVista ? claseVista : RANKING_GENERAL_ID,
      ejercicioId,
      alumnos: alumnosDisponibles,
      reservas: modoClase ? (participantes as never) : undefined,
    });
    if (modoClase) return r;
    const deLaActividad = (i: RankingCalculadoItem) => tieneActividad(i.alumno_id);
    const posiciones = (lista: RankingCalculadoItem[]) =>
      lista.filter(deLaActividad).map((i, n) => ({ ...i, posicion: n + 1 }));
    return {
      hombres: posiciones(r.hombres),
      mujeres: posiciones(r.mujeres),
      sinClasificar: r.sinClasificar.filter(deLaActividad),
    };
    // `prs` y `perfilesActualizados` cambian el resultado de calcularRanking.
  }, [ejercicioId, modoClase, claseVista, alumnosDisponibles, participantes, calcularRanking, tieneActividad, prs, perfilesActualizados]);
  const conRecord = ranking.hombres.length + ranking.mujeres.length + ranking.sinClasificar.length;

  // ── Carga de récord ──────────────────────────────────────────────────────────────────────────
  const [hojaAbierta, setHojaAbierta] = React.useState(false);
  const [paso, setPaso] = React.useState<Paso>("elegir");
  const [busqueda, setBusqueda] = React.useState("");
  const [alumnoId, setAlumnoId] = React.useState<string | null>(null);
  const [carga, setCarga] = React.useState("");
  const [reps, setReps] = React.useState("1");
  const [pesoCorporal, setPesoCorporal] = React.useState("");
  const [sexo, setSexo] = React.useState<"" | "M" | "F">("");
  const [errorCarga, setErrorCarga] = React.useState<string | null>(null);
  const [guardando, setGuardando] = React.useState(false);
  const [resaltado, setResaltado] = React.useState<string | null>(null);
  const [confirmacion, setConfirmacion] = React.useState<string | null>(null);

  const alumnoElegido = alumnoId ? alumnosPorId.get(alumnoId) : undefined;
  const perfilElegido = alumnoId ? perfilesActualizados[alumnoId] : undefined;
  const sexoConocido = perfilElegido?.sexo ?? (alumnoElegido?.sexo === "M" || alumnoElegido?.sexo === "F" ? alumnoElegido.sexo : null);

  const elegirAlumno = (id: string) => {
    const a = alumnosPorId.get(id);
    const previo = ejercicioId
      ? prs.find((p) => p.alumno_id === id && p.ejercicio_id === ejercicioId && p.clase_id === RANKING_GENERAL_ID)
      : undefined;
    setAlumnoId(id);
    setCarga(previo ? String(previo.peso_kg) : "");
    setReps(previo ? String(previo.reps) : "1");
    const peso = perfilesActualizados[id]?.peso_corporal_kg ?? a?.peso_corporal_kg ?? null;
    setPesoCorporal(peso ? String(peso) : "");
    setSexo("");
    setErrorCarga(null);
    setPaso("cargar");
  };

  const abrirCarga = (id?: string) => {
    setBusqueda("");
    setErrorCarga(null);
    if (id) elegirAlumno(id);
    else {
      setAlumnoId(null);
      setPaso("elegir");
    }
    setHojaAbierta(true);
  };

  const alumnosFiltrados = React.useMemo(() => {
    const q = busqueda.trim().toLocaleLowerCase("es");
    const lista = q ? alumnosDisponibles.filter((a) => a.nombre_completo.toLocaleLowerCase("es").includes(q)) : alumnosDisponibles;
    return [...lista].sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, "es"));
  }, [alumnosDisponibles, busqueda]);

  const guardar = async () => {
    if (guardando || !alumnoId || !ejercicioId) return;
    const kg = aNumero(carga);
    const repsN = aNumero(reps);
    const corp = aNumero(pesoCorporal);
    if (kg === null || kg <= 0) return setErrorCarga("Ingresá la carga en kg (mayor a 0).");
    if (repsN === null || !Number.isInteger(repsN) || repsN < 1 || repsN > 100) {
      return setErrorCarga("Las repeticiones van de 1 a 100.");
    }
    if (pesoCorporal.trim() !== "" && (corp === null || corp < 20 || corp > 500)) {
      return setErrorCarga("El peso corporal va de 20 a 500 kg.");
    }
    if (!sexoConocido && sexo === "") return setErrorCarga("Elegí la categoría del alumno.");
    setErrorCarga(null);
    setGuardando(true);
    const sinActividad = !tieneActividad(alumnoId);
    const res = await registrarMarcaRanking({
      alumno_id: alumnoId,
      ejercicio_id: ejercicioId,
      actividad,
      peso_kg: kg,
      reps: repsN,
      clase_id: modoClase && idsParticipantes.has(alumnoId) ? claseVista : null,
      peso_corporal_kg: corp ?? undefined,
      sexo: sexo === "" ? undefined : sexo,
    });
    setGuardando(false);
    if (!res.ok) {
      setErrorCarga(res.error ?? "No se pudo guardar el récord.");
      return;
    }
    const nombre = alumnoElegido?.nombre_completo ?? "El alumno";
    // Inscripción: el alumno ya figura con la actividad en el directorio (y en el ranking de la actividad).
    if (res.inscripto || (res.encolado && sinActividad)) {
      useCoachStudioStore.setState((s) => ({
        alumnos: s.alumnos.map((a) =>
          a.id === alumnoId && !actividadesDe(a).includes(actividad)
            ? ({ ...a, actividades: [...actividadesDe(a), actividad] } as Perfil)
            : a,
        ),
      }));
    }
    setConfirmacion(
      res.encolado
        ? `Récord de ${nombre} guardado sin conexión: se sube al reconectar.`
        : res.inscripto
          ? `Récord de ${nombre} guardado. Quedó inscripto en ${NOMBRE_ACTIVIDAD[actividad]} con la primera cuota becada.`
          : `Récord de ${nombre} guardado.`,
    );
    setResaltado(alumnoId);
    setHojaAbierta(false);
    if (isLiveMode && !res.encolado) void cargarVistaRanking(claseVista, ejercicioId, { forzar: true });
  };

  const opcionesClase = [
    { value: GENERAL, label: "Todas (ranking general)" },
    ...clases.map((c) => ({ value: c.id, label: etiquetaClase(c) })),
  ];
  const opcionesEjercicio = ejerciciosDisponibles.map((e) => ({ value: e.id, label: e.nombre }));
  const nombreActividad = NOMBRE_ACTIVIDAD[actividad];

  const fila = (item: RankingCalculadoItem, sinClasificar = false) => (
    <li key={item.alumno_id}>
      <Button
            variant="ghost"
        type="button"
        data-testid={`ranking-movil-fila-${item.alumno_id}`}
        data-resaltado={resaltado === item.alumno_id ? "true" : undefined}
        onClick={() => abrirCarga(item.alumno_id)}
        className={cn(
          "flex h-auto min-h-16 w-full items-center justify-start gap-3 rounded-none border-b border-border px-1 py-2 text-left [touch-action:manipulation] select-none active:bg-muted",
          resaltado === item.alumno_id && "bg-muted",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-full border border-border text-sm font-semibold tabular-nums",
            item.posicion === 1 && "border-foreground bg-foreground text-background",
          )}
        >
          {sinClasificar ? "–" : item.posicion}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground">{item.nombre_completo}</span>
          <span className="block text-sm text-muted-foreground">
            {sinClasificar
              ? item.motivo_exclusion === "SIN_PESO_CORPORAL"
                ? "Falta el peso corporal"
                : item.motivo_exclusion === "SIN_SEXO"
                  ? "Falta la categoría"
                  : "Faltan peso y categoría"
              : `${fmtKg.format(item.peso_corporal_kg ?? 0)} kg corp.`}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block tabular-nums">
            <span className="text-lg font-bold text-foreground">{fmtKg.format(item.peso_kg)} kg</span>
            <span className="text-sm text-muted-foreground"> × {item.reps}</span>
          </span>
          {item.ratio !== null && (
            <span className="mt-0.5 inline-block rounded-full border border-border px-2 text-xs font-semibold tabular-nums">
              {fmtRatio.format(item.ratio)}×
            </span>
          )}
        </span>
      </Button>
    </li>
  );

  const seccion = (titulo: string, items: RankingCalculadoItem[], testId: string) =>
    items.length === 0 ? null : (
      <section data-testid={testId} aria-label={titulo}>
        <h3 className="px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</h3>
        <ol className="m-0 list-none p-0">
          {items.map((i) => fila(i))}
        </ol>
      </section>
    );

  return (
    <div className="space-y-4 pb-24" data-testid="ranking-funcional-view" data-vista="movil">
      <PageHeader
        title="Ranking"
        description="Kg levantados por kg de peso corporal."
        actions={
        <div
          role="status"
          aria-live="polite"
          data-testid="ranking-sync-estado"
          data-estado={estadoSync.tipo}
          className="flex flex-wrap items-center justify-end gap-2"
        >
          {estadoSync.tipo === "sincronizando" && <StatusBadge variant="neutral">Sincronizando…</StatusBadge>}
          {estadoSync.tipo === "error" && (
            <>
              <StatusBadge variant="danger" title={estadoSync.mensaje} icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}>
                No se pudo actualizar
              </StatusBadge>
              <StudioButton
                type="button"
                size="sm"
                variant="outline"
                data-testid="ranking-sync-reintentar"
                onClick={() => {
                  setErrorInicial(null);
                  void cargarVistaRanking(claseVista, ejercicioId, { forzar: true });
                }}
              >
                Reintentar
              </StudioButton>
            </>
          )}
        </div>
        }
      />

      {estadoSync.tipo === "sin-conexion" && (
        <Alert variant="warning" data-testid="ranking-movil-offline" icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}>
          <span className="s-t-body">Sin conexión · el récord se guarda y se sube después</span>
        </Alert>
      )}

      {(confirmacion || aviso) && (
        <Alert variant="success" role="status" data-testid="ranking-movil-confirmacion" icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}>
          <div className="flex flex-1 items-center justify-between gap-3">
            <span className="s-t-body">{confirmacion ?? aviso}</span>
            <StudioButton
              variant="link"
              size="sm"
              onClick={() => {
                setConfirmacion(null);
                limpiarAviso();
              }}
            >
              Descartar
            </StudioButton>
          </div>
        </Alert>
      )}
      {error && !hojaAbierta && (
        <Alert variant="destructive" icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}>
          <div className="flex flex-1 items-center justify-between gap-3">
            <span className="s-t-body">{error}</span>
            <StudioButton variant="link" size="sm" onClick={limpiarAviso}>
              Descartar
            </StudioButton>
          </div>
        </Alert>
      )}

      <StudioTabs<ActividadRanking>
        value={actividad}
        onChange={(v) => {
          setActividad(v);
          setClaseId(GENERAL);
          setResaltado(null);
        }}
        aria-label="Actividad del ranking"
        data-testid="ranking-actividad"
        options={ACTIVIDADES_RANKING.map((a) => ({ value: a.value, label: a.label, testId: a.testId }))}
      />

      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Clase</span>
          <StudioSelect
            aria-label="Clase"
            data-testid="clase-select"
            value={activeClaseId}
            onValueChange={(v) => setClaseId(v)}
            options={opcionesClase}
          />
        </label>
        <label className="grid gap-1" data-testid="ejercicio-combobox">
          <span className="text-xs text-muted-foreground">Ejercicio</span>
          <StudioSelect
            aria-label="Ejercicio"
            data-testid="ejercicio-select"
            value={ejercicioId}
            onValueChange={(v) => setEjercicioElegido(v || null)}
            options={opcionesEjercicio}
            placeholder="Elegí un ejercicio"
          />
        </label>
      </div>

      <div>
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <span className="font-semibold text-foreground" data-testid="ranking-movil-total">
            {conRecord} con récord
          </span>
          <span className="text-sm text-muted-foreground">kg ÷ peso corporal</span>
        </div>
        {conRecord === 0 ? (
          <p role="status" data-testid="ranking-estado-vacio" className="py-8 text-center text-muted-foreground">
            {ejercicioId
              ? `Nadie de ${nombreActividad} tiene un récord en este ejercicio. Cargá el primero.`
              : "Elegí un ejercicio para ver el ranking."}
          </p>
        ) : (
          <>
            {seccion("Masculino", ranking.hombres, "ranking-movil-masculino")}
            {seccion("Femenino", ranking.mujeres, "ranking-movil-femenino")}
            {ranking.sinClasificar.length > 0 && (
              <section aria-label="Sin clasificar" data-testid="ranking-movil-sin-clasificar">
                <h3 className="px-1 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Falta completar el perfil
                </h3>
                <ul className="m-0 list-none p-0">
                  {ranking.sinClasificar.map((i) => fila(i, true))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      <div className="sticky bottom-[calc(72px+env(safe-area-inset-bottom,0px))] z-10">
        <StudioButton
          type="button"
          block
          size="lg"
          className="min-h-14"
          data-testid="ranking-movil-cargar"
          disabled={!ejercicioId}
          onClick={() => abrirCarga()}
        >
          <Plus className="s-ic s-ic-20" aria-hidden="true" />
          Cargar récord
        </StudioButton>
      </div>

      <Sheet open={hojaAbierta} onOpenChange={setHojaAbierta}>
        <SheetContent
          side="bottom"
          hideClose
          layout="sections"
          aria-labelledby="ranking-movil-hoja-titulo"
          data-testid="ranking-movil-hoja"
          className="flex max-h-[92dvh] flex-col rounded-t-3xl"
        >
          <div className="flex items-center gap-2 px-4 pb-2 pt-4">
            {paso === "cargar" && (
              <StudioIconButton aria-label="Volver a elegir alumno" size="lg" onClick={() => setPaso("elegir")}>
                <ChevronLeft className="s-ic s-ic-20" aria-hidden="true" />
              </StudioIconButton>
            )}
            <SheetTitle id="ranking-movil-hoja-titulo" className="flex-1">
              {paso === "elegir" ? "¿De quién es el récord?" : "Cargar récord"}
            </SheetTitle>
            <StudioIconButton aria-label="Cerrar" size="lg" data-testid="ranking-movil-cerrar" onClick={() => setHojaAbierta(false)}>
              <X className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>
          </div>

          {paso === "elegir" ? (
            <div className="flex min-h-0 flex-1 flex-col px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
              <StudioInput
                busqueda
                size="lg"
                aria-label="Buscar alumno"
                placeholder="Buscar alumno"
                data-testid="ranking-movil-buscar"
                value={busqueda}
                onValueChange={setBusqueda}
              />
              {alumnosFiltrados.length === 0 ? (
                <p role="status" data-testid="ranking-movil-no-alumno" className="py-6 text-center text-muted-foreground">
                  {busqueda.trim()
                    ? `No hay ningún alumno que se llame «${busqueda.trim()}». Solo se cargan récords de alumnos: primero dalo de alta.`
                    : "Todavía no tenés alumnos. Solo se cargan récords de alumnos: primero dalo de alta."}
                </p>
              ) : (
                <ul className="m-0 mt-2 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain p-0">
                  {alumnosFiltrados.map((a) => {
                    const acts = actividadesDe(a);
                    const sin = !acts.includes(actividad);
                    return (
                      <li key={a.id}>
                        <Button
            variant="ghost"
                          type="button"
                          data-testid={`ranking-movil-alumno-${a.id}`}
                          onClick={() => elegirAlumno(a.id)}
                          className="flex h-auto min-h-16 w-full items-center justify-start gap-3 rounded-none border-b border-border py-2 text-left [touch-action:manipulation] select-none active:bg-muted"
                        >
                          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">
                            {iniciales(a.nombre_completo)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">{a.nombre_completo}</span>
                            <span className="block truncate text-sm text-muted-foreground">
                              {acts.map((x) => NOMBRE_ACTIVIDAD[x] ?? x).join(" · ") || "Sin actividades"}
                            </span>
                          </span>
                          {sin && (
                            <span
                              data-testid={`ranking-movil-sin-actividad-${a.id}`}
                              className="shrink-0 rounded-full border border-warning-soft-border bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-soft-foreground"
                            >
                              Sin {nombreActividad}
                            </span>
                          )}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4">
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-muted font-semibold">
                    {iniciales(alumnoElegido?.nombre_completo ?? "")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold text-foreground" data-testid="ranking-movil-alumno-elegido">
                      {alumnoElegido?.nombre_completo}
                    </span>
                    <span className="block truncate text-sm text-muted-foreground">
                      {actividadesDe(alumnoElegido).map((x) => NOMBRE_ACTIVIDAD[x] ?? x).join(" · ")}
                    </span>
                  </span>
                  <StudioButton variant="link" onClick={() => setPaso("elegir")}>
                    Cambiar
                  </StudioButton>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full border border-border bg-muted px-3 py-1.5">{nombreActividad}</span>
                  <span className="rounded-full border border-border bg-muted px-3 py-1.5">
                    {ejerciciosDisponibles.find((e) => e.id === ejercicioId)?.nombre}
                  </span>
                </div>
                {alumnoId && !tieneActividad(alumnoId) && (
                  <div role="note" data-testid="ranking-movil-aviso-inscripcion" className="s-aviso s-aviso--aviso">
                    <AlertTriangle className="s-ic s-ic-20" aria-hidden="true" />
                    <div>
                      <p className="m-0 font-semibold">
                        {alumnoElegido?.nombre_completo.split(/\s+/)[0]} no tiene {nombreActividad}
                      </p>
                      <p className="m-0">{textoInscripcion(actividad)}</p>
                    </div>
                  </div>
                )}
                <Stepper
                  etiqueta="Carga"
                  unidad="kg"
                  valor={carga}
                  onValor={setCarga}
                  paso={PASO_PESO_PREDETERMINADO}
                  min={0}
                  testId="ranking-movil-carga"
                  decimal
                />
                <Stepper etiqueta="Repeticiones" unidad="reps" valor={reps} onValor={setReps} paso={1} min={1} testId="ranking-movil-reps" decimal={false} />
                <label className="grid gap-2">
                  <span className="text-sm text-muted-foreground">Peso corporal (kg)</span>
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    size="lg"
                    aria-label="Peso corporal"
                    data-testid="ranking-movil-peso-corporal"
                    placeholder="Ej: 72,5"
                    value={pesoCorporal}
                    onChange={(e) => setPesoCorporal(e.target.value)}
                    className="text-base"
                  />
                </label>
                {!sexoConocido && (
                  <label className="grid gap-2">
                    <span className="text-sm text-muted-foreground">Categoría (falta en el perfil)</span>
                    <Select
                      size="lg"
                      aria-label="Categoría"
                      data-testid="ranking-movil-sexo"
                      value={sexo}
                      onChange={(e) => setSexo(e.target.value as "" | "M" | "F")}
                    >
                      <option value="">Elegí…</option>
                      <option value="M">Masculino</option>
                      <option value="F">Femenino</option>
                    </Select>
                  </label>
                )}
                {errorCarga && (
                  <p role="alert" data-testid="ranking-movil-error" className="m-0 text-sm font-medium text-destructive">
                    {errorCarga}
                  </p>
                )}
              </div>
              <div className="border-t border-border px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
                <StudioButton
                  type="button"
                  block
                  size="lg"
                  className="min-h-14"
                  data-testid="ranking-movil-guardar"
                  loading={guardando || guardandoPrId === alumnoId}
                  disabled={guardando}
                  onClick={guardar}
                >
                  Guardar récord
                </StudioButton>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
