import argparse
from datetime import date, datetime, time, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
from threading import Event, Thread
from urllib.parse import urlsplit

import market_sources as markets
import providers as p


def sessions():
    return [r[0] for r in p.day("sh000001")]


def collect_shares(dates):
    if not dates:
        return {}
    first = date.fromisoformat(dates[0]).replace(day=1)
    end = date.fromisoformat(dates[-1])
    months = []
    while first <= end:
        following = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
        months.append((first.isoformat(), (following - timedelta(days=1)).isoformat()))
        first = following
    sh = p.parallel(reversed(dates), p.sse, 5)
    sz = {}
    for month in p.parallel(months, lambda bounds: p.szse(*bounds), 3).values():
        sz.update(month)
    # The monthly export can lag behind the daily report for completed sessions.
    today = p.today()
    after_close = datetime.now(p.CN).hour >= 15
    missing_days = [d for d in dates if (d < today or (d == today and after_close))
                    and not p.SZSE_CORE_CODES.issubset(sz.get(d, {}))]
    for d, report in p.parallel(missing_days, lambda d: p.szse(d, d), 3).items():
        if d in report:
            sz[d] = sz.get(d, {}) | report[d]
    return {d: sh.get(d, {}) | sz.get(d, {}) for d in dates if sh.get(d) or sz.get(d)}


def normal_history(dates):
    # Update recent exchange reports while retaining independently backfilled history.
    latest = collect_shares(dates[-8:])
    archive = {d: {} for d in dates}
    for file in sorted(p.CACHE.glob("szse-20*.json")) + sorted(p.CACHE.glob("sse-20*.json")):
        try:
            values = json.loads(file.read_text(encoding="utf-8"))["value"]
            if not isinstance(values, dict):
                logging.warning("Unexpected share archive in %s", file.name)
                continue
            if file.name.startswith("sse-"):
                values = {file.stem[4:]: values}
            for date, row in values.items():
                if date in archive:
                    archive[date].update(row)
        except (OSError, ValueError, KeyError):
            logging.warning("Could not read %s", file.name)
    for date, row in latest.items():
        archive[date].update(row)
    for file in p.CACHE.glob("szse-confirmed-20*.json"):
        for day, row in p.read_cache(file.stem).get("value", {}).items():
            if day in archive:
                archive[day].update(row)
    return {d: r for d, r in archive.items() if r}


def reference():
    try:
        disclosures = json.loads((p.ROOT / "disclosures.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        disclosures = {}
    universe = [{**item, "disclosure": disclosures.get(item["code"]), "referenceHuijin": item["huijin"],
                 "huijin": sum(h["shares"] for h in disclosures[item["code"]]["holders"]) / p.YI
                 if item["code"] in disclosures and disclosures[item["code"]]["holders"] else None}
                for item in p.UNIVERSE]
    return {"universe": universe, "indexes": p.INDEXES, "popular": p.POPULAR,
            "monitor": p.MONITOR, "futures": p.FUTURES}


def pages_share_history(dates, now):
    # SZSE treats its evening figures as provisional. Take the completed trading days
    # that have had a next-morning disclosure window in Beijing time.
    cutoff = now.date() - timedelta(days=1 if now.time() >= time(8, 45) else 2)
    eligible = [day for day in dates if day <= cutoff.isoformat()]
    shares = normal_history(eligible)
    for day, report in p.parallel(eligible[-2:], lambda day: p.szse(day, day, confirmed=True), 2).items():
        row = {code: value for code, value in shares.get(day, {}).items() if p.symbol(code).startswith("sh")}
        row.update(report.get(day, {}))
        coverage = len(p.CORE_CODES.intersection(row))
        if coverage == len(p.CORE_CODES):
            shares[day] = row
        else:
            shares.pop(day, None)
            logging.warning("ETF shares for %s are pending: %d/%d core funds; the next run will retry",
                            day, coverage, len(p.CORE_CODES))
    return shares


def historical(*, shares_as_of=None):
    instruments = list(dict.fromkeys([p.symbol(r["code"]) for r in p.UNIVERSE] + list(p.INDEXES.values())))
    daily = p.parallel(instruments, p.day, 10)
    dates = [r[0] for r in daily["sh000001"]]
    shares = normal_history(dates) if shares_as_of is None else pages_share_history(dates, shares_as_of)
    return {"tradingDays": dates, "daily": daily, "shares": shares,
            "closing": p.closing_history(set(dates))}


def live():
    return {"quotes": p.quotes(), "now": datetime.now(p.CN).isoformat(timespec="seconds")}


def intraday():
    symbols = [p.symbol(item["code"]) for item in p.UNIVERSE] + ["sh000001"]
    return {"minutes": p.parallel(symbols, p.minutes, 9)}


def monitor():
    return {"minutes": p.parallel([p.symbol(code) for code in p.MONITOR],
                                  lambda code: p.minutes(code, max_age=13), 6)}


def volume(*, pages=False):
    instruments = {"上海": "1.000001", "深圳": "0.399106", "北京": "0.899050"}
    loaders = {code: partial(p.market_bars, code) for code in instruments.values()}
    loaders["beijing"] = markets.beijing_quotes
    loaders["sh000001"] = partial(p.minutes, "sh000001")
    loaders["sz399106"] = partial(p.minutes, "sz399106")
    results = p.parallel(loaders, lambda code: loaders[code](), 6)
    snapshot = results["beijing"]
    if pages and snapshot:
        markets.archive_beijing(snapshot, per_minute=True)
    beijing = markets.beijing_history()
    series = {code: results[code] for code in instruments.values()}
    # Use the more recent public minute points to extend the Eastmoney history, without replacing its past sessions.
    for code, symbol in (("1.000001", "sh000001"), ("0.399106", "sz399106")):
        minutes = results[symbol]
        if not minutes:
            continue
        date = max(minutes)
        points = {point[0]: point for point in series[code].get(date, [])}
        for point in minutes[date]:
            clock = point[0]
            if "09:30" <= clock <= "15:00" and (int(clock[-2:]) % 5 == 0 or clock in beijing.get(date, {})):
                points[clock] = point
        if points:
            series[code] = series[code] | {date: [points[t] for t in sorted(points)]}
    reference = p.read_cache("beijing-reference-" + snapshot["date"]).get("value") if snapshot else None
    return {"series": series, "names": instruments, "beijing": snapshot,
            "beijingHistory": beijing, "beijingReference": reference}


def futures():
    return p.futures(sessions())


def margin_markets():
    return markets.margin_markets(sessions()[-5:])


ROUTES = {"/api/config": reference, "/api/historical": historical, "/api/quotes": live,
          "/api/intraday": intraday, "/api/monitor": monitor, "/api/volume": volume, "/api/margin": p.margin,
          "/api/margin-markets": margin_markets, "/api/futures": futures, "/api/gold": p.gold}


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        route = urlsplit(self.path).path
        if route in ROUTES:
            try:
                body = json.dumps(ROUTES[route](), ensure_ascii=False, separators=(",", ":"),
                                  allow_nan=False).encode("utf-8")
            except Exception:
                logging.exception("Failed to load %s", route)
                self.send_error(502, "Data provider unavailable")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if route.startswith("/api/"):
            self.send_error(404)
            return
        super().do_GET()


def main():
    parser = argparse.ArgumentParser(description="Run the ETF observation dashboard")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--backfill", type=int, metavar="TRADING_DAYS")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if args.backfill is not None:
        if not 1 <= args.backfill <= 640:
            parser.error("--backfill must be between 1 and 640")
        dates = sessions()[-args.backfill:]
        history = collect_shares(dates)
        if not history:
            raise SystemExit("No exchange share data was returned")
        print(f"{len(history)} dates · {sum(map(len, history.values()))} observations · "
              f"{min(history)} to {max(history)}")
        return
    web = p.ROOT / "web"
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=str(web))) as server:
        print(f"http://127.0.0.1:{args.port}", flush=True)
        stop = Event()
        Thread(target=markets.collect_continuously, args=(stop,), name="market-collector", daemon=True).start()
        try:
            server.serve_forever()
        finally:
            stop.set()


if __name__ == "__main__":
    main()
