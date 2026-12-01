export const num = (value, digits = 2) => value == null || !Number.isFinite(value) ? "—" :
  value.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const signed = (value, digits = 2) => value == null || !Number.isFinite(value) ? "—" :
  (value > 0 ? "+" : value < 0 ? "−" : "") + num(Math.abs(value), digits);
export const percent = (v, d = 2) => v == null ? "—" : signed(v, d) + "%";
export const ratio = (a, b) => Number.isFinite(a) && b > 0 ? a / b : null;
export const pct = (a, b) => ratio(a, b) == null ? null : (a / b - 1) * 100;
export const sum = values => {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((a, b) => a + b, 0) : null;
};
export const mean = values => {
  const valid = values.filter(Number.isFinite);
  return valid.length ? sum(valid) / valid.length : null;
};
export const symbol = code => (code.startsWith("15") ? "sz" : "sh") + code;
export const sign = value => value > 0 ? "up" : value < 0 ? "down" : "";
export const tail = (rows, n) => n ? rows.slice(-n) : rows;

export function shareModel(config, hist) {
  const universe = config.universe.filter(f => f.core);
  const codeSet = new Set(universe.map(f => f.code));
  const calendar = hist.tradingDays;
  const dailyByCode = Object.fromEntries(config.universe.map(f =>
    [f.code, new Map((hist.daily[symbol(f.code)] || []).map(r => [r[0], r]))]));
  const snapshots = hist.shares;
  const all = calendar.map((date, i) => {
    const base = calendar[i - 1];
    const today = snapshots[date] || {};
    const prior = snapshots[base] || {};
    const rows = universe.map(f => {
      const bar = dailyByCode[f.code].get(date);
      const delta = Number.isFinite(today[f.code]) && Number.isFinite(prior[f.code]) ? today[f.code] - prior[f.code] : null;
      return { ...f, shares: today[f.code] ?? null, delta, amount: delta != null && bar?.[1] != null ? delta * bar[1] : null,
        closing: hist.closing?.[date]?.[f.code],
        turnover: bar?.[2] ?? null, approxTurnover: bar?.[2] != null && !bar?.[7], price: bar?.[1] ?? null, volume: bar?.[6] != null ? bar[6] / 1e6 : null };
    });
    const coverage = Object.keys(today).filter(code => codeSet.has(code)).length;
    return {
      date, base, coverage, rows, total: sum(rows.map(r => r.shares)), delta: sum(rows.map(r => r.delta)),
      amount: sum(rows.map(r => r.amount)), matched: rows.filter(r => r.delta != null).length,
      priced: rows.filter(r => r.amount != null).length,
      subscribed: sum(rows.map(r => r.amount == null ? null : Math.max(r.amount, 0))),
      redeemed: sum(rows.map(r => r.amount == null ? null : Math.max(-r.amount, 0))),
      turnover: sum(rows.map(r => r.turnover))
    };
  });
  const series = all.filter(d => d.coverage > 0);
  const flowDays = all.filter(d => d.matched > 0 && d.priced > 0);
  const complete = series.filter(d => d.coverage === universe.length);
  const fullFlows = flowDays.filter(d => d.priced === universe.length);
  const latest = fullFlows.at(-1) || flowDays.at(-1) || series.at(-1);
  const index = Object.fromEntries(Object.entries(config.indexes).map(([name, code]) => [name, hist.daily[code] || []]));
  const candidates = Object.fromEntries(config.universe.map(f => [f.code, [...dailyByCode[f.code].values()]]));
  const lastShare = Object.fromEntries(config.universe.map(f => {
    const d = series.findLast(r => snapshots[r.date]?.[f.code] != null);
    return [f.code, { shares: snapshots[d?.date]?.[f.code] ?? null, date: d?.date }];
  }));
  return { universe, dailyByCode, all, series, complete, flowDays, fullFlows, latest, index, candidates, lastShare };
}

export function flowPeriods(model, ending) {
  const list = model.flowDays.filter(day => day.date <= ending);
  return model.universe.map((fund, index) => {
    const daily = list.map(day => day.rows[index].amount);
    const ytd = list.map((day, i) => day.date.slice(0, 4) === ending.slice(0, 4) ? daily[i] : null).filter(Number.isFinite);
    const current = list.at(-1)?.rows[index];
    return { ...fund, shares: current?.shares, values: [daily.at(-1), sum(daily.slice(-5)), sum(daily.slice(-20)), sum(ytd)],
      matrix: daily.slice(-10), coverage: [daily.slice(-1), daily.slice(-5), daily.slice(-20)].map(d => d.filter(Number.isFinite).length) };
  });
}

export function periods(rows, key) {
  const ends = new Map();
  for (const row of rows) ends.set(key(row.date), row);
  return [...ends].map(([period, row], i, records) => {
    const prev = records[i - 1]?.[1];
    const comparable = row.rows.filter((fund, index) => fund.shares != null && prev?.rows[index]?.shares != null);
    const delta = sum(comparable.map(f => f.shares - prev.rows.find(prior => prior.code === f.code).shares));
    return { ...row, period, delta, comparable: comparable.length };
  });
}

export function lotsModel(model, start, end) {
  const lots = model.universe.map(() => ({ units: 0, cost: 0, realized: 0, bought: 0 }));
  const days = model.flowDays.filter(d => d.date > start && d.date <= end);
  for (const day of days) day.rows.forEach((row, i) => {
    const lot = lots[i];
    if (row.price == null || row.delta == null) return;
    if (row.delta > 0) {
      lot.units += row.delta;
      lot.cost += row.amount;
      lot.bought += row.amount;
    } else if (lot.units > 0 && row.delta < 0) {
      const units = Math.min(-row.delta, lot.units);
      const cost = units * lot.cost / lot.units;
      lot.realized += units * row.price - cost;
      lot.units -= units;
      lot.cost -= cost;
    }
  });
  return model.universe.map((fund, i) => {
    const price = model.dailyByCode[fund.code].get(end)?.[1];
    const lot = lots[i];
    const value = lot.units && price == null ? null : lot.units * (price ?? 0);
    const pnl = value == null ? null : value - lot.cost + lot.realized;
    return { ...fund, ...lot, value, pnl };
  }).filter(r => r.bought > 0);
}

export function rounds(model) {
  const out = [];
  let run = null;
  for (const row of model.all) {
    if (!(row.delta > 0) || row.priced === 0) {
      if (run?.days > 1) out.push(run);
      run = null;
      continue;
    }
    if (!run) run = { start: row.base, end: row.date, days: 0 };
    run.end = row.date;
    run.days++;
  }
  if (run?.days > 1) out.push(run);
  return out;
}

export function liveRows(config, quotes, model) {
  return config.universe.map(f => {
    const q = quotes[symbol(f.code)] || {};
    const bars = (model?.candidates[f.code] || []).filter(r => !q.date || r[0] < q.date);
    const window = bars.slice(-20).map(r => r[2]);
    const baseline = window.length === 20 && window.every(Number.isFinite) ? mean(window) : null;
    const shares = model?.lastShare[f.code];
    return { ...f, ...q, shares: shares?.shares, shareDate: shares?.date,
      cap: q.cap ?? (q.price != null && shares?.shares != null ? q.price * shares.shares : null),
      baseline, multiple: ratio(q.amount, baseline), previous: bars.at(-1)?.[2], turnoverHistory: bars.slice(-30),
      net: q.buy != null && q.amount != null ? q.buy * 2 - q.amount : null };
  });
}

export const completeMinuteDays = (minutes, today) => Object.keys(minutes || {})
  .filter(d => d < today && minutes[d].at(-1)?.[0] >= "15:00").sort();

export function intradayMetrics(minutes, date) {
  const current = minutes?.[date]?.filter(point => point[0] <= "15:00");
  if (!current?.length) return {};
  const last = current.at(-1);
  const days = completeMinuteDays(minutes, date).slice(-4);
  const reference = days.map(d => new Map(minutes[d].map(point => [point[0], point[2]])));
  const atTime = mean(reference.map(series => series.get(last[0])));
  const amounts = reference.map(series => series.get("15:00"));
  const average = days.length === 4 && amounts.every(Number.isFinite) ? mean(amounts) : null;
  const previous = amounts.at(-1);
  const clock = c => Number(c.slice(0, 2)) * 60 + Number(c.slice(3));
  let strongest = null, longest = 0, streak = 0, lastMinute = -Infinity;
  if (days.length === 4) {
    const currentMap = new Map(current.map(point => [clock(point[0]), point]));
    const referenceClock = reference.map(series => new Map([...series].map(([k, v]) => [clock(k), v])));
    for (const item of current) {
      const minute = clock(item[0]);
      const open = minute >= 13 * 60 ? 13 * 60 : 9 * 60 + 30;
      const previousPoint = currentMap.get(minute - 15);
      if (minute - 15 < open || !previousPoint) continue;
      const activity = referenceClock.map(series => {
        const start = series.get(minute - 15), end = series.get(minute);
        return start != null && end != null ? end - start : null;
      });
      const multiple = activity.every(Number.isFinite) ? ratio(item[2] - previousPoint[2], mean(activity)) : null;
      if (multiple != null && (strongest == null || multiple > strongest.value)) strongest = { value: multiple, time: item[0] };
      streak = multiple >= 2 ? (minute === lastMinute + 1 ? streak + 1 : 1) : 0;
      longest = Math.max(longest, streak);
      lastMinute = minute;
    }
  }
  return { amount: last[2], time: last[0], previous, average, strongest, longest, days: days.length,
    same: days.length === 4 && reference.every(series => series.has(last[0])) ? ratio(last[2], atTime) : null };
}

export function pairedTurnover(minutes, codes, date) {
  const paired = codes.map(code => minutes[symbol(code)])
    .filter(series => series?.[date]?.length && completeMinuteDays(series, date).length);
  if (!paired.length) return { current: [], prior: [], matched: 0 };
  const previousDate = paired.map(series => completeMinuteDays(series, date).at(-1)).sort().at(-1);
  const same = paired.filter(series => series[previousDate]);
  const merge = d => {
    const maps = same.map(series => new Map(series[d].map(p => [p[0], p[2]])));
    return [...maps[0]].filter(([t]) => maps.every(map => map.has(t)))
      .map(([t]) => [t, sum(maps.map(map => map.get(t)))]);
  };
  return { current: merge(date), prior: merge(previousDate), matched: same.length, previousDate };
}

export function priceBias(rows, length = 60) {
  return rows.slice(length - 1).map((row, i) => [row[0], pct(row[1], mean(rows.slice(i, i + length).map(r => r[1])))]);
}

function referenceAmount(series, time) {
  if (series.has(time)) return series.get(time);
  const minutes = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
  const before = [...series.keys()].filter(clock => clock < time).at(-1);
  const after = [...series.keys()].find(clock => clock > time);
  if (!before || !after || minutes(after) - minutes(before) > 5) return null;
  const offset = (minutes(time) - minutes(before)) / (minutes(after) - minutes(before));
  return series.get(before) + (series.get(after) - series.get(before)) * offset;
}

export function marketVolume(series, names, beijingHistory = {}) {
  const keys = [names["上海"], names["深圳"]];
  const common = Object.keys(series[names["上海"]] || {}).filter(d => series[names["深圳"]]?.[d]?.length).sort();
  if (!common.length) return null;
  if (series[names["北京"]]?.[common.at(-1)]?.length) keys.push(names["北京"]);
  const dates = common.filter(d => keys.every(key => series[key][d]?.length));
  const date = dates.at(-1);
  const merge = d => {
    const maps = keys.map(key => new Map(series[key][d].map(r => [r[0], r[2]])));
    return new Map([...maps[0]].filter(([time]) => maps.every(map => map.has(time)))
      .map(([time]) => [time, sum(maps.map(map => map.get(time)))]));
  };
  const history = dates.slice(0, -1).filter(d => keys.every(key => series[key][d].at(-1)[0] === "15:00")).slice(-5);
  if (!date) return null;
  const refs = history.map(merge);
  const prior = refs.at(-1) || new Map();
  const points = [...merge(date)].map(([time, value]) => {
    const rates = refs.map(ref => ratio(ref.get(time), ref.get("15:00")));
    return { time, value, previous: prior.get(time),
      forecast: rates.length === 5 && rates.every(Number.isFinite) ? ratio(value, mean(rates)) : null };
  });
  const eastKeys = keys.slice(0, 2);
  const eastGrid = d => {
    const first = new Map(series[eastKeys[0]][d].map(r => [r[0], r[2]]));
    const second = new Map(series[eastKeys[1]][d].map(r => [r[0], r[2]]));
    return new Map([...first].filter(([clock]) => second.has(clock)).map(([clock, amount]) => [clock, amount + second.get(clock)]));
  };
  const eastReferences = history.map(eastGrid);
  const eastCurrent = eastGrid(date);
  const sampleReferences = history.map(day => new Map((series[names["北京"]]?.[day] || []).map(r => [r[0], r[2]])));
  const full = [...eastCurrent].flatMap(([time, east]) => {
    const bj = beijingHistory[date]?.[time];
    if (!Number.isFinite(bj?.amount)) return [];
    const fullPrevious = beijingHistory[history.at(-1)]?.[time]?.amount;
    const eastPrevious = eastReferences.at(-1)?.get(time);
    const previous = Number.isFinite(fullPrevious) && Number.isFinite(eastPrevious) ? eastPrevious + fullPrevious : null;
    const fullRates = history.map((day, i) => {
      const t = beijingHistory[day]?.[time]?.amount;
      const close = beijingHistory[day]?.["15:00"]?.amount;
      const eastTime = eastReferences[i].get(time), eastClose = eastReferences[i].get("15:00");
      return [t, close, eastTime, eastClose].every(Number.isFinite) ? ratio(t + eastTime, close + eastClose) : null;
    });
    const eastRates = eastReferences.map(r => ratio(referenceAmount(r, time), r.get("15:00")));
    const sampleRates = sampleReferences.map(r => ratio(referenceAmount(r, time), r.get("15:00")));
    const complete = rates => rates.length === 5 && rates.every(Number.isFinite);
    let method = "等待历史同刻样本", forecast = null;
    const value = east + bj.amount;
    if (time === "15:00") { forecast = value; method = "收盘实值"; }
    else if (complete(fullRates)) { forecast = ratio(value, mean(fullRates)); method = "沪深京五日全量进度"; }
    else if (complete(eastRates) && complete(sampleRates)) {
      forecast = ratio(east, mean(eastRates)) + ratio(bj.amount, mean(sampleRates));
      method = "北证50估计北京成交进度" +
        (eastReferences.some(r => !r.has(time)) || sampleReferences.some(r => !r.has(time)) ? " · 历史进度插值" : "");
    }
    return [{ time, value, east, bj, previous, forecast, method }];
  });
  const latestFull = full.at(-1);
  // Use the latest matched Shanghai/Shenzhen point even if the Beijing 50 sample is delayed.
  const latestEastTime = [...eastCurrent.keys()].at(-1);
  const selected = latestFull?.time === latestEastTime ? latestFull : null;
  return { date, points, matches: history.length, previous: prior.get("15:00"),
    scope: keys.length === 3 ? "沪深 + 北证50样本" : "沪深", full, selected };
}
