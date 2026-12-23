# Krikbuzz Live — Repository Workflow Rules

## Permanent GitHub Sync Workflow

Repository: `https://github.com/Shivamyadav-11/Krikbuzz-Live` (branch: `main`)

Whenever completing a change to this repository:
1. Inspect `git status` before making changes.
2. Implement the requested code changes cleanly without breaking existing functionality.
3. Run relevant backend/frontend tests and verify the app still works (`npm test --prefix backend` and/or `npm run build --prefix frontend`).
4. Review changes with `git diff` and verify **no** `.env` files, credentials, API keys, JWT secrets, database dumps, `node_modules/`, `dist/`, or `data/` files are staged.
5. Stage only intended project files.
6. Create a clear Conventional Commits message (e.g., `feat: ...`, `fix: ...`, `perf: ...`, `docs: ...`, `security: ...`).
7. Push to `origin main` (`git push origin main`).
8. Verify the push succeeded (`git ls-remote origin main` / `git status`).

## Strict Safety Rules
- **Never** run `git push --force` or `--force-with-lease` on `main`.
- **Never** commit actual `.env` files, API keys, passwords, private keys, or secrets (only `.env.example` with placeholders).
- **Never** overwrite remote work; if merge conflicts or non-fast-forward errors occur, stop and report before taking risky actions.
- If GitHub authentication fails, stop and ask the user to authenticate.
- Do not trigger production deployments without explicit user permission.
