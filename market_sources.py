from datetime import datetime, timedelta
import logging
from math import ceil
from threading import Lock

import providers as p


BEIJING_SOURCE = "东方财富北证 A 股"
BEIJING_FALLBACK = "腾讯逐只行情 · 东方财富证券清单"
_beijing_guard = Lock()


def beijing_page(page):
    params = {"pn": page, "pz": 100, "po": 1, "np": 1, "fltt": 2, "fid": "f12",
              "fs": "m:0+t:81+s:2048", "fields": "f12,f14,f5,f6,f124,f26"}
    error = None
    for host in ("push2.eastmoney.com", "82.push2.eastmoney.com", "33.push2.eastmoney.com"):
        try:
            query = {**params, "pz": 500} if page == 1 and host == "82.push2.eastmoney.com" else params
            result = p.fetch_json(f"https://{host}/api/qt/clist/get", query, "https://quote.eastmoney.com/").get("data")
            if result and isinstance(result.get("diff"), list):
                return result
        except (OSError, ValueError) as exc:
            error = exc
    raise ValueError(f"Beijing quote page {page} unavailable: {error}")


def quote_list(pages):
    totals = {page["total"] for page in pages}
    rows = {row["f12"]: row for page in pages for row in page["diff"]}
    if len(totals) != 1 or len(rows) != totals.pop() or sum(len(page["diff"]) for page in pages) != len(rows):
        raise ValueError("Beijing quote pages incomplete or overlapping")
    stamps = [p.number(row.get("f124")) for row in rows.values()]
    stamp = max((value for value in stamps if value is not None), default=0)
    date = datetime.fromtimestamp(stamp, p.CN).date().isoformat()
    limit = int(date.replace("-", ""))
    # The 920 range covers listed shares after the 2025 migration. A few pre-listing securities also appear in the feed.
    listings = {code: row for code, row in rows.items() if code.startswith("920") and len(code) == 6}
    if any(p.number(row.get("f26")) is None for row in listings.values()):
        raise ValueError("Beijing stock listing date missing")
    stocks = {code: row for code, row in listings.items() if 0 < p.number(row["f26"]) <= limit}
    return date, stocks, len(rows) - len(stocks)


def summarize_beijing(date, quotes, excluded, source):
    amounts = [amount for amount, _ in quotes.values()]
    stamps = [stamp for amount, stamp in quotes.values() if amount is not None and amount > 0]
    if any(amount is None or amount < 0 for amount in amounts) or not stamps or any(t is None for t in stamps):
        raise ValueError("Beijing stock turnover or timestamp missing")
    first = datetime.fromtimestamp(min(stamps), p.CN)
    last = datetime.fromtimestamp(max(stamps), p.CN)
    if first.date() != last.date() or last.date().isoformat() != date or (last - first).total_seconds() > 120:
        raise ValueError("Beijing quote pages are not from the same market snapshot")
    return {"date": last.date().isoformat(), "time": last.strftime("%H:%M:%S"),
            "amount": round(sum(amounts), 8), "stocks": len(quotes),
            "excluded": excluded, "source": source}


def fetch_beijing_authoritative_list():
    first = beijing_page(1)
    page_size = len(first["diff"])
    if not page_size:
        raise ValueError("Beijing quote list is empty")
    rest = p.parallel(range(2, ceil(first["total"] / page_size) + 1), beijing_page, 3)
    date, stocks, excluded = quote_list([first, *rest.values()])
    roster = {"date": date, "codes": list(stocks), "excluded": excluded}
    if stocks and roster != p.read_cache("beijing-roster").get("value"):
        p.write_cache("beijing-roster", roster)
    return summarize_beijing(date, {code: (p.as_yi(row.get("f6")), p.number(row.get("f124")))
                                    for code, row in stocks.items()}, excluded, BEIJING_SOURCE)


def fetch_beijing_tencent(roster):
    codes = roster["codes"]
    batches = [tuple(codes[i:i + 55]) for i in range(0, len(codes), 55)]

    def fetch(batch):
        symbols = ",".join("bj" + code for code in batch)
        raw = p.get("https://qt.gtimg.cn/q=" + symbols, referer="https://gu.qq.com/", encoding="gb18030")
        result = {}
        for line in raw.splitlines():
            key, _, body = line.partition('="')
            fields = body.split("~")
            if len(fields) <= 37:
                continue
            amount = p.as_yi(fields[35].rsplit("/", 1)[-1]) if "/" in fields[35] else None
            if amount is None and p.number(fields[37]) is not None:
                amount = p.number(fields[37]) / 10000
            stamp = None
            if len(fields[30]) == 14 and fields[30].isdigit():
                stamp = datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=p.CN).timestamp()
            result[key[4:]] = amount, stamp
        return result

    rows = {code: quote for batch in p.parallel(batches, fetch, 5).values() for code, quote in batch.items()}
    if set(rows) != set(codes):
        raise ValueError("Tencent Beijing quote coverage does not match the published roster")
    return summarize_beijing(roster["date"], rows, roster["excluded"], BEIJING_FALLBACK)


def archive_beijing(snapshot, *, per_minute=False):
    observed = datetime.fromisoformat(snapshot["date"] + "T" + snapshot["time"])
    clock = observed.strftime("%H:%M")
    if clock >= "15:00":
        slot = "15:00"
    else:
        slot = clock
        if not ("09:30" <= slot <= "11:30" or "13:00" <= slot <= "15:00"):
            return
        # Associate only the first minute of each window with its 5-minute grid point.
        if not per_minute and observed.minute % 5:
            return
    key = "beijing-" + snapshot["date"]
    with _beijing_guard:
        points = p.read_cache(key).get("value", {})
        previous = points.get(slot)
        if (not previous or (slot == "15:00" and snapshot["time"] > previous["time"])
                or (slot != "15:00" and snapshot["time"] < previous["time"])):
            p.write_cache(key, points | {slot: snapshot})


def beijing_quotes():
    def load():
        roster = p.read_cache("beijing-roster").get("value")
        if roster and roster["date"] == p.today():
            try:
                return fetch_beijing_tencent(roster)
            except (OSError, ValueError):
                pass
        return fetch_beijing_authoritative_list()
    snapshot = p.cached("beijing-quote", 25, load)
    if snapshot:
        archive_beijing(snapshot)
    return snapshot


def beijing_history():
    files = sorted(p.CACHE.glob("beijing-20*.json"))[-12:]
    return {file.stem[8:]: p.read_cache(file.stem).get("value", {}) for file in files}


def reference_beijing_close(date):
    def load():
        snapshot = fetch_beijing_authoritative_list()
        return snapshot if snapshot["date"] == date and snapshot["time"] >= "15:00:00" else None
    return p.cached("beijing-reference-" + date, 90 * p.DAY, load)


def margin_markets(dates):
    if not dates:
        return {}

    def shanghai():
        params = {"isPagination": "true", "beginDate": dates[0].replace("-", ""),
                  "endDate": dates[-1].replace("-", ""), "tabType": "", "stockCode": "",
                  "pageHelp.pageSize": "5000", "pageHelp.pageNo": "1", "pageHelp.beginPage": "1",
                  "pageHelp.cacheSize": "1", "pageHelp.endPage": "5"}
        payload = p.fetch_json("https://query.sse.com.cn/marketdata/tradedata/queryMargin.do",
                               params, "https://www.sse.com.cn/")
        result = {}
        for row in payload.get("result") or []:
            day = row.get("opDate", "")
            date = f"{day[:4]}-{day[4:6]}-{day[6:]}"
            balance, short = p.as_yi(row.get("rzye")), p.as_yi(row.get("rqylje"))
            if date in dates and None not in (balance, short):
                result[date] = [balance, short]
        return result

    def shenzhen(date):
        def load():
            payload = p.fetch_json("https://www.szse.cn/api/report/ShowReport/data", {
                "SHOWTYPE": "JSON", "CATALOGID": "1837_xxpl", "txtDate": date, "tab1PAGENO": "1",
                "random": "0.7425245522795993",
            }, "https://www.szse.cn/disclosure/margin/object/index.html")
            blocks = (payload[0].get("data") or []) if payload else []
            if len(blocks) != 1:
                return None
            balance, short = p.number(blocks[0].get("jrrzye")), p.number(blocks[0].get("jrrjye"))
            return [balance, short] if None not in (balance, short) else None
        return p.cached("margin-szse-" + date, 2 * p.HOUR, load)

    sh = p.cached("margin-sse-" + dates[-1], 2 * p.HOUR, shanghai, {})
    sz = p.parallel(dates, shenzhen, 4)
    return {d: {"sh": sh.get(d), "sz": sz.get(d)} for d in dates if sh.get(d) or sz.get(d)}


def collect_continuously(stop):
    """Record close snapshots and Beijing turnover while the local server is up."""
    last_close = None
    last_beijing_close = None
    last_reference_attempt = None
    while not stop.is_set():
        now = datetime.now(p.CN)
        d = now.date().isoformat()
        clock = now.strftime("%H:%M")
        in_session = "09:30" <= clock <= "11:31" or "13:00" <= clock <= "15:02"
        closing = "15:00" <= clock <= "17:00"
        if now.weekday() < 5:
            if closing and (last_close != d or clock in {"15:30", "15:35"}):
                try:
                    quote = p.quotes().get("sh000001", {})
                    if quote.get("date") == d and quote.get("time", "") >= "15:00:00":
                        if clock >= "15:03":
                            last_close = d
                except Exception:
                    logging.exception("Could not archive closing ETF quotes")
            if in_session or (closing and last_beijing_close != d):
                try:
                    snapshot = beijing_quotes()
                    if snapshot and snapshot["date"] == d and snapshot["time"] >= "15:00:00":
                        last_beijing_close = d
                except Exception:
                    logging.exception("Could not archive Beijing turnover")
            if "15:05" <= clock <= "17:00" and (last_reference_attempt is None or
                    (now - last_reference_attempt).total_seconds() >= 5 * 60):
                last_reference_attempt = now
                reference_beijing_close(d)
        stop.wait(28 if now.weekday() < 5 and (in_session or closing) else 55)
