# GOZSter — System Prompt & Guidelines

## Product Vision & Architecture
GOZSter: **Coach Studio** (Desktop/Web) y **Athlete App** (PWA/Offline-First) con Supabase, Zustand y Next.js 15.

## Verified Commands & Gate
- `npm ci`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm test`, `npx vitest run`.
- Gate (lo corre `harness-ship`/`harness-gate.sh`, una vez): `npm run typecheck && npm run build && npm test`.

## Governance & Roles
- Squad: @backend-eng, @frontend-eng, @qa-eng, @UI/UX & Art Director (diseño). Ramas `<tipo>/<n>-<slug>`: `<n>` = ID de Multica (`GOZS-<n>`, no `#` GH; `Refs #<gh>`). Commits convencionales.
- Flujo `develop` → `main`: PRs a `develop` (`gozster-dev`); `main` solo promociones y harness (`--base main`, `@Fresias`).
- PR/commits: AgentsMultica (no persona) → review @qa-eng (+ qa-eng-claude en riesgo alto; `review-selection.md`) → approve @Fresias → merge del PM (verde).
