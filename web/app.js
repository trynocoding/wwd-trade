import { chart, clearCharts } from "./chart.js";
import { auditCharts, auditPage, exportAudit } from "./audit.js";
import { completeMinuteDays, intradayMetrics, liveRows, marketVolume, mean, percent, ratio, shareModel, sign, signed, sum, symbol } from "./model.js";
import { flowPage, shareCharts, sharesPage } from "./shares.js";
import { futuresPage, goldCharts, goldPage, marginCharts, marginPage, marketCharts, marketPage } from "./market.js";
import { $, cards, colored, drawTinyCharts, empty, escape, fundName, header, holdingCell, mult, note, panel, pill, plot, sort, sortable, table, value } from "./ui.js";

const pages = [
  ["overview", "市场总览", "◫"], ["shares", "份额趋势", "▥"], ["flow", "资金动向", "⇄"],
  ["live", "实时监控", "⊙"], ["market", "市场量能", "⌁"], ["margin", "融资融券", "◈"],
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
const dateTime = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
const formatChina = timestamp => new Date(timestamp).toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" });
const datasetRevision = name => data.manifest?.revisions?.[paths[name]] || data.manifest?.generatedAt;

function status() {
  const q = data.quotes?.sh000001;
  const statusEl = $("status");
  if (data.snapshotMode) {
    const published = data.manifest?.generatedAt;
    statusEl.dataset.tone = manifestError || data.errors.has("quotes") || !q ? "warn" : "ok";
    statusEl.title = q ? "报价来源时间 " + q.date + " " + q.time + "（北京时间）" : "";
    statusEl.innerHTML = "<span></span>" + (published
      ? (manifestError ? "更新检查失败 · " : "Pages 快照 · ") + escape(formatChina(published).slice(5, 16))
      : manifestError ? "快照暂不可用" : "正在读取发布快照");
    return;
  }
  const now = dateTime();
  const time = now.slice(11, 19);
  const regular = (time >= "09:30:00" && time <= "11:30:00") || (time >= "13:00:00" && time < "15:00:00");
  const gap = q && (Date.parse(now.replace(" ", "T") + "+08:00") - Date.parse(q.date + "T" + q.time + "+08:00")) / 1000;
  const live = regular && q?.date === now.slice(0, 10);
  const delayed = live && gap > 120;
  statusEl.dataset.tone = data.errors.has("quotes") || !q || delayed ? "warn" : "ok";
  statusEl.innerHTML = "<span></span>" + (q ?
    (data.errors.has("quotes") ? "行情连接失败 · " : delayed ? "行情可能延迟 · " : live ? "盘中行情 · " : "最近行情 · ") + escape(q.time) :
    data.errors.has("quotes") ? "行情源暂不可用" : "正在连接数据");
}

function drawNav() {
  const active = route();
  const nav = $("nav");
  if (nav.dataset.active === active) return;
  nav.dataset.active = active;
  $("crumb").textContent = pages.find(([key]) => key === active)[1];
  nav.innerHTML = pages.map(([key, title, icon], i) => (
    i === 0 ? '<div class="nav-label">市场研究</div>' : i === 8 ? '<div class="nav-label">参考</div>' : "") +
    '<a class="nav-link" href="#' + key + '"' + (key === active ? ' aria-current="page"' : "") +
    '><span class="nav-icon" aria-hidden="true">' + icon + "</span>" + title + "</a>").join("");
  const chosen = nav.querySelector('[aria-current="page"]');
  const viewport = nav.getBoundingClientRect();
  const choice = chosen.getBoundingClientRect();
  if (choice.right > viewport.right) nav.scrollLeft += choice.right - viewport.right + 4;
  else if (choice.left < viewport.left) nav.scrollLeft += choice.left - viewport.left - 4;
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
  const basket = rows.filter(r => r.core && r.date === date);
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
  return { basket, net, amount, buy, sell, directionAmount, capMove, times, baseline, baseAmount, expected, market };
}

function signalLabel(rate) {
  if (rate == null) return "等待行情";
  if (Math.abs(rate) <= 3) return "买卖接近";
  const side = rate > 0 ? "买" : "卖";
  return (Math.abs(rate) >= 12 ? "明显偏" : "偏") + side;
}

function signalSummary(facts) {
  const f = ratio(facts.buy, facts.directionAmount);
  const rate = ratio(facts.net, facts.directionAmount);
  const percentNet = rate == null ? null : rate * 100;
  return '<div class="signal-head"><strong>' + signalLabel(percentNet) + '</strong><b class="' +
    sign(facts.net) + '">' + colored(percentNet, 2, true) + '</b></div><div class="signal-bar" aria-label="买卖成交额比例">' +
    (f == null ? "" : '<div class="signal-buy" style="width:' + f * 100 + '%"></div><div class="signal-sell" style="width:' +
      (1 - f) * 100 + '%"></div>') + '</div><div class="legend-row"><span class="up">主动买入 ' + value(facts.buy) +
    ' 亿</span><span class="down">主动卖出 ' + value(facts.sell) + ' 亿</span></div><div class="divider"></div>' +
    '<div class="metric-row"><span>上证指数</span><b>' + value(data.quotes?.sh000001?.price) + " " +
    colored(data.quotes?.sh000001?.change, 2, true) + '</b></div><div class="metric-row"><span>核心池规模加权涨跌</span><b>' +
    colored(facts.capMove, 2, true) + '</b></div><div class="metric-row"><span>较同刻成交基线</span><b>' +
    mult(ratio(facts.baseAmount, facts.expected)) + '</b></div><div class="metric-row"><span>可估算基金</span><b>' +
    facts.basket.filter(r => r.net != null).length + '/34</b></div>' +
    '<details><summary>买卖偏向怎么算</summary>按净额占成交额分档，±3% 内为接近，达到 ±12% 为明显偏向。' +
    '主动方向来自成交内外盘比例，不能确认成交账户身份。同刻基线将前20日全天均额按前4日同刻成交进度折算。</details>';
}

function replaySummary(facts) {
  const i = state.replay;
  const last = i == null || i >= facts.times.length;
  const t = facts.times[i];
  if (!last && t) {
    const netRate = ratio(t.net, t.amount);
    const index = data.minutes?.sh000001?.[data.quotes?.sh000001?.date]?.find(p => p[0] === t.time)?.[1];
    const indexChange = ratio(index, data.quotes?.sh000001?.prev);
    return t.time + " · 价格方向推算 " + signed(t.net) + " 亿" + (netRate == null ? "" : " · " + percent(netRate * 100)) +
      " · " + t.matched + "/34" + (indexChange == null ? "" : " · 上证 " + percent((indexChange - 1) * 100));
  }
  return "最新内外盘 " + signed(facts.net) + " 亿";
}

function overview() {
  const q = data.quotes?.sh000001;
  const facts = overviewData();
  const full = facts.market?.selected;
  const f = full || facts.market?.points.at(-1);
  const day = model?.latest;
  const base = ratio(facts.baseAmount, facts.baseline);
  const displayed = [...facts.basket].filter(r => r.amount != null).sort((a, b) => b.amount - a.amount).slice(0, 6);
  const controls = '<a href="#live" class="text-button">全部行情 ↗</a>';
  return header("市场总览", "盘中成交、盘后份额和公开披露，为宽基 ETF 资金动向提供三个观察角度。",
    q ? "行情日 " + q.date : null) +
    cards([
      ["核心池成交额", value(facts.amount), "亿元", facts.basket.length + "/34 只 · 较前20日全天均额 " + mult(base), true],
      ["主动净买入估算", colored(facts.net), "亿元", "按腾讯行情内外盘比例"],
      ["净申赎估算", colored(day?.amount), "亿元", day ? day.date + " · 成交价取当日收盘" : "等待交易所份额披露"],
      [full?.method === "收盘实值" ? "沪深京收盘成交" : "全日量能预测", value(f?.forecast, 0), "亿元",
        f ? (full ? "沪深京 · " + full.method : facts.market.scope) + " · " + f.time : "等待五个完整同刻样本"]
    ]) +
    '<div class="split">' + panel("核心宽基成交进度", "比较今日和上一交易日同刻累计成交额。滑动可查看盘中方向回放。", plot("home-intraday") +
      (facts.times.length ? '<label class="replay"><span>时点回放</span><input type="range" min="0" max="' + facts.times.length +
        '" value="' + (state.replay ?? facts.times.length) + '" id="replay" aria-label="盘中回放">' +
        '<output id="replay-clock">' + escape(state.replay == null ? "最新" : facts.times[state.replay]?.time || "最新") + '</output></label>' +
        '<p class="note" id="replay-summary">' + escape(replaySummary(facts)) + "</p>" : ""), pill("亿元")) +
    panel("主动买卖方向", "按当前成交内外盘估算", signalSummary(facts)) + "</div>" +
    panel("重点 ETF 行情", "按当日成交额排列。份额列标注最近披露日期。", table(
      ["基金", "最新价 / 元", "涨跌幅", "成交额 / 亿", "前20日均额比", "方向估算 / 亿", "最新份额 / 亿份"],
      displayed.map(r => [fundName(r), value(r.price, 3), colored(r.change, 2, true), value(r.amount), mult(r.multiple),
        colored(r.net), value(r.shares) + (r.shareDate ? '<span class="code">' + r.shareDate.slice(5) + "</span>" : "")])), controls) +
    panel("近期份额变化", "按最近可比交易日显示。", plot("home-shares"), '<a class="text-button" href="#shares">查看份额 ↗</a>');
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
    { name: "今日累计 · " + paired.length + "/34 只", points: sumCurve(day), area: true, color: "#148575" },
    { name: "上一交易日", points: sumCurve(previousDate), dash: true, color: "#8a9ca0" }
  ], { nonNegative: true, select: time => {
    const i = facts.times.findIndex(r => r.time === time);
    if (i >= 0) updateReplay(i, facts);
  } });
  chart($("home-shares"), [{ name: "核心 ETF 份额净变化", type: "bar", signed: true,
    points: model?.fullFlows.slice(-35).map(r => [r.date, r.delta]) || [] }], { label: "亿份" });
}

function updateReplay(i, facts) {
  state.replay = i >= facts.times.length ? null : i;
  if ($("replay")) $("replay").value = i;
  if ($("replay-clock")) $("replay-clock").textContent = state.replay == null ? "最新" : facts.times[i]?.time || "最新";
  if ($("replay-summary")) $("replay-summary").textContent = replaySummary(facts);
}

const quoteFields = {
  name: r => r.name, cap: r => r.cap, price: r => r.price, amount: r => r.amount, net: r => r.net,
  multiple: r => r.multiple, change: r => r.change, shares: r => r.shares, holding: r => r.huijin,
  same: r => r.metrics?.same, peak: r => r.metrics?.strongest?.value, clock: r => r.time
};
const quoteColumns = [["name", "ETF"], ["price", "价格"], ["change", "涨跌幅"], ["cap", "规模 / 亿"], ["amount", "成交额 / 亿"],
  ["multiple", "前20日均额比"], ["net", "主动净买入 / 亿"], ["shares", "披露份额 / 亿份"], ["holding", "汇金年报 / 亿份"]];

function watchlist() {
  const rows = liveRows(data.config, data.quotes || {}, model);
  const query = state.query.toLowerCase();
  const shown = sort(rows.filter(r => (r.core || r.code === "159339") &&
    (r.code + r.name + r.group).toLowerCase().includes(query)), state.liveOrder, quoteFields);
  const columns = sortable("liveOrder", quoteColumns, state.liveOrder);
  const view = table([columns[0], "指数", ...columns.slice(1), "较昨全天 / 亿", "近30日成交额", "行情时间"],
    shown.map(r => [fundName(r), escape(r.group), value(r.price, 3), colored(r.change, 2, true), value(r.cap), value(r.amount),
      mult(r.multiple), colored(r.net), value(r.shares) + (r.shareDate ? '<span class="code">' + r.shareDate.slice(5) + "</span>" : ""),
      r.core ? holdingCell(r) : "—", colored(r.amount != null && r.previous != null ? r.amount - r.previous : null),
      '<canvas class="tiny-chart" width="68" height="23" data-spark="' + r.code + '" aria-label="近30日成交额柱状图"></canvas>',
      escape(r.time || "—")]), "tall-table");
  return { view, rows };
}

function livePage() {
  const q = data.quotes?.sh000001;
  const { rows, view } = watchlist();
  const eligible = rows.filter(r => data.config.monitor.includes(r.code)).map(r => ({
    ...r, metrics: intradayMetrics(data.minutes?.[symbol(r.code)], r.date || q?.date)
  }));
  const heads = sortable("monitorOrder", [["name", "ETF"], ["price", "现价"], ["change", "涨跌幅"],
    ["amount", "当日 / 亿"], ["same", "同刻倍数"], ["peak", "最强15分钟"], ["clock", "行情时间"]], state.monitorOrder);
  return header("实时监控", "查看重点宽基的分时放量、成交活跃度、最新价格和披露份额。", q?.date) +
    panel("ETF 分时放量", (data.snapshotMode ? "使用最近发布的 Actions 快照。" : "每 15 秒刷新。") +
      "同刻倍数、15 分钟滚动窗口和连续放量都使用前四个完整交易日。", table(
      [...heads.slice(0, 4), "昨天 / 亿", "前4日平均 / 亿", ...heads.slice(4, 6), "连续放量", heads[6], "状态"],
      sort(eligible, state.monitorOrder, quoteFields).map(r => [fundName(r), value(r.price, 3), colored(r.change, 2, true),
        value(r.amount), value(r.metrics.previous), value(r.metrics.average), mult(r.metrics.same),
        r.metrics.strongest ? mult(r.metrics.strongest.value) + '<span class="code">' + r.metrics.strongest.time + "</span>" : "—",
        r.metrics.longest ? r.metrics.longest + " 分钟" : "—", escape(r.time || "—"),
        r.metrics.days === 4 ? "4/4日" : r.date ? "分时样本 " + (r.metrics.days || 0) + "/4" : "等待数据"]), "tall-table") +
      note("连续放量用 15 分钟倍数达到 2 的连续分钟数。窗口与连续计数均不跨午休。")) +
    panel("重点 ETF 行情与份额", "可按代码、名称或指数筛选，也可点击数据表头排序。",
      '<div class="tool-row"><label>筛选 <input id="watch-search" type="search" class="search" placeholder="名称、代码或指数" value="' +
      escape(state.query) + '"></label></div><div id="watch-results">' + view + "</div>" +
      note("规模使用公开行情字段。前 20 日均额以完整交易日计算，历史成交额缺失时以收盘价×成交量估算。"),
      pill(data.snapshotMode ? "Actions 定时快照" : "行情每 20 秒更新"));
}

function liveCharts() {
  const { rows } = watchlist();
  drawTinyCharts($("content"), new Map(rows.map(r => [r.code, r.turnoverHistory])));
}

function methods() {
  return header("数据口径", "核对观测指标、数据源和统计边界。") +
    panel("三个观察角度", "份额、成交、定期报告分别回答不同问题。", '<ul class="source-list">' +
      '<li>交易所披露总份额。相邻交易日有相同基金记录时计算差额，再乘以收盘价估算净申赎。数据来自 ' +
      '<a href="https://www.sse.com.cn/assortment/fund/etf/list/scale/">上交所</a> 和 <a href="https://www.szse.cn/market/fund/volume/etf/index.html">深交所</a>。</li>' +
      '<li>盘中成交方向。主动买入按成交额和外盘成交量占比估算。分钟回放使用价格涨跌的方向作为代理，数据来自 <a href="https://gu.qq.com/">腾讯行情</a>。</li>' +
      '<li>2025 年报汇金持仓。页面直接链接基金原始年报及表格页。披露日期和前十大持有人范围随结果显示。</li></ul>') +
    panel("逐项核验", "验证最新收盘快照、交易所覆盖与基金披露原文。",
      '<a class="text-button" href="#audit">打开数据核验 ↗</a>') +
    panel("市场及衍生指标", "", '<ul class="source-list"><li>60 日乖离率依赖未复权价。月末和年末统计使用最后一个可比观察日。</li>' +
      '<li>北交所成交额由逐只股票合计。全量分时历史不足时，北证50提供成交进度参考。两融数据来自 <a href="https://data.eastmoney.com/rzrq/zhtjday.html">东方财富</a>。</li>' +
      '<li>期货公开排名来自 <a href="http://www.cffex.com.cn/ccpm/">中金所</a>，多空各合约前20名分别汇总。</li>' +
      '<li>现货黄金来自 <a href="https://xaus.com/api/">XAUS</a>。人民币历史换算采用当前汇率，历史区间仅展示最高、最低和收盘。</li></ul>') +
    panel("观察项目参考", "", '<ul class="source-list"><li><a href="https://dog.etftrack.cc.cd/">原站公开页面</a></li>' +
      '<li><a href="https://github.com/yipeng-git/a-share-monitor">a-share-monitor</a> · MIT，ETF 日频份额与指数对照</li>' +
      '<li><a href="https://github.com/BRFG/etf-tracker">etf-tracker</a> · 宽基与细分行业看板</li>' +
      '<li><a href="https://github.com/wj624/national-team-etf-flow">national-team-etf-flow</a> · 同类指数份额流向归集</li></ul>');
}

function render() {
  drawNav();
  status();
  const key = route();
  if (!data.config) {
    $("content").innerHTML = empty(data.errors.has("config") ? "数据配置加载失败，请刷新。" : "正在连接数据源");
    return;
  }
  const views = { overview, shares: () => sharesPage(model, state), flow: () => flowPage(model, state), live: livePage,
    market: () => marketPage(data, model, state), margin: () => marginPage(data, state), futures: () => futuresPage(data, state),
    gold: () => goldPage(data, state), audit: () => auditPage(data, model, state), methods };
  clearCharts();
  $("content").innerHTML = views[key]() +
    ([...data.errors].some(name => needs[key]?.includes(name)) ? note("有数据源请求失败。已保留本次会话的最近有效数据；可点右上角重试。") : "");
  if (key === "overview") overviewCharts();
  if (key === "shares") shareCharts(model, state, date => pickShare(date));
  if (key === "market") marketCharts(data, model, state);
  if (key === "margin") marginCharts(data, state);
  if (key === "gold") goldCharts(data, state);
  if (key === "live") liveCharts();
  if (key === "audit") auditCharts(model);
}

const needs = {
  overview: ["quotes", "historical", "intraday", "volume"], shares: ["historical"], flow: ["historical"],
  live: ["quotes", "historical", "monitor"], market: ["quotes", "historical", "intraday", "volume"],
  margin: ["margin", "marginMarkets"], futures: ["futures"], gold: ["gold"], methods: [],
  audit: ["quotes", "historical", "volume", "margin", "futures", "gold"]
};
function queueRender() {
  clearTimeout(timer);
  if ($("watch-search") === document.activeElement || $("replay") === document.activeElement) {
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
    for (const name of new Set(["config", "quotes", ...needs[route()]])) {
      if (data.manifest.datasets.includes(paths[name])) load(name, force, datasetRevision(name));
    }
    return;
  }
  if (!data.config) load("config", true);
  load("quotes", force);
  for (const item of needs[route()]) load(item, force);
}
function pickShare(date, scroll = true) {
  if (!model?.series.some(r => r.date === date)) return;
  state.shareDate = date;
  render();
  if (scroll) $("shareDate")?.scrollIntoView({ block: "center", behavior: "smooth" });
}
$("content").addEventListener("click", e => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.dataset.action, next = btn.dataset.value;
  if (action === "exportAudit") { exportAudit(data, model, state); return; }
  if (action === "sharePick") { pickShare(next); return; }
  if (state[action]?.key) state[action] = { key: next, asc: state[action].key === next ? !state[action].asc : next === "name" };
  else state[action] = next;
  if (action === "marginYear") state.marginMonth = "";
  if (action === "marginMonth" || action === "marginYear") {
    render();
    const chosen = [...$("content").querySelectorAll('button[data-action="' + action + '"]')].find(b => b.dataset.value === next);
    chosen?.focus({ preventScroll: true });
    return;
  }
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
  state.query = e.target.value.trim();
  const { view } = watchlist();
  $("watch-results").innerHTML = view;
  liveCharts();
});
$("content").addEventListener("focusout", e => {
  if (e.target.id === "watch-search" || e.target.id === "replay") setTimeout(() => {
    if (!document.activeElement?.closest(".content")) queueRender();
  }, 20);
});
$("refresh").addEventListener("click", () => refresh(true));
addEventListener("hashchange", () => { state.replay = null; window.scrollTo(0, 0); render(); refresh(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, data.snapshotMode ? 120_000 : 5000);
render();
refresh();
