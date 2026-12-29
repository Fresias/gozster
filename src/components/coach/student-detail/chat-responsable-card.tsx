import { StudioButton } from "@/components/coach/glass";
import type { CriticalAlert } from "@/components/coach/critical-alerts-data";
import type { ChatFicha } from "@/components/coach/student-detail/use-chat-ficha";
import { TransferenciaAlcanceNota } from "@/components/coach/transferencia-alcance-nota";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { AlertTriangle, Check, X } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

interface ChatResponsableCardProps {
  alumno: Perfil;
  alumnoConApoyo: Perfil;
  chat: ChatFicha;
  chatActivePainAlert: CriticalAlert | undefined;
  onOpenChat?: () => void;
}

/** Atención y chat GOZS: responsable, mensajes y transferencia de la conversación. */
export function ChatResponsableCard({
  alumno,
  alumnoConApoyo,
  chat,
  chatActivePainAlert,
  onOpenChat,
}: ChatResponsableCardProps) {
  const {
    chatConv,
    availableTransferCoaches,
    transferTargetCoachId,
    setTransferTargetCoachId,
    transferMotivo,
    setTransferMotivo,
    isTransferring,
    transferSuccess,
    transferError,
    handleTransferirConversacion,
  } = chat;

  return (
    <Card data-testid="chat-responsable-panel">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="flex items-center gap-2">
              <span>Atención y chat GOZS</span>
              <Badge variant="neutral">Canal institucional</Badge>
            </CardTitle>
            <div className="flex items-center gap-2">
              {chatActivePainAlert && (
                <Badge variant="destructive" data-testid="student-pain-alert-badge">
                  <AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />
                  Molestia: {chatActivePainAlert.zona || "Articular"}
                </Badge>
              )}
              <Badge variant="secondary" data-testid="student-chat-estado">
                {chatConv.estado || "ABIERTA"}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
          <div className="s-mosaico s-mosaico--3">
            <div className="s-bloque">
              <p className="s-t-label">
                Profesor responsable
              </p>
              <p
                className="mt-1 text-sm font-bold text-foreground flex items-center gap-1.5"
                data-testid="student-chat-responsable"
              >
                <span>{chatConv.responsable_nombre || "Profesor principal"}</span>
              </p>
              <p className="text-xs text-muted-foreground mt-0.5" data-testid="student-vinculo-rls">
                {alumnoConApoyo.profesor_apoyo_id
                  ? "Responsable y entrenador de apoyo asignados"
                  : "Responsable asignado"}
              </p>
            </div>

            <div className="s-bloque">
              <p className="s-t-label">
                Mensajes
              </p>
              <p className="mt-1 text-sm font-bold text-foreground">
                {chatConv.unreadCount > 0
                  ? `${chatConv.unreadCount} sin leer`
                  : "Al día"}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {chatConv.unreadCount > 0 ? (
                  <span className="text-warning-soft-foreground font-bold">
                    {chatConv.unreadCount} no leídos por el equipo
                  </span>
                ) : (
                  "Hilo al día"
                )}
              </p>
            </div>

            <div className="s-bloque flex flex-col justify-between">
              <div>
                <p className="s-t-label">
                  Acceso al chat
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Interactuar en tiempo real con {alumno.nombre_completo}
                </p>
              </div>
              <StudioButton
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                onClick={() => {
                  onOpenChat?.();
                  useCoachStudioStore.getState().setChatOpen(true);
                }}
                data-testid="open-student-chat-btn"
              >
                Abrir chat
              </StudioButton>
            </div>
          </div>

          {/* Formulario de Reasignación / Transferencia de Responsable */}
          <div
            className="rounded-lg border border-border bg-card p-3.5 space-y-3"
            data-testid="transferir-responsable-section"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-foreground">
                  Transferir responsable de conversación
                </h4>
                <p className="text-xs text-muted-foreground">
                  Pasá el caso a otro profesor del equipo y dejá el cambio registrado en el historial.
                </p>
                <TransferenciaAlcanceNota className="text-xs text-muted-foreground mt-0.5" />
              </div>
            </div>

            <div className="s-form s-form--2">
              <Field label="Nuevo responsable">
                <Select
                  value={transferTargetCoachId}
                  onChange={(e) => setTransferTargetCoachId(e.target.value)}
                  data-testid="student-transfer-target-select"
                >
                  {availableTransferCoaches.length === 0 ? (
                    <option value="">Sin entrenadores disponibles</option>
                  ) : (
                    availableTransferCoaches.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre} ({c.rol})
                      </option>
                    ))
                  )}
                </Select>
              </Field>

              <Field label="Motivo de la transferencia">
                <Input
                  type="text"
                  value={transferMotivo}
                  onChange={(e) => setTransferMotivo(e.target.value)}
                  placeholder="Ej.: Reasignación por rotación de pretemporada"
                  data-testid="student-transfer-motivo-input"
                />
              </Field>
            </div>

            <div className="flex items-center justify-between pt-1">
              <StudioButton
                variant="default"
                
                onClick={handleTransferirConversacion}
                disabled={isTransferring}
                data-testid="student-transfer-confirm-btn"
              >
                {isTransferring ? "Transfiriendo…" : "Transferir responsable"}
              </StudioButton>

              {transferSuccess && (
                <span
                  className="text-xs font-semibold text-success-soft-foreground inline-flex items-center gap-1"
                  data-testid="student-transfer-success"
                >
                  <Check className="s-ic s-ic-16" aria-hidden="true" /> {transferSuccess}
                </span>
              )}
              {transferError && (
                <span
                  className="text-xs font-semibold s-c-error inline-flex items-center gap-1"
                  data-testid="student-transfer-error"
                >
                  <X className="s-ic s-ic-16" aria-hidden="true" /> {transferError}
                </span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
  );
}
