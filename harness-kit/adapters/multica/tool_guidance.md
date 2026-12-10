## CLI de Multica

- **Cotas:** `--limit` ≤ 15, `--project` en las búsquedas y sin `2>&1` cuando la salida es JSON (mezclarlo hace parecer fallida una escritura exitosa).
- **Varias etapas:** `sub-issue.md.tmpl` (escenario trampa) y `--pr-auto-complete off`.
- **Cola nativa:** una sola asignación o mención (cada mención extra es una corrida paga); sin sleeps ni polling, solo wakeups por condición.
- **Estados terminales:** máximo 2 reintentos y después `blocked`; un wakeup sin acción termina sin comentario.
