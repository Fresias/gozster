# GOZSter — Agentes

**Coach Studio** (web) y **Athlete App** (PWA offline-first) sobre Next.js 16.5, Zustand y Supabase.

## Comandos y gate
- `npm ci`, `npm run dev`.
- Gate: `npm run typecheck && npm run build && npm test`.

## Squad y flujo
- Squad: @fullstack-eng (implementa cada issue completo), @qa-eng (revisa) y @UI/UX & Art Director (diseño; no toca producción).
- Ramas `<tipo>/<n>-<slug>` con el ID de Multica (`GOZS-<n>`); el issue de GitHub va como `Refs #<gh>`. Commits convencionales.
- Flujo `develop` → `main`: los PR de producto van a `develop` (`gozster-dev`); a `main` solo promociones y arnés (`--base main`).
- Orden: PR de AgentsMultica → @qa-eng (`review-selection.md`) → aprobación de Gabriel (`Fresias` en GitHub) → merge del PM con CI en verde.
