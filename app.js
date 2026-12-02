(() => {
  const THEME_KEY = "codex-theme";
  const FONT_KEY = "codex-font-size";

  const els = {
    pills: document.getElementById("notes-pills"),
    noteBody: document.getElementById("note-body"),
    lastUpdated: document.getElementById("last-updated"),
    noteStats: document.getElementById("note-stats"),
    footerFile: document.getElementById("footer-file-name"),
    themeToggle: document.getElementById("theme-toggle"),
    outlineToggle: document.getElementById("outline-toggle"),
    outlinePopover: document.getElementById("outline-popover"),
    outlineList: document.getElementById("outline-list"),
    searchToggle: document.getElementById("search-toggle"),
    searchBar: document.getElementById("search-bar"),
    searchInput: document.getElementById("search-input"),
    searchCount: document.getElementById("search-count"),
    searchPrev: document.getElementById("search-prev"),
    searchNext: document.getElementById("search-next"),
    searchClose: document.getElementById("search-close"),
    localFallback: document.getElementById("local-fallback"),
    localFileInput: document.getElementById("local-file-input"),
    floatingDock: document.getElementById("floating-dock"),
    fontDec: document.getElementById("font-dec"),
    fontInc: document.getElementById("font-inc"),
    readingProgress: document.getElementById("reading-progress"),
    scrollTopBtn: document.getElementById("scroll-top-btn"),
    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxClose: document.getElementById("lightbox-close"),
  };

  let manifest = null;
  let searchHits = [];
  let searchIndex = -1;
  let renderedHeadings = [];

  /* ---------- Theme & Typography ---------- */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") {
      document.documentElement.setAttribute("data-theme", saved);
    } else if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      document.documentElement.setAttribute("data-theme", mq.matches ? "dark" : "light");
      mq.addEventListener("change", (e) => {
        if (!localStorage.getItem(THEME_KEY)) {
          document.documentElement.setAttribute("data-theme", e.matches ? "dark" : "light");
        }
      });
    }
    const savedSize = parseFloat(localStorage.getItem(FONT_KEY) || "16.5");
    if (!Number.isNaN(savedSize) && savedSize >= 13 && savedSize <= 22) {
      document.documentElement.style.setProperty("--note-font-size", `${savedSize}px`);
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    const next = current === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  function adjustFontSize(delta) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--note-font-size");
    const cur = parseFloat(raw) || 16.5;
    const next = Math.min(22, Math.max(13, +(cur + delta).toFixed(1)));
    document.documentElement.style.setProperty("--note-font-size", `${next}px`);
    localStorage.setItem(FONT_KEY, String(next));
  }

  /* ---------- Safe HTML & Markdown Renderer ---------- */
  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeUrl(url) {
    const trimmed = url.trim();
    if (!trimmed) return "";
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.startsWith("#") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed, window.location.href);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return trimmed;
      }
    } catch {
      return "";
    }
    return "";
  }

  function preprocessMarkdown(raw) {
    const normalized = raw.replace(/\r\n?/g, "\n");
    const lines = normalized.split("\n");
    const out = [];

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];

      // Preserve huge base64 image lines verbatim without heavy regexes
      if (line.includes("data:image/")) {
        out.push(line);
        continue;
      }

      // Clean rich-text exported <span style="font-size: ..."> wrappers
      line = line.replace(/<\/?span\b[^>]*>/gi, "");

      // Convert standalone long dash divider lines (e.g. "--------") to markdown hr
      if (/^\s*(?:#{1,6}\s*)?-{5,}\s*$/.test(line)) {
        out.push("---");
        continue;
      }

      // Collapse broken trailing "**" on next line after blank line
      if (line.trim() === "**" && out.length >= 2 && out[out.length - 1].trim() === "") {
        const prev = out[out.length - 2];
        if ((prev.match(/\*\*/g) || []).length % 2 === 1) {
          out[out.length - 2] = prev + "**";
          out.pop();
          continue;
        }
      }

      out.push(line);
    }

    return out;
  }

  function parseInline(text) {
    if (!text) return "";
    const trimmed = text.trim();
    if (trimmed.startsWith("![") && trimmed.endsWith(")")) {
      const mid = trimmed.indexOf("](");
      if (mid > 1) {
        const altRaw = trimmed.slice(2, mid);
        const srcRaw = trimmed.slice(mid + 2, -1);
        const safeSrc = sanitizeUrl(srcRaw);
        if (safeSrc) {
          const [altText, sizeHint] = altRaw.split("|");
          const widthStyle = sizeHint && /^\d+(?:%|px)$/.test(sizeHint.trim())
            ? ` style="width: ${sizeHint.trim()}"`
            : "";
          return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml((altText || "Note image").trim())}" loading="lazy"${widthStyle} />`;
        }
      }
    }

    const codeTokens = [];
    let work = text.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    const tagTokens = [];
    work = work.replace(/<(\/?u|br\s*\/?)>/gi, (_, tag) => {
      const idx = tagTokens.length;
      const clean = tag.toLowerCase().startsWith("br") ? "<br />" : `<${tag.toLowerCase()}>`;
      tagTokens.push(clean);
      return `\u0000TAG${idx}\u0000`;
    });

    work = escapeHtml(work);

    work = work.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
      const safeSrc = sanitizeUrl(src);
      if (!safeSrc) return escapeHtml(alt);
      const [altText, sizeHint] = alt.split("|");
      const widthStyle = sizeHint && /^\d+(?:%|px)$/.test(sizeHint.trim())
        ? ` style="width: ${sizeHint.trim()}"`
        : "";
      return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml((altText || "").trim())}" loading="lazy"${widthStyle} />`;
    });

    work = work.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
      const safeHref = sanitizeUrl(href);
      if (!safeHref) return label;
      const external = /^https?:\/\//i.test(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtml(safeHref)}"${external}>${label}</a>`;
    });

    work = work.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
    work = work.replace(/__([^_]+?)__/g, "<strong>$1</strong>");
    work = work.replace(/\*([^*\n]+?)\*/g, "<em>$1</em>");
    work = work.replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
    work = work.replace(/~~([^~]+?)~~/g, "<del>$1</del>");

    work = work.replace(/\u0000TAG(\d+)\u0000/g, (_, i) => tagTokens[Number(i)]);
    work = work.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)]);
    return work;
  }

  function slugify(text, seen) {
    const base = text
      .toLowerCase()
      .replace(/<[^>]+>/g, "")
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-") || "section";
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  }

  function parseTableRow(line) {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|")) s = s.slice(0, -1);
    return s.split("|").map((c) => c.trim());
  }

  function isTableSeparator(line) {
    const cells = parseTableRow(line);
    return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
  }

  function renderMarkdown(raw) {
    const lines = preprocessMarkdown(raw);
    const html = [];
    const headings = [];
    const slugCounts = new Map();

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Fenced code block
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)/);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const lang = fenceMatch[2] || "text";
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[0].repeat(fence.length))) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        const codeText = escapeHtml(codeLines.join("\n"));
        html.push(
          `<div class="code-block-wrap">` +
            `<div class="code-block-header"><span>${escapeHtml(lang)}</span>` +
            `<button type="button" class="copy-code-btn" data-copy-code>Copy</button></div>` +
            `<pre><code>${codeText}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Horizontal rule
      if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
        html.push("<hr />");
        i++;
        continue;
      }

      // Heading
      const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const text = headingMatch[2].trim();
        const plain = text.replace(/[*_`~]/g, "").replace(/<[^>]+>/g, "").trim();

        // Render Obsidian/note short tag markers like "# -c-" quietly instead of huge H1s
        if (level === 1 && /^-[a-z0-9]{1,8}-$/i.test(plain)) {
          html.push(`<div class="note-tag-chip">${escapeHtml(plain.replace(/^-|-$/g, "").toUpperCase())}</div>`);
          i++;
          continue;
        }

        const id = slugify(plain, slugCounts);
        if (level <= 3 && plain) {
          headings.push({ level, text: plain, id });
        }
        html.push(`<h${level} id="${escapeHtml(id)}">${parseInline(text)}</h${level}>`);
        i++;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        const inner = renderMarkdown(quoteLines.join("\n")).html;
        html.push(`<blockquote>${inner}</blockquote>`);
        continue;
      }

      // Table
      if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const headers = parseTableRow(line);
        const sep = parseTableRow(lines[i + 1]);
        const aligns = sep.map((c) => {
          if (c.startsWith(":") && c.endsWith(":")) return "center";
          if (c.endsWith(":")) return "right";
          return "left";
        });
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          rows.push(parseTableRow(lines[i]));
          i++;
        }
        let tableHtml = `<div class="table-wrap"><table><thead><tr>`;
        headers.forEach((h, idx) => {
          tableHtml += `<th style="text-align:${aligns[idx] || "left"}">${parseInline(h)}</th>`;
        });
        tableHtml += `</tr></thead><tbody>`;
        rows.forEach((r) => {
          tableHtml += `<tr>`;
          headers.forEach((_, idx) => {
            tableHtml += `<td style="text-align:${aligns[idx] || "left"}">${parseInline(r[idx] || "")}</td>`;
          });
          tableHtml += `</tr>`;
        });
        tableHtml += `</tbody></table></div>`;
        html.push(tableHtml);
        continue;
      }

      // Lists (ordered, unordered, task)
      const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (listMatch) {
        const { listHtml, nextIndex } = parseList(lines, i);
        html.push(listHtml);
        i = nextIndex;
        continue;
      }

      // Standalone image line
      if (trimmed.startsWith("![") && trimmed.endsWith(")")) {
        html.push(parseInline(trimmed));
        i++;
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (!curTrim) break;
        if (
          /^(?:#{1,6}\s|```|~~~|>|[-*+]\s|\d+\.\s|(?:---+|___+|\*\*\*+)$)/.test(curTrim) ||
          curTrim.startsWith("![") ||
          (curTrim.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
        ) {
          break;
        }
        paraLines.push(cur.replace(/\s{2,}$/, "<br />"));
        i++;
      }
      html.push(`<p>${parseInline(paraLines.join(" "))}</p>`);
    }

    return { html: html.join("\n"), headings };
  }

  function parseList(lines, startIndex) {
    const firstMatch = lines[startIndex].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    const baseIndent = firstMatch[1].length;
    const isOrdered = /^\d+\./.test(firstMatch[2]);
    const tag = isOrdered ? "ol" : "ul";
    let html = `<${tag}>`;
    let i = startIndex;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        if (i + 1 < lines.length && lines[i + 1].match(/^(\s*)([-*+]|\d+\.)\s+/)) {
          i++;
          continue;
        }
        break;
      }

      const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!m) break;

      const indent = m[1].length;
      const itemOrdered = /^\d+\./.test(m[2]);

      if (indent < baseIndent) break;
      if (indent > baseIndent) {
        const nested = parseList(lines, i);
        if (html.endsWith("</li>")) {
          html = html.slice(0, -5) + nested.listHtml + "</li>";
        } else {
          html += nested.listHtml;
        }
        i = nested.nextIndex;
        continue;
      }
      if (itemOrdered !== isOrdered) break;

      let content = m[3];
      const taskMatch = content.match(/^\[( |x|X)\]\s+(.*)$/);
      i++;

      while (i < lines.length && lines[i].trim() && !lines[i].match(/^(\s*)([-*+]|\d+\.)\s+/) && !lines[i].trim().startsWith("#")) {
        const contIndent = lines[i].match(/^(\s*)/)[1].length;
        if (contIndent <= baseIndent) break;
        content += " " + lines[i].trim();
        i++;
      }

      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === "x" ? " checked" : "";
        html += `<li class="task-item"><input type="checkbox" disabled${checked} aria-label="Task item" /><span>${parseInline(taskMatch[2])}</span></li>`;
      } else {
        html += `<li>${parseInline(content)}</li>`;
      }
    }

    html += `</${tag}>`;
    return { listHtml: html, nextIndex: i };
  }

  /* ---------- UI & Note Loading ---------- */
  function renderPills(notes) {
    els.pills.innerHTML = "";
    notes.forEach((note) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "inline-pill";
      btn.dataset.notePath = note.path;

      const badge = document.createElement("span");
      badge.className = "pill-badge pill-badge-note";
      badge.setAttribute("aria-hidden", "true");
      badge.innerHTML =
        `<svg width="11" height="11" viewBox="0 0 12 12" fill="none">` +
        `<path d="M2.5 3.5h7M2.5 6h7M2.5 8.5h4.5" stroke="#fff" stroke-width="1.35" stroke-linecap="round"/>` +
        `</svg>`;

      const label = document.createElement("span");
      label.textContent = note.label || note.path;

      btn.appendChild(badge);
      btn.appendChild(label);
      btn.addEventListener("click", () => loadNote(note.path, true));
      els.pills.appendChild(btn);
    });
  }

  function updateActivePill(path) {
    els.pills.querySelectorAll(".inline-pill").forEach((pill) => {
      const active = pill.dataset.notePath === path;
      pill.classList.toggle("is-active", active);
      if (active) {
        pill.setAttribute("aria-current", "page");
      } else {
        pill.removeAttribute("aria-current");
      }
    });
  }

  function closeOutline(restoreFocus = false) {
    if (els.outlinePopover.hidden) return;
    els.outlinePopover.hidden = true;
    els.outlineToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) els.outlineToggle.focus();
  }

  function renderOutline(headings, wordCount) {
    const mins = Math.max(1, Math.round(wordCount / 220));
    els.noteStats.textContent = `${wordCount.toLocaleString()} words · ${mins} min read`;
    els.outlineList.innerHTML = "";
    renderedHeadings = headings;

    if (!headings.length) {
      els.outlineList.innerHTML = `<li class="outline-link depth-3">No headings in this note</li>`;
      return;
    }
    headings.forEach((h) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.className = `outline-link depth-${h.level}`;
      a.href = `#${h.id}`;
      a.dataset.headingId = h.id;
      a.textContent = h.text;
      a.addEventListener("click", () => closeOutline(false));
      li.appendChild(a);
      els.outlineList.appendChild(li);
    });
  }

  function updateActiveOutlineItem() {
    if (!renderedHeadings.length || els.outlinePopover.hidden) return;
    let currentId = renderedHeadings[0].id;
    for (const h of renderedHeadings) {
      const el = document.getElementById(h.id);
      if (el && el.getBoundingClientRect().top <= 120) {
        currentId = h.id;
      }
    }
    els.outlineList.querySelectorAll(".outline-link").forEach((link) => {
      if (link.dataset.headingId === currentId) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  function displayMarkdown(raw, meta = {}) {
    const { html, headings } = renderMarkdown(raw);
    els.noteBody.innerHTML = html;
    els.localFallback.hidden = true;
    els.floatingDock.hidden = false;

    const plainWords = raw
      .replace(/data:image\/[^\s)]+/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    renderOutline(headings, plainWords);

    const fileName = meta.path || meta.label || "note";
    els.footerFile.textContent = fileName;
    if (meta.updated) {
      els.lastUpdated.textContent = `Updated ${meta.updated}`;
    }
    document.title = `${meta.label || fileName} — Codex`;

    if (window.location.hash && window.location.hash.length > 1) {
      const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
      if (target) target.scrollIntoView();
    }
    updateProgress();
  }

  async function loadNote(path, pushHistory = false) {
    updateActivePill(path);
    clearSearch();
    els.noteBody.innerHTML = `<p class="loading-status">Loading note…</p>`;

    try {
      const res = await fetch(encodeURI(path), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const meta = manifest?.notes?.find((n) => n.path === path) || { path };
      displayMarkdown(text, meta);

      if (pushHistory) {
        const url = new URL(window.location.href);
        url.searchParams.set("note", path);
        url.hash = "";
        history.replaceState(null, "", url.toString());
      }
    } catch (err) {
      if (window.location.protocol === "file:") {
        els.noteBody.innerHTML = "";
        els.localFallback.hidden = false;
      } else {
        els.noteBody.innerHTML = `<p>Could not load <code>${escapeHtml(path)}</code> (${escapeHtml(String(err))}).</p>`;
      }
    }
  }

  async function initManifest() {
    if (window.location.protocol === "file:") {
      els.noteBody.innerHTML = "";
      els.localFallback.hidden = false;
      return;
    }
    try {
      const res = await fetch("notes-manifest.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      manifest = await res.json();
      if (manifest.updated) {
        els.lastUpdated.textContent = `Updated ${manifest.updated}`;
      }
      const notes = manifest.notes || [];
      renderPills(notes);
      if (!notes.length) {
        els.noteBody.innerHTML = `<p>No Markdown notes found yet.</p>`;
        return;
      }
      const requested = new URLSearchParams(window.location.search).get("note");
      const initial = notes.find((n) => n.path === requested) || notes[0];
      await loadNote(initial.path, false);
    } catch {
      await loadNote("day 1.md", false);
    }
  }

  /* ---------- Search ---------- */
  function clearSearch() {
    els.noteBody.querySelectorAll("mark.search-hit").forEach((mark) => {
      const parent = mark.parentNode;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
    searchHits = [];
    searchIndex = -1;
    els.searchCount.textContent = "";
  }

  function runSearch(query) {
    clearSearch();
    const q = query.trim();
    if (!q) return;

    const lower = q.toLowerCase();
    const walker = document.createTreeWalker(els.noteBody, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement.closest("pre, code, script, style")) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().includes(lower)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    nodes.forEach((textNode) => {
      const val = textNode.nodeValue;
      const valLower = val.toLowerCase();
      const frag = document.createDocumentFragment();
      let pos = 0;
      let idx = valLower.indexOf(lower, pos);
      while (idx !== -1) {
        if (idx > pos) frag.appendChild(document.createTextNode(val.slice(pos, idx)));
        const mark = document.createElement("mark");
        mark.className = "search-hit";
        mark.textContent = val.slice(idx, idx + q.length);
        frag.appendChild(mark);
        searchHits.push(mark);
        pos = idx + q.length;
        idx = valLower.indexOf(lower, pos);
      }
      if (pos < val.length) frag.appendChild(document.createTextNode(val.slice(pos)));
      textNode.parentNode.replaceChild(frag, textNode);
    });

    if (searchHits.length) {
      jumpToHit(0);
    } else {
      els.searchCount.textContent = "0 results";
    }
  }

  function jumpToHit(index) {
    if (!searchHits.length) return;
    searchHits.forEach((h) => h.classList.remove("is-current"));
    searchIndex = (index + searchHits.length) % searchHits.length;
    const hit = searchHits[searchIndex];
    hit.classList.add("is-current");
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    hit.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    els.searchCount.textContent = `${searchIndex + 1} / ${searchHits.length}`;
  }

  /* ---------- Reading Progress & Events ---------- */
  function updateProgress() {
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    const pct = max <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100)));
    els.readingProgress.textContent = `${pct}%`;
  }

  els.themeToggle.addEventListener("click", toggleTheme);
  els.fontDec.addEventListener("click", () => adjustFontSize(-1));
  els.fontInc.addEventListener("click", () => adjustFontSize(1));
  els.scrollTopBtn.addEventListener("click", () => {
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  });

  els.outlineToggle.addEventListener("click", () => {
    const open = els.outlinePopover.hidden;
    els.outlinePopover.hidden = !open;
    els.outlineToggle.setAttribute("aria-expanded", String(open));
    if (open) updateActiveOutlineItem();
  });

  els.searchToggle.addEventListener("click", () => {
    const open = els.searchBar.hidden;
    els.searchBar.hidden = !open;
    els.searchToggle.setAttribute("aria-expanded", String(open));
    if (open) {
      els.searchInput.focus();
    } else {
      clearSearch();
      els.searchInput.value = "";
    }
  });

  els.searchClose.addEventListener("click", () => {
    els.searchBar.hidden = true;
    els.searchToggle.setAttribute("aria-expanded", "false");
    clearSearch();
    els.searchInput.value = "";
    els.searchToggle.focus();
  });

  els.searchInput.addEventListener("input", () => runSearch(els.searchInput.value));
  els.searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      jumpToHit(e.shiftKey ? searchIndex - 1 : searchIndex + 1);
    } else if (e.key === "Escape") {
      els.searchClose.click();
    }
  });
  els.searchPrev.addEventListener("click", () => jumpToHit(searchIndex - 1));
  els.searchNext.addEventListener("click", () => jumpToHit(searchIndex + 1));

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      els.searchBar.hidden = false;
      els.searchToggle.setAttribute("aria-expanded", "true");
      els.searchInput.focus();
    } else if (e.key === "Escape") {
      if (!els.lightbox.hidden) {
        els.lightbox.hidden = true;
      } else if (!els.outlinePopover.hidden) {
        closeOutline(true);
      }
    }
  });

  document.addEventListener("click", (e) => {
    if (
      !els.outlinePopover.hidden &&
      !els.outlinePopover.contains(e.target) &&
      !els.outlineToggle.contains(e.target)
    ) {
      closeOutline(false);
    }
  });

  // Delegated click handlers for copy code & image zoom
  els.noteBody.addEventListener("click", async (e) => {
    const copyBtn = e.target.closest("[data-copy-code]");
    if (copyBtn) {
      const code = copyBtn.closest(".code-block-wrap")?.querySelector("pre code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        copyBtn.textContent = "Copied";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1400);
      } catch {
        copyBtn.textContent = "Failed";
      }
      return;
    }
    if (e.target.tagName === "IMG") {
      els.lightboxImg.src = e.target.src;
      els.lightboxImg.alt = e.target.alt || "";
      els.lightbox.hidden = false;
      els.lightboxClose.focus();
    }
  });

  els.lightboxClose.addEventListener("click", () => (els.lightbox.hidden = true));
  els.lightbox.addEventListener("click", (e) => {
    if (e.target === els.lightbox) els.lightbox.hidden = true;
  });

  els.localFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => displayMarkdown(String(reader.result || ""), { label: file.name, path: file.name });
    reader.readAsText(file);
  });

  window.addEventListener("scroll", updateProgress, { passive: true });

  initTheme();
  initManifest();
})();
