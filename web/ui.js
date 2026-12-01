import { num, signed, percent, sign } from "./model.js";

export const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[c]);
export const $ = id => document.getElementById(id);
export const empty = (label = "暂无可显示的数据。") => '<div class="empty">' + escape(label) + "</div>";
export const pill = value => '<span class="pill">' + escape(value) + "</span>";
export const note = value => '<p class="note">' + escape(value) + "</p>";
export const fundName = row => escape(row.name) + '<span class="code">' + escape(row.code) + "</span>";
export function filingLink(report) {
  if (!report || !report.url?.startsWith("https://")) return "待核验";
  const url = report.url.split("#")[0] + (report.page ? "#page=" + report.page : "");
  return '<a href="' + escape(url) + '" target="_blank" rel="noopener noreferrer">' +
    (report.page ? "年报第 " + escape(report.page) + " 页" : "查看年报") + ' <span aria-hidden="true">↗</span></a>';
}
export function holdingCell(fund) {
  if (!fund.disclosure) return '<span class="count">待核验</span>';
  const amount = fund.huijin == null ? "前十大未列示" : value(fund.huijin, 2);
  return amount + '<div class="count">' + filingLink(fund.disclosure) + "</div>";
}
export const value = (v, digits = 2, suffix = "") => v == null ? "—" : num(v, digits) + escape(suffix);
export const colored = (v, digits = 2, isPercent = false) => Number.isFinite(v)
  ? '<span class="' + sign(v) + '">' + (isPercent ? percent(v, digits) : signed(v, digits)) + "</span>" : "—";
export const mult = n => value(n, 2, "×");
export const shortDate = value => value?.slice(5) || "—";

export function header(name, description, badge) {
  return '<header class="page-head"><div><h1 tabindex="-1">' + escape(name) + "</h1><p>" + escape(description) +
    '</p></div>' + (badge ? '<span class="date-tag">' + escape(badge) + "</span>" : "") + "</header>";
}
export function panel(title, description, body, control = "", cl = "") {
  return '<section class="panel ' + cl + '"><header class="panel-head"><div><h2>' + escape(title) +
    '</h2>' + (description ? "<p>" + escape(description) + "</p>" : "") + "</div>" + control +
    "</header>" + body + "</section>";
}
export const plot = id => '<div class="chart" id="' + id + '"></div>';
export const cards = items => '<div class="cards">' + items.map(([label, v, unit, detail, accent]) =>
  '<article class="stat' + (accent ? " accent" : "") + '"><strong>' + escape(label) +
  '</strong><b>' + v + (unit && v !== "—" ? '<small>' + escape(unit) + '</small>' : '') +
  '</b>' + (detail ? '<p>' + escape(detail) + '</p>' : '') + '</article>').join("") + '</div>';
export const control = (id, active, items, label = "时间范围") => '<div class="controls" role="group" aria-label="' + escape(label) + '">' +
  items.map(([k, title]) => '<button type="button" data-action="' + id + '" data-value="' + escape(k) +
    '" aria-pressed="' + (String(k) === String(active)) + '" class="' + (String(k) === String(active) ? "active" : "") +
    '">' + escape(title) + "</button>").join("") + "</div>";
export const select = (id, active, items, label) => '<label>' + escape(label) + ' <select id="' + id + '">' +
  items.map(([k, title]) => '<option value="' + escape(k) + '"' + (k === active ? " selected" : "") + ">" +
    escape(title) + "</option>").join("") + "</select></label>";
export const button = (id, item, label, pressed) => '<button type="button" data-action="' + id + '" data-value="' +
  escape(item) + '"' + (pressed === undefined ? '' : ' aria-pressed="' + pressed + '"') + '>' + label + "</button>";
export function table(head, rows, classes = "") {
  if (!rows.length) return empty();
  return '<div class="table-frame ' + classes + '"><table><thead><tr>' +
    head.map(h => '<th scope="col"' + (h.direction ? ' aria-sort="' + h.direction + '"' : '') + '>' + (h.html ?? h) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(([label, ...cells]) => '<tr><th scope="row">' + label + '</th>' +
      cells.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
}
export const sortable = (action, columns, order) => columns.map(([key, label]) => ({
  direction: order.key === key ? (order.asc ? "ascending" : "descending") : "",
  html: button(action, key, escape(label) + '<span class="sort-mark" aria-hidden="true">' +
    (order.key === key ? (order.asc ? "↑" : "↓") : "↕") + '</span>')
}));
export function sort(rows, order, columns) {
  const field = columns[order.key];
  return [...rows].sort((a, b) => {
    const left = field(a), right = field(b);
    if (left == null) return right == null ? 0 : 1;
    if (right == null) return -1;
    const compared = typeof left === "string" ? left.localeCompare(right, "zh-CN") : left - right;
    return order.asc ? compared : -compared;
  });
}
export function drawTinyCharts(root, lookup) {
  for (const canvas of root.querySelectorAll("canvas[data-spark]")) {
    const values = lookup.get(canvas.dataset.spark)?.map(r => r[2]).filter(Number.isFinite) || [];
    if (!values.length) continue;
    const ctx = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
    const max = Math.max(...values, 1);
    ctx.fillStyle = "#80a895";
    const step = w / values.length;
    values.forEach((v, i) => ctx.fillRect(i * step, h - v / max * (h - 2), Math.max(1, step - 1), v / max * (h - 2)));
  }
}
