// Reads the words out of a PDF and rebuilds them as paragraphs, so a paper can be reflowed into the magazine.
// Text only: charts, tables and pictures inside a PDF do not come along. Scans (photos of pages) have no text to read.
import * as pdfjsLib from "./pdfjs/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/worker.mjs", import.meta.url).href;

window.pdfToArticle = async function (bytes, url, fallbackTitle, opts) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
  const n = pdf.numPages;
  if (n > 120) return { ok: false, reason: "long", pages: n };
  const all = [];
  let chars = 0;
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
    const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => ({ x: it.transform[4], y: it.transform[5], h: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, w: it.width || 0, s: it.str }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) < Math.max(2, it.h * 0.45)) last.parts.push(it); else lines.push({ y: it.y, parts: [it] });
    }
    for (const ln of lines) {
      ln.parts.sort((a, b) => a.x - b.x);
      let text = "", prev = null;
      for (const p of ln.parts) { if (prev && p.x - (prev.x + prev.w) > prev.h * 0.18 && !text.endsWith(" ") && !p.s.startsWith(" ")) text += " "; text += p.s; prev = p; }
      ln.text = text.replace(/\s+/g, " ").trim(); ln.x = ln.parts[0].x; ln.x2 = Math.max(...ln.parts.map((p) => p.x + p.w)); ln.h = Math.max(...ln.parts.map((p) => p.h));
      ln.page = i; ln.edge = ln.y > vp.height * 0.92 || ln.y < vp.height * 0.07;
      if (ln.text) { all.push(ln); chars += ln.text.length; }
    }
  }
  if (chars < n * 250) return { ok: false, reason: "scan", pages: n };

  // drop page numbers and repeated running heads at the top and bottom of pages
  const seen = {};
  all.filter((l) => l.edge).forEach((l) => { const k = l.text.replace(/\d+/g, "#"); seen[k] = (seen[k] || 0) + 1; });
  const lines = all.filter((l) => !(l.edge && (/^(page\s*)?\d+(\s*of\s*\d+)?$/i.test(l.text) || (l.text.length < 90 && seen[l.text.replace(/\d+/g, "#")] >= Math.max(3, n * 0.3)))));

  // the usual text size, line spacing, and left and right edges
  const tally = (vals) => { const m = {}; vals.forEach(([v, w]) => (m[v] = (m[v] || 0) + w)); return +Object.entries(m).sort((a, b) => b[1] - a[1])[0][0]; };
  const body = tally(lines.map((l) => [Math.round(l.h * 2) / 2, l.text.length]));
  const gaps = []; for (let i = 1; i < lines.length; i++) if (lines[i].page === lines[i - 1].page) { const g = lines[i - 1].y - lines[i].y; if (g > 0 && g < body * 3) gaps.push([Math.round(g), 1]); }
  const step = gaps.length ? tally(gaps) : body * 1.2;
  const left = tally(lines.filter((l) => Math.abs(l.h - body) < 1).map((l) => [Math.round(l.x), l.text.length]));
  const right = Math.max(...lines.filter((l) => Math.abs(l.h - body) < 1).map((l) => l.x2));

  // ---- charts, diagrams and tables ----
  // In a PDF a chart is not a separate picture: it is lines and labels drawn on the page. So: find the stretches of a
  // page that sit between blocks of ordinary text, check that something is drawn there, and cut that stretch out as a picture.
  const figs = [];
  if (!opts || opts.pictures !== false) {
    const colW = right - left, byPage = {};
    lines.forEach((l) => (byPage[l.page] ||= []).push(l));
    for (const pg of Object.keys(byPage).map(Number)) {
      if (figs.length >= 30) break;
      const ls = byPage[pg];
      ls.forEach((l, i) => {
        let wideGaps = 0;
        for (let k = 1; k < l.parts.length; k++) if (l.parts[k].x - (l.parts[k - 1].x + l.parts[k - 1].w) > l.h * 2.2) wideGaps++;
        l.tab = wideGaps >= 2; // several chunks spread across the line = a table row
        const prevL = ls[i - 1], sized = Math.abs(l.h - body) <= body * 0.2;
        l.body = !l.tab && sized && (l.x2 - l.x >= colW * 0.45 || !!(prevL && prevL.body && prevL.y - l.y <= step * 1.45 && Math.abs(l.x - left) < body * 2));
      });
      const page = await pdf.getPage(pg), ops = await page.getOperatorList(), O = pdfjsLib.OPS;
      let draws = 0;
      for (const fn of ops.fnArray) if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject || fn === O.constructPath) draws++;
      if (draws < 6 && ls.filter((l) => l.tab).length < 3) continue; // a page of plain text
      const vp1 = page.getViewport({ scale: 1 }), H = vp1.height;
      const marks = [{ edge: "top" }, ...ls.filter((l) => l.body), { edge: "bottom" }], bands = [];
      for (let i = 1; i < marks.length; i++) {
        const a = marks[i - 1], b = marks[i];
        const top = a.edge ? H - 34 : a.y - body * 0.35, bottom = b.edge ? 34 : b.y + b.h * 1.15;
        if (top - bottom >= 105) bands.push({ top, bottom });
      }
      if (!bands.length) continue;
      const scale = 1.7, vp = page.getViewport({ scale }), canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const g = canvas.getContext("2d", { willReadFrequently: true });
      g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport: vp, intent: "print" }).promise;
      for (const band of bands) {
        const x0 = Math.max(0, Math.floor((left - 18) * scale)), x1 = Math.min(canvas.width, Math.ceil((right + 18) * scale));
        let y0 = Math.max(0, Math.floor((H - band.top) * scale)), y1 = Math.min(canvas.height, Math.ceil((H - band.bottom) * scale));
        if (x1 - x0 < 50 || y1 - y0 < 50) continue;
        const px = g.getImageData(x0, y0, x1 - x0, y1 - y0).data, w = x1 - x0, h = y1 - y0, rows = new Uint32Array(h);
        let ink = 0;
        for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 660) { rows[y]++; ink++; } }
        if (ink / ((w / 2) * (h / 2)) < 0.012) continue; // nearly blank: just white space
        let t = 0, b = h - 1;
        while (t < h && !rows[t] && !rows[t + 1]) t++;
        while (b > t && !rows[b] && !rows[b - 1]) b--;
        t = Math.max(0, t - 8); b = Math.min(h - 1, b + 8);
        if (b - t < 80) continue;
        const cut = document.createElement("canvas"); cut.width = w; cut.height = b - t + 1;
        cut.getContext("2d").drawImage(canvas, x0, y0 + t, w, b - t + 1, 0, 0, w, b - t + 1);
        figs.push({ page: pg, top: band.top, bottom: band.bottom, src: cut.toDataURL("image/jpeg", 0.82) });
        ls.forEach((l) => { if (!l.body && l.y < band.top && l.y > band.bottom) l.inFig = true; }); // its labels are in the picture now
      }
      canvas.width = canvas.height = 0;
    }
  }
  const waiting = [], notes = [];
  const out = []; let cur = "", words = 0, prev = null;
  let curLines = 0;
  const flush = () => {
    const t = cur.trim();
    // a short line standing alone, with no full stop, is a section heading
    const heading = curLines === 1 && t.length > 2 && t.length < 70 && /^[A-Z0-9]/.test(t) && !/[.,;:]$/.test(t) && t.split(/\s+/).length <= 9;
    if (t) { out.push(heading ? `<h3>${esc(t)}</h3>` : `<p>${esc(t)}</p>`); words += t.split(/\s+/).length; }
    cur = ""; curLines = 0;
    while (waiting.length) out.push(`<figure><img src="${waiting.shift().src}" alt=""></figure>`);
  };
  const dueFigs = (page, y) => { for (const f of figs) if (!f.placed && (f.page < page || (f.page === page && f.bottom >= y))) { f.placed = true; waiting.push(f); } if (waiting.length && !cur) flush(); };
  let title = "";
  for (const l of lines) {
    dueFigs(l.page, l.y);
    if (l.inFig) continue;
    if (l.h < body * 0.88 && l.text.length > 1) { notes.push(l.text); continue; } // small print = footnotes: gathered at the end
    const big = l.h > body * 1.18 && l.text.length < 140;
    if (big) {
      flush();
      if (l.page === 1 && !out.length) { title = (title + " " + l.text).trim(); prev = l; continue; }
      if (out.length && out[out.length - 1].startsWith("<h3>") && prev && prev.page === l.page && prev.y - l.y < l.h * 1.8) out[out.length - 1] = out[out.length - 1].replace("</h3>", " " + esc(l.text) + "</h3>");
      else out.push(`<h3>${esc(l.text)}</h3>`);
      prev = l; continue;
    }
    if (prev && cur) {
      const samePage = prev.page === l.page, gap = prev.y - l.y;
      const ended = /[.!?:”")\]]$/.test(prev.text), short = prev.x2 < right - body * 4, indented = l.x > left + body * 0.9 && Math.abs(prev.x - left) < body * 0.9;
      if ((samePage && gap > step * 1.45) || (ended && short) || (indented && ended) || (!samePage && ended && short)) flush();
    }
    if (cur && /[a-z]-$/.test(cur) && /^[a-z]/.test(l.text)) cur = cur.slice(0, -1) + l.text; else cur += (cur ? " " : "") + l.text;
    curLines++;
    prev = l;
  }
  dueFigs(Infinity, 0); flush();
  if (notes.length) {
    const joined = []; // a new note starts at a line that begins with its number
    for (const t of notes) { if (/^\d{1,3}[\s.)]/.test(t) || !joined.length) joined.push(t); else joined[joined.length - 1] += " " + t; }
    out.push("<h3>Notes</h3>"); joined.slice(0, 200).forEach((t) => out.push(`<p class="fn">${esc(t)}</p>`));
  }
  let meta = ""; try { meta = ((await pdf.getMetadata())?.info?.Title || "").trim(); } catch {}
  const good = (t) => t && t.length > 5 && /\s/.test(t) && !/\.(pdf|docx?)$/i.test(t) && !/^microsoft word|^untitled/i.test(t);
  let site = ""; try { site = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  return { title: fallbackTitle || (good(meta) ? meta : "") || title || "PDF", byline: "", site, url, html: out.join("\n"), words, minutes: Math.max(1, Math.round(words / 230)), ok: words >= 150, pages: n, fromPdf: true, figures: figs.length };
};
