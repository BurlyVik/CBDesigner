"use strict";

const View3D = (() => {
  const { Grid, All, faceSize, position, add, sub, times, dot, length, cross, normalized, turn, clamp } = Wood;
  const epsilon = 0.000001;
  const deckSize = (stock, steps) => Object.fromEntries(Object.keys(stock)
    .map(axis => [axis, stock[axis] + steps[axis]]));
  const centered = stock => [stock.w / 2, stock.l / 2, stock.h / 2];
  const formatColor = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const materials = Wood.palette.map(([, hex]) => formatColor(hex));
  const guide = formatColor("#626867");
  const cutColor = formatColor(Wood.lineColors.grid);
  const pencil = formatColor(Wood.lineColors.pencil);
  const sliceColor = formatColor(Wood.lineColors.knife);
  const sawColor = formatColor(Wood.lineColors.saw);
  const highlight = formatColor("#ffffff");

  function clipPolygon(vertices, axis, limit, sign) {
    const result = [];
    vertices.forEach((a, i) => {
      const b = vertices[(i + 1) % vertices.length];
      const da = sign * (a[axis] - limit), db = sign * (b[axis] - limit);
      if (da <= epsilon) result.push(a);
      if ((da < -epsilon && db > epsilon) || (da > epsilon && db < -epsilon)) result.push(add(a, times(sub(b, a), da / (da - db))));
    });
    return result;
  }
  function clipTo(vertices, stock, size, bottom, top) {
    let polygon = clipPolygon(vertices, 0, size.w, 1);
    polygon = clipPolygon(polygon, 1, size.l, 1);
    polygon = clipPolygon(polygon, 2, bottom, -1);
    return clipPolygon(polygon, 2, top, 1);
  }

  function boundsFor(points) {
    return {
      low: [0, 1, 2].map(i => points.reduce((a, p) => Math.min(a, p[i]), Infinity)),
      high: [0, 1, 2].map(i => points.reduce((a, p) => Math.max(a, p[i]), -Infinity))
    };
  }

  function prism(design, stock, { mode = 0, spread = 0, guides = true, size = stock } = {}) {
    const board = design.board("Top"), depthBoard = design.board("North");
    const { ids, groups } = board.parts(mode === All ? All | Wood.Saw : mode);
    const rows = [0, ...(mode & Grid ? [...design.heightSlices].sort((a, b) => a - b) : []), depthBoard.yExtent];
    const mesh = { triangles: [], lines: [], pieceEdges: [], designLabels: [], count: groups.length * (rows.length - 1) };
    const boundaries = groups.map(() => []);
    if (mode) {
      for (const segment of board.edges.values()) {
        const parts = [...new Set(segment.next.map(index => ids[index]))];
        if (segment.next.length === 1 || parts.length > 1)
          for (const part of parts) boundaries[part].push(segment.points);
      }
    }
    const outlines = boundaries.map(Wood.mergeEdges);
    const regions = groups.map(indexes => {
      const points = indexes.flatMap(index => board.triangles[index].points.map(p => position("Top", p, stock, board)));
      return boundsFor(points);
    });
    const sideGrid = Object.fromEntries(Wood.faces.filter(Wood.isSide).map(face => [face,
      new Set(design.gridLines(face).filter(([a, b]) => a[0] === b[0]).map(([a]) => a[0]))]));
    const duplicateCenters = new Map();
    const offsets = regions.map(({ low, high }) => {
      const direction = sub(times(add(low, high), 0.5), centered(stock));
      const name = direction.slice(0, 2).map(t => t.toFixed(6)).join(",");
      const overlap = duplicateCenters.get(name) || 0;
      duplicateCenters.set(name, overlap + 1);
      return [direction[0], direction[1], overlap * stock.h * 1.2];
    });
    const markColor = kind => kind & Wood.Saw ? sawColor : kind & Grid ? cutColor : kind & Wood.Slice ? sliceColor : pencil;
    const drawLine = (a, b, color, offset, normal, dashed = false) => {
      const vector = sub(b, a), span = length(vector);
      if (span < epsilon) return;
      const raise = times(normal, Math.max(stock.w, stock.h, stock.l) * 0.00012);
      const origin = add(raise, offset);
      const emit = (start, end) => mesh.lines.push({ a: add(start, origin), b: add(end, origin), color });
      if (!dashed) { emit(a, b); return; }
      const backwards = vector.find(value => Math.abs(value) > epsilon) < 0;
      const start = backwards ? b : a, direction = times(vector, (backwards ? -1 : 1) / span);
      const period = Math.max(span / 80, Math.min(stock.w, stock.h, stock.l) * 0.055);
      const phase = ((dot(start, direction) % period) + period) % period;
      for (let tick = -phase; tick < span; tick += period) {
        const from = Math.max(tick, 0), to = Math.min(tick + period * 0.64, span);
        if (to > from) emit(add(start, times(direction, from)), add(start, times(direction, to)));
      }
    };
    const drawPolygon = (polygon, color, offset, normal) => {
      for (let i = 1; i + 1 < polygon.length; i++) {
        const points = [polygon[0], polygon[i], polygon[i + 1]].map(p => add(p, offset));
        if (length(cross(sub(points[1], points[0]), sub(points[2], points[0]))) > epsilon)
          mesh.triangles.push({ points, color, normal });
      }
    };
    const within = (a, b, points) => {
      const [p, q] = points;
      const midpoint = times(add(a, b), 0.5).slice(0, 2);
      const delta = sub(q.slice(0, 2), p.slice(0, 2)), offset = sub(midpoint, p.slice(0, 2));
      const crossValue = delta[0] * offset[1] - delta[1] * offset[0];
      return Math.abs(crossValue) < epsilon * Math.max(1, length(delta)) &&
        dot(offset, delta) >= -epsilon && dot(offset, delta) <= dot(delta, delta) + epsilon;
    };
    for (let layer = 0; layer < rows.length - 1; layer++) {
      const top = stock.h * (1 - depthBoard.normalized([0, rows[layer]])[1]);
      const bottom = Math.max(stock.h * (1 - depthBoard.normalized([0, rows[layer + 1]])[1]), stock.h - size.h);
      if (top <= bottom + epsilon) continue;
      const layerOffset = ((rows.length - 2) / 2 - layer) * stock.h * 0.24;
      for (let i = 0; i < board.triangles.length; i++) {
        const triangle = board.triangles[i];
        const part = ids[i], offset = times(add(offsets[part], [0, 0, layerOffset]), spread);
        const source = triangle.points.map(p => position("Top", p, stock, board));
        const polygon = clipTo(source.map(([x, y]) => [x, y, top]), stock, size, bottom, top);
        if (polygon.length < 3) continue;
        const color = materials[triangle.wood];
        drawPolygon(polygon, color, offset, [0, 0, 1]);
        drawPolygon(polygon.map(([x, y]) => [x, y, bottom]), color, offset, [0, 0, -1]);
        for (let e = 0; e < polygon.length; e++) {
          const a = polygon[e], b = polygon[(e + 1) % polygon.length];
          if (length(sub(a, b)) < epsilon) continue;
          const original = triangle.edges.find(segment => within(a, b, segment.points.map(p => position("Top", p, stock, board))));
          const boundary = original && original.next.length === 1;
          const cutWall = original && original.next.some(index => ids[index] !== part);
          const trimmed = (size.w < stock.w && Math.abs(a[0] - size.w) < epsilon && Math.abs(b[0] - size.w) < epsilon) ||
            (size.l < stock.l && Math.abs(a[1] - size.l) < epsilon && Math.abs(b[1] - size.l) < epsilon);
          if (cutWall || trimmed) {
            const ab = sub(b, a);
            drawPolygon([a, b, [b[0], b[1], bottom], [a[0], a[1], bottom]], color, offset, normalized([ab[1], -ab[0], 0]));
          }
          if (original && original.kind) {
            const color = original.kind ? markColor(original.kind) : guide;
            const dashed = Boolean(original.kind & (All | Wood.Saw));
            if (layer === 0) drawLine(a, b, color, offset, [0, 0, 1], dashed);
            if (layer === rows.length - 2) drawLine([a[0], a[1], bottom], [b[0], b[1], bottom], color, offset, [0, 0, -1], dashed);
          }
          if (!boundary) continue;
          const [p, q] = original.points;
          const face = p[1] === 0 && q[1] === 0 ? "North" : p[0] === board.xExtent && q[0] === board.xExtent ? "East" :
            p[1] === board.yExtent && q[1] === board.yExtent ? "South" : "West";
          const side = design.board(face);
          const axis = (face === "North" || face === "South") ? 0 : 1;
          const low = Math.min(a[axis], b[axis]), high = Math.max(a[axis], b[axis]);
          const reverse = face === "West" || face === "South";
          const sideFrom = reverse ? side.width - high : low;
          const sideTo = reverse ? side.width - low : high;
          const firstColumn = Math.max(0, Math.floor(sideFrom / side.ruling.pitch + epsilon));
          const endColumn = Math.min(side.xExtent / 2, Math.ceil(sideTo / side.ruling.pitch - epsilon));
          const normal = ({ North: [0, -1, 0], East: [1, 0, 0], South: [0, 1, 0], West: [-1, 0, 0] })[face];
          const verticalCuts = sideGrid[face];
          for (let column = firstColumn; column < endColumn; column++) {
          for (let row = rows[layer] / 2; row < rows[layer + 1] / 2; row++) {
            for (let k = 0; k < 4; k++) {
              const panel = side.triangles[(row * side.xExtent / 2 + column) * 4 + k];
              const points = panel.points.map(p => position(face, p, stock, side));
              const clipped = clipPolygon(clipPolygon(clipTo(points, stock, size, bottom, top), axis, low, -1), axis, high, 1);
              drawPolygon(clipped, materials[panel.wood < 0 ? triangle.wood : panel.wood], offset, normal);
              for (const segment of panel.edges) {
                const [p, q] = segment.points, vertical = p[0] === q[0], horizontal = p[1] === q[1];
                const grid = vertical && verticalCuts.has(p[0]) || horizontal && design.heightSlices.has(p[1]);
                if (!grid && !segment.kind) continue;
                const lower = [0, 0, bottom], upper = [size.w, size.l, top];
                lower[axis] = low; upper[axis] = high;
                const line = clippedLine(segment.points.map(p => position(face, p, stock, side)), lower, upper);
                if (line) drawLine(line[0], line[1], grid ? cutColor : segment.kind ? markColor(segment.kind) : guide,
                  offset, normal, grid || Boolean(segment.kind & (All | Wood.Saw)));
              }
            }
          }
          }
        }
      }
      for (let part = 0; mode && part < groups.length; part++) {
        const { low, high } = regions[part];
        const offset = times(add(offsets[part], [0, 0, layerOffset]), spread);
        const center = add([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (top + bottom) / 2], offset);
        const rim = (point, z) => {
          const [x, y] = position("Top", point, stock, board);
          return add([x, y, z], offset);
        };
        const corners = new Map();
        for (const [a, b] of outlines[part]) {
          const upper = [rim(a, top), rim(b, top)], lower = [rim(a, bottom), rim(b, bottom)];
          mesh.pieceEdges.push({ ends: upper, opposite: lower, center, length: length(sub(upper[0], upper[1])) });
          for (const point of [a, b]) corners.set(point.join(","), [rim(point, top), rim(point, bottom)]);
        }
        if (corners.size) mesh.pieceEdges.push({ alternatives: [...corners.values()], center, length: top - bottom });
      }
    }
    const normals = [[0,0,1], [0,0,-1], [0,-1,0], [1,0,0], [0,1,0], [-1,0,0]];
    for (const [index, face] of Wood.faces.entries()) {
      if (guides && !mode) {
        const side = design.board(face);
        for (const edge of side.ruling.lines) {
          const line = clippedLine(edge.map(p => position(face, p, stock, 2)),
            [0, 0, stock.h - size.h], [size.w, size.l, stock.h]);
          if (line) drawLine(line[0], line[1], guide, [0, 0, 0], normals[index]);
        }
      }
      const strokes = design.board(face).strokes();
      for (const [a, b] of strokes) {
        const start = position(face, a, stock, design.board(face)), end = position(face, b, stock, design.board(face));
        const point = times(add(start, end), 0.5);
        const hit = board.at(board.fromNormalized([point[0] / stock.w, point[1] / stock.l]));
        const part = hit < 0 ? 0 : ids[hit];
        const row = depthBoard.fromNormalized([0, 1 - point[2] / stock.h])[1];
        let layer = 0;
        while (layer + 2 < rows.length && row > rows[layer + 1]) layer++;
        const lift = ((rows.length - 2) / 2 - layer) * stock.h * 0.24;
        mesh.designLabels.push({ face, point: add(point, times(add(offsets[part], [0, 0, lift]), spread)), length: length(sub(start, end)) });
      }
    }
    return mesh;
  }

  function clippedLine([a, b], low, high) {
    const direction = sub(b, a);
    const hit = rayBox(a, direction, low, high, 0, 1);
    return hit && [add(a, times(direction, hit.start)), add(a, times(direction, hit.end))];
  }
  function rayBox(origin, direction, low, high, start = 0, end = Infinity) {
    let axis = 2, sign = 1;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(direction[i]) < epsilon) {
        if (origin[i] < low[i] - epsilon || origin[i] > high[i] + epsilon) return null;
        continue;
      }
      const a = (low[i] - origin[i]) / direction[i], b = (high[i] - origin[i]) / direction[i];
      if (Math.min(a, b) > start) {
        start = Math.min(a, b);
        axis = i;
        sign = a < b ? -1 : 1;
      }
      end = Math.min(end, Math.max(a, b));
      if (start > end) return null;
    }
    return { start, end, axis, sign };
  }

  function buildDeck(design, stock, steps, slots, guides) {
    const size = deckSize(stock, steps), result = { triangles: [], lines: [], tiles: [], size };
    const expanded = Object.values(steps).some(value => value > 0);
    const tileGuides = guides && !expanded;
    const counts = [Math.ceil(size.w / stock.w - epsilon), Math.ceil(size.l / stock.l - epsilon), Math.ceil(size.h / stock.h - epsilon)];
    const cache = new Map(), total = counts.reduce((a, b) => a * b, 1);
    if (total > 512 || total * design.divisions ** 2 > 15000) {
      mergeMesh(result, prism(new Wood.Design(1, size), size, { guides: false }), times(centered(size), -1), 0, [0, 0, 0]);
      result.outline = true;
      return result;
    }
    for (let layer = 0; layer < counts[2]; layer++) {
      for (let row = 0; row < counts[1]; row++) {
        for (let column = 0; column < counts[0]; column++) {
          const remaining = {
            w: Math.min(stock.w, size.w - column * stock.w), l: Math.min(stock.l, size.l - row * stock.l),
            h: Math.min(stock.h, size.h - layer * stock.h)
          };
          const full = ["w", "l", "h"].every(axis => remaining[axis] >= stock[axis] - epsilon);
          const id = [column, row, layer].join(",");
          const slot = full ? slots.get(id) : null, rotation = slot?.rotation || 0;
          const name = Object.values(remaining).map(value => value.toFixed(7)).join("/");
          if (!cache.has(name)) cache.set(name, prism(design, stock, { guides: tileGuides, size: remaining }));
          const model = slot?.design ? prism(slot.design, stock, { guides: tileGuides }) : cache.get(name);
          const translation = [column * stock.w - size.w / 2, row * stock.l - size.l / 2,
            size.h / 2 - (layer + 1) * stock.h];
          mergeMesh(result, model, translation, rotation, centered(stock));
          const low = add(translation, [0, 0, stock.h - remaining.h]);
          const high = add(translation, [remaining.w, remaining.l, stock.h]);
          result.tiles.push({ id, column, row, layer, full, low, high, rotation, translation });
        }
      }
    }
    if (expanded && guides) {
      const center = centered(size);
      const lift = Math.max(size.w, size.h, size.l) * 0.00012;
      const pitch = Math.max(design.board("Top").ruling.pitch, Math.max(size.w, size.h, size.l) / 256);
      const normals = [[0,0,1], [0,0,-1], [0,-1,0], [1,0,0], [0,1,0], [-1,0,0]];
      for (const [index, face] of Wood.faces.entries()) {
        const [width, height] = faceSize(face, size);
        const { lines } = Wood.squareGrid(width, height, design.divisions, 2, pitch);
        const project = point => add(sub(position(face, point, size, 2), center), times(normals[index], lift));
        for (const [a, b] of lines) result.lines.push({ a: project(a), b: project(b), color: guide });
      }
    }
    return result;
  }
  function mergeMesh(target, model, translation, rotation, center) {
    const transform = point => add(add(turn(sub(point, center), rotation), center), translation);
    for (const item of model.triangles)
      target.triangles.push({ points: item.points.map(transform), color: item.color, normal: turn(item.normal, rotation) });
    for (const item of model.lines)
      target.lines.push({ a: transform(item.a), b: transform(item.b), color: item.color });
    return transform;
  }
  function outline(mesh, { low, high }) {
    const corners = [[0,0,0], [1,0,0], [1,1,0], [0,1,0], [0,0,1], [1,0,1], [1,1,1], [0,1,1]]
      .map(p => p.map((v, i) => (v ? high : low)[i]));
    const offset = times(sub(high, low), 0.0005);
    const center = times(add(low, high), 0.5);
    const expanded = corners.map(p => p.map((v, i) => v + Math.sign(v - center[i]) * offset[i]));
    for (const [a, b] of [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]])
      mesh.lines.push({ a: expanded[a], b: expanded[b], color: highlight });
  }

  function hull(points) {
    const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > epsilon);
    const side = list => {
      const result = [];
      for (const p of list) {
        while (result.length > 1) {
          const a = result[result.length - 2], b = result[result.length - 1];
          if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > epsilon) break;
          result.pop();
        }
        result.push(p);
      }
      return result.slice(0, -1);
    };
    return side(sorted).concat(side(sorted.slice().reverse()));
  }

  function chamfer(mesh, size, strengths, types = {}, interactive = false) {
    const half = centered(size);
    const faces = [["Left", "Right"], ["Front", "Back"], ["Bottom", "Top"]];
    const ownership = Object.entries(strengths).filter(([, strength]) => strength > 0);
    if (!ownership.length) return mesh;
    let triangles = mesh.triangles.slice(), lines = mesh.lines.slice();
    for (const [first, second] of [[0, 1], [0, 2], [1, 2]]) {
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const sideA = faces[first][a > 0 ? 1 : 0], sideB = faces[second][b > 0 ? 1 : 0];
        const owner = ownership.find(([face]) => face === sideA || face === sideB);
        if (!owner) continue;
        const inset = Math.min(size.w, size.l, size.h) * 0.22 * owner[1] / 100;
        if (inset <= epsilon) continue;
        const rounded = types[owner[0]] === "round";
        const angles = rounded ? (interactive ? [2, 4, 6] : [1, 2, 3, 4, 5, 6, 7]).map(step => step * Math.PI / 16) : [Math.PI / 4];
        for (const angle of angles) {
        const c = Math.cos(angle), s = Math.sin(angle);
        const normal = [0, 0, 0]; normal[first] = a * c; normal[second] = b * s;
        const limit = half[first] * c + half[second] * s - inset * (rounded ? c + s - 1 : Math.SQRT1_2);
        const flat = normalized(normal), u = normalized(cross([0, 0, 1], flat)), v = cross(flat, u);
        const clipped = [], border = [];
        for (const face of triangles) {
          const distances = face.points.map(p => dot(p, normal) - limit);
          if (distances.every(distance => distance <= epsilon)) {
            clipped.push(face);
            continue;
          }
          if (distances.every(distance => distance > epsilon)) continue;
          const polygon = [];
          face.points.forEach((p, i) => {
            const j = (i + 1) % 3;
            const q = face.points[j], dp = distances[i], dq = distances[j];
            if (dp <= epsilon) polygon.push(p);
            if ((dp > epsilon) !== (dq > epsilon)) {
              const hit = add(p, times(sub(q, p), dp / (dp - dq)));
              polygon.push(hit);
              border.push([dot(hit, u), dot(hit, v), hit, face.color]);
            }
          });
          for (let i = 1; i + 1 < polygon.length; i++)
            clipped.push({ ...face, points: [polygon[0], polygon[i], polygon[i + 1]] });
        }
        const rim = hull(border);
        if (rim.length >= 3) {
          const center = times(rim.reduce((sum, point) => add(sum, point[2]), [0, 0, 0]), 1 / rim.length);
          rim.forEach((point, i) => {
            const next = rim[(i + 1) % rim.length];
            clipped.push({ points: [center, point[2], next[2]], color: point[3], normal: flat });
          });
        }
        triangles = clipped;
        lines = lines.flatMap(line => {
          const da = dot(line.a, normal) - limit, db = dot(line.b, normal) - limit;
          if (da > epsilon && db > epsilon) return [];
          if (da <= epsilon && db <= epsilon) return [line];
          const hit = add(line.a, times(sub(line.b, line.a), da / (da - db)));
          return [{ ...line, a: da > epsilon ? hit : line.a, b: db > epsilon ? hit : line.b }];
        });
        }
      }
    }
    return { ...mesh, triangles, lines };
  }

  function lightVector(direction, elevation) {
    const azimuth = direction * Math.PI / 180, polar = elevation * Math.PI / 180;
    return [Math.cos(azimuth) * Math.sin(polar), Math.sin(azimuth) * Math.sin(polar), Math.cos(polar)];
  }
  const lampPosition = (light, size) => times(light, size * 2.5);

  function markChamferFace(mesh, size, face) {
    const side = { Front: "North", Back: "South", Left: "West", Right: "East", Top: "Top", Bottom: "Bottom" }[face];
    const normal = ({ Top: [0, 0, 1], Bottom: [0, 0, -1], North: [0, -1, 0], South: [0, 1, 0],
      West: [-1, 0, 0], East: [1, 0, 0] })[side];
    if (!normal) return;
    const offset = times(normal, Math.max(size.w, size.h, size.l) * 0.001);
    const points = [[0.24, 0.24], [0.76, 0.24], [0.76, 0.76], [0.24, 0.76]]
      .map(point => add(sub(position(side, point, size, 1), centered(size)), offset));
    points.forEach((a, i) => mesh.lines.push({ a, b: points[(i + 1) % points.length], color: formatColor("#32e9ff") }));
  }

  class Viewport {
    constructor(canvas, overlay, select) {
      this.canvas = canvas;
      this.overlay = overlay;
      this.labels = overlay.getContext("2d");
      this.gpu = new Gpu(canvas);
      if (!this.gpu.gl) this.fallback = canvas.getContext("2d");
      this.select = select;
      this.size = 300;
      this.mesh = { triangles: [], lines: [] };
      this.annotations = [];
      this.appearance = { shading: true, showLight: true, finish: "matte", light: lightVector(140, 38) };
      this.background = "#22302f";
      this.labelBackground = "#172725";
      this.labelText = "#fcf6e7";
      this.reset();
      new ResizeObserver(() => this.request()).observe(overlay);
      overlay.addEventListener("contextmenu", event => event.preventDefault());
      overlay.addEventListener("pointerdown", event => this.pointerDown(event));
      overlay.addEventListener("pointermove", event => this.pointerMove(event));
      overlay.addEventListener("pointerup", event => this.pointerUp(event));
      overlay.addEventListener("pointercancel", () => { this.drag = null; });
      overlay.addEventListener("wheel", event => {
        event.preventDefault();
        this.distance = clamp(this.distance * Math.exp(event.deltaY * 0.001), this.size * 0.08, this.size * 28);
        this.request();
      }, { passive: false });
    }
    set(mesh, size, annotations, keepZoom = false) {
      const span = Math.max(size.w, size.h, size.l);
      if (span !== this.size) this.distance = keepZoom ? Math.max(this.distance, span * 1.55) : this.distance * span / this.size;
      this.size = span;
      this.mesh = mesh;
      this.annotations = annotations;
      this.upload();
      this.request();
    }
    setTheme(background, labelBackground, labelText) {
      this.background = background || "#22302f";
      this.labelBackground = labelBackground || "#172725";
      this.labelText = labelText || "#fcf6e7";
      this.upload();
      this.request();
    }
    setAppearance(appearance) {
      this.appearance = appearance;
    }
    upload() {
      this.gpu.upload(this.mesh);
    }
    reset() {
      this.target = [0, 0, 0];
      this.yaw = -0.58;
      this.pitch = 0.67;
      this.distance = this.size * 3.25;
      this.request();
    }
    request() {
      if (this.pending) return;
      this.pending = true;
      requestAnimationFrame(() => { this.pending = false; this.draw(); });
    }
    camera() {
      const offset = [Math.sin(this.yaw) * Math.cos(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch)];
      const forward = times(offset, -1), right = [Math.cos(this.yaw), Math.sin(this.yaw), 0];
      return { eye: add(this.target, times(offset, this.distance)), forward, right, up: cross(right, forward) };
    }
    projection(camera, p, width, height) {
      const vector = sub(p, camera.eye);
      const depth = dot(vector, camera.forward);
      if (depth <= this.size * 0.003) return null;
      const f = 1.45 * Math.min(width, height) / depth;
      return [width / 2 + dot(camera.right, vector) * f, height / 2 - dot(camera.up, vector) * f, depth];
    }
    draw() {
      const width = this.overlay.clientWidth, height = this.overlay.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (width < 1 || height < 1) return;
      for (const canvas of [this.canvas, this.overlay]) {
        if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
        if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
      }
      const camera = this.camera();
      if (this.gpu.gl) this.gpu.draw(camera, this.size, width, height, formatColor(this.background), this.appearance);
      else if (this.fallback) this.drawCpu(camera, width, height, dpr);
      const context = this.labels;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.font = "12px system-ui";
      context.textAlign = "center";
      context.textBaseline = "middle";
      const occupied = [];
      for (const { point, text, nudge = [0, 0], ends, opposite, alternatives, center } of this.annotations) {
        if (ends || alternatives) {
          const edge = alternatives ? alternatives.reduce((nearest, pair) =>
            length(sub(pair[0], camera.eye)) < length(sub(nearest[0], camera.eye)) ? pair : nearest) :
            camera.eye[2] < center[2] ? opposite : ends;
          this.edgeLabel(camera, edge, center, text, width, height, occupied);
          continue;
        }
        const p = this.projection(camera, point, width, height);
        if (!p) continue;
        const x = p[0] + nudge[0], y = p[1] + nudge[1], labelWidth = context.measureText(text).width + 12;
        if (y < 0 || y > height || x < 0 || x > width) continue;
        context.fillStyle = this.labelBackground;
        context.fillRect(x - labelWidth / 2, y - 9, labelWidth, 18);
        context.fillStyle = this.labelText;
        context.fillText(text, x, y);
      }
      this.drawLightMarker(camera, width, height);
    }
    edgeLabel(camera, edge, center, text, width, height, occupied) {
      const [a, b] = edge.map(point => this.projection(camera, point, width, height));
      const middle = this.projection(camera, center, width, height);
      if (!a || !b || !middle) return;
      const vector = [b[0] - a[0], b[1] - a[1]];
      if (length(vector) < 3) return;
      const anchor = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const left = normalized([-vector[1], vector[0]]);
      const outward = dot(left, sub(anchor, middle.slice(0, 2))) >= 0 ? left : times(left, -1);
      const c = this.labels, w = c.measureText(text).width + 10;
      const candidate = distance => [
        clamp(anchor[0] + outward[0] * distance, w / 2 + 3, Math.max(w / 2 + 3, width - w / 2 - 3)),
        clamp(anchor[1] + outward[1] * distance, 11, Math.max(11, height - 11))
      ];
      let label = candidate(17);
      for (const distance of [17, 29, 43, 58]) {
        label = candidate(distance);
        if (!occupied.some(([x, y, width]) => Math.abs(label[0] - x) < (w + width) / 2 + 2 &&
          Math.abs(label[1] - y) < 18)) break;
      }
      occupied.push([...label, w]);
      const [x, y] = label;
      c.strokeStyle = "#ffe9aa";
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(...anchor); c.lineTo(x, y); c.stroke();
      c.fillStyle = "#ffe9aa";
      c.beginPath(); c.arc(...anchor, 2, 0, Math.PI * 2); c.fill();
      c.fillStyle = this.labelBackground;
      c.fillRect(x - w / 2, y - 8, w, 16);
      c.fillStyle = this.labelText;
      c.fillText(text, x, y);
    }
    drawLightMarker(camera, width, height) {
      this.lightMarker = null;
      if (!this.appearance.showLight) return;
      const target = this.projection(camera, [0, 0, 0], width, height);
      if (!target) return;
      const light = lampPosition(this.appearance.light, this.size);
      const projected = this.projection(camera, light, width, height);
      // If the light goes behind the camera, keep its screen direction visible.
      const estimate = [target[0] + dot(light, camera.right) * width / this.size * 0.5,
        target[1] - dot(light, camera.up) * height / this.size * 0.5];
      const [px, py] = projected || estimate;
      const x = clamp(px, 35, Math.max(35, width - 35));
      const y = clamp(py, 23, Math.max(23, height - 38));
      const c = this.labels;
      this.lightMarker = [x, y];
      c.save();
      c.strokeStyle = "#f8d785"; c.lineWidth = 1.15;
      c.setLineDash([5, 5]);
      c.beginPath(); c.moveTo(x, y); c.lineTo(target[0], target[1]); c.stroke();
      c.setLineDash([]);
      c.fillStyle = "#362819"; c.beginPath(); c.arc(x, y, 13, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = "#ffda78"; c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.fill();
      for (let step = 0; step < 8; step++) {
        const a = step * Math.PI / 4, dx = Math.cos(a), dy = Math.sin(a);
        c.beginPath(); c.moveTo(x + dx * 7, y + dy * 7); c.lineTo(x + dx * 10, y + dy * 10); c.stroke();
      }
      c.fillStyle = this.labelBackground; c.fillRect(x - 22, y + 16, 44, 17);
      c.fillStyle = "#ffe3a4"; c.fillText("Light", x, y + 24);
      c.restore();
    }
    drawCpu(camera, width, height, dpr) {
      const context = this.fallback;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.fillStyle = this.background;
      context.fillRect(0, 0, width, height);
      const lamp = lampPosition(this.appearance.light, this.size);
      const polish = finishValues(this.appearance.finish);
      const triangles = this.mesh.triangles.map(item => ({ ...item, pixels: item.points.map(p => this.projection(camera, p, width, height)) }))
        .filter(item => item.pixels.every(Boolean)).sort((a, b) =>
          b.pixels.reduce((sum, p) => sum + p[2], 0) - a.pixels.reduce((sum, p) => sum + p[2], 0));
      for (const { points, pixels, color, normal } of triangles) {
        const surface = length(normal) > 0.5;
        const lighting = normalized(sub(lamp, points[0]));
        const light = surface && this.appearance.shading ? 0.62 + 0.38 * Math.max(0, dot(normal, lighting)) : 1;
        const view = normalized(sub(camera.eye, points[0]));
        const facing = Math.max(0, dot(normal, normalized(add(lighting, view))));
        const oiled = surface && this.appearance.oil;
        const sheen = surface && this.appearance.shading && dot(normal, lighting) > 0 ?
          polish[0] * Math.pow(facing, polish[1]) + polish[2] * Math.pow(facing, 2) +
          (oiled ? 0.16 * Math.pow(facing, 12) : 0) : 0;
        const base = oiled ? oiledColor(color) : color;
        context.fillStyle = "rgb(" + base.map(v => Math.round(Math.min(1, v * light + sheen) * 255)).join(",") + ")";
        context.beginPath();
        context.moveTo(...pixels[0].slice(0, 2));
        context.lineTo(...pixels[1].slice(0, 2));
        context.lineTo(...pixels[2].slice(0, 2));
        context.fill();
      }
      for (const { a, b, color } of this.mesh.lines) {
        const midpoint = times(add(a, b), 0.5);
        const sightline = sub(midpoint, camera.eye);
        if (this.mesh.tiles?.some(tile => rayBox(camera.eye, sightline, tile.low, tile.high, 0, 0.997))) continue;
        const start = this.projection(camera, a, width, height), end = this.projection(camera, b, width, height);
        if (!start || !end) continue;
        context.strokeStyle = "rgb(" + color.map(v => Math.round(v * 255)).join(",") + ")";
        context.beginPath();
        context.moveTo(start[0], start[1]);
        context.lineTo(end[0], end[1]);
        context.stroke();
      }
    }
    pointerDown(event) {
      if (event.button > 2) return;
      this.overlay.focus({ preventScroll: true });
      this.overlay.setPointerCapture(event.pointerId);
      const rect = this.overlay.getBoundingClientRect();
      const marker = this.lightMarker;
      const light = event.button === 0 && marker &&
        Math.hypot(event.clientX - rect.left - marker[0], event.clientY - rect.top - marker[1]) <= 18;
      this.drag = { x: event.clientX, y: event.clientY, button: event.button, light, touch: event.pointerType === "touch", moved: false };
      event.preventDefault();
    }
    pointerMove(event) {
      if (!this.drag) {
        const rect = this.overlay.getBoundingClientRect();
        this.overlay.style.cursor = this.lightMarker &&
          Math.hypot(event.clientX - rect.left - this.lightMarker[0], event.clientY - rect.top - this.lightMarker[1]) <= 18 ?
          "grab" : "";
        return;
      }
      const dx = event.clientX - this.drag.x, dy = event.clientY - this.drag.y;
      if (!this.drag.moved && Math.hypot(dx, dy) < 4) return;
      this.drag.moved = true;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      if (this.drag.light) {
        this.moveLight?.(dx * 0.7, dy * 0.4);
      } else if (this.drag.button === 2 || this.drag.touch) {
        this.yaw -= dx * 0.006;
        this.pitch = clamp(this.pitch + dy * 0.006, -1.53, 1.53);
      } else if (this.drag.button === 1) {
        const { right, up } = this.camera();
        const scale = this.distance / Math.max(this.overlay.clientWidth, this.overlay.clientHeight);
        this.target = add(this.target, times(add(times(right, -dx), times(up, dy)), scale));
      }
      this.request();
    }
    pointerUp(event) {
      if (!this.drag) return;
      const select = this.drag.button === 0 && !this.drag.moved && !this.drag.light;
      this.drag = null;
      if (!select || !this.mesh.tiles) return;
      const rect = this.overlay.getBoundingClientRect(), { right, up, forward, eye } = this.camera();
      const f = 1.45 * Math.min(rect.width, rect.height);
      const direction = add(forward, add(times(right, (event.clientX - rect.left - rect.width / 2) / f),
        times(up, -(event.clientY - rect.top - rect.height / 2) / f)));
      let nearest = null, tile = null;
      for (const candidate of this.mesh.tiles) {
        const hit = rayBox(eye, direction, candidate.low, candidate.high, this.size * 0.003, nearest?.start ?? Infinity);
        if (hit && (!nearest || hit.start < nearest.start)) {
          nearest = hit;
          tile = candidate;
        }
      }
      if (!tile?.full) {
        this.select(null, "Top");
        return;
      }
      const normal = [0, 0, 0];
      normal[nearest.axis] = nearest.sign;
      const [x, y, z] = turn(normal, -tile.rotation);
      const face = z ? (z > 0 ? "Top" : "Bottom") : Math.abs(x) > Math.abs(y) ? (x > 0 ? "East" : "West") : (y > 0 ? "South" : "North");
      this.select(tile, face);
    }
  }

  function finishValues(finish) {
    if (finish === "gloss") return [0.95, 42, 0.30];
    if (finish === "eggshell") return [0.40, 12, 0.09];
    return [0, 1, 0];
  }
  function oiledColor(color) {
    const luminance = dot(color, [0.2126, 0.7152, 0.0722]);
    return color.map(channel => 0.82 * (channel * 0.72 + luminance * 0.28));
  }

  class Gpu {
    constructor(canvas) {
      this.canvas = canvas;
      try { this.gl = canvas.getContext("webgl", { alpha: false, antialias: true }); } catch (_) { this.gl = null; }
      if (!this.gl) return;
      const gl = this.gl;
      const vertex = `
        attribute vec3 p; attribute vec3 color; attribute vec3 normal;
        uniform vec3 eye, right, up, forward; uniform vec2 scale; uniform float near, far, modelSize;
        varying mediump vec3 tint, surfaceNormal, viewRay, modelPoint;
        void main() {
          vec3 v = p - eye; float z = dot(v, forward);
          gl_Position = vec4(dot(v, right) * scale.x, dot(v, up) * scale.y,
            ((far + near) * z - 2.0 * far * near) / (far - near), z);
          tint = color;
          surfaceNormal = normal;
          viewRay = normalize(-v);
          modelPoint = p / modelSize;
        }`;
      const fragment = `
        precision mediump float;
        varying mediump vec3 tint, surfaceNormal, viewRay, modelPoint;
        uniform vec3 lamp, finish;
        uniform float shading, oil, textureVisible;
        float grainNoise(vec2 p) {
          vec2 cell = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          vec2 h = vec2(0.1031, 0.11369);
          float a = fract(dot(cell, h)), b = fract(dot(cell + vec2(1.0, 0.0), h));
          float c = fract(dot(cell + vec2(0.0, 1.0), h)), d = fract(dot(cell + vec2(1.0), h));
          return mix(mix(fract(a * 31.7), fract(b * 31.7), f.x),
            mix(fract(c * 31.7), fract(d * 31.7), f.x), f.y);
        }
        float woodGrain(vec3 point, vec3 normal) {
          float crossGrain = abs(normal.x) > abs(normal.y) ? point.y : point.x;
          vec2 side = vec2(crossGrain, point.z);
          vec2 end = point.xy + vec2(0.13, -0.11);
          float warp = grainNoise(side * vec2(12.0, 3.0));
          float fibers = sin(165.0 * side.x + 8.0 * warp + 1.4 * sin(side.y * 10.0));
          float rings = sin(153.0 * (length(end * vec2(0.86, 1.12)) + 0.031 * grainNoise(end * 17.0)));
          float grain = mix(fibers, rings, smoothstep(0.35, 0.8, abs(normal.z)));
          float flecks = grainNoise(vec2(crossGrain * 53.0, point.z * 22.0 + point.y * 12.0));
          return 0.92 + 0.16 * flecks - 0.15 * smoothstep(0.32, 0.88, grain);
        }
        void main() {
          bool surface = length(surfaceNormal) > 0.5;
          bool lit = surface && shading > 0.5;
          vec3 light = normalize(lamp - modelPoint);
          vec3 view = normalize(viewRay);
          float diffuse = max(0.0, dot(surfaceNormal, light));
          float shade = lit ? 0.62 + 0.38 * diffuse : 1.0;
          float facing = max(0.0, dot(reflect(-light, surfaceNormal), view));
          float sheen = lit && diffuse > 0.0
            ? finish.x * pow(facing, finish.y) + finish.z * pow(facing, 4.0) : 0.0;
          float grain = surface && textureVisible > 0.5 ? woodGrain(modelPoint, surfaceNormal) : 1.0;
          float wood = smoothstep(0.025, 0.12, max(max(tint.r, tint.g), tint.b) - min(min(tint.r, tint.g), tint.b));
          float wet = surface ? oil : 0.0;
          float luminance = dot(tint, vec3(0.2126, 0.7152, 0.0722));
          vec3 base = mix(tint, mix(tint, vec3(luminance), 0.28) * 0.82, wet);
          grain = mix(grain, 1.0, wet * 0.46);
          if (lit && diffuse > 0.0) sheen += wet * 0.16 * pow(facing, 12.0);
          gl_FragColor = vec4(min(vec3(1.0), base * shade * mix(1.0, grain, wood) + sheen * vec3(1.0, 0.95, 0.83)), 1.0);
        }`;
      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        return shader;
      };
      this.program = gl.createProgram();
      for (const shader of [compile(gl.VERTEX_SHADER, vertex), compile(gl.FRAGMENT_SHADER, fragment)]) {
        gl.attachShader(this.program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(this.program);
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(this.program));
      this.buffer = gl.createBuffer();
      this.attributes = ["p", "color", "normal"].map(name => gl.getAttribLocation(this.program, name));
      this.uniform = Object.fromEntries(["eye", "right", "up", "forward", "scale", "near", "far", "shading", "lamp", "modelSize", "finish", "oil", "textureVisible"]
        .map(name => [name, gl.getUniformLocation(this.program, name)]));
      this.solid = this.lines = 0;
    }
    upload(mesh) {
      if (!this.gl) return;
      const gl = this.gl;
      this.solid = mesh.triangles.length * 3;
      this.lines = mesh.lines.length * 2;
      const vertices = new Float32Array((this.solid + this.lines) * 9);
      let index = 0;
      const emit = (point, color, normal) => {
        vertices.set(point, index); vertices.set(color, index + 3); vertices.set(normal, index + 6);
        index += 9;
      };
      for (const item of mesh.triangles) for (const point of item.points) emit(point, item.color, item.normal);
      for (const item of mesh.lines) { emit(item.a, item.color, [0, 0, 0]); emit(item.b, item.color, [0, 0, 0]); }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    }
    draw(camera, size, width, height, background, appearance) {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(...background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      this.attributes.forEach((index, i) => {
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, 3, gl.FLOAT, false, 36, i * 12);
      });
      for (const axis of ["eye", "right", "up", "forward"]) gl.uniform3fv(this.uniform[axis], camera[axis]);
      const f = 2.9 * Math.min(width, height);
      gl.uniform2f(this.uniform.scale, f / width, f / height);
      gl.uniform1f(this.uniform.near, size * 0.003);
      gl.uniform1f(this.uniform.far, size * 60);
      gl.uniform1f(this.uniform.shading, appearance.shading ? 1 : 0);
      gl.uniform3fv(this.uniform.lamp, lampPosition(appearance.light, 1));
      gl.uniform1f(this.uniform.modelSize, size);
      gl.uniform3fv(this.uniform.finish, finishValues(appearance.finish));
      gl.uniform1f(this.uniform.oil, appearance.oil ? 1 : 0);
      gl.uniform1f(this.uniform.textureVisible, appearance.hideTexture ? 0 : 1);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, this.solid);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.drawArrays(gl.LINES, this.solid, this.lines);
    }
  }

  return { Viewport, prism, buildDeck, deckSize, mergeMesh, outline, centered, rayBox, chamfer, markChamferFace,
    lightVector, finishValues, oiledColor };
})();
