import { CuotaBadge } from "@/components/coach/cuota-badge";
import {
  StudioButton,
  StudioMenu,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuSeparator,
  StudioMenuTrigger,
} from "@/components/coach/glass";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { bloqueCascada } from "@/components/coach/student-detail/cascada-ficha";
import { IdentidadFicha } from "@/components/coach/student-detail/identidad-ficha";
import { PANELES_FICHA, type CanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import type { FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import type { CriticalAlert } from "@/components/coach/critical-alerts-data";
import { Badge } from "@/components/ui/badge";
import { LayoutGrid, MessageSquare, MoreHorizontal } from "@/components/ui/icons";
import { diasCalendarioAr } from "@/lib/fechas-ar";
import { generateWhatsAppReactivationUrl } from "@/lib/strength-metrics";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { usePermisosStudio } from "@/store/use-organizacion";

interface CabeceraFichaProps
  extends Pick<
    StudentDetailProps,
    | "alumno"
    | "rutinaActiva"
    | "historialCargas"
    | "isOffline"
    | "onBack"
    | "onTabChange"
    | "onOpenChat"
    | "onOpenHistoricalLoads"
    | "onPreviewAthlete"
    | "onAssignRoutine"
    | "onRegisterPayment"
    | "onExportStudentSheet"
    | "headerMenuOpen"
    | "onHeaderMenuOpenChange"
  > {
  finanzas: FichaFinanzas;
  canvas: CanvasFicha;
  chatActivePainAlert: CriticalAlert | undefined;
  puedeVerFinanzas: boolean;
  puedeOperarCuenta: boolean;
  esApoyoViewer: boolean;
  alumnoDeBaja: boolean;
  handleEditarPerfil: () => void;
  setDarDeBajaAbierto: (abierto: boolean) => void;
}

/** Días desde la última sesión real: la más nueva entre la del perfil y las cargadas. Sin ninguna, no hay dato. */
function diasDesdeUltimaSesion(
  alumno: StudentDetailProps["alumno"],
  historialCargas: StudentDetailProps["historialCargas"],
): number | undefined {
  const dias = [alumno.ultimo_entreno_at, ...(historialCargas ?? []).map((e) => e.sesion.fecha)]
    .map((fecha) => diasCalendarioAr(fecha))
    .filter((d): d is number => d !== null && d >= 0);
  return dias.length > 0 ? Math.min(...dias) : undefined;
}

/** Identidad del alumno, acciones principales y menú «Más». */
export function CabeceraFicha({
  alumno,
  rutinaActiva,
  historialCargas,
  isOffline,
  onBack,
  onTabChange,
  onOpenChat,
  onOpenHistoricalLoads,
  onPreviewAthlete,
  onAssignRoutine,
  onRegisterPayment,
  onExportStudentSheet,
  headerMenuOpen,
  onHeaderMenuOpenChange,
  finanzas,
  canvas,
  chatActivePainAlert,
  puedeVerFinanzas,
  puedeOperarCuenta,
  esApoyoViewer,
  alumnoDeBaja,
  handleEditarPerfil,
  setDarDeBajaAbierto,
}: CabeceraFichaProps) {
  const {
    estadoCuotaFicha,
    labelsActividad,
    pago: { abrir: handleAbrirDialogoPago },
  } = finanzas;
  const { isPersonalizing, setIsPersonalizing, announce, visibleIslands, setIsConfigModalOpen } = canvas;
  const openChatForAlumno = useCoachStudioStore((s) => s.openChatForAlumno);
  // GOZS-1769: el COACH no edita ni da de baja alumnos; con finanzas habilitadas, solo lectura (sin registrar).
  const permisosOrg = usePermisosStudio();

  const handleAsignarRutina = () => {
    if (onAssignRoutine) {
      onAssignRoutine(alumno);
    } else {
      onTabChange("rutina_actual");
    }
  };

  const handleRegistrarPago = () => {
    if (!puedeVerFinanzas) return;
    if (onRegisterPayment) {
      onRegisterPayment(alumno);
    } else {
      handleAbrirDialogoPago();
    }
  };

  const handleExportarFicha = () => {
    if (onExportStudentSheet) {
      onExportStudentSheet(alumno);
    } else if (typeof window !== "undefined") {
      window.print();
    }
  };

  const headerPaymentBadge = (
    <CuotaBadge
      estado={estadoCuotaFicha}
      data-testid={estadoCuotaFicha === "SIN_PLAN" ? "badge-sin-plan" : undefined}
    />
  );

  const whatsappUrl = generateWhatsAppReactivationUrl({
    phone: alumno.telefono,
    studentName: alumno.nombre_completo,
    daysInactive: diasDesdeUltimaSesion(alumno, historialCargas),
  });

  return (
    <div
      data-testid="student-detail-header"
      className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4"
      {...bloqueCascada("cabecera", 0)}
    >
      <IdentidadFicha
        alumno={alumno}
        onBack={onBack}
        insigniaCuota={
          puedeVerFinanzas ? (
            headerPaymentBadge
          ) : esApoyoViewer ? (
            <Badge variant="secondary" data-testid="badge-entrenador-apoyo">
              Entrenador de apoyo
            </Badge>
          ) : null
        }
        zonaDolor={chatActivePainAlert ? chatActivePainAlert.zona || "articulación" : null}
        modalidades={labelsActividad}
        sinConexion={isOffline}
      />

      <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-2">
        <StudioButton
          type="button"
          variant="outline"
          size="sm"
          onClick={handleAsignarRutina}
          className="flex-1 sm:flex-none"
          data-testid="btn-asignar-rutina"
          aria-label={`Asignar rutina a ${alumno.nombre_completo}`}
        >
          Asignar rutina
        </StudioButton>

        {/* Acción primaria única de la vista */}
        <StudioButton
          type="button"
          variant="default"
          size="sm"
          onClick={() => {
            onOpenChat?.();
            openChatForAlumno(alumno.id);
          }}
          className="flex-1 gap-2 sm:flex-none"
          data-testid="enviar-mensaje-btn"
          aria-label={`Enviar mensaje a ${alumno.nombre_completo}`}
        >
          <MessageSquare className="s-ic s-ic-16 max-sm:hidden" aria-hidden="true" />
          Enviar mensaje
        </StudioButton>

        {/* Personalizar layout (Modo Canvas) como botón de ícono (D3) */}
        <StudioButton
          type="button"
          variant="outline"
          size="icon"
          onClick={() => {
            const next = !isPersonalizing;
            setIsPersonalizing(next);
            announce(next ? "Personalización activada" : "Personalización desactivada");
          }}
          className={`h-9 w-9 ${isPersonalizing ? "bg-muted" : ""}`}
          data-testid="btn-modo-canvas"
          data-personalizar="true"
          aria-pressed={isPersonalizing}
          aria-label="Personalizar el orden de los paneles"
          title="Personalizar"
        >
          <LayoutGrid className="s-ic s-ic-16" aria-hidden="true" />
        </StudioButton>

        {/* Acciones complementarias (menú Más) */}
        <StudioMenu
          open={headerMenuOpen}
          onOpenChange={onHeaderMenuOpenChange}
        >
          <StudioMenuTrigger
            forma="icono"
            claseClasica="inline-flex h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg border border-[color:var(--s-line-control,hsl(var(--border)))] bg-transparent text-foreground hover:bg-muted cursor-pointer"
            aria-label={`Más acciones para ${alumno.nombre_completo}`}
            data-testid="student-header-menu-trigger"
          >
            <MoreHorizontal className="s-ic s-ic-20" aria-hidden="true" />
          </StudioMenuTrigger>
          <StudioMenuContent align="end" className="w-56">
            {permisosOrg.gestionarAlumnos && (
              <StudioMenuItem
                onSelect={handleEditarPerfil}
                data-testid="student-menu-editar-perfil"
                className="cursor-pointer"
              >
                <span>Editar perfil</span>
              </StudioMenuItem>
            )}
            {puedeVerFinanzas && permisosOrg.finanzas === "completo" && (
              <StudioMenuItem
                onSelect={handleRegistrarPago}
                data-testid="student-menu-registrar-pago"
                className="cursor-pointer"
              >
                <span>Registrar pago</span>
              </StudioMenuItem>
            )}
            <StudioMenuItem
              onSelect={() => onOpenHistoricalLoads?.()}
              data-testid="student-menu-cargas-historicas"
              className="cursor-pointer"
            >
              <span>Cargas históricas</span>
            </StudioMenuItem>
            {onPreviewAthlete && (
              <StudioMenuItem
                onSelect={() => onPreviewAthlete(alumno)}
                data-testid="detail-preview-athlete-btn"
                className="cursor-pointer"
              >
                <span>Ver como alumno</span>
              </StudioMenuItem>
            )}
            <StudioMenuItem
              onSelect={() => setIsConfigModalOpen(true)}
              data-testid="btn-configurar-islas"
              className="cursor-pointer"
            >
              <span>
                Personalizar paneles ({PANELES_FICHA.filter((id) => visibleIslands[id] !== false).length}/{PANELES_FICHA.length})
              </span>
            </StudioMenuItem>
            <StudioMenuItem
              onSelect={() => {
                if (typeof window !== "undefined") window.open(whatsappUrl, "_blank", "noopener,noreferrer");
              }}
              data-testid="whatsapp-direct-btn"
              className="cursor-pointer"
            >
              <span>Escribir por WhatsApp</span>
            </StudioMenuItem>
            <StudioMenuItem
              onSelect={handleExportarFicha}
              data-testid="student-menu-exportar-ficha"
              className="cursor-pointer"
            >
              <span>Exportar ficha</span>
            </StudioMenuItem>
            {/* GOZS-1374: ya de baja, la acción es «Reactivar» del aviso. GOZS-1412: el permiso
                financiero controla visibilidad, no operación; cualquier entrenador del alumno da de baja. */}
            {puedeOperarCuenta && permisosOrg.gestionarAlumnos && !alumnoDeBaja && (
              <>
                <StudioMenuSeparator />
                <StudioMenuItem
                  onSelect={() => setDarDeBajaAbierto(true)}
                  data-testid="student-menu-dar-de-baja"
                  className="cursor-pointer text-danger-soft-foreground focus:bg-danger-soft focus:text-danger-soft-foreground"
                >
                  <span>Dar de baja</span>
                </StudioMenuItem>
              </>
            )}
          </StudioMenuContent>
        </StudioMenu>
      </div>
    </div>
  );
}
