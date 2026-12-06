"""Turns bake-off explanations into a BLIND rating sheet (ai-architecture § 2.4).

Raters must not know which model wrote an answer, or they rate the name instead of the
text. So the answers are shuffled, model names are removed, and the mapping goes into a
separate answer key that only the person compiling results opens.

    uv run python -m eval.bakeoff.make_rating_sheet eval/bakeoff/results/<run>/explanations.jsonl

Writes rating_sheet.csv (open in Excel/Sheets; fill the score columns 1-5) and
answer_key.csv next to the input. Use --seed to reproduce a shuffle.
"""

import argparse
import csv
import json
import random
from pathlib import Path

SCORE_COLUMNS = ["correctness (1-5)", "clarity (1-5)", "level fit (1-5)", "factual error? (y/n)"]


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("files", nargs="+", type=Path, help="explanations.jsonl file(s)")
    parser.add_argument("--seed", type=int, default=None)
    args = parser.parse_args()

    items = [
        json.loads(line)
        for file in args.files
        for line in file.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    rng = random.Random(args.seed)
    rng.shuffle(items)
    folder = args.files[0].parent

    with (folder / "rating_sheet.csv").open("w", newline="", encoding="utf-8-sig") as sheet:
        writer = csv.writer(sheet)
        writer.writerow(
            ["item", "subject", "level", "prompt", "answer", "cut off?", *SCORE_COLUMNS, "notes"]
        )
        for number, item in enumerate(items, start=1):
            cut_off = "yes (hit the length cap)" if item.get("truncated") else ""
            writer.writerow(
                [f"R{number:02d}", item["subject"], item["level"], item["prompt"], item["answer"]]
                + [cut_off]
                + [""] * (len(SCORE_COLUMNS) + 1)
            )
    with (folder / "answer_key.csv").open("w", newline="", encoding="utf-8-sig") as key:
        writer = csv.writer(key)
        writer.writerow(["item", "model", "prompt id"])
        for number, item in enumerate(items, start=1):
            writer.writerow([f"R{number:02d}", item["model"], item["id"]])
    print(f"wrote {folder / 'rating_sheet.csv'} ({len(items)} answers) and answer_key.csv")


if __name__ == "__main__":
    main()
