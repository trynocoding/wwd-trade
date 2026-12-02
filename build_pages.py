"""Build a self-contained GitHub Pages artifact using the local dashboard's data contracts."""

import argparse
from datetime import datetime
import gzip
from hashlib import sha256
import json
import logging
from pathlib import Path
import re
import shutil

import market_sources as markets
import providers as p
import server


VERSION = 1
SEED = p.ROOT / "data" / "pages-seed.json.gz"
DATE = r"20\d{2}-\d{2}-\d{2}"
ARCHIVED = re.compile(rf"(?:sse|szse-confirmed|closing|beijing|beijing-reference)-{DATE}"
                      rf"|szse-{DATE}-{DATE}|daily-sh000001|beijing-roster")
PUBLIC_CACHE = re.compile(
    r"daily-[A-Za-z0-9.]+|minute-[A-Za-z0-9.]+|market-[0-9.]+|futures-[A-Z]+"
    rf"|margin-(?:sse|szse)-{DATE}|margin|gold-(?:spot|history|intraday)|quotes|beijing-quote"
)


def entries(include_live=False):
    result = {}
    for path in p.CACHE.glob("*.json"):
        key = path.stem
        if ARCHIVED.fullmatch(key) or (include_live and PUBLIC_CACHE.fullmatch(key)):
            record = p.read_cache(key)
            if "value" in record and isinstance(record.get("at"), (float, int)):
                result[key] = record
    return result


def archive_bytes(records):
    # Use one line per provider cache entry so the durable Git branch stores small text deltas.
    line = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    entries_text = ",\n".join(line(key) + ":" + line(record) for key, record in sorted(records.items()))
    return ('{"version":' + str(VERSION) + ',"entries":{\n' + entries_text + "\n}}\n").encode("utf-8")


def restore(path, include_live=False):
    if not path or not path.exists():
        return
    text = gzip.decompress(path.read_bytes()) if path.suffix == ".gz" else path.read_bytes()
    archive = json.loads(text)
    if not isinstance(archive, dict) or archive.get("version") != VERSION or not isinstance(archive.get("entries"), dict):
        raise ValueError(f"Unsupported data archive {path}")
    for key, record in archive["entries"].items():
        if not (ARCHIVED.fullmatch(key) or (include_live and PUBLIC_CACHE.fullmatch(key))):
            raise ValueError(f"Unexpected cache key {key!r} in {path}")
        if not isinstance(record, dict) or not isinstance(record.get("at"), (float, int)) or "value" not in record:
            raise ValueError(f"Invalid cache record for {key!r} in {path}")
        current = p.read_cache(key)
        if current.get("at", 0) < record["at"]:
            p.write_cache(key, record["value"], observed_at=record["at"])


def collect(*, now=None):
    # Collect quotes first so a post-close run includes its newly archived active-flow snapshot.
    snapshot = {"config": server.reference(), "quotes": server.live()}
    workers = {path.removeprefix("/api/"): collect_data for path, collect_data in server.ROUTES.items()
               if path not in ("/api/config", "/api/quotes", "/api/monitor")}
    workers["historical"] = lambda: server.historical(shares_as_of=now)
    workers["volume"] = lambda: server.volume(pages=True)
    sources = p.parallel(workers, lambda name: workers[name](), count=3)
    snapshot.update(sources)
    popular = set(snapshot["config"]["monitor"])
    snapshot["monitor"] = {"minutes": {code: series for code, series in snapshot["intraday"]["minutes"].items()
                                       if code[2:] in popular}}
    if not snapshot["historical"]["tradingDays"] or not snapshot["historical"]["shares"]:
        raise RuntimeError("A Pages release requires the trading calendar and at least one ETF share disclosure day")
    return snapshot


def write_json(path, value):
    payload = (json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    path.write_bytes(payload)
    return sha256(payload).hexdigest()[:16]


def publish_files(output, snapshot):
    if output.resolve() in (p.ROOT, p.ROOT / "web", p.CACHE.resolve()):
        raise ValueError("Use a separate build directory for the Pages output")
    output.mkdir(parents=True, exist_ok=True)
    shutil.copytree(p.ROOT / "web", output, dirs_exist_ok=True)
    html = output / "index.html"
    template = html.read_text(encoding="utf-8")
    local = '<meta name="wwd-data-mode" content="local">'
    if local not in template:
        raise ValueError("The Pages build needs the data-mode marker in web/index.html")
    html.write_text(template.replace(local, '<meta name="wwd-data-mode" content="pages">', 1), encoding="utf-8")
    (output / ".nojekyll").touch()
    directory = output / "data"
    directory.mkdir(exist_ok=True)
    revisions = {name: write_json(directory / f"{name}.json", payload) for name, payload in snapshot.items()}
    latest = snapshot["quotes"]["quotes"].get("sh000001") or {}
    manifest = {
        "version": VERSION,
        "generatedAt": datetime.now(p.CN).isoformat(timespec="seconds"),
        "quoteDate": latest.get("date"), "quoteTime": latest.get("time"),
        "shareDate": max(snapshot["historical"]["shares"]),
        "datasets": sorted(snapshot),
        "revisions": revisions,
    }
    write_json(directory / "manifest.json", manifest)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("dist"))
    parser.add_argument("--state", type=Path, help="Restore and update the durable market archive at this path")
    parser.add_argument("--offline", action="store_true", help="Build from the repo seed and local cache without network access")
    parser.add_argument("--write-seed", action="store_true", help="Refresh the checked-in bootstrap archive from validated local data")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if args.write_seed:
        records = entries(include_live=True)
        if "daily-sh000001" not in records or not any(key.startswith("sse-20") for key in records):
            parser.error("Populate and verify the provider cache before writing a seed")
        SEED.parent.mkdir(exist_ok=True)
        SEED.write_bytes(gzip.compress(archive_bytes(records), mtime=0))
        return
    p.CACHE_ONLY = args.offline
    restore(SEED, include_live=True)
    restore(args.state)
    now = datetime.now(p.CN)
    if not args.offline and now.weekday() < 5 and "15:05" <= now.strftime("%H:%M") <= "17:00":
        markets.reference_beijing_close(now.date().isoformat())
    snapshot = collect(now=None if args.offline else now)
    manifest = publish_files(args.output, snapshot)
    if args.state:
        args.state.parent.mkdir(parents=True, exist_ok=True)
        args.state.write_bytes(archive_bytes(entries()))
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
