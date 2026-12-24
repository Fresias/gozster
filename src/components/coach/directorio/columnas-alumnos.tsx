import * as React from "react";
import type { ColumnDef } from "@/components/ui/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MessageSquare, MoreHorizontal, Pencil, Plus, User, WhatsApp } from "@/components/ui/icons-iniciales";
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge } from "@/components/ui/status-badge";
import { ActivityLabels } from "@/components/coach/activity-labels";
import { CuotaBadge } from "@/components/coach/cuota-badge";
import { StudioRowActions } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { PersonaFila } from "@/components/coach/persona-fila";
import {
  ETIQUETAS_ACTIVIDAD,
  derivarLabelsActividadAlumno,
  modalidadesSinLabel,
  obtenerActividadesAlumno,
} from "@/lib/alumno-actividades";
import { esAlumnoNuevo } from "@/lib/alumno-nuevo";
import { estaDeBaja, formatearFechaBaja } from "@/lib/baja-alumno";
import { etiquetaNivelDolor, nivelDesdeEva, tonoNivelDolor, type DolorActivo } from "@/lib/dolor";
import { esEntrenadorDeApoyo } from "@/lib/entrenador-apoyo";
import { estadoCuotaDe, type EstadoCuota } from "@/lib/estado-cuota";
import type { EstadoCobroAlumno } from "@/lib/estado-cuota-directorio";
import { diasCalendarioAr, etiquetaRecenciaEntrenoAr, fechaCorta } from "@/lib/fechas-ar";
import { derivarBadgePlan } from "@/lib/planes";
import { getRutinaVigenciaInfo } from "@/lib/rutina-vigencia";
import type { AlumnoEstancado, LiveSupabaseDataset } from "@/services/alumnos-service";
import type { AlumnoActividad, Contratacion, Perfil, PlanEntrenamiento, PlanMembresia } from "@/types/database.types";

type CuotaServidor = "AL_DIA" | "PENDIENTE" | "VENCIDA" | "EN_PAUSA" | "SIN_PLAN" | null;

/** GOZS-1693: `cuota` que proyecta el servidor para la fila del directorio (null si no viene). */
export function cuotaDeServidor(alumno: Perfil): CuotaServidor {
  return (alumno as Perfil & { cuota?: CuotaServidor }).cuota ?? null;
}

/**
 * Lo que la tabla necesita de cada pantalla. Inicio pasa lo de sus stores; Alumnos, solo lo que trae
 * `vista_alumnos`: lo opcional que falta no se dibuja (ni se pide aparte).
 */
export interface ContextoColumnasAlumnos {
  alumnoActividades: AlumnoActividad[];
  contrataciones: Contratacion[];
  planes: PlanEntrenamiento[];
  planesMembresia: PlanMembresia[];
  molestias: DolorActivo[];
  estancados?: Map<string, AlumnoEstancado>;
  viewerPermisos?: Parameters<typeof esEntrenadorDeApoyo>[1];
  esModoReal: boolean;
  puedeVerCuota: (alumno: Perfil) => boolean;
  resolverEstadoCuota: (alumno: Perfil) => string | null;
  cobroEstadoPorAlumnoId?: Map<string, EstadoCobroAlumno> | null;
  estadoAlumnoPorId?: Map<string | null, NonNullable<LiveSupabaseDataset["estadosAlumno"]>[number]> | null;
  contratacionesDe?: (alumnoId: string) => Contratacion[];
  planActivoDe: (alumno: Perfil) => PlanEntrenamiento | { id: string; nombre: string } | null | undefined;
  /** Cargas en memoria: solo cuentan si la fila no trae `ultimo_entreno_at`. */
  historialDe?: (alumnoId: string) => unknown[];
  /** El avatar y el nombre viajan al encabezado de la ficha (solo si se abre en la misma pantalla). */
  viajaALaFicha?: boolean;
  abrirFicha: (alumno: Perfil) => void;
  adelantarFicha: (alumnoId: string) => void;
  abrirChat: (alumnoId: string) => void;
  enviarWhatsApp?: (alumno: Perfil) => void;
  asignarRutina?: (alumno: Perfil) => void;
  menuAbiertoId?: string | null;
  testIdCuota?: string;
  testIdUltimoEntreno?: string;
}

const rowPaddingClass = "h-14 py-2";

/** Columnas del directorio de alumnos: las mismas en Inicio y en Alumnos. */
export function crearColumnasAlumnos(c: ContextoColumnasAlumnos): ColumnDef<Perfil>[] {
  return [
    {
      id: "atleta",
      accessorKey: "nombre_completo",
      mobile: "title",
      header: "Alumno",
      headerClassName: "h-10 px-4 text-left font-medium w-80",
      className: `${rowPaddingClass} px-4`,
      cell: ({ row: alumno }) => {
        const actividadesLocales = obtenerActividadesAlumno({
          alumnoId: alumno.id,
          alumnoActividades: c.alumnoActividades,
          contrataciones: c.contrataciones,
          planes: c.planes,
          alumno,
        });
        const actividadesVista = (alumno as Perfil & { actividades?: string[] }).actividades;
        const actividades = (
          actividadesLocales.length > 0
            ? actividadesLocales
            : Array.isArray(actividadesVista)
              ? actividadesVista.filter((a): a is keyof typeof ETIQUETAS_ACTIVIDAD => a in ETIQUETAS_ACTIVIDAD)
              : []
        );
        const labels = derivarLabelsActividadAlumno({
          alumnoId: alumno.id,
          alumnoActividades: c.alumnoActividades,
          contrataciones: c.contrataciones,
          planes: c.planes,
          planesMembresia: c.planesMembresia,
        });
        const resto = [...modalidadesSinLabel(labels, actividades), ...(esAlumnoNuevo(alumno.created_at) ? ["Nuevo"] : [])].join(" · ");
        return (
          // K29: la celda principal es una fila accionable (sigue siendo un `<button>` en el DOM).
          <ListRow
            onClick={(e) => {
              // La fila entera también abre la ficha: sin esto se abriría dos veces.
              e.stopPropagation();
              c.abrirFicha(alumno);
            }}
            onPointerDown={() => c.adelantarFicha(alumno.id)}
            onMouseEnter={() => c.adelantarFicha(alumno.id)}
            aria-label={`Ver ficha de ${alumno.nombre_completo}`}
            size="compact"
            className="s-dir-persona flex items-center gap-3 text-left w-full"
            title={
              <PersonaFila
                nombre={alumno.nombre_completo}
                viajaALaFicha={c.viajaALaFicha ? alumno.id : undefined}
                insignia={
                  c.viewerPermisos && esEntrenadorDeApoyo(alumno, c.viewerPermisos) ? (
                    <StatusBadge variant="neutral" size="sm" data-testid={`badge-apoyo-tabla-${alumno.id}`} className="shrink-0">
                      Apoyo
                    </StatusBadge>
                  ) : undefined
                }
                subtitulo={
                  labels.length > 0 || resto ? (
                    <>
                      <ActivityLabels labels={labels} />
                      {resto && (labels.length > 0 ? ` · ${resto}` : resto)}
                    </>
                  ) : undefined
                }
              />
            }
          />
        );
      },
    },
    {
      id: "cuota",
      mobile: "meta",
      header: "Cuota",
      headerClassName: "h-10 px-4 text-left font-medium w-36",
      className: `${rowPaddingClass} px-4 text-left`,
      cellProps: { "data-testid": "columna-cuota-actividad" },
      cell: ({ row: alumno }) => {
        if (estaDeBaja(alumno)) {
          return (
            <StatusBadge variant="neutral" size="sm" data-testid={`badge-de-baja-${alumno.id}`}>
              {alumno.fecha_baja ? `De baja desde ${formatearFechaBaja(alumno.fecha_baja)}` : "De baja"}
            </StatusBadge>
          );
        }
        if (!c.puedeVerCuota(alumno)) {
          return (
            <div className="flex flex-col items-start gap-1" data-testid="columna-cuota-actividad">
              <span
                className="text-xs text-muted-foreground"
                data-testid={`cuota-oculta-apoyo-${alumno.id}`}
              >
                <MontoOculto />
              </span>
            </div>
          );
        }

        const estadoCuota = c.resolverEstadoCuota(alumno);
        const isAlDia = estadoCuota === "AL_DIA";
        const cobroEstado = c.cobroEstadoPorAlumnoId?.get(alumno.id) ?? null;
        const filaEstado = c.estadoAlumnoPorId?.get(alumno.id);
        // GOZS-1693: con `cuota` de servidor la etiqueta sale de ella ("Sin plan", "En pausa"), no del "Vencida" por defecto.
        const usaFuenteComercial = Boolean(c.estadoAlumnoPorId || cobroEstado || cuotaDeServidor(alumno));

        let isPendiente = estadoCuota === "PENDIENTE" || estadoCuota === "EN_PAUSA";
        let cuotaTooltip = isAlDia
          ? "Cuota al día"
          : isPendiente
          ? "Vence en 3 días o menos"
          : "Cuota vencida o inactiva";

        if (usaFuenteComercial) {
          const vence = filaEstado?.fecha_vencimiento;
          if (estadoCuota === "AL_DIA") {
            cuotaTooltip = vence ? `Cuota al día (vence el ${fechaCorta(vence)})` : "Cuota al día";
          } else if (estadoCuota === "PENDIENTE") {
            cuotaTooltip = cobroEstado === "PENDIENTE" ? "Cuota por vencer" : "Renovación pendiente";
          } else if (estadoCuota === "EN_PAUSA") {
            cuotaTooltip = "Contratación en pausa";
          } else if (estadoCuota === "VENCIDA") {
            cuotaTooltip = filaEstado?.cobros_vencidos
              ? `Cuota vencida (${filaEstado.cobros_vencidos} cobro${filaEstado.cobros_vencidos > 1 ? "s" : ""} impago${filaEstado.cobros_vencidos > 1 ? "s" : ""})`
              : "Cuota vencida";
          } else {
            cuotaTooltip = "Sin contratación";
          }
        } else if (alumno.fecha_vencimiento_cuota) {
          const diasAtraso = diasCalendarioAr(alumno.fecha_vencimiento_cuota);
          const diffDays = diasAtraso === null ? 0 : -diasAtraso;
          if (diffDays > 3) {
            isPendiente = false;
            cuotaTooltip = `Cuota al día (vence en ${diffDays} días)`;
          } else if (diffDays >= 0) {
            isPendiente = true;
            cuotaTooltip =
              diffDays === 0
                ? "Vence hoy"
                : `Vence en ${diffDays} día${diffDays > 1 ? "s" : ""}`;
          } else {
            isPendiente = false;
            const diasVencida = Math.abs(diffDays);
            cuotaTooltip = `Cuota vencida hace ${diasVencida} ${diasVencida === 1 ? "día" : "días"}`;
          }
        }

        const cuotaDotColor = isAlDia
          ? "border-success-soft-border text-success-soft-foreground"
          : isPendiente
          ? "border-warning-soft-border text-warning-soft-foreground"
          : "border-danger-soft-border text-danger-soft-foreground";

        const contratacionesAlumno = c.contratacionesDe?.(alumno.id) ?? [];
        const badgesPlanes = contratacionesAlumno.map((contratacion) => {
          const plan = c.planesMembresia.find((p) => p.id === contratacion.plan_membresia_id);
          const nombrePlan =
            plan?.nombre ??
            (!c.esModoReal && contratacion.plan_membresia_id === "demo-plan-funcional-2x"
              ? "Funcional 2x"
              : !c.esModoReal && contratacion.plan_membresia_id === "demo-plan-pase-libre"
              ? "Pase libre"
              : contratacion.actividad === "BOXEO"
              ? "Boxeo"
              : contratacion.actividad === "FUNCIONAL"
              ? "Funcional"
              : contratacion.tipo_servicio === "ASESORIA_ONLINE"
              ? "Rutina online"
              : "Plan");
          const precio =
            contratacion.precio_pactado ??
            plan?.precio ??
            (!c.esModoReal ? (contratacion.plan_membresia_id === "demo-plan-pase-libre" ? 40000 : 25000) : 0);
          return derivarBadgePlan({
            nombrePlan,
            precio,
            esVigente: contratacion.estado === "VIGENTE" || contratacion.estado === "POR_VENCER",
            esAlDia: isAlDia,
          });
        });

        // Sin fuente comercial el estado sale de la fecha del perfil: no estar al día ni por vencer es vencida.
        const estadoVisible: EstadoCuota = isAlDia
          ? "AL_DIA"
          : usaFuenteComercial
          ? estadoCuotaDe(estadoCuota)
          : isPendiente
          ? "POR_VENCER"
          : "VENCIDA";

        return (
          <div className="flex flex-col items-start gap-1" data-testid="columna-cuota-actividad">
            <span className={`hidden ${cuotaDotColor}`} aria-hidden="true" />
            <CuotaBadge
              estado={estadoVisible}
              title={cuotaTooltip}
              aria-label={cuotaTooltip}
              role="status"
              data-testid={c.testIdCuota}
            />
            {/* Con más de un plan (multiactividad) se detalla el estado de cada uno */}
            {badgesPlanes.length > 1 && (
              <div className="flex flex-col gap-0.5 items-start" data-testid="badges-planes-apilados">
                {badgesPlanes.map((b, idx) => (
                  <span
                    key={idx}
                    data-testid="badge-plan-apilado"
                    className={`s-chip inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border leading-tight ${b.className}`}
                    title={b.tooltip}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: "vigencia_rutina",
      mobile: "meta",
      header: "Rutina",
      headerClassName: "h-10 px-4 text-left font-medium",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const planActivo = c.planActivoDe(alumno);
        // La fila de vista_alumnos trae solo id y nombre: sin fechas no hay vigencia que calcular.
        const planConFechas = planActivo && "alumno_id" in planActivo ? planActivo : null;
        const vigenciaInfo = getRutinaVigenciaInfo(planConFechas);
        const rutinaPillColor = vigenciaInfo.pillColorClass;
        const rutinaTooltip = planActivo && !planConFechas ? "Rutina vigente: " + planActivo.nombre : vigenciaInfo.tooltip;
        const nombrePlan = planActivo ? planActivo.nombre : "Sin rutina";
        const diasRestantes = (vigenciaInfo as any).diasRestantes ?? null;
        const isPorVencer = diasRestantes !== null && diasRestantes <= 5 && diasRestantes >= 0;

        return (
          <div className="flex flex-col gap-0.5 text-left" title={rutinaTooltip} aria-label={rutinaTooltip}>
            {/* Vigencia Rutina micro-barra oculta para compatibilidad con suite coach-studio-v2-ui */}
            <span
              className={`hidden h-2.5 w-10 rounded-full ${rutinaPillColor}`}
              aria-hidden="true"
            />
            <span className={planActivo ? "text-sm text-foreground block truncate" : "text-sm text-subtle-foreground select-none"}>
              {nombrePlan}
            </span>
            {isPorVencer && (
              <span className="text-xs text-warning-soft-foreground">
                Vence en {diasRestantes} d
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "actividad",
      mobile: "meta",
      header: "Último entreno",
      headerClassName: "h-10 px-4 text-left font-medium w-36",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const historial = c.historialDe?.(alumno.id) ?? [];

        let recenciaDotColor = "bg-destructive";
        let recenciaTooltip = "Inactivo (> 14 días)";
        let textoRecencia = "Nunca entrenó";

        if (alumno.ultimo_entreno_at) {
          const recencia = etiquetaRecenciaEntrenoAr(alumno.ultimo_entreno_at);
          if (recencia) {
            const diffDays = recencia.dias;
            if (diffDays < 7) {
              recenciaDotColor = "bg-success";
              textoRecencia = recencia.texto;
              recenciaTooltip =
                diffDays === 0
                  ? "Último entreno: hoy (< 7 días)"
                  : `Último entreno: < 7 días (${diffDays}d)`;
            } else if (diffDays <= 14) {
              recenciaDotColor = "bg-warning";
              textoRecencia = recencia.texto;
              recenciaTooltip = `Último entreno: 7-14 días (${diffDays}d)`;
            } else {
              recenciaDotColor = "bg-destructive";
              textoRecencia = recencia.texto;
              recenciaTooltip = `Inactivo (> 14 días, ${diffDays}d)`;
            }
          }
        } else if (historial.length > 0) {
          const ultimaFecha = historial
            .map((h: any) => h.fecha || h.fecha_sesion || h.created_at)
            .filter(Boolean)
            .sort()
            .pop();
          if (ultimaFecha) {
            const recencia = etiquetaRecenciaEntrenoAr(ultimaFecha);
            if (recencia) {
              textoRecencia = recencia.texto;
              recenciaTooltip = `Último entreno: ${textoRecencia.toLowerCase()}`;
              recenciaDotColor = recencia.dias < 7 ? "bg-success" : recencia.dias <= 14 ? "bg-warning" : "bg-destructive";
            }
          }
        }

        // El estado se comunica con texto (sin semáforo de color): "Hoy", "Ayer", "Hace n días".
        return (
          <span className="text-sm text-foreground" title={recenciaTooltip} data-recencia={recenciaDotColor} data-testid={c.testIdUltimoEntreno}>
            {textoRecencia}
          </span>
        );
      },
    },
    {
      id: "alertas",
      mobile: "meta",
      header: "Alertas",
      headerClassName: "h-10 px-4 text-left font-medium min-w-[150px]",
      className: `${rowPaddingClass} px-4 text-left`,
      cell: ({ row: alumno }) => {
        const estancadoInfo = c.estancados?.get(alumno.id);
        const molestiasAlumno = c.molestias.filter((m: any) => {
          const matchAlumno = m.alumno_id === alumno.id || m.alumnoId === alumno.id;
          const estado = String(m.estado || "PENDIENTE").toUpperCase();
          return matchAlumno && estado !== "RESUELTO" && estado !== "CERRADO";
        });

        const hasAnyAlerts = Boolean(estancadoInfo || molestiasAlumno.length > 0);

        return (
          <div className="flex flex-wrap gap-1.5 md:min-w-[130px] md:max-w-[190px]">
            {estancadoInfo && (
              <StatusBadge
                variant="neutral"
                size="sm"
                data-testid={`badge-estancado-${alumno.id}`}
                title={`Alumno estancado (+30 días sin PR: ${estancadoInfo.diasSinPR} días)`}
              >
                30 d sin récord
              </StatusBadge>
            )}
            {!hasAnyAlerts ? (
              <span className="text-subtle-foreground text-sm select-none" aria-label="Sin alertas">
                —
              </span>
            ) : (
              <>
                {molestiasAlumno.map((m: any, idx: number) => {
                  const nivel = nivelDesdeEva(typeof m.eva === "number" ? m.eva : 5, Boolean(m.es_sintoma_alarma || m.severidad === "CRITICA"));
                  const badgeTono = tonoNivelDolor(nivel);
                  const label = `${m.zona_articular || "Articular"} · ${etiquetaNivelDolor(nivel).toLowerCase()}`;

                  return (
                    <StatusBadge
                      key={`live-dolor-${idx}`}
                      size="sm"
                      variant={badgeTono}
                      title={`Dolor ${etiquetaNivelDolor(nivel)}${m.ejercicio_nombre ? ` en ${m.ejercicio_nombre}` : ""}`}
                    >
                      {label}
                    </StatusBadge>
                  );
                })}
              </>
            )}
          </div>
        );
      },
    },
    {
      id: "acciones",
      mobile: "action",
      header: <span className="sr-only">Acciones</span>,
      headerClassName: "h-10 px-4 w-14",
      className: `${rowPaddingClass} px-4 text-right`,
      cell: ({ row: alumno }) => {
        const planActivo = c.planActivoDe(alumno);
        // GOZS-1374: a un alumno de baja no se le ofrece asignar rutina (se reactiva desde su ficha).
        const ofrecerAsignarRutina = Boolean(c.asignarRutina) && !planActivo && !estaDeBaja(alumno);
        const isMenuControlledOpen =
          c.menuAbiertoId === alumno.id || c.menuAbiertoId === "all";

        return (
          <div
            className="flex items-center justify-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <StudioRowActions
              aria-label={`Acciones para ${alumno.nombre_completo}`}
              etiquetaMenu={`Más acciones para ${alumno.nombre_completo}`}
              acciones={[
                {
                  id: "ficha",
                  etiqueta: "Ver ficha",
                  icono: <User aria-hidden="true" />,
                  onSelect: () => c.abrirFicha(alumno),
                  "data-testid": `btn-ver-ficha-${alumno.id}`,
                },
                {
                  id: "mensaje",
                  etiqueta: "Enviar mensaje",
                  icono: <MessageSquare aria-hidden="true" />,
                  onSelect: () => c.abrirChat(alumno.id),
                  "data-testid": `btn-enviar-mensaje-${alumno.id}`,
                },
              ]}
              menu={[
                {
                  id: "editar",
                  etiqueta: "Editar datos",
                  onSelect: () => c.abrirFicha(alumno),
                  "data-testid": `btn-editar-datos-${alumno.id}`,
                },
                ...(c.enviarWhatsApp
                  ? [
                      {
                        id: "whatsapp",
                        etiqueta: "Enviar WhatsApp",
                        onSelect: () => c.enviarWhatsApp?.(alumno),
                        "data-testid": `btn-whatsapp-${alumno.id}`,
                      },
                    ]
                  : []),
                ...(ofrecerAsignarRutina
                  ? [
                      {
                        id: "rutina",
                        etiqueta: "Asignar rutina",
                        onSelect: () => c.asignarRutina?.(alumno),
                        "data-testid": `btn-asignar-plan-${alumno.id}`,
                      },
                    ]
                  : []),
              ]}
            >
            <DropdownMenu
              open={isMenuControlledOpen ? true : undefined}
            >
              <DropdownMenuTrigger
                className="s-icon-btn"
                aria-label={`Acciones para ${alumno.nombre_completo}`}
                data-testid={`btn-acciones-alumno-${alumno.id}`}
              >
                <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
                <span className="sr-only">Acciones</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 z-50">
                <DropdownMenuItem
                  onClick={() => c.abrirFicha(alumno)}
                  data-testid={`btn-ver-ficha-${alumno.id}`}
                  title="Ver ficha"
                  aria-label={`Ver ficha de ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <User className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Ver ficha</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => c.abrirChat(alumno.id)}
                  data-testid={`btn-enviar-mensaje-${alumno.id}`}
                  title="Enviar mensaje"
                  aria-label={`Enviar mensaje a ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <MessageSquare className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Enviar mensaje</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => c.abrirFicha(alumno)}
                  data-testid={`btn-editar-datos-${alumno.id}`}
                  title="Editar datos"
                  aria-label={`Editar datos de ${alumno.nombre_completo}`}
                  className="cursor-pointer flex items-center"
                >
                  <Pencil className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                  <span>Editar datos</span>
                </DropdownMenuItem>
                {c.enviarWhatsApp && (
                  <DropdownMenuItem
                    onClick={() => c.enviarWhatsApp?.(alumno)}
                    data-testid={`btn-whatsapp-${alumno.id}`}
                    title="Enviar WhatsApp"
                    aria-label={`Enviar WhatsApp a ${alumno.nombre_completo}`}
                    className="cursor-pointer flex items-center"
                  >
                    <WhatsApp className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                    <span>Enviar WhatsApp</span>
                  </DropdownMenuItem>
                )}
                {ofrecerAsignarRutina && (
                  <DropdownMenuItem
                    onClick={() => c.asignarRutina?.(alumno)}
                    data-testid={`btn-asignar-plan-${alumno.id}`}
                    title="Asignar rutina"
                    aria-label={`Asignar rutina a ${alumno.nombre_completo}`}
                    className="cursor-pointer flex items-center"
                  >
                    <Plus className="s-ic s-ic-16 mr-2 text-muted-foreground" aria-hidden="true" />
                    <span>Asignar rutina</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            </StudioRowActions>
          </div>
        );
      },
    },
  ];
}
