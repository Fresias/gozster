"use client";

import * as React from "react";
import type { EstadoConversacion, Perfil } from "@/types/database.types";
import { Alert } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  AVAILABLE_COACH_SENDERS,
  STAFF_COACH_FELIX,
  STAFF_COACH_PRINCIPAL,
  useChatStore,
  type ChatMessage,
} from "@/store/use-chat-store";
import { TransferenciaAlcanceNota } from "@/components/coach/transferencia-alcance-nota";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle,
  CloudOff,
  MessageSquare,
  Timer,
  X,
} from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { AvisosPushStudio } from "@/components/coach/avisos-push-studio";
import { ChatMensajesPredeterminados } from "@/components/coach/chat-mensajes-predeterminados";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { iniciales } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";

export interface ChatFabProps {
  alumno: Perfil | null;
  isOpen: boolean;
  onToggle: () => void;
  onSendMessage?: (text: string) => void;
  isLiveMode?: boolean;
}

export type ChatFilterType = "TODOS" | "NUEVOS" | "PENDIENTES";

export function ChatFab({
  alumno,
  isOpen,
  onToggle,
  onSendMessage,
  isLiveMode = false,
}: ChatFabProps) {
  const [message, setMessage] = React.useState("");
  const [pushOnHome, setPushOnHome] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const messagesEndRef = React.useRef<HTMLDivElement>(null);

  const {
    conversations,
    activeCoachSender,
    staffCoaches,
    setActiveCoachSender,
    loadStaffCoaches,
    getConversation,
    sendMessage,
    transferirConversacion,
    markAsRead,
    cargarMensajesConversacion,
    chatSyncError,
    syncWithSupabase,
    siguienteBandeja,
    versionBandeja,
    noLeidosFueraDePagina,
    cargarMasConversaciones,
  } = useChatStore();

  const { isOnline } = useOfflineQueueStore();
  const studioAlumnos = useCoachStudioStore((s) => s.alumnos);
  const studioLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const isLive = isLiveMode || studioLiveDatabase;

  const [activeFilter, setActiveFilter] = React.useState<ChatFilterType>("TODOS");

  // Modo directo: si se invocó con alumno explícito (ej. openChatForAlumno o ficha)
  const isDirectMode = Boolean(alumno);

  const [viewMode, setViewMode] = React.useState<"inbox" | "chat">(
    alumno ? "chat" : "inbox",
  );
  const [selectedInboxAlumno, setSelectedInboxAlumno] = React.useState<Perfil | null>(
    alumno,
  );

  // Sincronizar vista y selección ante cambios en props
  React.useEffect(() => {
    if (alumno) {
      setViewMode("chat");
      setSelectedInboxAlumno(alumno);
    } else {
      setViewMode("inbox");
      setSelectedInboxAlumno(null);
    }
  }, [alumno, isOpen]);

  // Alumno activo en la vista de conversación
  const currentAlumno = alumno || selectedInboxAlumno;
  const currentAlumnoId = currentAlumno?.id || "";

  React.useEffect(() => {
    if (isLive && isOpen) {
      // GOZS-1659 (OPT-04): arma el staff con el del arranque (sin red); la ruta solo si no hay ninguno.
      void loadStaffCoaches();
      // ADR-007 T05b: si el store aún no tiene alumnos (o faltan páginas del directorio),
      // los obtiene bajo demanda vía `vista_alumnos` sin arrays vacíos silenciosos.
      void useCoachStudioStore.getState().asegurarAlumnosDirectorio();
    }
  }, [isLive, isOpen, loadStaffCoaches]);

  const transferCoachOptions = React.useMemo(() => {
    if (isLive) {
      return staffCoaches;
    }
    return staffCoaches.length > 0 ? staffCoaches : AVAILABLE_COACH_SENDERS;
  }, [isLive, staffCoaches]);

  // Estados de transferencia de responsable (disponible en modo no simplificado si se requiere)
  const [isTransferOpen, setIsTransferOpen] = React.useState(false);
  const [transferTargetCoachId, setTransferTargetCoachId] = React.useState<string>(() =>
    isLive ? "" : (AVAILABLE_COACH_SENDERS[1]?.id || STAFF_COACH_FELIX.id),
  );
  React.useEffect(() => {
    if (!transferTargetCoachId && transferCoachOptions.length > 0) {
      setTransferTargetCoachId(transferCoachOptions[0]!.id);
    }
  }, [transferTargetCoachId, transferCoachOptions]);
  const [transferMotivo, setTransferMotivo] = React.useState("");
  const [isTransferring, setIsTransferring] = React.useState(false);
  const [transferSuccessMsg, setTransferSuccessMsg] = React.useState<string | null>(null);
  const [transferErrorMsg, setTransferErrorMsg] = React.useState<string | null>(null);

  const conversation = currentAlumnoId
    ? getConversation(currentAlumnoId, currentAlumno?.nombre_completo)
    : null;
  const chatMessages = conversation?.mensajes || [];
  // GOZS-1256: el scroll al final sigue al último mensaje, no a la cantidad (al pedir anteriores no salta).
  const ultimoMensajeId = chatMessages.at(-1)?.id ?? null;
  const [cargandoAnteriores, setCargandoAnteriores] = React.useState(false);
  const verAnteriores = async () => {
    if (!currentAlumnoId || cargandoAnteriores) return;
    setCargandoAnteriores(true);
    try {
      await cargarMensajesConversacion(currentAlumnoId, { anteriores: true });
    } finally {
      setCargandoAnteriores(false);
    }
  };

  // GOZS-1659 (OPT-04): la bandeja llega por páginas; las conversaciones con no leídos van primero.
  const [cargandoMasConversaciones, setCargandoMasConversaciones] = React.useState(false);
  const verMasConversaciones = async () => {
    if (cargandoMasConversaciones) return;
    setCargandoMasConversaciones(true);
    try {
      await cargarMasConversaciones();
    } finally {
      setCargandoMasConversaciones(false);
    }
  };

  // Auto-scroll al final y marcar mensajes del alumno como leídos (visto unidireccional)
  React.useEffect(() => {
    if (isOpen && viewMode === "chat" && currentAlumnoId) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      markAsRead(currentAlumnoId, "STAFF");
    }
  }, [isOpen, viewMode, ultimoMensajeId, currentAlumnoId, markAsRead]);

  // Totales de no leídos y pendientes para los filtros
  const unreadTotal = React.useMemo(() => {
    return Object.values(conversations).reduce(
      (sum, c) => sum + (c.unreadCount || 0),
      noLeidosFueraDePagina,
    );
  }, [conversations, noLeidosFueraDePagina]);

  const pendientesTotal = React.useMemo(() => {
    return Object.values(conversations).filter(
      (c) =>
        c.estado === "PENDIENTE" ||
        (c.unreadCount || 0) > 0 ||
        c.mensajes.some((m) => m.estado_envio === "pendiente"),
    ).length;
  }, [conversations]);

  // Lista unificada de alumnos para el Inbox (siempre desde el store, sin fallback sintético)
  const allAlumnos = React.useMemo(() => studioAlumnos, [studioAlumnos]);

  // GOZS-1663: mientras la bandeja no bajó entera (sin primera respuesta o con páginas pendientes),
  // un alumno sin conversación en el store puede tenerla en una página que falta: no es "sin mensajes".
  const bandejaIncompleta = isLive && (versionBandeja === null || siguienteBandeja !== null);

  const inboxItems = React.useMemo(() => {
    const map = new Map<
      string,
      {
        alumno: Perfil;
        lastMsg?: ChatMessage;
        sinCargar: boolean;
        unread: number;
        estado: EstadoConversacion;
        lastTime: number;
      }
    >();

    for (const a of allAlumnos) {
      const conv = conversations[a.id];
      const msgs = conv?.mensajes || [];
      const lastMsg = msgs[msgs.length - 1];
      const unread = conv?.unreadCount || 0;
      const estado = conv?.estado || "ABIERTA";
      const lastTime = lastMsg ? new Date(lastMsg.created_at).getTime() : 0;
      const sinCargar = !conv && bandejaIncompleta;
      map.set(a.id, { alumno: a, lastMsg, sinCargar, unread, estado, lastTime });
    }

    for (const [id, conv] of Object.entries(conversations)) {
      if (!map.has(id)) {
        const msgs = conv.mensajes || [];
        const lastMsg = msgs[msgs.length - 1];
        const unread = conv.unreadCount || 0;
        const estado = conv.estado || "ABIERTA";
        const lastTime = lastMsg ? new Date(lastMsg.created_at).getTime() : 0;
        const fallbackAlumno: Perfil = {
          id,
          nombre_completo: conv.alumno_nombre || "Alumno",
          rol: "ALUMNO",
          estado_membresia: "ACTIVA",
          email: `${id.slice(0, 8)}@gym.test`,
          profesor_asignado_id: null,
          fecha_baja: null,
          created_at: conv.created_at,
          updated_at: conv.updated_at,
        };
        map.set(id, { alumno: fallbackAlumno, lastMsg, sinCargar: false, unread, estado, lastTime });
      }
    }

    let list = Array.from(map.values());

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (item) =>
          item.alumno.nombre_completo.toLowerCase().includes(q) ||
          (item.lastMsg?.contenido &&
            item.lastMsg.contenido.toLowerCase().includes(q)),
      );
    }

    if (activeFilter === "NUEVOS") {
      list = list.filter((item) => item.unread > 0);
    } else if (activeFilter === "PENDIENTES") {
      list = list.filter(
        (item) =>
          item.estado === "PENDIENTE" ||
          item.unread > 0 ||
          (conversations[item.alumno.id]?.mensajes || []).some(
            (m) => m.estado_envio === "pendiente",
          ),
      );
    }

    // Ordenar: conversaciones con no leídos primero, luego por fecha más reciente
    list.sort((a, b) => {
      if (a.unread > 0 && b.unread === 0) return -1;
      if (a.unread === 0 && b.unread > 0) return 1;
      return b.lastTime - a.lastTime;
    });

    return list;
  }, [allAlumnos, conversations, bandejaIncompleta, searchQuery, activeFilter]);

  const handleSelectConversation = (targetAlumno: Perfil) => {
    setSelectedInboxAlumno(targetAlumno);
    setViewMode("chat");
    setPushOnHome(false);
    useChatStore.getState().setAlumnoConversacionId(targetAlumno.id);
    markAsRead(targetAlumno.id, "STAFF");
  };

  const handleBackToInbox = () => {
    setViewMode("inbox");
    setSelectedInboxAlumno(null);
    setPushOnHome(false);
    useCoachStudioStore.getState().setChatAlumnoId(null);
    useChatStore.getState().setAlumnoConversacionId(null);
  };

  const enviarTexto = (texto: string) => {
    const contenido = texto.trim();
    if (!contenido || !currentAlumnoId) return false;

    sendMessage({
      alumnoId: currentAlumnoId,
      remitente: activeCoachSender,
      contenido,
      requiereLecturaInicio: pushOnHome,
    });

    onSendMessage?.(contenido);
    setPushOnHome(false);
    return true;
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (enviarTexto(message)) setMessage("");
  };

  const handleTransferir = async () => {
    if (!conversation) return;
    setIsTransferring(true);
    setTransferSuccessMsg(null);
    setTransferErrorMsg(null);

    const targetCoach = transferCoachOptions.find(
      (c) => c.id === transferTargetCoachId,
    );
    const targetNombre = targetCoach?.nombre || "Profesor asignado";

    try {
      const res = await transferirConversacion({
        conversacionId: conversation.id,
        nuevoResponsableId: transferTargetCoachId,
        motivo: transferMotivo.trim() || undefined,
        alumnoId: currentAlumnoId,
      });

      if (!res.success && res.error) {
        setTransferErrorMsg(res.error);
      } else {
        setTransferSuccessMsg(`Conversación transferida a ${targetNombre}`);
        setTransferMotivo("");
        setTimeout(() => {
          setIsTransferOpen(false);
          setTransferSuccessMsg(null);
        }, 1800);
      }
    } catch (err: any) {
      setTransferErrorMsg(mensajeDeError(err, "No pudimos transferir la conversación.", "coach.chat.transferir"));
    } finally {
      setIsTransferring(false);
    }
  };

  // Aviso de error de sincronización con reintento; no oculta los mensajes cacheados.
  const syncErrorBanner = chatSyncError ? (
    <Alert
      variant="destructive"
      data-testid="coach-chat-sync-error"
      icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
      className="flex items-center gap-2 border-x-0 border-t-0 s-t-sec"
    >
      <span className="min-w-0 flex-1">{chatSyncError}</span>
      <StudioButton
        type="button"
        variant="outline"
        size="sm"
        data-testid="coach-chat-sync-retry"
        onClick={() => void syncWithSupabase(currentAlumnoId || undefined)}
      >
        Reintentar
      </StudioButton>
    </Alert>
  ) : null;

  // Aviso «Modo Offline» (K12 de advertencia, compacto). Es estado, no alerta: sin rol.
  const offlineBanner = !isOnline ? (
    <Alert
      variant="warning"
      role={undefined}
      icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
      className="flex items-center gap-2 border-x-0 border-t-0 s-t-sec"
    >
      <span className="min-w-0 flex-1">
        Sin conexión: los mensajes se envían al reconectar
      </span>
      <span className="s-t-strong">En espera</span>
    </Alert>
  ) : null;

  const closeButton = (
    <IconButton onClick={onToggle} aria-label="Cerrar chat" className="shrink-0">
      <X className="s-ic s-ic-20" aria-hidden="true" />
    </IconButton>
  );

  return (
    <Sheet
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onToggle();
      }}
    >
      <SheetContent
        side="right"
        modal={false}
        hideClose
        layout="sections"
        id="coach-chat-drawer"
        data-testid="coach-chat-drawer"
        aria-labelledby="chat-drawer-title"
      >
        {viewMode === "inbox" || !currentAlumno ? (
          /* ========================================================================= */
          /* VISTA 1: INBOX GENERAL DE CHATS (Master)                                  */
          /* ========================================================================= */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Header del Inbox */}
            <div className="flex flex-col gap-3 border-b border-border p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2
                    id="chat-drawer-title"
                    data-testid="chat-inbox-title"
                    className="s-t-title flex flex-wrap items-center gap-2 text-foreground"
                  >
                    <span>Mensajes</span>
                    {unreadTotal > 0 && (
                      <Badge
                        variant="destructive"
                        data-testid="chat-inbox-unread-count-badge"
                        className="tabular-nums"
                      >
                        {unreadTotal} sin leer
                      </Badge>
                    )}
                  </h2>
                  <p className="s-t-sec text-muted-foreground">
                    Bandeja unificada de conversaciones activas
                  </p>
                </div>
                {closeButton}
              </div>

              {/* Buscador de conversaciones */}
              <SearchInput
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery("")}
                placeholder="Buscar conversación…"
                aria-label="Buscar conversación"
                data-testid="chat-inbox-search"
              />

              <AvisosPushStudio />

              {/* Barra de Filtros: Todos / Nuevos / Pendientes (sin Molestias) */}
              <div
                className="flex items-center gap-2 overflow-x-auto"
                data-testid="coach-chat-filter-bar"
              >
                {(["TODOS", "NUEVOS", "PENDIENTES"] as const).map((filter) => {
                  const isActive = activeFilter === filter;
                  let count = 0;
                  if (filter === "NUEVOS") count = unreadTotal;
                  if (filter === "PENDIENTES") count = pendientesTotal;

                  return (
                    <ChipButton
                      key={filter}
                      pressed={isActive}
                      onClick={() => setActiveFilter(filter)}
                      className="shrink-0"
                      data-testid={`chat-filter-${filter.toLowerCase()}`}
                    >
                      {filter === "TODOS" && "Todos"}
                      {filter === "NUEVOS" && `Nuevos (${count})`}
                      {filter === "PENDIENTES" && `Pendientes (${count})`}
                    </ChipButton>
                  );
                })}
              </div>
            </div>

            {syncErrorBanner}

            {/* Banner offline */}
            {offlineBanner}

            {/* Lista de conversaciones activas */}
            <div
              data-testid="chat-inbox-list"
              className="min-h-0 flex-1 overflow-y-auto p-2"
            >
              {inboxItems.length === 0 ? (
                <EmptyState
                  size="compact"
                  bordered={false}
                  icon={<MessageSquare className="s-ic s-ic-24" aria-hidden="true" />}
                  title="No se encontraron conversaciones"
                />
              ) : (
                inboxItems.map(({ alumno: a, lastMsg, sinCargar, unread, estado }) => (
                  <ListRow
                    key={a.id}
                    size="double"
                    onClick={() => handleSelectConversation(a)}
                    data-testid={`chat-inbox-item-${a.id}`}
                    leading={
                      <PersonaAvatar nombre={a.nombre_completo} />
                    }
                    title={<span className="block truncate">{a.nombre_completo}</span>}
                    detail={
                      <span className="block truncate" data-testid={`chat-inbox-detail-${a.id}`}>
                        {/* GOZS-1663: renglón vacío (sin colapsar la fila) hasta que baje la conversación. */}
                        {sinCargar ? "\u00A0" : lastMsg?.contenido || "Sin mensajes previos"}
                      </span>
                    }
                    meta={lastMsg?.hora ? <span className="tabular-nums">{lastMsg.hora}</span> : undefined}
                    trailing={
                      unread > 0 || estado === "PENDIENTE" ? (
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          {unread > 0 && (
                            <span
                              data-testid={`unread-badge-${a.id}`}
                              className="s-contador s-contador--alerta"
                            >
                              {unread}
                            </span>
                          )}
                          {estado === "PENDIENTE" && (
                            <StatusBadge variant="warning" size="sm">
                              Pendiente
                            </StatusBadge>
                          )}
                        </span>
                      ) : undefined
                    }
                  />
                ))
              )}
              {isLive && siguienteBandeja && isOnline && (
                <div className="flex justify-center p-2">
                  <StudioButton
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={verMasConversaciones}
                    disabled={cargandoMasConversaciones}
                    data-testid="chat-inbox-ver-mas"
                  >
                    {cargandoMasConversaciones ? "Cargando…" : "Ver más conversaciones"}
                  </StudioButton>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ========================================================================= */
          /* VISTA 2: CONVERSACIÓN CON EL ALUMNO (Detail)                              */
          /* (Modo simplificado si fue directo, enfocado en mensajería)                */
          /* ========================================================================= */
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Header de conversación */}
            <div className="flex flex-col gap-3 border-b border-border p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <StudioButton
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={handleBackToInbox}
                    data-testid="chat-back-to-conversations"
                    data-test-back="chat-back-to-inbox"
                  >
                    <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
                    Volver a chats
                  </StudioButton>
                  <h2
                    id="chat-drawer-title"
                    className="s-t-title flex min-w-0 items-center gap-2 text-foreground"
                  >
                    <span className="truncate">Chat con {currentAlumno.nombre_completo}</span>
                    <Badge variant="neutral" className="shrink-0">
                      Equipo
                    </Badge>
                  </h2>
                  <p className="s-t-sec text-muted-foreground">
                    Hilo de equipo sincronizado en tiempo real
                  </p>
                </div>
                {closeButton}
              </div>

              {/* En modo NO simplificado (si entra desde Inbox), permite gestionar responsable */}
              {!isDirectMode && (
                <>
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="s-t-sec text-muted-foreground">
                        Responsable:
                      </span>
                      <Badge variant="neutral" data-testid="chat-responsable-badge">
                        {conversation?.responsable_nombre || "Profesor principal"}
                      </Badge>
                      <StatusBadge variant="neutral" size="sm" data-testid="chat-estado-badge">
                        {conversation?.estado || "ABIERTA"}
                      </StatusBadge>
                    </div>
                    <StudioButton
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => setIsTransferOpen(!isTransferOpen)}
                      aria-expanded={isTransferOpen}
                      aria-controls="coach-chat-transfer-panel"
                      data-testid="toggle-transfer-btn"
                    >
                      {isTransferOpen ? "Cerrar" : "Transferir"}
                    </StudioButton>
                  </div>

                  {isTransferOpen && (
                    <div
                      id="coach-chat-transfer-panel"
                      className="s-bloque grid gap-3"
                      data-testid="transfer-panel"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="s-t-strong text-foreground">
                          Transferir conversación
                        </span>
                        <span className="s-t-sec text-subtle-foreground">
                          Queda registrado en el historial de cambios
                        </span>
                      </div>
                      <TransferenciaAlcanceNota className="s-t-sec text-muted-foreground" />
                      <Field label="Nuevo responsable" htmlFor="coach-chat-transfer-target">
                        <Select
                          id="coach-chat-transfer-target"
                          size="sm"
                          value={transferTargetCoachId}
                          onChange={(e) => setTransferTargetCoachId(e.target.value)}
                          data-testid="transfer-target-select"
                        >
                          {transferCoachOptions.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nombre} ({c.rol})
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Motivo de transferencia:" htmlFor="coach-chat-transfer-motivo">
                        <Input
                          id="coach-chat-transfer-motivo"
                          type="text"
                          size="sm"
                          value={transferMotivo}
                          onChange={(e) => setTransferMotivo(e.target.value)}
                          placeholder="Ej.: Reasignación por especialidad técnica / guardia"
                          data-testid="transfer-motivo-input"
                        />
                      </Field>
                      <div>
                        <StudioButton
                          type="button"
                          size="sm"
                          variant="default"
                          onClick={handleTransferir}
                          disabled={isTransferring}
                          loading={isTransferring}
                          data-testid="confirm-transfer-btn"
                        >
                          {isTransferring
                            ? "Transfiriendo…"
                            : "Confirmar transferencia"}
                        </StudioButton>
                      </div>
                      {transferSuccessMsg && (
                        <p
                          className="s-msj s-msj--ok"
                          data-testid="transfer-success-msg"
                        >
                          <CheckCircle className="s-ic s-ic-16" aria-hidden="true" />
                          {transferSuccessMsg}
                        </p>
                      )}
                      {transferErrorMsg && (
                        <p
                          className="s-msj s-msj--error"
                          data-testid="transfer-error-msg"
                        >
                          <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
                          {transferErrorMsg}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {syncErrorBanner}

            {/* Banner offline */}
            {offlineBanner}

            {/* Messages body */}
            <div
              className="s-chat-hilo min-h-0 flex-1 overflow-y-auto"
              data-testid="coach-chat-messages-container"
            >
              {chatMessages.length === 0 ? (
                <EmptyState
                  size="compact"
                  bordered={false}
                  icon={<MessageSquare className="s-ic s-ic-24" aria-hidden="true" />}
                  title="No hay mensajes previos en este hilo. ¡Sé el primero en escribir!"
                />
              ) : (
                <>
                  {conversation?.hayMasMensajes && (
                    <StudioButton
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={verAnteriores}
                      disabled={cargandoAnteriores}
                      className="self-center"
                      data-testid="coach-chat-ver-anteriores"
                    >
                      {cargandoAnteriores ? "Cargando…" : "Ver anteriores"}
                    </StudioButton>
                  )}
                  {chatMessages.map((msg) => (
                  <div key={msg.id} className="flex flex-col">
                    {msg.es_staff ? (
                      /* Mensaje emitido por un miembro del staff de entrenadores */
                      <div
                        className="flex flex-col items-end gap-1"
                        data-testid={`staff-message-${msg.id}`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="s-t-sec text-foreground"
                            data-testid={`staff-author-${msg.id}`}
                          >
                            {msg.remitente_nombre}
                          </span>
                          <Badge variant="neutral">Equipo</Badge>
                          <span
                            className="s-t-sec text-subtle-foreground"
                            title="Rol: profesor"
                          >
                            (profesor)
                          </span>
                        </div>

                        <div className="flex w-full items-end justify-end gap-2">
                          <p className="s-burbuja s-burbuja--propia">{msg.contenido}</p>
                          <Avatar
                            size="sm"
                            title={msg.remitente_nombre}
                            aria-label={`Avatar de ${msg.remitente_nombre}`}
                            role="img"
                          >
                            <AvatarFallback>{iniciales(msg.remitente_nombre)}</AvatarFallback>
                          </Avatar>
                        </div>

                        <div className="s-t-sec mr-8 flex items-center gap-2 tabular-nums text-subtle-foreground">
                          {msg.requiere_lectura_inicio && (
                            <Badge variant="neutral" data-testid={`msg-push-badge-${msg.id}`}>
                              Aviso inicio
                            </Badge>
                          )}
                          <span data-testid={`msg-timestamp-${msg.id}`}>
                            {msg.hora}
                          </span>
                          {msg.estado_envio === "pendiente" ? (
                            <span className="inline-flex items-center gap-1 text-warning-soft-foreground">
                              <Timer className="s-ic s-ic-16" aria-hidden="true" />
                              Pendiente
                            </span>
                          ) : (
                            <span
                              data-testid={`msg-read-receipt-${msg.id}`}
                              data-acuse={msg.leido ? "leido" : "enviado"}
                              role="img"
                              aria-label={msg.leido ? "Leído por el alumno" : "Enviado"}
                              title={msg.leido ? "Leído por el alumno" : "Enviado (no leído aún)"}
                              className={
                                msg.leido
                                  ? "inline-flex text-foreground"
                                  : "inline-flex text-subtle-foreground"
                              }
                            >
                              {msg.leido ? (
                                <CheckCheck className="s-ic s-ic-16" aria-hidden="true" />
                              ) : (
                                <Check className="s-ic s-ic-16" aria-hidden="true" />
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      /* Mensaje emitido por el alumno */
                      <div
                        className="flex flex-col items-start gap-1"
                        data-testid={`athlete-message-${msg.id}`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="s-t-sec text-muted-foreground">
                            {msg.remitente_nombre}
                          </span>
                          <Badge variant="neutral">Alumno</Badge>
                        </div>

                        <div className="flex w-full items-start gap-2">
                          <Avatar
                            size="sm"
                            title={msg.remitente_nombre}
                            aria-label={`Avatar de ${msg.remitente_nombre}`}
                            role="img"
                          >
                            <AvatarFallback>{iniciales(msg.remitente_nombre)}</AvatarFallback>
                          </Avatar>
                          <p className="s-burbuja s-burbuja--ajena">{msg.contenido}</p>
                        </div>

                        <span className="s-t-sec ml-8 tabular-nums text-subtle-foreground">
                          {msg.hora}
                        </span>
                      </div>
                    )}
                  </div>
                  ))}
                </>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Formulario de envío ergonómico con toggle de Push en inicio */}
            <form onSubmit={handleSend} className="s-chat-redacta flex-col items-stretch">
              {/* GOZS-1706: mensajes predeterminados del entrenador, un toque los envía. */}
              <ChatMensajesPredeterminados isLive={isLive} onEnviar={enviarTexto} />
              <div data-testid="coach-chat-push-toggle" className="s-t-sec">
                <Checkbox
                  id="coach-chat-push-checkbox"
                  checked={pushOnHome}
                  onChange={(e) => setPushOnHome(e.target.checked)}
                  data-testid="coach-chat-push-checkbox"
                  label="Avisar al abrir la app"
                />
              </div>
              <div className="flex gap-2">
                <Input
                  type="text"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={`Responder como ${activeCoachSender.nombre}...`}
                  aria-label="Mensaje"
                  className="min-w-0 flex-1"
                  data-testid="coach-chat-input"
                />
                <StudioButton
                  type="submit"
                  variant="default"
                  data-testid="coach-chat-send-btn"
                >
                  Enviar
                </StudioButton>
              </div>
            </form>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
