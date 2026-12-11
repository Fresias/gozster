"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import {
  Check,
  Copy,
  CreditCard,
  MessageSquare,
  Timer,
  Trophy,
  WhatsApp,
  type IconProps,
} from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import {
  generateWhatsAppArgentinoUrl,
  type WhatsAppTemplateType,
} from "@/lib/strength-metrics";

export interface WhatsAppTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumnoNombre: string;
  phone?: string | null;
  exerciseName?: string;
  defaultTemplate?: WhatsAppTemplateType;
}

const TEMPLATES: {
  type: WhatsAppTemplateType;
  label: string;
  Icon: (props: IconProps) => React.JSX.Element;
  badge: string;
}[] = [
  { type: "cuota", label: "Aviso de Cuota por Vencer", Icon: CreditCard, badge: "Cuota" },
  { type: "inactividad", label: "Reactivación por Inactividad", Icon: Timer, badge: "Inactividad" },
  { type: "record", label: "Felicitación por Récord de Fuerza (PR)", Icon: Trophy, badge: "Récord" },
];

const SEND_TEST_ID: Record<WhatsAppTemplateType, string> = {
  cuota: "btn-send-whatsapp-cuota",
  inactividad: "btn-send-whatsapp-inactividad",
  record: "btn-send-whatsapp-record",
};

/**
 * Modal de Mensajes de WhatsApp con Templates de Profesor Argentino (Fat-Finger Friendly).
 * Permite enviar en 1 toque el mensaje adecuado para:
 * - Aviso de vencimiento de cuota
 * - Reactivación por inactividad
 * - Felicitación por nuevo récord personal (PR)
 *
 * Studio v3 (L10-P19): K9 `Dialog` medio con cabecera, cuerpo y pie fijos; pantalla completa
 * bajo 768. Envío en contorno con el glifo `WhatsApp` (C11).
 */
export function WhatsAppTemplateModal({
  isOpen,
  onClose,
  alumnoNombre,
  phone,
  exerciseName = "Press de Banca Plano",
  defaultTemplate: _defaultTemplate,
}: WhatsAppTemplateModalProps) {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const handleSend = (type: WhatsAppTemplateType) => {
    const { url } = generateWhatsAppArgentinoUrl({
      phone,
      studentName: alumnoNombre,
      type,
      exerciseName,
    });
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    onClose();
  };

  const handleCopy = (type: WhatsAppTemplateType) => {
    const { message } = generateWhatsAppArgentinoUrl({
      phone,
      studentName: alumnoNombre,
      type,
      exerciseName,
    });
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(message);
      setCopiedId(type);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        layout="sections"
        size="md"
        fullOnMobile
        aria-labelledby="whatsapp-template-title"
      >
        <DialogHeader>
          <div className="flex items-start gap-3 pr-10">
            <MessageSquare className="s-ic s-ic-24 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <DialogTitle id="whatsapp-template-title">
                Templates WhatsApp (Coach Argentino)
              </DialogTitle>
              <DialogDescription className="s-t-sec">
                Para: <strong className="text-foreground">{alumnoNombre}</strong>
                {phone ? ` (${phone})` : " (sin teléfono cargado)"}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody>
          {TEMPLATES.map((tmpl) => {
            const { message } = generateWhatsAppArgentinoUrl({
              phone,
              studentName: alumnoNombre,
              type: tmpl.type,
              exerciseName,
            });
            const copiado = copiedId === tmpl.type;

            return (
              <Card key={tmpl.type}>
                <div className="s-card__cuerpo grid gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <tmpl.Icon className="s-ic s-ic-16 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="s-t-bs text-foreground">{tmpl.label}</span>
                    </div>
                    <Badge variant="neutral">{tmpl.badge}</Badge>
                  </div>

                  {/* Texto del mensaje: bloque hundido (F2) */}
                  <p className="s-bloque s-t-body text-foreground">&ldquo;{message}&rdquo;</p>

                  {/* Acciones: enviar por wa.me + copiar */}
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Button
                        type="button"
                        variant="outline"
                        block
                        onClick={() => handleSend(tmpl.type)}
                        data-testid={SEND_TEST_ID[tmpl.type]}
                      >
                        <WhatsApp className="s-ic s-ic-16" aria-hidden="true" />
                        <span>Enviar por WhatsApp</span>
                      </Button>
                    </div>

                    <IconButton
                      variant="outline"
                      onClick={() => handleCopy(tmpl.type)}
                      title="Copiar texto al portapapeles"
                      aria-label="Copiar texto"
                      data-hecho={copiado || undefined}
                    >
                      {copiado ? (
                        <Check className="s-ic s-ic-20" aria-hidden="true" />
                      ) : (
                        <Copy className="s-ic s-ic-20" aria-hidden="true" />
                      )}
                    </IconButton>
                  </div>
                </div>
              </Card>
            );
          })}
        </DialogBody>

        <DialogFooter>
          <StudioButton type="button" variant="outline" onClick={onClose}>
            Cerrar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
