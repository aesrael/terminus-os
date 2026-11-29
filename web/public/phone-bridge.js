/* Runs inside the thread frame (server: /api/render/frame). The page it shows is drawn by the Android app's
   own renderer; this file stands in for what the app does around that page: updating rows in place, the
   bridges its cards call, and passing terminus:// taps to the web app. */
(function () {
  "use strict";
  // The only inline handlers the renderer writes. Anything else is dropped before a row reaches the page.
  var HANDLER = /^(?:event\.stopPropagation\(\);)?(?:document\.getElementById\('[\w-]+'\)\.classList\.toggle\('open'\)|__bg(?:Stop|Toggle)\(this\))$/;
  var BAD_URL = /^[\u0000- ]*(?:javascript|vbscript|data:text)/i;

  function say(message) { parent.postMessage(message, location.origin); }

  function copy(text) {
    function old() {
      var t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); } catch (e) {}
      t.remove();
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(old); else old();
  }

  function maps(url) { window.open(url, "_blank", "noopener,noreferrer"); }
  window.TerminusMap = {
    tileUrl: function () { return location.origin + "/terminus/_tiles/{z}/{x}/{y}.png"; },
    openPlace: function (lat, lng) { maps("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(lat + "," + lng)); },
    openDirections: function (lat, lng, mode) {
      maps("https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(lat + "," + lng) + "&travelmode=" + encodeURIComponent(mode || "walking"));
    },
    canLocate: function () { return !!(window.isSecureContext && navigator.geolocation); },
    requestMyLocation: function () {
      navigator.geolocation.getCurrentPosition(
        function (p) { window.__mapMe({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); },
        function () { window.__mapMe(null); });
    },
    askLocation: function () {}
  };
  window.TerminusJobs = { stop: function (cmd) { if (window.__bgStopped) window.__bgStopped(cmd, false, "stop it from the phone"); } };
  window.TerminusLinks = { want: function () {} };

  /** A gallery URL names the server by whichever address the agent saw; on this page it is this server. */
  function localPath(url) {
    var u;
    try { u = new URL(url, location.origin); } catch (e) { return null; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    var privateServer = u.port === "9009" && /^(127\.|10\.|192\.168\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.|localhost$)/.test(u.hostname);
    if (!(u.host === new URL(location.origin).host || (privateServer && u.pathname.indexOf("/terminus/") === 0))) return null;
    return u.pathname + u.search + u.hash;
  }

  /** Only gallery files load by themselves, so a reply can't make the browser call out to a third party (and
   *  leak data in the URL) just by being shown. */
  function galleryMedia(url) {
    var path = localPath(url);
    return path && path.indexOf("/terminus/") === 0 && /\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|m4a|mp3|wav|ogg|opus|aac)$/i.test(path.split(/[?#]/)[0]) ? path : null;
  }

  function media(root) {
    root.querySelectorAll("img,video,audio,source").forEach(function (el) {
      var src = el.getAttribute("src");
      if (src === null) return;
      var local = galleryMedia(src);
      if (local) { el.setAttribute("src", local); return; }
      if (/^(data:image\/|blob:)/i.test(src)) return;
      var words = document.createElement("span");
      words.textContent = (el.tagName === "IMG" ? "image: " : "media: ") + (el.getAttribute("alt") || src);
      el.replaceWith(words);
    });
    root.querySelectorAll("a[href]").forEach(function (a) {
      var local = /^https?:/i.test(a.getAttribute("href")) && localPath(a.getAttribute("href"));
      if (local) a.setAttribute("href", local);
    });
  }

  function sanitize(root) {
    var drop = root.querySelectorAll("script,iframe,object,embed,meta,link,base,form"), i;
    for (i = 0; i < drop.length; i++) drop[i].remove();
    var all = [root].concat([].slice.call(root.querySelectorAll("*")));
    all.forEach(function (el) {
      [].slice.call(el.attributes).forEach(function (a) {
        var name = a.name.toLowerCase();
        if (name.indexOf("on") === 0) { if (!HANDLER.test(a.value)) el.removeAttribute(a.name); }
        else if ((name === "href" || name === "src" || name === "xlink:href") && BAD_URL.test(a.value)) el.removeAttribute(a.name);
      });
    });
    media(root);
    return root;
  }

  var shown = new Map(); // key -> { src, node }
  var started = false;

  function atBottom() { return window.innerHeight + window.scrollY >= document.body.scrollHeight - 80; }
  function toBottom() { window.scrollTo(0, Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)); }

  /** The page's top-level rows, each with a key that survives a redraw. */
  function rows(body) {
    var out = [], seen = {}, previous = "";
    [].forEach.call(body.children, function (el) {
      if (el.tagName === "SCRIPT") return;
      var kind = el.className.split(" ")[0];
      var key = el.id || kind + ":" + (el.getAttribute("data-idx") || (kind === "daysep" ? el.textContent : previous));
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] > 1) key += "#" + seen[key];
      previous = key;
      out.push({ key: key, el: el, src: el.outerHTML });
    });
    return out;
  }

  /** What the reader opened stays open when a row is redrawn. */
  function keepOpen(from, to) {
    if (from.classList.contains("steps")) to.classList.toggle("open", from.classList.contains("open"));
    var a = from.querySelectorAll(".steps,details"), b = to.querySelectorAll(".steps,details");
    [].forEach.call(a, function (x, i) {
      if (!b[i]) return;
      if (x.tagName === "DETAILS") b[i].open = x.open;
      else if (x.classList.contains("open")) b[i].classList.add("open");
    });
  }

  function patch(body) {
    var next = rows(body), keep = new Map(), previous = null;
    next.forEach(function (row) {
      var old = shown.get(row.key), node;
      if (old && old.src === row.src) node = old.node;
      else {
        node = sanitize(document.importNode(row.el, true));
        if (old) {
          node.style.animation = "none";
          keepOpen(old.node, node);
          if (old.node.isConnected) old.node.replaceWith(node);
        }
      }
      keep.set(row.key, { src: row.src, node: node });
      // A row a page script has moved inside another (background job lines) stays where it was put.
      if (old && node === old.node && node.parentNode !== document.body) return;
      if (node.parentNode && node.parentNode !== document.body) return;
      var want = previous ? previous.nextSibling : document.body.firstChild;
      if (node !== want) document.body.insertBefore(node, want);
      previous = node;
    });
    shown.forEach(function (old, key) {
      var now = keep.get(key);
      if (!now || now.node !== old.node) old.node.remove();
    });
    shown = keep;
  }

  /** MainQueue.refreshSendNowLinks: controls under each message waiting behind the running reply. */
  function queued(waiting) {
    document.querySelectorAll(".row.user.queued-message").forEach(function (r) {
      if (waiting.indexOf(r.getAttribute("data-turn")) >= 0) return;
      r.classList.remove("queued-message");
      var old = r.querySelector(".sendnow-undo"); if (old) old.remove();
    });
    document.querySelectorAll(".sendnow").forEach(function (e) { if (waiting.indexOf(e.getAttribute("data-turn")) < 0) e.remove(); });
    waiting.forEach(function (turn) {
      var r = document.querySelector('.row.user[data-turn="' + CSS.escape(turn) + '"]');
      if (!r) return;
      r.classList.add("queued-message");
      if (!r.querySelector(".sendnow-undo")) {
        var undo = document.createElement("a");
        undo.className = "sendnow-undo"; undo.href = "terminus://discardqueued?turn=" + encodeURIComponent(turn);
        undo.setAttribute("aria-label", "Discard queued message");
        undo.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
        r.appendChild(undo);
      }
      var n = r.nextElementSibling;
      if (n && n.classList.contains("sendnow")) return;
      var d = document.createElement("div"); d.className = "sendnow"; d.setAttribute("data-turn", turn);
      var a = document.createElement("a"); a.href = "terminus://sendnow?turn=" + encodeURIComponent(turn); a.textContent = "Send now";
      d.appendChild(a); r.parentNode.insertBefore(d, r.nextSibling);
    });
  }

  // Whether the reader has scrolled up (the app shows its jump button), and what they have selected.
  var away = false;
  function scrolled() { var now = started && !atBottom(); if (now !== away) { away = now; say({ away: now }); } }
  window.addEventListener("scroll", scrolled, { passive: true });
  var picking = 0;
  document.addEventListener("selectionchange", function () {
    clearTimeout(picking);
    picking = setTimeout(function () { say({ selection: String(window.getSelection() || "").trim().slice(0, 600) }); }, 200);
  });

  // The reply being read aloud (its speaker's data-speech-key): that button shows the phone's stop mark.
  var reading = null;
  var SPEAKER = '<path d="M4 10v4h4l5 4V6l-5 4H4zm12-2a6 6 0 0 1 0 8m2-11a10 10 0 0 1 0 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
  var STOP = '<circle cx="12" cy="12" r="12" fill="currentColor"/><rect x="9.1" y="9.1" width="5.8" height="5.8" rx="1.3" fill="#fff"/>';
  /** ReplyVoice.showReading, for the page here. */
  function paintReading() {
    document.querySelectorAll(".reply-actions [data-speech-key]").forEach(function (a) {
      var on = reading !== null && a.getAttribute("data-speech-key") === reading;
      if (on === a.classList.contains("is-reading")) return;
      a.classList.toggle("is-reading", on);
      a.setAttribute("aria-label", on ? "Stop reading" : "Read reply aloud");
      a.title = on ? "Stop reading" : "Read reply aloud";
      var svg = a.querySelector("svg");
      if (svg) svg.innerHTML = on ? STOP : SPEAKER;
    });
  }

  window.__web = {
    reading: function (key) { reading = key; paintReading(); },
    toBottom: toBottom,
    rules: { galleryMedia: galleryMedia, handler: HANDLER, badUrl: BAD_URL },
    /** `hold`: older rows were put above, so the reader stays on what they were looking at. */
    /** A sent message, drawn here at once in the shape of the renderer's own row; the next draw replaces it. */
    echo: function (turn, text) {
      if (!started || document.querySelector('.row.user[data-turn="' + CSS.escape(turn) + '"]')) return;
      var row = document.createElement("div");
      row.className = "row user web-echo"; row.setAttribute("data-turn", turn);
      var body = document.createElement("div"); body.className = "ubody";
      text.split(/\n{2,}/).forEach(function (part) {
        var p = document.createElement("p"); p.style.margin = "4px 0"; p.style.whiteSpace = "pre-wrap"; p.textContent = part; body.appendChild(p);
      });
      row.appendChild(body);
      var live = document.getElementById("livebox");
      document.body.insertBefore(row, live && live.parentNode === document.body ? live : null);
      toBottom();
    },
    show: function (html, waiting, hold) {
      document.querySelectorAll(".web-echo").forEach(function (e) { e.remove(); });
      var page = new DOMParser().parseFromString(html, "text/html");
      var keeping = started && !!hold;
      var follow = !keeping && (!started || atBottom());
      var root = document.scrollingElement || document.documentElement;
      var fromEnd = root.scrollHeight - window.scrollY;
      // Every row's place has changed, so all are drawn anew rather than matched to their old numbers.
      if (keeping) { shown.forEach(function (old) { old.node.remove(); }); shown = new Map(); }
      if (!started) {
        page.head.querySelectorAll("style").forEach(function (s) { document.head.appendChild(document.importNode(s, true)); });
        // The phone's sans-serif is Roboto; name it so a desktop browser draws the same letters.
        var font = document.createElement("style");
        font.textContent = [["Regular", 400, "normal"], ["Italic", 400, "italic"], ["Medium", 500, "normal"], ["Bold", 700, "normal"], ["BoldItalic", 700, "italic"]]
          .map(function (f) { return '@font-face{font-family:"Phone Roboto";src:url("/assets/fonts/Roboto-' + f[0] + '.ttf");font-weight:' + f[1] + ';font-style:' + f[2] + ';font-display:swap}'; })
          .join("") + 'body{font-family:"Phone Roboto",Roboto,sans-serif}';
        document.head.appendChild(font);
      }
      patch(page.body);
      if (!started) {
        started = true;
        // The page's own scripts (cards, copy buttons, job lines), run once; they watch for later rows.
        page.body.querySelectorAll(":scope > script").forEach(function (s) {
          var run = document.createElement("script"); run.textContent = s.textContent; document.body.appendChild(run);
        });
        // The app copies code through a link; here the browser can do it.
        window.__copyCode = copy;
      }
      queued(waiting || []);
      paintReading();
      var live = document.getElementById("prog"); if (live) live.scrollTop = live.scrollHeight;
      if (follow) toBottom();
      if (keeping) window.scrollTo(0, root.scrollHeight - fromEnd);
      scrolled();
    },
    liveWorkers: function () {
      return [].map.call(document.querySelectorAll(".wkcard.wk-live"), function (c) { return c.getAttribute("data-id"); });
    }
  };

  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a || e.defaultPrevented) return;
    var href = a.getAttribute("href");
    if (href.charAt(0) === "#" || a.closest(".leaflet-control-zoom")) return;
    e.preventDefault();
    if (href.indexOf("terminus://reply") === 0 && /[?&]do=copy\b/.test(href)) {
      var row = a.closest(".reply-actions").previousElementSibling;
      if (row && window.__rowCopyText) copy(window.__rowCopyText(row));
      a.style.opacity = ".3"; setTimeout(function () { a.style.opacity = ""; }, 600);
    } else if (href.indexOf("terminus://") === 0) {
      var actions = a.closest(".reply-actions"), reply = actions && actions.previousElementSibling;
      var speaker = actions && actions.querySelector("[data-speech-key]");
      say({ terminus: href, text: reply && window.__rowCopyText ? window.__rowCopyText(reply) : "", key: speaker ? speaker.getAttribute("data-speech-key") : "" });
    } else if (/^(https?:|mailto:|tel:|\/)/i.test(href)) {
      window.open(a.href, "_blank", "noopener,noreferrer");
    }
  });
})();
