import { StudioButton } from "@/components/coach/glass";
import { NOMBRE_PANEL, type CanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Activity, CheckSquare, ClipboardList, CreditCard, Dumbbell, LayoutGrid, Settings, Timer, TrendingUp } from "@/components/ui/icons";
import { SettingRow } from "@/components/ui/setting-row";

/** Qué paneles («islas» en el código) se ven en la ficha. */
export function ConfigurarIslasDialog({ canvas }: { canvas: CanvasFicha }) {
  const { isConfigModalOpen, setIsConfigModalOpen, visibleIslands, toggleIslandVisibility, mostrarTodas } = canvas;

  return (
    <Dialog open={isConfigModalOpen} onOpenChange={setIsConfigModalOpen}>
      <DialogContent
        layout="sections"
        size="sm"
        fullOnMobile
        aria-labelledby="dialog-configurar-islas-titulo"
        data-testid="dialog-configurar-islas"
      >
        <DialogHeader>
          <DialogTitle id="dialog-configurar-islas-titulo" className="inline-flex items-center gap-2">
            <Settings className="s-ic s-ic-20" aria-hidden="true" />
            Personalizar paneles
          </DialogTitle>
          <DialogDescription>
            Elegí qué paneles ver u ocultar en las fichas de tus alumnos. Solo cambia lo que ves vos.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {[
            { id: "timeline", desc: "Últimas sesiones, en la pestaña Registros", icon: Timer },
            { id: "activity_feed", desc: "Sesiones registradas y molestias", icon: ClipboardList },
            { id: "routine_workbench", desc: "Rutina activa, pasadas y registros", icon: Dumbbell },
            { id: "metricas_1rm", desc: "Sobrecarga progresiva y peso corporal", icon: TrendingUp },
            { id: "ejercicios_por_dia", desc: "Mejor carga por sesión de cada ejercicio de la rutina", icon: LayoutGrid },
            { id: "salud_anamnesis", desc: "Anamnesis, molestias y bitácora del coach", icon: Activity },
            { id: "administracion", desc: "Cuotas, historial de pagos y equipo", icon: CreditCard },
            { id: "puesta_a_punto", desc: "Qué está en orden y qué conviene revisar", icon: CheckSquare },
          ].map((item) => (
            <SettingRow
              key={item.id}
              icon={item.icon}
              title={NOMBRE_PANEL[item.id] ?? ""}
              description={item.desc}
              control="checkbox"
              checked={visibleIslands[item.id] !== false}
              onChange={() => toggleIslandVisibility(item.id)}
            />
          ))}
        </DialogBody>

        <DialogFooter>
          <StudioButton
            type="button"
            variant="ghost"
            onClick={mostrarTodas}
          >
            Mostrar todos
          </StudioButton>
          <StudioButton type="button" variant="default" onClick={() => setIsConfigModalOpen(false)}>
            Listo
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
