"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, Check, CloudOff, Loader2, Trophy } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton } from "@/components/coach/glass";
import { horaLocal } from "@/lib/clases";
import { useClasesStore } from "@/store/use-clases-store";
import {
  RANKING_GENERAL_ID,
  ResultadoRanking,
  claveSugerido,
  resolverEstadoSincronizacionRanking,
  useRankingStore,
  type VistaRanking,
} from "@/store/use-ranking-store";
import { SESSION_ACTIONS, useOfflineQueueStore } from "@/store/use-offline-queue";
import { useSesionSincronizando } from "@/store/athlete/sesion-sincronizando";
import type { Clase, Ejercicio, Perfil, RankingPR } from "@/types/database.types";
import type { ReservaAgenda } from "@/store/use-clases-store";
import { type SortCol, type SortDir, TablaRanking } from "@/components/coach/ranking/tabla-ranking";
import { SelectoresRanking } from "@/components/coach/ranking/selectores-ranking";
import { ParticipantesRanking } from "@/components/coach/ranking/participantes-ranking";
import { SinClasificarRanking } from "@/components/coach/ranking/sin-clasificar";

export { CategoryChip } from "@/components/coach/ranking/tabla-ranking";

interface RankingFuncionalProps {
  initialClaseId?: string | null;
  initialEjercicioId?: string | null;
  alumnosDisponibles?: Perfil[];
  ejerciciosDisponibles?: Ejercicio[];
  clasesDisponibles?: Clase[];
  reservasDisponibles?: ReservaAgenda[];
  prsIniciales?: RankingPR[];
  /**
   * GOZS-1448: primera página de `vista_ranking` que leyó el servidor para la clase `claseId` (y el
   * ejercicio pedido, o el sugerido si no se pidió). Se vuelca al store y el navegador sigue desde su cursor.
   */
  vistaInicial?: { claseId: string | null; ejercicioId: string | null; vista: VistaRanking } | null;
  isLiveMode?: boolean;
  /** Error de la carga SSR (clases/reservas/PRs); se limpia al reintentar. */
  initialSyncError?: string | null;
}

export function RankingFuncional({
  initialClaseId,
  initialEjercicioId,
  alumnosDisponibles,
  ejerciciosDisponibles,
  clasesDisponibles,
  reservasDisponibles,
  prsIniciales,
  vistaInicial = null,
  isLiveMode = false,
  initialSyncError = null,
}: RankingFuncionalProps) {
  const { isOnline, isFlushing, pendingEvents } = useOfflineQueueStore();
  const syncingSessionId = useSesionSincronizando((s) => s.id);

  const {
    clases,
    agendaReservas,
    anotarAlumnoCoach,
  } = useClasesStore();

  const {
    claseIdSeleccionada,
    ejercicioIdSeleccionado,
    prs,
    perfilesActualizados,
    guardandoPrId,
    aviso,
    error,
    setClaseId,
    setEjercicioId,
    cargarVistaRanking,
    inscriptosPorClase,
    ejercicioSugerido,
    cargando,
    registrarPr,
    guardarFilaRegistro,
    actualizarPerfilAlumno,
    calcularRanking,
    limpiarAviso,
    syncError,
    ultimaSincronizacionAt,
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

  // Alumnos disponibles recibidos por props (sin fallback sintético)
  const todosAlumnos: Perfil[] = React.useMemo(() => {
    if (alumnosDisponibles && alumnosDisponibles.length > 0) {
      return alumnosDisponibles;
    }
    return [];
  }, [alumnosDisponibles]);

  const listaEjercicios: Ejercicio[] = React.useMemo(() => {
    if (ejerciciosDisponibles && ejerciciosDisponibles.length > 0) {
      return ejerciciosDisponibles;
    }
    return [];
  }, [ejerciciosDisponibles]);

  React.useEffect(() => {
    if (prsIniciales && prsIniciales.length > 0) {
      useRankingStore.setState((state) => {
        if (state.prs.length > 0) return state;
        return { prs: prsIniciales };
      });
    }
  }, [prsIniciales]);

  const listaClases = React.useMemo(() => {
    if (clasesDisponibles && clasesDisponibles.length > 0) {
      return clasesDisponibles;
    }
    if (clases && clases.length > 0) {
      return clases;
    }
    return [];
  }, [clasesDisponibles, clases]);

  // Selección de IDs activos. GOZS-1408: la clase de la URL manda; una clase guardada que ya no está en la
  // lista (fuera del rango) se ignora. La elección se guarda solo cuando el coach la cambia a mano.
  const claseValida = (id: string | null | undefined) =>
    id && listaClases.some((c) => c.id === id) ? id : null;
  const activeClaseId =
    claseValida(initialClaseId) ??
    claseValida(claseIdSeleccionada) ??
    (listaClases.find((c) => c.actividad === "FUNCIONAL" && c.estado === "PROGRAMADA")?.id ||
      listaClases[0]?.id ||
      null);

  // GOZS-1448: los inscriptos de la clase activa salen de `vista_ranking` (la del servidor para la primera
  // clase; las demás, del store). Sin vista (modo demo), las reservas recibidas o las de la agenda.
  const inscriptosVista = React.useMemo<ReservaAgenda[] | null>(() => {
    if (!activeClaseId) return null;
    const desdeVista =
      inscriptosPorClase[activeClaseId] ??
      (vistaInicial && vistaInicial.claseId === activeClaseId
        ? vistaInicial.vista.modo === "clase" ? vistaInicial.vista.reservas : []
        : undefined);
    if (!desdeVista) return null;
    const nombres = new Map(todosAlumnos.map((a) => [a.id, a.nombre_completo]));
    return desdeVista.map((r) => ({ ...r, alumno_nombre: nombres.get(r.alumno_id) || "Alumno" }) as ReservaAgenda);
  }, [activeClaseId, inscriptosPorClase, vistaInicial, todosAlumnos]);

  const reservasClase = React.useMemo(() => {
    if (inscriptosVista) return inscriptosVista;
    if (reservasDisponibles && reservasDisponibles.length > 0) {
      return reservasDisponibles;
    }
    if (agendaReservas && agendaReservas.length > 0) {
      return agendaReservas;
    }
    return [];
  }, [inscriptosVista, reservasDisponibles, agendaReservas]);

  const participantes = React.useMemo(() => {
    if (!activeClaseId) return [];
    return reservasClase.filter(
      (r) => r.clase_id === activeClaseId && (r.estado === "ANOTADO" || r.estado === "AUSENTE"),
    );
  }, [reservasClase, activeClaseId]);

  // GOZS-1408: con la clase sin inscriptos (o sin clases), el ranking es «general»: las mejores marcas
  // (v_prs) de los alumnos del coach. En dev no había reservas y el ranking se veía vacío con marcas.
  const modoGeneral = participantes.length === 0;

  // GOZS-1448: la primera página que trajo el servidor entra al store antes de que el efecto de carga
  // decida si pedir (este efecto va primero): así esa clase y ese ejercicio no se vuelven a pedir.
  const vistaSembradaRef = React.useRef(false);
  React.useEffect(() => {
    if (vistaSembradaRef.current || !isLiveMode || !vistaInicial || initialSyncError !== null) return;
    vistaSembradaRef.current = true;
    void cargarVistaRanking(vistaInicial.claseId, vistaInicial.ejercicioId, { inicial: vistaInicial.vista });
  }, [isLiveMode, vistaInicial, initialSyncError, cargarVistaRanking]);

  // Ejercicio por defecto: el que tiene más marcas entre los alumnos a la vista (los inscriptos, o todos
  // en el ranking general); si nadie tiene marcas, el criterio de siempre.
  const ejercicioConMasMarcas = React.useMemo(() => {
    const alumnosVista = modoGeneral ? null : new Set(participantes.map((p) => p.alumno_id));
    const enCatalogo = new Set(listaEjercicios.map((e) => e.id));
    const cuenta = new Map<string, number>();
    for (const p of prs) {
      if (p.clase_id !== RANKING_GENERAL_ID || !enCatalogo.has(p.ejercicio_id)) continue;
      if (alumnosVista && !alumnosVista.has(p.alumno_id)) continue;
      cuenta.set(p.ejercicio_id, (cuenta.get(p.ejercicio_id) ?? 0) + 1);
    }
    let mejor: string | null = null;
    for (const [id, n] of cuenta) if (!mejor || n > (cuenta.get(mejor) ?? 0)) mejor = id;
    return mejor;
  }, [prs, modoGeneral, participantes, listaEjercicios]);

  const ejercicioValido = (id: string | null | undefined) =>
    id && listaEjercicios.some((e) => e.id === id) ? id : null;
  // GOZS-1448: el ejercicio con más marcas lo elige `vista_ranking` para la clase (o el general).
  const claveSug = claveSugerido(activeClaseId);
  const sugeridoConocido =
    claveSug in ejercicioSugerido || (vistaInicial !== null && vistaInicial.claseId === activeClaseId && !vistaInicial.ejercicioId);
  const sugeridoServidor =
    claveSug in ejercicioSugerido
      ? ejercicioSugerido[claveSug]
      : vistaInicial && vistaInicial.claseId === activeClaseId && !vistaInicial.ejercicioId
        ? vistaInicial.vista.ejercicio_id
        : null;
  const ejercicioExplicito = ejercicioValido(initialEjercicioId) ?? ejercicioValido(ejercicioIdSeleccionado);
  const activeEjercicioId =
    ejercicioExplicito ??
    ejercicioValido(sugeridoServidor) ??
    ejercicioConMasMarcas ??
    (listaEjercicios.find((e) => e.nombre.toLowerCase().includes("dominadas con carga") || e.id === "ej-dominadas-c-carga")?.id ||
      listaEjercicios.find((e) => e.nombre.toLowerCase().includes("dominadas"))?.id ||
      listaEjercicios[0]?.id ||
      null);

  // GOZS-1448: una `vista_ranking` por clase y ejercicio; el store no repite una que leyó hace instantes
  // (ni la que trajo el servidor). Sin ejercicio elegido ni sugerido conocido, el servidor lo sugiere.
  const ejercicioAPedir = ejercicioExplicito ?? (sugeridoConocido ? activeEjercicioId : null);
  React.useEffect(() => {
    if (!isLiveMode) return;
    void cargarVistaRanking(activeClaseId, ejercicioAPedir);
  }, [isLiveMode, activeClaseId, ejercicioAPedir, cargarVistaRanking]);

  const claseActiva = React.useMemo(() => {
    return listaClases.find((c) => c.id === activeClaseId) ?? listaClases[0] ?? null;
  }, [listaClases, activeClaseId]);

  const ejercicioActivo = React.useMemo(() => {
    return (
      listaEjercicios.find((e) => e.id === activeEjercicioId) ??
      listaEjercicios[0] ??
      null
    );
  }, [listaEjercicios, activeEjercicioId]);


  // Alumnos que aún no participan para poder agregarlos
  const alumnosNoParticipantes = React.useMemo(() => {
    const idsEnClase = new Set(participantes.map((p) => p.alumno_id));
    return todosAlumnos.filter((a) => !idsEnClase.has(a.id));
  }, [todosAlumnos, participantes]);

  const [alumnoAnotarId, setAlumnoAnotarId] = React.useState<string>("");
  const [agregandoAlumno, setAgregandoAlumno] = React.useState<boolean>(false);

  // Estados locales para inputs de PR por alumno
  const [prInputs, setPrInputs] = React.useState<
    Record<string, { peso_kg: string; reps: string }>
  >({});

  // Estados locales para actualizar peso y sexo de alumno inline
  const [perfilInputs, setPerfilInputs] = React.useState<
    Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }>
  >({});

  // Estado de tracking de fila guardada localmente
  const [filasGuardadasLocal, setFilasGuardadasLocal] = React.useState<Record<string, boolean>>({});
  /** Dato rechazado al guardar una fila: se avisa sobre la tabla y se marca el campo. */
  const [errorFila, setErrorFila] = React.useState<{
    alumnoId: string;
    campo: "carga" | "peso";
    mensaje: string;
  } | null>(null);
  React.useEffect(() => setErrorFila(null), [activeClaseId, activeEjercicioId]);
  const conError = (alumnoId: string, campo: "carga" | "peso") =>
    errorFila?.alumnoId === alumnoId && errorFila.campo === campo
      ? { invalid: true, "aria-describedby": "ranking-error-fila" }
      : undefined;

  // Lo escrito y el «Guardado» son de una clase y un ejercicio: al cambiar cualquiera, la fila arranca de nuevo.
  React.useEffect(() => {
    setPrInputs({});
    setFilasGuardadasLocal({});
  }, [activeClaseId, activeEjercicioId]);

  // Sincronizar inputs de PR y perfil con valores existentes o prefill
  React.useEffect(() => {
    if (!activeClaseId || !activeEjercicioId) return;
    const nuevoMapPr: Record<string, { peso_kg: string; reps: string }> = {};
    const nuevoMapPerfil: Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }> = {};

    for (const part of participantes) {
      const prExistente = prs.find(
        (p) =>
          p.clase_id === activeClaseId &&
          p.alumno_id === part.alumno_id &&
          p.ejercicio_id === activeEjercicioId,
      );

      const alumno = todosAlumnos.find((a) => a.id === part.alumno_id);
      const perfilStore = perfilesActualizados[part.alumno_id];

      // PR input
      if (prExistente) {
        nuevoMapPr[part.alumno_id] = {
          peso_kg: String(prExistente.peso_kg),
          reps: String(prExistente.reps),
        };
      }

      // Perfil input
      const pesoCorp =
        perfilStore?.peso_corporal_kg ??
        alumno?.peso_corporal_kg ??
        undefined;
      const sexoVal =
        perfilStore?.sexo ??
        alumno?.sexo ??
        "M";

      nuevoMapPerfil[part.alumno_id] = {
        peso_corporal_kg: pesoCorp ? String(pesoCorp) : "",
        sexo: sexoVal,
      };
    }

    setPrInputs((prev) => ({ ...nuevoMapPr, ...prev }));
    setPerfilInputs((prev) => ({ ...nuevoMapPerfil, ...prev }));
  }, [activeClaseId, activeEjercicioId, participantes, prs, todosAlumnos, perfilesActualizados]);

  // Fila unificada de guardado rápido: persiste peso corporal, carga y reps simultáneamente
  const rechazarFila = (alumnoId: string, campo: "carga" | "peso", mensaje: string) => {
    const nombre = participantes.find((p) => p.alumno_id === alumnoId)?.alumno_nombre;
    setErrorFila({ alumnoId, campo, mensaje: nombre ? `${nombre}: ${mensaje}` : mensaje });
    document
      .querySelector<HTMLInputElement>(
        `[data-testid="${campo === "carga" ? "input-pr-peso" : "input-peso-corporal"}-${alumnoId}"]`,
      )
      ?.focus();
  };

  const handleGuardarFila = async (alumnoId: string) => {
    if (!activeClaseId || !activeEjercicioId) return;

    const inputVal = prInputs[alumnoId] ?? { peso_kg: "", reps: "1" };
    const perfilInput = perfilInputs[alumnoId] ?? { peso_corporal_kg: "", sexo: "M" };

    const pesoPr = parseFloat(inputVal.peso_kg);
    const repsPr = parseInt(inputVal.reps, 10) || 1;
    const pesoCorporal = perfilInput.peso_corporal_kg
      ? parseFloat(perfilInput.peso_corporal_kg)
      : undefined;
    const sexo = perfilInput.sexo;

    if (isNaN(pesoPr) || pesoPr < 0) {
      rechazarFila(alumnoId, "carga", "ingresá una carga de 0 kg o más.");
      return;
    }

    if (
      pesoCorporal !== undefined &&
      (isNaN(pesoCorporal) || pesoCorporal <= 0 || pesoCorporal > 500)
    ) {
      rechazarFila(alumnoId, "peso", "el peso corporal tiene que ser mayor a 0 y de hasta 500 kg.");
      return;
    }

    setErrorFila(null);
    const res = await guardarFilaRegistro({
      clase_id: activeClaseId,
      alumno_id: alumnoId,
      ejercicio_id: activeEjercicioId,
      peso_kg: pesoPr,
      reps: repsPr,
      peso_corporal_kg: pesoCorporal,
      sexo,
    });

    if (res.ok) {
      setFilasGuardadasLocal((prev) => ({ ...prev, [alumnoId]: true }));
    }
  };

  const handleAgregarParticipante = async () => {
    if (!activeClaseId || !alumnoAnotarId) return;
    setAgregandoAlumno(true);
    await anotarAlumnoCoach(activeClaseId, alumnoAnotarId, true);
    // GOZS-1448: el inscripto nuevo entra por la vista de la clase, no por la caché fresca.
    if (isLiveMode) void cargarVistaRanking(activeClaseId, activeEjercicioId, { forzar: true });
    setAlumnoAnotarId("");
    setAgregandoAlumno(false);
  };

  const rankingClaseId = modoGeneral ? RANKING_GENERAL_ID : activeClaseId;
  const ranking: ResultadoRanking = React.useMemo(() => {
    if (!rankingClaseId || !activeEjercicioId) {
      return { hombres: [], mujeres: [], sinClasificar: [] };
    }
    return calcularRanking({
      claseId: rankingClaseId,
      ejercicioId: activeEjercicioId,
      alumnos: todosAlumnos,
      reservas: modoGeneral ? undefined : participantes,
      prs,
      perfiles: perfilesActualizados,
    });
  }, [rankingClaseId, modoGeneral, activeEjercicioId, calcularRanking, todosAlumnos, participantes, prs, perfilesActualizados]);

  const participantesConRecord = React.useMemo(() => {
    if (!activeClaseId || !activeEjercicioId) return 0;
    const idsConPr = new Set(
      prs
        .filter((p) => p.clase_id === activeClaseId && p.ejercicio_id === activeEjercicioId)
        .map((p) => p.alumno_id),
    );
    return participantes.filter((p) => idsConPr.has(p.alumno_id)).length;
  }, [activeClaseId, activeEjercicioId, prs, participantes]);

  // Estado y accesibilidad por teclado en ordenamiento de columnas
  const [sortColHombres, setSortColHombres] = React.useState<SortCol>("ratio");
  const [sortDirHombres, setSortDirHombres] = React.useState<SortDir>("desc");

  const [sortColMujeres, setSortColMujeres] = React.useState<SortCol>("ratio");
  const [sortDirMujeres, setSortDirMujeres] = React.useState<SortDir>("desc");

  const handleSortHombres = (col: SortCol) => {
    if (sortColHombres === col) {
      setSortDirHombres((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColHombres(col);
      setSortDirHombres(col === "atleta" ? "asc" : "desc");
    }
  };

  const handleSortMujeres = (col: SortCol) => {
    if (sortColMujeres === col) {
      setSortDirMujeres((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColMujeres(col);
      setSortDirMujeres(col === "atleta" ? "asc" : "desc");
    }
  };

  const rankingHombresOrdenados = React.useMemo(() => {
    const list = [...ranking.hombres];
    list.sort((a, b) => {
      let diff = 0;
      if (sortColHombres === "ratio") diff = (a.ratio ?? 0) - (b.ratio ?? 0);
      else if (sortColHombres === "carga") diff = a.peso_kg - b.peso_kg;
      else if (sortColHombres === "peso_corporal") diff = (a.peso_corporal_kg ?? 0) - (b.peso_corporal_kg ?? 0);
      else if (sortColHombres === "atleta") diff = a.nombre_completo.localeCompare(b.nombre_completo);
      else if (sortColHombres === "posicion") diff = (a.posicion ?? 0) - (b.posicion ?? 0);
      return sortDirHombres === "asc" ? diff : -diff;
    });
    return list;
  }, [ranking.hombres, sortColHombres, sortDirHombres]);

  const rankingMujeresOrdenadas = React.useMemo(() => {
    const list = [...ranking.mujeres];
    list.sort((a, b) => {
      let diff = 0;
      if (sortColMujeres === "ratio") diff = (a.ratio ?? 0) - (b.ratio ?? 0);
      else if (sortColMujeres === "carga") diff = a.peso_kg - b.peso_kg;
      else if (sortColMujeres === "peso_corporal") diff = (a.peso_corporal_kg ?? 0) - (b.peso_corporal_kg ?? 0);
      else if (sortColMujeres === "atleta") diff = a.nombre_completo.localeCompare(b.nombre_completo);
      else if (sortColMujeres === "posicion") diff = (a.posicion ?? 0) - (b.posicion ?? 0);
      return sortDirMujeres === "asc" ? diff : -diff;
    });
    return list;
  }, [ranking.mujeres, sortColMujeres, sortDirMujeres]);

  // Selector de ejercicios (K35 controlado): el estado abierto sigue en la pantalla
  const [comboboxAbierto, setComboboxAbierto] = React.useState<boolean>(false);
  const comboboxRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (comboboxRef.current && !comboboxRef.current.contains(event.target as Node)) {
        setComboboxAbierto(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const opcionesEjercicio = React.useMemo(
    () =>
      listaEjercicios.map((e) => ({
        value: e.id,
        label: e.nombre,
        secondary: e.musculos_principales?.[0] ? (
          <span className="s-t-sec text-subtle-foreground">{e.musculos_principales[0]}</span>
        ) : undefined,
      })),
    [listaEjercicios],
  );

  const marcarFilaSinGuardar = (alumnoId: string) => {
    setFilasGuardadasLocal((prev) => ({ ...prev, [alumnoId]: false }));
    setErrorFila((prev) => (prev?.alumnoId === alumnoId ? null : prev));
  };

  return (
    <div className="space-y-6 pb-12" data-testid="ranking-funcional-view">
      {/* Cabecera y señal de sincronización */}
      <PageHeader
        title="Ranking"
        description="Cargá el récord de cada alumno; el ranking compara kg levantados por kg de peso corporal."
        actions={
          <div
            role="status"
            aria-live="polite"
            data-testid="ranking-sync-estado"
            data-estado={estadoSync.tipo}
            className="flex flex-wrap items-center gap-2"
          >
            {estadoSync.tipo === "sin-conexion" && (
              <StatusBadge variant="warning" icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}>
                Sin conexión · Ranking puede estar desactualizado
                {estadoSync.ultimaSincronizacionAt
                  ? ` (actualizado ${horaLocal(estadoSync.ultimaSincronizacionAt)})`
                  : ""}
              </StatusBadge>
            )}
            {estadoSync.tipo === "sincronizando" && (
              <StatusBadge variant="neutral" icon={<Loader2 className="s-ic s-ic-16" aria-hidden="true" />}>
                Sincronizando… · El ranking aún no refleja los últimos registros
              </StatusBadge>
            )}
          </div>
        }
      />

      {estadoSync.tipo === "error" && (
        <ErrorSeccion
          titulo="No pudimos actualizar el ranking."
          onReintentar={() => {
            setErrorInicial(null);
            void cargarVistaRanking(activeClaseId, activeEjercicioId, { forzar: true });
          }}
          testIdReintentar="ranking-sync-reintentar"
        />
      )}

      {/* Avisos y Errores */}
      {aviso && (
        <Alert variant="success" role="status" icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}>
          <div className="flex flex-1 items-center justify-between gap-3">
            <span className="s-t-body">{aviso}</span>
            <StudioButton variant="link" size="sm" onClick={limpiarAviso}>
              Descartar
            </StudioButton>
          </div>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive" icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}>
          <div className="flex flex-1 items-center justify-between gap-3">
            <span className="s-t-body">{error}</span>
            <StudioButton variant="link" size="sm" onClick={limpiarAviso}>
              Descartar
            </StudioButton>
          </div>
        </Alert>
      )}

      {/* Barra superior de Clase, Ejercicio y Sumar Alumno (Página 9) */}
      <SelectoresRanking
        activeClaseId={activeClaseId}
        setClaseId={setClaseId}
        listaClases={listaClases}
        reservasClase={reservasClase}
        comboboxRef={comboboxRef}
        opcionesEjercicio={opcionesEjercicio}
        ejercicioActivo={ejercicioActivo}
        setEjercicioId={setEjercicioId}
        comboboxAbierto={comboboxAbierto}
        setComboboxAbierto={setComboboxAbierto}
        alumnosNoParticipantes={alumnosNoParticipantes}
        alumnoAnotarId={alumnoAnotarId}
        setAlumnoAnotarId={setAlumnoAnotarId}
        agregandoAlumno={agregandoAlumno}
        handleAgregarParticipante={handleAgregarParticipante}
      />

      {/* SECCIÓN PARTICIPANTES: Fila Unificada de Guardado Rápido */}
      {claseActiva && ejercicioActivo && (
        <ParticipantesRanking
          participantesConRecord={participantesConRecord}
          participantes={participantes}
          errorFila={errorFila}
          todosAlumnos={todosAlumnos}
          prs={prs}
          claseActiva={claseActiva}
          ejercicioActivo={ejercicioActivo}
          prInputs={prInputs}
          perfilInputs={perfilInputs}
          filasGuardadasLocal={filasGuardadasLocal}
          guardandoPrId={guardandoPrId}
          setPerfilInputs={setPerfilInputs}
          marcarFilaSinGuardar={marcarFilaSinGuardar}
          conError={conError}
          setPrInputs={setPrInputs}
          handleGuardarFila={handleGuardarFila}
        />
      )}

      {/* Tablas de Ranking Relativo por Sexo (Página 9) */}
      {ejercicioActivo && (
        <div className="space-y-6">
          {modoGeneral && (
            <p role="status" data-testid="ranking-general-aviso" className="s-t-sec m-0 text-muted-foreground">
              {claseActiva ? "Esta clase no tiene alumnos anotados" : "No hay clases en las últimas cuatro semanas"}
              : se muestra el ranking general del ejercicio con la mejor marca de cada alumno.
            </p>
          )}
          {modoGeneral && isLiveMode && cargando && ranking.hombres.length + ranking.mujeres.length + ranking.sinClasificar.length === 0 ? (
            <div role="status" data-testid="ranking-cargando" className="space-y-2">
              <Skeleton shape="title" />
              <Skeleton shape="text" />
              <span className="sr-only">Cargando marcas</span>
            </div>
          ) : ranking.hombres.length === 0 && ranking.mujeres.length === 0 && ranking.sinClasificar.length === 0 && (
            <EmptyState
              role="status"
              data-testid="ranking-estado-vacio"
              icon={<Trophy className="s-ic s-ic-24" />}
              title="Todavía no hay ranking para mostrar"
              description={
                modoGeneral
                  ? "Ninguno de tus alumnos tiene una marca en este ejercicio. Elegí otro ejercicio o registrá marcas en una clase."
                  : "Nadie registró una marca para este ejercicio en esta clase. Cuando haya marcas de alumnos con sexo y peso corporal cargados, van a aparecer acá."
              }
            />
          )}
          <div className="grid gap-3 md:gap-4 lg:grid-cols-2">
            <TablaRanking
              titulo="Masculino"
              cardTestId="ranking-hombres-card"
              tableTestId="ranking-hombres-table"
              rowTestIdPrefix="ranking-row-m-"
              vacio="No hay marcas masculinas registradas aún para este ejercicio."
              items={rankingHombresOrdenados}
              sortCol={sortColHombres}
              sortDir={sortDirHombres}
              onSort={handleSortHombres}
            />
            <TablaRanking
              titulo="Femenino"
              cardTestId="ranking-mujeres-card"
              tableTestId="ranking-mujeres-table"
              rowTestIdPrefix="ranking-row-f-"
              vacio="No hay marcas femeninas registradas aún para este ejercicio."
              items={rankingMujeresOrdenadas}
              sortCol={sortColMujeres}
              sortDir={sortDirMujeres}
              onSort={handleSortMujeres}
            />
          </div>

          {/* ALUMNOS PENDIENTES DE PESO O SEXO */}
          {ranking.sinClasificar.length > 0 && (
            <SinClasificarRanking
              ranking={ranking}
              perfilInputs={perfilInputs}
              setPerfilInputs={setPerfilInputs}
              actualizarPerfilAlumno={actualizarPerfilAlumno}
            />
          )}
        </div>
      )}
    </div>
  );
}

