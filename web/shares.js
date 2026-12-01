import { chart } from "./chart.js";
import { flowPeriods, lotsModel, periods, pct, ratio, rounds, sum, tail, mean, num } from "./model.js";
import { $, button, cards, colored, control, empty, escape, fundName, header, holdingCell, mult, note, panel, pill, plot, select, shortDate, sort, sortable, table, value } from "./ui.js";

const ranges = [[22, "1个月"], [66, "3个月"], [130, "6个月"], [250, "1年"], [0, "全部"]];
const periodHeaders = [["day", "最新日"], ["week", "近5日"], ["month", "近20日"], ["year", "今年以来"]];

export function sharesPage(model, state) {
  if (!model?.latest) return header("份额趋势", "观察宽基 ETF 交易所披露总份额的变化。") + empty();
  const day = model.series.find(d => d.date === state.shareDate) || model.latest;
  const month = periods(model.complete.length ? model.complete : model.series, d => d.slice(0, 7)).slice(-Number(state.months)).reverse();
  const coverage = model.universe.length;
  const details = table(["重点 ETF", "总份额 / 亿份", "净变化 / 亿份", "净申赎 / 亿元", "收盘价 / 元", "成交量 / 亿份",
    "成交额 / 亿元", "主动买入估算 / 亿", "主动卖出估算 / 亿"],
    day.rows.map(r => [fundName(r), value(r.shares, 2), colored(r.delta), colored(r.amount), value(r.price, 3),
      value(r.volume), value(r.turnover) + (r.approxTurnover ? " ≈" : ""),
      value(r.closing?.buy), value(r.closing?.sell)]), "tall-table");
  const range = control("shareRange", state.shareRange, ranges);
  const monthControl = control("months", state.months, [[12, "近一年"], [24, "近两年"], [36, "近三年"]]);
  return header("份额趋势", "观察 34 只核心宽基 ETF 的份额变动、跨期统计和模拟持仓。", "确认日 " + model.latest.date) +
    panel("每日份额变化", "点击柱状图查看对应交易日。价格统一取当日收盘价。", plot("shares-delta"), range) +
    panel("逐只 ETF 披露明细", day.date + " · 较 " + (day.base || "—") + " · 可比 " + day.matched + "/" + coverage,
      details + note("主动方向采用可用的收盘后行情快照。未采到快照的历史日保留空项。"),
      select("shareDate", day.date, [...model.series].reverse().map(d => [d.date, d.date]), "交易日")) +
    '<div class="split even">' +
    panel("年度份额与上证指数", "每年最后一个有效的观察日。本年度采用最近披露日。", plot("shares-annual")) +
    panel("月末份额变化", "增减使用两期均有披露的同一组基金。", table(
      ["月份", "统计日期", "亿份", "环比 / 亿份", "覆盖"],
      month.map(r => [r.period, r.date, value(r.total), colored(r.delta), r.coverage + "/" + coverage]), "tall-table"), monthControl) +
    "</div>" +
    panel("份额指数", "选择区间的首个完整观察日设为 100。份额趋势可与指数表现同步查看。", plot("shares-rebase"), range) +
    panel("代表 ETF 与指数", "份额按所选品种合计。价格和指数使用各自坐标轴。", '<div class="tool-row">' +
      select("shareGroup", state.shareGroup, [...new Set(model.universe.map(r => r.group))].map(n => [n, n]), "指数品种") +
      select("shareMode", state.shareMode, [["price", "代表 ETF 价格"], ["index", "指数点位"]], "右轴") + "</div>" +
      plot("shares-index") + note("基金历史存在缺口时，图表仅累计该日已经披露的份额，悬停可查看覆盖。"), range) +
    pnlPanel(model, state) +
    panel("合计份额变化统计", "每个交易日的申购、赎回和成交额倍数。点击日期回到逐只明细。", table(
      ["日期", "配对份额", "净变化 / 亿份", "申购 / 亿元", "赎回 / 亿元", "净额 / 亿元", "成交倍量", "信号", "上证指数"],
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
      }), "tall-table"));
}

export function shareCharts(model, state, setDate) {
  if (!model?.latest) return;
  const recent = tail(model.all.filter(r => r.date <= model.latest.date), Number(state.shareRange));
  const index = Object.fromEntries(Object.entries(model.index).map(([name, rows]) => [name, new Map(rows.map(r => [r[0], r[1]]))]));
  const indexLine = (name, dates, color) => ({ name, color, right: true, points: dates.map(d => [d, index[name]?.get(d)]) });
  chart($("shares-delta"), [{ name: "净变化 / 亿份", type: "bar", signed: true, points: recent.map(r => [r.date, r.delta]) },
    ...["上证指数", "创业板指", "科创50"].map(n => indexLine(n, recent.map(r => r.date)))],
  { label: "左：亿份　右：指数点", select: setDate });
  const annual = periods(model.complete.length ? model.complete : model.series, d => d.slice(0, 4));
  chart($("shares-annual"), [{ name: "年末份额", type: "bar", points: annual.map(r => [r.period, r.total]) },
    ...["上证指数", "创业板指", "科创50"].map(name =>
      ({ name, right: true, points: annual.map(r => [r.period, index[name]?.get(r.date)]) }))], { label: "左：亿份　右：指数点" });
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
      label: "左轴亿份 · 右轴" + (state.shareMode === "index" ? "指数点" : "元") + (state.shareMode === "index" && !index[state.shareGroup]?.size ? " · 当前无指数点位" : "") });
}

function pnlPanel(model, state) {
  const spans = rounds(model).slice(-30).reverse();
  const round = spans.find(item => item.end === state.round) || spans[0];
  const end = state.pnlEnd || model.latest.date;
  const custom = state.round === "custom" || !round;
  const start = custom ? (state.pnlStart || model.complete[0]?.date || model.series[0].date) : round.start;
  const results = start < end ? lotsModel(model, start, end) : [];
  const indexes = model.index[state.shareGroup] || model.index["上证指数"];
  const indexChange = pct(indexes.find(r => r[0] === end)?.[1], indexes.find(r => r[0] === start)?.[1]);
  const content = '<div class="tool-row">' + select("round", custom ? "custom" : round.end,
    [...spans.map(r => [r.end, r.start + " → " + r.end + " · " + r.days + "日"]), ["custom", "自选起点"]], "份额净增区间") +
    (custom ? '<label>模拟起点 <input id="pnlStart" type="date" value="' + escape(start) + '"></label>' : "") +
    '<label>估值日 <input id="pnlEnd" type="date" value="' + escape(end) + '"></label></div>' +
    (start >= end ? empty("估值日需晚于起点。") :
      cards([["累计买入估算", value(sum(results.map(r => r.bought))), "亿元", "针对起点后的正份额变化"],
        ["剩余市值", value(sum(results.map(r => r.value))), "亿元", "按估值日收盘价"],
        ["模拟盈亏", colored(sum(results.map(r => r.pnl))), "亿元", "已实现和未实现合计"],
        [state.shareGroup + "同期涨跌", colored(indexChange, 2, true), "", end]]) +
      table(["ETF", "剩余份额 / 亿份", "剩余成本 / 亿元", "估算市值 / 亿元", "模拟盈亏 / 亿元"],
        results.sort((a, b) => b.bought - a.bought).map(r => [fundName(r), value(r.units), value(r.cost), value(r.value), colored(r.pnl)]), "tall-table"));
  return panel("新增仓位成本与盈亏", "模拟规则采用连续至少两个净增日选取轮次，随后按加权平均成本跟踪新增份额。", content +
    note("起点已有份额不计，赎回先扣模拟剩余仓位，超出的部分忽略。缺失日不外推，部分可比的交易日会影响估算。"));
}

export function flowPage(model, state) {
  if (!model?.latest) return header("资金动向", "使用交易所披露份额与日收盘价联结估算。") + empty();
  const records = flowPeriods(model, model.latest.date);
  const values = Object.fromEntries(periodHeaders.map(([key], i) => [key, r => r.values[i]]));
  const fields = { name: r => r.name, count: r => r.count, shares: r => r.shares, holding: r => r.huijin, ...values };
  const columns = [["shares", "总份额 / 亿份"], ["holding", "2025 年报 / 亿份"], ...periodHeaders];
  const groups = [...new Set(records.map(r => r.group))].map(name => {
    const rows = records.filter(r => r.group === name);
    return { name, count: rows.length, shares: sum(rows.map(r => r.shares)), huijin: sum(rows.map(r => r.huijin)),
      verified: rows.filter(r => r.disclosure != null).length, values: periodHeaders.map((_, i) => sum(rows.map(r => r.values[i]))) };
  });
  const dates = model.flowDays.filter(d => d.date <= model.latest.date).slice(-10).map(d => d.date);
  return header("资金动向", "按指数、基金和交易日查看申赎估算。金额单位为亿元。", "份额日期 " + model.latest.date) +
    panel("按跟踪指数汇总", "近5日和近20日取截至最新确认日的可用交易记录。点击表头排序。", table(
      sortable("flowGroups", [["name", "指数品种"], ["count", "基金数"], ...columns], state.flowGroups),
      sort(groups, state.flowGroups, fields).map(r => [escape(r.name), r.count, value(r.shares),
        value(r.huijin, 2) + ' <small class="count">已核 ' + r.verified + "/" + r.count + "</small>",
        ...r.values.map(v => colored(v))]))) +
    panel("逐只核心 ETF", "汇金份额来自 2025 年报前十大持有人表。点击原文可回到披露页。", table(
      [sortable("flowFunds", [["name", "基金"]], state.flowFunds)[0], "跟踪指数", ...sortable("flowFunds", columns, state.flowFunds)],
      sort(records, state.flowFunds, fields).map(r => [fundName(r), escape(r.group), value(r.shares),
        holdingCell(r), ...r.values.map((v, i) => colored(v) + (i < 3 && r.coverage[i] < [1, 5, 20][i] ? " ·" : ""))]), "tall-table")) +
    panel("近 10 个交易日", "点号与空项保留缺失状态。红色为净申购，绿色为净赎回。", table(
      ["ETF", ...dates.map(shortDate)],
      sort(records, state.flowFunds, fields).map(r => [fundName(r), ...r.matrix.map(v => colored(v))]), "matrix tall-table"));
}
