"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const { Design, palette, add, sub, times, length, clamp, faceSize, position, turn, snap, constrain } = Wood;
  const axes = { w: "width", h: "length", l: "height" };
  const unitSize = () => state.unit === "in" ? 25.4 : 1;
  const initial = () => ({
    stock: { w: 300, h: 300, l: 300 }, shape: "Cube", unit: "mm", projectName: "Cutting Board", design: new Design(),
    steps: { w: 0, h: 0, l: 0 }, slots: new Map(), active: null, face: "Top", pulled: false,
    mode: 0, spreads: { 1: 35, 2: 35, 3: 35, 8: 35 }, hideGrid: false, hideMeasurements: false, gridDims: true, designDims: true,
    shading: true, showLight: true, hideTexture: false, finish: "matte", oilFinish: false, lightDirection: 140, lightElevation: 38,
    chamfer: false, chamferFace: "Top", chamferFaces: {}, chamferTypes: {}
  });
  let state = initial(), selectedDeck = null;
  let renderedDesign = state.design.copy();
  let renderedOverrides = new Map();
  const pendingDeckFaces = new Map();
  let assembledPreview = null, chamferFrame = 0, chamferIdle = 0;
  let tool = "pencil", wood = 1;
  const toolMark = () => tool === "saw" ? Wood.Saw : tool === "knife" ? Wood.Slice : Wood.Pencil;
  let themeColors = {};
  const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const format = value => {
    const size = value / unitSize();
    return ((state.unit === "in" && Wood.inchFraction(size)) || numberFormat.format(size)) + " " + state.unit;
  };
  const faceFormat = (value, withUnit = true) =>
    Math.round(value / unitSize()) + (withUnit ? " " + state.unit : "");
  const design = () => state.slots.get(state.active)?.design || state.design;
  function markPaintPending() {
    $("render-view").textContent = "Render •";
    $("render-view").title = "Apply pending face edits across the deck";
  }
  function editableDesign() {
    pendingDeckFaces.set(state.face === "Bottom" ? "Top" : state.face, state.active);
    if (!state.active) return state.design;
    const slot = state.slots.get(state.active) || { rotation: 0 };
    if (!slot.design) slot.design = state.design.copy();
    state.slots.set(state.active, slot);
    return slot.design;
  }
  function updateFaceGeometry() {
    const outdated = d => Object.keys(state.stock).some(axis => d.stock[axis] !== state.stock[axis]);
    if (outdated(state.design)) state.design = state.design.resize(state.stock);
    for (const slot of state.slots.values()) if (slot.design && outdated(slot.design)) slot.design = slot.design.resize(state.stock);
    editor.cancel();
    render(true);
  }
  function commitRender(keepZoom = true) {
    Wood.applyDeckFaces(state.design, state.slots, pendingDeckFaces);
    renderedDesign = state.design.copy();
    renderedOverrides = new Map([...state.slots].filter(([, slot]) => slot.design)
      .map(([id, slot]) => [id, slot.design.copy()]));
    $("render-view").textContent = "Render";
    $("render-view").title = "Redraw the 3D view";
    render(keepZoom);
  }
  function withRenderedColors(live, palette) {
    const result = live.copy();
    for (const [face, board] of Object.entries(result.boards)) {
      const source = palette.board(face);
      board.triangles.forEach((triangle, i) => {
        const index = (triangle.row * source.xExtent / 2 + triangle.column) * 4 + i % 4;
        triangle.wood = triangle.column < source.xExtent / 2 && triangle.row < source.yExtent / 2
          ? source.triangles[index].wood : Wood.isSide(face) ? -1 : 0;
      });
    }
    return result;
  }

  class FaceEditor {
    constructor(canvas) {
      this.canvas = canvas;
      this.context = canvas.getContext("2d");
      this.reset();
      new ResizeObserver(() => this.draw()).observe(canvas);
      canvas.addEventListener("contextmenu", event => event.preventDefault());
      canvas.addEventListener("pointerdown", event => this.down(event));
      canvas.addEventListener("pointermove", event => this.move(event));
      canvas.addEventListener("pointerup", event => this.up(event));
      canvas.addEventListener("pointercancel", () => { this.drag = null; this.draw(); });
      canvas.addEventListener("pointerleave", () => { this.hover = this.tab = null; this.draw(); });
      canvas.addEventListener("keydown", event => {
        if (event.key === "Escape") { this.cancel(); this.draw(); }
      });
      canvas.addEventListener("wheel", event => {
        event.preventDefault();
        this.zoom = clamp(this.zoom * Math.exp(-event.deltaY * 0.001), 0.4, 8);
        this.draw();
      }, { passive: false });
    }
    cancel() { this.anchor = this.hover = this.tab = this.drag = null; }
    requestDraw() {
      if (this.pending) return;
      this.pending = true;
      requestAnimationFrame(() => { this.pending = false; this.draw(); });
    }
    reset() { this.zoom = 1; this.pan = [0, 0]; this.last = null; this.cancel(); this.draw(); }
    size() { return faceSize(state.face, state.stock); }
    board() { return design().board(state.face); }
    plane() {
      const width = this.canvas.clientWidth, height = this.canvas.clientHeight, physical = this.size();
      const scale = this.zoom * Math.max(0.0001, Math.min((width - 94) / physical[0], (height - 104) / physical[1]));
      const w = physical[0] * scale, h = physical[1] * scale;
      return { x: (width - w) / 2 + this.pan[0], y: (height - h) / 2 + this.pan[1], w, h };
    }
    screen(point, plane = this.plane()) {
      const [x, y] = this.board().normalized(point);
      return [plane.x + x * plane.w, plane.y + y * plane.h];
    }
    model(point, plane = this.plane()) {
      return this.board().fromNormalized([(point[0] - plane.x) / plane.w, (point[1] - plane.y) / plane.h]);
    }
    point(event) {
      const rect = this.canvas.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top];
    }
    gridTab(point) {
      const plane = this.plane(), n = this.board();
      const [x, y] = snap(this.model(point, plane), n, true), [sx, sy] = this.screen([x, y], plane);
      const [px, py] = point;
      if (x > 0 && x < n.xExtent && Math.abs(px - sx) <= 10 && py >= plane.y - 22 && py <= plane.y + 15)
        return { vertical: true, coordinate: x, box: [sx - 10, plane.y - 21, 20, 20] };
      if (y > 0 && y < n.yExtent && Math.abs(py - sy) <= 10 && px >= plane.x - 22 && px <= plane.x + 15)
        return { vertical: false, coordinate: y, box: [plane.x - 21, sy - 10, 20, 20] };
      return null;
    }
    down(event) {
      const point = this.point(event), n = this.board();
      const model = this.model(point);
      this.canvas.focus({ preventScroll: true });
      if (event.button === 1 || (event.button === 2 && tool !== "fill")) {
        this.anchor = null;
        this.drag = { mode: event.button === 1 ? "pan" : "erase", start: point, point };
        this.canvas.setPointerCapture(event.pointerId);
        this.draw();
        event.preventDefault();
        return;
      }
      if (event.button === 2) {
        this.cancel();
        if (tool === "fill" && this.board().at(model) >= 0) {
          editableDesign().fillRegion(state.face, model, wood);
          markPaintPending();
          this.draw();
        } else {
          this.draw();
        }
        return;
      }
      if (event.button !== 0) return;
      const tab = this.gridTab(point);
      if (tab && point[0] >= tab.box[0] && point[0] <= tab.box[0] + tab.box[2] &&
        point[1] >= tab.box[1] && point[1] <= tab.box[1] + tab.box[3]) {
        this.anchor = null;
        const edited = editableDesign();
        if (Wood.isSide(state.face))
          pendingDeckFaces.set(tab.vertical ? "Top" : "Height slices", state.active);
        edited.slice(state.face, tab.vertical, tab.coordinate);
        render(true);
        return;
      }
      if (!this.anchor && model.some((v, axis) => v < -0.12 || v > (axis ? n.yExtent : n.xExtent) + 0.12)) return;
      if (tool === "fill") {
        if (this.board().at(model) >= 0) {
          editableDesign().board(state.face).paint(model, event.shiftKey ? (Wood.isSide(state.face) ? -1 : 0) : wood);
          markPaintPending();
        }
      } else if (!this.anchor) {
        this.anchor = snap(model, n);
      } else {
        const end = constrain(this.anchor, snap(model, n), n);
        if (length(sub(end, this.anchor))) {
          const changed = editableDesign().board(state.face).mark(this.anchor, end, toolMark(), event.shiftKey);
          this.last = this.measure(this.anchor, end);
          this.anchor = null;
          if (changed) render(true);
        }
        this.hover = end;
      }
      this.draw();
    }
    move(event) {
      const point = this.point(event);
      if (this.drag) {
        if (this.drag.mode === "pan") this.pan = add(this.pan, sub(point, this.drag.point));
        this.drag.point = point;
      } else {
        const n = this.board();
        this.tab = this.gridTab(point);
        const model = this.model(point);
        const target = snap(model, n);
        this.hover = this.anchor ? constrain(this.anchor, target, n) :
          model.every((value, axis) => value >= 0 && value <= (axis ? n.yExtent : n.xExtent)) ? target : null;
      }
      this.requestDraw();
    }
    up(event) {
      const drag = this.drag;
      this.drag = null;
      if (drag?.mode === "erase" && this.erase(drag.start, this.point(event))) render(true);
      if (drag) this.draw();
    }
    erase(start, end) {
      const delta = sub(end, start), span = length(delta);
      const click = span < 5;
      const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
      const board = this.board();
      const marks = [Wood.Pencil, Wood.Slice, Wood.Saw].flatMap(kind =>
        board.strokes(kind).map(edge => ({ edge, kind })));
      for (const edge of design().gridLines(state.face)) marks.push({ edge, kind: Wood.Grid });
      const hit = [];
      for (const { edge, kind } of marks) {
        const [a, b] = edge.map(point => this.screen(point));
        const direction = sub(b, a), offset = sub(start, a);
        const size = length(direction);
        if (!size) continue;
        if (click) {
          const along = clamp(Wood.dot(offset, direction) / (size * size), 0, 1);
          const gap = length(sub(offset, times(direction, along)));
          if (gap <= 8) hit.push({ edge, kind, gap });
        } else {
          const area = cross(delta, direction);
          if (Math.abs(area) < 1e-8 || Math.abs(Wood.dot(delta, direction)) > 0.55 * span * size) continue;
          const t = cross(times(offset, -1), direction) / area;
          const u = cross(times(offset, -1), delta) / area;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1) hit.push({ edge, kind, gap: 0 });
        }
      }
      if (!hit.length) return;
      const nearest = Math.min(...hit.map(item => item.gap)), edited = editableDesign();
      const removedGrid = new Set();
      for (const { edge: [a, b], kind, gap } of hit) {
        if (gap > nearest + 0.75) continue;
        if (kind !== Wood.Grid || !Wood.isSide(state.face)) {
          edited.board(state.face).mark(a, b, kind, true);
          continue;
        }
        const vertical = a[0] === b[0], coordinate = vertical ? a[0] : a[1];
        const name = [vertical, coordinate].join(":");
        if (removedGrid.has(name)) continue;
        removedGrid.add(name);
        pendingDeckFaces.set(vertical ? "Top" : "Height slices", state.active);
        edited.slice(state.face, vertical, coordinate);
      }
      this.last = null;
      return true;
    }
    measure(a, b) {
      const [w, h] = this.size(), n = this.board();
      const delta = sub(n.normalized(b), n.normalized(a));
      return Math.hypot(delta[0] * w, delta[1] * h);
    }
    draw() {
      const c = this.context, width = this.canvas.clientWidth, height = this.canvas.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(width * dpr)) this.canvas.width = Math.round(width * dpr);
      if (this.canvas.height !== Math.round(height * dpr)) this.canvas.height = Math.round(height * dpr);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, width, height);
      const plane = this.plane(), board = this.board();
      const ruling = board.ruling;
      const p = point => this.screen(point, plane);
      const line = (a, b) => { c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); };
      const markedLine = (a, b, color, dashed) => {
        c.setLineDash(dashed ? [10, 6] : []);
        c.lineWidth = 4.5; c.strokeStyle = "#273333"; line(a, b);
        c.lineWidth = 2.5; c.strokeStyle = color; line(a, b);
        c.setLineDash([]);
      };
      for (const triangle of board.triangles) {
        const pixels = triangle.points.map(p);
        c.fillStyle = palette[design().color(state.face, triangle)][1];
        c.strokeStyle = c.fillStyle; c.lineWidth = 0.55;
        c.beginPath();
        c.moveTo(...pixels[0]); c.lineTo(...pixels[1]); c.lineTo(...pixels[2]); c.closePath(); c.fill(); c.stroke();
      }
      c.lineWidth = 1;
      c.strokeStyle = "#77786d40";
      for (let y = 0; y < board.yExtent; y += 2) {
        for (let x = 0; x < board.xExtent; x += 2) {
          line(p([x, y]), p([x + 2, y + 2]));
          line(p([x + 2, y]), p([x, y + 2]));
        }
      }
      c.strokeStyle = "#77786d77";
      for (let x = 2; x < board.xExtent; x += 2) line(p([x, 0]), p([x, board.yExtent]));
      for (let y = 2; y < board.yExtent; y += 2) line(p([0, y]), p([board.xExtent, y]));
      c.strokeStyle = "#34413c";
      c.strokeRect(plane.x, plane.y, plane.w, plane.h);
      for (const [flag, color, dashed] of [[Wood.Pencil, Wood.lineColors.pencil, false], [Wood.Slice, Wood.lineColors.knife, true], [Wood.Saw, Wood.lineColors.saw, true]]) {
        for (const [a, b] of board.strokes(flag)) markedLine(p(a), p(b), color, dashed);
      }
      for (const [a, b] of design().gridLines(state.face)) markedLine(p(a), p(b), Wood.lineColors.grid, true);
      if (this.hover && tool !== "fill" && !this.tab) {
        const point = p(this.hover);
        const color = Wood.lineColors[tool];
        if (this.anchor) {
          markedLine(p(this.anchor), point, color, tool !== "pencil");
        }
        c.fillStyle = color; c.strokeStyle = "#273333"; c.lineWidth = 1.5;
        c.beginPath(); c.arc(...point, 3.5, 0, 2 * Math.PI); c.fill(); c.stroke();
      }
      if (this.drag?.mode === "erase") {
        c.strokeStyle = "#a54d40";
        c.setLineDash([5, 4]); line(this.drag.start, this.drag.point); c.setLineDash([]);
      }
      c.font = "12px system-ui";
      c.textAlign = "center"; c.textBaseline = "middle";
      if (state.gridDims) {
        const [w, h] = this.size();
        c.fillStyle = c.strokeStyle = themeColors.ruler || "#37423a";
        c.lineWidth = 1;
        const right = plane.x + plane.w, bottom = plane.y + plane.h;
        ruling.columns.forEach((value, i) => {
          const x = plane.x + value / w * plane.w;
          line([x, plane.y - 4], [x, plane.y]); line([x, bottom], [x, bottom + 4]);
          if (i === ruling.columns.length - 1 || i % Math.max(1, Math.ceil(40 * ruling.columns.length / plane.w)) === 0)
            c.fillText(faceFormat(value, false), x, bottom + 13);
        });
        ruling.rows.forEach((value, i) => {
          const y = plane.y + value / h * plane.h;
          line([plane.x - 4, y], [plane.x, y]); line([right, y], [right + 4, y]);
          if (i === ruling.rows.length - 1 || i % Math.max(1, Math.ceil(25 * ruling.rows.length / plane.h)) === 0) {
            c.textAlign = "right"; c.fillText(faceFormat(value, false), plane.x - 7, y); c.textAlign = "center";
          }
        });
        c.fillText(faceFormat(w), plane.x + plane.w / 2, plane.y - 30);
        c.save(); c.translate(plane.x + plane.w + 23, plane.y + plane.h / 2);
        c.rotate(-Math.PI / 2); c.fillText(faceFormat(h), 0, 0); c.restore();
      }
      if (state.designDims) {
        for (const [a, b] of board.strokes()) {
          const point = times(add(p(a), p(b)), 0.5), label = faceFormat(this.measure(a, b));
          const w = c.measureText(label).width + 8;
          c.fillStyle = themeColors.designLabel || "#fcf8ee"; c.fillRect(point[0] - w / 2, point[1] - 18, w, 16);
          c.fillStyle = themeColors.designText || "#2b3730"; c.fillText(label, point[0], point[1] - 10);
        }
      }
      if (this.tab) {
        const [x, y, w, h] = this.tab.box;
        c.fillStyle = "#273333"; c.fillRect(x, y, w, h);
        c.fillStyle = Wood.lineColors.grid; c.fillText("+", x + w / 2, y + h / 2);
      }
      const grid = faceFormat(ruling.pitch);
      const stroke = this.anchor && this.hover ? this.measure(this.anchor, this.hover) : this.last;
      $("face-status").textContent = [state.gridDims ? "Grid spacing " + grid : "",
        state.designDims && stroke !== null ? "Line " + faceFormat(stroke) : ""].filter(Boolean).join(" · ");
    }
  }

  const editor = new FaceEditor($("face"));
  const viewport = new View3D.Viewport($("prism"), $("overlay"), (tile, face) => {
    if (state.pulled) return;
    state.active = tile?.id || null;
    state.face = tile ? face : "Top";
    editor.cancel(); editor.last = null;
    render();
  });
  viewport.moveLight = (dx, dy) => {
    state.lightDirection = (Math.round(state.lightDirection + dx) % 360 + 360) % 360;
    state.lightElevation = clamp(Math.round(state.lightElevation + dy), 0, 180);
    syncLightInputs();
    render();
  };
  $("renderer").textContent = viewport.gpu.gl ? "WebGL" : "Canvas 3D preview";

  function measurementLabels(size) {
    const w = size.w / 2, h = size.h / 2, l = size.l / 2;
    return [
      { point: [0, -l, h], text: format(size.w), nudge: [0, -13] },
      { point: [0, l, h], text: format(size.w), nudge: [0, -13] },
      { point: [-w, 0, h], text: format(size.l), nudge: [-15, 0] },
      { point: [w, 0, h], text: format(size.l), nudge: [15, 0] },
      { point: [-w, -l, 0], text: "L " + format(size.h), nudge: [-20, 0] }
    ];
  }
  function finishPreview(base, size, chosen, interactive = false) {
    const model = state.chamfer ? View3D.chamfer(base, size, state.chamferFaces, state.chamferTypes, interactive) : base;
    const preview = { ...model, lines: model.lines.slice() };
    if (chosen) View3D.outline(preview, chosen);
    if (state.chamfer) View3D.markChamferFace(preview, size, state.chamferFace);
    return preview;
  }
  function redrawChamfer(interactive = false) {
    if (!assembledPreview || state.pulled) return;
    const { base, size, chosen, annotations } = assembledPreview;
    viewport.set(finishPreview(base, size, chosen, interactive), size, annotations, true);
  }
  function queueChamfer() {
    if (!chamferFrame) chamferFrame = requestAnimationFrame(() => {
      chamferFrame = 0;
      redrawChamfer(true);
    });
    clearTimeout(chamferIdle);
    chamferIdle = setTimeout(finishChamfer, 150);
  }
  function finishChamfer() {
    clearTimeout(chamferIdle);
    if (chamferFrame) cancelAnimationFrame(chamferFrame);
    chamferFrame = 0;
    redrawChamfer();
  }
  function render(keepZoom = false) {
    const template = withRenderedColors(state.design, renderedDesign);
    const poses = new Map([...state.slots].map(([id, slot]) => [id, {
      rotation: slot.rotation || 0,
      design: slot.design ? withRenderedColors(slot.design, renderedOverrides.get(id) || renderedDesign) : null
    }]));
    const visibleDesign = poses.get(state.active)?.design || template;
    selectedDeck = View3D.buildDeck(template, state.stock, state.steps, poses, !state.hideGrid);
    let chosen = selectedDeck.tiles.find(tile => tile.id === state.active && tile.full);
    if (!chosen && state.active && !state.pulled) { state.active = null; state.face = "Top"; }
    let mesh = selectedDeck, size = selectedDeck.size, annotations = [];
    const gridExplode = state.pulled && Boolean(state.mode & Wood.Grid);
    if (state.pulled) {
      const stock = state.stock;
      const model = View3D.prism(visibleDesign, stock, {
        mode: state.mode, spread: (state.spreads[state.mode] || 0) / 35, guides: !state.hideGrid
      });
      mesh = { triangles: [], lines: [], count: model.count };
      size = stock;
      const center = View3D.centered(stock), rotation = state.slots.get(state.active)?.rotation || 0;
      const transform = View3D.mergeMesh(mesh, model, times(center, -1), rotation, center);
      if (state.mode && (state.gridDims || gridExplode)) {
        annotations.push(...model.pieceEdges.map(label => ({
          ends: label.ends?.map(transform), opposite: label.opposite?.map(transform),
          alternatives: label.alternatives?.map(pair => pair.map(transform)),
          center: transform(label.center), text: format(label.length)
        })));
      }
      if (state.designDims && (!state.mode || !(state.gridDims || gridExplode))) {
        annotations.push(...model.designLabels.filter(label => label.face === state.face)
          .map(label => ({ point: transform(label.point), text: format(label.length), nudge: [0, 12] })));
      }
    } else {
      if (state.designDims && (chosen || !Object.values(state.steps).some(Boolean))) {
        const stock = state.stock, center = View3D.centered(stock), board = visibleDesign.board(state.face);
        const translation = chosen?.translation || times(center, -1);
        for (const [a, b] of board.strokes()) {
          const start = position(state.face, a, stock, board), end = position(state.face, b, stock, board);
          const local = times(add(start, end), 0.5);
          annotations.push({ point: add(add(turn(sub(local, center), chosen?.rotation || 0), center), translation),
            text: format(length(sub(start, end))), nudge: [0, -12] });
        }
      }
    }
    if (state.gridDims && (!state.pulled || !state.mode)) annotations.unshift(...measurementLabels(size));
    const visibleLabels = state.hideMeasurements ? [] : annotations;
    assembledPreview = state.pulled ? null : { base: mesh, size, chosen, annotations: visibleLabels };
    if (assembledPreview) mesh = finishPreview(mesh, size, chosen);
    viewport.setAppearance({ shading: state.shading, showLight: state.showLight, hideTexture: state.hideTexture,
      finish: state.finish, oil: state.oilFinish,
      light: View3D.lightVector(state.lightDirection, state.lightElevation) });
    viewport.set(mesh, size, visibleLabels, keepZoom);
    editor.draw();
    $("face-name").textContent = (state.active ? "Selected prism" : "Original") + " · " + state.face + " face";
    $("edit-face").disabled = $("rotate-face").disabled = $("pull").disabled = !state.active;
    $("pull").textContent = state.pulled ? "Put back" : "Pull-out";
    $("chamfer").disabled = state.pulled;
    $("chamfer-face").disabled = state.pulled;
    $("chamfer-type").disabled = state.pulled;
    $("chamfer-strength").disabled = state.pulled || !state.chamfer;
    $("spread").disabled = !state.mode;
    $("spread").value = state.spreads[state.mode] || 35;
    const formatSize = value => [value.w, value.l, value.h].map((number, i) => ["W", "H", "L"][i] + " " + format(number)).join(" · ");
    $("view-status").textContent = (state.pulled ? mesh.count + " pc · " : mesh.outline ? "Deck outline · " : "") +
      formatSize(size) + (state.pulled && Object.values(state.steps).some(Boolean) ? " | Deck " + formatSize(selectedDeck.size) : "");
    for (const axis of ["w", "h", "l"])
      $(axes[axis] + "-add").textContent = "+" + format(state.steps[axis]);
  }
  function sync() {
    const scale = state.unit === "in" ? 1 / 25.4 : 1;
    for (const axis of ["w", "h", "l"]) {
      const input = $(axes[axis]);
      input.value = Math.round(state.stock[axis] * scale);
      $("deck-" + axes[axis]).value = Number((state.steps[axis] / unitSize()).toFixed(8));
    }
    $("unit").value = state.unit;
    $("divisions").value = state.design.divisions;
    $("hide-grid").checked = state.hideGrid;
    $("hide-measurements").checked = state.hideMeasurements;
    $("shading").checked = state.shading;
    $("show-light").checked = state.showLight;
    $("hide-texture").checked = state.hideTexture;
    $("finish").value = state.finish;
    $("oil-finish").checked = state.oilFinish;
    syncLightInputs();
    $("chamfer-type").value = state.chamferTypes[state.chamferFace] || "flat";
    $("chamfer").checked = state.chamfer;
    $("chamfer-face").value = state.chamferFace;
    $("chamfer-strength").value = state.chamferFaces[state.chamferFace] || 0;
    $("chamfer-strength").disabled = !state.chamfer;
    $("grid-measures").checked = state.gridDims;
    $("design-measures").checked = state.designDims;
    document.querySelector(`[name="shape"][value="${state.shape}"]`).checked = true;
    document.querySelector(`[name="explode"][value="${state.mode}"]`).checked = true;
  }
  function syncLightInputs() {
    $("light-direction").value = state.lightDirection;
    $("light-elevation").value = state.lightElevation;
    $("light-direction-value").textContent = state.lightDirection + "°";
    $("light-elevation-value").textContent = state.lightElevation + "°";
  }
  function chooseTool(value) {
    tool = value;
    for (const name of ["pencil", "fill", "knife", "saw"]) $(name).setAttribute("aria-pressed", String(name === tool));
    editor.cancel(); editor.draw();
  }
  function openPalette(show) { $("palette").hidden = !show; $("fill").setAttribute("aria-expanded", String(show)); }
  function setTheme(theme) {
    if (!["light", "dark", "wintergreen"].includes(theme)) theme = "light";
    document.documentElement.dataset.theme = theme;
    $("theme").value = theme;
    const style = getComputedStyle(document.documentElement);
    const color = name => style.getPropertyValue("--" + name).trim();
    themeColors = { ruler: color("ruler"), designLabel: color("design-label"), designText: color("design-label-text") };
    viewport.setTheme(color("viewport-background"), color("viewport-label"), color("viewport-label-text"));
    editor.draw();
    try { localStorage.setItem("wood-prism-theme", theme); } catch (_) { /* Local files can disable storage. */ }
  }
  for (const [index, [name, color]] of palette.entries()) {
    const button = document.createElement("button"), swatch = document.createElement("span");
    swatch.className = "swatch"; swatch.style.background = color;
    button.append(swatch, document.createTextNode(name));
    button.type = "button";
    button.addEventListener("click", () => { wood = index; chooseTool("fill"); openPalette(false); });
    $("palette").append(button);
  }
  $("pencil").onclick = () => { openPalette(false); chooseTool("pencil"); };
  $("knife").onclick = () => { openPalette(false); chooseTool("knife"); };
  $("saw").onclick = () => { openPalette(false); chooseTool("saw"); };
  $("fill").onclick = () => { chooseTool("fill"); openPalette($("palette").hidden); };
  document.addEventListener("pointerdown", event => { if (!event.target.closest(".color-tool")) openPalette(false); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") openPalette(false); });
  for (const axis of ["w", "h", "l"]) {
    const dimensionInput = $(axes[axis]);
    const readDimension = () => Number(dimensionInput.value.trim().replace(",", "."));
    const applyDimension = value => {
      if (Number.isFinite(value) && value > 0) {
        value = Math.max(1, Math.round(value));
        const millimetres = value * unitSize();
        if (!Number.isFinite(millimetres * 2)) { sync(); return; }
        state.stock[axis] = millimetres;
        if (axis !== "w") state.shape = "Custom";
        if (state.shape !== "Custom") {
          state.stock.l = state.stock.w;
          state.stock.h = state.stock.w * (state.shape === "Cube" ? 1 : 2);
        }
        if (state.stock.w !== state.stock.l) for (const slot of state.slots.values()) slot.rotation = Math.trunc(slot.rotation / 180) * 180;
      }
      sync(); updateFaceGeometry();
    };
    dimensionInput.addEventListener("change", () => applyDimension(readDimension()));
    const stepDimension = delta => {
      const typed = readDimension();
      const current = Math.round(Number.isFinite(typed) && typed > 0 ? typed : state.stock[axis] / unitSize());
      const next = current + delta;
      if (next > 0) applyDimension(next);
    };
    dimensionInput.addEventListener("keydown", event => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        stepDimension(event.key === "ArrowUp" ? 1 : -1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        applyDimension(readDimension());
      }
    });
    const buttons = document.createElement("span");
    for (const [delta, glyph] of [[1, "▴"], [-1, "▾"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = glyph;
      button.setAttribute("aria-label", (delta > 0 ? "Increase " : "Decrease ") + axes[axis]);
      button.addEventListener("click", () => stepDimension(delta));
      buttons.append(button);
    }
    dimensionInput.parentElement.append(buttons);
    const deckInput = $("deck-" + axes[axis]);
    const setDeckStep = step => {
      const addition = step * unitSize();
      if (!Number.isFinite(addition) || addition === state.steps[axis]) return;
      state.steps[axis] = addition;
      render(true);
    };
    deckInput.addEventListener("input", () => {
      const step = deckInput.valueAsNumber;
      if (Number.isFinite(step) && step >= 0) setDeckStep(step);
    });
    deckInput.addEventListener("change", () => {
      const step = Math.max(deckInput.valueAsNumber || 0, 0);
      deckInput.value = step;
      setDeckStep(step);
    });
  }
  function setUnit(unit) {
    state.unit = unit === "in" ? "in" : "mm";
    try { localStorage.setItem("cuttingboard-unit", state.unit); } catch (_) { /* Session-only preference. */ }
  }
  $("unit").onchange = event => { setUnit(event.target.value); sync(); render(); };
  $("theme").onchange = event => setTheme(event.target.value);
  $("hide-grid").onchange = event => { state.hideGrid = event.target.checked; render(); };
  $("hide-measurements").onchange = event => { state.hideMeasurements = event.target.checked; render(); };
  $("shading").onchange = event => { state.shading = event.target.checked; render(); };
  $("show-light").onchange = event => { state.showLight = event.target.checked; render(); };
  $("hide-texture").onchange = event => { state.hideTexture = event.target.checked; render(); };
  $("finish").onchange = event => { state.finish = event.target.value; render(); };
  $("oil-finish").onchange = event => { state.oilFinish = event.target.checked; render(); };
  $("light-direction").oninput = event => { state.lightDirection = Number(event.target.value); syncLightInputs(); render(); };
  $("light-elevation").oninput = event => { state.lightElevation = Number(event.target.value); syncLightInputs(); render(); };
  $("chamfer-type").onchange = event => { state.chamferTypes[state.chamferFace] = event.target.value; render(); };
  $("chamfer").onchange = event => {
    state.chamfer = event.target.checked;
    if (state.chamfer && !Object.values(state.chamferFaces).some(Boolean)) state.chamferFaces[state.chamferFace] = 20;
    sync(); render();
  };
  $("chamfer-face").onchange = event => {
    state.chamferFace = event.target.value;
    $("chamfer-strength").value = state.chamferFaces[state.chamferFace] || 0;
    $("chamfer-type").value = state.chamferTypes[state.chamferFace] || "flat";
    render(true);
  };
  $("chamfer-strength").oninput = event => {
    const strength = Number(event.target.value);
    if (strength) state.chamferFaces[state.chamferFace] = strength;
    else delete state.chamferFaces[state.chamferFace];
    queueChamfer();
  };
  $("chamfer-strength").onchange = finishChamfer;
  $("grid-measures").onchange = event => { state.gridDims = event.target.checked; render(); };
  $("design-measures").onchange = event => { state.designDims = event.target.checked; render(); };
  document.querySelectorAll("[name=shape]").forEach(input => input.onchange = () => {
    state.shape = input.value;
    if (state.shape !== "Custom") {
      state.stock.l = state.stock.w;
      state.stock.h = state.stock.w * (state.shape === "Cube" ? 1 : 2);
    }
    sync(); updateFaceGeometry();
  });
  document.querySelectorAll("[name=explode]").forEach(input => input.onchange = () => {
    state.mode = Number(input.value);
    if (state.mode && !state.active) {
      state.active = selectedDeck?.tiles.find(tile => tile.full)?.id || "0,0,0";
      state.face = "Top";
    }
    if (state.mode && !state.pulled) { state.pulled = true; viewport.reset(); }
    render();
  });
  $("spread").oninput = event => { state.spreads[state.mode] = Number(event.target.value); render(); };
  const divisionInput = $("divisions");
  let divisionTimer;
  function applyDivisions() {
    clearTimeout(divisionTimer);
    const count = divisionInput.valueAsNumber;
    if (!Number.isInteger(count) || count < 1 || count > 32 || count === state.design.divisions) return;
    state.design = state.design.regrid(count);
    renderedDesign = renderedDesign.regrid(count);
    for (const slot of state.slots.values()) if (slot.design) slot.design = slot.design.regrid(count);
    for (const [id, saved] of renderedOverrides) renderedOverrides.set(id, saved.regrid(count));
    editor.cancel();
    editor.last = null;
    render(true);
  }
  divisionInput.addEventListener("input", () => {
    clearTimeout(divisionTimer);
    divisionTimer = setTimeout(applyDivisions, 180);
  });
  divisionInput.addEventListener("change", applyDivisions);
  $("apply-grid").onclick = applyDivisions;
  $("whole").onclick = () => {
    const cell = state.design.divisions * (state.unit === "in" ? 25.4 : 1);
    for (const axis of ["w", "h", "l"]) {
      state.stock[axis] = Math.max(1, Math.round(state.stock[axis] / cell)) * cell;
    }
    if (state.shape !== "Custom") {
      state.stock.l = state.stock.w;
      state.stock.h = state.stock.w * (state.shape === "Cube" ? 1 : 2);
    }
    sync(); updateFaceGeometry();
  };
  $("edit-face").onclick = () => $("face").focus();
  $("rotate-face").onclick = () => {
    if (!state.active) return;
    const slot = state.slots.get(state.active) || { rotation: 0 };
    slot.rotation = (slot.rotation - (state.stock.w === state.stock.l ? 90 : 180)) % 360;
    state.slots.set(state.active, slot); render();
  };
  $("pull").onclick = () => {
    if (!state.active) return;
    state.pulled = !state.pulled;
    if (!state.pulled) state.mode = 0;
    sync(); render(); viewport.reset();
  };
  $("reset-face").onclick = () => editor.reset();
  $("render-view").onclick = () => commitRender();
  $("reset-view").onclick = () => viewport.reset();
  $("wipe").onclick = () => {
    if (!confirm("Clear the design, deck, and view settings?")) return;
    const unit = state.unit;
    state = initial(); pendingDeckFaces.clear(); state.unit = unit; wood = 1; chooseTool("pencil"); editor.reset(); sync(); commitRender(false); viewport.reset();
  };
  $("save").onclick = () => Blueprint.saveProject(state);
  $("pdf").onclick = () => Blueprint.exportPdf(design(), state.stock, state.unit, state.projectName);

  const projectDialog = $("project-dialog");
  const projectFields = { w: "project-width", l: "project-height", h: "project-length" };
  let setupUnit = state.unit;
  function setupProject() {
    setupUnit = state.unit;
    $("project-name").value = state.projectName;
    $("project-unit").value = state.unit;
    $("project-load-error").hidden = true;
    for (const axis of Object.keys(projectFields))
      $(projectFields[axis]).value = Math.max(1, Math.round(state.stock[axis] / unitSize()));
    projectDialog.showModal();
    $("project-name").focus();
    $("project-name").select();
  }
  $("project-setup").onclick = setupProject;
  $("project-cancel").onclick = () => projectDialog.close();
  $("project-load").onclick = () => $("project-file").click();
  $("project-file").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const error = $("project-load-error");
    try {
      const project = Blueprint.readProject(await file.text());
      const { appearance, ...data } = project;
      state = { ...initial(), ...data };
      for (const key of ["shading", "showLight", "hideTexture", "oilFinish", "chamfer"])
        if (typeof appearance[key] === "boolean") state[key] = appearance[key];
      if (["matte", "eggshell", "gloss"].includes(appearance.finish)) state.finish = appearance.finish;
      if (Number.isFinite(appearance.lightDirection)) state.lightDirection = clamp(appearance.lightDirection, 0, 360);
      if (Number.isFinite(appearance.lightElevation)) state.lightElevation = clamp(appearance.lightElevation, 0, 180);
      const orientation = ["Top", "Bottom", "Front", "Back", "Left", "Right"];
      for (const [face, value] of Object.entries(appearance.chamferFaces || {}))
        if (orientation.includes(face) && Number.isFinite(value) && value > 0) state.chamferFaces[face] = clamp(value, 0, 100);
      for (const [face, type] of Object.entries(appearance.chamferTypes || {}))
        if (orientation.includes(face) && (type === "flat" || type === "round")) state.chamferTypes[face] = type;
      pendingDeckFaces.clear();
      setUnit(state.unit);
      error.hidden = true;
      projectDialog.close();
      editor.reset();
      sync();
      commitRender(false);
      viewport.reset();
    } catch (failure) {
      error.textContent = failure instanceof SyntaxError ? "This file is not valid .cbm JSON." : failure.message;
      error.hidden = false;
    }
  };
  $("project-unit").onchange = event => {
    const factor = (setupUnit === "in" ? 25.4 : 1) / (event.target.value === "in" ? 25.4 : 1);
    for (const id of Object.values(projectFields)) {
      const field = $(id);
      if (field.valueAsNumber > 0) field.value = Math.max(1, Math.round(field.valueAsNumber * factor));
    }
    setupUnit = event.target.value;
  };
  $("project-form").onsubmit = event => {
    event.preventDefault();
    const name = $("project-name").value.trim();
    const unit = $("project-unit").value;
    const scale = unit === "in" ? 25.4 : 1;
    const stock = Object.fromEntries(Object.entries(projectFields).map(([axis, id]) => [axis, $(id).valueAsNumber * scale]));
    if (!name || Object.values(stock).some(value => !Number.isFinite(value * 2) || value <= 0)) {
      if (!name) $("project-name").focus();
      return;
    }
    state.projectName = name;
    setUnit(unit);
    state.stock = stock;
    state.shape = stock.w === stock.l && stock.h === stock.w ? "Cube" :
      stock.w === stock.l && stock.h === 2 * stock.w ? "Rectangle" : "Custom";
    for (const slot of state.slots.values()) if (stock.w !== stock.l) slot.rotation = Math.trunc(slot.rotation / 180) * 180;
    projectDialog.close();
    sync();
    updateFaceGeometry();
    viewport.reset();
  };

  function resizer({ handle, parent, storage, initial, constrain, css, step, valueAt }) {
    const divider = $(handle);
    const area = document.querySelector(parent);
    let desired = initial;
    let drag = null;
    try {
      const saved = localStorage.getItem(storage);
      if (saved !== null && Number.isFinite(Number(saved))) desired = Number(saved);
    } catch (_) { /* Storage can be unavailable for local files. */ }
    const apply = () => {
      const value = constrain(desired, area.clientWidth);
      area.style.setProperty(css, value + (handle === "pane-divider" ? "%" : "px"));
      divider.setAttribute("aria-valuenow", String(Math.round(value)));
      return value;
    };
    const save = () => {
      try { localStorage.setItem(storage, String(desired)); } catch (_) { /* Session-only layout. */ }
    };
    divider.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      divider.focus();
      divider.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, start: event.clientX, value: apply() };
      document.body.classList.add("resizing");
      event.preventDefault();
    });
    divider.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      desired = constrain(valueAt(drag.value, event.clientX - drag.start, area.clientWidth), area.clientWidth);
      apply();
    });
    const end = event => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      document.body.classList.remove("resizing");
      save();
    };
    divider.addEventListener("pointerup", end);
    divider.addEventListener("pointercancel", end);
    divider.addEventListener("lostpointercapture", end);
    divider.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const direction = event.key === "ArrowRight" ? 1 : -1;
      desired = constrain(apply() + direction * step, area.clientWidth);
      apply();
      save();
      event.preventDefault();
    });
    new ResizeObserver(apply).observe(area);
    apply();
  }
  resizer({
    handle: "pane-divider", parent: ".workbench", initial: 40, css: "--face-share",
    storage: "cuttingboard-pane-width", step: 2,
    constrain: (value, width) => clamp(value, Math.max(24, 31000 / Math.max(1, width)), 65),
    valueAt: (value, delta, width) => value + delta / Math.max(1, width) * 100
  });
  resizer({
    handle: "tools-divider", parent: ".prism-work", initial: 176, css: "--prism-tools-width",
    storage: "cuttingboard-right-toolbar-width", step: -12,
    constrain: (value, width) => clamp(value, 132, Math.max(132, width - 170)),
    valueAt: (value, delta) => value - delta
  });
  let initialTheme = "light";
  try {
    initialTheme = localStorage.getItem("wood-prism-theme") || initialTheme;
    if (localStorage.getItem("cuttingboard-unit") === "in") state.unit = "in";
  } catch (_) { /* Use default preferences. */ }
  setTheme(initialTheme);
  sync(); render(); viewport.reset();
  setupProject();
})();
