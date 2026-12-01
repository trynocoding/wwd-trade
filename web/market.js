import { chart } from "./chart.js";
import { marketVolume, pairedTurnover, pct, percent, priceBias, tail } from "./model.js";
import { $, button, cards, colored, control, empty, escape, header, note, panel, pill, plot, select, table, value } from "./ui.js";

const ranges = [[22, "1 个月"], [66, "3 个月"], [130, "6 个月"], [250, "1 年"], [750, "3 年"], [0, "全部"]];
const cleanTime = points => points.filter(p => p[0] <= "15:00");

export function marketPage(data, model, state) {
  const vol = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  const selected = vol?.selected;
  const last = selected || vol?.points.at(-1);
  const closed = last?.time === "15:00";
  const bj = data.volume?.beijing;
  const turnoverDate = data.quotes?.sh000001?.date || vol?.date;
  const fund = data.config.universe.find(f => f.code === state.turnover);
  const tracks = [["all", "热门宽基合计（" + data.config.popular.length + " 只）"], ...data.config.popular.map(code =>
    [code, data.config.universe.find(f => f.code === code)?.name || code])];
  const turn = pairedTurnover(data.minutes || {}, fund ? [fund.code] : data.config.popular, turnoverDate);
  const now = cleanTime(turn.current).at(-1);
  const prev = turn.prior.find(p => p[0] === now?.[0]);
  return header("市场量能", "比较市场与热门 ETF 的同刻成交额，查看主要指数的 60 日乖离率。", vol ? "成交日 " + vol.date : null) +
    panel("市场成交额", vol ? "当前口径为" + (selected ? "沪深京全量" : vol.scope) + "，按同一分钟汇总。" : "暂无可用的市场成交数据。", (vol ? cards([
      ["累计成交额", value(last?.value, 0), "亿元", last?.time ? "截至 " + last.time : "", true],
      [closed ? "全天成交额" : "全天成交额预测", value(closed ? last?.value : last?.forecast, 0), "亿元",
        closed ? "收盘实值" : selected?.method || (last?.forecast == null ? "缺少同刻历史数据" : "按前 5 个样本日的成交进度估算")],
      ["较前一可比日同刻", colored(pct(last?.value, last?.previous), 1, true), "", last?.previous == null ? "缺少同口径历史数据" : "比较时点 " + last.time],
      ["北交所上市股票成交额", value(bj?.amount), "亿元", bj ? bj.stocks + " 只 · " + bj.date + " " + bj.time : "暂无成交快照"]
    ]) : "") + plot("volume-chart") +
      '<details><summary>查看成交额与预测口径</summary>沪深京全量成交额取三地同一分钟的合计，其中北交所逐只汇总上市股票。' +
      '北交所全量历史不足 5 日时，用北证 50 估计北交所成交进度。' +
      (bj ? '北交所快照来自 ' + escape(bj.source) + '，已排除 ' + bj.excluded + ' 条旧代码、非股票或未上市记录。' : '') + '</details>',
      vol ? pill("预测样本 " + vol.matches + "/5 日") : "") +
    panel("热门宽基 ETF 分时成交额", "仅汇总两日均有分时数据的基金，比较同一分钟的累计成交额。",
      '<div class="tool-row">' + select("turnover", state.turnover, tracks, "选择基金") + "</div>" +
      (now ? cards([
        ["最新累计成交额", value(now[1]), "亿元", turnoverDate + " " + now[0]],
        ["前一可比日同刻", value(prev?.[1]), "亿元", turn.previousDate + " " + now[0]],
        ["同刻成交额变化", colored(pct(now[1], prev?.[1]), 1, true), "", prev ? "" : "前一可比日缺少同刻数据"],
        ["可比基金数", turn.matched + "/" + (fund ? 1 : data.config.popular.length), "只", "两日均有分时数据"]
      ]) : "") + plot("turnover-chart")) +
    panel("60 日乖离率", "未复权收盘价相对最近 60 个交易日均价的偏离幅度。选择图例可显示或隐藏曲线。",
      plot("bias-chart") + note("微盘股使用东方财富概念板块 BK1158。"),
      control("biasRange", state.biasRange, ranges));
}

export function marketCharts(data, model, state) {
  const vol = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  if (vol) chart($("volume-chart"), [
    { name: vol.scope + "全天预测", area: true, points: vol.points.map(p => [p.time, p.forecast]) },
    { name: vol.scope + "累计", points: vol.points.map(p => [p.time, p.value]) },
    { name: vol.scope + "前一可比日", dash: true, points: vol.points.map(p => [p.time, p.previous]) },
    { name: "沪深京全量累计", color: "#b55831", points: vol.full.map(p => [p.time, p.value]) }
  ], { label: "亿元", nonNegative: true });
  else chart($("volume-chart"), []);
  const date = data.quotes?.sh000001?.date || vol?.date;
  const turn = pairedTurnover(data.minutes || {}, state.turnover === "all" ? data.config.popular : [state.turnover], date);
  chart($("turnover-chart"), [
    { name: date || "最新行情日", area: true, points: cleanTime(turn.current) },
    { name: turn.previousDate || "前一可比日", dash: true, points: cleanTime(turn.prior) }
  ], { label: "累计成交额（亿元）", nonNegative: true });
  if (!model) return chart($("bias-chart"), []);
  const sources = ["上证指数", "中证全指", "中证2000", "微盘股概念", "创业板指", "科创50", "沪深300", "中证1000"];
  const now = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
  const closed = now.slice(11, 16) >= "15:00";
  const present = name => (model.index[name] || []).filter(r => closed || r[0] < now.slice(0, 10));
  const missing = sources.filter(name => present(name).length < 60);
  chart($("bias-chart"), sources.map(name => ({ name, points: tail(priceBias(present(name)), Number(state.biasRange)) })),
    { zero: true, digits: 1, label: "偏离幅度（%）" + (missing.length ? " · 暂无足够历史数据：" + missing.join("、") : "") });
}

const yearOf = d => d.slice(0, 4);
const monthOf = d => d.slice(0, 7);
function grouped(rows, key) {
  const groups = new Map();
  rows.forEach(r => {
    const period = key(r[0]);
    if (!groups.has(period)) groups.set(period, []);
    groups.get(period).push(r);
  });
  return [...groups].map(([period, entries], i, whole) => ({
    period, entries, last: entries.at(-1), prev: whole[i - 1]?.[1].at(-1),
    max: entries.reduce((a, b) => a[1] > b[1] ? a : b), min: entries.reduce((a, b) => a[1] < b[1] ? a : b)
  })).reverse();
}
const debt = row => row?.[3] > 0 ? row[1] * 10000 / row[3] : null;

export function marginPage(data, state) {
  const rows = data.margin || [];
  const last = rows.at(-1), previous = rows.at(-2), month = rows.at(-21);
  const allYears = grouped(rows, yearOf);
  const year = allYears.find(r => r.period === state.marginYear) || allYears[0];
  const allMonths = grouped(rows, monthOf).filter(r => r.period.startsWith(year?.period));
  const selected = allMonths.find(r => r.period === state.marginMonth);
  return header("融资融券", "查看沪深两市披露、融资融券余额和负债投资者户数。", last ? "统计日 " + last[0] : null) +
    cards([
      ["融资余额", value(last?.[1]), "亿元", "", true],
      ["融券余额", value(last?.[2]), "亿元"],
      ["融资余额 20 日变化", colored(pct(last?.[1], month?.[1]), 2, true), "", previous ? "较上一交易日 " + percent(pct(last?.[1], previous[1])) : ""],
      ["融券余额 20 日变化", colored(pct(last?.[2], month?.[2]), 2, true), "", previous ? "较上一交易日 " + percent(pct(last?.[2], previous[2])) : ""]
    ]) +
    marginBrief(data.marginMarkets) +
    panel("融资融券 20 日变化", "分别与 20 个交易日前的余额比较。", plot("margin-change"),
      control("marginRange", state.marginRange, ranges)) +
    panel("近 250 个交易日的余额", "融资余额用左轴，融券余额用右轴。", plot("margin-balance")) +
    panel("融资余额年度统计", "按各年最后一个有数据的交易日统计。选择年份查看下方月度明细。", table(
      ["年份", "统计日期", "融资余额（亿元）", "较上年末", "负债户数（万户）", "户均融资余额（万元）", "年内最高（亿元）", "年内最低（亿元）"],
      allYears.map(r => [button("marginYear", r.period, r.period, r.period === year.period), r.last[0], value(r.last[1]),
        colored(pct(r.last[1], r.prev?.[1]), 2, true), value(r.last[3] == null ? null : r.last[3] / 10000), value(debt(r.last)),
        r.max[0] + " · " + value(r.max[1], 0), r.min[0] + " · " + value(r.min[1], 0)]))) +
    panel(year ? year.period + " 年月度融资余额" : "月度融资余额", "按各月最后一个有数据的交易日统计。选择月份查看下方每日明细。", table(
      ["月份", "统计日期", "融资余额（亿元）", "环比增减（亿元）", "变化率", "负债户数（万户）", "户均融资余额（万元）"],
      allMonths.map(r => [button("marginMonth", r.period, r.period, r.period === selected?.period), r.last[0], value(r.last[1]),
        colored(r.prev ? r.last[1] - r.prev[1] : null), colored(pct(r.last[1], r.prev?.[1]), 2, true),
        value(r.last[3] == null ? null : r.last[3] / 10000), value(debt(r.last))]))) +
    (selected ? panel(selected.period + " 每日融资余额", "与上一有数据的交易日比较。", table(
      ["日期", "融资余额（亿元）", "较上一日（亿元）", "变化率", "负债户数（万户）", "户均融资余额（万元）"],
      [...selected.entries].reverse().map(r => {
        const prev = rows[rows.indexOf(r) - 1];
        return [r[0], value(r[1]), colored(prev ? r[1] - prev[1] : null), colored(pct(r[1], prev?.[1]), 2, true),
          value(r[3] == null ? null : r[3] / 10000), value(debt(r))];
      }))) : "") +
    note("户均融资余额按融资余额除以有融资融券负债的投资者户数计算。账户统计数据来自东方财富。");
}

function marginBrief(records = {}) {
  const entries = Object.entries(records).sort(([a], [b]) => a.localeCompare(b));
  const [date, rows] = entries.filter(([, row]) => row.sh && row.sz).at(-1) || [];
  const [priorDate, prior] = entries[entries.findIndex(([d]) => d === date) - 1] || [];
  const total = row => row?.sh && row?.sz ? row.sh.map((amount, i) => amount + row.sz[i]) : null;
  const display = (label, current, past) => [label, value(current?.[0]),
    colored(current && past ? current[0] - past[0] : null), value(current?.[1]),
    colored(current && past ? current[1] - past[1] : null)];
  return panel("沪深交易所披露汇总", date ? "披露日 " + date + (priorDate ? " · 对照日 " + priorDate : "") : "",
    (rows ? table(["市场", "融资余额（亿元）", "融资增减（亿元）", "融券余额（亿元）", "融券增减（亿元）"], [
      display("上交所", rows.sh, prior?.sh), display("深交所", rows.sz, prior?.sz),
      display("沪深合计", total(rows), total(prior))
    ]) : empty("暂无沪深两市同日披露的汇总记录。")) +
    '<p class="note">来源为 <a href="https://www.sse.com.cn/market/othersdata/margin/sum/">上交所</a> 和 ' +
    '<a href="https://www.szse.cn/disclosure/margin/margin/index.html">深交所</a> 各自披露的汇总数据。</p>');
}

export function marginCharts(data, state) {
  const rows = data.margin || [];
  const relative = (index, name) => ({ name, points: tail(rows.slice(20).map((r, i) => [r[0], pct(r[index], rows[i][index])]),
    Number(state.marginRange)) });
  chart($("margin-change"), [relative(1, "融资余额"), relative(2, "融券余额")], { zero: true, digits: 1, label: "%" });
  chart($("margin-balance"), [
    { name: "融资余额", area: true, points: rows.slice(-250).map(r => [r[0], r[1]]) },
    { name: "融券余额", right: true, points: rows.slice(-250).map(r => [r[0], r[2]]) }
  ], { label: "左轴 融资余额 · 右轴 融券余额 · 单位 亿元" });
}

export function futuresPage(data, state) {
  const rows = Object.entries(data.config.futures).map(([code, name]) => ({ code, name, ...data.futures?.[code] }));
  const detail = rows.find(r => r.code === state.future);
  const title = detail ? detail.code + " " + detail.name : "";
  const headings = ["品种", "交易日", "空头持仓（手）", "空头增减（手）", "多头持仓（手）", "多头增减（手）"];
  return header("期货持仓", "查看中金所公开的股指与国债期货持仓排名。") +
    panel("股指与国债期货", "按合约分别汇总多头和空头公开前 20 名。选择品种查看下方合约明细。", table(headings,
      rows.map(r => {
        const [long, dl, short, ds] = r.totals || [];
        return [button("future", r.code, escape(r.code + " " + r.name), r.code === detail?.code), r.date || "—",
          value(short, 0), colored(ds, 0), value(long, 0), colored(dl, 0)];
      }))) +
    (detail ? panel(title + " 合约明细", "持仓增减采用交易所公布的较上一交易日变动。", table(
      ["合约", ...headings.slice(2)],
      Object.entries(detail.contracts || {}).map(([contract, [long, dl, short, ds]]) =>
        [escape(contract), value(short, 0), colored(ds, 0), value(long, 0), colored(dl, 0)]))) : "") +
    note("统计范围为公开排名内的会员持仓，合计为各合约上榜会员的持仓加总。");
}

const goldPeriods = [["intraday", "分时"], ["daily", "日线"], ["weekly", "周线"], ["monthly", "月线"], ["annual", "年线"]];
const goldUnit = currency => currency === "cny" ? "元/克" : "美元/金衡盎司";
const cnTime = t => new Date(t).toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
function week(d) {
  const dt = new Date(d + "T00:00:00Z");
  dt.setUTCDate(dt.getUTCDate() - (dt.getUTCDay() + 6) % 7);
  return dt.toISOString().slice(0, 10);
}
function goldData(data, state) {
  const spot = data.gold?.spot || {};
  const source = data.gold?.intraday?.points || [];
  const latestSample = source.at(-1);
  const currentDate = latestSample ? cnTime(latestSample.t * 1000).slice(0, 10) : null;
  const rate = state.currency === "cny" ? (spot.fx_rate > 0 ? spot.fx_rate / 31.1034768 : null) : 1;
  const convert = x => Number.isFinite(x) && rate != null ? x * rate : null;
  const points = source.filter(p => cnTime(p.t * 1000).slice(0, 10) === currentDate)
    .map(p => [cnTime(p.t * 1000).slice(11, 16), convert(p.p)]);
  return { spot, convert, currentDate, points };
}
export function goldPage(data, state) {
  const { spot, points, currentDate } = goldData(data, state);
  const current = state.currency === "cny" ? spot.xau?.price : spot.spot_usd_oz;
  const values = points.map(r => r[1]).filter(Number.isFinite);
  return header("黄金走势", "查看 XAUS 现货黄金参考价、分时走势与历史价格。", spot.updated_at ? "报价时间 " + cnTime(spot.updated_at) : null) +
    cards([
      ["现货参考价", value(current), goldUnit(state.currency), "XAUS 报价", true],
      ["当日采样涨跌", colored(pct(values.at(-1), values[0]), 2, true), "", currentDate ? currentDate + " 首末采样相比" : "暂无当日采样"],
      ["当日采样最高 / 最低", values.length ? value(Math.max(...values), 1) + " / " + value(Math.min(...values), 1) : "—", "", goldUnit(state.currency)],
      ["美元兑人民币", value(spot.fx_rate, 4), "", "XAUS 当前汇率"]
    ]) +
    panel("黄金价格走势", state.goldPeriod === "intraday" ? "分时按北京时间显示最近一个有采样的日期。" : "竖线连接最高价和最低价，短横线标出收盘价。", '<div class="tool-row">' +
      control("goldPeriod", state.goldPeriod, goldPeriods, "报价周期") + "</div>" + plot("gold-chart") +
      (state.currency === "cny" ? note("图表以当前汇率折算人民币价格。") : ""),
      control("currency", state.currency, [["cny", "元/克"], ["usd", "美元/金衡盎司"]], "报价单位"), "tall");
}
export function goldCharts(data, state) {
  const { points, convert } = goldData(data, state);
  if (state.goldPeriod === "intraday") return chart($("gold-chart"), [{ name: "现货采样", area: true, points }], {
    digits: state.currency === "cny" ? 2 : 0, label: goldUnit(state.currency)
  });
  const raw = data.gold?.history?.points || [];
  const period = { daily: d => d, weekly: week, monthly: monthOf, annual: yearOf }[state.goldPeriod];
  const chunks = new Map();
  raw.forEach(p => {
    const key = period(p.d);
    const row = chunks.get(key);
    if (!row) chunks.set(key, [key, p.c, p.h, p.l]);
    else {
      row[1] = p.c;
      row[2] = Math.max(row[2], p.h);
      row[3] = Math.min(row[3], p.l);
    }
  });
  chart($("gold-chart"), [{ name: "最高 · 最低 · 收盘", type: "range", points: [...chunks.values()].slice(-100)
    .map(([key, ...prices]) => [key, ...prices.map(convert)]),
    format: (close, [, , high, low]) => "高 " + value(high) + " · 低 " + value(low) + " · 收 " + value(close) }],
  { label: goldUnit(state.currency) });
}
