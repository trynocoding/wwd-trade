import assert from "node:assert/strict";
import { test } from "node:test";
import { marketVolume } from "../web/model.js";

const tradeDays = ["01", "02", "03", "04", "05", "06"].map(day => "2026-11-" + day);
const names = { "上海": "sh", "深圳": "sz", "北京": "bj" };
const series = Object.fromEntries(Object.entries({ sh: 100, sz: 200, bj: 10 }).map(([market, closing]) => [
  market, Object.fromEntries(tradeDays.map(day => [day, [["14:00", null, closing * .8], ["15:00", null, closing]]]))
]));
const current = tradeDays.at(-1);

test("a delayed Beijing 50 sample does not hide an established full close", () => {
  const inputs = structuredClone(series);
  inputs.bj[current].pop();
  const result = marketVolume(inputs, names, { [current]: { "15:00": { amount: 20 } } });
  assert.equal(result.selected.method, "收盘实值");
  assert.equal(result.selected.forecast, 320);
  assert.equal(result.selected.previous, null);
});

test("forecast identifies the sample basis until real historical coverage is complete", () => {
  const inputs = structuredClone(series);
  for (const key of Object.keys(inputs)) inputs[key][current].pop();
  const live = { [current]: { "14:00": { amount: 16 } } };
  const partial = marketVolume(inputs, names, live);
  assert.equal(partial.selected.forecast, 320);
  assert.match(partial.selected.method, /北证50/);
  for (const d of tradeDays.slice(0, -1)) live[d] = { "14:00": { amount: 16 }, "15:00": { amount: 20 } };
  const full = marketVolume(inputs, names, live);
  assert.equal(full.selected.forecast, 320);
  assert.equal(full.selected.method, "沪深京五日全量进度");
});

test("an actual full close is independent of the historical forecast baseline", () => {
  const fresh = Object.fromEntries(Object.entries(series).map(([key, days]) => [key, { [current]: days[current] }]));
  const result = marketVolume(fresh, names, { [current]: { "15:00": { amount: 20 } } });
  assert.equal(result.matches, 0);
  assert.equal(result.selected.forecast, 320);
});
