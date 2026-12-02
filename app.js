const $ = (s, e = document) => [...e.querySelectorAll(s)];
const appScript = document.querySelector('script[src*="app.js"]');
const APP_BASE = appScript ? new URL(".", appScript.src).pathname : "/";
const REDUCED_MOTION = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let activeNoteSlug = "day1";

/* ============ Markdown -> Focus-Reading Sections Renderer ============ */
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
  if (trimmed.startsWith("assets/")) {
    return APP_BASE + trimmed;
  }
  if (trimmed.startsWith("#") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, window.location.href);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return trimmed;
  } catch {
    return "";
  }
  return "";
}

function preprocessMarkdown(raw) {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.includes("data:image/")) {
      out.push(line);
      continue;
    }
    line = line.replace(/<\/?span\b[^>]*>/gi, "");
    if (/^\s*(?:#{1,6}\s*)?-{5,}\s*$/.test(line)) {
      out.push("---");
      continue;
    }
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
        const style = sizeHint && /^\d+(?:%|px)$/.test(sizeHint.trim())
          ? ` style="width:${sizeHint.trim()}"`
          : "";
        return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml((altText || "Note image").trim())}" loading="lazy" decoding="async"${style} />`;
      }
    }
  }

  const codeTokens = [];
  // Double backticks (e.g. `` ` ``) before single backticks
  let work = text.replace(/``\s*([^`]+?|`)\s*``/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  work = work.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  const tagTokens = [];
  work = work.replace(/<(\/?u|br\s*\/?)>/gi, (_, tag) => {
    const idx = tagTokens.length;
    tagTokens.push(tag.toLowerCase().startsWith("br") ? "<br />" : `<${tag.toLowerCase()}>`);
    return `\u0000TAG${idx}\u0000`;
  });

  work = escapeHtml(work);

  work = work.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
    const safeSrc = sanitizeUrl(src);
    if (!safeSrc) return escapeHtml(alt);
    const [altText, sizeHint] = alt.split("|");
    const style = sizeHint && /^\d+(?:%|px)$/.test(sizeHint.trim())
      ? ` style="width:${sizeHint.trim()}"`
      : "";
    return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml((altText || "").trim())}" loading="lazy" decoding="async"${style} />`;
  });

  work = work.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const safeHref = sanitizeUrl(href);
    if (!safeHref) return label;
    const ext = /^https?:\/\//i.test(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${escapeHtml(safeHref)}"${ext}>${label}</a>`;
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

function getSavedChecks(slug) {
  try {
    return JSON.parse(localStorage.getItem("codex-checks:" + slug) || "{}");
  } catch {
    return {};
  }
}

function saveCheckState(slug, id, checked) {
  try {
    const data = getSavedChecks(slug);
    data[id] = checked;
    localStorage.setItem("codex-checks:" + slug, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

function parseList(lines, startIndex, checkState) {
  const firstMatch = lines[startIndex].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  const baseIndent = firstMatch[1].length;
  const isOrdered = /^\d+\./.test(firstMatch[2]);
  const tag = isOrdered ? "ol" : "ul";
  let html = `<${tag} class="b">`;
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
      const nested = parseList(lines, i, checkState);
      if (html.endsWith("</li>")) html = html.slice(0, -5) + nested.listHtml.replace(`class="b"`, "") + "</li>";
      else html += nested.listHtml;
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
      const chkId = `t${checkState.idx++}`;
      const defaultChecked = taskMatch[1].toLowerCase() === "x";
      const isChecked = Object.prototype.hasOwnProperty.call(checkState.saved, chkId)
        ? Boolean(checkState.saved[chkId])
        : defaultChecked;
      html +=
        `<li class="task-li${isChecked ? " done" : ""}">` +
        `<button type="button" class="task-chk" role="checkbox" aria-checked="${isChecked}" data-chk="${chkId}" aria-label="Toggle task">` +
        `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 6.3 4.8 9 9.8 3.2"/></svg>` +
        `</button><span>${parseInline(taskMatch[2])}</span></li>`;
    } else {
      html += `<li>${parseInline(content)}</li>`;
    }
  }
  html += `</${tag}>`;
  return { listHtml: html, nextIndex: i };
}

function makeShortNavLabel(rawTitle, index) {
  const clean = rawTitle.replace(/^Day\s+\d+\s*[—-]\s*/i, "").trim();
  const unit = clean.match(/\bUnit\s+(\d+(?:\.\d+)?)/i);
  if (unit) {
    const num = unit[1];
    return { id: `unit${num.replace(".", "-")}`, kick: `Unit ${num}`, nav: `Unit ${num}` };
  }
  if (/End-of-Day Report/i.test(clean)) return { id: "report", kick: "Report", nav: "Report" };
  if (/Job Radar/i.test(clean)) return { id: "radar", kick: "Radar", nav: "Job Radar" };
  if (/^Part\s+([IVX]+)/i.test(clean)) {
    const m = clean.match(/^Part\s+([IVX]+)/i);
    return { id: `part-${m[1].toLowerCase()}`, kick: `Part ${m[1]}`, nav: `Part ${m[1]}` };
  }
  if (/Best Prompts/i.test(clean)) return { id: "prompts", kick: "Prompts", nav: "Prompts" };
  if (/^Day\s+\d+$/i.test(clean)) return { id: "python", kick: "Python", nav: "Python" };
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `sec-${index}`;
  const short = clean.split(/[:—-]/)[0].trim().slice(0, 18);
  return { id: slug, kick: short || "Notes", nav: short || `Section ${index}` };
}

function renderNoteToReader(raw, meta = {}) {
  activeNoteSlug = meta.slug || "day1";
  const checkState = { idx: 0, saved: getSavedChecks(activeNoteSlug) };
  const lines = preprocessMarkdown(raw);
  let eyebrow = meta.updated || "Notes";
  let startIdx = 0;

  while (startIdx < lines.length && startIdx < 6) {
    const t = lines[startIdx].trim();
    if (!t) { startIdx++; continue; }
    if (startIdx === 0 && /^#\s+/.test(t)) {
      eyebrow = t.replace(/^#\s+/, "").trim();
      startIdx++;
      continue;
    }
    if (/^#\s+-[a-z0-9]{1,8}-$/i.test(t)) {
      startIdx++;
      continue;
    }
    break;
  }

  const hero = document.getElementById("hero");
  document.getElementById("hero-eyebrow").textContent = eyebrow;
  const label = meta.label || "Day 1";
  document.getElementById("hero-title").innerHTML = `${escapeHtml(label)}.<br>Notes.`;
  document.title = `${label} — Read`;

  // Trigger hero staggered entrance animation
  hero.classList.remove("hero-in");
  void hero.offsetWidth;
  hero.classList.add("hero-in");

  const sections = [];
  let current = null;
  const usedIds = new Set();

  function openSection(titleText) {
    if (current) sections.push(current);
    const info = makeShortNavLabel(titleText, sections.length + 1);
    let id = info.id;
    let n = 2;
    while (usedIds.has(id)) { id = `${info.id}-${n++}`; }
    usedIds.add(id);
    current = { id, kick: info.kick, nav: info.nav, parts: [] };
    current.parts.push(`<span class="kick">${escapeHtml(info.kick)}</span>`);
    current.parts.push(`<h1 class="b">${parseInline(titleText)}</h1>`);
  }

  function ensureSection() {
    if (!current) {
      current = { id: "notes", kick: label, nav: label, parts: [`<span class="kick">${escapeHtml(label)}</span>`] };
    }
  }

  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    const unit2Match = trimmed.match(/^\*{0,2}((?:Module\s+\d+\s*,\s*)?Unit\s+\d+(?:\.\d+)?\s*:[^*\n]+)\*{0,2}\s*$/i);
    if (unit2Match) {
      openSection(unit2Match[1].trim());
      i++;
      continue;
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)/);
    if (fenceMatch) {
      ensureSection();
      const fence = fenceMatch[1];
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[0].repeat(fence.length))) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      current.parts.push(
        `<div class="pre-wrap b">` +
        `<button type="button" class="pre-copy">Copy</button>` +
        `<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>` +
        `</div>`
      );
      continue;
    }

    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      ensureSection();
      current.parts.push("<hr />");
      i++;
      continue;
    }

    const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      const plain = text.replace(/[*_`~]/g, "").replace(/<[^>]+>/g, "").trim();
      if (level === 1 && !/^-[a-z0-9]{1,8}-$/i.test(plain)) {
        openSection(text);
      } else if (plain && !/^-[a-z0-9]{1,8}-$/i.test(plain)) {
        ensureSection();
        const tag = `h${Math.min(4, level)}`;
        current.parts.push(`<${tag} class="b">${parseInline(text)}</${tag}>`);
      }
      i++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      ensureSection();
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      current.parts.push(`<blockquote class="b"><p>${parseInline(qLines.join(" "))}</p></blockquote>`);
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      ensureSection();
      const headers = parseTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      let tHtml = `<div class="tw b"><table><thead><tr>${headers.map((h) => `<th>${parseInline(h)}</th>`).join("")}</tr></thead><tbody>`;
      rows.forEach((r) => {
        tHtml += `<tr>${headers.map((_, idx) => `<td>${parseInline(r[idx] || "")}</td>`).join("")}</tr>`;
      });
      tHtml += `</tbody></table></div>`;
      current.parts.push(tHtml);
      continue;
    }

    if (line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/)) {
      ensureSection();
      const { listHtml, nextIndex } = parseList(lines, i, checkState);
      current.parts.push(listHtml);
      i = nextIndex;
      continue;
    }

    if (trimmed.startsWith("![") && trimmed.endsWith(")")) {
      ensureSection();
      current.parts.push(`<p class="b">${parseInline(trimmed)}</p>`);
      i++;
      continue;
    }

    ensureSection();
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (
        /^(?:#{1,6}\s|```|~~~|>|[-*+]\s|\d+\.\s|(?:---+|___+|\*\*\*+)$)/.test(curTrim) ||
        /^\*{0,2}(?:Module\s+\d+\s*,\s*)?Unit\s+\d+(?:\.\d+)?\s*:/i.test(curTrim) ||
        curTrim.startsWith("![") ||
        (curTrim.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) break;
      paraLines.push(cur);
      i++;
    }
    current.parts.push(`<p class="b">${parseInline(paraLines.join(" "))}</p>`);
  }

  if (current) sections.push(current);

  const sectionsHost = document.getElementById("note-sections");
  sectionsHost.innerHTML =
    sections.map((s) => `<section id="${escapeHtml(s.id)}">${s.parts.join("\n")}</section>`).join("\n") +
    `<p class="b" style="margin-top:14vh;text-align:center;font-weight:600;font-size:1.25em">Done ${escapeHtml(label)} ✓</p>`;

  const navHost = document.getElementById("nav-links");
  navHost.innerHTML = sections
    .slice(0, 10)
    .map((s) => `<a href="#${escapeHtml(s.id)}" data-sec="${escapeHtml(s.id)}">${escapeHtml(s.nav)}</a>`)
    .join("");
  navHost.querySelectorAll("a[data-sec]").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const target = document.getElementById(a.dataset.sec);
      if (target) {
        target.scrollIntoView({ behavior: REDUCED_MOTION() ? "auto" : "smooth" });
        history.replaceState(history.state, "", window.location.pathname + "#" + a.dataset.sec);
      }
    });
  });

  refreshFocusBlocks();
}

/* ============ Delegated Interactive Checklists & Code Copy ============ */
document.getElementById("note-sections").addEventListener("click", async (e) => {
  const chk = e.target.closest(".task-chk");
  if (chk) {
    e.stopPropagation();
    const next = chk.getAttribute("aria-checked") !== "true";
    chk.setAttribute("aria-checked", String(next));
    chk.closest(".task-li")?.classList.toggle("done", next);
    chk.classList.remove("pop");
    void chk.offsetWidth;
    chk.classList.add("pop");
    setTimeout(() => chk.classList.remove("pop"), 220);
    if (chk.dataset.chk) saveCheckState(activeNoteSlug, chk.dataset.chk, next);
    return;
  }

  const copyBtn = e.target.closest(".pre-copy");
  if (copyBtn) {
    e.stopPropagation();
    const code = copyBtn.closest(".pre-wrap")?.querySelector("pre code")?.textContent || "";
    try {
      await navigator.clipboard.writeText(code);
      copyBtn.textContent = "Copied ✓";
      copyBtn.classList.add("copied");
      setTimeout(() => {
        copyBtn.textContent = "Copy";
        copyBtn.classList.remove("copied");
      }, 1500);
    } catch {
      toast("Copy not available");
    }
  }
});

/* ============ Focus Reading + Gliding Nav Indicator ============ */
let bl = [];
let tk = 0;
const navEl = document.getElementById("nav");
const navInd = document.getElementById("nav-ind");

function updateNavIndicator() {
  const active = $("#nav a.on")[0];
  if (!active || !navInd) {
    if (navInd) navInd.classList.remove("s");
    return;
  }
  const left = active.offsetLeft + 4;
  const width = Math.max(8, active.offsetWidth - 8);
  navInd.style.transform = `translateX(${left}px) scaleX(${width / 10})`;
  navInd.classList.add("s");
}

function refreshFocusBlocks() {
  bl = $(".b");
  bl.forEach((e) => {
    e.addEventListener("click", () => {
      if (!getSelection().toString()) e.scrollIntoView({ block: "center" });
    });
  });
  focus();
}

function focus() {
  tk = 0;
  const c = innerHeight * 0.42;
  let best = null;
  let bd = 1e9;
  for (const e of bl) {
    const r = e.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    const d = r.top <= c && r.bottom >= c ? 0 : Math.min(Math.abs(r.top - c), Math.abs(r.bottom - c));
    if (d < bd) { bd = d; best = e; }
  }
  bl.forEach((e) => e.classList.toggle("on", e === best));
  const h = document.documentElement;
  const maxScroll = Math.max(1, h.scrollHeight - innerHeight);
  document.getElementById("bar").style.width = Math.min(100, Math.max(0, (scrollY / maxScroll) * 100)) + "%";
  let cur = null;
  $("section").forEach((s) => {
    if (s.getBoundingClientRect().top < innerHeight * 0.4) cur = s.id;
  });
  $("#nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + cur));
  updateNavIndicator();
}

addEventListener("scroll", () => { tk || (tk = requestAnimationFrame(focus)); }, { passive: true });
addEventListener("resize", focus);
if (navEl) navEl.addEventListener("scroll", updateNavIndicator, { passive: true });

/* ============ Selection Popover (Staggered Dots + Highlight Sweep) ============ */
const cols = ["#ffc83d", "#98989f", "#ff5a6a", "#a855f7", "#22d3ee", "#6366f1", "#f472b6", "#34d399", "#ff9f43", "#60a5fa"];
const pop = $("#pop")[0];
const g = $(".g", pop)[0];
let rng = null;

cols.forEach((c, idx) => {
  const i = document.createElement("i");
  i.style.background = c;
  i.style.setProperty("--i", idx);
  i.onmousedown = (e) => e.preventDefault();
  i.onclick = () => {
    if (!rng) return;
    let m;
    try {
      m = document.createElement("mark");
      m.className = "flash";
      m.style.background = c + "66";
      rng.surroundContents(m);
    } catch (_) {
      const f = rng.extractContents();
      m = document.createElement("mark");
      m.className = "flash";
      m.style.background = c + "66";
      m.appendChild(f);
      rng.insertNode(m);
    }
    setTimeout(() => m && m.classList.remove("flash"), 420);
    getSelection().removeAllRanges();
    hide();
  };
  g.appendChild(i);
});

function hide() {
  pop.classList.remove("s");
  setTimeout(() => { if (!pop.classList.contains("s")) pop.style.display = "none"; }, 200);
}

function toast(t) {
  const e = $("#toast")[0];
  e.textContent = t;
  e.classList.add("s");
  setTimeout(() => e.classList.remove("s"), 1400);
}

document.addEventListener("selectionchange", () => {
  const s = getSelection();
  if (!s.rangeCount || s.isCollapsed || !s.anchorNode || !s.anchorNode.parentElement?.closest("main")) {
    hide();
    return;
  }
  rng = s.getRangeAt(0);
  const r = rng.getBoundingClientRect();
  pop.style.display = "block";
  const w = pop.offsetWidth / 2 + 12;
  pop.style.left = Math.min(Math.max(r.left + r.width / 2 + scrollX, w), innerWidth - w) + "px";
  pop.style.top = Math.max(r.top + scrollY - 12, pop.offsetHeight + 70) + "px";
  requestAnimationFrame(() => pop.classList.add("s"));
});

$("#cp")[0].onmousedown = $("#rm")[0].onmousedown = (e) => e.preventDefault();
$("#cp")[0].onclick = async () => {
  try {
    await navigator.clipboard.writeText(getSelection().toString());
    toast("Copied");
  } catch (_) {
    toast("Copy not available");
  }
};
$("#rm")[0].onclick = () => {
  if (!rng) return;
  $("mark").forEach((m) => {
    if (rng.intersectsNode(m)) m.replaceWith(...m.childNodes);
  });
  getSelection().removeAllRanges();
};

/* ============ Theme & Apple Books Aa Panel (Sliding Track) ============ */
let currentMode = matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light";
let currentTheme = "original";
const fonts = [
  { name: "Original", val: "var(--sf)" },
  { name: "New York", val: 'Georgia, "New York", "Times New Roman", serif' },
  { name: "Mono", val: 'ui-monospace, "SF Mono", Menlo, monospace' },
  { name: "Rounded", val: 'ui-rounded, "SF Pro Rounded", sans-serif' },
];
let fontIdx = 0;

function applyTheme(theme, mode = currentMode) {
  currentTheme = theme;
  currentMode = mode;
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.theme = theme === "original" ? mode : theme;
  $(".ab-card").forEach((c) => c.classList.toggle("on", c.dataset.t === theme));
  if (theme === "bold") {
    document.getElementById("ab-bold-sw").classList.add("on");
    document.documentElement.style.setProperty("--fw", "600");
  } else if (!document.getElementById("ab-bold-sw").dataset.manual) {
    document.getElementById("ab-bold-sw").classList.remove("on");
    document.documentElement.style.removeProperty("--fw");
  }
  document.getElementById("ab-font-lbl").textContent = theme === "paper" ? "Paper Serif" : fonts[fontIdx].name;
}

$("#th")[0].onclick = () => applyTheme(currentTheme, currentMode === "dark" ? "light" : "dark");

(function initAaPanel() {
  const btn = document.getElementById("adj-btn");
  const btnLbl = btn.querySelector(".adj-lbl");
  const panel = document.getElementById("adj-panel");
  const briSl = document.getElementById("ab-bri-sl");
  const lhSl = document.getElementById("ab-lh-sl");
  const lsSl = document.getElementById("ab-ls-sl");
  const lhVal = document.getElementById("ab-lh-val");
  const lsVal = document.getElementById("ab-ls-val");
  const boldSw = document.getElementById("ab-bold-sw");
  const custSw = document.getElementById("ab-cust-sw");
  const fontLbl = document.getElementById("ab-font-lbl");
  let scale = 100;

  function setPanelOpen(open) {
    panel.classList.toggle("open", open);
    btn.classList.toggle("is-open", open);
    btnLbl.textContent = open ? "✕" : "Aa";
    if (!open) setTimeout(() => { if (!panel.classList.contains("open")) panel.classList.remove("cust"); }, 220);
  }

  function updateScale(next) {
    scale = Math.min(145, Math.max(80, next));
    document.documentElement.style.setProperty("--fs", "calc(clamp(18px, 4.4vw, 21px) * " + scale / 100 + ")");
    requestAnimationFrame(focus);
  }

  btn.onclick = (e) => {
    e.stopPropagation();
    setPanelOpen(!panel.classList.contains("open"));
  };
  panel.onclick = (e) => e.stopPropagation();
  document.addEventListener("click", () => setPanelOpen(false));

  document.getElementById("sz-dec").onclick = () => updateScale(scale - 8);
  document.getElementById("sz-inc").onclick = () => updateScale(scale + 8);
  document.getElementById("ab-mode").onclick = () => applyTheme(currentTheme, currentMode === "dark" ? "light" : "dark");
  briSl.oninput = () => document.documentElement.style.setProperty("--bri", (briSl.value / 100).toFixed(2));
  $(".ab-card").forEach((c) => { c.onclick = () => applyTheme(c.dataset.t, currentMode); });
  document.getElementById("ab-open-cust").onclick = () => panel.classList.add("cust");
  document.getElementById("ab-close-cust").onclick = () => panel.classList.remove("cust");

  document.getElementById("ab-font-btn").onclick = () => {
    fontIdx = (fontIdx + 1) % fonts.length;
    fontLbl.textContent = fonts[fontIdx].name;
    document.documentElement.style.setProperty("--font", fonts[fontIdx].val);
  };

  boldSw.onclick = () => {
    const on = boldSw.classList.toggle("on");
    boldSw.dataset.manual = "1";
    boldSw.setAttribute("aria-checked", on);
    document.documentElement.style.setProperty("--fw", on ? "600" : "400");
  };

  function applyCustomSpacing() {
    const on = custSw.classList.contains("on");
    const lh = on ? parseFloat(lhSl.value).toFixed(2) : "1.35";
    const ls = on ? parseInt(lsSl.value, 10) : -2;
    lhVal.textContent = lh;
    lsVal.textContent = ls + "%";
    document.documentElement.style.setProperty("--lh", lh);
    document.documentElement.style.setProperty("--ls", ls === 0 ? "-.011em" : ls * 0.005 + "em");
    requestAnimationFrame(focus);
  }

  custSw.onclick = () => {
    const on = custSw.classList.toggle("on");
    custSw.setAttribute("aria-checked", on);
    applyCustomSpacing();
  };
  lhSl.oninput = () => { if (!custSw.classList.contains("on")) custSw.classList.add("on"); applyCustomSpacing(); };
  lsSl.oninput = () => { if (!custSw.classList.contains("on")) custSw.classList.add("on"); applyCustomSpacing(); };

  document.getElementById("ab-reset").onclick = () => {
    scale = 100; updateScale(100);
    briSl.value = 100; document.documentElement.style.setProperty("--bri", "1");
    fontIdx = 0; fontLbl.textContent = "Original"; document.documentElement.style.removeProperty("--font");
    boldSw.classList.remove("on"); delete boldSw.dataset.manual; document.documentElement.style.removeProperty("--fw");
    lhSl.value = 1.35; lsSl.value = -2; custSw.classList.add("on"); applyCustomSpacing();
    applyTheme("original", currentMode);
    toast("Layout reset");
  };

  applyCustomSpacing();
  applyTheme("original", currentMode);
})();

/* ============ Shared-Element (FLIP) Image Viewer ============ */
(function initLightbox() {
  const lb = document.createElement("div");
  lb.id = "lb";
  const im = document.createElement("img");
  lb.appendChild(im);
  document.body.appendChild(lb);

  let z = 1, x = 0, y = 0, pts = new Map(), d0 = 0, z0 = 1, moved = false, sx = 0, sy = 0, lastTap = 0;
  let sourceEl = null;

  const apply = () => {
    lb.style.setProperty("--z", z);
    lb.style.setProperty("--x", x / z + "px");
    lb.style.setProperty("--y", y / z + "px");
  };
  const reset = () => { z = 1; x = y = 0; apply(); };

  function computeFlipDelta(el) {
    if (!el || REDUCED_MOTION()) return { fx: 0, fy: 0, fs: 1 };
    const from = el.getBoundingClientRect();
    const to = im.getBoundingClientRect();
    if (!from.width || !to.width) return { fx: 0, fy: 0, fs: 0.92 };
    return {
      fx: from.left + from.width / 2 - (to.left + to.width / 2),
      fy: from.top + from.height / 2 - (to.top + to.height / 2),
      fs: Math.max(0.2, Math.min(1, from.width / to.width)),
    };
  }

  function open(el) {
    sourceEl = el;
    im.src = el.currentSrc || el.src;
    im.alt = el.alt || "";
    reset();

    if (REDUCED_MOTION()) {
      lb.classList.remove("d");
      lb.classList.add("s");
      document.documentElement.style.overflow = "hidden";
      return;
    }

    lb.classList.add("d");
    lb.style.visibility = "visible";
    const { fx, fy, fs } = computeFlipDelta(el);
    lb.style.setProperty("--fx", `${fx}px`);
    lb.style.setProperty("--fy", `${fy}px`);
    lb.style.setProperty("--fs-lb", String(fs));
    void lb.offsetWidth;

    lb.classList.remove("d");
    lb.style.visibility = "";
    lb.classList.add("s");
    document.documentElement.style.overflow = "hidden";
  }

  function close() {
    if (!lb.classList.contains("s")) return;
    if (sourceEl && !REDUCED_MOTION()) {
      z = 1; x = y = 0;
      const { fx, fy, fs } = computeFlipDelta(sourceEl);
      lb.style.setProperty("--fx", `${fx}px`);
      lb.style.setProperty("--fy", `${fy}px`);
      lb.style.setProperty("--fs-lb", String(fs));
    }
    lb.classList.remove("s");
    document.documentElement.style.overflow = "";
  }

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (t.tagName === "IMG" && t.closest("main")) { e.stopPropagation(); open(t); }
  }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  lb.addEventListener("pointerdown", (e) => {
    lb.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); moved = false; sx = e.clientX; sy = e.clientY; lb.classList.add("d");
    if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); z0 = z; }
  });
  lb.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId); pts.set(e.pointerId, e);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      z = Math.min(5, Math.max(1, (z0 * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / d0));
      moved = true; apply();
    } else if (z > 1) {
      x += e.clientX - p.clientX; y += e.clientY - p.clientY;
      if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 6) moved = true;
      apply();
    } else if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 10) moved = true;
  });
  lb.addEventListener("pointerup", (e) => {
    pts.delete(e.pointerId); lb.classList.remove("d");
    if (pts.size || moved) { if (z < 1.02) reset(); return; }
    const n = Date.now();
    if (n - lastTap < 300) { z = z > 1 ? 1 : 2.5; x = y = 0; apply(); lastTap = 0; return; }
    lastTap = n;
    setTimeout(() => { if (lastTap === n && z === 1) close(); }, 300);
  });
  lb.addEventListener("pointercancel", (e) => pts.delete(e.pointerId));
  lb.addEventListener("wheel", (e) => {
    e.preventDefault(); z = Math.min(5, Math.max(1, z - e.deltaY * 0.004));
    if (z === 1) x = y = 0; apply();
  }, { passive: false });
})();

/* ============ 3D Library & Fast Dynamic Loader ============ */
(function initApp() {
  const lib = document.getElementById("lib");
  const shelf = document.getElementById("shelf");
  const B = document.body;
  const cv = document.getElementById("gl");
  const bkTitle = document.getElementById("bk-title");
  const fileFallbackBtn = document.getElementById("file-fallback-btn");
  const localFileInput = document.getElementById("local-file-input");

  const noteCache = new Map();
  let threeStarted = false;
  let startRenderLoop = null;

  function normalizeKey(str) {
    return String(str || "").toLowerCase().replace(/\.md$/i, "").replace(/[^a-z0-9]+/g, "");
  }

  function getRequestedSlug() {
    const q = new URLSearchParams(window.location.search).get("note");
    if (q) return normalizeKey(q);
    let rel = window.location.pathname;
    if (rel.startsWith(APP_BASE)) rel = rel.slice(APP_BASE.length);
    rel = rel.replace(/^\/+|\/+$/g, "").replace(/\.html$/i, "");
    if (!rel || rel === "index" || rel === "404") return "";
    return normalizeKey(rel.split("/")[0]);
  }

  function fetchNoteCached(meta) {
    if (!meta || !meta.path) return Promise.resolve("");
    if (noteCache.has(meta.path)) return noteCache.get(meta.path);
    const p = fetch(APP_BASE + encodeURI(meta.path), { cache: "no-cache" })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      })
      .catch((err) => {
        noteCache.delete(meta.path);
        throw err;
      });
    noteCache.set(meta.path, p);
    return p;
  }

  const initialSlug = getRequestedSlug();
  if (initialSlug) {
    lib.classList.add("out");
    B.classList.remove("lib-on");
  }

  const hues = [0, 150, 205, -45];
  let books = [
    ["Day 1", 0, 1, { path: "1 December 26.md", label: "Day 1", slug: "day1" }],
    ["Day 2", 150, 0, { slug: "day2" }],
    ["Day 3", 205, 0, { slug: "day3" }],
    ["Day 4", -45, 0, { slug: "day4" }],
  ];

  const slots = [];
  let focusedSlot = null;
  let isOpening = false;
  let scrollAccum = 0;
  let isDragging = false, dragMoved = false, lastPX = 0, lastPY = 0;
  let rotYaw = -0.38, rotPitch = 0.1, velYaw = 0, velPitch = 0;

  function buildShelfSlots() {
    shelf.innerHTML = "";
    slots.length = 0;
    books.forEach(([n, hue, ok, meta]) => {
      const s = document.createElement("div");
      s.className = "slot";
      s.dataset.title = n;
      s._meta = meta;
      s._hue = hue;
      s._hx = 0;
      s._hy = 0;
      s.innerHTML = `<div class="bkh"></div><div class="nm">${escapeHtml(n)}</div>`;
      s.onclick = (e) => {
        e.stopPropagation();
        if (dragMoved) { dragMoved = false; return; }
        if (!ok) { nope(s); return; }
        if (isOpening) return;
        if (focusedSlot === s) openBook(s);
        else focusBook(s);
      };
      s.onpointerenter = () => {
        s._hov = 1;
        if (ok && meta && meta.path) fetchNoteCached(meta).catch(() => {});
      };
      s.onpointermove = (e) => {
        if (!s._hov) return;
        const r = s.getBoundingClientRect();
        s._hx = (e.clientX - (r.left + r.width / 2)) / Math.max(1, r.width);
        s._hy = (e.clientY - (r.top + r.height / 2)) / Math.max(1, r.height);
      };
      s.onpointerleave = () => {
        s._hov = 0;
        s._hx = 0;
        s._hy = 0;
      };
      shelf.appendChild(s);
      slots.push(s);
    });
  }

  function nope(s) {
    s.classList.remove("no");
    void s.offsetWidth;
    s.classList.add("no");
    s._noT = performance.now();
    toast("Not added yet");
  }

  function getResponsiveScale(r, targetMax) {
    const maxW = (innerWidth * 0.54) / Math.max(1, r.width);
    const maxH = (innerHeight * 0.46) / Math.max(1, r.height);
    return Math.max(1.25, Math.min(targetMax, maxW, maxH));
  }

  function focusBook(s) {
    focusedSlot = s;
    scrollAccum = 0;
    rotYaw = -0.38;
    rotPitch = 0.1;
    velYaw = 0;
    velPitch = 0;
    if (s._meta && s._meta.path) fetchNoteCached(s._meta).catch(() => {});
    const r = s.querySelector(".bkh").getBoundingClientRect();
    const dx = innerWidth / 2 - (r.left + r.width / 2);
    const dy = innerHeight / 2 - (r.top + r.height / 2) - 16;
    const sc = getResponsiveScale(r, 2.15);
    s.classList.add("focus");
    lib.classList.add("focused");
    s.style.transform = `translate(${dx}px,${dy}px) scale(${sc.toFixed(3)})`;
    bkTitle.textContent = s.dataset.title || "";
    bkTitle.classList.add("s");
  }

  function unfocusBook() {
    if (!focusedSlot || isOpening) return;
    focusedSlot.classList.remove("focus");
    focusedSlot.style.transform = "";
    focusedSlot = null;
    scrollAccum = 0;
    lib.classList.remove("focused", "dragging");
    bkTitle.classList.remove("s");
  }

  async function loadBookContent(meta) {
    if (!meta || !meta.path) return;
    try {
      const md = await fetchNoteCached(meta);
      renderNoteToReader(md, meta);
    } catch (err) {
      document.getElementById("note-sections").innerHTML =
        `<section id="err"><p class="b on">Could not load ${escapeHtml(meta.path)} (${escapeHtml(String(err))}).</p></section>`;
    }
  }

  function pushRoute(slug) {
    if (window.location.protocol === "file:") return;
    const target = slug ? APP_BASE + slug : APP_BASE;
    if (window.location.pathname !== target) {
      history.pushState({ slug: slug || null }, "", target);
    }
  }

  async function openBookImmediate(s, updateUrl = false) {
    if (!s || !s._meta || !s._meta.path) return;
    focusedSlot = s;
    await loadBookContent(s._meta);
    lib.classList.add("out");
    B.classList.remove("lib-on");
    if (updateUrl && s._meta.slug) pushRoute(s._meta.slug);
    scrollTo(0, 0);
    dispatchEvent(new Event("resize"));
  }

  function openBook(s, updateUrl = true) {
    if (isOpening) return;
    isOpening = true;
    focusedSlot = s;
    const contentPromise = loadBookContent(s._meta);
    if (updateUrl && s._meta && s._meta.slug) pushRoute(s._meta.slug);

    const r = s.querySelector(".bkh").getBoundingClientRect();
    const match = s.style.transform.match(/translate\(([^)]+)\)/);
    let tx = 0, ty = 0;
    if (match) {
      const parts = match[1].split(",");
      tx = parseFloat(parts[0]) || 0;
      ty = parseFloat(parts[1]) || 0;
    } else {
      tx = innerWidth / 2 - (r.left + r.width / 2);
      ty = innerHeight / 2 - (r.top + r.height / 2);
    }
    const sc = getResponsiveScale(r, 2.45);
    s.classList.remove("focus");
    s.classList.add("pick");
    lib.classList.remove("focused", "dragging");
    lib.classList.add("go");
    bkTitle.classList.remove("s");
    s.style.transform = `translate(${tx}px,${ty}px) scale(${sc.toFixed(3)})`;

    const delay = REDUCED_MOTION() ? 60 : 920;
    setTimeout(async () => {
      await contentPromise;
      lib.classList.add("out");
      B.classList.remove("lib-on");
      scrollTo(0, 0);
      dispatchEvent(new Event("resize"));
      isOpening = false;
    }, delay);
  }

  function showLib(updateUrl = true) {
    scrollTo(0, 0);
    B.classList.add("lib-on");
    focusedSlot = null;
    isOpening = false;
    scrollAccum = 0;
    slots.forEach((s) => { s.classList.remove("pick", "focus", "no"); s.style.transform = ""; });
    lib.classList.remove("go", "focused", "dragging");
    bkTitle.classList.remove("s");
    if (updateUrl) pushRoute("");
    requestAnimationFrame(() => {
      lib.classList.remove("out");
      ensureThreeLibrary();
      if (startRenderLoop) startRenderLoop();
    });
  }

  function findSlotBySlug(slug) {
    if (!slug) return null;
    return slots.find((s) => {
      const m = s._meta;
      if (!m) return false;
      return (
        normalizeKey(m.slug) === slug ||
        normalizeKey(m.label) === slug ||
        normalizeKey(m.path) === slug
      );
    }) || null;
  }

  document.getElementById("lbBtn").onclick = () => showLib(true);

  window.addEventListener("popstate", () => {
    const slug = getRequestedSlug();
    const matchSlot = findSlotBySlug(slug);
    if (matchSlot && matchSlot._meta && matchSlot._meta.path) {
      openBookImmediate(matchSlot, false);
    } else {
      showLib(false);
    }
  });

  lib.onclick = (e) => {
    if (dragMoved) { dragMoved = false; return; }
    if (e.target === lib || e.target === shelf) unfocusBook();
  };

  localFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      renderNoteToReader(String(reader.result || ""), { path: file.name, label: file.name.replace(/\.md$/i, "") });
      lib.classList.add("out");
      B.classList.remove("lib-on");
      scrollTo(0, 0);
      dispatchEvent(new Event("resize"));
    };
    reader.readAsText(file);
  });

  lib.addEventListener("pointerdown", (e) => {
    if (!focusedSlot || isOpening) return;
    isDragging = true; dragMoved = false;
    lastPX = e.clientX; lastPY = e.clientY;
    velYaw = 0; velPitch = 0;
    lib.classList.add("dragging");
  });

  window.addEventListener("pointermove", (e) => {
    if (!isDragging || !focusedSlot) return;
    const dx = e.clientX - lastPX;
    const dy = e.clientY - lastPY;
    if (Math.abs(dx) + Math.abs(dy) > 4) dragMoved = true;
    lastPX = e.clientX; lastPY = e.clientY;
    velYaw = dx * 0.013; velPitch = dy * 0.013;
    rotYaw += velYaw; rotPitch += velPitch;
  });

  function endDrag() {
    if (!isDragging) return;
    isDragging = false;
    lib.classList.remove("dragging");
    setTimeout(() => { dragMoved = false; }, 60);
  }
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  let touchStartX = 0, touchStartY = 0;
  lib.addEventListener("wheel", (e) => {
    if (lib.classList.contains("out") || isOpening) return;
    if (e.deltaY > 10) {
      e.preventDefault();
      scrollAccum += e.deltaY;
      if (!focusedSlot) { focusBook(slots[0]); scrollAccum = 0; }
      else if (scrollAccum > 85 && focusedSlot._meta && focusedSlot._meta.path) openBook(focusedSlot);
    } else if (e.deltaY < -10 && focusedSlot) {
      e.preventDefault();
      unfocusBook();
    }
  }, { passive: false });

  lib.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });

  lib.addEventListener("touchend", (e) => {
    if (lib.classList.contains("out") || isOpening || !touchStartY || dragMoved) return;
    const dx = touchStartX - e.changedTouches[0].clientX;
    const dy = touchStartY - e.changedTouches[0].clientY;
    touchStartX = 0;
    touchStartY = 0;
    if (Math.abs(dy) < Math.abs(dx) * 1.5) return;
    if (dy > 55 && focusedSlot && focusedSlot._meta && focusedSlot._meta.path) {
      openBook(focusedSlot);
    } else if (dy < -55 && focusedSlot) {
      unfocusBook();
    }
  }, { passive: true });

  /* ============ Lazy-Loaded Three.js Voxel Library ============ */
  function loadThreeScript() {
    if (window.THREE) return Promise.resolve(window.THREE);
    return new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
      sc.async = true;
      sc.onload = () => resolve(window.THREE);
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }

  let sceneItems = [];
  let rebuildThreeMeshes = null;

  function ensureThreeLibrary() {
    if (threeStarted) {
      if (rebuildThreeMeshes) rebuildThreeMeshes();
      if (startRenderLoop) startRenderLoop();
      return;
    }
    threeStarted = true;
    loadThreeScript()
      .then((THREE) => {
        if (!THREE) return;
        const GW = 16, GH = 23;
        const hash = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
        const TEXT = [5, 6, 7, 9, 10];
        function cell(x, y) {
          if (y >= GH) return x === 5 && y < GH + 2 ? { c: "#a81410", h: 1.15 } : null;
          if (y === 22) return { c: "#7a5222", h: 1.5 };
          if (y >= 17) {
            if (x === 0 || x === 15) return { c: y % 2 ? "#6b4a22" : "#624920", h: 1.5 };
            if (x === 4) return { c: "#9a1614", h: 1.25 };
            if (x === 5) return { c: y > 19 ? "#c0150f" : "#a81410", h: 1.4 };
            const p = y === 17 ? "#b3b5b2" : y === 21 ? "#cdcdcd" : hash(x, y) > 0.7 ? "#cbcbcb" : "#e4e4e4";
            return { c: p, h: 0.35 };
          }
          if (y === 16) return { c: "#8a6433", h: 1.15 };
          if (x === 0 || x === 15 || y === 0 || y === 15)
            return { c: x === 0 ? "#8d6531" : y === 0 ? "#a07038" : x === 15 ? "#7e5a2b" : "#86602e", h: 1.6 };
          if (x >= 4 && x <= 11 && y >= 4 && y <= 6) {
            if (y === 5 && TEXT.includes(x)) return { c: hash(x, 9) > 0.5 ? "#e8e8ea" : "#c8c8c8", h: 2.35 };
            return { c: y === 4 ? "#5c5d57" : y === 5 ? "#746f69" : "#6d6862", h: 2.0 };
          }
          if (x === 1 || y === 1) return { c: "#a37b3c", h: 1.2 };
          const r = hash(x, y);
          return { c: r > 0.86 ? "#b18b44" : r < 0.2 ? "#c29445" : r < 0.34 ? "#b78844" : "#c49547", h: 0.95 };
        }

        const hueShift = (hex, deg) => {
          const c = new THREE.Color(hex), o = {};
          c.getHSL(o);
          c.setHSL((((o.h + deg / 360) % 1) + 1) % 1, o.s, o.l);
          return c;
        };

        function stripeTex(w, h, vertical) {
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          for (let i = 0; i < (vertical ? w : h); i++) {
            ctx.fillStyle = i % 2 ? "#d8d0bd" : "#f6f1e4";
            vertical ? ctx.fillRect(i, 0, 1, h) : ctx.fillRect(0, i, w, 1);
          }
          const t = new THREE.CanvasTexture(c);
          t.magFilter = t.minFilter = THREE.NearestFilter;
          t.generateMipmaps = false;
          return t;
        }

        function makeBook(hue) {
          const mats = [];
          const M = (o) => { const m = new THREE.MeshLambertMaterial(Object.assign({ transparent: true }, o)); mats.push(m); return m; };
          const col = (hex) => hueShift(hex, hue).getHex();
          const root = new THREE.Group(), body = new THREE.Group();
          root.add(body);
          const box = (w, h, d, x, y, z, mat) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
            m.position.set(x, y, z);
            body.add(m);
            return m;
          };
          box(GW, GH, 1, 0, 0, -2.5, M({ color: col("#6b4a22") }));
          box(1.3, GH, 5, -GW / 2 + 0.65, 0, -0.5, M({ color: col("#7d5726") }));
          [-7.5, -2.5, 2.5, 7.5].forEach((y) => box(0.5, 0.9, 5.2, -GW / 2 + 0.2, y, -0.5, M({ color: col("#a37b3c") })));
          const side = M({ map: stripeTex(24, 2, true) }), pg = M({ color: 0xefe9dc });
          const pages = box(14.6, GH - 1.4, 3.6, 0.5, 0, -0.2, pg);
          pages.material = [side, side, M({ map: stripeTex(24, 2, true) }), M({ map: stripeTex(24, 2, true) }), pg, pg];
          const hinge = new THREE.Group();
          hinge.position.set(-GW / 2, 0, 2);
          body.add(hinge);
          const cm = M({ color: 0xffffff });
          const cells = [];
          for (let y = 0; y < GH + 2; y++) for (let x = 0; x < GW; x++) { const c = cell(x, y); if (c) cells.push([x, y, c]); }
          const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cm, cells.length);
          const d = new THREE.Object3D();
          cells.forEach(([x, y, c], i) => {
            d.position.set(x + 0.5, GH / 2 - y - 0.5, c.h / 2);
            d.scale.set(1, 1, c.h);
            d.updateMatrix();
            im.setMatrixAt(i, d.matrix);
            im.setColorAt(i, hueShift(c.c, hue));
          });
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          hinge.add(im);
          const bd = new THREE.Mesh(new THREE.BoxGeometry(GW, GH, 0.4), M({ color: col("#7a5222") }));
          bd.position.set(GW / 2, 0, -0.2);
          hinge.add(bd);
          const inner = new THREE.Mesh(new THREE.BoxGeometry(GW - 1.2, GH - 1.2, 0.1), M({ color: 0xefe9dc }));
          inner.position.set(GW / 2, 0, -0.45);
          hinge.add(inner);
          return { root, body, hinge, pages, mats };
        }

        const PX = 2;
        const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: true });
        renderer.setClearColor(0, 0);
        const scene = new THREE.Scene();
        scene.add(new THREE.AmbientLight(0xffffff, 0.62));
        const key = new THREE.DirectionalLight(0xffffff, 0.85);
        key.position.set(-0.6, 0.9, 1);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xffe2b0, 0.25);
        rim.position.set(1, 0.2, -0.3);
        scene.add(rim);
        const cam = new THREE.OrthographicCamera(0, 1, 0, -1, -3000, 3000);
        cam.position.z = 1000;
        function size() {
          const W = innerWidth, H = innerHeight;
          renderer.setSize(Math.ceil(W / PX), Math.ceil(H / PX), false);
          cam.right = W;
          cam.bottom = -H;
          cam.updateProjectionMatrix();
        }
        addEventListener("resize", size);
        size();

        rebuildThreeMeshes = () => {
          sceneItems.forEach((it) => scene.remove(it.root));
          sceneItems = slots.map((s, i) => {
            const b = makeBook(s._hue);
            b.root.rotation.order = "YXZ";
            scene.add(b.root);
            return Object.assign(b, { s, open: 0, yaw: -0.52, pitch: 0.2, lift: 0, i });
          });
        };
        rebuildThreeMeshes();

        const ease = (a, b, k) => a + (b - a) * k;
        const nearestAngle = (cur, target) => {
          const twoPi = Math.PI * 2;
          let diff = (((target - cur) % twoPi) + twoPi) % twoPi;
          if (diff > Math.PI) diff -= twoPi;
          return cur + diff;
        };

        let rafId = 0;
        function frame(now) {
          if (lib.classList.contains("out")) {
            rafId = 0;
            return;
          }
          rafId = requestAnimationFrame(frame);
          const t = now / 1000;
          const reduced = REDUCED_MOTION();
          if (focusedSlot && !isDragging && !isOpening) {
            rotYaw += velYaw;
            rotPitch += velPitch;
            velYaw *= 0.92;
            velPitch *= 0.92;
          }
          sceneItems.forEach((it) => {
            const r = it.s.querySelector(".bkh").getBoundingClientRect();
            const pick = it.s.classList.contains("pick");
            const isFoc = it.s.classList.contains("focus");
            const hov = it.s._hov && !pick && !isFoc;
            const op = parseFloat(getComputedStyle(it.s).opacity);
            it.root.visible = op > 0.01;
            it.mats.forEach((m) => (m.opacity = op));
            const sc = (r.height / GH) * 0.8;
            it.open = ease(it.open, pick ? 1 : isFoc ? 0.1 : 0, reduced ? 1 : 0.065);

            // Inner page lift/fan as cover swings open
            it.pages.position.z = -0.2 + it.open * 0.55;
            it.pages.scale.z = 1 + it.open * 0.14;

            // Damped 3D voxel bounce when tapping locked book
            let noBounce = 0;
            if (it.s._noT && !reduced) {
              const dt = (now - it.s._noT) / 1000;
              if (dt < 0.42) noBounce = Math.sin(dt * 34) * Math.exp(-dt * 6) * 0.28;
              else it.s._noT = 0;
            }

            if (pick) {
              it.yaw = ease(it.yaw, nearestAngle(it.yaw, -0.05), 0.09);
              it.pitch = ease(it.pitch, nearestAngle(it.pitch, 0), 0.09);
            } else if (isFoc) {
              it.yaw = ease(it.yaw, rotYaw, isDragging ? 0.35 : 0.15);
              it.pitch = ease(it.pitch, rotPitch, isDragging ? 0.35 : 0.15);
            } else {
              const hx = hov ? (it.s._hx || 0) * 0.34 : 0;
              const hy = hov ? (it.s._hy || 0) * 0.24 : 0;
              it.yaw = ease(it.yaw, nearestAngle(it.yaw, (hov ? -0.32 : -0.52) + hx + noBounce), 0.1);
              it.pitch = ease(it.pitch, nearestAngle(it.pitch, (hov ? 0.12 : 0.2) + hy), 0.1);
            }

            it.lift = ease(it.lift, hov || isFoc ? 0.06 : 0, 0.12);
            const bob = pick || isFoc || reduced ? 0 : Math.sin(t * 1.4 + it.i * 1.3) * 0.012;
            it.root.position.set(r.left + r.width / 2, -(r.top + r.height / 2) + (it.lift + bob) * r.height, 0);
            it.root.scale.setScalar(sc);
            it.root.rotation.set(it.pitch, it.yaw, 0);
            it.hinge.rotation.y = -it.open * 2.93;
          });
          renderer.render(scene, cam);
        }

        startRenderLoop = () => {
          if (!rafId && !lib.classList.contains("out")) {
            rafId = requestAnimationFrame(frame);
          }
        };
        startRenderLoop();
      })
      .catch(() => console.warn("three.js failed to load"));
  }

  buildShelfSlots();
  if (!initialSlug) ensureThreeLibrary();

  (async function bootstrapManifest() {
    if (window.location.protocol === "file:") {
      fileFallbackBtn.hidden = false;
      return;
    }
    try {
      const res = await fetch(APP_BASE + "notes-manifest.json", { cache: "no-store" });
      if (res.ok) {
        const manifest = await res.json();
        const notes = manifest.notes || [];
        if (notes.length) {
          books = notes.map((n, idx) => [
            n.label || n.path,
            hues[idx % hues.length],
            1,
            Object.assign({ slug: normalizeKey(n.label || n.path) }, n),
          ]);
          for (let k = notes.length; k < 4; k++) {
            books.push([`Day ${k + 1}`, hues[k % hues.length], 0, { slug: `day${k + 1}` }]);
          }
          buildShelfSlots();
          if (rebuildThreeMeshes) rebuildThreeMeshes();
        }
      }
    } catch (_) {
      // Keep default fallback
    }

    if (initialSlug) {
      const targetSlot = findSlotBySlug(initialSlug);
      if (targetSlot && targetSlot._meta && targetSlot._meta.path) {
        await openBookImmediate(targetSlot, false);
      } else {
        showLib(false);
        if (targetSlot) nope(targetSlot);
      }
    } else if (books[0] && books[0][3] && books[0][3].path) {
      setTimeout(() => fetchNoteCached(books[0][3]).catch(() => {}), 250);
    }
  })();
})();
