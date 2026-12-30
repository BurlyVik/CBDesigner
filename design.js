"use strict";

const Wood = (() => {
  const Grid = 1, Slice = 2, Pencil = 4, Saw = 8, All = Grid | Slice;
  const lineColors = { grid: "#aaff33", knife: "#ffe23c", pencil: "#32e9ff", saw: "#ff575a" };
  const faces = ["Top", "Bottom", "North", "East", "South", "West"];
  const palette = [
    ["Unfinished", "#d0d2d1"], ["Hard Maple", "#e2c599"], ["White Oak", "#bc9765"],
    ["Black Walnut", "#6e4a39"], ["American Cherry", "#b0684a"],
    ["Eastern White Pine", "#eccf94"], ["Sapele", "#924e35"], ["Purpleheart", "#774464"]
  ];
  const add = (a, b) => a.map((value, i) => value + b[i]);
  const sub = (a, b) => a.map((value, i) => value - b[i]);
  const times = (v, k) => v.map(value => value * k);
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const length = v => Math.hypot(...v);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalized = v => times(v, 1 / (length(v) || 1));
  const turn = (p, angle) => {
    const radians = angle * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  };
  const pointKey = p => p.join(",");
  const edge = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  const key = (a, b) => edge(a, b).map(pointKey).join(":");
  const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const isSide = face => face !== "Top" && face !== "Bottom";
  function inchFraction(inches) {
    const ticks = Math.round(inches * 16);
    const remainder = ticks % 16;
    if (!remainder || Math.abs(ticks / 16 - inches) > 1e-8) return null;
    let divisor = 1;
    while (remainder % (divisor * 2) === 0) divisor *= 2;
    const whole = Math.floor(ticks / 16);
    return (whole ? whole + " " : "") + remainder / divisor + "/" + 16 / divisor;
  }

  class Board {
    constructor(divisions, defaultWood = 0, width = 1, height = 1, pitch) {
      this.divisions = divisions;
      this.width = width;
      this.height = height;
      this.ruling = squareGrid(width, height, divisions, 2, pitch);
      this.xExtent = (this.ruling.columns.length - 1) * 2;
      this.yExtent = (this.ruling.rows.length - 1) * 2;
      this.triangles = [];
      this.edges = new Map();
      for (let y = 0; y < this.yExtent; y += 2) {
        for (let x = 0; x < this.xExtent; x += 2) {
          const corners = [[x, y], [x + 2, y], [x + 2, y + 2], [x, y + 2]];
          for (let side = 0; side < 4; side++) {
            const points = [corners[side], corners[(side + 1) % 4], [x + 1, y + 1]];
            const index = this.triangles.length;
            const edges = points.map((a, i) => {
              const b = points[(i + 1) % 3], name = key(a, b);
              if (!this.edges.has(name)) this.edges.set(name, { points: edge(a, b), next: [], kind: 0 });
              const item = this.edges.get(name);
              item.next.push(index);
              return item;
            });
            this.triangles.push({ points, edges, wood: defaultWood, column: x / 2, row: y / 2 });
          }
        }
      }
    }
    normalized(point) {
      return point.map((value, axis) => {
        const ticks = axis ? this.ruling.rows : this.ruling.columns;
        const cell = clamp(Math.floor(value / 2), 0, ticks.length - 2);
        return (ticks[cell] + (ticks[cell + 1] - ticks[cell]) * (value / 2 - cell)) / (axis ? this.height : this.width);
      });
    }
    fromNormalized(point) {
      return point.map((fraction, axis) => {
        const ticks = axis ? this.ruling.rows : this.ruling.columns;
        const distance = fraction * (axis ? this.height : this.width);
        const next = ticks.findIndex(tick => tick > distance);
        const cell = next < 0 ? ticks.length - 2 : Math.max(0, next - 1);
        return 2 * (cell + (distance - ticks[cell]) / (ticks[cell + 1] - ticks[cell]));
      });
    }
    copy() {
      const copy = new Board(this.divisions, 0, this.width, this.height, this.ruling.pitch);
      this.triangles.forEach((triangle, i) => { copy.triangles[i].wood = triangle.wood; });
      this.edges.forEach((value, name) => { copy.edges.get(name).kind = value.kind; });
      return copy;
    }
    mark(a, b, kind, erase = false) {
      const delta = sub(b, a), steps = Math.max(...delta.map(Math.abs));
      if (!steps) return false;
      const diagonal = delta[0] && delta[1];
      if (diagonal && Math.abs(delta[0]) !== Math.abs(delta[1])) return false;
      const hop = diagonal ? 1 : 2, direction = delta.map(Math.sign);
      let changed = false;
      for (let i = 0; i < steps; i += hop) {
        const segment = this.edges.get(key(add(a, times(direction, i)), add(a, times(direction, i + hop))));
        if (!segment || segment.next.length !== 2) continue;
        const next = erase ? segment.kind & ~kind : segment.kind | kind;
        changed ||= next !== segment.kind;
        segment.kind = next;
      }
      return changed;
    }
    toggleGrid(vertical, coordinate) {
      if (coordinate <= 0 || coordinate >= (vertical ? this.xExtent : this.yExtent) || coordinate % 2) return false;
      const a = vertical ? [coordinate, 0] : [0, coordinate];
      const b = vertical ? [coordinate, this.yExtent] : [this.xExtent, coordinate];
      const next = vertical ? [coordinate, 2] : [2, coordinate];
      return this.mark(a, b, Grid, Boolean(this.edges.get(key(a, next)).kind & Grid));
    }
    parts(mask, gridCells = false) {
      const ids = new Int32Array(this.triangles.length).fill(-1);
      const groups = [];
      this.triangles.forEach((_, index) => {
        if (ids[index] >= 0) return;
        const queue = [index], id = groups.length;
        ids[index] = id;
        for (let i = 0; i < queue.length; i++) {
          const current = queue[i];
          for (const segment of this.triangles[current].edges) {
            if (segment.kind & mask || segment.next.length !== 2) continue;
            const [a, b] = segment.points;
            if (gridCells && (a[0] === b[0] || a[1] === b[1])) continue;
            const other = segment.next[0] === current ? segment.next[1] : segment.next[0];
            if (ids[other] >= 0) continue;
            ids[other] = id;
            queue.push(other);
          }
        }
        groups.push(queue);
      });
      return { ids, groups };
    }
    at(point) {
      if (point[0] < -1e-8 || point[1] < -1e-8 || point[0] > this.xExtent + 1e-8 || point[1] > this.yExtent + 1e-8)
        return -1;
      const column = clamp(Math.floor(point[0] / 2), 0, this.xExtent / 2 - 1);
      const row = clamp(Math.floor(point[1] / 2), 0, this.yExtent / 2 - 1);
      const start = (row * this.xExtent / 2 + column) * 4;
      for (let i = start; i < start + 4; i++) {
        const points = this.triangles[i].points;
        if (points.every((a, j) => cross2(sub(points[(j + 1) % 3], a), sub(point, a)) >= -1e-8)) return i;
      }
      return -1;
    }
    paint(point, wood) {
      const hit = this.at(point);
      if (hit < 0) return false;
      const parts = this.parts(Pencil);
      const region = parts.groups[parts.ids[hit]];
      const reachesBorder = region.some(index => this.triangles[index].edges.some(edge => edge.next.length === 1));
      for (const index of reachesBorder ? [hit] : region) this.triangles[index].wood = wood;
      return true;
    }
    eraseAcross(start, end, aspect = 1, mark = Pencil) {
      const drag = sub(end, start);
      if (length(drag) < 0.15) return false;
      const lines = this.strokes(mark);
      let changed = false;
      for (const [a, b] of lines) {
        const line = sub(b, a), cross = cross2(drag, line);
        const d = [drag[0], drag[1] * aspect], l = [line[0], line[1] * aspect];
        if (Math.abs(cross) < 1e-8 || Math.abs(dot(d, l)) > 0.35 * length(d) * length(l)) continue;
        const from = sub(a, start), t = cross2(from, line) / cross, u = cross2(from, drag) / cross;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) changed = this.mark(a, b, mark, true) || changed;
      }
      return changed;
    }
    strokes(mask = Pencil | Slice | Saw) {
      return mergeEdges([...this.edges.values()].filter(item => item.kind & mask).map(item => item.points));
    }
  }

  function mergeEdges(segments) {
    const edges = new Set(segments.map(([a, b]) => key(a, b)));
    const strokes = [];
    for (const [a, b] of segments) {
      const delta = sub(b, a);
      if (edges.has(key(sub(a, delta), a))) continue;
      let end = b;
      while (edges.has(key(end, add(end, delta)))) end = add(end, delta);
      strokes.push([a, end]);
    }
    return strokes;
  }

  class Design {
    constructor(divisions = 4, stock = { w: 300, l: 300, h: 300 }) {
      this.divisions = divisions;
      this.stock = { ...stock };
      const pitch = Math.max(Math.min(stock.w, stock.l) / divisions, Math.max(stock.w, stock.l, stock.h) / 256);
      this.boards = {};
      for (const face of ["Top", ...faces.filter(isSide)]) {
        const [w, h] = faceSize(face, stock);
        this.boards[face] = new Board(divisions, face === "Top" ? 0 : -1, w, h, pitch);
      }
      this.heightSlices = new Set();
    }
    board(face) { return this.boards[face === "Bottom" ? "Top" : face]; }
    copy() {
      const cloned = new Design(this.divisions, this.stock);
      for (const face of Object.keys(this.boards)) cloned.boards[face] = this.boards[face].copy();
      cloned.heightSlices = new Set(this.heightSlices);
      return cloned;
    }
    resize(stock) {
      const updated = new Design(this.divisions, stock);
      for (const [face, board] of Object.entries(this.boards)) {
        const next = updated.board(face);
        for (const [name, item] of board.edges) {
          const target = next.edges.get(name);
          if (item.kind && target?.next.length === 2) target.kind = item.kind;
        }
        for (const [i, triangle] of next.triangles.entries()) {
          const index = (triangle.row * board.xExtent / 2 + triangle.column) * 4 + i % 4;
          if (triangle.column < board.xExtent / 2 && triangle.row < board.yExtent / 2)
            triangle.wood = board.triangles[index].wood;
        }
      }
      for (const row of this.heightSlices) if (row < updated.board("North").yExtent) updated.heightSlices.add(row);
      return updated;
    }
    regrid(divisions) {
      const updated = new Design(divisions, this.stock);
      for (const [face, before] of Object.entries(this.boards)) {
        const after = updated.board(face);
        for (const triangle of after.triangles) {
          const center = times(triangle.points.reduce(add, [0, 0]), 1 / 3);
          const index = before.at(before.fromNormalized(after.normalized(center)));
          if (index >= 0) triangle.wood = before.triangles[index].wood;
        }
        for (const flag of [Grid, Slice, Pencil, Saw]) {
          for (const [a, b] of before.strokes(flag)) {
            const start = snap(after.fromNormalized(before.normalized(a)), after);
            const end = constrain(start, snap(after.fromNormalized(before.normalized(b)), after), after);
            after.mark(start, end, flag);
          }
        }
      }
      const oldSide = this.board("North"), newSide = updated.board("North");
      for (const row of this.heightSlices) {
        const mapped = snap(newSide.fromNormalized(oldSide.normalized([0, row])), newSide, true)[1];
        if (mapped > 0 && mapped < newSide.yExtent) updated.heightSlices.add(mapped);
      }
      return updated;
    }
    slice(face, vertical, coordinate) {
      if (!isSide(face)) return this.board("Top").toggleGrid(vertical, coordinate);
      if (!vertical) {
        if (this.heightSlices.has(coordinate)) this.heightSlices.delete(coordinate);
        else this.heightSlices.add(coordinate);
        return true;
      }
      const reversed = face === "South" || face === "West";
      const axis = face === "North" || face === "South" ? 0 : 1;
      const top = this.board("Top"), at = this.board(face).normalized([coordinate, 0])[0];
      const location = [0, 0];
      location[axis] = reversed ? 1 - at : at;
      return top.toggleGrid(axis === 0, Math.round(top.fromNormalized(location)[axis] / 2) * 2);
    }
    gridLines(face) {
      const board = this.board("Top");
      const source = board.strokes(Grid);
      if (!isSide(face)) return source;
      const xAxis = face === "North" || face === "South";
      const reversed = face === "South" || face === "West";
      const side = this.board(face);
      const columns = source.filter(([a, b]) => (a[0] === b[0]) === xAxis).map(([a]) => {
        const value = board.normalized(a)[xAxis ? 0 : 1];
        const column = side.fromNormalized([reversed ? 1 - value : value, 0])[0];
        return [[column, 0], [column, side.yExtent]];
      });
      return columns.concat([...this.heightSlices].map(row => [[0, row], [side.xExtent, row]]));
    }
    boundaryWood(face, column) {
      const top = this.board("Top"), side = this.board(face);
      const t = side.normalized([column * 2 + 1, 0])[0];
      const point = ({ North: [t, 0], East: [1, t], South: [1 - t, 1], West: [0, 1 - t] })[face];
      return top.triangles[top.at(top.fromNormalized(point))]?.wood ?? 0;
    }
    color(face, triangle) { return triangle.wood < 0 ? this.boundaryWood(face, triangle.column) : triangle.wood; }
    fillRegion(face, point, wood) {
      const board = this.board(face), hit = board.at(point);
      if (hit < 0) return;
      const regions = board.parts(Pencil);
      for (const index of regions.groups[regions.ids[hit]]) board.triangles[index].wood = wood;
    }
  }

  function faceSize(face, stock) {
    return [face === "East" || face === "West" ? stock.l : stock.w, isSide(face) ? stock.h : stock.l];
  }
  function squareGrid(width, height, divisions, extent, suggested) {
    const pitch = suggested || Math.max(Math.min(width, height) / divisions, Math.max(width, height) / 256);
    const ticks = size => {
      const values = [0];
      for (let i = 1; i * pitch < size - pitch * 1e-8; i++) values.push(i * pitch);
      values.push(size);
      return values;
    };
    const columns = ticks(width), rows = ticks(height);
    const lines = [
      ...columns.slice(1, -1).map(value => [[value * extent / width, 0], [value * extent / width, extent]]),
      ...rows.slice(1, -1).map(value => [[0, value * extent / height], [extent, value * extent / height]])
    ];
    return { pitch, columns, rows, lines };
  }
  function position(face, point, stock, extent) {
    const [u, v] = typeof extent === "number" ? point.map(value => value / extent) : extent.normalized(point);
    switch (face) {
      case "North": return [u * stock.w, 0, (1 - v) * stock.h];
      case "East": return [stock.w, u * stock.l, (1 - v) * stock.h];
      case "South": return [(1 - u) * stock.w, stock.l, (1 - v) * stock.h];
      case "West": return [0, (1 - u) * stock.l, (1 - v) * stock.h];
      default: return [u * stock.w, v * stock.l, face === "Top" ? stock.h : 0];
    }
  }
  function snap(point, board, cornersOnly = false) {
    const limits = [board.xExtent, board.yExtent];
    const corner = point.map((value, axis) => clamp(Math.round(value / 2) * 2, 0, limits[axis]));
    if (cornersOnly) return corner;
    const center = point.map((value, axis) => clamp(2 * Math.floor(value / 2) + 1, 1, limits[axis] - 1));
    return length(sub(point, center)) < length(sub(point, corner)) ? center : corner;
  }
  function constrain(start, target, board) {
    let best = start, distance = length(sub(start, target));
    const directions = [[1,1],[1,-1],[-1,1],[-1,-1]];
    // Cell centers connect along diagonals; only grid intersections have orthogonal edges.
    if (start.every(value => value % 2 === 0)) directions.push([2,0],[-2,0],[0,2],[0,-2]);
    for (const direction of directions) {
      for (let next = add(start, direction); next[0] >= 0 && next[1] >= 0 &&
        next[0] <= board.xExtent && next[1] <= board.yExtent; next = add(next, direction)) {
        const candidate = length(sub(next, target));
        if (candidate < distance) { best = next; distance = candidate; }
      }
    }
    return best;
  }
  function snapshot(design) {
    return {
      divisions: design.divisions, gridCoordinateExtent: design.board("Top").xExtent,
      heightSlices: [...design.heightSlices].sort((a, b) => a - b),
      faces: Object.entries(design.boards).map(([face, board]) => ({
        face, columns: board.ruling.columns, rows: board.ruling.rows, marks: [...board.edges.values()].filter(item => item.kind).map(({ points, kind }) =>
          ({ from: points[0], to: points[1], kind })),
        woodByTriangle: board.triangles.map(t => t.wood)
      })), mirroredFace: "Bottom uses Top"
    };
  }
  function applyDeckFaces(template, slots, pending) {
    const updates = [...pending].map(([face, slot]) => {
      const source = slots.get(slot)?.design || template;
      return [face, face === "Height slices" ? new Set(source.heightSlices) : source.board(face).copy()];
    });
    for (const target of [template, ...[...slots.values()].map(slot => slot.design).filter(Boolean)]) {
      for (const [face, board] of updates) {
        if (face === "Height slices") target.heightSlices = new Set(board);
        else target.boards[face] = board.copy();
      }
    }
    pending.clear();
  }

  return { Grid, Slice, Pencil, Saw, All, lineColors, faces, palette, Board, Design, faceSize, squareGrid, inchFraction, position, isSide, snap, constrain,
    add, sub, times, dot, length, cross, normalized, turn, clamp, mergeEdges, snapshot, applyDeckFaces };
})();
