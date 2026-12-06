# Personalized AI Tutor

An AI-powered academic learning and productivity system for college students. It has four integrated modules built on one shared student knowledge model:

1. **Learn From Scratch**: structured, adaptive lessons with validated diagrams
2. **Study & Practice**: cited doubt solving (RAG), quizzes, rubric-based answer feedback
3. **Exam Intelligence**: previous-year-paper analysis, teacher-style patterns, pattern-informed practice questions
4. **Study Planner**: automatic, self-repairing study schedules with evidence-based progress tracking

All AI runs **locally** with open-weight models via Ollama. No paid AI APIs.

## Status

Design complete; **Phase 1 (foundation) in progress**. See [`docs/module-status.md`](docs/module-status.md).

## Getting started

Follow [`docs/setup-guide.md`](docs/setup-guide.md). Quick start for the database:

```powershell
copy .env.example .env      # then replace every "change-me" (instructions inside the file)
npm install
npm run db:up               # PostgreSQL 16 + pgvector in Docker, on localhost:5433
npm run db:verify           # checks roles, logins and privileges
```

## Documentation

| Topic | Document |
|---|---|
| System architecture and key decisions | [`docs/architecture.md`](docs/architecture.md) |
| Database schema | [`docs/database-schema.md`](docs/database-schema.md) |
| AI architecture (models, RAG, teaching engine) | [`docs/ai-architecture.md`](docs/ai-architecture.md) |
| Student knowledge model (mastery) | [`docs/student-knowledge-model.md`](docs/student-knowledge-model.md) |
| API contracts | [`docs/api-documentation.md`](docs/api-documentation.md) |
| Module designs | [`docs/modules/`](docs/modules/) |
| Roadmap, team workflow, decisions | [`docs/development-roadmap.md`](docs/development-roadmap.md) |
| Instructions for AI-assisted development | [`CLAUDE.md`](CLAUDE.md) |

## Licence

To be added. The repository will be public and open-source (required by PyMuPDF's AGPL licence; see `docs/ai-architecture.md` § 4.2).
