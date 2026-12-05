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
copy .env.example .env
copy apps\api\.env.example apps\api\.env
copy apps\web\.env.example apps\web\.env
copy services\ai\.env.example services\ai\.env
```

In the root `.env`, replace every `change-me` with a generated secret (run once per secret):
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
| `PORT` | `4000` |
| `DATABASE_URL` | `postgresql://tutor_app:<pw>@localhost:5433/ai_tutor` |
| `MIGRATION_DATABASE_URL` | `postgresql://tutor_migrator:<pw>@localhost:5433/ai_tutor` (used only by migration scripts) |
| `JWT_SECRET` | generated secret |
| `ACCESS_TOKEN_TTL_MINUTES` / `REFRESH_TOKEN_TTL_DAYS` | `15` / `7` |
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

**`apps/web/.env`**
| Variable | Example |
|---|---|
| `VITE_API_BASE_URL` | `http://localhost:4000/api/v1` |
| `VITE_API_MOCK` | `false` (`true` = MSW mocks, no backend needed) |

**Never commit `.env` files.** Only the `.env.example` files are committed.

---

## 6. Run everything (planned commands)

```powershell
npm install                              # installs apps/web, apps/api, packages/contracts (npm workspaces)
npm run db:up                            # PostgreSQL + pgvector; first start creates roles + databases
npm run db:verify                        # checks logins and privileges of the three roles
npm run db:migrate                       # Prisma migrations (as tutor_migrator)
npm run db:seed                          # demo student + sample data
npm run dev:api                          # http://localhost:4000
npm run dev:web                          # http://localhost:5173

cd services\ai
uv sync                                  # creates .venv with pinned Python + packages
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Mock-mode quick start** (frontend or backend members without a model): set `AI_MODE=mock` and run the AI service as above. It starts in seconds and loads no models.
**Frontend-only quick start:** `VITE_API_MOCK=true` + `npm run dev:web`. The whole UI runs against MSW mocks.

---

## 7. Verify the setup

| Check | Expected |
|---|---|
| `docker compose ps` | `db` is *healthy* |
| `npm run db:verify` | Ends with `All database checks passed.` |
| `curl http://localhost:4000/health` | `{"status":"ok"}` |
| `curl http://127.0.0.1:8000/health -H "X-Internal-Token: <token>"` | `status: ok`, `mode: live` or `mock`, database `ok` |
| Open http://localhost:5173 | Login page. Log in with the seeded demo student |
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
| `vector` type does not exist | The DB wasn't created from the `pgvector/pgvector` image, or the migration enabling the extension hasn't run |
| Prisma proposes dropping custom indexes | **Don't apply it.** See database-schema § 9 and the pattern recorded in Phase 1 |
| Ollama is very slow / `ollama ps` shows 100% CPU | Check GPU drivers; try the 2B model; reduce `LLM_NUM_CTX`; close other apps |
| System freezes when the model loads | RAM exhausted: lower the WSL cap, close apps, set `RERANKER_ENABLED=false`, use mock mode while coding UI |
| First AI start is slow | It's downloading the embedding model to `HF_HOME` (once) |
| Tesseract not found | Set `TESSERACT_CMD` or add it to `PATH`, then restart the terminal |
| `uv` not recognised after install | Open a new terminal (PATH refresh) |
| CORS error in the browser | `WEB_ORIGIN` must exactly match the Vite URL, including the port |
| 401 between Node and Python | `AI_INTERNAL_TOKEN` differs between the two `.env` files |
