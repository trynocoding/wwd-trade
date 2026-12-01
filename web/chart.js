import { num } from "./model.js";

const colors = ["#087f74", "#586af1", "#cc7944", "#a665af", "#467aac", "#c25456", "#6c8a42", "#a58b29"];
const charts = new Map();
const hiddenSeries = new Map();
const observer = new ResizeObserver(entries => {
  for (const { target } of entries) charts.get(target)?.draw();
});

export function clearCharts(keepLegend = false) {
  hiddenSeries.clear();
  for (const [host, { hidden }] of charts) {
    observer.unobserve(host);
    if (keepLegend && hidden.size) hiddenSeries.set(host.id, new Set([...hidden].map(line => line.name)));
  }
  charts.clear();
}

export function chart(host, series, options = {}) {
  if (!host) return;
  const lines = series.filter(item => item.points.some(p => Number.isFinite(p[1])));
  if (!lines.length) {
    host.innerHTML = '<div class="empty">暂无可绘制的数据。</div>';
    return;
  }
  const keys = [...new Set(lines.flatMap(s => s.points.map(p => p[0])))].sort();
  const points = lines.map((s, i) => ({ ...s, color: s.color || colors[i % colors.length],
    values: new Map(s.points.map(p => [p[0], p])) }));
  const legend = document.createElement("div");
  legend.className = "legend";
  const label = document.createElement("div");
  label.className = "chart-label";
  label.textContent = options.label || "";
  const hidden = new Set(points.filter(line => hiddenSeries.get(host.id)?.has(line.name)));
  if (hidden.size === points.length) hidden.delete(points[0]);
  if (options.legend !== false) {
    for (const line of points) {
      const swatch = line.signed ? "linear-gradient(90deg, #c95e52 50%, #25866e 50%)" : line.color;
      if (points.length === 1) {
        const key = document.createElement("span");
        key.className = "legend-key";
        key.textContent = line.name;
        key.style.setProperty("--swatch", swatch);
        legend.append(key);
        continue;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = line.name;
      button.style.setProperty("--swatch", swatch);
      button.setAttribute("aria-pressed", String(!hidden.has(line)));
      button.onclick = () => {
        if (hidden.has(line)) hidden.delete(line);
        else if (hidden.size + 1 < points.length) hidden.add(line);
        button.setAttribute("aria-pressed", String(!hidden.has(line)));
        draw();
      };
      legend.append(button);
    }
  }
  const stage = document.createElement("div");
  stage.className = "chart-stage";
  const surface = document.createElement("canvas");
  surface.tabIndex = 0;
  surface.setAttribute("role", "img");
  surface.setAttribute("aria-label", (options.aria || points.map(p => p.name).join("、")) +
    "。使用左右方向键查看数据" + (options.select ? "，按回车选择时点。" : "。"));
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.setAttribute("role", "status");
  tooltip.hidden = true;
  stage.append(surface, tooltip);
  host.replaceChildren(...(legend.childElementCount ? [legend] : []), ...(label.textContent ? [label] : []), stage);
  const ctx = surface.getContext("2d");
  let hover = -1;
  let dimensions;

  function draw() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const dpi = window.devicePixelRatio || 1;
    surface.width = Math.round(w * dpi);
    surface.height = Math.round(h * dpi);
    ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
    const visible = points.filter(s => !hidden.has(s));
    const secondary = visible.some(s => s.right);
    const allRight = visible.every(s => s.right);
    const left = allRight ? 13 : 49, right = w - (secondary ? 49 : 15), top = 13, bottom = h - 30;
    const step = (right - left) / Math.max(keys.length, 1);
    const x = i => left + (i + 0.5) * step;
    function bounds(rightSide) {
      const selected = visible.filter(s => !!s.right === rightSide);
      const numbers = selected.flatMap(s => s.points.flatMap(p => (s.type === "range" ? p.slice(1, 4) : [p[1]]).filter(Number.isFinite)));
      if (!numbers.length) return [0, 1];
      if (options.zero || options.nonNegative || selected.some(s => s.type === "bar")) numbers.push(0);
      const min = Math.min(...numbers), max = Math.max(...numbers);
      const padding = max > min ? (max - min) / 14 : Math.max(Math.abs(max) * 0.03, 1);
      return [options.nonNegative && min === 0 ? 0 : min - padding, max + padding];
    }
    const ranges = [bounds(false), bounds(true)];
    const y = (value, line) => {
      const [min, max] = ranges[line.right ? 1 : 0];
      return bottom - (value - min) / (max - min) * (bottom - top);
    };
    dimensions = { left, right, top, bottom, step, x };
    ctx.font = '11px "Microsoft YaHei", system-ui';
    ctx.lineWidth = 1;
    ctx.fillStyle = "#687975";
    for (let i = 0; i <= 4; i++) {
      const yy = top + (bottom - top) * i / 4;
      ctx.strokeStyle = "#e7eeeb";
      ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke();
      if (!allRight) {
        const [min, max] = ranges[0];
        ctx.textAlign = "right";
        ctx.fillText(num(max - (max - min) * i / 4, options.digits ?? 0), left - 7, yy + 3);
      }
      if (secondary) {
        const [min, max] = ranges[1];
        ctx.textAlign = "left";
        ctx.fillText(num(max - (max - min) * i / 4, options.rightDigits ?? 0), right + 5, yy + 3);
      }
    }
    ctx.textAlign = "center";
    const ticks = Math.min(keys.length, w > 500 ? 7 : 4);
    Array.from({ length: ticks }, (_, i) => Math.round(i * (keys.length - 1) / Math.max(ticks - 1, 1)))
      .forEach((i, j) => {
        if (j === 0) ctx.textAlign = "left";
        else if (j === ticks - 1) ctx.textAlign = "right";
        else ctx.textAlign = "center";
        const label = options.tick?.(keys[i]) || (keys[i].length === 10 ? keys[i].slice(5) : keys[i]);
        ctx.fillText(label, j === 0 ? left : j === ticks - 1 ? right : x(i), h - 8);
      });
    for (const s of visible) {
      if (s.type === "bar" || s.type === "range") {
        const barWidth = Math.max(1.2, Math.min(step * .68, 28));
        keys.forEach((k, i) => {
          const p = s.values.get(k);
          if (!Number.isFinite(p?.[1])) return;
          if (s.type === "bar") {
            const a = y(0, s), b = y(p[1], s);
            ctx.fillStyle = s.signed ? (p[1] < 0 ? "#188776" : "#d77064") : s.color;
            ctx.fillRect(x(i) - barWidth / 2, Math.min(a, b), barWidth, Math.max(1, Math.abs(b - a)));
          } else if (p.slice(1, 4).every(Number.isFinite)) {
            const [close, high, low] = p.slice(1);
            ctx.strokeStyle = ctx.fillStyle = s.color;
            ctx.lineWidth = Math.min(barWidth * .6, 2);
            ctx.beginPath(); ctx.moveTo(x(i), y(high, s)); ctx.lineTo(x(i), y(low, s)); ctx.stroke();
            ctx.fillRect(x(i), y(close, s) - 1, Math.max(barWidth * .65, 2), 2);
          }
        });
        continue;
      }
      const segments = [];
      let run = [];
      keys.forEach((k, i) => {
        const value = s.values.get(k)?.[1];
        if (Number.isFinite(value)) run.push([x(i), y(value, s)]);
        else if (run.length) { segments.push(run); run = []; }
      });
      if (run.length) segments.push(run);
      for (const segment of segments) {
        const path = () => {
          ctx.moveTo(...segment[0]);
          for (const point of segment.slice(1)) ctx.lineTo(...point);
        };
        if (s.area && segment.length > 1) {
          const gradient = ctx.createLinearGradient(0, top, 0, bottom);
          gradient.addColorStop(0, s.color + "34");
          gradient.addColorStop(1, s.color + "03");
          ctx.fillStyle = gradient;
          ctx.beginPath(); path();
          ctx.lineTo(segment.at(-1)[0], bottom); ctx.lineTo(segment[0][0], bottom); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2;
        if (s.dash) ctx.setLineDash([5, 4]);
        ctx.beginPath(); path(); ctx.stroke();
        ctx.setLineDash([]);
        if (segment.length === 1) {
          ctx.fillStyle = s.color;
          ctx.beginPath(); ctx.arc(...segment[0], 3, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    if (hover >= 0) {
      const xx = x(hover);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#799990";
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, bottom); ctx.stroke();
      ctx.setLineDash([]);
      const details = visible.filter(s => Number.isFinite(s.values.get(keys[hover])?.[1]));
      tooltip.replaceChildren();
      const title = document.createElement("strong");
      title.textContent = keys[hover];
      tooltip.append(title);
      for (const line of details) {
        const row = document.createElement("span");
        const value = line.values.get(keys[hover])[1];
        row.textContent = line.name + "  " + (line.format?.(value, line.values.get(keys[hover])) ?? num(value));
        tooltip.append(row);
      }
      tooltip.hidden = !details.length;
      tooltip.style.left = Math.max(0, Math.min(xx + 10, w - tooltip.offsetWidth - 4)) + "px";
    } else tooltip.hidden = true;
  }
  function position(event) {
    if (!dimensions) return -1;
    return Math.min(keys.length - 1, Math.max(0, Math.floor(
      (event.clientX - surface.getBoundingClientRect().left - dimensions.left) / dimensions.step)));
  }
  surface.classList.toggle("clickable", !!options.select);
  surface.onpointermove = event => { hover = position(event); draw(); };
  surface.onpointerleave = () => { hover = -1; draw(); };
  surface.onclick = event => {
    hover = position(event);
    draw();
    if (hover >= 0) options.select?.(keys[hover]);
  };
  surface.onblur = () => { hover = -1; draw(); };
  surface.onkeydown = event => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      hover = Math.max(0, Math.min(keys.length - 1, hover + (event.key === "ArrowRight" ? 1 : -1)));
      draw();
    } else if (event.key === "Enter" && hover >= 0) options.select?.(keys[hover]);
  };
  charts.set(host, { draw, hidden });
  observer.observe(host);
  draw();
}
