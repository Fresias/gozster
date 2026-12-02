# GOZSter — System Prompt & Guidelines

## Product Vision & Architecture
GOZSter: **Coach Studio** (Desktop/Web) y **Athlete App** (PWA/Offline-First) con Supabase, Zustand y Next.js 15.

## Verified Commands & Gate
- `npm ci`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm test`, `npx vitest run`.
- Gate: `npm test && npm run typecheck && npm run build`.

## Governance & Roles
- Squad: @backend-eng, @frontend-eng, @qa-eng. Ramas `<tipo>/<n>-<slug>` (`feature/`, `fix/`, `chore/`) donde `<n>` es siempre el ID de Multica (`GOZS-<n>`, nunca el `#` de GitHub; referenciar GH con `Refs #<gh>`). Commits convencionales.
- Flujo `develop` → `main`: PRs a `develop` (`gozster-dev`); `main` solo promociones y harness (`--base main`, `@Fresias`).
- PR y commits como AgentsMultica (nunca como una persona) → review @qa-eng en Multica (`review-selection.md`) → approve @Fresias en GitHub → merge con checks verdes.
