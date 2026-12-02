/* Kampf Bots Dashboard - By: Kampfguy. No external tracking; the only network calls are
   data/bots.json (same origin) and, only for bots that set code.repo, the public GitHub API. */
(function () {
  "use strict";
  var POLL_MS = 30000;
  var app = document.getElementById("app");
  var syncEl = document.getElementById("sync");
  var state = { bots: [], raw: "", loadedAt: 0, error: null, sel: {}, repoCache: {} };

  /* ---------- helpers ---------- */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function initials(name) {
    var w = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
    if (name.indexOf("(EP)") > -1) return "EP";
    if (w.length === 1) return w[0].slice(0, 2).toUpperCase();
    return (w[0][0] + w[1][0]).toUpperCase();
  }
  function pct(b) { var p = Number(b.percent); return isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : 0; }
  function ago(iso) {
    if (!iso) return "never";
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (isNaN(s)) return "unknown";
    if (s < 45) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " d ago";
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var hasTime = String(iso).indexOf("T") > -1;
    var d = new Date(hasTime ? iso : iso + "T12:00:00"); if (isNaN(d)) return iso;
    return d.toLocaleString([], hasTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", year: "numeric" });
  }
  function fmtEta(m) {
    if (m === null || m === undefined || m === "") return "No estimate";
    m = Number(m); if (!isFinite(m)) return "No estimate";
    if (m <= 0) return "Done";
    if (m < 60) return "~" + Math.round(m) + " min";
    var h = Math.floor(m / 60), r = Math.round(m % 60);
    return "~" + h + " h" + (r ? " " + r + " min" : "");
  }
  function etaClock(b) {
    var m = Number(b.eta_minutes);
    if (b.status !== "working" || !b.updated_at || !isFinite(m) || m <= 0) return "";
    var t = new Date(new Date(b.updated_at).getTime() + m * 60000);
    if (isNaN(t)) return "";
    return "ready around " + t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u) ? u : "#"; }

  /* ---------- syntax highlighting (tiny, dependency-free) ---------- */
  var LANGS = {
    lua: { c: /--\[\[[\s\S]*?\]\]|--[^\n]*/, s: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/, k: /\b(?:and|break|do|else|elseif|end|false|for|function|if|in|local|nil|not|or|repeat|return|then|true|until|while|behaviour)\b/ },
    js: { c: /\/\*[\s\S]*?\*\/|\/\/[^\n]*/, s: /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/, k: /\b(?:const|let|var|function|return|if|else|for|while|new|class|import|export|from|true|false|null|undefined|async|await|try|catch|throw|switch|case|break|continue|typeof|in|of)\b/ },
    py: { c: /#[^\n]*/, s: /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/, k: /\b(?:def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|in|not|and|or|is|None|True|False|lambda|pass|break|continue|yield|global)\b/ },
    cs: { c: /\/\*[\s\S]*?\*\/|\/\/[^\n]*/, s: /"(?:\\.|[^"\\\n])*"/, k: /\b(?:using|namespace|class|public|private|static|void|int|float|string|bool|new|return|if|else|for|foreach|while|var|null|true|false|override|virtual|this)\b/ },
    json: { s: /"(?:\\.|[^"\\\n])*"(?=\s*:)|"(?:\\.|[^"\\\n])*"/, k: /\b(?:true|false|null)\b/ }
  };
  function langOf(path) {
    var m = /\.([a-z0-9]+)(?:\s|\(|$)/i.exec(path.replace(/\s*\(.*\)$/, "") + " ");
    var e = m ? m[1].toLowerCase() : "";
    return { lua: "lua", txt: "plain", js: "js", mjs: "js", ts: "js", py: "py", cs: "cs", java: "cs", json: "json", md: "md", html: "plain" }[e] || "plain";
  }
  function tokenize(text, lang) {
    var out = [];
    if (lang === "md") {
      var inFence = false;
      text.split("\n").forEach(function (ln, i, arr) {
        var nl = i < arr.length - 1 ? "\n" : "";
        if (/^```/.test(ln)) { inFence = !inFence; out.push(["c", ln + nl]); }
        else if (inFence) out.push(["s", ln + nl]);
        else if (/^#{1,6}\s/.test(ln)) out.push(["h", ln + nl]);
        else if (/^\s*\|/.test(ln)) out.push(["k", ln + nl]);
        else if (/^\s*([-*]|\d+\.)\s/.test(ln)) {
          var m = /^(\s*(?:[-*]|\d+\.))(.*)$/.exec(ln); out.push(["k", m[1]]); out.push([null, m[2] + nl]);
        } else out.push([null, ln.replace(/(\*\*[^*]+\*\*|`[^`]+`)/g, "\u0001$1\u0002") + nl]);
      });
      // expand inline marks
      var res = [];
      out.forEach(function (t) {
        if (t[0] !== null || t[1].indexOf("\u0001") < 0) { res.push(t); return; }
        t[1].split(/(\u0001[\s\S]*?\u0002)/).forEach(function (p) {
          if (p[0] === "\u0001") res.push([p.indexOf("`") === 1 ? "s" : "b", p.slice(1, -1)]); else if (p) res.push([null, p]);
        });
      });
      return res;
    }
    var L = LANGS[lang];
    if (!L) return [[null, text]];
    var parts = [];
    ["c", "s", "k"].forEach(function (k) { if (L[k]) parts.push("(" + L[k].source + ")"); });
    var order = ["c", "s", "k"].filter(function (k) { return L[k]; });
    var re = new RegExp(parts.join("|") + "|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b[A-Za-z_][\\w]*(?=\\())", "g");
    var last = 0, m;
    while ((m = re.exec(text))) {
      if (m[0] === "") { re.lastIndex++; continue; }
      if (m.index > last) out.push([null, text.slice(last, m.index)]);
      var cls = null;
      for (var i = 0; i < order.length; i++) if (m[i + 1] !== undefined) { cls = order[i]; break; }
      if (!cls) cls = m[order.length + 1] !== undefined ? "n" : "f";
      out.push([cls, m[0]]);
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push([null, text.slice(last)]);
    return out;
  }
  function highlight(text, lang) {
    text = text.replace(/\t/g, "    ");
    var frag = document.createDocumentFragment();
    var line = el("span", { class: "ln", "data-n": "1" }); var n = 1;
    frag.appendChild(line);
    tokenize(text, lang).forEach(function (t) {
      t[1].split(/(\n)/).forEach(function (seg) {
        if (seg === "\n") { n++; line = el("span", { class: "ln", "data-n": String(n) }); frag.appendChild(line); return; }
        if (!seg) return;
        if (t[0]) line.appendChild(el("span", { class: "tk-" + t[0], text: seg })); else line.appendChild(document.createTextNode(seg));
      });
    });
    return frag;
  }

  /* ---------- data ---------- */
  function normalize(b) {
    b.status = b.status === "working" ? "working" : "idle";
    b.steps = Array.isArray(b.steps) ? b.steps : [];
    b.links = Array.isArray(b.links) ? b.links : [];
    b.history = Array.isArray(b.history) ? b.history : [];
    b.code = b.code && typeof b.code === "object" ? b.code : {};
    b.code.files = Array.isArray(b.code.files) ? b.code.files : [];
    b.color = /^#[0-9a-f]{3,8}$/i.test(b.color || "") ? b.color : "#7aa2f7";
    return b;
  }
  function load(first) {
    return fetch("data/bots.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (txt) {
        state.error = null; state.loadedAt = Date.now();
        if (txt !== state.raw) {
          var j = JSON.parse(txt);
          state.bots = (j.bots || []).map(normalize); state.raw = txt;
          render();
        }
        tickSync();
      })
      .catch(function (e) {
        state.error = e.message || String(e);
        if (first) { app.replaceChildren(el("p", { class: "empty", text: "Could not load data/bots.json (" + state.error + "). Retrying every 30 s." })); }
        tickSync();
      });
  }
  function tickSync() {
    if (state.error) { syncEl.className = "sync err"; syncEl.textContent = "Offline · retrying (" + state.error + ")"; return; }
    syncEl.className = "sync";
    syncEl.textContent = state.loadedAt ? "Live · checked " + ago(new Date(state.loadedAt).toISOString()) : "Loading…";
  }

  /* ---------- views ---------- */
  function avatar(b, big) {
    return el("div", { class: "avatar " + b.status + (big ? " lg" : ""), role: "img", "aria-label": b.name + " is " + b.status }, [
      el("div", { class: "face", style: "background:linear-gradient(145deg," + b.color + ",#1b2233 160%)", text: initials(b.name) })
    ]);
  }
  function bar(b) { var i = el("i"); i.style.width = pct(b) + "%"; return el("div", { class: "bar " + b.status, role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct(b)) }, [i]); }

  function viewMain() {
    var working = state.bots.filter(function (b) { return b.status === "working"; }).length;
    var grid = el("div", { class: "grid" }, state.bots.map(function (b) {
      return el("a", { class: "card " + b.status, href: "#/bot/" + encodeURIComponent(b.id) }, [
        avatar(b),
        el("div", { class: "name", text: b.name }),
        el("div", { class: "proj", text: b.status === "working" && b.project ? b.project : (b.project ? b.project + " (idle)" : "No active project") }),
        bar(b),
        el("div", { class: "pct", text: b.project ? pct(b) + "%" : "Idle" }),
        b.panel && b.panel.motto ? el("div", { class: "motto", text: "“" + b.panel.motto + "”" }) : null
      ]);
    }));
    return el("div", null, [
      el("h1", { text: "Bot dashboard" }),
      el("p", { class: "lede", text: "Green ring: working on a project. Grey ring: idle. Tap a bot for its page." }),
      el("div", { class: "summary" }, [el("span", null, [el("b", { text: String(working) }), " working"]), el("span", null, [el("b", { text: String(state.bots.length - working) }), " idle"])]),
      grid
    ]);
  }

  function viewBot(id) {
    var b = state.bots.filter(function (x) { return x.id === id; })[0];
    if (!b) return el("div", { class: "notfound" }, [el("h1", { text: "Bot not found" }), el("p", { class: "mut", text: "No bot with id “" + id + "”." }), el("a", { href: "#/", text: "← Back to dashboard" })]);
    var has = !!b.project;
    var eta = fmtEta(b.eta_minutes), clock = etaClock(b);

    var status = el("div", { class: "panel" }, [
      el("h2", { text: "Current project" }),
      el("p", { class: "big", text: has ? b.project : "No active project" }),
      has ? el("p", { class: "mut", text: b.idea || "" }) : el("p", { class: "empty", text: "This bot is idle and hasn't reported a project." })
    ]);
    var prog = el("div", { class: "panel" }, [
      el("h2", { text: "Progress" }),
      el("div", { class: "pbar" }, [bar(b), el("b", { text: has ? pct(b) + "%" : "–" })]),
      el("div", { class: "stats" }, [
        el("div", { class: "stat" }, [el("div", { class: "k", text: "Estimated wait" }), el("div", { class: "v", text: has ? eta : "–" }), clock ? el("div", { class: "mut", style: "font-size:12px", text: clock }) : null]),
        el("div", { class: "stat" }, [el("div", { class: "k", text: "Status" }), el("div", { class: "v", text: b.status === "working" ? "Working" : "Idle" })])
      ]),
      el("p", { style: "margin-top:12px" }, [el("span", { class: "mut", text: "Current step: " }), b.step ? b.step : el("span", { class: "empty", text: "none" })])
    ]);
    var tl = el("div", { class: "panel" }, [el("h2", { text: "Recent steps" })]);
    if (!b.steps.length) tl.appendChild(el("p", { class: "empty", text: "No steps reported yet." }));
    else tl.appendChild(el("ul", { class: "tl" }, b.steps.map(function (s) {
      var st = ["done", "active", "todo"].indexOf(s.status) > -1 ? s.status : "todo";
      return el("li", { class: st }, [el("div", { class: "t", text: (s.at ? fmtDate(s.at) + " · " : "") + st }), el("div", { class: "x", text: s.text || "" })]);
    })));
    var links = el("div", { class: "panel" }, [el("h2", { text: "Links" })]);
    if (!b.links.length) links.appendChild(el("p", { class: "empty", text: "No links yet." }));
    else links.appendChild(el("ul", { class: "links" }, b.links.map(function (l) { return el("li", null, [el("a", { href: safeUrl(l.url), target: "_blank", rel: "noopener noreferrer", text: (l.label || l.url) + " ↗" })]); })));
    var hist = el("div", { class: "panel" }, [el("h2", { text: "Recent projects" })]);
    if (!b.history.length) hist.appendChild(el("p", { class: "empty", text: "No project history yet." }));
    else hist.appendChild(el("ul", { class: "hist" }, b.history.map(function (h) {
      return el("li", null, [el("div", { class: "h1" }, [el("span", { text: h.name || "" }), h.status ? el("span", { class: "tag " + h.status, text: h.status }) : null]),
        h.summary ? el("div", { class: "mut", style: "font-size:13px", text: h.summary }) : null,
        h.date ? el("div", { class: "mut", style: "font-size:12px", text: fmtDate(h.date) }) : null]);
    })));

    return el("div", null, [
      el("a", { class: "back", href: "#/", text: "← All bots" }),
      el("div", { class: "hero" }, [avatar(b, true), el("div", null, [el("h1", { text: b.name }), el("span", { class: "badge " + b.status }, [el("i"), b.status === "working" ? "Working" : "Idle"])])]),
      personalPanel(b),
      el("div", { class: "panels" }, [status, prog, tl, hist, codePanel(b), links]),
      el("div", { class: "upd", text: "Last updated: " + (b.updated_at ? fmtDate(b.updated_at) + " (" + ago(b.updated_at) + ")" : "never reported") })
    ]);
  }

  /* ---------- personal dashboard panel (always visible) ---------- */
  function personalPanel(b) {
    var pn = b.panel && typeof b.panel === "object" ? b.panel : null;
    var box = el("section", { class: "personal", "aria-label": b.name + " personal dashboard", style: "--accent-bot:" + b.color }, [el("h2", { text: "Personal dashboard" })]);
    if (!pn || !(pn.bio || pn.motto || pn.focus || (pn.specialties || []).length || (pn.notable || []).length)) {
      box.appendChild(el("p", { class: "empty", text: "This bot hasn't filled in its personal dashboard yet." }));
      return box;
    }
    if (pn.motto) box.appendChild(el("p", { class: "p-motto", text: "“" + pn.motto + "”" }));
    if (pn.bio) box.appendChild(el("p", { class: "p-bio", text: pn.bio }));
    if (pn.focus) box.appendChild(el("div", { class: "p-focus" }, [el("span", { class: "k", text: "Focus right now" }), el("span", { text: pn.focus })]));
    if ((pn.specialties || []).length) box.appendChild(el("div", { class: "p-block" }, [el("span", { class: "k", text: "Specialties" }), el("div", { class: "chips" }, pn.specialties.map(function (t) { return el("span", { class: "chip", text: t }); }))]));
    if ((pn.notable || []).length) box.appendChild(el("div", { class: "p-block" }, [el("span", { class: "k", text: "Notable work" }), el("ul", { class: "notable" }, pn.notable.map(function (n) {
      var name = n && n.name ? n.name : "";
      return el("li", null, [n && n.url ? el("a", { href: safeUrl(n.url), target: "_blank", rel: "noopener noreferrer", text: name + " ↗" }) : el("span", { text: name })]);
    }))]));
    return box;
  }

  /* ---------- code panel ---------- */
  function codePanel(b) {
    var p = el("div", { class: "panel span2" }, [el("h2", { text: "Code" })]);
    var repo = b.code.repo && /^[\w.-]+\/[\w.-]+$/.test(b.code.repo) ? b.code.repo : null;
    var rc = repo ? state.repoCache[repo] : null;
    var files = b.code.files.map(function (f) { return { path: f.path, content: f.content, src: "data" }; });
    if (rc && rc.files) rc.files.forEach(function (p2) { if (!files.some(function (f) { return f.path === p2; })) files.push({ path: p2, src: "repo" }); });
    if (repo && !rc) fetchRepo(repo);
    if (!files.length) {
      p.appendChild(el("p", { class: "empty", text: repo && (!rc || !rc.err) ? "Loading file list from GitHub…" : (rc && rc.err ? "Couldn't read " + repo + " from GitHub: " + rc.err : "No code yet.") }));
    } else {
      var sel = state.sel[b.id]; var cur = files.filter(function (f) { return f.path === sel; })[0] || files[0];
      var list = el("div", { class: "files", role: "tablist" }, files.map(function (f) {
        return el("button", { class: "file" + (f === cur ? " sel" : ""), type: "button", title: f.path, text: f.path, onclick: function () { state.sel[b.id] = f.path; render(); } });
      }));
      var pre = el("pre", { tabindex: "0" });
      var vh = el("div", { class: "vh" }, [el("span", { text: cur.path }), el("span", { text: cur.src === "repo" ? repo : "snippet" })]);
      if (cur.content === undefined) { pre.textContent = "Loading…"; fetchFile(repo, b.code.ref, cur.path, function (txt) { var v = document.querySelector(".viewer pre"); if (v && state.sel[b.id] === cur.path || (!state.sel[b.id] && files[0] === cur)) { v.replaceChildren(highlight(txt, langOf(cur.path))); } }); }
      else pre.appendChild(highlight(String(cur.content), langOf(cur.path)));
      p.appendChild(el("div", { class: "code" }, [list, el("div", { class: "viewer" }, [vh, pre])]));
    }
    if (rc && rc.err && files.length) p.appendChild(el("p", { class: "empty", style: "margin-top:8px;font-size:12.5px", text: "Couldn't list files from GitHub (" + rc.err + "). Showing embedded snippets only." }));
    if (repo) p.appendChild(el("p", { style: "margin-top:10px;font-size:13px" }, [el("a", { href: "https://github.com/" + repo, target: "_blank", rel: "noopener noreferrer", text: "github.com/" + repo + " ↗" })]));
    return p;
  }
  function fetchRepo(repo) {
    state.repoCache[repo] = { loading: true };
    fetch("https://api.github.com/repos/" + repo + "/git/trees/HEAD?recursive=1", { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) { if (!r.ok) throw new Error(r.status === 403 ? "GitHub rate limit, try later" : "HTTP " + r.status); return r.json(); })
      .then(function (j) {
        state.repoCache[repo] = { files: (j.tree || []).filter(function (t) { return t.type === "blob" && (t.size || 0) < 200000 && !/\.(png|jpe?g|gif|webp|zip|mp[34]|ico|woff2?|ttf|pdf|unitypackage|fbx|blend)$/i.test(t.path); }).slice(0, 300).map(function (t) { return t.path; }) };
        render();
      })
      .catch(function (e) { state.repoCache[repo] = { err: e.message }; render(); });
  }
  function fetchFile(repo, ref, path, cb) {
    var key = repo + "@" + path;
    if (state.repoCache[key]) return cb(state.repoCache[key]);
    fetch("https://raw.githubusercontent.com/" + repo + "/" + (ref || "HEAD") + "/" + path.split("/").map(encodeURIComponent).join("/"))
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (t) { state.repoCache[key] = t; cb(t); })
      .catch(function (e) { cb("Couldn't load file: " + e.message); });
  }

  /* ---------- router ---------- */
  function render() {
    var h = location.hash || "#/";
    var m = /^#\/bot\/([^/?]+)/.exec(h);
    var y = window.scrollY;
    var keepScroll = app.getAttribute("data-route") === h;
    var view = m ? viewBot(decodeURIComponent(m[1])) : viewMain();
    app.replaceChildren(view);
    app.setAttribute("data-route", h);
    document.title = m ? "Kampf Bots · " + (state.bots.filter(function (b) { return b.id === decodeURIComponent(m[1]); })[0] || { name: "Not found" }).name : "Kampf Bots Dashboard";
    window.scrollTo(0, keepScroll ? y : 0);
  }
  window.addEventListener("hashchange", function () { if (state.raw) render(); });
  setInterval(function () { load(false); }, POLL_MS);
  setInterval(tickSync, 10000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(false); });
  load(true);
})();
