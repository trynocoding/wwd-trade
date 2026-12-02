import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import market_sources as market
import providers
import server


class SourceIntegrityTests(unittest.TestCase):
    def test_beijing_rejects_duplicate_pages_and_filters_not_yet_listed(self):
        date = datetime(2026, 12, 1, 15, 0, 0, tzinfo=providers.CN)
        stock = {"f12": "920002", "f26": 20241101, "f124": date.timestamp(), "f6": 100_000_000}
        new = stock | {"f12": "920113", "f26": 0, "f6": 0}
        bond = stock | {"f12": "810013", "f6": 50_000_000}
        page = {"total": 3, "diff": [stock, new, bond]}
        observed, stocks, excluded = market.quote_list([page])
        self.assertEqual((observed, list(stocks), excluded), ("2026-12-01", ["920002"], 2))
        with self.assertRaises(ValueError):
            market.quote_list([page, page])
        with self.assertRaises(ValueError):
            market.quote_list([{"total": 1, "diff": [stock | {"f26": None}]}])

    def test_beijing_rejects_turnover_from_different_trading_dates(self):
        now = datetime(2026, 12, 1, 15, 0, 0, tzinfo=providers.CN).timestamp()
        with self.assertRaises(ValueError):
            market.summarize_beijing("2026-12-01", {
                "920002": (2, now), "920113": (7, now - providers.DAY)
            }, 0, "source")

    def test_close_archive_keeps_latest_timestamp_and_full_coverage(self):
        day = "2026-12-01"
        with TemporaryDirectory() as cache, patch.object(providers, "CACHE", Path(cache)):
            providers.archive_close(day, {"510300": {"time": "15:01:00", "buy": 12},
                                          "510500": {"time": "15:00:03", "buy": 4}})
            providers.archive_close(day, {"510300": {"time": "15:00:03", "buy": 11}})
            providers.archive_close(day, {"510500": {"time": "15:30:00", "buy": 5}})
            result = providers.closing_history({day})[day]
            self.assertEqual({code: quote["buy"] for code, quote in result.items()}, {"510300": 12, "510500": 5})

    def test_beijing_archive_preserves_first_grid_and_latest_close(self):
        day = "2026-12-01"
        with TemporaryDirectory() as cache, patch.object(providers, "CACHE", Path(cache)):
            for clock, amount in [("14:55:42", 1), ("14:56:02", 2), ("14:55:10", 3), ("15:01:30", 4), ("15:00:20", 2)]:
                market.archive_beijing({"date": day, "time": clock, "amount": amount})
            result = market.beijing_history()[day]
            self.assertEqual({time: point["amount"] for time, point in result.items()}, {"14:55": 3, "15:00": 4})
            market.archive_beijing({"date": day, "time": "14:57:01", "amount": 3.5}, per_minute=True)
            self.assertEqual(market.beijing_history()[day]["14:57"]["amount"], 3.5)

    def test_share_history_ignores_unrelated_market_cache(self):
        day = "2026-11-30"
        with (TemporaryDirectory() as cache, patch.object(providers, "CACHE", Path(cache)),
              patch.object(server, "collect_shares", return_value={})):
            providers.write_cache("szse-margin-" + day, [100, 23])
            providers.write_cache("szse-2026-11-01-2026-11-30", {day: {"159915": 107}})
            self.assertEqual(server.normal_history([day]), {day: {"159915": 107}})

    def test_recent_share_history_recovers_missing_szse_rows_from_daily_report(self):
        previous, day = "2026-11-30", "2026-12-01"
        szse_core = {item["code"]: 100 for item in providers.UNIVERSE
                     if item["core"] and item["code"].startswith("15")}

        def szse_report(start, end):
            if (start, end) == (day, day):
                return {day: szse_core | {"159915": 102}}
            if start == "2026-11-01":
                return {previous: szse_core}
            return {}

        with (patch.object(providers, "today", return_value="2026-12-02"),
              patch.object(providers, "sse", return_value={"510300": 500}),
              patch.object(providers, "szse", side_effect=szse_report)):
            history = server.collect_shares([previous, day])

        self.assertEqual(history[previous]["159915"], 100)
        self.assertEqual(history[day]["159915"], 102)
        self.assertTrue(szse_core.keys() <= history[day].keys())
