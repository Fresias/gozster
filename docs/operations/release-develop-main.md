# Protocolo de release `develop` → `main` y rollback

> **Fuente:** GOZS-943 (épica GOZS-682). Escrito con lo que pasó en los dos pases reales a producción: PR #749 (30/11, merge commit `3a7145aa`) y PR #772 (1/12, squash `17ec9233`).
> **Alcance:** cada promoción de `develop` (`gozster-dev`) a `main` (`gozster-prod` + Vercel Production).
> **Región (GOZS-1434, ADR-006):** `gozster-dev` y `gozster-prod` en Supabase `sa-east-1` (São Paulo); las funciones de Vercel en `gru1`, fijado en `vercel.json`. Si un proyecto se muda, `vercel.json` se muda con él: una función lejos de la base suma un RTT por consulta.
> **Documentos relacionados:** `docs/architecture/migraciones-supabase.md` (migraciones), `docs/architecture/backups-r2.md` (backups y restore), `docs/qa/ci-pr-failure-handling-protocol.md` (CI roja).

## 1. Roles

| Rol | Quién | Qué hace |
|---|---|---|
| **Autoriza el pase (Go/No-go)** | Gabriel | Da el OK escrito en el issue del pase. Sin OK no se mergea a `main`. |
| **Ejecuta el pase** | `@PM-GOZster` | Freeze, checklist, backup, migraciones, Edge Functions, PR de promoción, humo y cierre. |
| **Valida calidad** | `@qa-eng` | `QA APPROVED` de cada PR del alcance y la suite Playwright sobre el `develop` congelado. |
| **Aprueba en GitHub** | `Fresias` | Approve de la PR de promoción (el ruleset `Proteger` exige 1 review de code owner en `main`). |
| **Ops de producción (O-8)** | Gabriel y una **segunda persona autorizada** | Son las únicas con acceso al proyecto `gozster-prod` en Supabase y a Vercel. |

**Segunda persona autorizada de O-8:** **pendiente de que Gabriel la nombre** (nombre y fecha de alta como miembro de `gozster-prod`). Mientras no exista:

- Si Gabriel no está, **no hay pase**. El rollback de aplicación (§6.1 y §6.2) lo puede hacer `@PM-GOZster`, porque solo toca GitHub/Vercel. El restore de base (§6.4) **espera a Gabriel**.

**Excepción de O-8: acceso de agentes a Supabase por MCP (GOZS-1369).** Ningún agente cambia una base en caliente: todo cambio de esquema o de datos va por una migración versionada en un PR.

| MCP | Agentes | Alcance |
|---|---|---|
| `supabase-dev` (`gozster-dev`) | `fullstack-eng` y `qa-eng` | Solo lectura (esquema, advisors, logs, consultas `SELECT`). La escritura va solo por migraciones, que aplica el deploy de `develop`. |
| `supabase-prod` (`gozster-prod`) | Solo `PM-GOZster` | Solo lectura y **sin el grupo `database`** (no ve filas). Únicamente advisors y logs, en los pases `develop` → `main` y en los incidentes. Cualquier otro agente que necesite una lectura de prod se la pide al PM en la issue. |

## 2. Precondiciones (checklist Go/No-go)

Copiar este checklist en el issue del pase y tildarlo con evidencia (link, SHA o salida de comando):

- [ ] **Freeze de `develop`:** SHA congelado anotado en el issue (`git rev-parse origin/develop`). No se mergea nada más a `develop` hasta cerrar el pase.
- [ ] **Autopilots pausados** (ej. `Madrugada`), para que nadie abra PRs contra `develop` durante el pase.
- [ ] **Alcance cerrado:** todos los PRs incluidos tienen `QA APPROVED` en Multica y approve de `Fresias` en GitHub. Listado en el cuerpo de la PR de promoción (tabla commit / PR / qué hace).
- [ ] **CI verde en el SHA congelado:** `gh run list --branch develop --workflow CI --limit 1` en `success`.
- [ ] **Playwright en verde sobre `develop` integrado:** los specs `tests/e2e/qa-prelaunch-*.e2e.ts`, `qa-g5-studio-base-vacia.e2e.ts` y `rutinas-biblioteca.e2e.ts` con **0 fallos**:
  ```bash
  npx playwright test tests/e2e/qa-prelaunch- tests/e2e/qa-g5-studio-base-vacia.e2e.ts tests/e2e/rutinas-biblioteca.e2e.ts
  ```
  Si un spec falla por un cambio de UX intencional (pasó en GOZS-709 con P-01/P-03), se corrige el **spec** en un PR a `develop` (GOZS-946). Nunca `.skip`.
- [ ] **Edge Functions cambiadas redesplegadas en dev (`twxlqjjyyuftcpmipitp`)**, antes del humo y de `@dogfood-user`. `.github/workflows/deploy-dev.yml` solo aplica migraciones SQL y el SHA del badge `DEV · PREVIEW · <sha7>` solo valida el frontend: una función vieja en dev pasa desapercibida.
  ```bash
  git diff --stat origin/main origin/develop -- supabase/functions   # si toca _shared/, redesplegar todas las que lo importan
  npx supabase functions deploy <funcion> --project-ref twxlqjjyyuftcpmipitp
  ```
- [ ] **Humo en `gozster-dev`** sobre el deploy de `develop`: login coach, alta de alumno, asignar plan, sesión del atleta con al menos una serie, y que el Studio muestre la sesión. La **alta de alumno se hace desde `/studio`**, nunca desde el panel de Supabase: el panel omite CORS (`GOZSTER_ALLOWED_ORIGINS`), `must_change_password` y `rol: "ALUMNO"`, así que un humo por el panel da verde con la Edge Function rota.
- [ ] **Corrida `@dogfood-user` sobre el SHA congelado** (el badge debe mostrar `DEV · PREVIEW · <sha7>` del freeze). Modo **`warn`** (no bloquea el pase) hasta cerrar la calibración GOZS-1089. Pasarle la lista de fingerprints conocidos para que no los reporte como nuevos (ej. `coach:/studio:alta:friccion`) y adjuntar su reporte al issue del pase. Al **cerrar** el pase, limpiar los datos `dogfood-*` (primero dry-run, después `--execute`):
  ```bash
  node scripts/reset-dogfood-dev.mjs --project-ref twxlqjjyyuftcpmipitp
  node scripts/reset-dogfood-dev.mjs --project-ref twxlqjjyyuftcpmipitp --execute   # requiere SUPABASE_ACCESS_TOKEN, DOGFOOD_COACH_EMAIL y SUPABASE_SERVICE_ROLE_KEY de dev
  ```
- [ ] **Migraciones nuevas revisadas:** `git diff --stat origin/main origin/develop -- supabase/migrations` muestra solo archivos **nuevos** y todos son expand/contract (§4).
- [ ] **Backup cifrado del momento** en R2 (§3, paso 1).
- [ ] **OK de Gabriel** escrito en el issue.
- [ ] **Tracking de los ~30 usuarios reales** (mientras dure la etapa de primeros usuarios), actualizado en el issue del pase:
  - **Dispositivos:** distribución real por canal de feedback/alta, con conteo por SO (iOS/Android/desktop), navegador y modo (`standalone` instalada vs pestaña). Si **iOS supera el 40 %**, se abre un issue para sumar WebKit a las corridas de `@dogfood-user` y Playwright.
  - **Bugs de humanos:** cada bug que reporta un usuario real se etiqueta `visto-por-agente: sí` si `@dogfood-user` (o la suite E2E) ya lo había reportado antes, o `visto-por-agente: no` si no. Los `no` son candidatos a nuevos bugs sembrados de la calibración (GOZS-1089).

## 3. Orden fijo de despliegue

`backup → migraciones → Edge Functions → merge a main / Vercel → humo en prod`

Producción se despliega con la **integración Git nativa de Vercel**: el merge a `main` publica el frontend. Por eso **la base y las Edge Functions van antes del merge**. Si se aplican después, el frontend nuevo corre unos minutos contra una base vieja.

1. **Backup** (≈ 3 min). Correr el workflow manual y esperar a que termine:
   ```bash
   gh workflow run backup-production.yml --repo Fresias/gozster
   gh run watch --repo Fresias/gozster "$(gh run list --repo Fresias/gozster --workflow backup-production.yml --limit 1 --json databaseId --jq '.[0].databaseId')" --exit-status
   ```
   Anotar en el issue el nombre del archivo `gozster-prod-<timestamp>.sql.gz.enc` que aparece en el log.
2. **Migraciones** (≈ 2 min) con la CLI, desde una checkout limpia del SHA congelado:
   ```bash
   npx supabase link --project-ref <ref-gozster-prod>
   npx supabase db push --remote
   node scripts/check-supabase-migrations.mjs --remote <ref-gozster-prod>   # esperado: 0 pendientes
   ```
   No usar `workflow_dispatch` de `deploy-production.yml` con `apply_migrations=true`. Aplica bien las migraciones, pero el job `deploy` termina en rojo porque el entorno `production` no tiene secrets `VERCEL_*` (§8.2).
3. **Edge Functions** (≈ 2 min): redesplegar solo las que cambiaron (`git diff --stat origin/main origin/develop -- supabase/functions`). `enviar-push` **no se despliega** mientras el push siga oculto (F-8):
   ```bash
   npx supabase functions deploy alta-alumno-directa --project-ref <ref-gozster-prod>
   npx supabase functions deploy resetear-password-alumno --project-ref <ref-gozster-prod>
   ```
4. **PR de promoción y merge** (≈ 10 min con CI):
   - **Antes de abrir la PR:** el job `harness-debt` corre en `main` tras el merge y cuenta como deuda las lecciones de `develop` aún sin procesar (límite 14). Simulá el merge: `git merge --no-commit --no-ff origin/develop` sobre `main` y `node harness-kit/core/scripts/harness-propose.mjs --check-debt --max-debt 14`. Si da exit 1, consolidá en `develop` con una PR `chore/<n>-harness-debt-<slug>` (merge de `origin/main`, `--consolidate`, luego `--generate --mark-processed`; etiqueta `harness-authorized`) y mergeala antes del pase (GOZS-1612).
   ```bash
   gh pr create --repo Fresias/gozster --base main --head develop \
     --title "release: pase develop → main (<resumen>)" --body-file ../release-body.md
   ```
   - `harness/merge-check` reconoce las promociones (`head=develop`, `base=main`) sin issue propio desde GH #773 / PR #774. En los pases #749 y #772 fallaba porque `develop` no tiene `<issue-#>` en el nombre. Si vuelve a fallar por eso, es una regresión del harness y se reporta, **no** se bypassea.
   - Checks requeridos por el ruleset `Proteger`: `harness/merge-check` y `Typecheck, Lint & Test`, con la rama al día (`strict`).
   - Método de merge: ver §8.3.
5. **Vercel** (≈ 2 min): confirmar el deploy `success` de Production en `https://gozster.vercel.app` y que **no** aparezca el badge `DEV`.
6. **Humo en prod** (≈ 10 min, dentro de los **15 min** posteriores al deploy): login coach y atleta, alta de alumno, sesión con una serie registrada y visible en el Studio, reset de contraseña por el coach. Después:
   ```sql
   -- SQL Editor de gozster-prod: errores nuevos desde el deploy
   SELECT created_at, contexto, mensaje_humano FROM public.errores_app
   WHERE created_at > '<hora-del-deploy-UTC>' ORDER BY created_at DESC LIMIT 20;
   ```
   Revisar también los Security/Performance Advisors de `gozster-prod`: no debe haber alertas nuevas.
7. **Cierre** (§7): tag, realinear `develop`, levantar el freeze, reactivar autopilots y avisar.
   ```bash
   git tag -a v<X.Y.Z> <sha-merge-main> -m "release <fecha>" && git push origin v<X.Y.Z>
   ```

## 4. Política de migraciones: expand/contract

Regla: **un rollback de aplicación nunca obliga a tocar la base.** Cada migración del pase tiene que funcionar con el frontend nuevo **y** con el frontend anterior.

| Permitido en un pase (expand) | Prohibido en el mismo pase que el código que deja de usarlo (contract) |
|---|---|
| Tabla o columna nueva nullable o con `DEFAULT` | `DROP COLUMN` / `DROP TABLE` / renombrar |
| `ALTER TYPE ... ADD VALUE` | Borrar un valor de enum o cambiar un tipo de columna |
| RPC nueva, o `CREATE OR REPLACE` con firma compatible (parámetros nuevos con `DEFAULT NULL`) | Cambiar o borrar la firma de una RPC que usa el frontend publicado |
| Policy RLS que **amplía** el acceso legítimo o cierra un agujero de seguridad | `NOT NULL` sobre una columna que el frontend anterior no completa |
| Limpieza de datos idempotente y acotada (ej. `20261201120000_sesiones_fantasma_...`) | Borrado masivo sin backup del momento |

El **contract** (borrar lo viejo) va en un pase **posterior**, cuando ya ningún frontend publicado lo usa. Además siguen valiendo las reglas de `migraciones-supabase.md`: append-only, idempotentes, solo por CLI.

## 5. Disparadores de rollback

Se considera **incidente** si, dentro de la **ventana de observación de 60 min** desde el deploy de Vercel, pasa cualquiera de estas cosas:

- La prueba de humo de §3 paso 6 falla en cualquier punto.
- No se puede iniciar sesión (coach o atleta) o no se puede dar de alta un alumno.
- Se pierden o no se guardan series o sesiones del atleta (incluida la cola offline).
- Aparecen en `errores_app` errores nuevos que no existían antes del deploy y que se repiten.
- Hay pantallas con datos demo, datos de otro usuario o el badge `DEV` en producción.
- Un Advisor de seguridad nuevo de nivel `ERROR` (ej. tabla sin RLS).

**Quién decide:** `@PM-GOZster` decide y ejecuta el rollback de aplicación (§6.1 a §6.3) **sin esperar aprobación**, dentro de los **15 min** desde que detecta el incidente, y avisa a Gabriel. El restore de base (§6.4) lo decide **solo Gabriel**.

Fuera de la ventana de 60 min, un bug nuevo se trata como `fix/` normal contra `develop` salvo que afecte login, datos o seguridad: en ese caso aplica este mismo protocolo.

## 6. Rollback por capa

Se baja capa por capa, de la más barata a la más cara, y se para en cuanto se resuelve el incidente.

### 6.1. Frontend: Instant Rollback de Vercel (≈ 1–2 min, primera opción)

Vercel Dashboard → proyecto `gozster` → **Deployments** → el deploy de Production anterior → **Instant Rollback**. Con un token de Vercel en la máquina, es lo mismo que:

```bash
npx vercel rollback <url-del-deploy-anterior> --token "$VERCEL_TOKEN"
```

No cambia `main`: el próximo merge vuelve a publicar. Por eso va siempre seguido de §6.2.

### 6.2. Código: `git revert` en `main` (≈ 10–15 min con CI)

`main` no acepta push directo ni force-push (ruleset `Proteger`), así que el revert entra por PR:

```bash
git fetch origin && git switch -c fix/<issue>-revert-release origin/main
git revert -m 1 <sha-merge-main>   # si la promoción entró como merge commit (ej. 3a7145aa)
git revert <sha-squash-main>       # si entró como squash (ej. 17ec9233)
git push origin fix/<issue>-revert-release
gh pr create --repo Fresias/gozster --base main --title "revert: release <fecha>" --body "Rollback del pase <fecha> (§6.2 de docs/operations/release-develop-main.md)"
```

Después del merge, Vercel publica `main` revertido y ya se puede deshacer el Instant Rollback. El arreglo se hace en `develop` y viaja en el próximo pase. Antes, hay que revertir el revert en `develop` para que no se pierda el código.

### 6.3. Edge Functions: redeploy de la versión anterior (≈ 3 min)

```bash
git switch --detach <tag-o-sha-anterior>   # ej. v1.0.0-prod
npx supabase functions deploy <funcion> --project-ref <ref-gozster-prod>
git switch -
```

### 6.4. Base de datos: restore desde R2 (≈ 30–60 min con downtime). **Último recurso, solo con aprobación explícita de Gabriel**

Con expand/contract (§4) no debería hacer falta nunca. Se usa solo si una migración o una limpieza **corrompió o borró datos**. Costos:

- Se pierde todo lo escrito en producción después del backup del paso 1.
- **Todos los usuarios tienen que volver a iniciar sesión** (`auth.sessions` no viaja en el dump).

Pasos, con Gabriel o la segunda persona de O-8 al mando:

1. **Backup del estado actual**, aunque esté roto, para poder recuperar filas después: `gh workflow run backup-production.yml --repo Fresias/gozster`.
2. Rollback de aplicación (§6.1 a §6.3) a la versión que corresponde al backup.
3. Descargar y verificar el backup del paso 1 de §3 según `docs/architecture/backups-r2.md` §3.1 y §3.2.
4. **Ensayar primero en local** (`backups-r2.md` §3.3) y validar conteos.
5. Restaurar en `gozster-prod` siguiendo `backups-r2.md` §3.5 pasos 2 a 5 (preparar destino, `verify --restore-url "$SUPABASE_DB_URL" --allow-remote`, Vault, `pg_cron` y Edge Functions). **No** correr `supabase db push` después del restore.
6. Humo completo (§3 paso 6) y borrar los archivos descifrados locales.

## 7. Comunicación y post-mortem

**Dónde se avisa:** en el **issue del pase en Multica** (hijo de la épica vigente), con un comentario por hito:

1. **Inicio:** SHA congelado, alcance (lista de PRs) y checklist §2 completo.
2. **Cierre:** SHA de `main`, migraciones aplicadas (`N/N`, 0 pendientes), Edge Functions desplegadas, resultado del humo, tag.
3. **Incidente** (si lo hay): hora, síntoma, capa revertida y estado actual. Se menciona a Gabriel **solo** en incidentes y en decisiones del §6.4.

La PR de promoción se enlaza en los tres comentarios.

**Cierre técnico:**

- Si la promoción entró por squash, sincronizar `main` → `develop` (en el pase #772 fue el commit `64725580`, `chore: sync main into develop`). Si no se hace, el próximo pase muestra commits que ya están en producción.
- **La PR automática de sync `main` → `develop` (`sync-main-to-develop.yml`) se mergea siempre con merge commit (`gh pr merge <n> --merge`), nunca con squash.** Con squash, `develop` recibe el contenido pero no la historia de `main`, y el próximo sync choca en los mismos archivos: pasó con #1017, que dejó trabado a #1040. Si el sync automático trae conflictos, como su head es `main` no se resuelve ahí. Se hace el merge en una rama `chore/<n>-harness-…` desde `develop`, con `git merge origin/main` y resolviendo a favor de `main`, y se **pushea directo a `develop`** (ver lecciones abajo). No sirve una PR desde esa rama: `harness/merge-check` solo reconoce como sync una PR con head `main`, y en cualquier otra rechaza el registro PPC que ya está en `main` (#1041, resuelto con el push `55a5cec`). La PR automática se cierra sola.
- Confirmar `gh api repos/Fresias/gozster --jq .allow_merge_commit` según §8.3 y el ruleset `Proteger` en `active`.
- Reactivar autopilots y avisar del fin del freeze.

**Post-mortem (dentro de las 48 h, siempre que hubo incidente o desvío del protocolo):** una línea en `harness/experience/<ISSUE-DEL-PASE>.jsonl`:

```json
{"id":"exp-<issue>-release","timestamp":"<ISO-8601>","task":"<ISSUE>","proposal":"release develop→main","probe_result":"<ok|rollback-6.1|rollback-6.2|restore-6.4>","lesson":"Qué pasó: … · Causa: … · Qué cambiamos en el protocolo: …","verified":true,"tags":["release","rollback"]}
```

Si la lección cambia el protocolo, se edita este documento en la misma PR.

### Lecciones ya incorporadas de los pases #749 y #772

- `harness/merge-check` rechazaba las PRs de promoción (`develop` no tiene número de issue). Lo arregló GH #773 / PR #774 (`isPromotion`).
- El ruleset de `main` aplica a la **rama por defecto**: `develop` no tiene protección y un sync se puede pushear directo. Usarlo solo para el sync de §7.
- Los specs E2E viejos de `main` fallaron por cambios de UX intencionales: el gate del pase usa el set `qa-prelaunch-*` acordado en GOZS-709.
- En #749 hubo que activar temporalmente `Allow merge commits` y después restaurarlo. En #772 se usó squash y hubo que sincronizar a mano. §8.3 elige un solo método.

## 8. Deuda técnica: estado y decisiones

| # | Tema | Estado al 2/12 | Decisión |
|---|---|---|---|
| 8.1 | `PRODUCTION_BACKUP_ENABLED=true` (O-1C de GOZS-708) | **Hecho.** Variable del repo en `true`, restore validado el 29/11 | Cerrado. El cron diario (`06:00 UTC`) corre solo. Drill de restore mensual según `backups-r2.md` §3.3 |
| 8.2 | Secrets `VERCEL_*` vs integración Git de Vercel | Production se publica por la **integración Git nativa**. `PRODUCTION_DEPLOY_ENABLED` no está definida y el entorno `production` solo tiene `SUPABASE_DB_URL` + R2 | **Mantener la integración Git nativa** ($0, sin token largo en GitHub). Las migraciones se aplican por CLI (§3 paso 2). Pendiente aparte: que el job `deploy` de `deploy-production.yml` no falle cuando no hay credenciales de Vercel |
| 8.3 | Merge commits en `Fresias/gozster` / sync `develop` ↔ `main` | Al 13/12: `allow_merge_commit=true` y `allow_squash_merge=true`. El ruleset `Proteger` permite merge, squash y rebase | Merge commit **solo** en las PRs de promoción `develop → main` y en las de sync `main → develop` (§7). Las PRs de producto a `develop` y las de arnés a `main` siguen con squash |
| 8.4 | Playwright en CI | **Hecho parcial** (GOZS-995, PR #768): job `E2E Smoke (selective, warn)` corre `--grep @smoke` en modo **warn** (no bloquea) | Sigue en warn hasta cerrar la calibración L-003. Mientras tanto, el set completo de §2 es gate **manual** del pase |
| 8.5 | Deploy de Edge Functions en el workflow de producción | **No existe**: es manual (§3 paso 3) | Manual por ahora (son 2 funciones y cambian poco). Se automatiza junto con 8.2 en un issue aparte cuando el entorno `production` tenga `SUPABASE_ACCESS_TOKEN` |
