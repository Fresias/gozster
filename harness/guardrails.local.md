# GOZSter

## Contratos
- Cero "Mynter" (ADR-005) y cero datos demo en modo real (`assertNoDemoLiteralsInLiveMode`); los `data-testid` existentes se mantienen (los usan los E2E).
- RPC: `DEFAULT NULL` en SQL es un parámetro opcional en TS. Modales: `isSaving` atómico y submit deshabilitado al guardar (evita envíos dobles).
- Specs SSR (React 19): mockeá los hooks de Zustand con `getState()`; sin `typeof window` en componentes.
- Reglas por ruta en `.claude/rules/` (fuente: `harness/rules/`), cargadas al tocar esos archivos: migraciones (`db.append-only`), E2E, PWA y hojas.

## Revisión de QA
- `CHANGES_REQUESTED` ronda 1/2: `in_progress` y comentario del bloqueo (ronda N/2) al asignado; QA en `todo` hasta `in_review`. Ronda 2/2: `blocked` y resumen para Gabriel.

## Flujo del arnés
- PR: `node harness-kit/core/scripts/harness-ship.mjs` (lección, gate, sello y PR); rama con ID de Multica (`Refs #<gh>`).
- Arnés: rama `chore/<n>-harness-<slug>` (PM), por PPC (`harness-probe` → `harness-compose --task GOZS-<n>`), sin editar a mano los generados; etiqueta `harness-authorized` de @Fresias (un push la revoca).
- UTF-8 sin BOM; en PowerShell, Write/Edit en vez de backticks o `Set-Content`, que cambian el encoding.
