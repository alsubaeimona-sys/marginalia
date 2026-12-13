// Pulls the readable article out of a web page: headline, author, and the body paragraphs, nothing else.
// Used by the magazine maker. Works on the page's HTML as text, so it runs anywhere a browser does.
function extractArticle(html, url, opts) {
  const withPictures = !opts || opts.pictures !== false;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const meta = (sel) => (doc.querySelector(sel)?.getAttribute("content") || "").trim();
  const abs = (u) => { try { return new URL(u, url).href; } catch { return ""; } };

  let title = meta('meta[property="og:title"]') || (doc.querySelector("h1")?.textContent || "").trim() || (doc.title || "").trim();
  title = title.split(" | ")[0].replace(/\s+/g, " ").trim();
  let byline = meta('meta[name="author"]') || (doc.querySelector('[rel="author"], [itemprop="author"], [class*="byline" i]')?.textContent || "");
  byline = byline.replace(/\s+/g, " ").replace(/^by\s+/i, "").trim();
  if (byline.length > 80 || /^https?:/.test(byline)) byline = "";

  // Interactive charts live in frames that cannot be printed: leave a short marker where each one was.
  doc.querySelectorAll("iframe").forEach((f) => {
    const src = f.getAttribute("src") || f.getAttribute("data-src") || "";
    if (/datawrapper|flourish|infogram|tableau|plotly|chart/i.test(src)) { const p = doc.createElement("p"); p.textContent = "[Interactive chart here. Open the original to see it.]"; p.setAttribute("data-chart", "1"); f.replaceWith(p); }
  });
  doc.querySelectorAll("script, style, noscript, iframe, form, nav, aside, footer, header nav, button, svg, template, dialog, select, input, textarea").forEach((n) => n.remove());
  const JUNK = /(^|[\s_-])(share|social|newsletter|subscribe|related|promo|advert|ads?|comment|comments|footer|cookie|recirc|signup|sign-up|sidebar|popup|modal|breadcrumb|toolbar|most-read|trending|outbrain|taboola)([\s_-]|$)/i;
  doc.querySelectorAll("[class], [id]").forEach((n) => {
    const label = (typeof n.className === "string" ? n.className : "") + " " + (n.id || "");
    if (JUNK.test(label) && n.tagName !== "BODY" && n.tagName !== "ARTICLE" && n.tagName !== "MAIN" && n.tagName !== "P" && !n.querySelector("article") && n.textContent.length < 3000) n.remove();
  });

  // Score every container by how much paragraph text it holds, then take the deepest one that holds most of it.
  const score = new Map();
  doc.querySelectorAll("p").forEach((p) => {
    const len = p.textContent.trim().length;
    if (len < 60) return;
    for (let n = p.parentElement; n; n = n.parentElement) score.set(n, (score.get(n) || 0) + len);
  });
  const total = score.get(doc.body) || 0;
  let best = doc.body;
  for (;;) {
    const next = [...best.children].find((c) => (score.get(c) || 0) >= total * 0.7);
    if (!next) break;
    best = next;
  }

  const INLINE = { EM: "em", I: "em", STRONG: "strong", B: "strong", SUP: "sup", SUB: "sub", CODE: "code" };
  const inline = (node) => {
    let out = "";
    node.childNodes.forEach((c) => {
      if (c.nodeType === 3) out += esc(c.nodeValue);
      else if (c.nodeType === 1) {
        if (c.tagName === "BR") out += "<br>";
        else if (INLINE[c.tagName]) out += `<${INLINE[c.tagName]}>${inline(c)}</${INLINE[c.tagName]}>`;
        else out += inline(c);
      }
    });
    return out.replace(/\s+/g, " ");
  };
  // Pick the largest version of a picture (sites list several sizes), and cope with pictures that load late.
  const pickSrc = (img) => {
    const sets = [img.getAttribute("srcset"), img.getAttribute("data-srcset"), ...[...(img.closest("picture")?.querySelectorAll("source") || [])].map((x) => x.getAttribute("srcset") || x.getAttribute("data-srcset"))].filter(Boolean);
    let best = "", bestW = 0;
    for (const set of sets) for (const part of set.split(/,\s+(?=\S)/)) {
      const [u, size] = part.trim().split(/\s+/); const w = parseFloat(size) || 1;
      if (u && w >= bestW && w <= 2000) { best = u; bestW = w; }
    }
    const plain = img.getAttribute("src") || "";
    const lazy = img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original") || "";
    return abs(best || (/^data:/.test(plain) ? lazy : plain) || lazy);
  };
  const KEEP = new Set(["P", "H2", "H3", "H4", "BLOCKQUOTE", "UL", "OL", "PRE", "FIGURE", "IMG", "HR"]);
  const parts = [];
  let words = 0, pictures = 0;
  const walk = (node) => {
    for (const el of node.children) {
      const tag = el.tagName;
      if (!KEEP.has(tag)) { walk(el); continue; }
      if (tag === "P" && el.querySelector("img") && el.textContent.trim().length < 40) { walk(el); continue; } // a picture wrapped in a paragraph
      if (tag === "P") { const h = inline(el).trim(); if (h.replace(/<[^>]+>/g, "").trim().length > 1) { parts.push(`<p>${h}</p>`); words += el.textContent.trim().split(/\s+/).length; } }
      else if (tag === "H2" || tag === "H3" || tag === "H4") { const h = inline(el).trim(); if (h && h.length < 200) parts.push(`<h3>${h}</h3>`); }
      else if (tag === "BLOCKQUOTE") { const ps = [...el.querySelectorAll("p")]; const h = ps.length ? ps.map((p) => `<p>${inline(p).trim()}</p>`).join("") : `<p>${inline(el).trim()}</p>`; parts.push(`<blockquote>${h}</blockquote>`); words += el.textContent.trim().split(/\s+/).length; }
      else if (tag === "UL" || tag === "OL") { const items = [...el.children].filter((c) => c.tagName === "LI").map((li) => `<li>${inline(li).trim()}</li>`).join(""); if (items) { parts.push(`<${tag.toLowerCase()}>${items}</${tag.toLowerCase()}>`); words += el.textContent.trim().split(/\s+/).length; } }
      else if (tag === "PRE") parts.push(`<pre>${esc(el.textContent)}</pre>`);
      else if (tag === "HR") parts.push("<hr>");
      else if ((tag === "FIGURE" || tag === "IMG") && withPictures && pictures < 40) {
        const img = tag === "IMG" ? el : el.querySelector("img");
        const src = img ? pickSrc(img) : "";
        const w = parseInt(img?.getAttribute("width") || "0", 10);
        if (src && /^https?:/.test(src) && !/\.svg(\?|$)/i.test(src) && !(w && w < 200) && !/(pixel|beacon|1x1|spacer|avatar|logo|icon|badge|emoji)/i.test(src)) {
          const cap = tag === "FIGURE" ? (el.querySelector("figcaption")?.textContent || "").replace(/\s+/g, " ").trim() : "";
          parts.push(`<figure><img src="${esc(src)}" alt="">${cap ? `<figcaption>${esc(cap.slice(0, 300))}</figcaption>` : ""}</figure>`); pictures++;
        }
      }
    }
  };
  walk(best);
  // Old-style pages (no <p> tags, just line breaks): take the biggest block of text and split it on blank lines.
  if (words < 150) {
    let big = null, bigLen = 0;
    doc.querySelectorAll("td, div, article, main, section, font").forEach((n) => {
      const own = [...n.childNodes].filter((c) => c.nodeType === 3).reduce((t, c) => t + c.nodeValue.trim().length, 0);
      if (own > bigLen) { bigLen = own; big = n; }
    });
    if (big && bigLen > 800) {
      const chunks = inline(big).split(/(?:<br>\s*){2,}/).map((c) => c.replace(/^(<br>\s*)+|(\s*<br>)+$/g, "").trim()).filter((c) => c.replace(/<[^>]+>/g, "").trim().length > 1);
      if (chunks.length > 3) { parts.length = 0; chunks.forEach((c) => parts.push(`<p>${c}</p>`)); words = big.textContent.trim().split(/\s+/).length; }
    }
  }
  let site = ""; try { site = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  return { title, byline, site, url, html: parts.join("\n"), words, minutes: Math.max(1, Math.round(words / 230)), ok: words >= 150 };
}
