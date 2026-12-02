from datetime import datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import build_pages
import providers
import server


class PagesBuildTests(unittest.TestCase):
    def test_pages_waits_until_next_morning_and_requires_the_confirmed_daily_report(self):
        previous, day = "2026-11-30", "2026-12-01"
        dates = [previous, day, "2026-12-02"]
        core = {fund["code"]: 100 for fund in providers.UNIVERSE if fund["core"]}
        szse = {code: value + 1 for code, value in core.items() if code.startswith("15")}

        def history(dates):
            return {date: dict(core) for date in dates}

        def daily_report(start, end, **options):
            self.assertEqual(start, end)
            self.assertTrue(options["confirmed"])
            return {start: szse}

        with (patch.object(server, "normal_history", side_effect=history),
              patch.object(providers, "szse", side_effect=daily_report) as fetch):
            before = datetime(2026, 12, 2, 8, 44, tzinfo=providers.CN)
            self.assertNotIn(day, server.pages_share_history(dates, before))
            self.assertFalse(any(call.args[0] == day for call in fetch.call_args_list))
            morning = before.replace(minute=47)
            shares = server.pages_share_history(dates, morning)
            self.assertEqual(shares[day]["159915"], 101)
            self.assertNotIn("2026-12-02", shares)
            fetch.side_effect = lambda start, end, **_: {start: szse} if start == previous else {}
            with self.assertLogs(level="WARNING") as logs:
                shares = server.pages_share_history(dates, morning)
            self.assertNotIn(day, shares)
            self.assertIn(previous, shares)
            self.assertIn("21/34", logs.output[0])

    def test_restore_keeps_newer_observations_and_original_source_time(self):
        with TemporaryDirectory() as folder, patch.object(providers, "CACHE", Path(folder) / "cache"):
            archive = Path(folder) / "market-cache.json"
            key = "sse-2026-11-30"
            record = {key: {"at": 100, "value": {"510300": 556}}}
            archive.write_bytes(build_pages.archive_bytes(record))
            build_pages.restore(archive)
            self.assertEqual(providers.read_cache(key), record[key])
            providers.write_cache(key, {"510300": 557}, observed_at=200)
            build_pages.restore(archive)
            self.assertEqual(providers.read_cache(key), {"at": 200, "value": {"510300": 557}})

    def test_durable_archive_cannot_supply_unexpected_cache_files(self):
        with TemporaryDirectory() as folder:
            archive = Path(folder) / "market-cache.json"
            archive.write_bytes(build_pages.archive_bytes({"../outside": {"at": 100, "value": {}}}))
            with self.assertRaises(ValueError):
                build_pages.restore(archive)

    def test_build_exports_same_origin_relative_data_and_actual_quote_dates(self):
        with TemporaryDirectory() as folder:
            output = Path(folder) / "project"
            manifest = build_pages.publish_files(output, {
                "config": {"universe": []},
                "quotes": {"quotes": {"sh000001": {"date": "2026-12-01", "time": "15:00:04"}}},
                "historical": {"shares": {"2026-11-30": {}}},
            })
            index = (output / "index.html").read_text(encoding="utf-8")
            self.assertIn('name="wwd-data-mode" content="pages"', index)
            self.assertIn('src="./app.js"', index)
            self.assertIn('href="./styles.css"', index)
            self.assertEqual(manifest, json.loads((output / "data" / "manifest.json").read_bytes()))
            self.assertEqual(manifest["shareDate"], "2026-11-30")
            self.assertEqual(manifest["quoteDate"], "2026-12-01")
            self.assertRegex(manifest["revisions"]["historical"], r"^[0-9a-f]{16}$")
            self.assertTrue((output / ".nojekyll").exists())
