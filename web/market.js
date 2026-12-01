import { chart } from "./chart.js";
import { marketVolume, pairedTurnover, pct, percent, priceBias, tail } from "./model.js";
import { $, button, cards, colored, control, empty, escape, header, note, panel, pill, plot, select, table, value } from "./ui.js";

const ranges = [[22, "1个月"], [66, "3个月"], [130, "6个月"], [250, "1年"], [750, "3年"], [0, "全部"]];
const cleanTime = points => points.filter(p => p[0] <= "15:00");

export function marketPage(data, model, state) {
  const vol = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  const selected = vol?.selected;
  const last = selected || vol?.points.at(-1);
  const bj = data.volume?.beijing;
  const turnoverDate = data.quotes?.sh000001?.date || vol?.date;
  const fund = data.config.universe.find(f => f.code === state.turnover);
  const tracks = [[ "all", "热门宽基合计（10只）" ], ...data.config.popular.map(code =>
    [code, data.config.universe.find(f => f.code === code)?.name || code])];
  const turn = pairedTurnover(data.minutes || {}, fund ? [fund.code] : data.config.popular, turnoverDate);
  const now = cleanTime(turn.current).at(-1);
  const prev = turn.prior.find(p => p[0] === now?.[0]);
  const row = (name, amount, unit, info) => [name, amount, unit, info];
  return header("市场量能", "同刻比较市场与重点宽基的成交强度，并查看 60 日价格乖离。", vol ? vol.date : null) +
    panel("市场成交与量能", (selected ? "沪深京全量" : vol?.scope || "等待市场来源") + " · 按行情时点对齐", (vol ? cards([
      row("累计成交", value(last?.value, 0), "亿元", last?.time || ""),
      row(selected?.method === "收盘实值" ? "收盘实值" : "预测全天", value(last?.forecast, 0), "亿元",
        selected?.method || "五日成交进度均值"),
      row("较昨同刻", colored(pct(last?.value, last?.previous), 1, true), "", last?.previous == null ? "缺同口径历史" : last.time),
      row("北交所全部上市股票", value(bj?.amount), "亿元", bj ? bj.stocks + " 只 · " + bj.date + " " + bj.time : "等待可核验快照")
    ]) : "") + plot("volume-chart") +
      note("北京全量来自逐只股票成交额。只有三地同一分钟有数据才合成全量。北京历史全量未满五日时，北证50只用于估计北京成交进度。") +
      (bj ? note("最近北交所快照来源为 " + bj.source + "，过滤 " + bj.excluded + " 条旧代码、非股票或未上市记录。") : ""),
      vol ? pill("成交进度基准 " + vol.matches + "/5 日") : "") +
    panel("热门宽基 ETF 实时成交走势", "今日与上一有效交易日同一分钟。先配对基金，再汇总累计成交额。",
      '<div class="tool-row">' + select("turnover", state.turnover, tracks, "观察对象") + "</div>" +
      (now ? cards([
        row("当前", value(now[1]), "亿元", now[0]),
        row("前一交易日同刻", value(prev?.[1]), "亿元", turn.previousDate || "—"),
        row("较昨同刻", colored(pct(now[1], prev?.[1]), 1, true), "", now[0]),
        row("覆盖", turn.matched + "/" + (fund ? 1 : data.config.popular.length), "只", "两日都有分时数据")
      ]) : "") + plot("turnover-chart")) +
    panel("60 日乖离率", "未复权收盘价与最近 60 个交易日均价比较。图例可切换曲线。",
      plot("bias-chart") + note("微盘使用东方财富概念板块 BK1158。各条曲线的更新时间可从最后的数据点读取。"),
      control("biasRange", state.biasRange, ranges));
}

export function marketCharts(data, model, state) {
  const vol = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  if (vol) chart($("volume-chart"), [
    { name: vol.scope + "预计全天", area: true, points: vol.points.map(p => [p.time, p.forecast]) },
    { name: vol.scope + "累计", points: vol.points.map(p => [p.time, p.value]) },
    { name: vol.scope + "昨同刻", dash: true, points: vol.points.map(p => [p.time, p.previous]) },
    { name: "沪深京全量累计", color: "#b55831", points: vol.full.map(p => [p.time, p.value]) }
  ], { label: "亿元", nonNegative: true });
  else chart($("volume-chart"), []);
  const date = data.quotes?.sh000001?.date || vol?.date;
  const turn = pairedTurnover(data.minutes || {}, state.turnover === "all" ? data.config.popular : [state.turnover], date);
  chart($("turnover-chart"), [
    { name: "当前交易日", area: true, points: cleanTime(turn.current) },
    { name: "上一交易日", dash: true, points: cleanTime(turn.prior) }
  ], { label: "累计成交额 / 亿元", nonNegative: true });
  if (!model) return chart($("bias-chart"), []);
  const sources = ["上证指数", "中证全指", "中证2000", "微盘股概念", "创业板指", "科创50", "沪深300", "中证1000"];
  const now = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
  const closed = now.slice(11, 16) >= "15:00";
  const present = name => (model.index[name] || []).filter(r => closed || r[0] < now.slice(0, 10));
  const missing = sources.filter(name => present(name).length < 60);
  chart($("bias-chart"), sources.map(name => ({ name, points: tail(priceBias(present(name)), Number(state.biasRange)) })),
    { zero: true, digits: 1, label: "偏离均价 / %" + (missing.length ? " · 暂缺 " + missing.join("、") : "") });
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
  return header("融资融券", "观察余额、近期增减和负债投资者户数。", last ? "披露日 " + last[0] : null) +
    cards([
      ["融资余额", value(last?.[1]), "亿元", "上一交易日 " + (previous ? previous[0] : "—")],
      ["融券余额", value(last?.[2]), "亿元", "余额按交易日披露"],
      ["融资余额 20 日变化", colored(pct(last?.[1], month?.[1]), 2, true), "", "上一日 " + percent(pct(last?.[1], previous?.[1]))],
      ["融券余额 20 日变化", colored(pct(last?.[2], month?.[2]), 2, true), "", "余额变化率"]
    ]) +
    marginBrief(data.marginMarkets) +
    panel("融资融券 20 日变化", "分别与 20 个交易日前的余额比较。", plot("margin-change"),
      control("marginRange", state.marginRange, ranges)) +
    panel("最近一年每日余额", "融资和融券各用独立纵轴。", plot("margin-balance")) +
    panel("融资余额年度统计", "年末使用最后一个有数据的交易日。点击年份钻取月度明细。", table(
      ["年份", "统计日期", "年末融资额 / 亿", "较上年末", "负债户数 / 万", "人均负债 / 万", "年内峰值", "年内低点"],
      allYears.map(r => [button("marginYear", r.period, r.period), r.last[0], value(r.last[1]),
        colored(pct(r.last[1], r.prev?.[1]), 2, true), value(r.last[3] == null ? null : r.last[3] / 10000), value(debt(r.last)),
        r.max[0] + " · " + value(r.max[1], 0), r.min[0] + " · " + value(r.min[1], 0)]))) +
    panel((year?.period || "") + " 月度融资余额", "选择月份查看逐日余额和变化。", table(
      ["月份", "统计日期", "月末余额 / 亿元", "较上月末 / 亿元", "变化率", "负债户数 / 万", "人均负债 / 万"],
      allMonths.map(r => [button("marginMonth", r.period, r.period), r.last[0], value(r.last[1]),
        colored(r.prev ? r.last[1] - r.prev[1] : null), colored(pct(r.last[1], r.prev?.[1]), 2, true),
        value(r.last[3] == null ? null : r.last[3] / 10000), value(debt(r.last))]))) +
    (selected ? panel(selected.period + " 每日余额", "跨月比较也使用上一有数据的交易日。", table(
      ["日期", "融资余额 / 亿元", "较上一交易日", "变化率", "负债户数 / 万", "人均负债 / 万"],
      [...selected.entries].reverse().map(r => {
        const prev = rows[rows.indexOf(r) - 1];
        return [r[0], value(r[1]), colored(prev ? r[1] - prev[1] : null), colored(pct(r[1], prev?.[1]), 2, true),
          value(r[3] == null ? null : r[3] / 10000), value(debt(r))];
      }))) : "") +
    note("数据来自东方财富融资融券账户统计。人均负债由融资余额除以有融资融券负债的投资者户数。");
}

function marginBrief(records = {}) {
  const entries = Object.entries(records).sort(([a], [b]) => a.localeCompare(b));
  const [date, rows] = entries.filter(([, row]) => row.sh && row.sz).at(-1) || [];
  const [priorDate, prior] = entries[entries.findIndex(([d]) => d === date) - 1] || [];
  const total = row => row?.sh && row?.sz ? row.sh.map((amount, i) => amount + row.sz[i]) : null;
  const display = (label, current, past) => [label, value(current?.[0]),
    colored(current && past ? current[0] - past[0] : null), value(current?.[1]),
    colored(current && past ? current[1] - past[1] : null)];
  return panel("沪深两市披露简报", date ? "披露日 " + date + (priorDate ? " · 较 " + priorDate : "") : "等待两市同日数据",
    (rows ? table(["市场", "融资余额 / 亿", "较上一披露日 / 亿", "融券余额 / 亿", "较上一披露日 / 亿"], [
      display("上交所", rows.sh, prior?.sh), display("深交所", rows.sz, prior?.sz),
      display("沪深合计", total(rows), total(prior))
    ]) : empty("尚未取得两市同一披露日的汇总记录")) +
    '<p class="note">按 <a href="https://www.sse.com.cn/market/othersdata/margin/sum/">上交所</a> 和 ' +
    '<a href="https://www.szse.cn/disclosure/margin/margin/index.html">深交所</a> 各自披露合成。</p>');
}

export function marginCharts(data, state) {
  const rows = data.margin || [];
  const relative = (index, name) => ({ name, points: tail(rows.slice(20).map((r, i) => [r[0], pct(r[index], rows[i][index])]),
    Number(state.marginRange)) });
  chart($("margin-change"), [relative(1, "融资余额"), relative(2, "融券余额")], { zero: true, digits: 1, label: "%" });
  chart($("margin-balance"), [
    { name: "融资余额", area: true, points: rows.slice(-250).map(r => [r[0], r[1]]) },
    { name: "融券余额", right: true, points: rows.slice(-250).map(r => [r[0], r[2]]) }
  ], { label: "左右轴各自独立 · 亿元" });
}

export function futuresPage(data, state) {
  const rows = Object.entries(data.config.futures).map(([code, name]) => ({ code, name, ...data.futures?.[code] }));
  const detail = rows.find(r => r.code === state.future);
  const title = detail ? detail.code + " " + detail.name : "";
  const headings = ["品种", "交易日", "空头 / 手", "空头变动", "多头 / 手", "多头变动"];
  return header("期货持仓", "中金所会员成交持仓排名。分别汇总各合约公开的前 20 名多头和空头。") +
    panel("股指与国债期货", "选择一个品种展开合约。以交易所披露日期为准。", table(headings,
      rows.map(r => {
        const [long, dl, short, ds] = r.totals || [];
        return [button("future", r.code, escape(r.code + " " + r.name)), r.date || "—",
          value(short, 0), colored(ds, 0), value(long, 0), colored(dl, 0)];
      }))) +
    (detail ? panel(title + " 合约明细", "增减使用交易所 CSV 的上日对比字段。", table(
      ["合约", ...headings.slice(2)],
      Object.entries(detail.contracts || {}).map(([contract, [long, dl, short, ds]]) =>
        [escape(contract), value(short, 0), colored(ds, 0), value(long, 0), colored(dl, 0)]))) : "") +
    note("多空两列各自按排名汇总。合计覆盖公开排名中的会员，不能用于推断全市场净头寸或识别交易主体。");
}

const goldPeriods = [["intraday", "分时"], ["daily", "日线"], ["weekly", "周线"], ["monthly", "月线"], ["annual", "年线"]];
const goldUnit = currency => currency === "cny" ? "元 / 克" : "美元 / 盎司";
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
  return header("黄金走势", "XAUS 国际黄金参考价和采样走势。", spot.updated_at ? cnTime(spot.updated_at) : null) +
    cards([
      ["现货参考价", value(current), goldUnit(state.currency), "XAUS"],
      ["当天采样涨跌", colored(pct(values.at(-1), values[0]), 2, true), "", currentDate || "北京时间"],
      ["当天采样高 / 低", values.length ? value(Math.max(...values), 1) + " / " + value(Math.min(...values), 1) : "—", "", goldUnit(state.currency)],
      ["美元兑人民币", value(spot.fx_rate, 4), "", "XAUS 当前换算汇率"]
    ]) +
    panel("黄金价格走势", "历史价格以当前汇率折算人民币。分时以北京时间筛选首个有效采样。", '<div class="tool-row">' +
      control("goldPeriod", state.goldPeriod, goldPeriods) + "</div>" + plot("gold-chart") +
      note("历史区间图按源数据展示最高、最低和收盘。短横线为收盘价，开盘字段留空。"),
      control("currency", state.currency, [["cny", "人民币 / 克"], ["usd", "美元 / 盎司"]]), "tall");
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
