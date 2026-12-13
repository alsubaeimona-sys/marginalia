// Turns a list of extracted articles into the magazine's HTML (cover with contents, then one article per section).
function buildMagazine(articles, when) {
  const esc = (t) => (t || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const date = (when || new Date()).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const minutes = articles.reduce((n, a) => n + a.minutes, 0);
  const toc = articles.map((a) => `<li><span class="t">${esc(a.title)}</span><span class="m">${esc(a.site)}${a.playlist ? " · " + esc(a.playlist) : ""} · ${a.minutes} min</span></li>`).join("");
  const body = articles.map((a) => `<article>
<p class="kicker">${esc(a.playlist || a.site)}</p>
<h2>${esc(a.title)}</h2>
<p class="by">${a.byline ? esc(a.byline) + " · " : ""}${esc(a.site)} · ${a.minutes} min read</p>
<div class="body">${a.html}</div>
<p class="end">From ${esc(a.url)}</p>
</article>`).join("\n");
  return `<div class="mag"><section class="cover"><div class="rule"></div><h1>Marginalia</h1>
<p class="dateline">${esc(date)} · ${articles.length} article${articles.length === 1 ? "" : "s"} · about ${minutes} minutes</p>
<ol class="toc">${toc}</ol></section>
${body}</div>`;
}

// Lays the magazine out as real pages, so the contents list can show true page numbers.
// Chrome cannot print "see page N" on its own, so this fills each page block by block and splits
// paragraphs that run over. Call it after pictures have loaded (their heights matter).
function layoutPages(mag) {
  const out = document.createElement("div"); out.className = "mag paged";
  mag.after(out);
  let pageNo = 0;
  const newPage = (label) => {
    const page = document.createElement("div"); page.className = "pg";
    const inner = document.createElement("div"); inner.className = "pg-in body";
    const foot = document.createElement("div"); foot.className = "pg-foot";
    pageNo++;
    const l = document.createElement("span"); l.textContent = label || ""; const r = document.createElement("span"); r.textContent = label ? String(pageNo) : "";
    foot.append(l, r); page.append(inner, foot); out.append(page);
    return inner;
  };
  const fits = (inner) => inner.scrollHeight <= inner.clientHeight + 1;
  const slice = (el, from, to) => {
    const c = el.cloneNode(true), w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT), nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    let pos = 0;
    for (const n of nodes) { const len = n.nodeValue.length, s = Math.max(from - pos, 0), e = Math.min(to - pos, len); n.nodeValue = e > s ? n.nodeValue.slice(s, e) : ""; pos += len; }
    return c;
  };
  const place = (inner, block, label, depth) => {
    inner.append(block);
    if (fits(inner)) return inner;
    block.remove();
    const text = block.textContent, total = text.length;
    if (block.tagName === "P" && total > 160 && (depth || 0) < 40) {
      let lo = 0, hi = total;
      while (hi - lo > 6) { const mid = (lo + hi) >> 1, probe = slice(block, 0, mid); inner.append(probe); if (fits(inner)) lo = mid; else hi = mid; probe.remove(); }
      let at = text.lastIndexOf(" ", lo); if (at < 0) at = lo;
      if (at > 90 && total - at > 60) {
        const head = slice(block, 0, at); head.classList.add("split-head"); inner.append(head);
        const tail = slice(block, at + 1, total); tail.classList.add("split-tail");
        return place(newPage(label), tail, label, (depth || 0) + 1);
      }
    }
    const prev = inner.lastElementChild, next = newPage(label);
    if (prev && prev.tagName === "H3") next.append(prev); // a heading stays with what follows it
    next.append(block);
    if (!fits(next)) { const img = block.querySelector && block.querySelector("img"); if (img) img.style.maxHeight = "3in"; }
    return next;
  };
  const para = (cls, html) => { const p = document.createElement("p"); if (cls) p.className = cls; p.innerHTML = html; return p; };

  // cover and contents (page numbers are filled in at the end)
  const cover = mag.querySelector(".cover"), arts = [...mag.querySelectorAll("article")];
  let inner = newPage("");
  const head = document.createElement("div"); head.className = "cover";
  [".rule", "h1", ".dateline"].forEach((sel) => { const n = cover.querySelector(sel); if (n) head.append(n.cloneNode(true)); });
  inner.append(head);
  const tocRows = [...cover.querySelectorAll(".toc li")].map((li, i) => {
    const row = document.createElement("a"); row.className = "toc-item"; row.href = "#art-" + i;
    const left = document.createElement("span"); left.className = "toc-left"; left.innerHTML = li.innerHTML;
    const num = document.createElement("span"); num.className = "toc-num"; num.textContent = "000";
    row.append(left, num); inner = place(inner, row, ""); return num;
  });

  arts.forEach((art, i) => {
    const title = art.querySelector("h2")?.textContent || "";
    const label = title.length > 46 ? title.slice(0, 44).trim() + "…" : title;
    inner = newPage(label);
    tocRows[i].textContent = String(pageNo);
    const top = document.createElement("div"); top.className = "art-head"; top.id = "art-" + i;
    art.querySelectorAll(":scope > .kicker, :scope > h2, :scope > .by").forEach((n) => top.append(n.cloneNode(true)));
    inner.append(top);
    const blocks = [];
    art.querySelectorAll(":scope > .body > *").forEach((n) => {
      if (n.tagName === "BLOCKQUOTE") { const ps = [...n.querySelectorAll("p")]; (ps.length ? ps : [n]).forEach((p) => blocks.push(para("bq", p.innerHTML))); }
      else if (n.tagName === "UL" || n.tagName === "OL") [...n.children].forEach((li, k) => blocks.push(para("li", (n.tagName === "OL" ? k + 1 + ". " : "• ") + li.innerHTML)));
      else blocks.push(n.cloneNode(true));
    });
    const end = art.querySelector(":scope > .end"); if (end) blocks.push(end.cloneNode(true));
    for (const b of blocks) inner = place(inner, b, label);
  });
  mag.remove();
  return pageNo;
}
