import { chart } from "./chart.js";
import { marketVolume, symbol } from "./model.js";
import { $, cards, colored, escape, filingLink, fundName, header, note, panel, pill, plot,
  select, table, value } from "./ui.js";

const sources = {
  sse: ["上交所 ETF 规模", "https://www.sse.com.cn/market/funddata/volumn/etfvolumn/"],
  szse: ["深交所 ETF 规模", "https://www.szse.cn/market/fund/volume/etf/index.html"],
  qq: ["腾讯财经行情", "https://gu.qq.com/"],
  beijing: ["东方财富北交所行情", "https://stock.eastmoney.com/bjs.html"],
  margin: ["东方财富两融账户统计", "https://data.eastmoney.com/rzrq/zhtjday.html"],
  futures: ["中金所成交持仓排名", "http://www.cffex.com.cn/ccpm/"],
  gold: ["XAUS API", "https://xaus.com/api/"],
  reference: ["原站份额走势", "https://dog.etftrack.cc.cd/#share-trends"]
};
const source = key => {
  const [label, url] = sources[key];
  return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + ' <span aria-hidden="true">↗</span></a>';
};
const badge = (message, tone) => '<span class="data-badge ' + tone + '">' + escape(message) + "</span>";
const dateOf = (data, model) => data.quotes?.sh000001?.date || model?.lastShare?.["510300"]?.date;

function sessionChoice(model, state) {
  const date = state.auditDate || model?.latest?.date || "";
  return model?.series.find(day => day.date === date);
}

function crossCheckVolume(data) {
  const live = data.volume?.beijing;
  const reference = data.volume?.beijingReference;
  if (!live || !reference || live.date !== reference.date || live.time < "15:00:00" ||
      reference.time < "15:00:00" || live.stocks !== reference.stocks || live.source === reference.source) return "";
  return table(["北交所收盘数据源", "来源时间", "股票数", "成交额（亿元）"],
    [live, reference].map(row => [escape(row.source), row.time, row.stocks, value(row.amount, 8)])) +
    note("两份收盘快照相差 " + value(Math.abs(live.amount - reference.amount) * 1e8, 0) + " 元。");
}

function coverage(data, model, core, quotes, close, market) {
  const state = entries => entries.length === core.length ? badge("覆盖齐全", "good") :
    entries.length ? badge("部分覆盖", "warn") : badge("暂无数据", "neutral");
  const date = dateOf(data, model);
  const latest = model?.latest;
  const verified = core.filter(f => f.disclosure);
  const beijing = data.volume?.beijing;
  const todayBeijing = beijing && beijing.date === date;
  const full = market?.selected;
  const markets = Object.entries(data.futures || {}).filter(([, row]) => row?.date);
  return [
    ["交易所份额", latest?.date || "—", (latest?.matched || 0) + "/" + core.length,
      latest?.matched === core.length ? badge("相邻交易日均可比", "good") : badge(latest?.matched ? "部分基金可比" : "暂无可比数据", "warn"),
      source("sse") + " · " + source("szse")],
    ["核心 ETF 行情", date || "—", quotes.length + "/" + core.length, state(quotes), source("qq")],
    ["收盘内外盘快照", date || "—", close.length + "/" + core.length, state(close), source("qq")],
    ["北交所上市股票", beijing ? beijing.date + " " + beijing.time : "—",
      beijing ? beijing.stocks + " 只上市股" : "—", todayBeijing ? badge("全量逐只合计", "good") : badge(beijing ? "历史快照" : "暂无数据", "warn"), source("beijing")],
    ["沪深京成交额", full ? market.date + " " + full.time : "—", full ? "三地同一分钟" : "—",
      full ? badge(full.method, full.forecast == null || full.method.includes("北证50") ? "warn" : "good") : badge("暂无三地同刻数据", "warn"),
      source("qq") + " · " + source("beijing")],
    ["汇金持有份额", "2025-12-31", verified.length + "/" + core.length, state(verified), "见下方基金年报"],
    ["融资融券余额", data.margin?.at(-1)?.[0] || "—", data.margin?.length ? data.margin.length + " 日" : "—",
      data.margin?.length ? badge("有历史披露", "good") : badge("暂无数据", "neutral"), source("margin")],
    ["期货持仓排名", markets.map(([, row]) => row.date).sort().at(-1) || "—", markets.length + "/8 品种",
      markets.length === 8 ? badge("覆盖齐全", "good") : markets.length ? badge("部分覆盖", "warn") : badge("暂无数据", "neutral"), source("futures")],
    ["黄金现货", escape(data.gold?.spot?.updated_at ? new Date(data.gold.spot.updated_at)
      .toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" }) : "—"), data.gold?.spot?.spot_usd_oz ? "现货参考价" : "—",
      data.gold?.spot?.spot_usd_oz ? badge("有报价", "good") : badge("暂无数据", "neutral"), source("gold")]
  ];
}

export function auditPage(data, model, state) {
  const crossCheck = crossCheckVolume(data);
  const core = data.config.universe.filter(f => f.core);
  const date = dateOf(data, model);
  const quotes = date ? core.filter(f => data.quotes?.[symbol(f.code)]?.date === date) : [];
  const close = core.filter(f => data.historical?.closing?.[date]?.[f.code]);
  const verified = core.filter(f => f.disclosure);
  const withHoldings = verified.filter(f => f.disclosure.holders?.length);
  const additions = withHoldings.filter(f => f.referenceHuijin == null);
  const latest = model?.latest;
  const market = data.volume && marketVolume(data.volume.series, data.volume.names, data.volume.beijingHistory);
  const audit = model?.all.find(day => day.date === "2026-11-30");
  const same = audit?.matched === core.length && Math.abs(audit.delta - (-49.39)) < .005;
  const selected = sessionChoice(model, state);
  const dateRows = model?.series.slice().reverse().map(day => [day.date, day.date]) || [];
  const olderClose = Object.values(data.historical?.closing || {}).filter(day => core.every(f => day[f.code])).length;
  const holdingsRows = core.map(f => [
    fundName(f),
    f.disclosure ? f.disclosure.holders.length ? value(f.huijin, 4) : "前十大未列示" : "待核验",
    f.disclosure?.holders.length ? f.disclosure.holders.map(h => escape(h.name) + " " + value(h.shares, 0) + " 份").join("<br>") : "—",
    filingLink(f.disclosure)
  ]);
  return header("数据核验", "核对数据来源、基金覆盖与年报原文，或下载逐日明细。", date ? "核验交易日 " + date : null)
    + cards([
      ["相邻交易日份额可比", latest ? latest.matched + "/" + core.length : "—", "只", latest?.date || "暂无可比份额数据", true],
      ["已核验的基金年报", verified.length + "/" + core.length, "份", withHoldings.length + " 只基金的前十大列示汇金"],
      ["北交所快照股票数", value(data.volume?.beijing?.stocks, 0), "只", data.volume?.beijing ? data.volume.beijing.date + " " + data.volume.beijing.time : "暂无成交快照"],
      ["完整收盘快照天数", value(olderClose, 0), "日", date ? date + " 覆盖 " + close.length + "/" + core.length + " 只" : ""]
    ])
    + panel("来源与覆盖", "各项显示自己的来源日期或时间，时区为北京时间。",
      table(["数据项", "数据日期或时间", "样本覆盖", "状态", "来源"], coverage(data, model, core, quotes, close, market), "source-table"))
    + (crossCheck ? panel("北交所收盘数据比对", "比较日期和股票数一致的两份收盘快照。", crossCheck) : "")
    + '<div class="split even">'
    + panel("份额变化对照", "按相同基金范围和交易日独立复算。", table(
      ["交易日", "覆盖", "独立复算（亿份）", "参考值（亿份）", "核对结果"],
      [["2026-11-30", (audit?.matched || 0) + "/" + core.length, colored(audit?.delta, 3), "−49.39",
        same ? badge("两位小数一致", "good") : badge(audit ? "口径或覆盖待核对" : "缺该日历史", "neutral")]])
      + '<p class="note">参考来源 ' + source("reference") + "</p>")
    + panel("收盘快照覆盖", "近 30 个交易日中，每日有收盘内外盘数据的核心 ETF 数量。", plot("audit-archive"))
    + "</div>"
    + panel("逐日复算明细", "核对相邻交易日的份额、收盘价及申赎估算。", (selected ? table(
      ["基金", "前日份额（亿份）", "当日份额（亿份）", "份额变化（亿份）", "收盘价（元）", "净申赎估算（亿元）", "快照时间", "份额来源"],
      selected.rows.map(f => [fundName(f), value(data.historical?.shares?.[selected.base]?.[f.code], 4),
        value(f.shares, 4), colored(f.delta, 4), value(f.price, 3), colored(f.amount),
        escape(f.closing?.time || "—"), source(f.code.startsWith("15") ? "szse" : "sse")]), "tall-table") : note("暂无可复算的份额记录。")),
      selected ? '<div class="tool-row">' + select("auditDate", selected.date, dateRows, "披露日") +
        '<button class="text-button" data-action="exportAudit" type="button">下载 CSV <span aria-hidden="true">↓</span></button></div>' : "")
    + panel("汇金持有份额的年报披露", "仅统计前十大持有人表中中央汇金投资和中央汇金资产管理直接列示的份额。",
      (additions.length ? '<div class="finding"><strong>参考页面未收录的年报记录</strong><span>' +
        additions.map(f => escape(f.code) + " " + value(f.huijin, 2) + " 亿份").join(" · ") + "</span></div>" : "")
      + table(["基金", "直接持有（亿份）", "披露主体及份额", "基金年报"], holdingsRows, "tall-table") +
      note("“前十大未列示”表示这两个主体的持有量在该表中没有披露。"), pill("报告期末 2025-12-31"));
}

export function auditCharts(model) {
  const days = model?.all.slice(-30) || [];
  chart($("audit-archive"), [{ name: "收盘内外盘覆盖", type: "bar",
    points: days.map(day => [day.date, day.rows.filter(f => f.closing).length]) }],
  { nonNegative: true, label: "基金数（只）" });
}

export function exportAudit(data, model, state) {
  const day = sessionChoice(model, state);
  if (!day) return;
  const escapeCsv = field => {
    const text = String(field ?? "");
    const safe = typeof field === "string" && /^[=+@\-\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const rows = [
    ["基金代码", "名称", "上一交易日", "披露日", "前日份额(亿份)", "披露份额(亿份)", "净变化(亿份)", "收盘价(元)",
      "净申赎估算(亿元)", "收盘快照时间", "主动买入估算(亿元)", "主动卖出估算(亿元)", "份额源"],
    ...day.rows.map(f => [f.code, f.name, day.base, day.date, data.historical?.shares?.[day.base]?.[f.code],
      f.shares, f.delta, f.price, f.amount, f.closing?.time, f.closing?.buy, f.closing?.sell,
      sources[f.code.startsWith("15") ? "szse" : "sse"][1]])
  ];
  const csv = "\ufeff" + rows.map(row => row.map(escapeCsv).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const trigger = document.createElement("a");
  trigger.href = url;
  trigger.download = "ETF-observations-" + day.date + ".csv";
  trigger.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
