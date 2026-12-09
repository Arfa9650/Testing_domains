/* Testing store: shared script for every page.
 *
 * - Fires Pushpine track() events from real shop actions (view, add, cart, checkout, order).
 * - Logs every call and its result (Simulator page shows the log).
 * - Reads the notifications this browser has received from the Pushpine worker's
 *   "pushpine-shown-v1" cache (Inbox page) and checks each one: is the product
 *   name / price / image / link the real value we sent, or a fallback?
 */
(function () {
  "use strict";

  var ORIGIN = location.origin;
  var CURRENCY = "EUR";
  var CATALOG = [
    { id: "42", title: "Pine Ceramic Mug", price: "9.50", blurb: "Stoneware mug, 350 ml, glazed in burnt orange." },
    { id: "17", title: "Canvas Tote Bag", price: "19.00", blurb: "Heavy cotton canvas tote with an inside pocket." },
    { id: "58", title: "Linen Notebook", price: "12.40", blurb: "A5 dotted notebook with a linen cover, 160 pages." },
    { id: "73", title: "Desk Plant (Small)", price: "24.90", blurb: "Easy-care pothos in a 12 cm ceramic pot." }
  ];
  var SHOWN_CACHE = "pushpine-shown-v1";
  var SHOWN_TITLE_PREFIX = "/__pushpine_shown__/title/";

  // ---------- helpers ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(n) { return (Math.round(Number(n) * 100) / 100).toFixed(2); }
  function euro(n) { return "€" + money(n); }
  function rand() { return Math.random().toString(36).slice(2, 7); }
  function product(id) { for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === String(id)) return CATALOG[i]; return null; }
  function productUrl(p) { return ORIGIN + "/products/" + p.id + ".html"; }
  function imageUrl(p) { return ORIGIN + "/img/" + p.id + ".png"; }
  function load(key, fallback) { try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function time(ts) { return new Date(ts).toLocaleTimeString(); }

  // ---------- Pushpine ----------
  function api() { return window.pushpine && typeof window.pushpine.track === "function" ? window.pushpine : null; }
  function whenReady(ms) {
    return new Promise(function (resolve) {
      var start = Date.now();
      (function poll() {
        if (api()) return resolve(api());
        if (Date.now() - start > ms) return resolve(null);
        setTimeout(poll, 200);
      })();
    });
  }

  var LOG_KEY = "site:log";
  var TRACK_WAIT_MS = 8000;
  function addLog(entry) {
    var list = load(LOG_KEY, []);
    list.unshift(entry);
    save(LOG_KEY, list.slice(0, 200));
    if (typeof onLog === "function") onLog();
  }
  var onLog = null;

  function track(type, payload) {
    return whenReady(10000).then(function (p) {
      var entry = { at: Date.now(), type: type, payload: payload, page: location.pathname };
      if (!p) { entry.result = "not loaded"; addLog(entry); toast("track(" + type + ") skipped: Pushpine not loaded", true); return false; }
      var settled = false;
      var answer = Promise.resolve(p.track(type, payload)).then(function (ok) {
        entry.result = (settled ? "late answer: " : "") + (ok ? "accepted" : "false");
        addLog(Object.assign({}, entry, { at: Date.now() }));
        toast("track(" + type + ") → " + entry.result + (ok ? "" : " (not subscribed / no consent?)"), !ok);
        return ok;
      }, function (err) {
        entry.result = "error: " + (err && err.message || err);
        addLog(entry); toast("track(" + type + ") threw", true);
        return false;
      });
      var timeout = new Promise(function (resolve) {
        setTimeout(function () {
          if (entry.result) return resolve(false);
          settled = true;
          addLog(Object.assign({}, entry, { result: "no answer after " + TRACK_WAIT_MS / 1000 + " s (still waiting)" }));
          toast("track(" + type + ") has not answered after " + TRACK_WAIT_MS / 1000 + " s", true);
          resolve(false);
        }, TRACK_WAIT_MS);
      });
      return Promise.race([answer, timeout]);
    });
  }

  function toast(text, bad) {
    var box = $(".toast-box");
    if (!box) { box = document.createElement("div"); box.className = "toast-box"; document.body.appendChild(box); }
    var t = document.createElement("div");
    t.className = "toast" + (bad ? " bad" : "");
    t.textContent = text;
    box.appendChild(t);
    setTimeout(function () { t.remove(); }, 4000);
  }

  // ---------- payloads ----------
  function productPayload(p) {
    return { productId: p.id, title: p.title, price: p.price, currency: CURRENCY, url: productUrl(p), imageUrl: imageUrl(p) };
  }
  // lines: [{ p, qty }]
  function cartRecoveryUrl(cartId, lines) {
    var items = lines.map(function (l) { return l.p.id + ":" + l.qty; }).join(",");
    return ORIGIN + "/cart.html?cart=" + encodeURIComponent(cartId) + "&items=" + encodeURIComponent(items);
  }
  function cartTotals(lines) {
    var value = 0, count = 0;
    lines.forEach(function (l) { value += Number(l.p.price) * l.qty; count += l.qty; });
    return { value: money(value), itemCount: count };
  }
  // Cart-level events carry the top item too: Pushpine's basket automation keeps its title and price
  // ({{product_name}}, {{product_price}}), and flows map title, price, url, imageUrl and productId to
  // event.product_*. The push's link still comes from recoveryUrl.
  function cartPayload(cartId, lines) {
    var t = cartTotals(lines);
    var out = { cartId: cartId, value: t.value, currency: CURRENCY, itemCount: t.itemCount, recoveryUrl: cartRecoveryUrl(cartId, lines) };
    if (lines[0]) {
      var p = lines[0].p;
      out.productId = p.id; out.title = p.title; out.price = p.price; out.url = productUrl(p); out.imageUrl = imageUrl(p);
    }
    return out;
  }
  function purchasePayload(orderId, cartId, lines) {
    var t = cartTotals(lines);
    return { orderId: orderId, cartId: cartId, value: t.value, currency: CURRENCY, itemCount: t.itemCount };
  }

  // ---------- cart ----------
  var CART_KEY = "site:cart";
  function getCart() {
    var c = load(CART_KEY, null);
    if (!c || !c.id || typeof c.items !== "object") { c = { id: "c-" + rand(), items: {} }; save(CART_KEY, c); }
    return c;
  }
  function setCart(c) { save(CART_KEY, c); renderHeader(); }
  function cartLines(c) {
    return Object.keys(c.items).filter(function (id) { return c.items[id] > 0 && product(id); })
      .map(function (id) { return { p: product(id), qty: c.items[id] }; });
  }
  function changeQty(id, delta) {
    var c = getCart(), p = product(id);
    var before = c.items[id] || 0, after = Math.max(0, before + delta);
    if (after === before) return Promise.resolve();
    if (after) c.items[id] = after; else delete c.items[id];
    setCart(c);
    var item = productPayload(p);
    item.cartId = c.id;
    item.quantity = Math.abs(after - before);
    var first = track(after > before ? "add_to_cart" : "remove_from_cart", item);
    var second = track("cart_updated", cartPayload(c.id, cartLines(c)));
    return Promise.all([first, second]);
  }

  // ---------- header / footer ----------
  function renderHeader() {
    var page = document.body.dataset.page || "";
    var count = cartTotals(cartLines(getCart())).itemCount;
    var links = [
      ["/", "shop", "home"], ["/cart.html", "cart[" + count + "]", "cart"], ["/inbox.html", "inbox", "inbox"],
      ["/shop.html", "simulator", "sim"], ["/page-one.html", "page_one", "p1"], ["/page-two.html", "page_two", "p2"]
    ];
    var html = '<div class="inner"><a class="logo" href="/" aria-label="Testing store home"><span class="user">root@testing-store</span>:<span class="path">~' +
      esc(location.pathname.replace(/\.html$/, "").replace(/^\/$/, "")) + '</span>$</a><nav aria-label="Site">' +
      links.map(function (l) { return '<a href="' + l[0] + '"' + (l[2] === page ? ' aria-current="page"' : "") + ">" + esc(l[1]) + "</a>"; }).join("") +
      '</nav><span class="pill" id="push-pill">push: loading…</span></div>';
    var h = $(".site-header");
    if (!h) { h = document.createElement("header"); h.className = "site-header"; document.body.insertBefore(h, document.body.firstChild); }
    h.innerHTML = html;
    updatePill();
  }
  function updatePill() {
    var pill = $("#push-pill"); if (!pill) return;
    var perm = window.Notification ? Notification.permission : "unsupported";
    pill.textContent = "uplink:" + (api() ? "online" : "sync…") + " · notify:" + perm;
    pill.className = "pill " + (api() && perm === "granted" ? "ok" : perm === "denied" ? "bad" : "muted");
  }
  function renderFooter() {
    var f = document.createElement("footer");
    f.className = "site-footer";
    f.innerHTML = "test rig for pushpine staging + sleeknote. every track() call is logged in <a href=\"/shop.html\">./simulator</a>.";
    document.body.appendChild(f);
  }

  // ---------- notification analysis ----------
  function priceCandidates() {
    var set = {};
    CATALOG.forEach(function (p) { set[p.price] = 1; });
    load(LOG_KEY, []).forEach(function (e) {
      var pl = e.payload || {};
      ["price", "value"].forEach(function (k) { if (pl[k] != null && Number(pl[k]) > 0) set[money(pl[k])] = 1; });
    });
    return Object.keys(set);
  }
  function ourProductFromImage(u) {
    try { var url = new URL(u); var m = /^\/img\/(\d+)\.png$/.exec(url.pathname); return url.origin === ORIGIN && m ? product(m[1]) : null; } catch (e) { return null; }
  }
  function classifyLink(u) {
    if (typeof u !== "string" || !u.trim()) return { kind: "missing", s: "fallback", text: "no link: the worker opens the site home" };
    var url;
    try { url = new URL(u, ORIGIN); } catch (e) { return { kind: "other", s: "fallback", text: u }; }
    if (url.origin !== ORIGIN) return { kind: "other", s: "fallback", text: "other site: " + u };
    var m = /^\/products\/(\d+)\.html$/.exec(url.pathname);
    if (m) { var p = product(m[1]); return { kind: "product", s: "actual", text: "product page" + (p ? ": " + p.title : " #" + m[1]) }; }
    if (url.pathname === "/cart.html") {
      var cart = url.searchParams.get("cart"), items = url.searchParams.get("items");
      return { kind: "cart", s: items ? "actual" : "fallback", text: "cart page" + (cart ? " (" + cart + (items ? ", items " + items : ", no items: the cart can't be restored") + ")" : "") };
    }
    if (url.pathname === "/" || url.pathname === "/index.html") return { kind: "home", s: "fallback", text: "site home (fallback)" };
    return { kind: "other", s: "fallback", text: url.pathname };
  }
  // The worker opens push.data.url (its pushLink); a top-level url is read too, in case the payload moves it.
  function linkOf(payload) { return (payload.data && typeof payload.data === "object" && payload.data.url) || payload.url; }
  var PLACEHOLDER = /\{\{[^}]*\}\}|\{%[^%]*%\}|\[\[[^\]]*\]\]|%[A-Za-z_.]+%|\$\{[^}]*\}|\bundefined\b|\bnull\b|\bNaN\b/;

  // Pushpine's automation templates' own copy (push-builder templates.ts): a push that still says this has no tags.
  var TEMPLATE_COPY = {
    "You left something in your cart": "Abandoned cart", "Still thinking it over?": "Abandoned browsing",
    "A price just dropped": "Price drop", "It's back in stock": "Back in stock"
  };
  var TAG_FALLBACK_TEXT = /\byour item\b/i; // {{product_name | your item}}

  function analyze(payload) {
    payload = payload || {};
    var text = [payload.title, payload.body].filter(function (s) { return typeof s === "string"; }).join("\n");
    var checks = [];

    var template = TEMPLATE_COPY[payload.title];
    if (template) checks.push(["Content", "fallback", "the " + template + " template's built-in text, with no tags in it; add {{product_name}} and the other tags to the push to test them"]);

    var names = CATALOG.filter(function (p) { return text.indexOf(p.title) >= 0; }).map(function (p) { return p.title; });
    checks.push(["Product name", names.length ? "actual" : "fallback", names.length ? names.join(", ") :
      TAG_FALLBACK_TEXT.test(text) ? "the tag's fallback text (“your item”): the product name was missing" : "no product name in title/body"]);

    var prices = priceCandidates().filter(function (v) { return text.indexOf(v) >= 0 || text.indexOf(v.replace(".", ",")) >= 0; });
    checks.push(["Price / value", prices.length ? "actual" : "fallback", prices.length ? prices.join(", ") : "no price or cart value we sent appears in title/body"]);

    var imgP = payload.image ? ourProductFromImage(payload.image) : null;
    var iconP = payload.icon ? ourProductFromImage(payload.icon) : null;
    if (imgP) checks.push(["Image", "actual", "product image: " + imgP.title]);
    else if (payload.image && /\/template-images\//.test(payload.image)) checks.push(["Image", "fallback", "the template's built-in picture, not {{product_image}}: " + payload.image]);
    else if (payload.image) checks.push(["Image", "fallback", "not a product image (the tag's fallback is the site logo): " + payload.image]);
    else if (iconP) checks.push(["Image", "actual", "no large image; icon is the product image: " + iconP.title]);
    else checks.push(["Image", "missing", "no image" + (payload.icon ? " (icon: " + payload.icon + ")" : "")]);

    var link = classifyLink(linkOf(payload));
    checks.push(["Link", link.s, link.text]);
    (Array.isArray(payload.actions) ? payload.actions : []).forEach(function (a) {
      if (a && a.url) { var al = classifyLink(a.url); checks.push(["Button “" + (a.title || a.action) + "”", al.s, al.text]); }
    });

    var hit = PLACEHOLDER.exec(text + "\n" + (linkOf(payload) || ""));
    checks.push(["Template tags", hit ? "bad" : "actual", hit ? "unrendered or empty tag: " + hit[0] : "none left unrendered"]);
    return { checks: checks, linkKind: link.kind };
  }

  function caseGuess(kind) {
    if (kind === "cart") return "Case 1 (abandoned cart): links to the cart ✓";
    if (kind === "product") return "Case 2 (browse abandonment): links to the product page ✓";
    return "Links to neither the cart nor a product page";
  }

  function noteHtml(entry, extraTitle) {
    var pl = entry.payload || {};
    var a = analyze(pl);
    var cls = { actual: "ok", fallback: "warn", missing: "bad", bad: "bad" };
    var rows = a.checks.map(function (c) {
      return '<span class="k">' + esc(c[0]) + '</span><b class="' + cls[c[1]] + '">' + esc(c[1]) + "</b><span>" + esc(c[2]) + "</span>";
    }).join("");
    var img = pl.image || pl.icon;
    return '<div class="note">' +
      (img ? '<img class="preview" alt="" src="' + esc(img) + '">' : '<div class="muted">no image</div>') +
      "<div>" + (extraTitle ? '<p class="muted">' + esc(extraTitle) + "</p>" : "") +
      "<b>" + esc(entry.title || pl.title || "(no title)") + "</b><p>" + esc(pl.body || "") + "</p>" +
      '<p class="muted">' + esc(caseGuess(a.linkKind)) + "</p>" +
      '<div class="checks">' + rows + "</div>" +
      "<details><summary>Raw payload</summary><pre>" + esc(JSON.stringify(pl, null, 2)) + "</pre></details>" +
      "</div></div>";
  }

  function readShown() {
    if (!window.caches) return Promise.resolve([]);
    return caches.has(SHOWN_CACHE).then(function (has) {
      if (!has) return [];
      return caches.open(SHOWN_CACHE).then(function (cache) {
        return cache.keys().then(function (reqs) {
          return Promise.all(reqs.filter(function (r) { return new URL(r.url).pathname.indexOf(SHOWN_TITLE_PREFIX) === 0; })
            .map(function (r) { return cache.match(r).then(function (res) { return res ? res.json() : null; }).catch(function () { return null; }); }));
        });
      });
    }).then(function (list) {
      return list.filter(Boolean).sort(function (a, b) { return b.shownAt - a.shownAt; });
    }).catch(function () { return []; });
  }

  // A click on a notification: the worker posts { type, url, data: payload } to every open page of the site.
  var CLICK_KEY = "site:lastClick";
  function listenForClicks() {
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.addEventListener("message", function (e) {
      var m = e.data;
      if (!m || (m.type !== "NOTIFICATION_CLICK" && m.type !== "NOTIFICATION_ACTION") || !m.data) return;
      // m.data is the whole push payload (title, body, image, icon, actions, data: { url }, campaignId).
      var click = { at: Date.now(), url: m.url, action: m.action || null, payload: m.data };
      save(CLICK_KEY, click);
      showLandingBanner();
    });
    if (navigator.serviceWorker.startMessages) navigator.serviceWorker.startMessages();
  }
  function fromPush() { return /[?&]ss_(source|campaign|session)=/.test(location.search); }
  function showLandingBanner() {
    var click = load(CLICK_KEY, null);
    var fresh = click && Date.now() - click.at < 60000;
    if (!fromPush() && !fresh) return;
    var main = $("main"); if (!main) return;
    var box = $("#landing-banner");
    if (!box) { box = document.createElement("section"); box.id = "landing-banner"; box.className = "banner"; main.insertBefore(box, main.firstChild); }
    var landed = classifyLink(location.href);
    var head = "<h2>Opened from a push notification</h2><p>Landed on: <b>" + esc(landed.text) + "</b></p>";
    box.innerHTML = head + (fresh ? noteHtml({ payload: click.payload }, "The notification that was clicked:") :
      '<p class="muted">Waiting for the clicked notification\'s payload from the worker… (see the <a href="/inbox.html">Inbox</a>)</p>');
  }

  // ---------- pages ----------
  function card(p) {
    return '<a class="card" href="/products/' + p.id + '.html"><img src="/img/' + p.id + '.png" alt=""><div class="body"><b>' +
      esc(p.title) + '</b><span class="muted">' + euro(p.price) + "</span></div></a>";
  }

  var pages = {
    home: function () {
      $("#catalog").innerHTML = CATALOG.map(card).join("");
    },

    product: function () {
      var p = product(document.body.dataset.product);
      if (!p) return;
      track("product_viewed", productPayload(p));
      $("#add").addEventListener("click", function () {
        var qty = Math.max(1, parseInt($("#qty").value, 10) || 1);
        changeQty(p.id, qty);
        $("#added").innerHTML = 'Added. <a href="/cart.html">View cart</a>';
      });
    },

    cart: function () {
      var params = new URLSearchParams(location.search);
      var restoreKey = "site:restored:" + params.get("cart") + ":" + params.get("items");
      if (params.get("cart") && !sessionStorage.getItem(restoreKey)) {
        sessionStorage.setItem(restoreKey, "1");
        var restored = { id: params.get("cart"), items: {} };
        (params.get("items") || "").split(",").forEach(function (pair) {
          var bits = pair.split(":"), q = parseInt(bits[1], 10);
          if (product(bits[0]) && q > 0) restored.items[bits[0]] = q;
        });
        setCart(restored);
        $("#restored").hidden = false;
        $("#restored").textContent = "Cart " + restored.id + " restored from the link (" + (params.get("items") || "no items") + ").";
      }
      function draw() {
        var c = getCart(), lines = cartLines(c), t = cartTotals(lines);
        $("#cart-id").textContent = c.id;
        $("#cart-body").innerHTML = lines.length ? lines.map(function (l) {
          return '<tr><td><img src="/img/' + l.p.id + '.png" alt=""></td><td><a href="/products/' + l.p.id + '.html">' + esc(l.p.title) + "</a><br><span class=\"muted\">" + euro(l.p.price) + '</span></td>' +
            '<td><span class="qty"><button data-id="' + l.p.id + '" data-d="-1" aria-label="One less">−</button>' + l.qty +
            '<button data-id="' + l.p.id + '" data-d="1" aria-label="One more">+</button></span></td><td>' + euro(Number(l.p.price) * l.qty) + "</td></tr>";
        }).join("") : '<tr><td colspan="4" class="muted">The cart is empty. <a href="/">Shop</a></td></tr>';
        $("#cart-total").textContent = euro(t.value) + " · " + t.itemCount + " item(s)";
        $("#start").disabled = !lines.length;
      }
      $("#cart-body").addEventListener("click", function (e) {
        var b = e.target.closest("button[data-id]"); if (!b) return;
        changeQty(b.dataset.id, Number(b.dataset.d)); draw();
      });
      $("#new-cart").addEventListener("click", function () {
        var c = getCart();
        setCart({ id: "c-" + rand(), items: c.items });
        toast("New cartId " + getCart().id + " (same items). Change the cart to send cart_updated for it.");
        draw();
      });
      $("#start").addEventListener("click", function () {
        var c = getCart(), pl = cartPayload(c.id, cartLines(c));
        pl.checkoutId = "co-" + c.id;
        track("checkout_started", pl);
        $("#review").hidden = false;
        $("#review-total").textContent = euro(pl.value);
      });
      $("#place").addEventListener("click", function () {
        var c = getCart(), lines = cartLines(c);
        var order = { orderId: String(1000 + Math.floor(Math.random() * 9000)), cartId: c.id, lines: lines.map(function (l) { return { id: l.p.id, qty: l.qty }; }) };
        save("site:lastOrder", order);
        setCart({ id: "c-" + rand(), items: {} });
        location.href = "/thank-you.html?order=" + order.orderId;
      });
      draw();
    },

    thanks: function () {
      var order = load("site:lastOrder", null);
      var id = new URLSearchParams(location.search).get("order");
      if (!order || order.orderId !== id) { $("#order").textContent = "No order " + (id || "") + " in this browser."; return; }
      var lines = order.lines.map(function (l) { return { p: product(l.id), qty: l.qty }; }).filter(function (l) { return l.p; });
      var pl = purchasePayload(order.orderId, order.cartId, lines);
      $("#order").textContent = "Order " + order.orderId + " · " + euro(pl.value) + " · " + pl.itemCount + " item(s) · cart " + order.cartId;
      var sent = load("site:purchased", []);
      if (sent.indexOf(order.orderId) < 0) { track("purchase", pl); save("site:purchased", sent.concat(order.orderId).slice(-50)); }
      else $("#order").textContent += " (purchase already sent on an earlier visit)";
      $("#again").addEventListener("click", function () { track("purchase", pl); });
    },

    sim: function () {
      var sel = $("#productId");
      sel.innerHTML = CATALOG.map(function (p) { return '<option value="' + p.id + '">' + p.id + " · " + esc(p.title) + " (" + euro(p.price) + ")</option>"; }).join("");
      function v(id) { return $("#" + id).value.trim(); }
      function simLines() { return [{ p: product(v("productId")), qty: 2 }]; }
      var build = {
        product_viewed: function () { return productPayload(product(v("productId"))); },
        add_to_cart: function () { var pl = productPayload(product(v("productId"))); pl.quantity = 2; pl.cartId = v("cartId"); return pl; },
        cart_updated: function () { return cartPayload(v("cartId"), simLines()); },
        checkout_started: function () { var pl = cartPayload(v("cartId"), simLines()); pl.checkoutId = "co-" + v("cartId"); return pl; },
        purchase: function () { return purchasePayload(v("orderId"), v("cartId"), simLines()); }
      };
      // The six calls exactly as first written, with their literal values (shop.example links, no names or images).
      var LITERAL = [
        ["cart_updated", { cartId: "c-1", value: "19.00", currency: "EUR", itemCount: 2, recoveryUrl: "https://shop.example/cart" }],
        ["checkout_started", { cartId: "c-1", value: "19.00", currency: "EUR" }],
        ["purchase", { orderId: "1042", value: "59.90", currency: "EUR" }],
        ["product_viewed", { productId: "42", url: "https://shop.example/products/42" }],
        ["add_to_cart", { productId: "42", quantity: 1, price: "9.50", currency: "EUR" }],
        ["purchase", { orderId: "1042", value: "59.90", currency: "EUR" }]
      ];
      var flows = {
        browse: ["product_viewed"],
        abandon: ["product_viewed", "add_to_cart", "cart_updated"],
        abandonCheckout: ["product_viewed", "add_to_cart", "cart_updated", "checkout_started"],
        full: ["product_viewed", "add_to_cart", "cart_updated", "checkout_started", "purchase"]
      };
      function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
      async function runFlow(name) {
        if ($("#freshIds").checked) { $("#cartId").value = "c-" + rand(); $("#orderId").value = String(1000 + Math.floor(Math.random() * 9000)); }
        var steps = name === "literal" ? LITERAL : flows[name].map(function (t) { return [t, build[t]()]; });
        for (var i = 0; i < steps.length; i++) { await track(steps[i][0], steps[i][1]); await wait(400); }
      }
      function call(fn, label) {
        var p = api(); if (!p) return toast("Pushpine is not loaded", true);
        Promise.resolve(fn(p)).then(function (r) { addLog({ at: Date.now(), type: label, result: String(r === undefined ? "done" : r), page: location.pathname }); updatePill(); });
      }
      var actions = {
        optIn: function () { call(function (p) { return p.optIn(); }, "optIn()"); },
        consentOn: function () { call(function (p) { return p.consent(true); }, "consent(true)"); },
        consentOff: function () { call(function (p) { return p.consent(false); }, "consent(false)"); },
        debugOn: function () { call(function (p) { return p.setDebug(true); }, "setDebug(true)"); },
        debugOff: function () { call(function (p) { return p.setDebug(false); }, "setDebug(false)"); },
        clear: function () { save(LOG_KEY, []); drawLog(); }
      };
      document.addEventListener("click", function (e) {
        var b = e.target.closest("button"); if (!b) return;
        if (b.dataset.ev) track(b.dataset.ev, build[b.dataset.ev]());
        else if (b.dataset.flow) runFlow(b.dataset.flow);
        else if (b.dataset.act) actions[b.dataset.act]();
      });
      function drawLog() {
        $("#log").innerHTML = load(LOG_KEY, []).map(function (e) {
          var cls = e.result === "accepted" ? "ok" : /^(false|not loaded|error)/.test(e.result || "") ? "bad" : "";
          return '<div class="' + cls + '">' + esc(time(e.at) + "  " + e.page + "  " + (e.payload ? "track(\"" + e.type + "\", " + JSON.stringify(e.payload) + ")" : e.type) + "  → " + e.result) + "</div>";
        }).join("") || '<div class="muted">No calls yet.</div>';
      }
      onLog = drawLog;
      drawLog();
    },

    inbox: function () {
      var hideBefore = load("site:inboxClearedAt", 0), lastHtml = null;
      function draw() {
        readShown().then(function (list) {
          list = list.filter(function (e) { return e.shownAt > hideBefore; });
          $("#inbox-count").textContent = list.length + " notification(s)";
          var html = list.length ? list.map(function (e) {
            return "<section>" + noteHtml(e, "Received " + new Date(e.shownAt).toLocaleString()) + "</section>";
          }).join("") : '<section class="muted">Nothing received yet. Subscribe on the Simulator page, trigger a flow, then wait for the campaign delay.</section>';
          // Redraw only on a change, so an open "Raw payload" stays open.
          if (html !== lastHtml) { lastHtml = html; $("#inbox").innerHTML = html; }
        });
      }
      $("#inbox-clear").addEventListener("click", function () { hideBefore = Date.now(); save("site:inboxClearedAt", hideBefore); draw(); });
      $("#inbox-refresh").addEventListener("click", draw);
      draw();
      setInterval(draw, 5000);
    }
  };

  // ---------- boot ----------
  function boot() {
    renderHeader();
    renderFooter();
    listenForClicks();
    showLandingBanner();
    var page = pages[document.body.dataset.page];
    if (page) page();
    whenReady(15000).then(updatePill);
    window.addEventListener("storage", function (e) { if (e.key === CART_KEY) renderHeader(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
