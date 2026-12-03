"""Write a complete public finance edition, keeping any prior file on failure."""

import argparse
import asyncio
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

from app.finance_daily import SYDNEY, recent_news
from app.finance_questions import PUBLIC_FIELDS, generate_daily_questions
from app.finance_sources import fetch_finance_news


async def build_edition():
    headlines = await fetch_finance_news()
    now = datetime.now(UTC)
    day = now.astimezone(SYDNEY).date().isoformat()
    news = recent_news(headlines, now)
    if not news:
        raise ValueError("No current public releases are available.")

    config = {
        "model": os.getenv("OLLAMA_MODEL", ""),
        "ollama_url": os.getenv("OLLAMA_URL", "http://127.0.0.1:11434"),
    }
    items, engine, model = await generate_daily_questions(news, config, day)
    known = {tuple(story[field] for field in PUBLIC_FIELDS) for story in news}
    if not 1 <= len(items) <= 3 or engine not in {"editorial", "ollama", "external"}:
        raise ValueError("The generated edition is incomplete.")
    for item in items:
        if (tuple(item.get(field) for field in PUBLIC_FIELDS) not in known
                or not isinstance(item.get("question"), str) or not item["question"].strip()):
            raise ValueError("The generated item is missing its source or question.")
    return {"date": day, "status": "fresh", "engine": engine, "model": model, "items": items}


async def refresh(output):
    edition = await build_edition()
    content = json.dumps(edition, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=output.parent,
                            delete=False) as pending:
        temporary = Path(pending.name)
        try:
            pending.write(content)
            pending.close()
            temporary.replace(output)
        finally:
            temporary.unlink(missing_ok=True)
    print(f"Prepared {edition['date']} ({edition['engine']}, {len(edition['items'])} items)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        asyncio.run(refresh(args.output))
    except (OSError, ValueError, TimeoutError) as error:
        parser.exit(1, f"Finance edition was not updated: {error}\n")
