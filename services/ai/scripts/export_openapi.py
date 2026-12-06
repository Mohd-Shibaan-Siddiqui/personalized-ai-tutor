"""Writes packages/contracts/ai.openapi.json from the FastAPI app (no server, no models).

Run via the repo root: npm run contracts:generate
(or here: uv run python -m scripts.export_openapi)
"""

import json
from pathlib import Path

from app.core.settings import Settings
from app.main import create_app

TARGET = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "ai.openapi.json"


def main() -> None:
    settings = Settings(ai_mode="mock", ai_internal_token="x" * 32)  # placeholder, unused
    document = create_app(settings).openapi()
    text = json.dumps(document, indent=2, ensure_ascii=True) + "\n"
    # newline="\n": identical bytes on Windows and Linux (CI), so contracts:check is stable.
    TARGET.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {TARGET}")


if __name__ == "__main__":
    main()
