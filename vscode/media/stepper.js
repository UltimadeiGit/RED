// The graph stepper: draws nodes that have a position (cells of a grid, say) as
// hexagons, coloured by an attribute, with what is attached to them, and lets
// you drive the real program behind them.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const canvas = $('view');
  const g = canvas.getContext('2d');
  let config = null;
  let state = null;
  let placed = [];      // { id, x, y, node }
  let attached = new Map(); // node id -> class of the thing on it
  let arrows = [];      // [[from, to]]
  let changedAt = new Map();
  let view = { scale: 10, ox: 0, oy: 0 };
  let hover = null;

  function resize() {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * devicePixelRatio;
    canvas.height = r.height * devicePixelRatio;
    fit();
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  function fit() {
    if (!placed.length) return;
    const xs = placed.map((p) => p.x);
    const ys = placed.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = 2;
    view.scale = Math.min(canvas.width / (x1 - x0 + pad * 2), canvas.height / (y1 - y0 + pad * 2));
    view.ox = canvas.width / 2 - ((x0 + x1) / 2) * view.scale;
    view.oy = canvas.height / 2 - ((y0 + y1) / 2) * view.scale;
  }

  const sx = (x) => x * view.scale + view.ox;
  const sy = (y) => y * view.scale + view.oy;

  function hex(cx, cy, r) {
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = ((k + 0.5) / 6) * Math.PI * 2;
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
  }

  function draw() {
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (!state) return;
    const r = 1.12 * view.scale;
    const now = performance.now();
    const color = config.color || {};
    const mark = config.mark || {};
    for (const p of placed) {
      const v = p.node.attrs[color.attr];
      hex(sx(p.x), sy(p.y), r);
      g.fillStyle = (color.values && color.values[String(v)]) || '#888';
      g.fill();
      const since = now - (changedAt.get(p.id) || -1e9);
      g.lineWidth = since < 1500 ? 2.5 * devicePixelRatio : 0.6 * devicePixelRatio;
      g.strokeStyle = since < 1500 ? '#e74c3c' : 'rgba(0,0,0,0.35)';
      g.stroke();
      const thing = attached.get(p.id);
      if (thing) {
        g.beginPath();
        g.arc(sx(p.x), sy(p.y), r * 0.45, 0, Math.PI * 2);
        g.fillStyle = (config.attached.colors || {})[thing] || '#333';
        g.fill();
      }
      const m = mark.attr && p.node.attrs[mark.attr];
      if (m) {
        g.fillStyle = '#c0392b';
        g.font = `bold ${Math.max(9, r * 0.9)}px sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(m), sx(p.x), sy(p.y));
      }
    }
    const at = new Map(placed.map((p) => [p.id, p]));
    g.strokeStyle = '#c0392b';
    g.fillStyle = '#c0392b';
    g.lineWidth = 2 * devicePixelRatio;
    for (const [a, b] of arrows) {
      const p = at.get(a);
      const q = at.get(b);
      if (!p || !q) continue;
      const [x0, y0, x1, y1] = [sx(p.x), sy(p.y), sx(q.x), sy(q.y)];
      const ang = Math.atan2(y1 - y0, x1 - x0);
      const ex = x1 - Math.cos(ang) * r * 0.5;
      const ey = y1 - Math.sin(ang) * r * 0.5;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(ex, ey);
      g.stroke();
      g.beginPath();
      g.moveTo(ex, ey);
      g.lineTo(ex - Math.cos(ang - 0.5) * r * 0.5, ey - Math.sin(ang - 0.5) * r * 0.5);
      g.lineTo(ex - Math.cos(ang + 0.5) * r * 0.5, ey - Math.sin(ang + 0.5) * r * 0.5);
      g.fill();
    }
    if (hover) {
      hex(sx(hover.x), sy(hover.y), r);
      g.strokeStyle = '#fff';
      g.lineWidth = 2 * devicePixelRatio;
      g.stroke();
    }
    if ([...changedAt.values()].some((t) => now - t < 1500)) requestAnimationFrame(draw);
  }

  function nearest(ev) {
    const b = canvas.getBoundingClientRect();
    const x = ((ev.clientX - b.left) * devicePixelRatio - view.ox) / view.scale;
    const y = ((ev.clientY - b.top) * devicePixelRatio - view.oy) / view.scale;
    let best = null;
    let d = 1.2 * 1.2;
    for (const p of placed) {
      const e = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (e < d) (d = e), (best = p);
    }
    return best;
  }

  canvas.addEventListener('mousemove', (ev) => {
    hover = nearest(ev);
    const info = $('info');
    if (hover) {
      const attrs = Object.entries(hover.node.attrs).map(([k, v]) => {
        const name = k === (config.color || {}).attr && config.color.names ? `${v} (${config.color.names[String(v)] || '?'})` : v;
        return `<tr><td>${k}</td><td>${typeof name === 'number' ? +name.toFixed(2) : name}</td></tr>`;
      }).join('');
      const thing = attached.get(hover.id);
      info.innerHTML = `<b>${hover.node.class} n${hover.id}</b>${thing ? `, with a <b>${thing}</b> on it` : ''}<table>${attrs}</table>${config.click ? `<i>Click: ${config.click.label}</i>` : ''}`;
    }
    draw();
  });

  canvas.addEventListener('click', (ev) => {
    const p = nearest(ev);
    if (p && config.click) run(config.click.run.replace('{node}', p.id));
  });

  function run(line, extra = {}) {
    $('status').textContent = `${line}…`;
    vscode.postMessage({ type: 'run', line, ...extra });
  }

  $('command').addEventListener('submit', (e) => {
    e.preventDefault();
    const line = $('line').value.trim();
    if (line) run(line, line.startsWith('find ') ? { arrows: line.split(/\s+/).slice(2, 4) } : {});
  });

  function setup() {
    const bar = $('bar');
    bar.innerHTML = '';
    for (const b of config.buttons || []) {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.onclick = () => run(b.run, { repeat: b.repeat, arrows: b.arrows });
      bar.appendChild(el);
    }
    const clear = document.createElement('button');
    clear.textContent = 'Clear arrows';
    clear.onclick = () => { arrows = []; draw(); };
    bar.appendChild(clear);
    const c = config.color || {};
    $('legend').innerHTML = Object.entries(c.values || {}).map(([v, col]) =>
      `<span class="swatch" style="background:${col}"></span>${(c.names || {})[v] || v} `).join('') +
      Object.entries((config.attached || {}).colors || {}).map(([k, col]) =>
        `<span class="dot" style="background:${col}"></span>${k} `).join('') +
      (config.mark ? `<br><b style="color:#c0392b">n</b>: ${config.mark.label || config.mark.attr}` : '');
  }

  window.addEventListener('message', ({ data: m }) => {
    if (m.type === 'config') {
      config = m.config;
      setup();
    }
    if (m.type === 'state') {
      state = m.state;
      const lay = config.layout;
      placed = state.nodes.filter((n) => n.class === lay.class)
        .map((n) => ({ id: n.id, x: n.attrs[lay.x], y: n.attrs[lay.y], node: n }));
      const classOf = new Map(state.nodes.map((n) => [n.id, n.class]));
      attached = new Map();
      if (config.attached) {
        for (const [cls, from, to] of state.edges) if (cls === config.attached.edge) attached.set(to, classOf.get(from));
      }
      const t = performance.now();
      for (const id of m.changed) changedAt.set(id, t);
      if (m.changed.length) arrows = [];
      const fired = {};
      for (const f of m.history) fired[f.rule] = (fired[f.rule] || 0) + 1;
      if (Object.keys(fired).length) {
        const li = document.createElement('li');
        li.textContent = Object.entries(fired).map(([r, n]) => (n > 1 ? `${r} ×${n}` : r)).join(', ');
        $('history').prepend(li);
      }
      if (!view.fitted) (resize(), (view.fitted = true));
      draw();
    }
    if (m.type === 'matches') {
      const [a, b] = m.arrows || [];
      arrows = a && b ? m.matches.map((x) => [x[a] && x[a].node, x[b] && x[b].node]) : [];
      const counts = {};
      if (b) for (const x of m.matches) counts[x[b].node] = (counts[x[b].node] || 0) + 1;
      const twice = Object.values(counts).filter((n) => n > 1).length;
      $('status').textContent = `${m.line}: ${m.matches.length} match(es)${twice ? `; ${twice} node(s) are the ${b} of more than one match` : ''}. Nothing has been applied.`;
      draw();
    }
    if (m.type === 'status') $('status').textContent = m.text;
    if (m.type === 'log') {
      const log = $('log');
      log.textContent = (log.textContent + m.text).slice(-4000);
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
