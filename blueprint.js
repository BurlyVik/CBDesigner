"use strict";

const Blueprint = (() => {
  const { faces, faceSize, position, length, sub, palette, All, mergeEdges } = Wood;
  const visibleFaces = ["West", "North", "Top"];
  const isoX = Math.sqrt(3) / 2;
  const isometric = (x, y, z) => [isoX * (x - y), z + 0.5 * (x + y)];
  const num = value => String(Math.round(value * 1000) / 1000);
  const pdfText = value => String(value).replace(/[\u0080-\uFFFF]/g, "-").replace(/[\\()]/g, character => "\\" + character);
  const measure = (value, unit) => {
    const size = value / (unit === "in" ? 25.4 : 1);
    return ((unit === "in" && Wood.inchFraction(size)) || Number(size.toFixed(2))) + " " + unit;
  };

  class Pdf {
    constructor() { this.pages = []; }
    page(title) {
      this.lines = [];
      this.pages.push(this.lines);
      this.text(42, 744, 21, title);
    }
    text(x, y, size, text) {
      this.lines.push("0.13 0.18 0.24 rg BT /F " + num(size) + " Tf " + num(x) + " " + num(y) +
        " Td (" + pdfText(text) + ") Tj ET");
    }
    line(a, b, strong = true, saw = false) {
      this.lines.push((saw ? "q 0.8 0.12 0.16 RG 1.5 w [6 4] 0 d " :
        strong ? "0.1 0.24 0.34 RG 1 w " : "0.58 0.65 0.69 RG 0.4 w ") +
        a.map(num).join(" ") + " m " + b.map(num).join(" ") + " l S" + (saw ? " Q" : ""));
    }
    triangle(points, color) {
      const rgb = [1, 3, 5].map(i => num(parseInt(color.slice(i, i + 2), 16) / 255));
      const [a, b, c] = points.map(point => point.map(num).join(" "));
      this.lines.push(rgb.join(" ") + " rg " + a + " m " + b + " l " + c + " l h f");
    }
    dimension(x, y, value) {
      const width = value.length * 5 + 7;
      this.lines.push("1 1 1 rg " + num(x - 3) + " " + num(y - 3) + " " + width + " 13 re f");
      this.text(x, y, 9, value);
    }
    bytes() {
      const children = this.pages.map((_, i) => (4 + i * 2) + " 0 R").join(" ");
      const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [" + children + "] /Count " + this.pages.length + " >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
      ];
      this.pages.forEach((lines, i) => {
        const stream = lines.join("\n") + "\n";
        objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> >> /Contents " + (5 + i * 2) + " 0 R >>");
        objects.push("<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream");
      });
      let contents = "%PDF-1.4\n";
      const offsets = objects.map((object, i) => {
        const offset = contents.length;
        contents += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
        return offset;
      });
      const xref = contents.length;
      contents += "xref\n0 " + (offsets.length + 1) + "\n0000000000 65535 f \n";
      offsets.forEach(offset => { contents += String(offset).padStart(10, "0") + " 00000 n \n"; });
      return contents + "trailer\n<< /Size " + (offsets.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
    }
  }
  function outline(pdf, board, project) {
    const corners = [[0, 0], [board.xExtent, 0], [board.xExtent, board.yExtent], [0, board.yExtent]];
    corners.forEach((point, i) => pdf.line(project(point), project(corners[(i + 1) % 4])));
  }
  function gridLines(board, includeEnds = false) {
    const result = [];
    for (let y = includeEnds ? 0 : 2; y <= board.yExtent - (includeEnds ? 0 : 2); y += 2)
      result.push({ name: "Row " + y / 2, edge: [[0, y], [board.xExtent, y]] });
    for (let x = includeEnds ? 0 : 2; x <= board.xExtent - (includeEnds ? 0 : 2); x += 2)
      result.push({ name: "Column " + x / 2, edge: [[x, 0], [x, board.yExtent]] });
    return result;
  }
  function callout(pdf, a, b, label, dx = 4, dy = 7) {
    pdf.text((a[0] + b[0]) / 2 + dx, (a[1] + b[1]) / 2 + dy, 9, label);
  }
  function schedule(pdf, title, rows, start = 225) {
    let y = start;
    pdf.text(42, y, 10, "Line"); pdf.text(235, y, 10, "Length");
    pdf.line([42, y - 5], [310, y - 5], false);
    y -= 20;
    for (const [index, name, value] of rows) {
      if (y < 45) { pdf.page(title + " (continued)"); y = 710; }
      pdf.text(42, y, 9, "#" + index + "  " + name);
      pdf.text(235, y, 9, value);
      y -= 15;
    }
  }
  function colorFace(pdf, design, face, project) {
    for (const triangle of design.board(face).triangles) {
      const wood = design.color(face, triangle);
      if (wood) pdf.triangle(triangle.points.map(project), palette[wood][1]);
    }
  }
  function physicalLength(face, a, b, stock, extent, unit) {
    return measure(length(sub(position(face, a, stock, extent), position(face, b, stock, extent))), unit);
  }
  function spatial(pdf, design, stock, unit, grid) {
    const title = grid ? "3D grid lengths" : "3D design lengths";
    pdf.page(title);
    const scale = Math.min(410 / (isoX * (stock.w + stock.l)), 380 / (stock.h + 0.5 * (stock.w + stock.l)));
    const center = isometric(stock.w / 2, stock.l / 2, stock.h / 2);
    const project = point => isometric(...point).map((value, axis) => [306, 470][axis] + (value - center[axis]) * scale);
    const rows = [];
    const marked = visibleFaces.map(face => grid ? design.gridLines(face).map(edge => ({ edge })) : designMarks(design.board(face)));
    const direct = marked.reduce((sum, lines) => sum + lines.length, 0) <= 8;
    visibleFaces.forEach((face, index) => {
      const board = design.board(face);
      const points = point => project(position(face, point, stock, board));
      if (grid) for (const { edge: [a, b] } of gridLines(board)) pdf.line(points(a), points(b), false);
      else colorFace(pdf, design, face, points);
      outline(pdf, board, points);
      for (const { edge: [a, b], saw } of marked[index]) {
        const value = physicalLength(face, a, b, stock, board, unit);
        rows.push([rows.length + 1, face + (saw ? " face saw cut" : " face"), value]);
        pdf.line(points(a), points(b), true, saw);
        callout(pdf, points(a), points(b), direct ? value : "#" + rows.length);
      }
    });
    callout(pdf, project([0, 0, 0]), project([stock.w, 0, 0]), measure(stock.w, unit), 0, -17);
    callout(pdf, project([0, 0, 0]), project([0, 0, stock.h]), measure(stock.h, unit), -40);
    callout(pdf, project([0, 0, stock.h]), project([0, stock.l, stock.h]), measure(stock.l, unit), -43, 13);
    if (grid) pdf.text(42, 246, 10, "Square grid spacing varies by face. See individual face sheets.");
    if (rows.length) schedule(pdf, title, rows);
    else pdf.text(42, 215, 10, grid ? "No grid slices on the visible faces." : "No design lines on the visible faces.");
  }
  function designMarks(board) {
    return [
      ...board.strokes(Wood.Pencil | Wood.Slice).map(edge => ({ edge })),
      ...board.strokes(Wood.Saw).map(edge => ({ edge, saw: true }))
    ];
  }
  function faceSheet(pdf, design, stock, unit, face, grid) {
    const title = face + " face / " + (grid ? "Grid" : "Design");
    pdf.page(title);
    const board = design.board(face), [width, height] = faceSize(face, stock);
    const scale = Math.min(462 / width, 309 / height);
    const project = point => {
      const [x, y] = board.normalized(point);
      return [306 + (x - 0.5) * width * scale, 555 + (0.5 - y) * height * scale];
    };
    if (!grid) colorFace(pdf, design, face, project);
    outline(pdf, board, project);
    const rows = grid ? gridLines(board, true) : [];
    const marked = grid ? design.gridLines(face).map(edge => ({ edge })) : designMarks(board);
    for (const { edge, saw } of marked) rows.push({ name: saw ? "Saw cut" : grid ? "Grid slice" : "Design line", edge, saw, marked: true });
    pdf.text(42, 384, 10, "Face size " + measure(width, unit) + " x " + measure(height, unit));
    if (grid) pdf.text(306, 384, 10, "Square grid spacing " + measure(board.ruling.pitch, unit));
    const detail = rows.map(({ name, edge: [a, b], saw, marked: highlight }, index) => {
      const value = physicalLength(face, a, b, stock, board, unit);
      pdf.line(project(a), project(b), Boolean(highlight), saw);
      if (highlight) {
        const [start, end] = [project(a), project(b)];
        pdf.dimension((start[0] + end[0]) / 2 + 4, (start[1] + end[1]) / 2 + 5, value);
      }
      return [index + 1, name, value];
    });
    if (detail.length) schedule(pdf, title, detail, 358);
    else pdf.text(42, 354, 10, "No design lines on this face.");
  }
  function pieces(pdf, design, stock, unit, sawOnly = false) {
    const board = design.board("Top"), depth = design.board("North");
    const { ids, groups } = board.parts(sawOnly ? Wood.Saw : All);
    const layers = [0, ...(sawOnly ? [] : [...design.heightSlices].sort((a, b) => a - b)), depth.yExtent];
    if (groups.length === 1 && layers.length === 2) return;
    const boundaries = groups.map(() => new Set());
    for (const segment of board.edges.values()) {
      const parts = [...new Set(segment.next.map(index => ids[index]))];
      if (segment.next.length === 1 || parts.length > 1)
        for (const part of parts) boundaries[part].add(segment);
    }
    boundaries.forEach((boundary, part) => {
      const edges = mergeEdges([...boundary].map(item => item.points));
      for (let layer = 0; layer < layers.length - 1; layer++) {
        const height = stock.h * (depth.normalized([0, layers[layer + 1]])[1] - depth.normalized([0, layers[layer]])[1]);
        const title = sawOnly ? "Saw-cut piece " + (part + 1) : "Cut piece " + (part + 1) + " / Layer " + (layer + 1);
        pdf.page(title);
        const raw = (point, z) => {
          const [x, y] = board.normalized(point);
          return isometric(x * stock.w, y * stock.l, z);
        };
        const points = edges.flat().map(point => raw(point, 0));
        const box = [0, 1].map(i => [Math.min(...points.map(point => point[i])), Math.max(...points.map(point => point[i]))]);
        box[1][1] += height;
        const scale = Math.min(410 / (box[0][1] - box[0][0]), 380 / (box[1][1] - box[1][0]));
        const project = (point, z) => raw(point, z).map((value, i) => [306, 485][i] + (value - (box[i][0] + box[i][1]) / 2) * scale);
        const corners = new Map(edges.flat().map(point => [point.join(","), point]));
        for (const point of corners.values()) pdf.line(project(point, 0), project(point, height), false);
        const details = edges.map(([a, b], index) => {
          pdf.line(project(a, 0), project(b, 0), false);
          pdf.line(project(a, height), project(b, height));
          const value = physicalLength("Top", a, b, stock, board, unit);
          callout(pdf, project(a, height), project(b, height), edges.length <= 8 ? value : "#" + (index + 1));
          return [index + 1, sawOnly ? "Edge face" : "Edge", sawOnly ? value + " x " + measure(height, unit) : value];
        });
        const front = [...corners.values()].sort((a, b) => project(a, 0)[1] - project(b, 0)[1])[0];
        callout(pdf, project(front, 0), project(front, height), measure(height, unit), 8, 0);
        pdf.text(42, 250, 10, "Extrusion length " + measure(height, unit));
        schedule(pdf, title, details);
      }
    });
  }
  function createPdf(design, stock, unit) {
    const pdf = new Pdf();
    spatial(pdf, design, stock, unit, true);
    spatial(pdf, design, stock, unit, false);
    pieces(pdf, design, stock, unit, true);
    pieces(pdf, design, stock, unit);
    for (const face of faces) {
      faceSheet(pdf, design, stock, unit, face, true);
      faceSheet(pdf, design, stock, unit, face, false);
    }
    return pdf.bytes();
  }
  function projectData(state) {
    const metrics = View3D.deckSize(state.stock, state.steps);
    return {
      format: "Cutting Board Metrics", version: 2, projectName: state.projectName, displayUnit: state.unit,
      appearance: {
        shading: state.shading, showLight: state.showLight, hideTexture: state.hideTexture,
        finish: state.finish, oilFinish: state.oilFinish,
        lightDirection: state.lightDirection, lightElevation: state.lightElevation,
        chamfer: state.chamfer, chamferFaces: { ...state.chamferFaces }, chamferTypes: { ...state.chamferTypes }
      },
      stock: { shape: state.shape, widthMm: state.stock.w, heightMm: state.stock.l, lengthMm: state.stock.h },
      deck: {
        widthAddedMm: state.steps.w, heightAddedMm: state.steps.l, lengthAddedMm: state.steps.h,
        widthMm: metrics.w, heightMm: metrics.l, lengthMm: metrics.h,
        slots: [...state.slots.entries()].filter(([, value]) => value.rotation || value.design).map(([name, value]) => {
          const [column, row, layer] = name.split(",").map(Number);
          return { column, row, layer, rotationDegrees: value.rotation || 0,
            design: value.design ? Wood.snapshot(value.design) : null };
        })
      },
      design: Wood.snapshot(state.design)
    };
  }
  function download(contents, mediaType, name) {
    const url = URL.createObjectURL(new Blob([contents], { type: mediaType }));
    const link = document.createElement("a");
    link.href = url; link.download = name; document.body.append(link);
    link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function safeName(name) {
    return (name || "Cutting Board").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim().replace(/[. ]+$/, "") || "Cutting Board";
  }
  function readDesign(data, stock) {
    if (!data || !Number.isInteger(data.divisions) || data.divisions < 1 || data.divisions > 32 || !Array.isArray(data.faces))
      throw Error("The saved design is incomplete or has an invalid grid.");
    const design = new Wood.Design(data.divisions, stock);
    for (const item of data.faces) {
      const board = design.boards[item?.face];
      if (!board || !Array.isArray(item.marks) || !Array.isArray(item.woodByTriangle)) continue;
      for (const mark of item.marks) {
        const valid = point => Array.isArray(point) && point.length === 2 && point.every(Number.isInteger);
        if (valid(mark?.from) && valid(mark?.to) && Number.isInteger(mark.kind) &&
          mark.from[0] >= 0 && mark.from[1] >= 0 && mark.to[0] >= 0 && mark.to[1] >= 0 &&
          mark.from[0] <= board.xExtent && mark.to[0] <= board.xExtent &&
          mark.from[1] <= board.yExtent && mark.to[1] <= board.yExtent)
          board.mark(mark.from, mark.to, mark.kind & (Wood.Grid | Wood.Slice | Wood.Pencil | Wood.Saw));
      }
      const savedColumns = Array.isArray(item.columns) ? item.columns.length - 1 : data.divisions;
      const savedRows = Array.isArray(item.rows) ? item.rows.length - 1 : data.divisions;
      for (const [index, triangle] of board.triangles.entries()) {
        if (triangle.column >= savedColumns || triangle.row >= savedRows) continue;
        const wood = item.woodByTriangle[(triangle.row * savedColumns + triangle.column) * 4 + index % 4];
        if (Number.isInteger(wood) && wood >= (Wood.isSide(item.face) ? -1 : 0) && wood < palette.length) triangle.wood = wood;
      }
    }
    if (Array.isArray(data.heightSlices)) for (const row of data.heightSlices)
      if (Number.isInteger(row) && row > 0 && row < design.board("North").yExtent && row % 2 === 0) design.heightSlices.add(row);
    return design;
  }
  function readProject(text) {
    const file = JSON.parse(text);
    if (file?.format !== "Cutting Board Metrics" || ![1, 2].includes(file.version) || !file.stock)
      throw Error("Choose a Cuttingboard Designer .cbm project.");
    const legacy = file.version === 1;
    const stock = { w: file.stock.widthMm, h: legacy ? file.stock.heightMm : file.stock.lengthMm,
      l: legacy ? file.stock.lengthMm : file.stock.heightMm };
    if (Object.values(stock).some(size => !Number.isFinite(size) || size <= 0 || !Number.isFinite(size * 2)))
      throw Error("The saved stock dimensions are invalid.");
    const unit = file.displayUnit === "in" ? "in" : "mm";
    const deck = file.deck || {};
    const addition = (current, old, scale) => {
      const value = legacy ? deck[old] * scale : deck[current];
      return Number.isFinite(value) && value >= 0 ? value : 0;
    };
    const steps = { w: addition("widthAddedMm", "widthSteps", 25.4),
      h: addition("lengthAddedMm", "heightSteps", 12.7), l: addition("heightAddedMm", "lengthSteps", 25.4) };
    const design = readDesign(file.design, stock), slots = new Map();
    if (Array.isArray(deck.slots)) for (const slot of deck.slots) {
      const coordinates = [slot?.column, slot?.row, slot?.layer];
      if (!coordinates.every(value => Number.isSafeInteger(value) && value >= 0)) continue;
      const rotation = Number.isFinite(slot.rotationDegrees) ? slot.rotationDegrees % 360 : 0;
      slots.set(coordinates.join(","), {
        rotation: stock.w === stock.l ? rotation : Math.trunc(rotation / 180) * 180,
        design: slot.design ? readDesign(slot.design, stock) : null
      });
    }
    const shape = stock.w === stock.l && stock.w === stock.h && file.stock.shape !== "Custom" ? "Cube" :
      stock.w === stock.l && stock.h === 2 * stock.w && file.stock.shape !== "Custom" ? "Rectangle" : "Custom";
    return { stock, steps, shape, unit, design, slots, appearance: file.appearance || {},
      projectName: typeof file.projectName === "string" ? file.projectName.trim().slice(0, 100) || "Cutting Board" : "Cutting Board" };
  }
  return {
    createPdf, projectData, readProject,
    exportPdf: (design, stock, unit, name) => download(createPdf(design, stock, unit), "application/pdf", safeName(name) + " Blueprint.pdf"),
    saveProject: state => download(JSON.stringify(projectData(state), null, 2), "application/json", safeName(state.projectName) + ".cbm")
  };
})();
