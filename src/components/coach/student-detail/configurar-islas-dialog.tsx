import { StudioButton } from "@/components/coach/glass";
import type { CanvasFicha } from "@/components/coach/student-detail/use-canvas-ficha";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Activity, ClipboardList, CreditCard, Dumbbell, Settings, Timer, TrendingUp } from "@/components/ui/icons";
import { SettingRow } from "@/components/ui/setting-row";

/** Qué islas se ven en la ficha. */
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
            Elegí qué componentes ver u ocultar en la vista del alumno.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {[
            { id: "timeline", title: "Sesiones", desc: "Últimas sesiones, en la pestaña Registros", icon: Timer },
            { id: "activity_feed", title: "Actividad", desc: "Eventos, cobros y mensajes en vivo", icon: ClipboardList },
            { id: "routine_workbench", title: "Rutina", desc: "Rutina activa, pasadas y registros", icon: Dumbbell },
            { id: "metricas_1rm", title: "Cargas y 1RM", desc: "Sobrecarga progresiva y peso corporal", icon: TrendingUp },
            { id: "salud_anamnesis", title: "Salud y molestias", desc: "Anamnesis, molestias y bitácora del coach", icon: Activity },
            { id: "administracion", title: "Gestión administrativa", desc: "Cuotas, historial de pagos y equipo", icon: CreditCard },
          ].map((item) => (
            <SettingRow
              key={item.id}
              icon={item.icon}
              title={item.title}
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
