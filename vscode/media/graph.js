// The concept graph: a force-directed drawing of RED's notes and their links.
(function () {
  const vscode = acquireVsCodeApi();
  window.addEventListener('error', (e) => vscode.postMessage({ type: 'log', text: `${e.message} (graph.js:${e.lineno})` }));
  const $ = (id) => document.getElementById(id);
  const canvas = $('graph');
  const g = canvas.getContext('2d');
  const DPR = devicePixelRatio || 1;

  const COLORS = { concept: '#e0b341', code: '#4f9dd9', activity: '#c0392b', demo: '#49b07f', path: '#a77bd6' };
  const NAMES = { concept: 'concepts', code: 'notes on code', activity: 'activities', demo: 'demos', path: 'paths & steps' };
  const PRESETS = {
    concepts: ['concept'],
    code: ['concept', 'code'],
    all: ['concept', 'code', 'activity', 'demo', 'path'],
  };

  let data = { nodes: [], edges: [], projects: [] };
  let byKey = new Map();
  let shown = new Set(PRESETS.concepts);
  let hiddenProjects = new Set();
  let visible = [];
  let links = [];
  let selected = null;
  let hover = null;
  let cam = { x: 0, y: 0, k: 1 };
  let heat = 1;
  let dragging = null;
  let panning = null;
  let moved = false;
  let downAt = null;
  // A press that moves less than this is a click, even if the hand shook a little.
  const CLICK_SLOP = 5;
  let query = '';
  let maxDepth = 0;
  const ROW = 200;
  // Keep everything in view while the layout settles, until the user moves the view.
  let autoFit = true;

  // --- data ---------------------------------------------------------------------

  function load(graph, focus) {
    const old = byKey;
    data = graph;
    byKey = new Map();
    for (const n of data.nodes) {
      const prev = old.get(n.key);
      Object.assign(n, prev ? { x: prev.x, y: prev.y, vx: 0, vy: 0 } : seed(n));
      byKey.set(n.key, n);
    }
    // The nodes are new objects now: keep pointing at the same notes.
    if (selected) selected = byKey.get(selected.key) || null;
    if (hover) hover = byKey.get(hover.key) || null;
    dragging = null;
    depthByNeeds();
    degree();
    buildFilters();
    if (focus && byKey.has(focus)) {
      const n = byKey.get(focus);
      if (!shown.has(n.group)) setPreset('all');
      select(n);
    }
    refilter();
    // Refresh the side pane for a kept selection, or clear it if that note is gone.
    if (!focus) select(selected);
  }

  function seed(n) {
    // Start groups apart so the layout settles quickly and readably.
    const i = Object.keys(COLORS).indexOf(n.group);
    const a = (i / 5) * Math.PI * 2 + Math.random();
    const r = n.group === 'concept' ? 60 : 220;
    return { x: Math.cos(a) * r + Math.random() * 80, y: Math.sin(a) * r + Math.random() * 80, vx: 0, vy: 0 };
  }

  // How many prerequisites deep each concept is, for "learning order".
  function depthByNeeds() {
    const needs = new Map();
    for (const e of data.edges) if (e.role === 'needs') (needs.get(e.b) || needs.set(e.b, []).get(e.b)).push(e.a);
    const memo = new Map();
    const depth = (k, stack = new Set()) => {
      if (memo.has(k)) return memo.get(k);
      if (stack.has(k)) return 0;
      stack.add(k);
      const d = Math.max(0, ...(needs.get(k) || []).map((p) => depth(p, stack) + 1));
      stack.delete(k);
      memo.set(k, d);
      return d;
    };
    for (const n of data.nodes) n.depth = n.group === 'concept' ? depth(n.key) : null;
    maxDepth = Math.max(0, ...data.nodes.map((n) => n.depth || 0));
  }

  function degree() {
    for (const n of data.nodes) n.degree = 0;
    for (const e of data.edges) {
      byKey.get(e.a).degree++;
      byKey.get(e.b).degree++;
    }
  }

  function refilter() {
    visible = data.nodes.filter((n) => shown.has(n.group) && !hiddenProjects.has(n.project));
    const on = new Set(visible.map((n) => n.key));
    links = data.edges.filter((e) => on.has(e.a) && on.has(e.b)).map((e) => ({ ...e, s: byKey.get(e.a), t: byKey.get(e.b) }));
    for (const n of visible) n.r = radius(n);
    for (const n of visible) n.linked = false;
    for (const l of links) l.s.linked = l.t.linked = true;
    autoFit = true;
    if (selected && !on.has(selected.key)) select(null);
    heat = Math.max(heat, 0.6);
    legend();
  }

  function radius(n) {
    const base = n.group === 'concept' ? 9 : n.group === 'path' ? 6 : 5;
    return base + Math.min(10, Math.sqrt(n.degree) * 1.4);
  }

  // --- layout ---------------------------------------------------------------------

  function step() {
    if (heat < 0.005 && !dragging) return;
    const order = $('order').checked;
    const n = visible.length;
    for (let i = 0; i < n; i++) {
      const a = visible[i];
      for (let j = i + 1; j < n; j++) {
        const b = visible[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) (dx = Math.random() - 0.5), (dy = Math.random() - 0.5), (d2 = 1);
        const f = (900 * heat) / d2;
        a.vx += dx * f; a.vy += dy * f;
        b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const l of links) {
      const dx = l.t.x - l.s.x;
      const dy = l.t.y - l.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const want = l.role === 'needs' ? 70 : l.role === 'concepts' ? 90 : 110;
      const strength = l.role === 'needs' ? 0.05 : l.role === 'body' ? 0.015 : 0.03;
      const f = ((d - want) / d) * strength * heat;
      l.s.vx += dx * f; l.s.vy += dy * f;
      l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    for (const a of visible) {
      // A gentle pull to the middle keeps islands from drifting away.
      const pull = a.linked ? (order ? 0.012 : 0.004) : 0.02;
      a.vx -= a.x * pull * heat;
      a.vy -= a.y * pull * heat;
      // Foundations at the top, each row needing only the rows above it.
      if (order && a.depth !== null) a.vy += ((a.depth - maxDepth / 2) * ROW - a.y) * 0.25 * Math.max(heat, 0.05);
      if (a === dragging) continue;
      a.vx *= 0.6; a.vy *= 0.6;
      a.x += Math.max(-30, Math.min(30, a.vx));
      a.y += Math.max(-30, Math.min(30, a.vy));
    }
    heat *= 0.985;
  }

  // --- drawing ---------------------------------------------------------------------

  function resize() {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * DPR;
    canvas.height = r.height * DPR;
  }

  function fit(into) {
    if (!visible.length) return;
    const c = into && into.k !== undefined ? into : cam;
    const xs = visible.map((n) => n.x);
    const ys = visible.map((n) => n.y);
    const w = Math.max(...xs) - Math.min(...xs) + 240;
    const h = Math.max(...ys) - Math.min(...ys) + 160;
    c.k = Math.min(canvas.width / DPR / w, canvas.height / DPR / h, 2.5);
    c.x = (Math.max(...xs) + Math.min(...xs)) / 2;
    c.y = (Math.max(...ys) + Math.min(...ys)) / 2;
  }

  const toScreen = (x, y) => [((x - cam.x) * cam.k + canvas.width / DPR / 2) * DPR, ((y - cam.y) * cam.k + canvas.height / DPR / 2) * DPR];
  const toWorld = (sx, sy) => [(sx - canvas.width / DPR / 2) / cam.k + cam.x, (sy - canvas.height / DPR / 2) / cam.k + cam.y];

  function near(n) {
    if (!selected) return true;
    if (n === selected) return true;
    return links.some((l) => (l.s === selected && l.t === n) || (l.t === selected && l.s === n));
  }

  // The best match first: an exact name, then a name that starts with the query, then any.
  function bestMatch() {
    const score = (n) => {
      const id = n.key.split('#').pop().toLowerCase();
      const t = n.title.toLowerCase();
      return id === query || t === query ? 3 : id.startsWith(query) || t.startsWith(query) ? 2 : 1;
    };
    return data.nodes.filter(matches).sort((a, b) => score(b) - score(a) || b.degree - a.degree)[0];
  }

  function matches(n) {
    return query && (n.title.toLowerCase().includes(query) || n.key.toLowerCase().includes(query));
  }

  function draw() {
    step();
    if (autoFit && heat > 0.02 && visible.length) {
      const target = { ...cam };
      fit.call(null, target);
      cam.x += (target.x - cam.x) * 0.15;
      cam.y += (target.y - cam.y) * 0.15;
      cam.k += (target.k - cam.k) * 0.15;
    }
    g.clearRect(0, 0, canvas.width, canvas.height);
    const progress = $('progress').checked;
    for (const l of links) {
      const lit = selected && (l.s === selected || l.t === selected);
      const dim = selected && !lit;
      const [x0, y0] = toScreen(l.s.x, l.s.y);
      const [x1, y1] = toScreen(l.t.x, l.t.y);
      g.globalAlpha = dim ? 0.06 : lit ? 0.95 : l.role === 'body' ? 0.22 : 0.45;
      g.strokeStyle = l.role === 'needs' ? '#e0b341' : lit ? '#ffffff' : '#8a8a8a';
      g.lineWidth = (l.role === 'needs' ? 2 : l.role === 'concepts' ? 1.2 : 0.8) * DPR;
      g.setLineDash(l.role === 'body' ? [4 * DPR, 4 * DPR] : []);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      if (l.role === 'needs') arrow(x0, y0, x1, y1, l.t.r * cam.k * DPR);
    }
    g.setLineDash([]);
    for (const n of visible) {
      const [x, y] = toScreen(n.x, n.y);
      const r = n.r * Math.max(0.6, Math.min(cam.k, 1.6)) * DPR;
      const dim = selected && !near(n);
      g.globalAlpha = dim ? 0.15 : 1;
      g.beginPath();
      if (n.group === 'activity') diamond(x, y, r);
      else if (n.group === 'demo') square(x, y, r);
      else g.arc(x, y, r, 0, Math.PI * 2);
      const unseen = progress && !n.seen && !n.done && !(n.activity && n.activity !== 'new');
      g.fillStyle = unseen ? shade(COLORS[n.group]) : COLORS[n.group];
      g.fill();
      if (progress && (n.done || n.activity === 'passed' || n.activity === 'attempted' || n.activity === 'revealed')) {
        g.lineWidth = 2.5 * DPR;
        g.strokeStyle = '#3fb950';
        g.stroke();
      }
      if (n === selected || n === hover || matches(n)) {
        g.lineWidth = 2.5 * DPR;
        g.strokeStyle = matches(n) && n !== selected ? '#ff5cf0' : '#ffffff';
        g.stroke();
      }
    }
    // Labels: concepts always; everything else when zoomed in, or when it matters.
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (const n of visible) {
      const important = n === selected || n === hover || matches(n) || (selected && near(n));
      if (!important && !(n.group === 'concept' && cam.k > 0.12) && !(cam.k > 1.3)) continue;
      if (selected && !near(n)) continue;
      const [x, y] = toScreen(n.x, n.y);
      const r = n.r * Math.max(0.6, Math.min(cam.k, 1.6)) * DPR;
      g.globalAlpha = 1;
      g.font = `${n.group === 'concept' ? 'bold ' : ''}${11 * DPR}px sans-serif`;
      const label = n.group === 'concept' ? n.title : n.title.length > 34 ? `${n.title.slice(0, 33)}…` : n.title;
      g.lineWidth = 3 * DPR;
      g.strokeStyle = 'rgba(20,20,20,0.85)';
      g.strokeText(label, x, y + r + 2 * DPR);
      g.fillStyle = '#eee';
      g.fillText(label, x, y + r + 2 * DPR);
    }
    g.globalAlpha = 1;
    requestAnimationFrame(draw);
  }

  function arrow(x0, y0, x1, y1, back) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    const ex = x1 - Math.cos(a) * (back + 2 * DPR);
    const ey = y1 - Math.sin(a) * (back + 2 * DPR);
    const s = 7 * DPR;
    g.beginPath();
    g.moveTo(ex, ey);
    g.lineTo(ex - Math.cos(a - 0.45) * s, ey - Math.sin(a - 0.45) * s);
    g.lineTo(ex - Math.cos(a + 0.45) * s, ey - Math.sin(a + 0.45) * s);
    g.closePath();
    g.fillStyle = '#e0b341';
    g.fill();
  }

  function diamond(x, y, r) {
    g.moveTo(x, y - r * 1.2); g.lineTo(x + r * 1.2, y); g.lineTo(x, y + r * 1.2); g.lineTo(x - r * 1.2, y); g.closePath();
  }

  function square(x, y, r) {
    g.rect(x - r, y - r, r * 2, r * 2);
  }

  function shade(hex) {
    const v = parseInt(hex.slice(1), 16);
    const mix = (c) => Math.round(c * 0.7 + 70 * 0.3);
    return `rgb(${mix(v >> 16)},${mix((v >> 8) & 255)},${mix(v & 255)})`;
  }

  // --- interaction -------------------------------------------------------------

  function at(ev) {
    const b = canvas.getBoundingClientRect();
    const [x, y] = toWorld(ev.clientX - b.left, ev.clientY - b.top);
    let best = null;
    let bd = Infinity;
    for (const n of visible) {
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      const reach = (n.r + 6 / cam.k) ** 2;
      if (d < reach && d < bd) (bd = d), (best = n);
    }
    return best;
  }

  canvas.addEventListener('mousedown', (ev) => {
    moved = false;
    downAt = { x: ev.clientX, y: ev.clientY };
    const n = at(ev);
    if (n) dragging = n;
    else panning = { x: ev.clientX, y: ev.clientY, cx: cam.x, cy: cam.y };
  });
  window.addEventListener('mousemove', (ev) => {
    if (downAt && !moved && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) < CLICK_SLOP) return;
    if (downAt && (dragging || panning)) moved = true;
    if (dragging) {
      const b = canvas.getBoundingClientRect();
      [dragging.x, dragging.y] = toWorld(ev.clientX - b.left, ev.clientY - b.top);
      dragging.vx = dragging.vy = 0;
      heat = Math.max(heat, 0.3);
    } else if (panning) {
      cam.x = panning.cx - (ev.clientX - panning.x) / cam.k;
      cam.y = panning.cy - (ev.clientY - panning.y) / cam.k;
    } else if (ev.target === canvas) {
      hover = at(ev);
      canvas.title = hover ? `${hover.title}  (${moduleLabel(hover.project)})\n${hover.summary}` : '';
      canvas.style.cursor = hover ? 'pointer' : 'grab';
    }
  });
  window.addEventListener('mouseup', (ev) => {
    // A click selects what's under it; a click on empty space clears the
    // selection, so the whole graph is shown again.
    if (downAt && !moved) select(at(ev));
    if (moved && panning) autoFit = false;
    dragging = null;
    panning = null;
    downAt = null;
  });
  canvas.addEventListener('dblclick', (ev) => {
    const n = at(ev);
    if (n) vscode.postMessage({ type: 'open', key: n.key });
  });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    autoFit = false;
    const b = canvas.getBoundingClientRect();
    const [wx, wy] = toWorld(ev.clientX - b.left, ev.clientY - b.top);
    cam.k = Math.max(0.15, Math.min(5, cam.k * Math.exp(-ev.deltaY * 0.0015)));
    const [nx, ny] = toWorld(ev.clientX - b.left, ev.clientY - b.top);
    cam.x += wx - nx;
    cam.y += wy - ny;
  }, { passive: false });

  function select(n) {
    selected = n;
    const box = $('detail');
    if (!n) {
      box.innerHTML = '<p class="hint">Click a note to see it and what it\'s connected to. Double-click to open it. Drag to move things, scroll to zoom.</p><div id="legend"></div>';
      legend();
      return;
    }
    const rel = { needs: [], 'needed by': [], uses: [], 'used by': [], 'asked from': [], activities: [], other: [] };
    for (const e of data.edges) {
      if (e.a !== n.key && e.b !== n.key) continue;
      const other = byKey.get(e.a === n.key ? e.b : e.a);
      const out = e.a === n.key;
      let k = 'other';
      if (e.role === 'needs') k = out ? 'needed by' : 'needs';
      else if (e.role === 'concepts') k = out ? 'uses' : 'used by';
      else if (n.group === 'activity' && e.role === 'ask') k = 'asked from';
      else if (other.group === 'activity' || e.role === 'ask') k = 'activities';
      rel[k].push(other);
    }
    const list = Object.entries(rel).filter(([, v]) => v.length).map(([k, v]) =>
      `<h4>${k} <span class="count">${v.length}</span></h4><ul>${v.sort((a, b) => a.title.localeCompare(b.title)).map((o) =>
        `<li><a data-key="${esc(o.key)}"><span class="dot" style="background:${COLORS[o.group]}"></span>${esc(o.title)}</a>${shown.has(o.group) ? '' : ' <span class="off">(hidden)</span>'}</li>`).join('')}</ul>`).join('');
    const status = n.activity && n.activity !== 'new' ? ` · you: ${n.activity}` : n.done ? ' · done' : n.seen ? ' · seen' : '';
    box.innerHTML = `<div class="kind" style="color:${COLORS[n.group]}">${esc(NAMES[n.group])} · module <b>${esc(moduleLabel(n.project))}</b>${esc(status)}</div>
<h3>${esc(n.title)}</h3><div id="body" class="body"><p>${esc(n.summary)}</p></div>
<div class="buttons"><button id="open">Open note</button>${n.group === 'code' ? '<button id="goto">Go to the code</button>' : ''}</div>${list}`;
    $('open').onclick = () => vscode.postMessage({ type: 'open', key: n.key });
    if ($('goto')) $('goto').onclick = () => vscode.postMessage({ type: 'goto', key: n.key });
    vscode.postMessage({ type: 'detail', key: n.key });
  }

  $('detail').addEventListener('click', (ev) => {
    const a = ev.target.closest('a');
    if (!a) return;
    ev.preventDefault();
    if (a.dataset.key) {
      const n = byKey.get(a.dataset.key);
      if (!shown.has(n.group)) {
        shown.add(n.group);
        syncButtons();
        refilter();
      }
      select(n);
      autoFit = false;
      cam.x = n.x;
      cam.y = n.y;
    } else if ((a.getAttribute('href') || '').startsWith('red:')) {
      const { target, from } = JSON.parse(decodeURIComponent(a.getAttribute('href').slice(4)));
      vscode.postMessage({ type: 'link', target, from });
    }
  });

  function setPreset(name) {
    shown = new Set(PRESETS[name]);
    for (const b of document.querySelectorAll('[data-preset]')) b.classList.toggle('on', b.dataset.preset === name);
    syncButtons();
    refilter();
    heat = 1;
  }
  for (const b of document.querySelectorAll('[data-preset]')) b.onclick = () => setPreset(b.dataset.preset);

  function moduleLabel(name) {
    const m = (data.modules || []).find((x) => x.name === name);
    return m ? m.name : name;
  }

  function buildFilters() {
    const box = $('filters');
    box.innerHTML = '<span class="label">Kinds</span>' + Object.keys(COLORS).map((k) =>
      `<label class="kind"><input type="checkbox" data-group="${k}"><span class="dot" style="background:${COLORS[k]}"></span>${NAMES[k]}</label>`).join('');
    syncButtons();
    for (const c of box.querySelectorAll('[data-group]')) {
      c.onchange = () => {
        if (c.checked) shown.add(c.dataset.group);
        else shown.delete(c.dataset.group);
        for (const b of document.querySelectorAll('[data-preset]')) b.classList.remove('on');
        refilter();
      };
    }
    buildModules();
  }

  // The modules dropdown: every RED project found, to show or hide.
  function buildModules() {
    const mods = data.modules || [];
    for (const m of [...hiddenProjects]) if (!mods.some((x) => x.name === m)) hiddenProjects.delete(m);
    const on = mods.filter((m) => !hiddenProjects.has(m.name)).length;
    $('modulesButton').textContent = `Modules: ${on === mods.length ? 'all' : `${on} of ${mods.length}`} ▾`;
    const list = $('modulesList');
    list.innerHTML = `<div class="menuActions"><a data-mods="all">Show all</a> · <a data-mods="none">Hide all</a></div>` +
      mods.map((m) => `<label title="${esc(m.title)}"><input type="checkbox" data-module="${esc(m.name)}" ${hiddenProjects.has(m.name) ? '' : 'checked'}>
<span class="modName">${esc(m.name)}</span><span class="modInfo">${m.notes} notes${m.inWorkspace ? '' : ' · outside this folder'}</span></label>`).join('');
    for (const c of list.querySelectorAll('[data-module]')) {
      c.onchange = () => {
        if (c.checked) hiddenProjects.delete(c.dataset.module);
        else hiddenProjects.add(c.dataset.module);
        buildModules();
        refilter();
      };
    }
    for (const a of list.querySelectorAll('[data-mods]')) {
      a.onclick = () => {
        hiddenProjects = a.dataset.mods === 'none' ? new Set(mods.map((m) => m.name)) : new Set();
        buildModules();
        refilter();
      };
    }
  }

  $('modulesButton').addEventListener('click', (ev) => {
    ev.stopPropagation();
    $('modulesList').classList.toggle('open');
  });
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest || !ev.target.closest('#modules')) $('modulesList').classList.remove('open');
  });

  function syncButtons() {
    for (const c of document.querySelectorAll('[data-group]')) c.checked = shown.has(c.dataset.group);
  }

  function legend() {
    const box = $('legend');
    if (!box) return;
    const count = (k) => visible.filter((n) => n.group === k).length;
    box.innerHTML = `<h4>Showing ${visible.length} notes, ${links.length} links</h4><ul class="legend">` +
      Object.keys(COLORS).filter((k) => shown.has(k)).map((k) => `<li><span class="dot" style="background:${COLORS[k]}"></span>${NAMES[k]} (${count(k)})</li>`).join('') +
      '<li><span class="line needs"></span>prerequisite (arrow points to what needs it)</li><li><span class="line uses"></span>uses a concept, or is about</li><li><span class="line body"></span>mentioned in passing</li>' +
      '<li><span class="ring"></span>you\'ve done it · faded: not seen yet</li></ul>';
  }

  $('search').addEventListener('input', (ev) => {
    query = ev.target.value.trim().toLowerCase();
    const hit = query && bestMatch();
    if (hit) {
      if (!shown.has(hit.group)) (shown.add(hit.group), syncButtons(), refilter());
      cam.x = hit.x;
      cam.y = hit.y;
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ev.target !== $('search')) select(null);
  });
  $('search').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const hit = query && bestMatch();
      if (hit) select(hit);
    }
  });
  $('order').onchange = () => { heat = 1; autoFit = true; if ($('order').checked) for (const n of visible) if (n.depth !== null) n.y = (n.depth - maxDepth / 2) * ROW; };
  $('fit').onclick = () => { autoFit = true; heat = Math.max(heat, 0.05); fit(); };

  window.addEventListener('message', ({ data: m }) => {
    if (m.type === 'graph') load(m.graph, m.focus);
    if (m.type === 'detail' && selected && selected.key === m.key && $('body')) $('body').innerHTML = m.html;
  });
  // The canvas's box changes with the panes around it, not only with the window.
  new ResizeObserver(() => { resize(); autoFit = true; heat = Math.max(heat, 0.05); }).observe($('wrap'));

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  resize();
  requestAnimationFrame(draw);
  vscode.postMessage({ type: 'ready' });
})();
