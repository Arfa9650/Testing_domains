/* Testing store: terminal effects. Visual only; the shop and tracking logic lives in site.js.
 * - code rain canvas behind the page, CRT scanlines and flicker
 * - a boot screen once per browser session (any key or click skips it)
 * - window title bars on every panel, panels that scan in
 * - headings that decode from noise and glitch now and then
 * Everything heavy is off under prefers-reduced-motion.
 */
(function () {
  "use strict";
  var REDUCE = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEF<>/{}[]$#*+=";
  var NOISE = "!<>-_\\/[]{}=+*^?#01ABCDEF$%";

  function rnd(n) { return Math.floor(Math.random() * n); }

  // ---------- code rain ----------
  function rain() {
    var c = document.createElement("canvas");
    c.id = "fx-rain";
    c.setAttribute("aria-hidden", "true");
    document.body.insertBefore(c, document.body.firstChild);
    var ctx = c.getContext("2d"), size = 16, cols = [], last = 0;
    function resize() {
      c.width = innerWidth; c.height = innerHeight;
      cols = Array.from({ length: Math.ceil(c.width / size) }, function () { return rnd(c.height / size) * -1; });
    }
    function frame(t) {
      requestAnimationFrame(frame);
      if (document.hidden || t - last < 90) return;
      last = t;
      ctx.fillStyle = "rgba(3, 7, 4, 0.12)";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.font = size + "px ui-monospace, Menlo, monospace";
      for (var i = 0; i < cols.length; i++) {
        var y = cols[i] * size;
        ctx.fillStyle = Math.random() < 0.03 ? "#b8eccb" : "#3fae69";
        ctx.fillText(GLYPHS[rnd(GLYPHS.length)], i * size, y);
        cols[i] = y > c.height && Math.random() > 0.975 ? 0 : cols[i] + 1;
      }
    }
    resize();
    addEventListener("resize", resize);
    requestAnimationFrame(frame);
  }

  // ---------- panels ----------
  var panelCount = 0;
  function label(section) {
    var h = section.querySelector("h1, h2");
    var text = h ? (h.dataset.text || h.textContent) : section.id || "session";
    return text.replace(/█/g, "").trim().toLowerCase().replace(/\s+/g, "_").slice(0, 40);
  }
  function decorate(section, animate) {
    if (section.dataset.fx) return;
    section.dataset.fx = "1";
    var bar = document.createElement("div");
    bar.className = "term-bar";
    bar.setAttribute("aria-hidden", "true");
    bar.innerHTML = '<span class="dots">●●●</span><span class="t"></span><span class="pid"></span>';
    bar.querySelector(".t").textContent = "root@testing-store: ~" + location.pathname.replace(/\.html$/, "") + " — " + label(section);
    bar.querySelector(".pid").textContent = "pid " + (1000 + rnd(8999)) + " · tty" + (panelCount++ % 4);
    section.insertBefore(bar, section.firstChild);
    if (animate && !REDUCE) {
      section.style.animationDelay = Math.min(panelCount, 8) * 70 + "ms";
      section.classList.add("fx-in");
    }
  }
  function decorateAll(root, animate) {
    (root || document).querySelectorAll("main section, #inbox > section").forEach(function (s) { decorate(s, animate); });
  }

  // ---------- headings ----------
  function decode(el, finalText, ms) {
    if (REDUCE) { el.textContent = finalText; return; }
    var start = performance.now();
    (function step(now) {
      var p = Math.min(1, (now - start) / ms), out = "";
      for (var i = 0; i < finalText.length; i++) {
        var ch = finalText[i];
        out += ch === " " || i < p * finalText.length ? ch : NOISE[rnd(NOISE.length)];
      }
      el.textContent = out;
      if (p < 1) requestAnimationFrame(step);
    })(start);
  }
  function headings() {
    document.querySelectorAll("main h1").forEach(function (h) {
      if (h.dataset.text) return;
      var text = h.textContent.trim();
      h.dataset.text = text;
      h.classList.add("glitch");
      h.innerHTML = '<span class="txt"></span><span class="cursor" aria-hidden="true">█</span>';
      h.setAttribute("aria-label", text);
      decode(h.querySelector(".txt"), text, 450);
    });
  }
  function glitchLoop() {
    if (REDUCE) return;
    setInterval(function () {
      var all = document.querySelectorAll("h1.glitch");
      if (!all.length || document.hidden) return;
      var h = all[rnd(all.length)];
      h.classList.add("is-glitching");
      setTimeout(function () { h.classList.remove("is-glitching"); }, 300);
    }, 14000);
  }

  // ---------- boot screen ----------
  function boot(done) {
    var cart = {};
    try { cart = JSON.parse(localStorage.getItem("site:cart")) || {}; } catch (e) { /* none */ }
    var items = cart.items ? Object.keys(cart.items).reduce(function (n, k) { return n + cart.items[k]; }, 0) : 0;
    var perm = window.Notification ? Notification.permission : "unsupported";
    var lines = [
      "PUSHPINE//TEST-RIG  build " + new Date().toISOString().slice(0, 10) + "   tty0",
      "",
      "[ OK ] mounting /shop ......................... 4 products",
      "[ OK ] cart buffer ............................ " + (cart.id || "empty") + " (" + items + " items)",
      "[ OK ] event bus .............................. track() x6 types",
      "[ .. ] uplink cdn.staging.pushpine.com ........ @uplink",
      "[ OK ] notification permission ................ " + perm,
      "[ OK ] inbox decoder .......................... pushpine-shown-v1",
      "",
      "> access granted. welcome back, operator_"
    ];
    var box = document.createElement("div");
    box.className = "fx-boot";
    box.setAttribute("role", "presentation");
    box.innerHTML = '<div class="out"></div><div class="skip">press any key to skip</div>';
    document.body.appendChild(box);
    var out = box.querySelector(".out"), li = 0, ci = 0, finished = false, timer;

    function uplink() { return window.pushpine ? "ONLINE" : "PENDING"; }
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      removeEventListener("keydown", finish);
      box.classList.add("off");
      setTimeout(function () { box.remove(); done(); }, 450);
    }
    function tick() {
      if (li >= lines.length) { timer = setTimeout(finish, 450); return; }
      var line = lines[li].replace("@uplink", uplink());
      if (li === 5 && ci === 0) line = line.replace("[ .. ]", window.pushpine ? "[ OK ]" : "[WAIT]");
      ci += 3;
      var shown = lines.slice(0, li).map(function (l, i) {
        var x = l.replace("@uplink", uplink());
        return i === 5 ? x.replace("[ .. ]", window.pushpine ? "[ OK ]" : "[WAIT]") : x;
      });
      shown.push(line.slice(0, ci) + "█");
      out.textContent = shown.join("\n");
      if (ci >= line.length) { li++; ci = 0; timer = setTimeout(tick, li === 5 ? 260 : 70); }
      else timer = setTimeout(tick, 8);
    }
    box.addEventListener("click", finish);
    addEventListener("keydown", finish);
    tick();
  }

  // ---------- boot order ----------
  function start() {
    var crt = document.createElement("div");
    crt.className = "fx-crt";
    crt.setAttribute("aria-hidden", "true");
    document.body.appendChild(crt);
    if (!REDUCE) rain();
    decorateAll(document, true);
    headings();
    glitchLoop();
    // Panels added later (inbox refresh, landing banner) get a title bar too, without the scan-in.
    new MutationObserver(function (records) {
      var added = records.some(function (r) {
        return Array.prototype.some.call(r.addedNodes, function (n) { return n.nodeType === 1 && /^(SECTION|H1|DIV)$/.test(n.nodeName) && !n.classList.contains("term-bar"); });
      });
      if (added) { decorateAll(document, false); headings(); }
    }).observe(document.querySelector("main") || document.body, { childList: true, subtree: true });

    var fromPush = /[?&]ss_(source|campaign|session)=/.test(location.search);
    var booted = false;
    try { booted = sessionStorage.getItem("fx:booted") === "1"; sessionStorage.setItem("fx:booted", "1"); } catch (e) { booted = true; }
    if (REDUCE || booted || fromPush) return;
    boot(function () {
      document.body.classList.add("fx-power-on");
      setTimeout(function () { document.body.classList.remove("fx-power-on"); }, 600);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
