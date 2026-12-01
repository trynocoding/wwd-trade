import { chart } from "./chart.js";
import { flowPeriods, lotsModel, periods, pct, ratio, rounds, sum, tail, mean, num } from "./model.js";
import { $, button, cards, colored, control, empty, escape, fundName, header, holdingCell, mult, note, panel, plot, select, shortDate, sort, sortable, table, value } from "./ui.js";

const ranges = [[22, "1 个月"], [66, "3 个月"], [130, "6 个月"], [250, "1 年"], [0, "全部"]];
const periodHeaders = [["day", "统计日"], ["week", "近 5 日"], ["month", "近 20 日"], ["year", "今年以来"]];
const sampleDays = [1, 5, 20];

export function sharesPage(model, state) {
  const description = "查看交易所披露的 ETF 份额、跨期变化和新增仓位模拟。";
  if (!model?.latest) return header("份额趋势", description) + empty("暂无交易所份额数据。");
  const day = model.series.find(d => d.date === state.shareDate) || model.latest;
  const month = periods(model.complete.length ? model.complete : model.series, d => d.slice(0, 7)).slice(-Number(state.months)).reverse();
  const coverage = model.universe.length;
  const details = table(["基金", "总份额（亿份）", "份额变化（亿份）", "净申赎估算（亿元）", "收盘价（元）", "成交量（亿份）",
    "成交额（亿元）", "主动买入估算（亿元）", "主动卖出估算（亿元）"],
    day.rows.map(r => [fundName(r), value(r.shares, 2), colored(r.delta), colored(r.amount), value(r.price, 3),
      value(r.volume), (r.approxTurnover ? '≈ ' : '') + value(r.turnover),
      value(r.closing?.buy), value(r.closing?.sell)]), "tall-table");
  const range = control("shareRange", state.shareRange, ranges);
  const monthControl = control("months", state.months, [[12, "近一年"], [24, "近两年"], [36, "近三年"]]);
  return header("份额趋势", description, "统计日 " + model.latest.date) +
    panel("每日份额变化", "选择图中日期可查看该日逐只 ETF 的明细。", plot("shares-delta"), range) +
    panel("逐只 ETF 披露明细", day.date + (day.base ? " 与 " + day.base + " 比较" : "") + " · 可比 " + day.matched + "/" + coverage + " 只",
      details + note("净申赎额按份额变化乘以当日收盘价估算。≈ 表示成交额由收盘价乘成交量估算。主动买卖估算来自收盘快照，— 表示缺少数据。"),
      select("shareDate", day.date, [...model.series].reverse().map(d => [d.date, d.date]), "交易日")) +
    '<div class="split even">' +
    panel("年度份额与指数", "各年取最后一个可用统计日。", plot("shares-annual")) +
    panel("月度份额变化", "各月取最后一个可用统计日。环比仅比较两月均有数据的基金。", table(
      ["月份", "统计日期", "总份额（亿份）", "环比增减（亿份）", "覆盖"],
      month.map(r => [r.period, r.date, value(r.total), colored(r.delta), r.coverage + "/" + coverage]), "tall-table"), monthControl) +
    "</div>" +
    panel("份额指数", "将区间内首个披露齐全的交易日设为 100，与上证指数对照。", plot("shares-rebase"), range) +
    panel("分组份额与价格", "左轴为所选指数对应基金的总份额，右轴可选代表 ETF 价格或指数点位。", '<div class="tool-row">' +
      select("shareGroup", state.shareGroup, [...new Set(model.universe.map(r => r.group))].map(n => [n, n]), "跟踪指数") +
      select("shareMode", state.shareMode, [["price", "代表 ETF 价格"], ["index", "指数点位"]], "右轴") + "</div>" +
      plot("shares-index") + note("每日份额仅汇总已披露的基金。选择图中数据点可查看当日覆盖。"), range) +
    pnlPanel(model, state) +
    panel("每日份额与申赎汇总", "选择日期可查看逐只 ETF 的明细。申购与赎回金额均为估算。", table(
      ["日期", "可比基金数", "份额变化（亿份）", "申购（亿元）", "赎回（亿元）", "净申赎（亿元）", "成交额倍数", "申赎方向", "上证指数"],
      model.flowDays.slice(-90).reverse().map(r => {
        const i = model.all.findIndex(d => d.date === r.date);
        const set = model.all.slice(Math.max(0, i - 20), i);
        const matches = r.rows.filter(row => row.turnover != null && set.length === 20 &&
          set.every(prior => prior.rows.find(f => f.code === row.code)?.turnover != null));
        const prior = matches.length ? mean(set.map(d => sum(matches.map(row => d.rows.find(f => f.code === row.code).turnover)))) : null;
        const index = model.index["上证指数"]?.find(d => d[0] === r.date)?.[1];
        return [button("sharePick", r.date, r.date), r.matched + "/" + coverage, colored(r.delta), value(r.subscribed),
          value(r.redeemed), colored(r.amount), mult(ratio(sum(matches.map(row => row.turnover)), prior)),
          r.amount == null ? "—" : r.amount > 0 ? "净申购" : r.amount < 0 ? "净赎回" : "持平", value(index)];
      }), "tall-table") + note("成交额倍数以同一组基金前 20 个交易日的日均成交额为基准。"));
}

export function shareCharts(model, state, setDate) {
  if (!model?.latest) return;
  const recent = tail(model.all.filter(r => r.date <= model.latest.date), Number(state.shareRange));
  const index = Object.fromEntries(Object.entries(model.index).map(([name, rows]) => [name, new Map(rows.map(r => [r[0], r[1]]))]));
  const indexLine = (name, dates, color) => ({ name, color, right: true, points: dates.map(d => [d, index[name]?.get(d)]) });
  chart($("shares-delta"), [{ name: "份额变化（亿份）", type: "bar", signed: true, points: recent.map(r => [r.date, r.delta]) },
    ...["上证指数", "创业板指", "科创50"].map(n => indexLine(n, recent.map(r => r.date)))],
  { label: "左轴 亿份 · 右轴 指数点位", select: setDate });
  const annual = periods(model.complete.length ? model.complete : model.series, d => d.slice(0, 4));
  chart($("shares-annual"), [{ name: "年末份额", type: "bar", points: annual.map(r => [r.period, r.total]) },
    ...["上证指数", "创业板指", "科创50"].map(name =>
      ({ name, right: true, points: annual.map(r => [r.period, index[name]?.get(r.date)]) }))], { label: "左轴 亿份 · 右轴 指数点位" });
  const match = recent.filter(d => d.coverage === model.universe.length);
  chart($("shares-rebase"), [{ name: "ETF 份额指数", area: true, points: match.map(d => [d.date, ratio(d.total, match[0]?.total) * 100]) },
    { name: "上证指数（基准 100）", dash: true, points: match.map(d => {
      const base = ratio(index["上证指数"].get(d.date), index["上证指数"].get(match[0].date));
      return [d.date, base == null ? null : base * 100];
    }) }], { digits: 1 });
  const fund = model.universe.find(f => f.group === state.shareGroup);
  const group = fund ? recent.map(day => {
    const set = day.rows.filter(f => f.group === state.shareGroup);
    const count = set.filter(f => f.shares != null).length;
    return [day.date, sum(set.map(f => f.shares)), count, set.length];
  }) : [];
  const stock = state.shareMode === "index" ? indexLine(state.shareGroup, recent.map(r => r.date)) :
    { name: fund?.name, right: true, points: recent.map(r => [r.date, fund ? model.dailyByCode[fund.code].get(r.date)?.[1] : null]) };
  chart($("shares-index"), [{ name: state.shareGroup + "份额", area: true, points: group,
    format: (value, point) => num(value) + " · " + point[2] + "/" + point[3] + " 只" }, stock],
    { rightDigits: state.shareMode === "index" ? 0 : 2,
      label: "左轴 亿份 · 右轴 " + (state.shareMode === "index" ? "指数点位" : "元") + (state.shareMode === "index" && !index[state.shareGroup]?.size ? " · 暂无所选指数的数据" : "") });
}

function pnlPanel(model, state) {
  const spans = rounds(model).slice(-30).reverse();
  const round = spans.find(item => item.end === state.round) || spans[0];
  const end = state.pnlEnd || model.latest.date;
  const custom = state.round === "custom" || !round;
  const start = custom ? (state.pnlStart || model.complete[0]?.date || model.series[0].date) : round.start;
  const results = start < end ? lotsModel(model, start, end) : [];
  const indexName = model.index[state.shareGroup] ? state.shareGroup : "上证指数";
  const indexes = model.index[indexName];
  const indexChange = pct(indexes.find(r => r[0] === end)?.[1], indexes.find(r => r[0] === start)?.[1]);
  const content = '<div class="tool-row">' + select("round", custom ? "custom" : round.end,
    [...spans.map(r => [r.end, r.start + " 至 " + r.end + " · " + r.days + " 日"]), ["custom", "自选起点"]], "份额净增区间") +
    (custom ? '<label>模拟起点 <input id="pnlStart" type="date" value="' + escape(start) + '"></label>' : "") +
    '<label>估值日 <input id="pnlEnd" type="date" value="' + escape(end) + '"></label></div>' +
    (start >= end ? empty("估值日需晚于起点。") :
      cards([["累计买入估算", value(sum(results.map(r => r.bought))), "亿元", "针对起点后的正份额变化"],
        ["剩余市值", value(sum(results.map(r => r.value))), "亿元", "按估值日收盘价"],
        ["模拟盈亏", colored(sum(results.map(r => r.pnl))), "亿元", "已实现和未实现合计"],
        [indexName + "同期涨跌", colored(indexChange, 2, true), "", "估值日 " + end]]) +
      table(["基金", "剩余份额（亿份）", "剩余成本（亿元）", "估算市值（亿元）", "模拟盈亏（亿元）"],
        results.sort((a, b) => b.bought - a.bought).map(r => [fundName(r), value(r.units), value(r.cost), value(r.value), colored(r.pnl)]), "tall-table"));
  return panel("新增仓位盈亏模拟", "从所选起点跟踪新增份额，按加权平均成本估算。", content +
    note("预设区间至少连续两日份额净增。起点已有份额、超过模拟仓位的赎回和缺失记录均略过。"));
}

export function flowPage(model, state) {
  const description = "按指数、基金和日期查看 ETF 净申赎估算。";
  if (!model?.latest) return header("资金动向", description) + empty("暂无可用于估算申赎的份额数据。");
  const records = flowPeriods(model, model.latest.date);
  const values = Object.fromEntries(periodHeaders.map(([key], i) => [key, r => r.values[i]]));
  const fields = { name: r => r.name, count: r => r.count, shares: r => r.shares, holding: r => r.huijin, ...values };
  const columns = [["shares", "总份额（亿份）"], ["holding", "汇金持有份额（亿份）"], ...periodHeaders];
  const groups = [...new Set(records.map(r => r.group))].map(name => {
    const rows = records.filter(r => r.group === name);
    return { name, count: rows.length, shares: sum(rows.map(r => r.shares)), huijin: sum(rows.map(r => r.huijin)),
      verified: rows.filter(r => r.disclosure != null).length, values: periodHeaders.map((_, i) => sum(rows.map(r => r.values[i]))) };
  });
  const dates = model.flowDays.filter(d => d.date <= model.latest.date).slice(-10).map(d => d.date);
  return header("资金动向", description, "统计截至 " + model.latest.date) +
    panel("指数净申赎", "净申赎金额以亿元计。近 5 日、近 20 日按截至统计日的可用交易记录汇总。", table(
      sortable("flowGroups", [["name", "跟踪指数"], ["count", "基金数"], ...columns], state.flowGroups),
      sort(groups, state.flowGroups, fields).map(r => [escape(r.name), r.count, value(r.shares),
        value(r.huijin, 2) + ' <small class="count">已核验 ' + r.verified + "/" + r.count + "</small>",
        ...r.values.map(v => colored(v))]))) +
    panel("基金净申赎", "净申赎金额以亿元计。汇金持有份额可打开 2025 年报核对。", table(
      [sortable("flowFunds", [["name", "基金"]], state.flowFunds)[0], "跟踪指数", ...sortable("flowFunds", columns, state.flowFunds)],
      sort(records, state.flowFunds, fields).map(r => [fundName(r), escape(r.group), value(r.shares),
        holdingCell(r), ...r.values.map((v, i) => colored(v) + (v != null && r.coverage[i] < sampleDays[i] ?
          ' <sup class="count" title="覆盖 ' + r.coverage[i] + '/' + sampleDays[i] + ' 日">*</sup>' : ''))]), "tall-table") +
      note("* 表示对应期间仅有部分交易日可估算。— 表示暂无数据。")) +
    panel("近 10 个可估算交易日", "单位为亿元。正值为净申购，负值为净赎回。", table(
      ["基金", ...dates.map(shortDate)],
      sort(records, state.flowFunds, fields).map(r => [fundName(r), ...r.matrix.map(v => colored(v))]), "matrix tall-table"));
}
