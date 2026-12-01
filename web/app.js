import { chart, clearCharts } from "./chart.js";
import { auditCharts, auditPage, exportAudit } from "./audit.js";
import { completeMinuteDays, intradayMetrics, liveRows, marketVolume, mean, percent, ratio, shareModel, signed, sum, symbol } from "./model.js";
import { flowPage, shareCharts, sharesPage } from "./shares.js";
import { futuresPage, goldCharts, goldPage, marginCharts, marginPage, marketCharts, marketPage } from "./market.js";
import { $, cards, colored, drawTinyCharts, empty, escape, fundName, header, holdingCell, mult, note, panel, pill, plot, sort, sortable, table, value } from "./ui.js";

const pages = [
  ["overview", "市场总览", "◫"], ["shares", "份额趋势", "▥"], ["flow", "资金动向", "⇄"],
  ["live", "分时监控", "⊙"], ["market", "市场量能", "⌁"], ["margin", "融资融券", "◈"],
  ["futures", "期货持仓", "≋"], ["gold", "黄金走势", "◇"], ["audit", "数据核验", "✓"], ["methods", "数据口径", "ⓘ"]
];
const data = { errors: new Set(), snapshotMode: document.querySelector('meta[name="wwd-data-mode"]')?.content === "pages" };
const pending = new Map();
const state = {
  shareRange: 66, months: 12, shareDate: "", shareGroup: "沪深300", shareMode: "price",
  turnover: "all", biasRange: 250, marginRange: 250, future: "IF", currency: "cny", goldPeriod: "intraday",
  query: "", flowGroups: { key: "month", asc: false }, flowFunds: { key: "month", asc: false },
  liveOrder: { key: "amount", asc: false }, monitorOrder: { key: "same", asc: false }, replay: null
};
const route = () => pages.some(([key]) => "#" + key === location.hash) ? location.hash.slice(1) : "overview";
const intervals = { quotes: 20, historical: 900, intraday: 55, monitor: 15, volume: 30, margin: 900, marginMarkets: 900, futures: 900, gold: 65 };
const paths = { quotes: "quotes", historical: "historical", intraday: "intraday", monitor: "monitor", margin: "margin",
  marginMarkets: "margin-markets", futures: "futures", gold: "gold", volume: "volume", config: "config" };
let model;
let timer;
const lastRequest = {};
let manifestRequest;
let lastManifestCheck = 0;
let manifestError = false;
let manualRefresh = false;
let deferredRender = false;
const dateTime = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
const formatChina = timestamp => new Date(timestamp).toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
const datasetRevision = name => data.manifest?.revisions?.[paths[name]] || data.manifest?.generatedAt;

function status() {
  const q = data.quotes?.sh000001;
  const statusEl = $("status");
  const quoteEl = $("quote-time");
  const quote = q ? (q.date || "") + " " + (q.time || "") : "";
  let message, quoteLabel;
  let warning = data.errors.has("quotes");
  if (data.snapshotMode) {
    const published = data.manifest?.generatedAt;
    const stamp = published && formatChina(published).slice(0, 16);
    warning ||= manifestError;
    message = manifestError ? (stamp ? "更新检查失败 · 上次快照 " + stamp : "快照暂不可用")
      : stamp ? "快照生成 " + stamp : "正在加载快照…";
    quoteLabel = quote ? (data.errors.has("quotes") ? "上次行情 " : "行情时间 ") + quote
      : data.errors.has("quotes") ? "行情暂不可用" : "";
  } else {
    const now = dateTime();
    const time = now.slice(11, 19);
    const regular = (time >= "09:30:00" && time <= "11:30:00") || (time >= "13:00:00" && time < "15:00:00");
    const gap = q && (Date.parse(now.replace(" ", "T") + "+08:00") - Date.parse(q.date + "T" + q.time + "+08:00")) / 1000;
    const delayed = regular && q?.date === now.slice(0, 10) && gap > 120;
    warning ||= delayed;
    message = data.errors.has("quotes") ? "行情获取失败" : delayed ? "行情可能延迟"
      : quote ? "行情时间 " + quote : "正在加载行情…";
    quoteLabel = warning && quote ? "上次行情 " + quote : "";
  }
  if (manualRefresh) message = "正在刷新…";
  statusEl.dataset.tone = manualRefresh || (!q && !warning) ? "loading" : warning ? "warn" : "ok";
  if (statusEl.textContent !== message) statusEl.textContent = message;
  if (quoteEl.textContent !== quoteLabel) quoteEl.textContent = quoteLabel;
  quoteEl.hidden = !quoteLabel;
}

function drawNav() {
  const active = route();
  const nav = $("nav");
  if (nav.dataset.active === active) return;
  nav.dataset.active = active;
  nav.innerHTML = pages.map(([key, title, icon], i) => (
    i === 0 ? '<div class="nav-label">市场研究</div>' : i === 8 ? '<div class="nav-label">数据说明</div>' : "") +
    '<a class="nav-link" href="#' + key + '"' + (key === active ? ' aria-current="page"' : "") +
    '><span class="nav-icon" aria-hidden="true">' + icon + "</span>" + title + "</a>").join("");
  if (nav.scrollWidth > nav.clientWidth) {
    const chosen = nav.querySelector('[aria-current="page"]');
    chosen.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function replaySeries(rows, date) {
  const refs = rows.map(row => data.minutes?.[symbol(row.code)]?.[date]).filter(series => series?.length);
  if (!refs.length) return [];
  const lookup = refs.map(series => {
    let net = 0;
    return new Map(series.filter(p => p[0] <= "15:00").map((p, i, all) => {
      if (i && Number.isFinite(p[1]) && Number.isFinite(all[i - 1][1]))
        net += Math.sign(p[1] - all[i - 1][1]) * Math.max(0, p[2] - all[i - 1][2]);
      return [p[0], [net, p[2]]];
    }));
  });
  const times = [...new Set(lookup.flatMap(map => [...map.keys()]))].sort();
  return times.map(time => {
    const matches = lookup.map(m => m.get(time)).filter(Boolean);
    if (matches.length !== refs.length) return null;
    return { time, net: sum(matches.map(p => p[0])), amount: sum(matches.map(p => p[1])), matched: matches.length };
  }).filter(Boolean);
}

function overviewData() {
  const rows = liveRows(data.config, data.quotes || {}, model);
  const date = data.quotes?.sh000001?.date;
  const size = rows.filter(r => r.core).length;
  const basket = date ? rows.filter(r => r.core && r.date === date) : [];
  const withDirection = basket.filter(r => r.net != null);
  const amount = sum(basket.map(r => r.amount));
  const directionAmount = sum(withDirection.map(r => r.amount));
  const buy = sum(withDirection.map(r => r.buy));
  const sell = sum(withDirection.map(r => r.amount - r.buy));
  const net = buy == null || sell == null ? null : buy - sell;
  const weighted = basket.filter(r => r.cap > 0 && r.change != null);
  const capMove = ratio(sum(weighted.map(r => r.cap * r.change)), sum(weighted.map(r => r.cap)));
  const times = replaySeries(basket, date);
  const withBaseline = basket.filter(f => f.baseline > 0 && f.amount != null);
  const baseline = sum(withBaseline.map(f => f.baseline));
  const baseAmount = sum(withBaseline.map(f => f.amount));
  const progress = withBaseline.map(r => {
    const series = data.minutes?.[symbol(r.code)];
    const clock = series?.[date]?.filter(point => point[0] <= "15:00").at(-1)?.[0];
    const days = completeMinuteDays(series, date);
    const rates = days.map(d => ratio(series[d].find(p => p[0] === clock)?.[2],
      series[d].find(p => p[0] === "15:00")?.[2]));
    return rates.length === 4 && rates.every(Number.isFinite) ? mean(rates) : null;
  });
  const completeProgress = progress.length && progress.every(Number.isFinite);
  const expected = completeProgress ? sum(withBaseline.map((r, i) => r.baseline * progress[i])) : null;
  const market = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  return { size, basket, net, amount, buy, sell, directionAmount, capMove, times, baseline, baseAmount, expected, market };
}

function signalLabel(rate) {
  if (rate == null) return "暂无方向数据";
  if (Math.abs(rate) <= 3) return "买卖大致均衡";
  const side = rate > 0 ? "买入" : "卖出";
  return (Math.abs(rate) >= 12 ? "明显偏向" : "偏向") + side;
}

function signalSummary(facts) {
  const f = ratio(facts.buy, facts.directionAmount);
  const rate = ratio(facts.net, facts.directionAmount);
  const percentNet = rate == null ? null : rate * 100;
  return '<div class="signal-head"><strong>' + signalLabel(percentNet) + '</strong><div><small>净额占比</small><b>' +
    colored(percentNet, 2, true) + '</b></div></div><div class="signal-bar" aria-hidden="true">' +
    (f == null ? "" : '<div class="signal-buy" style="width:' + f * 100 + '%"></div><div class="signal-sell" style="width:' +
      (1 - f) * 100 + '%"></div>') + '</div><div class="legend-row"><span class="up">主动买入 ' + value(facts.buy, 2, " 亿元") +
    '</span><span class="down">主动卖出 ' + value(facts.sell, 2, " 亿元") + '</span></div><div class="divider"></div>' +
    '<div class="metric-row"><span>上证指数</span><b>' + value(data.quotes?.sh000001?.price) + " " +
    colored(data.quotes?.sh000001?.change, 2, true) + '</b></div><div class="metric-row"><span>核心 ETF 加权涨跌</span><b>' +
    colored(facts.capMove, 2, true) + '</b></div><div class="metric-row"><span>同刻成交额倍数</span><b>' +
    mult(ratio(facts.baseAmount, facts.expected)) + '</b></div><div class="metric-row"><span>方向估算覆盖</span><b>' +
    facts.basket.filter(r => r.net != null).length + '/' + facts.size + ' 只</b></div>' +
    '<details><summary>查看计算口径</summary>净额占比在 ±3% 内视为大致均衡，绝对值达到 12% 视为明显偏向。' +
    '方向按内外盘成交量占比估算。核心 ETF 涨跌按基金规模加权。' +
    '同刻基线由前 20 个交易日的日均成交额和前 4 个交易日的同刻成交进度折算。</details>';
}

function replaySummary(facts) {
  const i = state.replay;
  const last = i == null || i >= facts.times.length;
  const t = facts.times[i];
  if (!last && t) {
    const netRate = ratio(t.net, t.amount);
    const index = data.minutes?.sh000001?.[data.quotes?.sh000001?.date]?.find(p => p[0] === t.time)?.[1];
    const indexChange = ratio(index, data.quotes?.sh000001?.prev);
    return t.time + " · 按分钟价格方向估算净额 " + signed(t.net) + " 亿元" + (netRate == null ? "" : " · 占比 " + percent(netRate * 100)) +
      " · 覆盖 " + t.matched + "/" + facts.size + " 只" + (indexChange == null ? "" : " · 上证指数 " + percent((indexChange - 1) * 100));
  }
  return facts.net == null ? "暂无内外盘数据。" : "最新净额 " + signed(facts.net) + " 亿元，按内外盘比例估算。";
}

function overview() {
  const q = data.quotes?.sh000001;
  const facts = overviewData();
  const full = facts.market?.selected;
  const f = full || facts.market?.points.at(-1);
  const closed = f?.time === "15:00";
  const scope = full ? "沪深京" : facts.market?.scope;
  const day = model?.latest;
  const base = ratio(facts.baseAmount, facts.baseline);
  const displayed = [...facts.basket].filter(r => r.amount != null).sort((a, b) => b.amount - a.amount).slice(0, 6);
  const replayTime = facts.times[state.replay]?.time || "最新";
  const controls = '<a href="#live" class="text-button">查看全部行情 <span aria-hidden="true">→</span></a>';
  return header("市场总览", "查看核心宽基 ETF 的成交、涨跌与盘后申赎。", q?.date ? "行情日 " + q.date : null) +
    cards([
      ["核心 ETF 成交额", value(facts.amount), "亿元", "覆盖 " + facts.basket.length + "/" + facts.size + " 只" + (base == null ? "" : " · 前 20 日日均 " + mult(base)), true],
      ["主动买卖净额（估算）", colored(facts.net), "亿元", "按内外盘成交量占比估算"],
      ["净申赎额（估算）", colored(day?.amount), "亿元", day ? "份额日 " + day.date + " · 按当日收盘价估算" : "暂无可比的份额数据"],
      [closed ? scope + "全天成交额" : "市场全天成交额预测", value(closed ? f?.value : f?.forecast, 0), "亿元",
        f ? facts.market.date + " " + f.time + " · " + (closed ? "收盘实值" : scope) : "暂无市场成交数据"]
    ]) +
    '<div class="split">' + panel("核心 ETF 成交进度", "比较两个交易日同一分钟的累计成交额。", plot("home-intraday") +
      (facts.times.length ? '<div class="replay-box"><div class="replay"><label for="replay">盘中回放</label><input type="range" min="0" max="' + facts.times.length +
        '" value="' + (state.replay ?? facts.times.length) + '" id="replay" aria-valuetext="' + escape(replayTime) + '">' +
        '<output id="replay-clock" aria-hidden="true">' + escape(replayTime) + '</output></div>' +
        '<p class="note" id="replay-summary">' + escape(replaySummary(facts)) + "</p></div>" : ""), pill("亿元")) +
    panel("主动买卖方向", "按最新行情的内外盘比例估算。", signalSummary(facts)) + "</div>" +
    panel("成交额前 6 只 ETF", "份额旁标注各基金的最近披露日期。", table(
      ["基金", "最新价（元）", "涨跌幅", "成交额（亿元）", "较前 20 日日均", "主动买卖净额（亿元）", "最新份额（亿份）"],
      displayed.map(r => [fundName(r), value(r.price, 3), colored(r.change, 2, true), value(r.amount), mult(r.multiple),
        colored(r.net), value(r.shares) + (r.shareDate ? '<span class="code">' + r.shareDate.slice(5) + "</span>" : "")])), controls) +
    panel("近期份额变化", "最近 35 个可完整估算申赎的交易日。", plot("home-shares"), '<a class="text-button" href="#shares">查看份额趋势 <span aria-hidden="true">→</span></a>');
}

function overviewCharts() {
  const day = data.quotes?.sh000001?.date;
  const facts = overviewData();
  const prior = data.config.universe.filter(r => r.core).map(r => data.minutes?.[symbol(r.code)])
    .filter(r => r?.[day]?.length && completeMinuteDays(r, day).length);
  const previousDate = prior.map(r => completeMinuteDays(r, day).at(-1)).sort().at(-1);
  const paired = prior.filter(r => r[previousDate]);
  const sumCurve = date => {
    if (!paired.length) return [];
    const grids = paired.map(r => new Map(r[date].filter(p => p[0] <= "15:00").map(p => [p[0], p[2]])));
    return [...grids[0]].filter(([time]) => grids.every(r => r.has(time)))
      .map(([time]) => [time, sum(grids.map(r => r.get(time)))]);
  };
  chart($("home-intraday"), [
    { name: (day || "行情日") + " · " + paired.length + "/" + facts.size + " 只", points: sumCurve(day), area: true, color: "#087968" },
    { name: previousDate || "上一交易日", points: sumCurve(previousDate), dash: true, color: "#647784" }
  ], { nonNegative: true, select: time => {
    const i = facts.times.findIndex(r => r.time === time);
    if (i >= 0) updateReplay(i, facts);
  } });
  chart($("home-shares"), [{ name: "核心 ETF 份额净变化", type: "bar", signed: true,
    points: model?.fullFlows.slice(-35).map(r => [r.date, r.delta]) || [] }], { label: "亿份" });
}

function updateReplay(i, facts) {
  state.replay = i >= facts.times.length ? null : i;
  const time = facts.times[state.replay]?.time || "最新";
  if ($("replay")) {
    $("replay").value = i;
    $("replay").setAttribute("aria-valuetext", time);
  }
  if ($("replay-clock")) $("replay-clock").textContent = time;
  if ($("replay-summary")) $("replay-summary").textContent = replaySummary(facts);
}

const quoteFields = {
  name: r => r.name, cap: r => r.cap, price: r => r.price, amount: r => r.amount, net: r => r.net,
  multiple: r => r.multiple, change: r => r.change, shares: r => r.shares, holding: r => r.huijin,
  same: r => r.metrics?.same, peak: r => r.metrics?.strongest?.value, clock: r => r.time
};
const quoteColumns = [["name", "基金"], ["price", "最新价（元）"], ["change", "涨跌幅"], ["cap", "规模（亿元）"], ["amount", "成交额（亿元）"],
  ["multiple", "较前 20 日日均"], ["net", "主动买卖净额（亿元）"], ["shares", "披露份额（亿份）"], ["holding", "汇金持有份额（亿份）"]];

function watchlist() {
  const rows = liveRows(data.config, data.quotes || {}, model);
  const query = state.query.trim().toLowerCase();
  const tracked = rows.filter(r => r.core || r.code === "159339");
  const shown = sort(tracked.filter(r => [r.code, r.name, r.group].some(text => text.toLowerCase().includes(query))), state.liveOrder, quoteFields);
  const columns = sortable("liveOrder", quoteColumns, state.liveOrder);
  const view = shown.length ? table([columns[0], "跟踪指数", ...columns.slice(1), "较上一日全天（亿元）", "近 30 日成交额", "行情时间"],
    shown.map(r => [fundName(r), escape(r.group), value(r.price, 3), colored(r.change, 2, true), value(r.cap), value(r.amount),
      mult(r.multiple), colored(r.net), value(r.shares) + (r.shareDate ? '<span class="code">' + r.shareDate.slice(5) + "</span>" : ""),
      r.core ? holdingCell(r) : "—", colored(r.amount != null && r.previous != null ? r.amount - r.previous : null),
      '<canvas class="tiny-chart" width="68" height="23" data-spark="' + r.code + '" aria-label="近30日成交额柱状图"></canvas>',
      escape(r.time || "—")]), "tall-table") : empty("没有找到匹配的基金。试试其他名称、代码或指数。");
  return { view, rows, count: "显示 " + shown.length + " / " + tracked.length + " 只基金" };
}

function livePage() {
  const q = data.quotes?.sh000001;
  const { rows, view, count } = watchlist();
  const eligible = rows.filter(r => data.config.monitor.includes(r.code)).map(r => ({
    ...r, metrics: intradayMetrics(data.minutes?.[symbol(r.code)], r.date || q?.date)
  }));
  const heads = sortable("monitorOrder", [["name", "基金"], ["price", "最新价（元）"], ["change", "涨跌幅"],
    ["amount", "当日累计"], ["same", "同刻倍数"], ["peak", "15 分钟峰值"], ["clock", "行情时间"]], state.monitorOrder);
  return header("分时监控", "比较重点 ETF 的盘中放量，按基金查询行情和份额。", q?.date ? "行情日 " + q.date : null) +
    panel("ETF 分时放量", "与前 4 个完整交易日的同一时段比较。成交额单位为亿元。", table(
      [...heads.slice(0, 4), "前一日全天", "前 4 日日均", ...heads.slice(4, 6), "最长连续放量", heads[6], "基准覆盖"],
      sort(eligible, state.monitorOrder, quoteFields).map(r => [fundName(r), value(r.price, 3), colored(r.change, 2, true),
        value(r.amount), value(r.metrics.previous), value(r.metrics.average), mult(r.metrics.same),
        r.metrics.strongest ? mult(r.metrics.strongest.value) + '<span class="code">' + r.metrics.strongest.time + "</span>" : "—",
        r.metrics.strongest ? r.metrics.longest + " 分钟" : "—", escape(r.time || "—"),
        r.metrics.days == null ? "暂无分时" : r.metrics.days + "/4 日"])) +
      note("连续放量指 15 分钟滚动成交额持续达到历史同一时段均值的 2 倍。午休前后分别计算。"),
      '<button class="text-button" type="button" data-action="watchSearch">搜索基金 <span aria-hidden="true">↓</span></button>') +
    panel("重点 ETF 行情与份额", "选择带箭头的表头可排序。主动买卖净额按内外盘成交量占比估算。",
      '<div class="tool-row watch-tools"><label for="watch-search">搜索基金</label><input id="watch-search" type="search" class="search" placeholder="名称、代码或指数" value="' +
      escape(state.query) + '"><span id="watch-count" class="count" role="status">' + count + '</span></div><div id="watch-results">' + view + "</div>" +
      note("历史成交额缺失时按收盘价乘成交量估算。汇金份额来自 2025 年报前十大持有人表。"),
      data.snapshotMode ? "" : pill("每 20 秒检查"));
}

function liveCharts() {
  const rows = liveRows(data.config, data.quotes || {}, model);
  drawTinyCharts($("content"), new Map(rows.map(r => [r.code, r.turnoverHistory])));
}

function methods() {
  return header("数据口径", "查阅指标公式、数据来源与缺失数据的处理方式。") +
    panel("ETF 份额、成交与年报", "", '<ul class="source-list">' +
      '<li>净申赎估算取同一基金相邻交易日的份额差，乘以当日收盘价。份额数据来自 ' +
      '<a href="https://www.sse.com.cn/assortment/fund/etf/list/scale/">上交所</a> 和 <a href="https://www.szse.cn/market/fund/volume/etf/index.html">深交所</a>。</li>' +
      '<li>主动买入额按成交额乘以外盘成交量占比估算。盘中回放按分钟价格涨跌方向估算买卖净额。数据来自 <a href="https://gu.qq.com/">腾讯行情</a>。</li>' +
      '<li>2025 年报汇金持有份额来自基金年报的前十大持有人表，数据核验页可直接打开对应页码。</li></ul>') +
    panel("核对原始数据", "查看来源时间、样本覆盖和基金年报，或下载逐日复算 CSV。",
      '<a class="text-button" href="#audit">查看数据核验 <span aria-hidden="true">→</span></a>') +
    panel("市场、两融、期货与黄金", "", '<ul class="source-list"><li>60 日乖离率使用未复权收盘价。月度、年度份额取各期最后一个可用统计日。</li>' +
      '<li>北交所成交额由逐只股票合计。全量分时历史不足时，用北证 50 估计北交所成交进度。</li>' +
      '<li>融资融券账户统计来自 <a href="https://data.eastmoney.com/rzrq/zhtjday.html">东方财富</a>。沪深披露简报采用两家交易所各自的汇总数据。</li>' +
      '<li>期货持仓排名来自 <a href="http://www.cffex.com.cn/ccpm/">中金所</a>，按合约分别汇总多头和空头公开前 20 名。</li>' +
      '<li>现货黄金来自 <a href="https://xaus.com/api/">XAUS</a>。人民币历史价格按当前汇率折算，历史图显示最高、最低和收盘价。</li></ul>') +
    panel("参考项目", "", '<ul class="source-list"><li><a href="https://dog.etftrack.cc.cd/">原站公开页面</a></li>' +
      '<li><a href="https://github.com/yipeng-git/a-share-monitor">a-share-monitor</a> · MIT，ETF 日频份额与指数对照</li>' +
      '<li><a href="https://github.com/BRFG/etf-tracker">etf-tracker</a> · 宽基与细分行业看板</li>' +
      '<li><a href="https://github.com/wj624/national-team-etf-flow">national-team-etf-flow</a> · 同类指数份额流向归集</li></ul>');
}

function render({ routeChanged = false } = {}) {
  deferredRender = false;
  drawNav();
  status();
  const key = route();
  const content = $("content");
  const focused = document.activeElement;
  if (!data.config) {
    content.innerHTML = empty(data.errors.has("config") || manifestError ? "看板加载失败，请点击刷新重试。" : "正在加载数据…");
    if (routeChanged) content.focus({ preventScroll: true });
    return;
  }
  const actions = () => focused?.dataset.action ? [...content.querySelectorAll('button[data-action="' + focused.dataset.action + '"]')]
    .filter(btn => btn.dataset.value === focused.dataset.value) : [];
  const actionIndex = routeChanged ? -1 : actions().indexOf(focused);
  const focusId = content.contains(focused) ? focused.id : "";
  const wasHeading = focused?.matches(".page-head h1");
  const tableScroll = new Map([...content.querySelectorAll(".table-frame")].map(frame =>
    [frame.closest(".panel").querySelector("h2").textContent, [frame.scrollLeft, frame.scrollTop]]));
  const openDetails = [...content.querySelectorAll("details")].map(detail => detail.open);
  const views = { overview, shares: () => sharesPage(model, state), flow: () => flowPage(model, state), live: livePage,
    market: () => marketPage(data, model, state), margin: () => marginPage(data, state), futures: () => futuresPage(data, state),
    gold: () => goldPage(data, state), audit: () => auditPage(data, model, state), methods };
  clearCharts(!routeChanged);
  const hasError = [...data.errors].some(name => needs[key].includes(name));
  const error = '<p class="data-notice" role="status">部分数据更新失败。仍可查看已加载的数据，点击刷新可重试。</p>';
  const view = views[key]();
  content.innerHTML = hasError ? view.replace("</header>", "</header>" + error) : view;
  if (key === "overview") overviewCharts();
  if (key === "shares") shareCharts(model, state, date => pickShare(date));
  if (key === "market") marketCharts(data, model, state);
  if (key === "margin") marginCharts(data, state);
  if (key === "gold") goldCharts(data, state);
  if (key === "live") liveCharts();
  if (key === "audit") auditCharts(model);
  const heading = content.querySelector("h1");
  if (routeChanged || wasHeading) {
    heading?.focus({ preventScroll: true });
    if (routeChanged) return;
  }
  for (const frame of content.querySelectorAll(".table-frame")) {
    const offset = tableScroll.get(frame.closest(".panel").querySelector("h2").textContent);
    if (offset) [frame.scrollLeft, frame.scrollTop] = offset;
  }
  content.querySelectorAll("details").forEach((detail, index) => { detail.open = openDetails[index] || false; });
  const nextFocus = focusId ? $(focusId) : actions()[actionIndex];
  nextFocus?.focus({ preventScroll: true });
}

const needs = {
  overview: ["quotes", "historical", "intraday", "volume"], shares: ["historical"], flow: ["historical"],
  live: ["quotes", "historical", "monitor"], market: ["quotes", "historical", "intraday", "volume"],
  margin: ["margin", "marginMarkets"], futures: ["futures"], gold: ["gold"], methods: [],
  audit: ["quotes", "historical", "volume", "margin", "futures", "gold"]
};
function queueRender() {
  clearTimeout(timer);
  if (document.activeElement?.matches(".content input, .content select, .content canvas, .content .legend button, .content summary, .table-frame")) {
    deferredRender = true;
    status();
    return;
  }
  timer = setTimeout(render, 70);
}
function load(name, force = false, generation) {
  const key = generation ? name + "@" + generation : name;
  if (pending.has(key)) return pending.get(key);
  if (generation) {
    if (lastRequest[name] === generation && !force) return;
  } else if (!force && Date.now() - (lastRequest[name] || 0) < 1000 * intervals[name]) return;
  else lastRequest[name] = Date.now();
  const url = generation ? "./data/" + paths[name] + ".json?v=" + encodeURIComponent(generation) : "/api/" + paths[name];
  const result = fetch(url).then(async res => {
    if (!res.ok) throw new Error(String(res.status));
    const parsed = await res.json();
    if (generation && generation !== datasetRevision(name)) return;
    if (name === "quotes") data.quotes = parsed.quotes;
    else if (name === "intraday" || name === "monitor") {
      data.minutes ||= {};
      for (const [code, series] of Object.entries(parsed.minutes)) {
        if (Object.keys(series).length) data.minutes[code] = series;
      }
    }
    else data[name] = parsed;
    if (data.config && data.historical && (!model || name === "historical" || name === "config"))
      model = shareModel(data.config, data.historical);
    if (generation) lastRequest[name] = generation;
    data.errors.delete(name);
  }).catch(error => {
    data.errors.add(name);
    console.warn("数据请求失败 " + name, error);
  }).finally(() => { pending.delete(key); queueRender(); });
  pending.set(key, result);
  return result;
}
async function checkManifest(force) {
  if (manifestRequest) return manifestRequest;
  if (!force && Date.now() - lastManifestCheck < 120_000) return;
  lastManifestCheck = Date.now();
  manifestRequest = fetch("./data/manifest.json?t=" + lastManifestCheck, { cache: "no-store" })
    .then(async res => {
      if (!res.ok) throw new Error(String(res.status));
      const next = await res.json();
      if (next.version !== 1 || !Number.isFinite(Date.parse(next.generatedAt)) || !Array.isArray(next.datasets))
        throw new Error("Unsupported Pages data manifest");
      data.manifest = next;
      manifestError = false;
    }).catch(error => {
      manifestError = true;
      console.warn("快照检查失败", error);
    }).finally(() => { manifestRequest = null; queueRender(); });
  return manifestRequest;
}
async function refresh(force = false) {
  if (document.hidden && !force) return;
  if (data.snapshotMode) {
    await checkManifest(force);
    if (!data.manifest) return;
    const names = [...new Set(["config", "quotes", ...needs[route()]])].filter(name => data.manifest.datasets.includes(paths[name]));
    return Promise.all(names.map(name => load(name, force, datasetRevision(name))));
  }
  const names = new Set(["quotes", ...needs[route()]]);
  if (!data.config) names.add("config");
  return Promise.all([...names].map(name => load(name, force || name === "config")));
}
function pickShare(date, scroll = true) {
  if (!model?.series.some(r => r.date === date)) return;
  state.shareDate = date;
  render();
  if (scroll) $("shareDate")?.focus();
}
$("content").addEventListener("click", e => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.dataset.action, next = btn.dataset.value;
  if (action === "watchSearch") { $("watch-search")?.focus(); return; }
  if (action === "exportAudit") { exportAudit(data, model, state); return; }
  if (action === "sharePick") { pickShare(next); return; }
  if (state[action]?.key) state[action] = { key: next, asc: state[action].key === next ? !state[action].asc : next === "name" };
  else state[action] = next;
  const sortedTable = btn.closest("thead")?.closest(".table-frame");
  if (sortedTable) sortedTable.scrollTop = 0;
  if (action === "marginYear") state.marginMonth = "";
  render();
});
$("content").addEventListener("change", e => {
  const id = e.target.id;
  if (!id || id === "watch-search" || id === "replay") return;
  state[id] = e.target.value;
  render();
});
$("content").addEventListener("input", e => {
  if (e.target.id === "replay") updateReplay(Number(e.target.value), overviewData());
  if (e.target.id !== "watch-search") return;
  state.query = e.target.value;
  const { view, count } = watchlist();
  $("watch-results").innerHTML = view;
  $("watch-count").textContent = count;
  liveCharts();
});
$("content").addEventListener("focusout", () => {
  if (deferredRender) setTimeout(() => { if (deferredRender) queueRender(); }, 0);
});
$("refresh").addEventListener("click", async () => {
  if (manualRefresh) return;
  manualRefresh = true;
  $("refresh").setAttribute("aria-disabled", "true");
  status();
  try { await refresh(true); }
  finally {
    manualRefresh = false;
    $("refresh").removeAttribute("aria-disabled");
    status();
  }
});
document.querySelector(".skip-link").addEventListener("click", e => {
  e.preventDefault();
  $("content").focus();
});
addEventListener("hashchange", () => {
  state.replay = null;
  window.scrollTo(0, 0);
  render({ routeChanged: true });
  refresh();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, data.snapshotMode ? 120_000 : 5000);
render();
refresh();
