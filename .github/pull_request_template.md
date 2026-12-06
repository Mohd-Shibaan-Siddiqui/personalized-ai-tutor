## What and why

<!-- What does this change do, and why? Link the plan/doc section it implements. -->

## How it was tested

<!-- Commands run, what you clicked through, screenshots for UI changes. -->

## Definition of Done (development-roadmap.md § 7.3)

- [ ] Works through the UI in the vertical slice (database → API → UI), or explains why not yet
- [ ] Tests written and passing (unit; integration for DB/API behaviour; authorization test for new endpoints)
- [ ] Security checklist passed (api-documentation.md § 10)
- [ ] Contracts regenerated and committed if shapes changed (`npm run contracts:generate`)
- [ ] Migration SQL read and reviewed, if there is a migration (docs/prisma-migrations.md)
- [ ] Docs updated (module doc, `docs/module-status.md`, `CLAUDE.md` if conventions changed)
- [ ] For AI features: measured on its evaluation set, results noted
- [ ] I can explain every line of this change, including AI-assisted parts (roadmap § 7.4)
