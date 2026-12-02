import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from io import BytesIO, StringIO
import json
import logging
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import warnings

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
CACHE_ONLY = False
CN = timezone(timedelta(hours=8))
HOUR = 3600
DAY = 24 * HOUR
YI = 100_000_000
QQ = "https://web.ifzq.gtimg.cn/appstock/app/"
EM = "https://datacenter-web.eastmoney.com/api/data/v1/get"
UNIVERSE = [
    {"code": row[0], "name": row[1], "group": row[2],
     "huijin": row[3] if len(row) > 3 else None, "core": len(row) < 5}
    for row in json.loads((ROOT / "universe.json").read_text(encoding="utf-8-sig"))
]
CODES = {item["code"] for item in UNIVERSE}
CORE_CODES = {item["code"] for item in UNIVERSE if item["core"]}
SZSE_CORE_CODES = {code for code in CORE_CODES if code.startswith("15")}
INDEXES = {
    "上证指数": "sh000001", "沪深300": "sh000300", "上证50": "sh000016",
    "中证500": "sh000905", "中证1000": "sh000852", "科创50": "sh000688",
    "创业板指": "sz399006", "中证A500": "sh000510", "中证800": "sh000906",
    "深证100": "sz399330", "上证180": "sh000010", "上证180金融": "sh000018",
    "创业板50": "sz399673", "中证全指": "sh000985", "中证2000": "2.932000",
    "微盘股概念": "90.BK1158",
}
POPULAR = ("510300", "159915", "588000", "588080", "510330",
           "159919", "510050", "510500", "512100", "510310")
MONITOR = ("588000", "159915", "510500", "159919", "510300", "512100",
           "563220", "159949", "159353", "510330", "159977", "510050")
FUTURES = {"IF": "沪深300", "IH": "上证50", "IC": "中证500", "IM": "中证1000",
           "TS": "2年国债", "TF": "5年国债", "T": "10年国债", "TL": "30年国债"}
_locks = {}
_guard = Lock()
_closing_guard = Lock()


def today():
    return datetime.now(CN).date().isoformat()


def symbol(code):
    return ("sz" if code.startswith("15") else "sh") + code


def number(value):
    try:
        result = float(str(value).replace(",", ""))
        return result if -float("inf") < result < float("inf") else None
    except (ValueError, TypeError):
        return None


def as_yi(value):
    value = number(value)
    return None if value is None else value / YI


def get(url, params=None, referer=None, encoding=None):
    if params:
        url += "?" + urlencode(params)
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"}
    if referer:
        headers["Referer"] = referer
    with urlopen(Request(url, headers=headers), timeout=12) as response:
        data = response.read()
    return data.decode(encoding) if encoding else data


def fetch_json(url, params=None, referer=None):
    return json.loads(get(url, params, referer))


def read_cache(key):
    try:
        value = json.loads((CACHE / (key + ".json")).read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_cache(key, value, *, observed_at=None):
    CACHE.mkdir(exist_ok=True)
    file = CACHE / (key + ".json")
    with NamedTemporaryFile(dir=CACHE, delete=False, mode="w", encoding="utf-8") as temp:
        json.dump({"at": time.time() if observed_at is None else observed_at, "value": value},
                  temp, ensure_ascii=False, separators=(",", ":"))
    path = Path(temp.name)
    try:
        path.replace(file)
    finally:
        path.unlink(missing_ok=True)


def cached(key, ttl, load, default=None):
    with _guard:
        lock = _locks.setdefault(key, Lock())
    with lock:
        previous = read_cache(key)
        if CACHE_ONLY:
            return previous.get("value", default)
        if time.time() - previous.get("at", 0) < ttl and "value" in previous:
            return previous["value"]
        try:
            value = load()
            if value is not None and value != [] and value != {}:
                write_cache(key, value)
                return value
        except Exception as error:
            logging.warning("%s: %s", key, error)
        return previous.get("value", default)


def parallel(items, worker, count=8):
    items = list(items)
    with ThreadPoolExecutor(max_workers=count) as pool:
        return dict(zip(items, pool.map(worker, items)))


def quotes():
    def load():
        ids = [symbol(row["code"]) for row in UNIVERSE] + ["sh000001", "sz399006", "sh000688"]
        payload = get("https://qt.gtimg.cn/q=" + ",".join(ids), referer="https://gu.qq.com/", encoding="gb18030")
        result = {}
        for line in payload.splitlines():
            key, sep, body = line.partition('="')
            parts = body.split("~")
            if not sep or len(parts) < 46 or len(parts[30]) != 14:
                continue
            price, prev, change, amount, cap, buy, sell = (
                number(parts[i]) for i in (3, 4, 32, 37, 45, 7, 8)
            )
            raw = parts[30]
            date = f"{raw[:4]}-{raw[4:6]}-{raw[6:8]}"
            clock = f"{raw[8:10]}:{raw[10:12]}:{raw[12:14]}"
            amount = amount / 10000 if amount is not None else None
            fraction = buy / (buy + sell) if buy is not None and sell is not None and buy + sell > 0 else None
            result[key[2:]] = {"price": price, "prev": prev, "change": change, "amount": amount,
                               "cap": cap, "date": date, "time": clock,
                               "buy": amount * fraction if amount is not None and fraction is not None else None}
        return result
    current = cached("quotes", 18, load, {})
    market_date = current.get("sh000001", {}).get("date")
    closing = {
        key[2:]: {"buy": item["buy"], "sell": item["amount"] - item["buy"], "amount": item["amount"], "time": item["time"]}
        for key, item in current.items()
        if key[2:] in CODES and item["date"] == market_date and item["time"] >= "15:00:00"
        and item["buy"] is not None and item["amount"] is not None
    }
    if market_date and closing:
        archive_close(market_date, closing)
    return current


def archive_close(date, closing):
    key = "closing-" + date
    with _closing_guard:
        previous = read_cache(key).get("value", {})
        updates = {code: item for code, item in closing.items()
                   if item["time"] >= previous.get(code, {}).get("time", "") and item != previous.get(code)}
        if updates:
            write_cache(key, previous | updates)


def closing_history(dates):
    result = {}
    for file in CACHE.glob("closing-*.json"):
        date = file.stem[8:]
        if date not in dates:
            continue
        try:
            result[date] = json.loads(file.read_text(encoding="utf-8"))["value"]
        except (OSError, ValueError, KeyError):
            logging.warning("Could not read %s", file.name)
    return result


def em_bars(secid, period, count):
    data = fetch_json("https://push2his.eastmoney.com/api/qt/stock/kline/get", {
        "secid": secid, "fields1": "f1,f2,f3,f4,f5,f6", "fields2": "f51,f52,f53,f54,f55,f56,f57",
        "klt": period, "fqt": 0, "end": "20500101", "lmt": count,
    }, "https://quote.eastmoney.com/")
    return [row.split(",") for row in (data.get("data") or {}).get("klines", [])]


def day(code):
    def load():
        if "." in code:
            return [[r[0], number(r[2]), as_yi(r[6]), number(r[1]), number(r[3]), number(r[4])]
                    for r in em_bars(code, 101, 500)]
        data = fetch_json(QQ + "fqkline/get", {"param": f"{code},day,,,640,"}, "https://gu.qq.com/")
        rows = data.get("data", {}).get(code, {}).get("day", [])
        if not rows:
            return []
        result = []
        for d, open_, close, high, low, lots, *_ in rows:
            p, volume = number(close), number(lots)
            amount = p * volume / 1_000_000 if p is not None and volume is not None else None
            result.append([d, p, amount, number(open_), number(high), number(low), volume])
        if code[2:] in CODES:
            try:
                secid = ("0." if code.startswith("sz") else "1.") + code[2:]
                actual = {r[0]: as_yi(r[6]) for r in em_bars(secid, 101, 640)}
                for row in result:
                    if row[0] in actual and actual[row[0]] is not None:
                        row[2] = actual[row[0]]
                        row.append(True)
            except (OSError, ValueError):
                pass
        return result
    return cached("daily-" + code, HOUR, load, [])


def minutes(code, max_age=50):
    def load():
        data = fetch_json(QQ + "day/query", {"code": code}, "https://gu.qq.com/")
        out = {}
        for series in (data.get("data") or {}).get(code, {}).get("data", []):
            raw_date = series.get("date", "")
            if len(raw_date) != 8:
                continue
            d = f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:]}"
            out[d] = []
            for row in series["data"]:
                parts = row.split()
                if len(parts) >= 4 and as_yi(parts[3]) is not None:
                    clock = parts[0]
                    out[d].append([f"{clock[:2]}:{clock[2:]}", number(parts[1]), as_yi(parts[3])])
        return {d: v for d, v in out.items() if v}
    return cached("minute-" + code, max_age, load, {})


def market_bars(code):
    def load():
        data = {}
        for d, _, close, _, _, _, amount in em_bars(code, 5, 400):
            date, clock = d.split(" ")
            series = data.setdefault(date, [])
            previous = series[-1][2] if series else 0
            if as_yi(amount) is not None:
                series.append([clock, number(close), previous + as_yi(amount)])
        return data
    return cached("market-" + code, 50, load, {})


def sse(date):
    def load():
        payload = fetch_json("https://query.sse.com.cn/commonQuery.do", {
            "isPagination": "true", "pageHelp.pageSize": 10000, "pageHelp.pageNo": 1,
            "pageHelp.beginPage": 1, "pageHelp.endPage": 1, "pageHelp.cacheSize": 1,
            "sqlId": "COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L", "STAT_DATE": date,
        }, "https://www.sse.com.cn/")
        rows = payload.get("result") or (payload.get("pageHelp") or {}).get("data") or []
        return {r["SEC_CODE"]: number(r["TOT_VOL"]) / 10000
                for r in rows if r.get("SEC_CODE") in CODES and r.get("STAT_DATE") == date
                and number(r.get("TOT_VOL")) is not None}
    ttl = DAY * 90 if (datetime.now(CN).date() - datetime.fromisoformat(date).date()).days > 5 else 15 * 60
    return cached("sse-" + date, ttl, load, {})


def szse(start, end, *, confirmed=False):
    def report(host):
        params = {
            "SHOWTYPE": "xlsx", "CATALOGID": "scsj_fund_jjgm", "TABKEY": "tab1",
            "txtStart": start, "txtEnd": end, "jjlb": "ETF",
        }
        if confirmed:
            # The exchange CDN can still serve the evening workbook on the same URL.
            params["random"] = time.time_ns()
        blob = get(f"https://{host}/api/report/ShowReport", params,
                   "https://www.szse.cn/market/fund/volume/etf/index.html")
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Workbook contains no default style")
            book = load_workbook(BytesIO(blob), read_only=True, data_only=True)
        try:
            sheet = book.active
            sheet.reset_dimensions()
            result = {}
            for row in sheet.values:
                if len(row) < 4 or not row[0] or str(row[1]).zfill(6) not in CODES:
                    continue
                date, code, _, shares, *_ = row
                value = as_yi(shares)
                if value is not None:
                    result.setdefault(str(date)[:10], {})[str(code).zfill(6)] = value
            return result
        finally:
            book.close()

    if not confirmed:
        return cached(f"szse-{start}-{end}", DAY * 90 if end < today()[:7] else 15 * 60,
                      lambda: report("www.szse.cn"), {})

    def confirmed_report():
        for host in ("www.szse.cn", "fund.szse.cn"):
            try:
                result = report(host)
                if SZSE_CORE_CODES.issubset(result.get(start, {})):
                    return {start: result[start]}
            except Exception as error:
                logging.warning("SZSE daily report for %s from %s: %s", start, host, error)
        return {}

    return cached(f"szse-confirmed-{start}", HOUR, confirmed_report, {})


def margin():
    def load():
        result = {}
        for page in range(1, 8):
            page_data = fetch_json(EM, {
                "reportName": "RPTA_WEB_MARGIN_DAILYTRADE",
                "columns": "STATISTICS_DATE,FIN_BALANCE,LOAN_BALANCE,MARGINLIAB_INVESTOR_NUM",
                "sortColumns": "STATISTICS_DATE", "sortTypes": -1, "pageSize": 500, "pageNumber": page,
            }, "https://data.eastmoney.com/").get("result") or {}
            for r in page_data.get("data") or []:
                date = r["STATISTICS_DATE"][:10]
                fin, loan, accounts = (number(r[k]) for k in ("FIN_BALANCE", "LOAN_BALANCE", "MARGINLIAB_INVESTOR_NUM"))
                if fin is not None and loan is not None and date not in result:
                    result[date] = [date, fin, loan, accounts]
            if not page_data.get("data"):
                raise ValueError("Eastmoney returned an empty margin page")
            if page >= page_data.get("pages", 0):
                break
        return [result[d] for d in sorted(result)]
    return cached("margin", 2 * HOUR, load, [])


def futures(dates):
    def for_product(code):
        def load():
            for date in reversed(dates[-5:]):
                folder, d = date.replace("-", "")[:6], date[-2:]
                try:
                    raw = get(f"http://www.cffex.com.cn/sj/ccpm/{folder}/{d}/{code}_1.csv", encoding="gb18030")
                except OSError:
                    continue
                contracts = {}
                for row in csv.reader(StringIO(raw)):
                    if (len(row) < 12 or row[0] != date.replace("-", "") or not row[2].isdigit()
                            or not 1 <= int(row[2]) <= 20 or not row[1].startswith(code)):
                        continue
                    values = [number(row[i]) for i in (7, 8, 10, 11)]
                    if any(v is not None for v in values):
                        totals = contracts.setdefault(row[1], [0, 0, 0, 0])
                        for i, value in enumerate(values):
                            totals[i] += int(value or 0)
                if contracts:
                    return {"date": date, "contracts": contracts, "totals": [sum(v[i] for v in contracts.values()) for i in range(4)]}
            return None
        return cached(f"futures-{code}", HOUR, load)
    return parallel(FUTURES, for_product)


def gold():
    endpoints = {"spot": ({"currency": "CNY", "unit": "gram"}, 45),
                 "history": ({}, 6 * HOUR), "intraday": ({"symbol": "xau", "hours": 24}, 5 * 60)}
    def load(name):
        params, ttl = endpoints[name]
        return cached("gold-" + name, ttl, lambda: fetch_json("https://xaus.com/api/v1/" + name, params), {})
    return parallel(endpoints, load, 3)
