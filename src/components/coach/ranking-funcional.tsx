"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Field } from "@/components/ui/field";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronsUpDown,
  CloudOff,
  Loader2,
  Trophy,
  Users,
} from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StudioButton } from "@/components/coach/glass";
import { claveDia, horaLocal } from "@/lib/clases";
import { cn } from "@/lib/utils";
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

/**
 * Chip semántico neutro de categoría (Masculino / Femenino).
 * Garantiza contraste de color >= 4.5:1 (WCAG AA) en modo claro y oscuro,
 * sin recurrir a tonalidades pastel inaccesibles.
 */
export function CategoryChip({
  categoria,
  className,
}: {
  categoria: "Masculino" | "Femenino" | "M" | "F";
  className?: string;
}) {
  const isMale = categoria === "Masculino" || categoria === "M";
  const label = isMale ? "Masculino" : "Femenino";
  return (
    <span
      data-testid={`chip-categoria-${isMale ? "masculino" : "femenino"}`}
      className={cn(
        "s-chip inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold select-none border",
        "border-neutral-soft-border bg-neutral-soft text-neutral-soft-foreground",
        className,
      )}
    >
      {label}
    </span>
  );
}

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

type SortCol = "posicion" | "atleta" | "carga" | "peso_corporal" | "ratio";
type SortDir = "asc" | "desc";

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
        title="Ranking funcional"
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
            {estadoSync.tipo === "error" && (
              <>
                <StatusBadge
                  variant="danger"
                  title={estadoSync.mensaje}
                  icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                >
                  No se pudo actualizar el ranking
                </StatusBadge>
                <StudioButton
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="ranking-sync-reintentar"
                  onClick={() => {
                    setErrorInicial(null);
                    void cargarVistaRanking(activeClaseId, activeEjercicioId, { forzar: true });
                  }}
                >
                  Reintentar
                </StudioButton>
              </>
            )}
          </div>
        }
      />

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
      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-12">
        {/* Selector de Clase */}
        <Field label="Clase" htmlFor="select-clase" className="lg:col-span-5">
          <Select
            id="select-clase"
            data-testid="clase-select"
            value={activeClaseId ?? ""}
            onChange={(e) => setClaseId(e.target.value || null)}
          >
            <option value="">-- Seleccionar una clase --</option>
            {listaClases.map((c) => {
              const fecha = claveDia(c.inicio);
              const hora = horaLocal(c.inicio);
              const insc = reservasClase.filter((r) => r.clase_id === c.id && r.estado === "ANOTADO").length;
              return (
                <option key={c.id} value={c.id}>
                  {(() => {
                    const d = new Date(`${fecha}T12:00:00`);
                    const dia = d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
                    const mes = d.toLocaleDateString("es-AR", { month: "short" }).replace(".", "");
                    const act = c.actividad.charAt(0) + c.actividad.slice(1).toLowerCase();
                    return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} ${d.getDate()} ${mes} · ${hora} · ${act} (${insc})`;
                  })()}
                </option>
              );
            })}
          </Select>
        </Field>

        {/* Selector de Ejercicio */}
        <Field label="Ejercicio" htmlFor="select-ejercicio" className="lg:col-span-4">
          <div ref={comboboxRef} data-testid="ejercicio-combobox">
            <Combobox
              id="select-ejercicio"
              data-testid="ejercicio-select"
              panelTestId="ejercicio-combobox-dropdown"
              searchTestId="ejercicio-combobox-input"
              options={opcionesEjercicio}
              value={ejercicioActivo?.id ?? null}
              onValueChange={(id) => setEjercicioId(id)}
              open={comboboxAbierto}
              onOpenChange={setComboboxAbierto}
              placeholder="-- Seleccionar ejercicio --"
              searchPlaceholder="Buscar ejercicio..."
              searchLabel="Buscar ejercicio"
              emptyText="No se encontraron ejercicios"
              allowNone
              noneLabel="-- Ninguno / Deseleccionar --"
            />
          </div>
        </Field>

        {/* Selector Sumar Alumno */}
        <div className="flex justify-end lg:col-span-3">
          {alumnosNoParticipantes.length > 0 ? (
            <div className="flex w-full items-center gap-2">
              <Select
                data-testid="add-student-select"
                aria-label="Sumar alumno"
                value={alumnoAnotarId}
                onChange={(e) => setAlumnoAnotarId(e.target.value)}
                className="min-w-0 flex-1"
              >
                <option value="">Sumar alumno</option>
                {alumnosNoParticipantes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre_completo}
                  </option>
                ))}
              </Select>
              <StudioButton
                variant="outline"
                disabled={!alumnoAnotarId}
                loading={agregandoAlumno}
                onClick={handleAgregarParticipante}
                data-testid="add-student-btn"
              >
                {agregandoAlumno ? "Sumando…" : "Sumar"}
              </StudioButton>
            </div>
          ) : (
            <StudioButton variant="outline" block disabled data-testid="add-student-btn">
              Sumar alumno
            </StudioButton>
          )}
        </div>
      </div>

      {/* SECCIÓN PARTICIPANTES: Fila Unificada de Guardado Rápido */}
      {claseActiva && ejercicioActivo && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-baseline gap-2 border-b border-border p-4 lg:px-5">
            <CardTitle className="s-t-bs">Participantes</CardTitle>
            <p className="s-t-sec m-0 tabular-nums text-subtle-foreground">
              {participantesConRecord} de {participantes.length} con récord cargado
            </p>
          </div>

          {errorFila && (
            <div className="p-4 pb-0 lg:px-5">
              <Alert
                id="ranking-error-fila"
                variant="destructive"
                icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                data-testid="ranking-error-fila"
              >
                {errorFila.mensaje}
              </Alert>
            </div>
          )}

          {participantes.length === 0 ? (
            <EmptyState
              bordered={false}
              icon={<Users className="s-ic s-ic-24" />}
              title="Todavía no hay alumnos anotados en esta clase."
              description="Usá el selector superior para sumar alumnos y registrar sus marcas."
            />
          ) : (
            <Table stacked embedded data-testid="participants-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Alumno</TableHead>
                  <TableHead>Categoría</TableHead>
                  <TableHead>Peso corporal</TableHead>
                  <TableHead>Carga</TableHead>
                  <TableHead>Reps</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {participantes.map((part) => {
                  const alumno = todosAlumnos.find((a) => a.id === part.alumno_id);
                  const prExistente = prs.find(
                    (p) =>
                      p.clase_id === claseActiva.id &&
                      p.alumno_id === part.alumno_id &&
                      p.ejercicio_id === ejercicioActivo.id,
                  );

                  const inputVal = prInputs[part.alumno_id] ?? {
                    peso_kg: prExistente ? String(prExistente.peso_kg) : "",
                    reps: prExistente ? String(prExistente.reps) : "1",
                  };

                  const perfilInput = perfilInputs[part.alumno_id] ?? {
                    peso_corporal_kg: alumno?.peso_corporal_kg ? String(alumno.peso_corporal_kg) : "",
                    sexo: alumno?.sexo ?? "M",
                  };

                  const estaGuardado =
                    filasGuardadasLocal[part.alumno_id] ||
                    Boolean(
                      prExistente &&
                        String(prExistente.peso_kg) === inputVal.peso_kg &&
                        String(prExistente.reps) === inputVal.reps,
                    );

                  const isSaving = guardandoPrId === part.alumno_id;

                  return (
                    <TableRow key={part.id} data-testid={`student-row-${part.alumno_id}`}>
                      {/* Alumno */}
                      <TableCell className="s-tabla__principal">
                        <span className="s-t-strong block text-foreground">{part.alumno_nombre}</span>
                        {part.estado !== "ANOTADO" && (
                          <StatusBadge variant="neutral">
                            {part.estado === "AUSENTE" ? "Ausente" : part.estado}
                          </StatusBadge>
                        )}
                      </TableCell>

                      {/* Categoría (Select neutro de Masculino / Femenino) */}
                      <TableCell data-rot="Categoría">
                        <Select
                          size="sm"
                          aria-label={`Categoría de ${part.alumno_nombre}`}
                          data-testid={`select-categoria-${part.alumno_id}`}
                          value={perfilInput.sexo}
                          onChange={(e) => {
                            const nuevoSexo = e.target.value as "M" | "F";
                            setPerfilInputs((prev) => ({
                              ...prev,
                              [part.alumno_id]: {
                                ...perfilInput,
                                sexo: nuevoSexo,
                              },
                            }));
                            marcarFilaSinGuardar(part.alumno_id);
                          }}
                        >
                          <option value="M">Masculino</option>
                          <option value="F">Femenino</option>
                        </Select>
                      </TableCell>

                      {/* Peso Corporal */}
                      <TableCell data-rot="Peso corporal">
                        <NumberField
                          align="end"
                          unit="kg"
                          invalid={Boolean(conError(part.alumno_id, "peso"))}
                          control={
                            <Input
                              type="number"
                              step="0.5"
                              min="1"
                              placeholder="65"
                              aria-label={`Peso corporal de ${part.alumno_nombre}`}
                              data-testid={`input-peso-corporal-${part.alumno_id}`}
                              {...conError(part.alumno_id, "peso")}
                              value={perfilInput.peso_corporal_kg}
                              onChange={(e) => {
                                const nuevoVal = e.target.value;
                                setPerfilInputs((prev) => ({
                                  ...prev,
                                  [part.alumno_id]: {
                                    ...perfilInput,
                                    peso_corporal_kg: nuevoVal,
                                  },
                                }));
                                marcarFilaSinGuardar(part.alumno_id);
                              }}
                            />
                          }
                        />
                      </TableCell>

                      {/* Carga (PR peso en kg) */}
                      <TableCell data-rot="Carga">
                        <NumberField
                          align="end"
                          unit="kg"
                          invalid={Boolean(conError(part.alumno_id, "carga"))}
                          control={
                            <Input
                              type="number"
                              step="0.5"
                              min="0"
                              placeholder="0"
                              aria-label={`Carga de ${part.alumno_nombre} en kg`}
                              data-testid={`input-pr-peso-${part.alumno_id}`}
                              {...conError(part.alumno_id, "carga")}
                              value={inputVal.peso_kg}
                              onChange={(e) => {
                                const nuevoVal = e.target.value;
                                setPrInputs((prev) => ({
                                  ...prev,
                                  [part.alumno_id]: {
                                    ...inputVal,
                                    peso_kg: nuevoVal,
                                  },
                                }));
                                marcarFilaSinGuardar(part.alumno_id);
                              }}
                            />
                          }
                        />
                      </TableCell>

                      {/* Reps */}
                      <TableCell data-rot="Reps">
                        <NumberField
                          control={
                            <Input
                              type="number"
                              step="1"
                              min="1"
                              placeholder="1"
                              aria-label={`Reps de ${part.alumno_nombre}`}
                              data-testid={`input-pr-reps-${part.alumno_id}`}
                              value={inputVal.reps}
                              onChange={(e) => {
                                const nuevoVal = e.target.value;
                                setPrInputs((prev) => ({
                                  ...prev,
                                  [part.alumno_id]: {
                                    ...inputVal,
                                    reps: nuevoVal,
                                  },
                                }));
                                marcarFilaSinGuardar(part.alumno_id);
                              }}
                            />
                          }
                        />
                      </TableCell>

                      {/* Botón Único de Guardado / Guardado (Página 9) */}
                      <TableCell className="s-tabla__accion text-right">
                        {estaGuardado ? (
                          <Button
                            size="sm"
                            variant="outline"
                            done
                            data-testid={`save-pr-btn-${part.alumno_id}`}
                            data-state="guardado"
                            disabled={isSaving}
                            onClick={() => handleGuardarFila(part.alumno_id)}
                          >
                            <Check className="s-ic s-ic-16" aria-hidden="true" />
                            {isSaving ? "Guardando..." : "Guardado"}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="default"
                            disabled={isSaving || !inputVal.peso_kg}
                            onClick={() => handleGuardarFila(part.alumno_id)}
                            data-testid={`save-pr-btn-${part.alumno_id}`}
                            data-state="guardar"
                          >
                            {isSaving ? "Guardando..." : "Guardar"}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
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
            <Card className="overflow-hidden">
              <div className="s-aviso s-aviso--aviso rounded-none border-0 border-b">
                <AlertTriangle className="s-ic s-ic-20" aria-hidden="true" />
                <div>
                  <CardTitle className="s-t-bs text-warning-soft-foreground">
                    Alumnos con PR registrado pero pendientes de clasificación ({ranking.sinClasificar.length})
                  </CardTitle>
                  <p className="s-t-sec text-muted-foreground">
                    Tienen marca, pero les falta cargar sexo y/o peso corporal: el ranking se calcula como carga ÷
                    peso corporal y separa por sexo. Completalos en la ficha del alumno o pedile que los cargue en su
                    onboarding.
                  </p>
                </div>
              </div>
              <Table compact stacked embedded>
                <TableHeader>
                  <TableRow>
                    <TableHead>Alumno</TableHead>
                    <TableHead className="text-right">PR (kg)</TableHead>
                    <TableHead>Motivo</TableHead>
                    <TableHead>Cargar Datos</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ranking.sinClasificar.map((sc) => {
                    const perfilInput = perfilInputs[sc.alumno_id] ?? {
                      peso_corporal_kg: sc.peso_corporal_kg ? String(sc.peso_corporal_kg) : "",
                      sexo: sc.sexo ?? "M",
                    };

                    return (
                      <TableRow key={sc.alumno_id}>
                        <TableCell className="s-tabla__principal s-t-strong">{sc.nombre_completo}</TableCell>
                        <TableCell data-rot="PR (kg)" className="s-t-num text-right">
                          {sc.peso_kg} kg
                        </TableCell>
                        <TableCell data-rot="Motivo">
                          <StatusBadge variant="warning">
                            {sc.motivo_exclusion === "SIN_PESO_CORPORAL"
                              ? "Falta peso"
                              : sc.motivo_exclusion === "SIN_SEXO"
                              ? "Falta sexo"
                              : "Faltan peso y sexo"}
                          </StatusBadge>
                        </TableCell>
                        <TableCell data-rot="Cargar Datos">
                          <div className="flex flex-wrap items-center gap-2">
                            <NumberField
                              align="end"
                              unit="kg"
                              control={
                                <Input
                                  type="number"
                                  step="0.5"
                                  min="1"
                                  placeholder="Peso kg"
                                  value={perfilInput.peso_corporal_kg}
                                  onChange={(e) =>
                                    setPerfilInputs((prev) => ({
                                      ...prev,
                                      [sc.alumno_id]: {
                                        ...perfilInput,
                                        peso_corporal_kg: e.target.value,
                                      },
                                    }))
                                  }
                                />
                              }
                            />
                            <Select
                              size="sm"
                              value={perfilInput.sexo}
                              onChange={(e) =>
                                setPerfilInputs((prev) => ({
                                  ...prev,
                                  [sc.alumno_id]: {
                                    ...perfilInput,
                                    sexo: e.target.value as "M" | "F",
                                  },
                                }))
                              }
                            >
                              <option value="M">Masculino</option>
                              <option value="F">Femenino</option>
                            </Select>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                const peso = parseFloat(perfilInput.peso_corporal_kg);
                                if (peso > 0) {
                                  await actualizarPerfilAlumno(sc.alumno_id, peso, perfilInput.sexo);
                                }
                              }}
                            >
                              Clasificar
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

type FilaRanking = ResultadoRanking["hombres"][number];

const ETIQUETA_ORDEN: Record<SortCol, string> = {
  posicion: "Ordenar por posición",
  atleta: "Ordenar por nombre de atleta",
  carga: "Ordenar por carga levantada",
  peso_corporal: "Ordenar por peso corporal",
  ratio: "Ordenar por ratio de fuerza relativa",
};

/** Encabezado ordenable de K6: `<th>` con rol, foco, `aria-sort` y el ícono del orden. */
function EncabezadoOrden({
  col,
  sortCol,
  sortDir,
  onSort,
  align = "start",
  children,
}: {
  col: SortCol;
  sortCol: SortCol;
  sortDir: SortDir;
  onSort: (col: SortCol) => void;
  align?: "start" | "center" | "end";
  children: React.ReactNode;
}) {
  const activa = sortCol === col;
  const Icono = !activa ? ChevronsUpDown : sortDir === "desc" ? ArrowDown : ArrowUp;
  return (
    <TableHead
      scope="col"
      role="columnheader"
      tabIndex={0}
      aria-sort={activa ? (sortDir === "desc" ? "descending" : "ascending") : "none"}
      aria-label={ETIQUETA_ORDEN[col]}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSort(col);
        }
      }}
      onClick={() => onSort(col)}
      className={cn(
        "cursor-pointer select-none",
        align === "end" && "text-right",
        align === "center" && "text-center",
      )}
    >
      {/* `s-tabla__orden` va adentro: es `inline-flex` y sobre el `<th>` lo sacaba de la grilla de la tabla. */}
      <span
        className={cn(
          "s-tabla__orden",
          align === "end" && "justify-end",
          align === "center" && "justify-center",
        )}
      >
        {children}
        <Icono className={cn("s-ic s-ic-16", !activa && "text-subtle-foreground")} aria-hidden="true" />
      </span>
    </TableHead>
  );
}

/** Medalla (K40): disco con el número. Oro, plata y bronce por token (C4). */
function Medalla({ posicion }: { posicion: number | null | undefined }) {
  if (posicion === 1 || posicion === 2 || posicion === 3) {
    const clase = posicion === 1 ? "s-medalla--1" : posicion === 2 ? "s-medalla--2" : "s-medalla--3";
    return (
      <span className={cn("s-medalla", clase)} title={`${posicion}º lugar`}>
        {posicion}
      </span>
    );
  }
  return <span className="s-t-num text-subtle-foreground">{posicion}º</span>;
}

function TablaRanking({
  titulo,
  cardTestId,
  tableTestId,
  rowTestIdPrefix,
  vacio,
  items,
  sortCol,
  sortDir,
  onSort,
}: {
  titulo: "Masculino" | "Femenino";
  cardTestId: string;
  tableTestId: string;
  rowTestIdPrefix: string;
  vacio: string;
  items: FilaRanking[];
  sortCol: SortCol;
  sortDir: SortDir;
  onSort: (col: SortCol) => void;
}) {
  const orden = { sortCol, sortDir, onSort };
  return (
    <Card className="overflow-hidden" data-testid={cardTestId}>
      <div className="flex items-center justify-between gap-2 border-b border-border p-4 lg:px-5">
        <CardTitle className="s-t-bs">{titulo}</CardTitle>
        <span className="s-t-sec tabular-nums text-subtle-foreground">{items.length} con récord</span>
      </div>

      {items.length === 0 ? (
        <EmptyState size="compact" bordered={false} title={vacio} />
      ) : (
        <Table stacked embedded data-testid={tableTestId}>
          <TableHeader>
            <TableRow>
              <EncabezadoOrden col="posicion" align="center" {...orden}>
                #
              </EncabezadoOrden>
              <EncabezadoOrden col="atleta" {...orden}>
                Atleta
              </EncabezadoOrden>
              <EncabezadoOrden col="carga" align="end" {...orden}>
                PR (kg)
              </EncabezadoOrden>
              <EncabezadoOrden col="peso_corporal" align="end" {...orden}>
                Peso Corp.
              </EncabezadoOrden>
              <EncabezadoOrden col="ratio" align="end" {...orden}>
                Ratio Relativo
              </EncabezadoOrden>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow
                key={item.alumno_id}
                className={item.posicion === 1 ? "bg-muted" : undefined}
                data-testid={`${rowTestIdPrefix}${item.alumno_id}`}
              >
                <TableCell className="s-tabla__accion text-center">
                  <Medalla posicion={item.posicion} />
                </TableCell>
                <TableCell className="s-tabla__principal s-t-strong text-foreground">
                  {item.nombre_completo}
                </TableCell>
                <TableCell data-rot="PR (kg)" className="text-right">
                  <span className="s-t-num text-foreground">{item.peso_kg} kg</span>
                  <span className="s-t-sec block text-subtle-foreground">× {item.reps}</span>
                </TableCell>
                <TableCell data-rot="Peso Corp." className="s-t-num text-right text-muted-foreground">
                  {item.peso_corporal_kg} kg
                </TableCell>
                <TableCell data-rot="Ratio Relativo" className="text-right">
                  <Badge variant="neutral" className="s-t-num">
                    {`${item.ratio?.toFixed(2).replace(".", ",")}×`}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
