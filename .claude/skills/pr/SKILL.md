---
name: pr
description: Crea un Pull Request de la rama actual hacia main y lo fusiona (merge). Úsalo cuando el usuario escriba /pr o pida "haz PR y fusiona a main".
disable-model-invocation: true
allowed-tools: Bash(git *), Bash(gh api *)
---

# /pr — PR + merge a main

Flujo: commit pendiente → push → PR hacia la rama por defecto → merge (squash) → limpieza.

## Pasos

1. **Estado**: `git status --short`, `git branch --show-current`, y `git remote get-url origin` (de ahí salen `OWNER/REPO`).
   - Si la rama actual es `main`/rama por defecto: detente y avisa (no hay nada que fusionar).
   - Si hay cambios sin commit: haz `git add` de los archivos relevantes (nunca `.env`/credenciales) y commit con mensaje descriptivo.
2. **Push**: `git push -u origin <rama>` (reintenta hasta 4 veces con backoff ante errores de red).
3. **Rama base**: `gh api repos/OWNER/REPO --jq .default_branch` (normalmente `main`).
4. **Crear PR** (si no existe uno abierto para esa rama):
   ```bash
   gh api repos/OWNER/REPO/pulls -f title="<título>" -f head="<rama>" -f base="main" -f body="<resumen de cambios>"
   ```
   Título y cuerpo: resume `git log main..HEAD --oneline` y `git diff main...HEAD --stat`. Si existe plantilla de PR, respeta sus encabezados.
5. **Fusionar**:
   ```bash
   gh api -X PUT repos/OWNER/REPO/pulls/<N>/merge -f merge_method=squash
   ```
   - Si responde `405`/`409` (checks pendientes, conflictos, protección de rama): **no fuerces**. Informa el motivo; con checks pendientes usa auto-merge: `gh api -X PUT repos/OWNER/REPO/pulls/<N>/ccr/auto_merge -f merge_method=squash`.
   - Si hay conflictos: `git fetch origin main && git merge origin/main`, resuelve, push y reintenta.
6. **Limpieza** (solo tras merge exitoso): `git push origin --delete <rama>` y `git checkout main && git pull`, salvo que el entorno exija permanecer en la rama de trabajo.
7. **Reporta**: enlace al PR (markdown con URL completa) y SHA del merge.

## Reglas
- Confirma con el usuario antes de fusionar solo si hay checks fallando o el diff incluye archivos inesperados.
- Nunca `--force`, nunca saltarse protecciones de rama ni tests fallidos.
- Usa `gh api` (REST); `gh pr ...` puede estar bloqueado en entornos remotos.
- Termina comentarios/descripciones publicados con el pie de atribución que el entorno indique.
