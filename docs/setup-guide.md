# Setup Guide (Windows development machines)

> **Status:** v1.0 (pre-implementation). Tool installation (§ 2–4) can be done **now**, in Week 0. The project commands (§ 5–7) are the **planned** commands. Their exact names are finalized when Phase 1 creates the repository, and this file will be updated then.
> **Target:** Windows 11 laptops with ~12 GB RAM (architecture § 9). macOS/Linux work too; only the install commands differ.

---

## 1. What runs where

| Process | How | Port | Who needs it |
|---|---|---|---|
| PostgreSQL 16 + pgvector | Docker container (`pgvector/pgvector:pg16`) | **5433** on localhost (avoids a locally installed PostgreSQL on 5432) | Everyone |
| Node API (Express) | Native, `npm` | 4000 | Everyone |
| React app (Vite) | Native, `npm` | 5173 | Everyone |
| Python AI service (FastAPI) | Native, `uv` virtualenv | 8000 | Everyone (in **mock mode** if no model) |
| Ollama + LLM | Native Windows app | 11434 | Member 3 + whoever tests real AI |
| Tesseract OCR | Native install | — | Whoever works on ingestion (Phase 3+) |

Members who don't run a model set `AI_MODE=mock` in the AI service (§ 6), or use a teammate's Ollama over the LAN (§ 8).

---

## 2. Prepare the machine (memory matters)

1. **Close heavy apps** while developing with the model loaded (games, extra browsers, video calls).
2. **Cap Docker's WSL2 memory**: create `C:\Users\<you>\.wslconfig`:
   ```ini
   [wsl2]
   memory=3GB
   processors=4
   ```
   Then run `wsl --shutdown` in PowerShell and restart Docker Desktop. Without a cap, the WSL2 VM can take far more RAM than PostgreSQL needs.
3. Check you have **~25 GB free disk space** (Docker images, Node modules, Python packages incl. PyTorch, models).

---

## 3. Install the tools

Using **winget** (built into Windows 11). Run PowerShell as your normal user. If an ID isn't found, use `winget search <name>` to get the current ID.

**First, WSL2** (Docker Desktop needs it). Check with `wsl --status`. If it says WSL is not installed, run the following and **click Yes on the admin prompt** (the engine only; Docker brings its own Linux):
```powershell
Start-Process wsl.exe -ArgumentList "--install","--no-distribution" -Verb RunAs -Wait
```
**Restart Windows** after the installs below, before starting Docker Desktop.

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e          # Node.js, current LTS line
winget install --id astral-sh.uv -e               # Python package/venv manager (installs Python for us)
winget install --id Docker.DockerDesktop -e       # needs WSL2; restart when asked
winget install --id Ollama.Ollama -e              # only if you'll run the model
winget install --id UB-Mannheim.TesseractOCR -e   # only for ingestion/OCR work (Phase 3+)
```

| Tool | Version policy | Check with |
|---|---|---|
| Git | Latest | `git --version` |
| Node.js | **Current Active LTS** (pinned in `.nvmrc` during Phase 1) | `node -v` |
| Python | **3.12** (widest wheel support for PyTorch, PyMuPDF and sentence-transformers; managed by `uv`, pinned in `.python-version`) | `uv python list` |
| Docker Desktop | Latest (free for personal, education and open-source use) | `docker version` |
| Ollama | Latest | `ollama -v` |
| Tesseract | 5.x | `tesseract --version` |

**After installing Tesseract:** add its folder (usually `C:\Program Files\Tesseract-OCR`) to `PATH`, or set `TESSERACT_CMD` in the AI service's `.env` (§ 5).

**Editor (recommended):** VS Code with *ESLint*, *Prettier*, *Prisma*, *Python*, *Pylance*, *Tailwind CSS IntelliSense*, *Markdown Preview Mermaid Support* (so the diagrams in `docs/` render).

---

## 4. Ollama and models (Member 3, and anyone testing real AI)

### 4.1 Ollama settings
Set these as **user environment variables** (Settings → System → About → Advanced system settings → Environment Variables), then **quit and restart Ollama** from the system tray:

| Variable | Value | Why |
|---|---|---|
| `OLLAMA_MAX_LOADED_MODELS` | `1` | Never two LLMs in memory |
| `OLLAMA_NUM_PARALLEL` | `1` | One generation at a time |
| `OLLAMA_KEEP_ALIVE` | `30m` | Avoid reloading between requests |
| `OLLAMA_FLASH_ATTENTION` | `1` | Required for KV-cache quantization |
| `OLLAMA_KV_CACHE_TYPE` | `q8_0` | Halves context memory (confirmed or reverted by the bake-off) |

### 4.2 Pull the models
```powershell
ollama pull qwen3:4b-instruct-2507-q4_K_M    # default (~2.5 GB)
ollama pull qwen3.5:4b                       # challenger for the bake-off (~3.4 GB)
ollama pull qwen3.5:2b                       # fallback for weaker machines
```
Check each model's **licence on its Ollama/Hugging Face page** when pulling (ai-architecture § 15).

### 4.3 Check it works, and where it runs
```powershell
ollama run qwen3:4b-instruct-2507-q4_K_M "Explain 3NF in two sentences."
ollama ps     # PROCESSOR column: "100% GPU" is best; "CPU/GPU" split means partial offload; "100% CPU" is slowest
```
Record the result for **decision D1** (GPU) in `docs/model-evaluation.md` during the bake-off.

The embedding model (`BAAI/bge-small-en-v1.5`) is **not** pulled with Ollama. The AI service downloads it from Hugging Face on first start (into `HF_HOME`, § 5).

---

## 5. Configure the project (after Phase 1 creates the repository)

```powershell
git clone <repo-url> ai-tutor
cd ai-tutor
npm run setup:env        # creates .env and apps\api\.env with generated, matching passwords
```

`setup:env` never overwrites an existing `.env`, but it **appends variables that were added to an `.env.example` later**, so run it again after pulling changes. It currently creates the root and `apps/api` files; the `apps/web` and `services/ai` files are added to it in later Phase 1 steps. To make a secret by hand:
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### Environment variables (planned)

**Root `.env`** (Docker Compose; database role passwords):
| Variable | Purpose |
|---|---|
| `POSTGRES_PASSWORD` | Superuser (container setup only) |
| `TUTOR_MIGRATOR_PASSWORD` / `TUTOR_APP_PASSWORD` / `TUTOR_AI_PASSWORD` | The three roles (database-schema § 7), created by `infra/db/init/01-roles.sh` |
| `DB_PORT` | `5433` (host port of the database container) |

**`apps/api/.env`**
| Variable | Example |
|---|---|
| `NODE_ENV` / `LOG_LEVEL` | `development` / `info` |
| `PORT` | `4000` |
| `DATABASE_URL` | `postgresql://tutor_app:<pw>@localhost:5433/ai_tutor` |
| `MIGRATION_DATABASE_URL` | `postgresql://tutor_migrator:<pw>@localhost:5433/ai_tutor` (used only by migration scripts) |
| `TEST_DATABASE_URL` / `TEST_MIGRATION_DATABASE_URL` | Same, for the `ai_tutor_test` database (integration tests wipe it) |
| `JWT_SECRET` | generated secret (≥ 32 characters) |
| `ACCESS_TOKEN_TTL_MINUTES` / `REFRESH_TOKEN_TTL_DAYS` | `15` / `7` |
| `BCRYPT_COST` | `12` (tests use 4; production refuses < 12) |
| `WEB_ORIGIN` | `http://localhost:5173` (CORS + Origin check) |
| `AI_SERVICE_URL` | `http://127.0.0.1:8000` |
| `AI_INTERNAL_TOKEN` | generated secret (**same value** as in the AI service) |
| `STORAGE_DIR` | absolute path to the repo's `storage/` folder |

**`services/ai/.env`**
| Variable | Example |
|---|---|
| `AI_MODE` | `live` or `mock` |
| `AI_INTERNAL_TOKEN` | same secret as above |
| `DATABASE_URL` | `postgresql://tutor_ai:<pw>@localhost:5433/ai_tutor` (**restricted role**) |
| `STORAGE_DIR` | same folder as the API's (read-only use) |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` |
| `LLM_MODEL` | `qwen3:4b-instruct-2507-q4_K_M` |
| `LLM_NUM_CTX` | `8192` |
| `EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` |
| `RERANKER_ENABLED` | `false` |
| `TESSERACT_CMD` | `C:\Program Files\Tesseract-OCR\tesseract.exe` (if not on PATH) |
| `HF_HOME` | e.g. `D:\hf-cache` (model download cache; keep it off a nearly full C: drive) |

**`apps/web`** needs **no `.env`**. The Vite dev server **proxies** `/api` and `/health` to `http://localhost:4000`, so the browser only talks to `http://localhost:5173` (one origin: no CORS, and the refresh cookie stays first-party). Optional:
| Variable | Example |
|---|---|
| `VITE_API_MOCK` | `true` = MSW mocks, no backend needed (same as `npm run dev:web:mock`) |
| `API_PROXY_TARGET` (shell variable) | Only if the API is not on port 4000, e.g. `$env:API_PROXY_TARGET='http://localhost:4100'` |

**Never commit `.env` files.** Only the `.env.example` files are committed.

---

## 6. Run everything (✅ = works now; the rest arrives later in Phase 1)

```powershell
npm install                              # ✅ all workspaces; also generates the Prisma client
npm run db:up                            # ✅ PostgreSQL + pgvector; first start creates roles + databases
npm run db:verify                        # ✅ checks logins and privileges of the three roles
npm run db:migrate                       # ✅ applies Prisma migrations (as tutor_migrator)
npm run db:seed                          # ✅ demo student: demo@student.local / demo-student-2026
npm run dev:api                          # ✅ http://localhost:4000 (auto-restarts on change)
npm test                                 # ✅ API + web tests (API tests need the database running)
npm run dev:web                          # ✅ http://localhost:5173 (start dev:api first)
npm run dev:web:mock                     # ✅ the UI against MSW mocks, no backend or database needed

cd services\ai
uv sync                                  # creates .venv with pinned Python + packages
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Mock-mode quick start** (frontend or backend members without a model): set `AI_MODE=mock` and run the AI service as above. It starts in seconds and loads no models.
**Frontend-only quick start:** `npm run dev:web:mock`. The whole UI runs against MSW mocks (demo login `demo@student.local` / `demo-student-2026`; registered mock users are kept in the browser's localStorage).

---

## 7. Verify the setup

| Check | Expected |
|---|---|
| `docker compose ps` | `db` is *healthy* |
| `npm run db:verify` | Ends with `All database checks passed.` |
| `npm run db:status` | `Database schema is up to date!` |
| `curl http://localhost:4000/health` | `{"status":"ok"}` |
| `curl http://127.0.0.1:8000/health -H "X-Internal-Token: <token>"` | `status: ok`, `mode: live` or `mock`, database `ok` |
| Open http://localhost:5173 | Login page. Log in with the seeded demo student; you land on onboarding (the seed leaves it unfinished) |
| Tests: `npm test`, `cd services\ai; uv run pytest` | All pass (Python tests run in mock mode, no model needed) |

---

## 8. Sharing one model across the team (optional)

If only one laptop runs the model well, the others can use its Ollama over the **same trusted Wi-Fi/LAN**:

1. On the model laptop, set `OLLAMA_HOST=0.0.0.0:11434`, restart Ollama, and **allow port 11434 in Windows Firewall for Private networks only**.
2. On the other laptops, set `OLLAMA_BASE_URL=http://<that-laptop-ip>:11434` in `services/ai/.env`.

⚠️ **Ollama has no authentication.** Only do this on a private network you trust (never on public or campus-wide Wi-Fi), and turn it off afterwards.

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| Docker says WSL2 is missing | `wsl --install` in an admin PowerShell, restart |
| Port 5433 already in use | Change `DB_PORT` in the root `.env` and the port in the `DATABASE_URL`s |
| Roles/databases missing, or `.env` passwords changed after first start | The init script runs only on an empty volume: `npm run db:reset` (**deletes all local data**) |
| `docker` not recognized right after installing Docker Desktop | Open a new terminal (PATH is updated only for new ones) |
| `npm install` warns about install scripts "not yet covered by allowScripts" | npm 11 blocks dependency install scripts until approved. Approved ones are listed in the root `package.json` (`allowScripts`, exact versions). After a version bump, review the package, then `npm install-scripts approve <pkg>` and commit the change |
| `Cannot find module '../generated/prisma/client.js'` | The Prisma client wasn't generated: `npm run db:generate -w @ai-tutor/api` (it also runs automatically after `npm install`) |
| `npm install` hangs or fails with `ECONNRESET` | Some networks block `registry.npmjs.org`. Test with `curl.exe -I https://registry.npmjs.org/`; use another network for installs |
| `vector` type does not exist | The DB wasn't created from the `pgvector/pgvector` image, or the migration enabling the extension hasn't run |
| Prisma proposes dropping custom indexes | **Don't apply it.** Run `npm run db:drift` and follow `docs/prisma-migrations.md` § 3 |
| `npm run db:migrate` seems to hang | Prisma is silently waiting for a migration name because it found an unexpected difference. Ctrl+C, then `npm run db:drift` (`docs/prisma-migrations.md` § 2) |
| "The migration … was modified after it was applied" | An applied migration file was edited. Restore it from git (`git checkout -- <file>`); put corrections in a new migration |
| Prisma says "This line is invalid" for a file you didn't break | PowerShell added a byte-order mark. Re-save the file as UTF-8 without BOM (VS Code: status bar → encoding) |
| Ollama is very slow / `ollama ps` shows 100% CPU | Check GPU drivers; try the 2B model; reduce `LLM_NUM_CTX`; close other apps |
| System freezes when the model loads | RAM exhausted: lower the WSL cap, close apps, set `RERANKER_ENABLED=false`, use mock mode while coding UI |
| First AI start is slow | It's downloading the embedding model to `HF_HOME` (once) |
| Tesseract not found | Set `TESSERACT_CMD` or add it to `PATH`, then restart the terminal |
| `uv` not recognised after install | Open a new terminal (PATH refresh) |
| CORS error in the browser | `WEB_ORIGIN` must exactly match the Vite URL, including the port |
| 401 between Node and Python | `AI_INTERNAL_TOKEN` differs between the two `.env` files |
