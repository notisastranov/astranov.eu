/*
 * SpaceNet 4510
 *
 * Astranov Script is the project's name for this stack:
 * - JavaScript for the SpaceNet browser app and Node.js API handlers.
 * - TypeScript for React apps and Supabase Edge Functions.
 * - SQL and PL/pgSQL for PostgreSQL schemas, access rules, and transactions.
 * - HTML and CSS for page structure and styling.
 *
 * Each file uses the standard syntax and tooling for its language.
 */
(function () {
  "use strict";
  var VER = "4510";
  var INTRO_MS = 13000;
  var LAND = [], BORDERS = [];
  function unpackLines(pack) {
    return pack.trim().split(";").map(function (line) {
      return line.split(" ").map(function (point) { return point.split(",").map(Number); });
    });
  }
  function loadBorders() {
    fetch("/js/spacenet/assets/borders.pack?v=" + VER, { cache: "force-cache" })
      .then(function (r) { if (r.ok) return r.text(); })
      .then(function (pack) { if (pack) BORDERS = unpackLines(pack); })
      .catch(function () {});
  }
  function drawBorders() {
    var yaw = cam.yaw + earthSpin(), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    ctx.beginPath();
    BORDERS.forEach(function (line) {
      var pen = false;
      line.forEach(function (point) {
        var vector = vecOf(point[0], point[1], yaw, cp, sp);
        if (vector.z < 0.04) { pen = false; return; }
        var p = scrOf(vector);
        if (pen) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
        pen = true;
      });
    });
    ctx.save();
    ctx.strokeStyle = "rgba(105,177,255,.87)";
    ctx.shadowColor = "#307aff";
    ctx.shadowBlur = 3;
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.restore();
  }
  function unpackLand(pack) {
    var parts = String(pack || "").split(";");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var bits = parts[i].split(" ");
      var ring = [];
      for (var j = 0; j < bits.length; j++) {
        var p = bits[j].split(",");
        if (p.length < 2) continue;
        ring.push([+p[0], +p[1]]);
      }
      if (ring.length >= 3) out.push(ring);
    }
    LAND = out;
  }
  function loadLand() {
    fetch("/js/spacenet/land.pack?v=" + VER, { cache: "force-cache" })
      .then(function (r) { return r.ok ? r.text() : Promise.reject(); })
      .then(unpackLand)
      .catch(function () {});
  }
  var LABELS = [
    { name: "AFRICA", lat: 7, lng: 20 },
    { name: "EUROPE", lat: 50, lng: 15 },
    { name: "ASIA", lat: 45, lng: 90 },
    { name: "AUSTRALIA", lat: -25, lng: 134 },
    { name: "N AMERICA", lat: 45, lng: -100 },
    { name: "S AMERICA", lat: -15, lng: -60 }
  ];
  var globalGlobeDistance = 2.10;
  var cam = { yaw: 0.49, pitch: 0.35, dist: globalGlobeDistance };
  var vel = { yaw: 0, pitch: 0 };
  var fly = null;
  var here = null;
  var intro = true;
  var introT0 = 0;
  var stars = [];
  var shops = [];
  var map = null;
  var youMark = null;
  var canvas, ctx;
  var lastT = 0;
  var drag = null;
  var pointers = new Map();
  var pinch = null;
  var holdT = 0;
  var cityOn = false;
  var skyOn = false;
  var skyHits = [];
  var skyAsked = false;
  var listingTried = false;
  var vendor = null;
  var drop = null;
  var jobs = [];
  var shopMarks = [];
  var routeLayer = null;
  var driverMark = null;
  var plotMark = null;
  var actorMarks = [];
  var peerThread = null;
  var gpsWatchId = null;
  var verifyState = { vendor: false, client: false, driver: false };
  var cart = { items: {}, comment: "" };
  var FEE_PCT = 0.03;
  var offerCdTimer = null;
  var offerCdLeft = 0;
  var offerActiveId = null;
  var pendingOffer = null;
  var quoteOpts = { rain: false, floor: false, tip: 0 };
  var STAGES = ["ACCEPT", "PICKUP HANDOFF", "IN TRANSIT", "DELIVERED", "RECEIVED"];
  var view = { cx: 0, cy: 0, scale: 120, w: 1, h: 1 };
  var SIDEREAL_DAY_S = 86164.0905;
  var globeMotionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  var earthOpenTime = performance.now();
  var earthStartPhase = ((Date.now() / 1000) % SIDEREAL_DAY_S) * 2 * Math.PI / SIDEREAL_DAY_S;
  // Keep the starting meridian aligned to sidereal time, then animate at viewing speed.
  var globeDaySeconds = globeMotionPreference.matches ? SIDEREAL_DAY_S : 300;
  var listPt = null;
  var listAlt = "street";
  function loadActors() {
    try {
      var rows = JSON.parse(localStorage.getItem("sn:actors") || "[]") || [];
      return Array.isArray(rows) ? rows : [];
    } catch (e) { return []; }
  }
  function saveActors(rows) {
    try { localStorage.setItem("sn:actors", JSON.stringify((rows || []).slice(0, 120))); } catch (e) {}
  }
  function loadVerify() {
    try {
      var v = JSON.parse(localStorage.getItem("sn:verify") || "null");
      if (v && typeof v === "object") verifyState = Object.assign({ vendor: false, client: false, driver: false }, v);
    } catch (e) {}
  }
  function saveVerify() {
    try { localStorage.setItem("sn:verify", JSON.stringify(verifyState)); } catch (e) {}
  }
  function needLogin(why) {
    say((why || "LOGIN first.") + "");
    if (window.SNAuth && SNAuth.open) SNAuth.open();
  }
  function daysSinceJ2000() { return Date.now() / 86400000 + 2440587.5 - 2451545.0; }
  function earthSpin() {
    return (earthStartPhase + (performance.now() - earthOpenTime) / 1000 * 2 * Math.PI / globeDaySeconds) % (2 * Math.PI);
  }
  var TIERS = [
    { id: "galaxy", dist: 9.2, name: "Galaxy" },
    { id: "solar", dist: 5.4, name: "Solar system" },
    { id: "global", dist: globalGlobeDistance, name: "Globe" },
    { id: "national", dist: 0.72, name: "National" },
    { id: "city", dist: 0.72, name: "City" }
  ];
  var tierI = 2;
  var tierLock = 0;
  var aim = null;
  var gpsSeq = 0;
  var wheelAt = -Infinity, wheelDirection = 0, wheelAmount = 0, wheelStepped = false;
  var txns = []; /* completed exchanges (≥5y retention mirrored to Supabase) */
  var activeExchange = []; /* command turns for the current open task */
  function altitudeFromDist(d) {
    if (cityOn) return "street";
    if (d < 1.15) return "national";
    if (d < 3) return "globe";
    if (d < 7) return "solar";
    return "galaxy";
  }

  function $(id) { return document.getElementById(id); }
  var sayHold = 0;
  function say(s) {
    /* Status text is silent on chrome — Notis forbids floating instruction banners. */
    var msg = String(s == null ? "" : s);
    ["line", "toast"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.textContent = msg;
      el.classList.remove("on");
      el.hidden = true;
    });
    sayHold = Date.now();
    try { if (typeof paintDrawerContent === "function") paintDrawerContent(); } catch (e) {}
  }
  function avcGet() {
    try {
      var n = Number(localStorage.getItem("sn:avc"));
      return isFinite(n) && n >= 0 ? n : 0;
    } catch (e) { return 0; }
  }
  function avcSet(n) {
    n = Math.max(0, Math.round((Number(n) || 0) * 100) / 100);
    try { localStorage.setItem("sn:avc", String(n)); } catch (e) {}
    paintMoney();
    return n;
  }
  var walletReadAccount="", walletReadCents=null, walletReadVersion=0;
  var walletReads=new Set();
  var lowWalletCents=1000;
  function walletMoney(cents) {
    return (cents/100).toLocaleString(undefined,{maximumFractionDigits:2});
  }
  function walletBadge(cents) {
    for (var [unit,suffix] of [[100000000,"M"],[100000,"K"]]) {
      if (Math.abs(cents)>=unit && cents%unit===0) return String(cents/unit)+suffix;
    }
    return walletMoney(cents);
  }
  function walletValue(account) {
    return account && walletReadAccount===account ? walletReadCents : null;
  }
  function setWalletValue(account,cents) {
    if (!account || account!==checkoutAccount() || !Number.isSafeInteger(cents)) return;
    walletReadAccount=account;
    walletReadCents=cents;
    walletReadVersion++;
    paintMoney();
    if ($("sn-wallet-readout")) $("sn-wallet-readout").textContent=walletMoney(cents)+" AV€ in wallet";
  }
  async function refreshWalletBalance() {
    var account=checkoutAccount();
    if (!account || walletReads.has(account) || !window.SNAuth?.walletBalance) return;
    walletReads.add(account);
    var revision=walletReadVersion;
    try {
      var cents=await SNAuth.walletBalance(account);
      if (revision===walletReadVersion && Number.isSafeInteger(cents)) setWalletValue(account,cents);
      if (account===checkoutAccount() && walletValue(account)===null && $("sn-wallet-readout")) {
        $("sn-wallet-readout").textContent="Wallet balance is temporarily unavailable.";
      }
    } catch {} finally {walletReads.delete(account);}
  }
  function topUpAmount(raw) {
    var amount=String(raw || "").trim().replace(",",".");
    if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(amount)) return null;
    var cents=Math.round(Number(amount)*100);
    return cents>=100 && cents<=5000000 ? cents : null;
  }
  function paypalTopUpMarkup(defaultAmount) {
    return '<label class="wallet-topup-label" for="sn-add-eur">Amount in euros</label>' +
      '<input id="sn-add-eur" class="field" inputmode="decimal" value="'+escHtml(defaultAmount || 10)+'" aria-describedby="sn-topup-estimate">' +
      '<p id="sn-topup-estimate" class="wallet-topup-estimate" role="status"></p>' +
      '<button type="button" class="sheet-go primary paypal-add-money" data-act="topup" data-rail="paypal"><span>Add money with PayPal</span></button>';
  }
  function paintTopUpEstimate() {
    var input=$("sn-add-eur"), output=$("sn-topup-estimate");
    if (!input || !output) return;
    var cents=topUpAmount(input.value);
    output.textContent=cents===null ? "Enter an amount from €1 to €50,000." :
      "Pay €"+walletMoney(cents)+" · Get "+walletMoney(cents+Math.floor((cents*30+50)/100))+" AV€";
    output.parentElement.querySelector(".paypal-add-money").disabled=cents===null;
  }
  function topUp(rail, eur, button) {
    if (!signed()) { needLogin("Sign in to top up your wallet."); return; }
    var account=checkoutAccount();
    var cents=topUpAmount(eur);
    if (cents===null || button?.disabled) { paintTopUpEstimate();return; }
    eur=cents/100;
    if (button) button.disabled=true;
    rail = String(rail || "paypal").toLowerCase();
    say("Opening " + rail + " for " + eur + " € → AV€…");
    var path = rail === "stripe" ? "/api/stripe/create-checkout" : rail === "revolut" ? "/api/revolut/create-order" : "/api/paypal/create-order";
    fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + authToken() },
      body: JSON.stringify({ amount: eur, origin: location.origin, reference: "deposit", currency: "AV€", rail: rail, wallet_topup: rail === "paypal" })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (account!==checkoutAccount()) return;
      var url = (j && (j.approve || j.url || j.checkout));
      if (!url) { openSheet("Wallet top-up", '<p class="note">Top-up could not start.</p>'); return; }
      if (rail === "paypal" && j.orderId) {
        try { localStorage.setItem("sn:wallet-order", JSON.stringify({ id: j.orderId, account })); } catch (e) {}
      }
      location.href = url;
    }).catch(function () { openSheet("Wallet top-up", '<p class="note">Top-up service unavailable.</p>'); })
      .finally(()=>{if(button?.isConnected)button.disabled=false;});
  }
  var paypalReturnPending = false;
  async function finishPayPalReturn() {
    var params = new URLSearchParams(location.search);
    if (paypalReturnPending) return;
    var me=checkoutAccount(), explicit=params.get("paypal")==="success" && params.get("token");
    var pending=recoveryRead("paypal",me);
    if (params.get("paypal")==="cancel") {recoveryWrite("paypal",me,null);return;}
    var oid=explicit || pending?.id, isWallet=explicit ? params.get("wallet")==="1" : !!pending;
    if (!oid || isWallet && !me) return;
    if (explicit && isWallet) recoveryWrite("paypal",me,{id:oid});
    paypalReturnPending = true;
    try {
      var response = await fetch("/api/paypal/capture-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + authToken() },
        body: JSON.stringify({ token: oid, wallet_topup: isWallet })
      });
      var result = await response.json();
      if (isWallet && me!==checkoutAccount()) return;
      if (!response.ok || !result.ok) {
        openSheet("PayPal confirmation", '<p class="note">' + (result.error==="paypal_payee_mismatch" ? "PayPal did not confirm the SpaceNet receiving account." : response.status === 403 ? "Sign in with the account that started this top-up." :
          "Confirmation is pending. Reload to retry this payment.") + '</p>');
        return;
      }
      if (result.wallet) {
        recoveryWrite("paypal",me,null);
        try {
          var pending = JSON.parse(localStorage.getItem("sn:wallet-order") || "null");
          var seenKey = "sn:wallet-seen:" + result.captureId;
          if (pending && pending.id === oid && pending.account === checkoutAccount() && !localStorage.getItem(seenKey)) {
            localStorage.setItem(seenKey, "1");
            avcSet(avcGet() + Number(result.avc));
          }
          if (pending && pending.id === oid) localStorage.removeItem("sn:wallet-order");
        } catch (e) {}
        if (Number.isSafeInteger(result.wallet.balance_cents)) setWalletValue(me,result.wallet.balance_cents);
        else refreshWalletBalance();
        testCheckoutRequest();
        pullTxnsRemote();
        var credited=result.wallet.credited_cents;
        var bonus=result.wallet.wallet_bonus_cents;
        openSheet("Wallet top-up confirmed",'<p>Paid €'+escHtml(walletMoney(Math.round(result.eur*100)))+'.</p>'+
          (Number.isSafeInteger(credited)?'<p><strong>'+escHtml(walletMoney(credited))+' AV€ added</strong>'+
            (bonus? ' including a '+escHtml(walletMoney(bonus))+' AV€ gift.':'.')+'</p>':'')+
          (result.wallet.bonus_cents?' <p>Earlier test credit bonus: '+escHtml(testCoinText(result.wallet.bonus_cents))+'.</p>':''));
      } else {
        var jid = localStorage.getItem("sn:pay-job") || "";
        jobs.forEach(function (job) { if (job.id === jid) job.paid = true; });
        saveJobs();
        localStorage.removeItem("sn:pay-job");
        say("PayPal transaction verified.");
      }
      var clean = new URL(location.href);
      ["paypal", "wallet", "token", "PayerID"].forEach(function (key) { clean.searchParams.delete(key); });
      history.replaceState({}, "", clean.href);
    } catch (e) {
      openSheet("PayPal confirmation", '<p class="note">Confirmation is pending. Reload to retry this payment.</p>');
    } finally { paypalReturnPending = false; }
  }
  function paintMoney() {
    var btn = $("sn-money");
    if (!btn) return;
    btn.hidden = false;
    btn.style.display = "inline-flex";
    btn.classList.add("on");
    var tgt = btn.querySelector(".tgt") || btn;
    var lbl = btn.querySelector(".lbl");
    if (lbl) lbl.style.display = "none";
    var balance=walletValue(checkoutAccount());
    var low=balance!==null && balance<lowWalletCents;
    btn.classList.toggle("wallet-low",low);
    tgt.textContent=balance===null ? "Wallet" : walletBadge(balance)+" AV€";
    btn.setAttribute("aria-label",(balance===null ? "Wallet" : walletMoney(balance)+" AV€")+(low?" · Add money":""));
  }
  function signed() {
    try {
      if (window.SNAuth && SNAuth.user) {
        var u = SNAuth.user();
        return !!(u && (u.email || u.id && u.phoneConfirmed));
      }
    } catch (e) {}
    return false;
  }
  function visRect(el) {
    if (!el) return null;
    var cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return null;
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return null;
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }
  function boxesHit(a, b, pad) {
    pad = pad == null ? 8 : pad;
    return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
  }
  function fitView() {
    var w = window.innerWidth, h = window.innerHeight;
    var visibleTop=visualViewportTop, visibleBottom=h-visualViewportBottom;
    var top=visibleTop+16, bot=visibleBottom-16;
    var isl = visRect($("island"));
    var panel = visRect($("panel"));
    if (isl) top = Math.max(top, isl.bottom + 12);
    if (panel) bot = Math.min(bot, panel.top - 12);
    if (globalViewActive() && drawerH>collapsedDrawerH()+8 && ($("sn-globe-search") || $("sn-gps-controls"))) {
      top=Math.max(top,visibleTop+64);
      bot=Math.min(bot,visibleBottom-drawerH-16);
    }
    if (bot - top < 80) { top = visibleTop+16; bot = visibleBottom-16; }
    var cx = w / 2;
    var cy = (top + bot) / 2;
    var base = Math.max(tierI === 2 ? 48 : 120, Math.min((bot - top) * 0.46, w * 0.46));
    var zoom = 1.85 / Math.max(0.55, cam.dist || 1.85);
    var scale = base * zoom;
    view = { w: w, h: h, cx: cx, cy: cy, scale: scale, top: top, bot: bot };
  }
  function project(lat, lng, c) {
    var λ = (lng * Math.PI) / 180 - c.yaw - earthSpin();
    var φ = (lat * Math.PI) / 180;
    var x = Math.cos(φ) * Math.sin(λ);
    var y = Math.sin(φ);
    var z = Math.cos(φ) * Math.cos(λ);
    var cy = y * Math.cos(c.pitch) - z * Math.sin(c.pitch);
    var cz = y * Math.sin(c.pitch) + z * Math.cos(c.pitch);
    if (cz < 0.04) return null;
    return { x: view.cx + x * view.scale, y: view.cy - cy * view.scale, z: cz, s: view.scale };
  }
  function globeHit(sx, sy, c) {
    var scale = view.scale;
    var nx = (sx - view.cx) / scale, ny = (view.cy - sy) / scale, r2 = nx * nx + ny * ny;
    if (r2 > 1) return null;
    var nz = Math.sqrt(Math.max(0, 1 - r2));
    var cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    var y = ny * cp + nz * sp, z = -ny * sp + nz * cp, x = nx;
    var lat = (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI;
    var lng = ((Math.atan2(x, z) + c.yaw + earthSpin()) * 180) / Math.PI;
    while (lng > 180) lng -= 360;
    while (lng < -180) lng += 360;
    return { lat: lat, lng: lng };
  }
  function wrapYaw(from, to) {
    var d = to - from;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return from + d;
  }
  function lookAt(p, dist) {
    cam.yaw = (p.lng * Math.PI) / 180 - earthSpin();
    cam.pitch = Math.max(-1.15, Math.min(1.15, (p.lat * Math.PI) / 180));
    cam.dist = dist == null ? 1.16 : dist;
    vel.yaw = 0; vel.pitch = 0; fly = null;
  }
  function flyTo(p, dist) {
    var goalYaw = wrapYaw(cam.yaw, (p.lng * Math.PI) / 180 - earthSpin());
    fly = {
      t0: performance.now(),
      ms: 1100,
      start: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist },
      goal: {
        yaw: goalYaw,
        pitch: Math.max(-1.15, Math.min(1.15, (p.lat * Math.PI) / 180)),
        dist: dist == null ? 1.12 : dist
      }
    };
    vel.yaw = 0; vel.pitch = 0;
  }
  function seedStars() {
    stars = [];
    for (var i = 0; i < 240; i++) stars.push({ x: Math.random(), y: Math.random(), a: 0.12 + Math.random() * 0.7, s: Math.random() < 0.12 ? 2 : 1.2 });
  }
  function vecOf(lat, lng, yaw, cp, sp) {
    var lam = (lng * Math.PI) / 180 - yaw;
    var phi = (lat * Math.PI) / 180;
    var x = Math.cos(phi) * Math.sin(lam);
    var y = Math.sin(phi);
    var z = Math.cos(phi) * Math.cos(lam);
    return { x: x, y: y * cp - z * sp, z: y * sp + z * cp };
  }
  function scrOf(v) {
    return { x: view.cx + v.x * view.scale, y: view.cy - v.y * view.scale, z: v.z };
  }
  function limbArc(ctx, a, b) {
    var a0 = Math.atan2(a.y - view.cy, a.x - view.cx);
    var a1 = Math.atan2(b.y - view.cy, b.x - view.cx);
    var d = a1 - a0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) < 0.01) return;
    ctx.arc(view.cx, view.cy, view.scale * 0.998, a0, a1, d < 0);
  }
  function drawLand(ctx, ring, c) {
    var yaw = c.yaw + earthSpin(), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    var n = ring.length, step = Math.max(1, (n / 4) | 0), seen = false, i;
    for (i = 0; i < n; i += step) {
      if (vecOf(ring[i][0], ring[i][1], yaw, cp, sp).z > 0.02) { seen = true; break; }
    }
    if (!seen) return;
    var LIMB = 0.045;
    ctx.beginPath();
    var pen = false, limb = null;
    for (i = 0; i < n; i++) {
      var a = ring[i], b = ring[(i + 1) % n];
      var dl = b[1] - a[1];
      if (dl > 180) dl -= 360;
      if (dl < -180) dl += 360;
      if (Math.abs(dl) > 40) { pen = false; limb = null; continue; }
      var va = vecOf(a[0], a[1], yaw, cp, sp), vb = vecOf(b[0], b[1], yaw, cp, sp);
      var fa = va.z >= LIMB, fb = vb.z >= LIMB;
      if (!fa && !fb) { pen = false; continue; }
      var sa = scrOf(va), sb = scrOf(vb), sm;
      if (fa !== fb) {
        var t = (LIMB - va.z) / (vb.z - va.z);
        sm = scrOf({ x: va.x + (vb.x - va.x) * t, y: va.y + (vb.y - va.y) * t, z: LIMB });
      }
      if (fa && fb) {
        if (!pen) ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        pen = true;
      } else if (fa && !fb) {
        if (!pen) ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sm.x, sm.y);
        limb = sm;
        pen = false;
      } else {
        if (limb) limbArc(ctx, limb, sm);
        else ctx.moveTo(sm.x, sm.y);
        ctx.lineTo(sb.x, sb.y);
        limb = null;
        pen = true;
      }
    }
    ctx.fill();
    ctx.stroke();
  }
  var globeRadar = { longitude: null, lastFrame: 0, target: null, until: 0, seen: new Map() };
  var radarHoldMs = 3000;
  var radarSpeed = 18; // Degrees per second.

  function radarTurn(value) {
    // Both meridians of the sweep plane share a 180-degree phase.
    return ((value % 180) + 180) % 180;
  }
  function radarTargets() {
    var targets = [];
    if (!globalViewActive() || globeView.layers.news) newsItems.forEach(function (clip) {
      var location = clip.location;
      if (location.kind === "story" || clip.breaking) {
        targets.push({ lat: location.lat, lng: location.lng, label: "News · " + location.name, clip: clip });
      }
    });
    if (tierI === 2) return targets;
    nearbyPosts.forEach(function (post) {
      if (post && (post.note || post.text || post.title) && Number.isFinite(post.lat) && Number.isFinite(post.lng)) {
        targets.push({ lat: post.lat, lng: post.lng, label: "Post · " + (post.name || post.title || "Map update") });
      }
    });
    [pendingOffer, testOrder].concat(jobs.slice(0, 12)).forEach(function (job) {
      var vendor = job && job.vendor;
      if (vendor && !job.cancelled && (job.stage || 0) < 4 && Number.isFinite(vendor.lat) && Number.isFinite(vendor.lng)) {
        targets.push({ lat: vendor.lat, lng: vendor.lng, label: "Delivery · " + (vendor.name || "Active order") });
      }
    });
    return targets;
  }
  function showRadarDetection(target) {
    $("sn-radar").classList.toggle("locked", !!target && !radarExpanded && !cityOn);
    $("sn-radar-status").textContent = target && !radarExpanded && !cityOn ? "Radar detected " + target.label : "";
  }
  function stepGlobeRadar(now) {
    var radar = globeRadar;
    if (radar.longitude === null) {
      radar.longitude = radarTurn((cam.yaw + earthSpin()) * 180 / Math.PI - 40);
    }
    var dt = radar.lastFrame ? Math.min(50, now - radar.lastFrame) : 0;
    radar.lastFrame = now;
    if (radar.target) {
      if (now < radar.until) return;
      radar.target = null;
      showRadarDetection(null);
    }
    var travel = radarSpeed * dt / 1000;
    var closest = travel;
    var found = null, key;
    radarTargets().forEach(function (target) {
      var crossing = radarTurn(target.lng - radar.longitude);
      if (crossing > closest) return;
      var place = target.lat.toFixed(1) + "," + target.lng.toFixed(1);
      if (now < (radar.seen.get(place) || 0)) return;
      var point = project(target.lat, target.lng, cam);
      if (!point || point.z < .18 || point.x < 12 || point.x > view.w - 12 || point.y < 12 || point.y > view.h - 12) return;
      closest = crossing;
      found = target;
      key = place;
    });
    if (!found) {
      radar.longitude = radarTurn(radar.longitude + travel);
      return;
    }
    radar.seen.forEach(function (expiry, place) { if (expiry <= now) radar.seen.delete(place); });
    radar.seen.set(key, now + 60000);
    radar.target = found;
    radar.longitude = radarTurn(found.lng);
    radar.until = now + radarHoldMs;
    showRadarDetection(found);
    if (found.clip) found.country = eventCountry(found);
  }
  function traceRadarMeridian(longitude, color, width) {
    ctx.beginPath();
    for (var side = 0; side < 2; side++) {
      var pen = false;
      for (var lat = -90; lat <= 90; lat += 2) {
        var p = project(lat, longitude + side * 180, cam);
        if (!p) { pen = false; continue; }
        if (pen) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
        pen = true;
      }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function drawGlobeRadar(now) {
    stepGlobeRadar(now);
    var radar = globeRadar;
    ctx.save();
    if (radar.target) {
      ctx.shadowColor = "#3c87ff";
      ctx.shadowBlur = 13;
      traceRadarMeridian(radar.longitude, "rgba(127,194,255,.98)", 2.4);
    } else {
      ctx.shadowColor = "#307aff";
      ctx.shadowBlur = 5;
      for (var trail = 3; trail > 0; trail--) {
        traceRadarMeridian(radar.longitude - trail * 3, "rgba(83,158,255," + (.15 - trail * .035) + ")", 3);
      }
      traceRadarMeridian(radar.longitude, "rgba(105,177,255,.92)", 1.6);
    }
    ctx.restore();
  }
  function drawGlobeEventPoints() {
    ctx.save();
    ctx.fillStyle = "#91f5ff";
    ctx.shadowColor = "#4df0ff";
    ctx.shadowBlur = 10;
    var seen = new Set();
    newsItems.forEach(function (clip) {
      var loc = clip.location;
      if (loc.kind !== "story") return;
      var key = loc.lat + "," + loc.lng;
      if (seen.has(key)) return;
      seen.add(key);
      var point = project(loc.lat, loc.lng, cam);
      if (!point) return;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }
  function drawRadarTarget(now) {
    var target = globeRadar.target;
    if (!target) return;
    drawEventOutline(target, now);
    var point = project(target.lat, target.lng, cam);
    if (!point) return;
    ctx.save();
    ctx.shadowColor = "#3c87ff";
    ctx.shadowBlur = 12;
    ctx.strokeStyle = "#84c5ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#d9efff";
    ctx.beginPath();
    ctx.arc(point.x, point.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = "700 11px system-ui,sans-serif";
    ctx.textAlign = "center";
    var label = target.label.slice(0, 37);
    var x = Math.max(85, Math.min(view.w - 85, point.x));
    ctx.strokeStyle = "#041320";
    ctx.lineWidth = 3;
    ctx.strokeText(label, x, point.y - 18);
    ctx.fillText(label, x, point.y - 18);
    ctx.restore();
  }
  function pauseGlobeRadar(now) {
    globeRadar.lastFrame = 0;
    if (globeRadar.target && now >= globeRadar.until) {
      globeRadar.target = null;
      showRadarDetection(null);
    }
  }
  function drawGlobeGrid() {
    ctx.strokeStyle = "rgba(150,205,220,0.16)";
    ctx.lineWidth = 0.5;
    for (var lat = -75; lat <= 75; lat += 15) {
      ctx.beginPath();
      var first = true;
      for (var lng = -180; lng <= 180; lng += 3) {
        var point = project(lat, lng, cam);
        if (!point) {first = true;continue;}
        if (first) {ctx.moveTo(point.x, point.y);first = false;} else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
    for (var lng = -180; lng < 180; lng += 15) {
      ctx.beginPath();
      var first = true;
      for (var lat = -80; lat <= 80; lat += 4) {
        var point = project(lat, lng, cam);
        if (!point) {first = true;continue;}
        if (first) {ctx.moveTo(point.x, point.y);first = false;} else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
  }
  function drawGlobe(now) {
    if (!canvas || !ctx) return;
    fitView();
    var dpr = Math.min(2.5, window.devicePixelRatio || 1);
    var w = view.w, h = view.h;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var i, p;
    for (i = 0; i < stars.length; i++) {
      ctx.fillStyle = "rgba(210,245,255," + stars[i].a + ")";
      ctx.fillRect(stars[i].x * w, stars[i].y * h, stars[i].s || 1.2, stars[i].s || 1.2);
    }
    if (cam.dist > 3) { pauseGlobeRadar(now); drawOrrery(now); return; }
    var cx = view.cx, cy = view.cy, r = view.scale;
    var glow = ctx.createRadialGradient(cx, cy, r * 0.82, cx, cy, r * 1.12);
    glow.addColorStop(0, "rgba(80,180,220,0)");
    glow.addColorStop(0.7, "rgba(60,160,210,0.05)");
    glow.addColorStop(1, "rgba(90,200,230,0.28)");
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.1, 0, Math.PI * 2);
    ctx.fillStyle = glow; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    var ocean = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.32, r * 0.1, cx, cy, r);
    ocean.addColorStop(0, "#1a5c78");
    ocean.addColorStop(0.45, "#0c3348");
    ocean.addColorStop(1, "#07141c");
    ctx.fillStyle = ocean; ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    var global = globalViewActive();
    if (!global || globeView.layers.grid) drawGlobeGrid();
    var spec = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.38, r * 0.02, cx - r * 0.1, cy - r * 0.16, r * 0.62);
    spec.addColorStop(0, "rgba(230,248,255,0.20)");
    spec.addColorStop(1, "rgba(230,248,255,0)");
    ctx.fillStyle = spec;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.lineJoin = "round";
    ctx.fillStyle = "rgba(16, 36, 54, 0.96)";
    ctx.strokeStyle = "rgba(86, 128, 156, 0.42)";
    ctx.lineWidth = 0.7;
    for (i = 0; i < LAND.length; i++) drawLand(ctx, LAND[i], cam);
    if (tierI === 3 || (global && globeView.layers.borders)) drawBorders();
    var night = ctx.createLinearGradient(cx - r, cy, cx + r * 0.35, cy);
    night.addColorStop(0, "rgba(2,6,12,0.16)");
    night.addColorStop(0.55, "rgba(2,6,12,0.08)");
    night.addColorStop(1, "rgba(2,6,12,0)");
    ctx.fillStyle = night;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    if (!global || globeView.layers.sweep) drawGlobeRadar(now);
    else pauseGlobeRadar(now);
    if (global && globeView.layers.news) drawGlobeEventPoints();
    if (here) {
      p = project(here.lat, here.lng, cam);
      if (p) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI * 2); ctx.fillStyle = "#e8fbff"; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(232,251,255,0.8)"; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }
    if (!global || globeView.layers.sweep) drawRadarTarget(now);
    radarDrawGlobe();
    ctx.restore();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(140, 210, 230, 0.35)"; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = "rgba(150, 180, 196, 0.35)";
    ctx.font = "600 10px system-ui,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (!global || globeView.layers.labels) for (i = 0; i < LABELS.length; i++) {
      p = project(LABELS[i].lat, LABELS[i].lng, cam);
      if (!p || p.z < 0.28) continue;
      ctx.fillText(LABELS[i].name, p.x, p.y);
    }
    /* 4443: constellation applet removed in 4442 lean — call was orphaned */
  }
  var PLANETS = [
    { n: "MERCURY", p: 87.969, L: 252.25, au: 0.387, inc: 7.0, col: "#c8bba8", sz: 2.4 },
    { n: "VENUS", p: 224.701, L: 181.98, au: 0.723, inc: 3.4, col: "#e6d2a0", sz: 3.4 },
    { n: "EARTH", p: 365.256, L: 100.46, au: 1, inc: 0, col: "#9fd4ea", sz: 3.6 },
    { n: "MARS", p: 686.980, L: 355.45, au: 1.524, inc: 1.85, col: "#c56a48", sz: 3 },
    { n: "JUPITER", p: 4332.59, L: 34.40, au: 5.204, inc: 1.3, col: "#d8b48a", sz: 6.2 },
    { n: "SATURN", p: 10759.22, L: 49.94, au: 9.537, inc: 2.49, col: "#ead7a4", sz: 5.4 },
    { n: "URANUS", p: 30688.5, L: 313.23, au: 19.19, inc: 0.77, col: "#b7e4ea", sz: 4.2 },
    { n: "NEPTUNE", p: 60182, L: 304.88, au: 30.07, inc: 1.77, col: "#7088e8", sz: 4 }
  ];
  function meanLong(L, period) {
    var deg = (L + (360 * daysSinceJ2000()) / period) % 360;
    if (deg < 0) deg += 360;
    return deg * Math.PI / 180;
  }
  function orbitXY(cx, cy, ang, rad, inc) {
    var ci = Math.cos((inc || 0) * Math.PI / 180);
    return { x: cx + Math.cos(ang) * rad, y: cy - Math.sin(ang) * rad * ci };
  }
  function drawOrrery(now) {
    var cx = view.cx, cy = view.cy;
    var span = Math.min(view.w, view.h) * 0.34;
    var maxR = Math.sqrt(30.07);
    function radOf(au) { return span * Math.sqrt(au) / maxR; }
    ctx.strokeStyle = "rgba(140, 180, 200, 0.18)";
    ctx.lineWidth = 1;
    for (var i = 0; i < PLANETS.length; i++) {
      var rad = radOf(PLANETS[i].au);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad, rad * Math.cos(PLANETS[i].inc * Math.PI / 180), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    var sunAng = meanLong(0, 25.05);
    var sunR = Math.max(14, span * 0.055);
    var g = ctx.createRadialGradient(cx, cy, sunR * 0.2, cx, cy, sunR * 2.6);
    g.addColorStop(0, "rgba(255, 236, 200, 0.95)");
    g.addColorStop(0.45, "rgba(255, 170, 60, 0.35)");
    g.addColorStop(1, "rgba(255, 120, 40, 0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, sunR * 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-sunAng);
    ctx.strokeStyle = "rgba(180, 90, 20, 0.35)";
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(0, 0, sunR * 0.92, sunR * 0.28, 0.4, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, sunR * 0.7, sunR * 0.16, -0.6, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "rgba(255, 220, 170, 0.7)";
    ctx.font = "600 10px system-ui,sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("SUN", cx, cy + sunR * 2.9);
    var earthPos = null;
    for (i = 0; i < PLANETS.length; i++) {
      var b = PLANETS[i];
      var ang = meanLong(b.L, b.p);
      var q = orbitXY(cx, cy, ang, radOf(b.au), b.inc);
      if (b.n === "EARTH") { earthPos = q; continue; }
      ctx.beginPath(); ctx.arc(q.x, q.y, b.sz, 0, Math.PI * 2);
      ctx.fillStyle = b.col; ctx.fill();
      if (b.n === "SATURN") {
        ctx.strokeStyle = "rgba(234, 215, 164, 0.7)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(q.x, q.y, b.sz * 2.1, b.sz * 0.7, -0.5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = "rgba(180, 200, 210, 0.45)";
      ctx.font = "600 8px system-ui,sans-serif";
      ctx.fillText(b.n, q.x, q.y + b.sz + 9);
    }
    if (!earthPos) return;
    var mAng = meanLong(218.32, 27.321661);
    var moon = orbitXY(earthPos.x, earthPos.y, mAng, 18, 5.14);
    ctx.strokeStyle = "rgba(180, 190, 200, 0.25)";
    ctx.beginPath(); ctx.ellipse(earthPos.x, earthPos.y, 18, 18 * Math.cos(5.14 * Math.PI / 180), 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(moon.x, moon.y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = "#d8dde4"; ctx.fill();
    ctx.fillStyle = "rgba(200, 206, 214, 0.55)";
    ctx.font = "600 8px system-ui,sans-serif";
    ctx.fillText("MOON", moon.x, moon.y + 11);
    var keep = { cx: view.cx, cy: view.cy, scale: view.scale };
    view.cx = earthPos.x; view.cy = earthPos.y; view.scale = 12;
    ctx.save();
    ctx.beginPath(); ctx.arc(earthPos.x, earthPos.y, 12, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = "#0c3348";
    ctx.fillRect(earthPos.x - 12, earthPos.y - 12, 24, 24);
    ctx.fillStyle = "rgba(16, 36, 54, 0.96)";
    ctx.strokeStyle = "rgba(86, 128, 156, 0.55)";
    ctx.lineWidth = 0.4;
    for (i = 0; i < LAND.length; i++) drawLand(ctx, LAND[i], cam);
    ctx.restore();
    ctx.beginPath(); ctx.arc(earthPos.x, earthPos.y, 12, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(140, 200, 220, 0.45)"; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.fillStyle = "rgba(160, 210, 230, 0.55)";
    ctx.font = "600 8px system-ui,sans-serif";
    ctx.fillText("EARTH", earthPos.x, earthPos.y + 22);
    view.cx = keep.cx; view.cy = keep.cy; view.scale = keep.scale;
  }
  function drawSolar(now, cx, cy, r) { drawOrrery(now); }
  function stepCam(now, dt) {
    if (fly) {
      var k = Math.min(1, (now - fly.t0) / fly.ms);
      var e = 1 - Math.pow(1 - k, 3);
      cam.yaw = fly.start.yaw + (fly.goal.yaw - fly.start.yaw) * e;
      cam.pitch = fly.start.pitch + (fly.goal.pitch - fly.start.pitch) * e;
      cam.dist = fly.start.dist + (fly.goal.dist - fly.start.dist) * e;
      if (k >= 1) {
        var done = fly;
        fly = null;
        if (done && done.openCity && done.pt && !cityOn) {
          try { openCity(done.pt); } catch (eFly) {}
        }
      }
      return;
    }
    if (intro) {
      cam.dist = globalGlobeDistance;
      return;
    }
    if (!drag && (Math.abs(vel.yaw) > 0.00004 || Math.abs(vel.pitch) > 0.00004)) {
      var damp = Math.pow(0.94, dt / 0.016);
      var travel = (1 - damp) / (1 - 0.94);
      cam.yaw += vel.yaw * travel;
      cam.pitch = Math.max(-1.15, Math.min(1.15, cam.pitch + vel.pitch * travel));
      vel.yaw *= damp; vel.pitch *= damp;
      if (Math.abs(vel.yaw) < 0.00004) vel.yaw = 0;
      if (Math.abs(vel.pitch) < 0.00004) vel.pitch = 0;
    } else if (!drag) { vel.yaw = 0; vel.pitch = 0; }
  }
  var newsRegions = [];
  var newsCountry = null;
  var newsRegionCheck = 0;
  var newsRefresh = 0;
  var newsGeneration = 0;
  var newsItems = [];
  var newsSelection = null;
  var newsPlayer = null;
  var newsPlayerReady = false;
  var newsScriptPending = false;
  var newsScriptRetry = 0;
  var newsFrame = 0;

  var eventOutlines = [], countryOutlinesRequest;
  var reduceRadarMotion = matchMedia("(prefers-reduced-motion: reduce)");
  function insideCountryRing(point, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > point.lat) !== (b[1] > point.lat) &&
          point.lng < (b[0] - a[0]) * (point.lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function countryAt(point) {
    if (!point) return "";
    var region = newsRegions.find(function (region) {
      return region[1].some(function (ring) { return insideCountryRing(point, ring); });
    });
    var country = !region && eventCountry(point);
    return region ? region[0] : country ? country[0] === "Romania" ? "RO" : country[0] : "";
  }
  function eventCountry(point) {
    return eventOutlines.find(function (country) {
      return country[1].some(function (polygon) {
        var box = polygon[0], rings = polygon[1];
        return point.lng >= box[0] && point.lat >= box[1] && point.lng <= box[2] && point.lat <= box[3] &&
          insideCountryRing(point, rings[0]) &&
          !rings.slice(1).some(function (ring) { return insideCountryRing(point, ring); });
      });
    });
  }
  function drawEventOutline(target, now) {
    if (!target.country) return;
    var pulse = reduceRadarMotion.matches ? 1 : .6 + .4 * Math.sin((now - globeRadar.until + radarHoldMs) * .009);
    ctx.save();
    ctx.shadowColor = "#3c87ff";
    ctx.shadowBlur = 5 + pulse * 10;
    ctx.strokeStyle = "#84c5ff";
    ctx.globalAlpha = Math.max(.35, pulse);
    ctx.lineWidth = 1.5 + pulse * 1.3;
    var yaw = cam.yaw + earthSpin(), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    ctx.beginPath();
    target.country[1].forEach(function (polygon) {
      polygon[1].forEach(function (ring) {
        var pen = false;
        ring.forEach(function (lonLat) {
          var vector = vecOf(lonLat[1], lonLat[0], yaw, cp, sp);
          if (vector.z < .04) { pen = false; return; }
          var p = scrOf(vector);
          if (pen) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
          pen = true;
        });
      });
    });
    ctx.stroke();
    ctx.restore();
  }
  var tappedNewsAudio = false;
  function applyNewsAudio() {
    if (!newsPlayerReady || !newsPlayer) return;
    var volume = tappedNewsAudio ? Math.max(0, Math.min(100, sound.news)) / 100 : soundLevel("news");
    newsPlayer.setVolume(Math.round(volume * 100));
    if (volume) newsPlayer.unMute();
    else newsPlayer.mute();
  }
  function prepareNewsPlayer() {
    if (newsPlayer || !newsSelection) return;
    if (!window.YT || !YT.Player) {
      if (newsScriptPending || performance.now() < newsScriptRetry) return;
      newsScriptPending = true;
      window.onYouTubeIframeAPIReady = prepareNewsPlayer;
      var script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = function () {
        newsScriptPending = false;
        newsScriptRetry = performance.now() + 30000;
        script.remove();
        $("sn-news-status").textContent = "Preview unavailable.";
      };
      document.head.appendChild(script);
      return;
    }
    var frame = ++newsFrame;
    var clip = newsSelection;
    var target = document.createElement("div");
    $("sn-news-preview").replaceChildren(target);
    newsPlayer = new YT.Player(target, {
      host: "https://www.youtube-nocookie.com",
      videoId: clip.playlist ? undefined : clip.id,
      playerVars: { playsinline: 1, autoplay: 0, rel: 0, origin: location.origin },
      events: {
        onReady: function (event) {
          if (frame !== newsFrame) return;
          newsPlayerReady = true;
          if (!$("drawer").classList.contains("open")) { event.target.cueVideoById(clip.id); return; }
          applyNewsAudio();
          if (clip.playlist) event.target.loadPlaylist({ list: clip.id, listType: "playlist" });
          else event.target.loadVideoById(clip.id);
        },
        onAutoplayBlocked: function () {
          if (frame === newsFrame) $("sn-news-status").textContent = "Tap play in the video to start the preview.";
        },
        onError: function () {
          if (frame === newsFrame) $("sn-news-status").textContent = "This video cannot be played here.";
        }
      }
    });
  }
  var newsReturnHeight;
  function openNews(clip) {
    if (!newsSelection) newsReturnHeight = drawerH;
    stopNews();
    tappedNewsAudio = true;
    newsSelection = clip;
    clip.button.setAttribute("aria-expanded", "true");
    $("sn-news-title").textContent = clip.source + " · " + clip.title;
    $("sn-news-status").textContent = "";
    $("drawer").classList.add("playing-news");
    $("sn-news-player").hidden = false;
    setDrawerHeight(Math.max(drawerH, Math.round(innerHeight / 3)));
    prepareNewsPlayer();
  }
  function stopNews() {
    if (newsSelection) newsSelection.button.setAttribute("aria-expanded", "false");
    newsSelection = null;
    $("drawer").classList.remove("playing-news");
    $("sn-news-player").hidden = true;
    if (newsPlayer) {
      newsFrame++;
      newsPlayer.destroy();
      newsPlayer = null;
      newsPlayerReady = false;
    }
    $("sn-news-preview").replaceChildren();
  }
  function buildNewsTile(clip) {
    var pin = document.createElement("div");
    pin.className = "news-pin";
    pin.hidden = true;
    var line = document.createElement("span");
    line.className = "news-line";
    line.setAttribute("aria-hidden", "true");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "news-tile";
    var place = (clip.location.kind === "publisher" ? "Publisher: " : "") + clip.location.name;
    button.title = clip.title + " · " + clip.source + " · " + place;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-controls", "sn-news-player");
    button.setAttribute("aria-expanded", "false");
    if (!clip.playlist) {
      var image = document.createElement("img");
      image.src = "https://i.ytimg.com/vi/" + clip.id + "/default.jpg";
      image.alt = "";
      button.append(image);
    }
    var label = document.createElement("span");
    label.textContent = clip.breaking ? "Breaking · " + clip.title : clip.location.kind === "publisher" ? clip.source : clip.location.name;
    button.append(label);
    button.addEventListener("click", function () {
      openNews(clip);
    });
    pin.append(line, button);
    return Object.assign(clip, { pin: pin, line: line, button: button, box: null });
  }
  function validNewsClip(clip) {
    var location = clip && clip.location;
    return location && Number.isFinite(location.lat) && Math.abs(location.lat) <= 90 &&
      Number.isFinite(location.lng) && Math.abs(location.lng) <= 180 &&
      (clip.playlist ? /^UU[\w-]{22}$/ : /^[\w-]{11}$/).test(clip.id);
  }
  function loadNews(country, global, center) {
    var generation = ++newsGeneration;
    var params = new URLSearchParams(global ? { events: "1" } : { country: country });
    if (center) { params.set("lat", center.lat.toFixed(2)); params.set("lng", center.lng.toFixed(2)); }
    fetchJson("/api/news?" + params)
      .then(function (feed) {
        if (generation !== newsGeneration) return;
        var clips = Array.isArray(feed && feed.items) ? feed.items.filter(validNewsClip) : [];
        if (global) clips = clips.filter(clip => clip.location.kind === "story" || clip.topic && clip.topic !== "events");
        var liked = newsLikes();
        clips.sort((a,b)=>newsRank(b, liked) - newsRank(a, liked) || Number(!!b.breaking)-Number(!!a.breaking));
        if (!clips.length || feed.fallback) newsRefresh = performance.now() + 30000;
        var previous = new Map(newsItems.map(function (clip) { return [clip.id, clip]; }));
        var next = clips.map(function (clip) {
          return previous.get(clip.id) || buildNewsTile(clip);
        });

        var pins = $("sn-news-pins");
        previous.forEach(function (clip) { if (!next.includes(clip)) clip.pin.remove(); });
        next.forEach(function (clip) { if (!clip.pin.isConnected) pins.append(clip.pin); });
        newsItems = next;
      });
  }
  function clampNews(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }
  var movingPreview;
  function previewTile(clip) {
    if (movingPreview && movingPreview.parentNode === clip?.button) return;
    if (movingPreview) movingPreview.remove();
    movingPreview = null;
    if (!clip || clip.playlist || document.hidden) return;
    var frame = document.createElement("iframe");
    frame.className = "moving-preview";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden","true");
    frame.allow = "autoplay; encrypted-media";
    frame.src = "https://www.youtube-nocookie.com/embed/" + clip.id + "?autoplay=1&mute=1&playsinline=1&controls=0";
    clip.button.append(frame);
    movingPreview = frame;
  }
  function layoutNewsTiles() {
    var occupied = [];
    var tileW = 82, tileH = 36, floor = view.h - drawerH - tileH - 8;
    var global = tierI === 2;
    var candidates = global
      ? [[-41, -53], [21, -25], [-103, -25], [24, -65], [-106, -65]]
      : [[20, -26], [-102, -26], [20, 14], [-102, 14], [20, -65], [-102, -65]];
    var focus = newsSelection || (globeRadar.target && globeRadar.target.clip);
    var tiles = focus && newsItems.includes(focus) ? [focus].concat(newsItems.filter(function (clip) { return clip !== focus; })) : newsItems;
    tiles.forEach(function (clip) {
      var anchor = clip.location;
      var point = cityOn && map ? map.latLngToContainerPoint([anchor.lat, anchor.lng]) : project(anchor.lat, anchor.lng, cam);
      clip.box = null;
      if (cityOn && point && floor >= 92) {
        point = { x: clampNews(point.x, 16, view.w - 16), y: clampNews(point.y, 88, view.h - drawerH - 16) };
      }
      if (global && anchor.kind !== "story" && !clip.topic) point = null;
      if (point && point.x >= 0 && point.x <= view.w && point.y >= 0 && point.y <= view.h - drawerH && floor >= 92 && occupied.length < (global ? 4 : 6)) {
        for (var i = 0; i < candidates.length; i++) {
          var x = clampNews(point.x + candidates[i][0], 8, view.w - tileW - 8);
          var y = clampNews(point.y + candidates[i][1], 54, floor);
          if (y < 50 || y > floor) continue;
          if (point.x >= x - 4 && point.x <= x + tileW + 4 && point.y >= y - 4 && point.y <= y + tileH + 4) continue;
          var box = { x: x, y: y, w: tileW, h: tileH };
          if (occupied.some(function (b) {
            return x < b.x + b.w + 5 && x + tileW + 5 > b.x && y < b.y + b.h + 5 && y + tileH + 5 > b.y;
          })) continue;
          clip.box = box;
          clip.pin.classList.toggle("radar-hit", !!globeRadar.target && globeRadar.target.clip === clip);
          occupied.push(box);
          var dx = clampNews(point.x, x, x + tileW) - point.x;
          var dy = clampNews(point.y, y, y + tileH) - point.y;
          clip.button.style.transform = "translate3d(" + x + "px," + y + "px,0)";
          clip.line.style.width = Math.hypot(dx, dy) + "px";
          clip.line.style.transform = "translate3d(" + point.x + "px," + point.y + "px,0) rotate(" + Math.atan2(dy, dx) + "rad)";
          break;
        }
      }
      clip.pin.hidden = !clip.box;
    });
    previewTile(tiles.find(clip => clip.box));

  }
  function tickNews(now) {
    var deck = $("sn-news");
    var show = (cityOn || tierI === 2 || tierI === 3) && !document.hidden && (!globalViewActive() || globeView.layers.news);
    deck.hidden = !show;
    if (!show || !newsItems.length) previewTile(null);
    if (!show) {
      return;
    }
    if (now >= newsRegionCheck) {
      newsRegionCheck = now + 900;
      var global = tierI === 2;
      var center = cityOn && map ? map.getCenter() : null;
      var country = global ? "" : countryAt(center || pointUnder());
      var mode = global ? "global" : center ? "city:" + center.lat.toFixed(1) + "," + center.lng.toFixed(1) : "national:" + country;
      if (mode !== newsCountry || now >= newsRefresh) {
        if (mode !== newsCountry && newsCountry !== null) {
          newsItems = [];
          $("sn-news-pins").replaceChildren();
        }
        newsCountry = mode;
        deck.classList.toggle("news-global", global);
        newsRefresh = now + (global ? 90000 : 180000);
        loadNews(country, global, center);
      }
    }
    if (newsItems.length) layoutNewsTiles();
  }
  function bindNews() {
    setInterval(function () { if (!document.hidden && drawerNews) refreshNewsDesk(drawerNews); }, 60000);
    $("sn-news-close").addEventListener("click", function () {
      var tile = newsSelection && newsSelection.button;
      stopNews();
      setDrawerHeight(newsReturnHeight || collapsedDrawerH());
      if (tile?.isConnected) tile.focus({preventScroll:true});
    });
    // Rhodes uses the public-domain Natural Earth 1:10m Admin 0 geometry.
    countryOutlinesRequest=fetchJson("/js/spacenet/assets/country-outlines.json?v=" + VER,{signal:AbortSignal.timeout(6000)}).then(function (rows) {
      if (!Array.isArray(rows)) return;
      eventOutlines = rows;
      if (regionLevel === "International") paintCountryBoundaries();
      if (globeRadar.target && globeRadar.target.clip) globeRadar.target.country = eventCountry(globeRadar.target);
    });
    fetchJson("/js/spacenet/assets/news-regions.json?v=" + VER).then(function (regions) {
      if (Array.isArray(regions)) newsRegions = regions;
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopNews();
    });
  }
  function loop(now) {
    resourceFrames++;
    var dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
    lastT = now;
    if (!introT0) introT0 = now;
    if (intro && now - introT0 >= INTRO_MS) endIntro();
    stepCam(now, dt);
    if (!cityOn) drawGlobe(now);
    else pauseGlobeRadar(now);
    layoutGlobePins();
    tickNews(now);
    if (skyOn) drawSky(now);
    maybeLayout();
    requestAnimationFrame(loop);
  }
  function nowMs() { return Date.now(); }
  function pos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  }
  function bindGlobe() {
    var pinchStepped = false;
    canvas.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      if (e.button !== 2 || e.pointerType === "touch") return;
      var p = pos(e);
      var hit = globeHit(p.x, p.y, cam);
      if (hit) listAt(hit);
    });
    canvas.addEventListener("pointerdown", function (e) {
      if (e.button) return;
      canvas.setPointerCapture(e.pointerId);
      gpsSeq++;
      var p = pos(e);
      pointers.set(e.pointerId, { x: p.x, y: p.y });
      vel.yaw = 0; vel.pitch = 0;
      if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        pinch = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        pinchStepped = false;
        drag = null;
        if (holdT) { clearTimeout(holdT); holdT = 0; }
        return;
      }
      drag = { x: p.x, y: p.y, yaw: cam.yaw, pitch: cam.pitch, moved: false, lastX: p.x, lastY: p.y, lastT: nowMs() };
      holdT = setTimeout(function () {
        if (!drag || drag.moved) return;
        var hit = globeHit(p.x, p.y, cam);
        if (hit) listAt(hit);
        drag = null;
      }, 500);
    });
    canvas.addEventListener("pointermove", function (e) {
      var p = pos(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: p.x, y: p.y });
      if (pointers.size === 2 && pinch) {
        var pts = Array.from(pointers.values());
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        var ratio = d / pinch;
        if (!pinchStepped && (ratio > 1.12 || ratio < 1 / 1.12)) {
          pinchStepped = stepTier(ratio > 1 ? -1 : 1, (pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
        }
        return;
      }
      if (!drag) return;
      var dx = p.x - drag.x, dy = p.y - drag.y;
      if (Math.hypot(dx, dy) > 6) {
        if (!drag.moved && fly) {
          fly = null;
          cam.dist = TIERS[tierI].dist;
          drag.yaw = cam.yaw;
          drag.pitch = cam.pitch;
        }
        drag.moved = true; intro = false;
        if (holdT) { clearTimeout(holdT); holdT = 0; }
      }
      if (!drag.moved) return;
      var t = nowMs();
      var dt = Math.max(8, t - drag.lastT);
      vel.yaw = (-(p.x - drag.lastX) * 0.0042) * (16 / dt);
      vel.pitch = ((p.y - drag.lastY) * 0.0034) * (16 / dt);
      drag.lastX = p.x; drag.lastY = p.y; drag.lastT = t;
      cam.yaw = drag.yaw - dx * 0.0042;
      cam.pitch = Math.max(-1.15, Math.min(1.15, drag.pitch + dy * 0.0034));
    });
    function up(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (holdT) { clearTimeout(holdT); holdT = 0; }
      var d = drag; drag = null;
      if (!d) return;
      if (!d.moved || e.type === "pointercancel" || nowMs() - d.lastT > 100) {
        vel.yaw = 0; vel.pitch = 0;
      }
      if (!d.moved && e.type !== "pointercancel" && !radarGlobeClick(pos(e))) {resetMapDrawer();setDrawerHeight(collapsedDrawerH());}
    }
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      if (!e.deltaY) return;
      var now = performance.now();
      var dir = Math.sign(e.deltaY);
      if (now - wheelAt > 180 || dir !== wheelDirection) {
        wheelAmount = 0;
        wheelStepped = false;
      }
      wheelAt = now;
      wheelDirection = dir;
      if (wheelStepped) return;
      var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
      wheelAmount += Math.abs(e.deltaY) * unit;
      if (wheelAmount < 18) return;
      var p = pos(e);
      wheelStepped = stepTier(dir, p.x, p.y);
    }, { passive: false });
  }
  function pointUnder(sx, sy) {
    var hit = (sx != null) ? globeHit(sx, sy, cam) : null;
    if (!hit && view) hit = globeHit(view.cx, view.cy, cam);
    if (!hit) return aim;
    return { lat: hit.lat, lng: hit.lng };
  }
  function face(pt) {
    if (!pt) return { yaw: cam.yaw, pitch: cam.pitch };
    return {
      yaw: wrapYaw(cam.yaw, (pt.lng * Math.PI) / 180 - earthSpin()),
      pitch: Math.max(-1.15, Math.min(1.15, (pt.lat * Math.PI) / 180))
    };
  }
  var regionMap, regionLevel="", countryLayers, chosenNation, cityOutline, cityBoundaries, cityTaskArea, municipalityName, municipalityGeometry;
  var regionRequest=0, cityBoundaryRequest=0, regionFitting=false, municipalityPoint;
  var flatMapOptions={zoomControl:false,minZoom:2,zoomSnap:.25,zoomDelta:.5,wheelPxPerZoomLevel:100,bounceAtZoomLimits:false};
  function countryMapActive() {return regionLevel==="National" || regionLevel==="Regional";}
  function transitionMapZoom(active,dir,zoom,point) {
    if (Date.now()<tierLock || radarExpanded || gpsDriving || pickingDestination || drawerPointPicker || mapSpaceView) return false;
    if (active!==(cityOn?map:regionLevel?regionMap:null) || cityOn && routeLayer) return false;
    var country=eventCountry(point) || eventCountry(active.getCenter()) ||
      (cityOn && aim ? eventCountry(aim) : null), level, nextZoom;
    if (cityOn && dir>0 && zoom<=11.5) {
      level="Regional";nextZoom=11;
    } else if (regionLevel==="Regional" && dir>0 && zoom<=8.25) {
      country=country || chosenNation;
      level=country?"National":"International";nextZoom=country?7.75:4.75;
    } else if (regionLevel==="National" && dir>0 && zoom<=5) {
      country=null;
      level="International";nextZoom=4.75;
    } else if (regionLevel==="International" && dir>0 && zoom<=3) {
      returnToGlobal(point);
      tierLock=Date.now()+650;
      return true;
    } else if (regionLevel==="International" && dir<0 && zoom>=5.75 && country) {
      level="National";nextZoom=6;
    } else if (regionLevel==="National" && dir<0 && zoom>=8.25) {
      country=chosenNation;
      level="Regional";nextZoom=8.5;
    } else if (regionLevel==="Regional" && dir<0 && zoom>=12) {
      resetMapDrawer();
      setDrawerHeight(collapsedDrawerH());
      openCity(point,12.25);
      tierLock=Date.now()+650;
      return true;
    } else return false;
    leaveCityMap();
    showRegions(point,country,false,{level,zoom:nextZoom});
    tierLock=Date.now()+650;
    return true;
  }
  function bindFlatZoom(active,element) {
    var pinch=null;
    function gesture(touches) {
      var [a,b]=touches, rect=element.getBoundingClientRect();
      return {distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
        point:active.containerPointToLatLng([(a.clientX+b.clientX)/2-rect.left,(a.clientY+b.clientY)/2-rect.top])};
    }
    element.addEventListener("wheel",event=>{
      if (!event.deltaY) return;
      var now=performance.now(), dir=Math.sign(event.deltaY);
      var fresh=now-wheelAt>240 || dir!==wheelDirection;
      if (fresh) {wheelStepped=false;wheelAmount=0;}
      wheelAt=now;wheelDirection=dir;
      if (active===map) manualStreetView();
      if (fresh) wheelStepped=transitionMapZoom(active,dir,active.getZoom(),active.mouseEventToLatLng(event));
      if (wheelStepped || Date.now()<tierLock) {event.preventDefault();event.stopImmediatePropagation();}
    },{capture:true,passive:false});
    element.addEventListener("touchstart",event=>{
      if (event.touches.length!==2) {pinch=null;return;}
      if (active===map) manualStreetView();
      pinch={...gesture(event.touches),zoom:active.getZoom()};
    },{capture:true,passive:true});
    element.addEventListener("touchmove",event=>{
      if (pinch && event.touches.length===2) {
        var [a,b]=event.touches;
        pinch.ratio=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/pinch.distance;
      }
    },{passive:true});
    element.addEventListener("touchend",event=>{
      if (!pinch || event.touches.length>1) return;
      var completed=pinch;
      pinch=null;
      if (completed.ratio<.87 || completed.ratio>1.15) {
        setTimeout(()=>transitionMapZoom(active,completed.ratio>1?-1:1,completed.zoom,completed.point),0);
      }
    },{passive:true});
    element.addEventListener("touchcancel",()=>{pinch=null;},{passive:true});
  }
  function hideRegions() {
    regionLevel="";
    regionRequest++;
    cityBoundaryRequest++;
    $("region-map").hidden=true;
    clearFleetMap();
  }
  function focusCity(point, name, bounds, geometry) {
    var polygons=geometry?.type==="Polygon" ? [geometry.coordinates] : geometry?.type==="MultiPolygon" ? geometry.coordinates : null;
    cityTaskArea=name && bounds ? {name,bounds,polygons:polygons && JSON.stringify(polygons).length<75000 ? polygons : null} : null;
    hideRegions();
    openCity(point);
  }
  async function selectMunicipality(point) {
    var revision=++regionRequest;
    municipalityPoint=point;
    municipalityName="";
    municipalityGeometry=null;
    if(cityOutline){cityOutline.remove();cityOutline=null;}
    var params=new URLSearchParams({format:"jsonv2",lat:point.lat,lon:point.lng,zoom:10,polygon_geojson:1,polygon_threshold:0.001});
    var place=await fetchJson("https://nominatim.openstreetmap.org/reverse?"+params);
    if(revision!==regionRequest || !countryMapActive())return;
    municipalityName=place?.name || "";
    var geometry=place?.geojson;
    municipalityGeometry=geometry;
    regionFitting=true;
    if(geometry && ["Polygon","MultiPolygon"].includes(geometry.type)){
      cityOutline=L.geoJSON(geometry,{style:{color:"#5ff5ff",fillOpacity:.18},bubblingMouseEvents:false}).addTo(regionMap);
      cityOutline.on("click",e=>focusCity(e.latlng,municipalityName,cityOutline.getBounds(),municipalityGeometry));
      regionMap.fitBounds(cityOutline.getBounds(),{padding:[35,70],maxZoom:11,animate:false});
    }else{
      cityOutline=L.circleMarker(point,{radius:7,color:"#5ff5ff",bubblingMouseEvents:false}).addTo(regionMap).on("click",()=>focusCity(point));
      regionMap.setView(point,10);
    }
    regionFitting=false;
    $("sn-level").textContent=(place?.name || "Selected location")+" · tap again for streets";
    paintViewBtn();
  }
  async function loadCityBoundaries() {
    var revision=++cityBoundaryRequest;
    if (!countryMapActive() || !chosenNation || regionMap.getZoom()<8) {
      if (cityBoundaries) { cityBoundaries.remove(); cityBoundaries=null; }
      return;
    }
    var bounds=regionMap.getBounds();
    var bbox=[Math.max(-90,bounds.getSouth()),Math.max(-180,bounds.getWest()),
      Math.min(90,bounds.getNorth()),Math.min(180,bounds.getEast())].map(value=>value.toFixed(3)).join(",");
    var data=await fetchJson("/api/find?op=city-boundaries&bbox="+encodeURIComponent(bbox));
    if (revision!==cityBoundaryRequest || !countryMapActive() || !data?.features?.length) return;
    if (cityBoundaries) cityBoundaries.remove();
    cityBoundaries=L.geoJSON(data,{
      style:{color:"#6cd7f6",weight:2,fillOpacity:.12},
      onEachFeature:function (feature,layer) {
        var label=document.createElement("span");
        label.textContent=feature.properties.name;
        layer.bindTooltip(label);
        layer.on("click",function (event) {
          L.DomEvent.stopPropagation(event.originalEvent);
          focusCity(event.latlng,feature.properties.name,layer.getBounds(),feature.geometry);
        });
      }
    }).addTo(regionMap);
  }
  function paintCountryBoundaries() {
    if (countryLayers) countryLayers.remove();
    countryLayers=L.layerGroup().addTo(regionMap);
    var countryShape;
    (chosenNation?[chosenNation]:eventOutlines).forEach(row=>{
      var polygons=row[1].map(poly=>poly[1].map(ring=>ring.map(([lng,lat])=>[lat,lng])));
      var shape=L.polygon(polygons,{weight:chosenNation?3:1,color:chosenNation?"#5ff5ff":"#2492be",
        fillOpacity:chosenNation ? .08 : .12,bubblingMouseEvents:false}).addTo(countryLayers);
      if (chosenNation) countryShape=shape;
      var name=document.createElement("span");
      name.textContent=row[0];
      shape.bindTooltip(name);
      shape.on("click",e=>chosenNation?selectMunicipality(e.latlng):showRegions(e.latlng,row));
    });
    return countryShape;
  }
  function showRegions(point,country,keepRadar,view) {
    if(!point || !window.L)return;
    if (!keepRadar) {resetMapDrawer();setDrawerHeight(collapsedDrawerH());}
    $("region-map").hidden=false;
    regionLevel=view?.level || (country?"National":"International");
    tierI=3;aim=point;intro=false;fly=null;
    if(!regionMap){
      regionMap=L.map("region-map",{...flatMapOptions,maxZoom:16});
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap contributors"}).addTo(regionMap);
      bindFlatZoom(regionMap,$("region-map"));
      regionMap.on("click",e=>{
        resetMapDrawer();
        setDrawerHeight(collapsedDrawerH());
        if(countryMapActive() && chosenNation)selectMunicipality(e.latlng);
      });
      regionMap.on("moveend",()=>{if(!regionFitting && countryMapActive())loadCityBoundaries();
        if (!regionFitting) radarMapMoved(regionMap);
        refreshFleetMap();queueTaskAreaRefresh();});
    }
    regionRequest++;
    cityBoundaryRequest++;
    municipalityPoint=null;
    if(cityOutline){cityOutline.remove();cityOutline=null;}
    if(cityBoundaries){cityBoundaries.remove();cityBoundaries=null;}
    chosenNation=country;
    var countryShape=paintCountryBoundaries();
    regionFitting=true;regionMap.stop();regionMap.invalidateSize({animate:false,pan:false});
    if (view?.zoom!=null) regionMap.setView(point,view.zoom,{animate:false});
    else if(countryShape){
      var bounds=country[1].find(poly=>insideCountryRing(point,poly[1][0]))?.[0];
      regionMap.fitBounds(bounds?[[bounds[1],bounds[0]],[bounds[3],bounds[2]]]:countryShape.getBounds().extend(point),{padding:[28,60],maxZoom:10,animate:false});
    }else regionMap.setView(point,3,{animate:false});
    regionFitting=false;
    if (country) loadCityBoundaries();
    paintCurrentLocation();
    paintViewBtn();
  }
  function stepTier(dir, sx, sy) {
    if (Date.now() < tierLock) return false;
    if (regionLevel || cityOn) {
      var active=cityOn?map:regionMap;
      if (!active) return false;
      if (cityOn) manualStreetView();
      active.setZoom(active.getZoom()+(dir>0?-.5:.5));
      return true;
    }
    var next = Math.max(0, Math.min(4, tierI + (dir > 0 ? -1 : 1)));
    if (next === tierI) return false;
    intro = false;
    gpsSeq++;
    aim = pointUnder(sx, sy) || aim || here;
    if (!aim) return false;
    if(next===3 && dir<0){showRegions(aim);}
    else if (next === 4) {
      openCity(aim);
    } else {
      settleTier(next, aim);
      paintViewBtn();
    }
    return true;
  }
  function settleTier(i, pt, quiet) {
    tierI = i;
    tierLock = Date.now() + (i === 3 ? 750 : 360);

    vel.yaw = 0; vel.pitch = 0;
    var f = face(pt || aim);
    fly = {
      t0: performance.now(),
      ms: 360,
      start: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist },
      goal: { yaw: f.yaw, pitch: f.pitch, dist: TIERS[i].dist }
    };
    var where = (pt || aim);
    if (!quiet) say(TIERS[i].name + (where ? " · " + where.lat.toFixed(2) + "," + where.lng.toFixed(2) : ""));
  }
  function pinHere(pt) {
    rememberMapLocation(pt);
    if (vendor) { setDrop(pt); return; }
    say("Pinned " + pt.lat.toFixed(4) + "," + pt.lng.toFixed(4) + " · tap GPS to recalibrate");
  }
  function locate(then, unavailable) {
    if (!navigator.geolocation) {
      if (unavailable) return unavailable();
      say("GPS denied. Long tap the globe to pin YOU. Tap GPS again to retry.");
      return;
    }
    var seq = ++gpsSeq;
    say("Locating… tap GPS again to recalibrate.");
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        if (seq !== gpsSeq) return;
        then(recordGpsFix(pos.coords),pos.coords);
      },
      function (error) {
        if (seq !== gpsSeq) return;
        if (error.code===1 && unavailable) {unavailable(error);return;}
        navigator.geolocation.getCurrentPosition(
          function (p) {
            if (seq !== gpsSeq) return;
            then(recordGpsFix(p.coords),p.coords);
          },
          function (error) {
            if (seq !== gpsSeq) return;
            if (unavailable) unavailable(error);
            else say("GPS denied. Long tap the globe to pin YOU. Tap GPS again to retry.");
          },
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  }
  function rememberMapLocation(pt) {
    here={...pt};
    window.__SN_HERE=here;
    try { localStorage.setItem("sn:here",JSON.stringify({lat:pt.lat,lng:pt.lng})); } catch {}
  }
  function land(pt, open) {
    intro = false;
    rememberMapLocation(pt);
    aim = { lat: pt.lat, lng: pt.lng };
    tierI = 3;
    flyTo(here, TIERS[3].dist);
    /* Street use starts from GPS: open city map after the fly lands. */
    var wantCity = open !== false; /* GPS / street-start: always land on map */
    fly.openCity = wantCity;
    fly.pt = here;
    paintViewBtn();
    say("GPS " + here.lat.toFixed(4) + "," + here.lng.toFixed(4) + " · tap to recalibrate");
    pullListings();
    syncRadarHud();
    if (wantCity) {
      try { openCity(here); } catch (e2) {}
      if (map) {
        try { map.setView([here.lat, here.lng], Math.max(15, map.getZoom() || 17)); } catch (e) {}
        paintCityRadar();
      }
    }
  }
  function endIntro() {
    if (!intro) return;
    intro = false;
  }
  function bindGps() {
    $("gps").onclick=()=>{
      var showNotice=$("drawer").classList.contains("open") && (pendingOffer ||
        deliveryAttention.some(item=>item.urgent) || !$("sn-order-guidance").hidden || !$("sn-system-notice").hidden);
      if (gpsDriving) {
        returnToGlobal(undefined,showNotice);
        if (!showNotice) openGpsDrawer();
        return;
      }
      var mode=gpsLocated && cityOn?"driving":"nearby";
      routeFreeZoom=true;
      if (!showNotice) {
        if (!$("sn-gps-controls")) openGpsDrawer();
        else setDrawerHeight(collapsedDrawerH());
      }
      requestGpsView(mode);
    };
  }
  var gpsLocated=false, gpsDriving=false, gpsFollowing=false, gpsModeWatch=null, gpsModeRevision=0;
  var gpsPanelNotice="", gpsTelemetry=null, gpsAccuracyCircle=null, regionalYouMark=null;
  var gpsShowAccuracy=true;
  try {gpsShowAccuracy=localStorage.getItem("sn:gps-accuracy")!=="0";} catch {}
  function openGpsDrawer() {
    showDrawerPlacement("Navigation",'<div id="sn-gps-controls"><p class="note" id="sn-gps-status" role="status"></p>'+
      '<dl class="gps-clock"><div><dt>Local date and time</dt><dd><time id="sn-local-time"></time><small id="sn-local-zone"></small></dd></div>'+
      '<div><dt>UTC date and time</dt><dd><time id="sn-utc-time"></time><small>UTC (UTC+00:00)</small></dd></div></dl>'+
      '<div class="gps-location-tools"><button type="button" class="sheet-go" data-act="gps-recenter">Recenter on me</button>'+
      '<button type="button" class="sheet-go" data-act="gps-nearby">Scan nearby</button>'+
      '<button type="button" class="sheet-go" data-act="gps-follow" hidden>Pause following</button>'+
      '<label><input type="checkbox" id="sn-gps-accuracy"'+(gpsShowAccuracy?" checked":"")+'> Show GPS accuracy</label></div>'+
      '<fieldset class="gps-route-options"><legend>Route preferences</legend>'+Object.entries(routeOptions).map(([id,label])=>
        '<label><input type="checkbox" data-route-pref="'+id+'"> '+label+'</label>').join("")+'</fieldset></div>',
      "docked");
    $("sn-gps-controls").onchange=event=>{
      var field=event.target;
      if (field.id==="sn-gps-accuracy") {
        gpsShowAccuracy=field.checked;
        try {localStorage.setItem("sn:gps-accuracy",gpsShowAccuracy?"1":"0");} catch {}
        paintCurrentLocation();
      } else if (Object.hasOwn(routeOptions,field.dataset.routePref)) {
        var current=routePreferences();
        current[field.dataset.routePref]=field.checked;
        try {localStorage.setItem(routePreferencesKey(),JSON.stringify(current));} catch {}
      }
    };
    paintGpsDrawer();
    paintNavigationClock();
  }
  function paintGpsDrawer() {
    var button=$("gps"), mode=gpsDriving?"globe":cityOn && gpsLocated?"drive":"locate";
    var label={locate:"Find my location",drive:"Start driving mode",globe:"Return to global view"}[mode];
    button.classList.toggle("armed",gpsDriving);
    if (button.dataset.mode!==mode) {
      button.dataset.mode=mode;
      button.title=label;
      button.setAttribute("aria-label",label);
    }
    var panel=$("sn-gps-controls");
    if (!panel) return;
    var account=checkoutAccount();
    if (panel.dataset.account!==account) {
      panel.dataset.account=account;
      var options=routePreferences();
      panel.querySelectorAll("[data-route-pref]").forEach(field=>{field.checked=!!options[field.dataset.routePref];});
    }
    var follow=panel.querySelector("[data-act=gps-follow]");
    follow.hidden=!gpsDriving;
    follow.textContent=gpsFollowing?"Pause following":"Resume following";
    var details=[];
    if (gpsDriving) details.push(gpsFollowing?"Following your location":"Following paused");
    if (Number.isFinite(here?.accuracy)) details.push("GPS ±"+Math.round(here.accuracy)+" m");
    if (gpsDriving && Number.isFinite(gpsTelemetry?.speed) && gpsTelemetry.speed>=0) details.push(Math.round(gpsTelemetry.speed*3.6)+" km/h");
    if (gpsDriving && Number.isFinite(gpsTelemetry?.heading) && gpsTelemetry.heading>=0) {
      details.push(["N","NE","E","SE","S","SW","W","NW"][Math.round(gpsTelemetry.heading/45)%8]);
    }
    var status=$("sn-gps-status"), next=gpsPanelNotice || details.join(" · ");
    if (status.textContent!==next) status.textContent=next;
  }
  function requestGpsView(mode) {
    if (pickingDestination) endDestinationPick();
    if (mode==="driving" && gpsLocated && here && cityOn) {
      gpsSeq++;
      gpsPanelNotice="";
      startDrivingMode();
      centerStreetMap(here,18);
      paintGpsDrawer();
      return;
    }
    gpsPanelNotice="Finding your location…";
    var panel=$("sn-gps-controls");
    paintGpsDrawer();
    locate(function (point,coords) {
      if (panel && !panel.isConnected) return;
      rememberMapLocation(point);
      gpsLocated=true;
      gpsTelemetry={speed:coords.speed,heading:coords.heading};
      gpsPanelNotice="";
      if (!cityOn) openCity(point);
      paintCurrentLocation();
      centerStreetMap(point,mode==="driving"?18:17);
      discoverNearby(point);
      pullListings();
      if (mode==="driving") startDrivingMode();
      paintGpsDrawer();
    },function (error) {
      if (panel && !panel.isConnected) return;
      if (!gpsDriving) gpsLocated=false;
      gpsPanelNotice=error?.code===1 ? "Allow location access in your browser to find your position." : "GPS is unavailable. Try Recenter on me again.";
      if (here) {
        if (!cityOn) openCity(here);
        centerStreetMap(here,gpsDriving?18:16);
        gpsPanelNotice="Showing your last known location. "+gpsPanelNotice;
      }
      paintGpsDrawer();
    });
  }
  function startDrivingMode() {
    gpsDriving=true;
    gpsFollowing=true;
    if (gpsModeWatch!==null) return;
    var revision=++gpsModeRevision;
    try {
      gpsModeWatch=navigator.geolocation.watchPosition(function (fix) {
        if (revision!==gpsModeRevision || !cityOn) return;
        var point=recordGpsFix(fix.coords);
        gpsTelemetry={speed:fix.coords.speed,heading:fix.coords.heading};
        here=point;
        window.__SN_HERE=point;
        gpsPanelNotice="";
        paintCurrentLocation();
        if (gpsFollowing) centerStreetMap(point,18);
        paintGpsDrawer();
      },function (error) {
        if (revision!==gpsModeRevision) return;
        if (error.code===1) {gpsLocated=false;stopDrivingMode();}
        gpsPanelNotice=error.code===1 ? "Allow location access to resume driving mode." : "Waiting for an updated GPS position…";
        paintGpsDrawer();
      },{enableHighAccuracy:true,maximumAge:2500,timeout:15000});
    } catch {
      stopDrivingMode();
      gpsPanelNotice="Live location tracking is unavailable.";
    }
  }
  function stopDrivingMode() {
    gpsModeRevision++;
    if (gpsModeWatch!==null) navigator.geolocation.clearWatch(gpsModeWatch);
    gpsModeWatch=null;
    gpsDriving=false;
    gpsFollowing=false;
    gpsTelemetry=null;
    paintGpsDrawer();
  }
  function setGpsFollowing(follow) {
    if (!gpsDriving || gpsFollowing===follow) return;
    gpsFollowing=follow;
    if (follow && cityOn && here) centerStreetMap(here,18);
    paintGpsDrawer();
  }
  function returnToGlobal(point,keepNotice=false) {
    if (pickingDestination) endDestinationPick();
    point=point || (cityOn && map?map.getCenter():regionLevel?regionMap.getCenter():null) || here || aim || pointUnder();
    gpsSeq++;
    gpsPanelNotice="";
    leaveCityMap();
    if (regionLevel) hideRegions();
    if (!keepNotice) {
      resetMapDrawer();
      setDrawerHeight(collapsedDrawerH());
    }
    intro=false;
    aim=point || {lat:0,lng:0};
    settleTier(2,aim,true);
    paintViewBtn();
  }
  var discoveredShops = [], websiteProfiles = new Map(), websiteRetry = new Map(), enrichmentRunning = false;
  async function enrichVisibleShops() {
    if (enrichmentRunning) return;
    enrichmentRunning=true;
    try {
      for (var round=0; round<4 && cityOn && map; round++) {
        var batch=discoveredShops.filter(shop=>shop.website && !shop.externalOrdering && map.getBounds().contains([shop.lat,shop.lng]) &&
          !websiteProfiles.has(shop.id) && !(websiteRetry.get(shop.id)>Date.now())).slice(0,2);
        if (!batch.length) break;
        await Promise.all(batch.map(async function(shop){
          websiteRetry.set(shop.id,Date.now()+300000);
          var data=await fetchJson("/api/vendor-menu?vendor="+encodeURIComponent(shop.id),{signal:AbortSignal.timeout(15000)});
          if (!data?.found && !data?.registered) return;
          var profile={};
          if (data.items?.some(item=>!item.sample)) profile.menu=data.items;
          for (var key of ["logo","cover","messaging","email","phone","website","hours","streetAddress"]) if(data[key]) profile[key]=data[key];
          if (!Object.keys(profile).length) return;
          websiteProfiles.set(shop.id,profile);
          websiteRetry.delete(shop.id);
          var current=discoveredShops.find(row=>row.id===shop.id);
          if(current) Object.assign(current,profile);
          var marker=shopMarks.find(mark=>mark.options.vendorId===shop.id);
          if(current && marker && profile.logo) marker.setIcon(L.divIcon({className:"actor-pin",html:vendorLogo(current),iconSize:[32,32],iconAnchor:[16,16]}));
        }));
      }
    } finally {enrichmentRunning=false;}
  }
  var discoveredArea = "", discoveryUntil = 0, discoveryRequest = 0, scanningNearby = false, nearbyScanResults = [];
  var vendorCrawlerState="Waiting for a map area.", newsCrawlerState="Waiting for a refresh.";
  function paintCrawlerState() {
    $("sn-crawler-state").textContent="Shops: "+vendorCrawlerState+" News: "+newsCrawlerState;
    $("sn-restart-crawlers").disabled=vendorCrawlerState==="Scanning…" || newsCrawlerState==="Refreshing…";
  }
  function restartCrawlers() {
    refreshNewsDesk("events",true);
    if (cityOn && map) discoverNearby(map.getCenter(),"the map centre");
    else if (here) discoverNearby(here,"your location");
    else { vendorCrawlerState="Open a street map or use GPS to select an area."; paintCrawlerState(); }
  }
  function scanNearbyShops() {
    if (scanningNearby) return;
    scanningNearby = true;
    showDrawerPlacement("Nearby shops",'<p id="nearby-scan-status" role="status">Finding your location…</p>');
    function scanAt(point, centerLabel) {
      if (!$("nearby-scan-status")) { scanningNearby = false; return; }
      if (!cityOn || centerLabel === "your location") openCity(point);
      $("nearby-scan-status").textContent="Scanning around "+centerLabel+"…";
      discoverNearby(point,centerLabel);
    }
    if (recentGpsFix && Date.now()-gpsFixAt < 30000) return scanAt(recentGpsFix,"your location");
    locate(point=>scanAt(point,"your location"),function () {
      if (cityOn && map) scanAt(map.getCenter(),"the map centre");
      else {
        scanningNearby = false;
        if ($("nearby-scan-status")) $("nearby-scan-status").textContent="Allow GPS or open a street map, then scan again.";
      }
    });
  }
  function paintNearbyScan(rows,point,data,label) {
    if (!$("nearby-scan-status")) return;
    nearbyScanResults=rows.filter(shop=>haversineKm(point,shop)<=.501)
      .sort((a,b)=>haversineKm(point,a)-haversineKm(point,b)).slice(0,40);
    var message = nearbyScanResults.length
      ? (data?.cached ? "Showing saved listings within 500 m of " : "Showing shops within 500 m of ") + label + "."
      : data?.vendors ? "No named shops were found within 500 m." : "The shop sources could not be reached. Try scanning again.";
    if (data?.checking) message += " Checking live sources…";
    var items = nearbyScanResults.map(shop=>
      '<button type="button" class="pill" data-act="nearby-shop" data-id="'+escHtml(shop.id)+'"><div><b>'+escHtml(shop.name)+
      '</b><span>'+escHtml([shop.category,Math.round(haversineKm(point,shop)*1000)+" m"].filter(Boolean).join(" · "))+'</span></div></button>'
    ).join("");
    showDrawerPlacement("Nearby shops",'<p id="nearby-scan-status" class="note" role="status">'+escHtml(message)+'</p>'+items+
      (data?.attribution ? '<p class="note"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">'+escHtml(data.attribution)+'</a></p>' : ""));
  }
  var openedLinkedListing = false;
  function discoverNearby(pt, scanLabel) {
    var lat=pt.lat.toFixed(4), lng=pt.lng.toFixed(4), area=pt.lat.toFixed(3)+","+pt.lng.toFixed(3);
    if (!scanLabel && (scanningNearby || (area === discoveredArea && Date.now() < discoveryUntil))) return;
    var request=++discoveryRequest;
    discoveredArea = area;
    discoveryUntil = Date.now() + 300000;
    vendorCrawlerState="Loading nearby listings…";
    paintCrawlerState();
    var url = "/api/nearby-vendors?lat="+lat+"&lng="+lng+(scanLabel ? "&scan=1" : "");
    var key = "sn:nearby:v2:" + area + (scanLabel ? ":scan" : "");
    function display(rows) {
      if (request !== discoveryRequest) return;
      discoveredShops = rows.map(row => {
        var profile = websiteProfiles.get(row.id);
        return Object.assign({}, row, profile, {discovered:true, menu:row.menu?.length ? row.menu : profile?.menu || []});
      });
      if (cityOn) paintShopsOnMap();
      enrichVisibleShops();
      var listing = new URLSearchParams(location.search).get("listing");
      var selected = listing && discoveredShops.find(shop=>shop.id===listing);
      if (selected && !drawerProfile && !openedLinkedListing) {
        openedLinkedListing=true;
        openVendor(selected);
      }
    }
    var cached;
    try { cached = JSON.parse(localStorage.getItem(key)); } catch {}
    if (cached?.vendors?.length) display(cached.vendors);
    else display(discoveredShops.filter(shop => haversineKm(pt,shop) <= 1.5));
    var liveRequest = scanLabel && fetchJson(url,{cache:"no-store",signal:AbortSignal.timeout(24000)});
    fetchJson(url + "&saved=1",{signal:AbortSignal.timeout(6500)}).then(async function(data) {
      if (request !== discoveryRequest) return;
      var saved = data?.vendors?.length ? data.vendors : cached?.vendors || [];
      if (data?.vendors?.length) display(saved);
      if (saved.length) { vendorCrawlerState="Showing saved listings."; paintCrawlerState(); }
      if (scanLabel && saved.length) paintNearbyScan(saved,pt,{...data,cached:true,checking:true},scanLabel);
      if (saved.length) {
        try { localStorage.setItem(key,JSON.stringify({vendors:saved,checked:cached?.checked,attempted:cached?.attempted})); } catch {}
      }
      if (!scanLabel && saved.length && Math.max(cached?.checked || 0,cached?.attempted || 0) > Date.now()-900000) return;
      vendorCrawlerState="Scanning…";
      paintCrawlerState();
      var fresh = await (liveRequest || fetchJson(url,{signal:AbortSignal.timeout(24000)}));
      if (request !== discoveryRequest) return;
      vendorCrawlerState=fresh?.vendors?.length
        ? (fresh.cached ? "Using saved listings." : "Updated "+spaceNetDateTime(Date.now(),undefined,true)+".")
        : saved.length ? "Live scan unavailable; showing saved listings." : "No live results.";
      paintCrawlerState();
      if (!fresh?.vendors?.length) {
        if (saved.length) {
          try { localStorage.setItem(key,JSON.stringify({vendors:saved,checked:cached?.checked,attempted:Date.now()})); } catch {}
        } else discoveryUntil = Date.now()+30000;
        if (scanLabel) paintNearbyScan(saved,pt,saved.length ? {...data,cached:true} : fresh || data,scanLabel);
        return;
      }
      var rows = new Map(saved.map(row => [row.id,row]));
      fresh.vendors.forEach(row => {
        var previous = rows.get(row.id);
        var updates = Object.fromEntries(Object.entries(row).filter(([field,value]) => field !== "menu" && value != null && value !== ""));
        if (!previous?.corrected || row.corrected) {
          rows.set(row.id, {...previous, ...updates, menu:row.menu?.some(item=>!item.sample) ? row.menu : previous?.menu || row.menu || []});
        }
      });
      var vendors = Array.from(rows.values());
      try { localStorage.setItem(key,JSON.stringify({vendors,checked:fresh.cached ? cached?.checked : Date.now(),attempted:Date.now()})); } catch {}
      display(vendors);
      if (scanLabel) paintNearbyScan(vendors,pt,fresh,scanLabel);
    }).finally(function () { if (scanLabel) scanningNearby=false; });
  }
  var streetLayer;
  var mapBrightness = 100;
  try {
    var storedBrightness = Number(localStorage.getItem("sn:map-brightness") || mapBrightness);
    if (Number.isFinite(storedBrightness)) mapBrightness = Math.max(35, Math.min(120, Math.round(storedBrightness)));
  } catch (e) {}
  function applyMapBrightness() {
    document.documentElement.style.setProperty("--map-brightness", mapBrightness + "%");
  }
  function manualStreetView() {
    routeFreeZoom=true;
    setGpsFollowing(false);
  }
  function setStreetLayer() {
    if (!map) return;
    if (streetLayer) return;
    streetLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom:19,minZoom:flatMapOptions.minZoom,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
  }
  function openCity(pt,zoom) {
    if(regionLevel)hideRegions();
    if (!pt || !isFinite(pt.lat) || !isFinite(pt.lng)) return;
    if (cityTaskArea && !cityTaskArea.bounds.contains([pt.lat,pt.lng])) cityTaskArea=null;
    aim = { lat: pt.lat, lng: pt.lng };
    var el = $("city");
    if (!el || typeof L === "undefined") return;
    tierI = 4;
    cityOn = true;
    $("sn-news").hidden = true;
    stopNews();
    intro = false;
    fly = null;
    el.classList.add("on");
    if (!map) {
      map = L.map(el,{...flatMapOptions,maxZoom:19}).setView([pt.lat,pt.lng],zoom ?? 16);
      setStreetLayer();
      bindFlatZoom(map,el);
      el.addEventListener("dblclick",manualStreetView,true);
      el.addEventListener("keydown",event=>{
        if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","+","-","="].includes(event.key)) manualStreetView();
      },true);
      map.on("dragstart boxzoomstart",manualStreetView);
      map.on("click", function (e) {
        if (pickingDestination) { nameDestination(e.latlng); return; }
        if (chooseWorkspacePoint(e.latlng) || radarSelectedLine) return;
        resetMapDrawer();
        setDrawerHeight(collapsedDrawerH());
      });
      map.on("moveend", function () {
        if (!cityOn) return;
        if (map.getZoom()>=12) {
          discoverNearby(map.getCenter());
          enrichVisibleShops();
        }
        paintCityRadar();
        refreshFleetMap();
        queueTaskAreaRefresh();
      });
      var hold = 0, holdPt = null;
      el.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        if (!map || pickingDestination || drawerPointPicker || e.button !== 2 || e.pointerType === "touch") return;
        var ll = map.mouseEventToLatLng(e);
        if (ll) listAt({ lat: ll.lat, lng: ll.lng });
      });
      el.addEventListener("pointerdown", function (e) {
        if (pickingDestination || drawerPointPicker || radarRouteList || e.button || !e.isPrimary || e.target.closest(".leaflet-interactive")) {
          cancelHold();
          return;
        }
        cancelHold();
        holdPt = e;
        hold = setTimeout(function () {
          if (!map || !holdPt) return;
          var ll = map.mouseEventToLatLng(holdPt);
          if (ll) listAt({ lat: ll.lat, lng: ll.lng });
        }, 500);
      });
      function cancelHold() { if (hold) { clearTimeout(hold); hold = 0; } }
      el.addEventListener("pointerup", cancelHold);
      el.addEventListener("pointercancel", cancelHold);
      el.addEventListener("pointermove", function (e) {
        if (holdPt && Math.hypot(e.clientX - holdPt.clientX, e.clientY - holdPt.clientY) > 12) cancelHold();
      });
    } else {
      map.stop().setView([pt.lat,pt.lng],zoom ?? Math.max(14,map.getZoom() || 16),{animate:false});
    }
    paintCurrentLocation();
    paintShopsOnMap();
    paintActorsOnMap();
    paintOrderMapPins();
    refreshFleetMap();
    discoverNearby(pt);
    paintCityRadar();
    paintViewBtn();
    setTimeout(function () { if (map && cityOn) map.invalidateSize({animate:false,pan:false}); paintCityRadar(); }, 80);
  }
  function mapLocationPin(layer, click) {
    return L.marker([here.lat,here.lng],{
      icon:L.divIcon({className:"sn-self-pin",html:"<span></span>",iconSize:[20,20],iconAnchor:[10,10]}),
      title:"Your location",alt:"Your location",zIndexOffset:440,bubblingMouseEvents:false
    }).addTo(layer).on("click",click);
  }
  function paintCurrentLocation() {
    if (!here || !Number.isFinite(here.lat) || !Number.isFinite(here.lng)) return;
    var point=[here.lat,here.lng];
    if (regionLevel && regionMap) {
      if (!regionalYouMark) regionalYouMark=mapLocationPin(regionMap,openGpsDrawer);
      else if (!regionalYouMark.getLatLng().equals(point)) regionalYouMark.setLatLng(point);
    }
    if (!cityOn || !map) return;
    if (!youMark) youMark=mapLocationPin(map,function (e) {
      if (chooseWorkspacePoint(e.latlng)) return;
      if (pickingDestination) {nameDestination(e.latlng);return;}
      var delivery=trackingAccount===checkoutAccount() && trackedOrders.find(row=>["paid","accepted"].includes(row.state));
      if (delivery) openTrackedOrder(delivery.id);
      else if (!openOwnProfile() && window.SNAuth) SNAuth.open();
    });
    else if (!youMark.getLatLng().equals(point)) youMark.setLatLng(point);
    if (gpsShowAccuracy && Number.isFinite(here.accuracy) && here.accuracy>0) {
      if (!gpsAccuracyCircle) {
        gpsAccuracyCircle=L.circle(point,{radius:here.accuracy,color:"#6bdcff",weight:1,fillOpacity:.07,opacity:.62,interactive:false}).addTo(map);
      } else {
        if (!gpsAccuracyCircle.getLatLng().equals(point)) gpsAccuracyCircle.setLatLng(point);
        if (gpsAccuracyCircle.getRadius()!==here.accuracy) gpsAccuracyCircle.setRadius(here.accuracy);
      }
    } else if (gpsAccuracyCircle) {
      gpsAccuracyCircle.remove();
      gpsAccuracyCircle=null;
    }
  }
  function leaveCityMap() {
    if (!cityOn) return;
    gpsLocated=false;
    cityOn=false;
    stopDrivingMode();
    clearCityRadar();
    $("city").classList.remove("on");
  }
  function closeCity() {
    if (!cityOn) return;
    resetMapDrawer();
    setDrawerHeight(collapsedDrawerH());
    if (pickingDestination) { endDestinationPick(); resumeCheckout(); }
    var center = map.getCenter();
    aim = { lat: center.lat, lng: center.lng };
    leaveCityMap();
    var f = face(aim);
    cam.yaw = f.yaw;
    cam.pitch = f.pitch;
    cam.dist = TIERS[3].dist;
    tierI = 3;
    tierLock = Date.now() + 450;
    showRegions(aim,eventCountry(aim));

    paintViewBtn();
  }
  function plotIdFor(pt) {
    return "p" + Number(pt.lat).toFixed(5) + "_" + Number(pt.lng).toFixed(5);
  }
  function architectZoom() {
    var z = 16;
    try { if (map && cityOn && typeof map.getZoom === "function") z = map.getZoom(); } catch (e) {}
    if (!isFinite(z)) z = 16;
    return Math.max(12, Math.min(19, Math.round(z)));
  }
  function architectUrl(pt) {
    var lat = Number(pt.lat), lon = Number(pt.lng);
    var z = architectZoom();
    var plot = plotIdFor(pt);
    var q = "from=spacenet"
      + "&lat=" + lat.toFixed(6)
      + "&lon=" + lon.toFixed(6)
      + "&zoom=" + z
      + "&plot=" + encodeURIComponent(plot);
    return "https://architect.astranov.eu/?" + q;
  }
  function markPlot(pt) {
    if (!map || typeof L === "undefined" || !pt) return;
    if (plotMark) try { map.removeLayer(plotMark); } catch (e) {}
    plotMark = L.circleMarker([pt.lat, pt.lng], {
      radius: 10, color: "#4df0ff", fillColor: "#1a3cff", fillOpacity: 0.85, weight: 2
    }).bindTooltip("PLOT", { direction: "top" }).addTo(map);
  }
  function openArchitectAt(pt) {
    if (!pt || !isFinite(pt.lat) || !isFinite(pt.lng)) return;
    var url = architectUrl(pt);
    say("Opening Architect…");
    try { location.assign(url); } catch (e) { location.href = url; }
  }
  var drawerPlacement = "";
  var drawerBeforePlacement = null;
  var drawerPointPicker = null;
  var workspace;
  function resetMapDrawer() {
    if (drawerPointPicker) {
      drawerPointPicker = null;
      $("city").classList.remove("picking-workspace-point");
    }
    closeResourceMonitor();
    if (radarExpanded) closeRadar();
    radarReturn=null;
    $("radar-return").hidden=true;
    drawerProfile = null;
    drawerAI = false;
    drawerHome = false;
    drawerNews = "";
    if (newsSelection) stopNews();
    hiddenOfferId = offerActiveId;
    $("logo").setAttribute("aria-expanded", "false");
    clearDrawerPlacement();
    closeSheet();
    $("sn-sheet-card").replaceChildren();
    $("sheet").scrollTop = 0;
  }
  function pickWorkspacePoint(instruction, finish) {
    if (!cityOn) openCity(here || aim || {lat:36.434,lng:28.226});
    resetMapDrawer();
    drawerPointPicker = finish;
    $("city").classList.add("picking-workspace-point");
    setDrawerHeight(collapsedDrawerH());
    say(instruction);
  }
  function chooseWorkspacePoint(point) {
    if (captureMapSpacePoint(point)) return true;
    if (!drawerPointPicker) return false;
    var finish = drawerPointPicker;
    resetMapDrawer();
    finish({ lat:point.lat, lng:point.lng });
    return true;
  }
  function openWorkspacePeer(target,name,header) {
    showDrawerPlacement(name,(header || "") + workspace.section(target,name));
  }
  function showDrawerPlacement(title, content, compact) {
    var backToRadar=radarReturn;
    resetMapDrawer();
    if (backToRadar?.account===checkoutAccount()) {radarReturn=backToRadar;$("radar-return").hidden=false;}
    if (!drawerPlacement) drawerBeforePlacement = { height: drawerH, scroll: $("sheet").scrollTop };
    drawerPlacement = '<section class="drawer-profile drawer-placement">' +
      '<header><h2>' + escHtml(title) + '</h2><button class="sheet-x" type="button" data-act="placement-close" aria-label="Close map actions">×</button></header>' +
      content + '</section>';
    if ($("sn-sheet").classList.contains("on")) closeSheet();
    else paintDrawerContent();
    $("sheet").scrollTop = 0;
    if (compact==="docked") {
      drawerBeforePlacement={height:collapsedDrawerH(),scroll:0};
      setDrawerHeight(collapsedDrawerH());
    } else if (compact) {
      drawerBeforePlacement={height:collapsedDrawerH(),scroll:0};
      fitPendingDrawer($("sheet").firstElementChild);
    }
    else setDrawerHeight(Math.max(offerDrawerH(), drawerH));
  }
  function clearDrawerPlacement() {
    clearMapSpaceView();
    drawerPlacement = "";
    drawerBeforePlacement = null;
    if (map && plotMark) {
      map.removeLayer(plotMark);
      plotMark = null;
    }
  }
  function dismissDrawerPlacement() {
    var previous = drawerBeforePlacement;
    clearDrawerPlacement();
    paintDrawerContent();
    setDrawerHeight(previous ? previous.height : collapsedDrawerH());
    if (drawerH<=collapsedDrawerH()+8 && (!$("sn-delivery-attention").hidden || !$("sn-order-guidance").hidden || !$("sn-system-notice").hidden)) fitPendingDrawer();
    $("sheet").scrollTop = previous ? previous.scroll : 0;
  }
  function listAt(pt) {
    if (!pt || !isFinite(pt.lat) || !isFinite(pt.lng)) return;
    listPt = { lat: pt.lat, lng: pt.lng };
    listAlt = altitudeFromDist(cam.dist);
    if (!cityOn) openCity(pt);
    showDrawerPlacement("Place a pin", Object.keys(testRoles).map(function(role) {
      return '<button type="button" class="sheet-go" data-act="insert-actor" data-role="'+role+'">'+actorIcons[role]+' List '+testRoles[role].toLowerCase()+'</button>';
    }).join(" "));
  }
  var testRoles = { vendor: "Vendor", driver: "Driver", client: "Client", delivery_services: "Delivery service", post: "News" };
  var actorIcons = { vendor: "🏪", delivery_services: "📦", driver: "🚚", client: "🏠", post: "📰" };
  var testOrder = null;
  var deliverySelection = new Set();
  var testOrderQueue = [];
  function placeTestPin(role, current) {
    if (!Object.hasOwn(testRoles, role)) role = "vendor";
    var pins = loadTestPins();
    var pin = current && pins.find(row => row.id === current.id);
    if (!pin) {
      if (!listPt) return;
      pin = { id: "test-" + crypto.randomUUID(), lat:listPt.lat, lng:listPt.lng, test:true, quick:true };
      pins.unshift(pin);
    }
    if (!pin.name || pin.name === testRoles[pin.role]) pin.name = testRoles[role];
    pin.role = role;
    pin.accountId = checkoutAccount() || undefined;
    if (isVendorRole(role) && !pin.menu) pin.menu = role === "vendor" ? starterProducts.map(item => ({...item})) : [{name:"City delivery",price:3}];
    if (!updateTestPins(pins,true)) return;
    localStorage.setItem("sn:pin-role",role);
    openActorSheet(pin);
  }
  function publishQuickVendor() {
    if (!vendor?.quick || !signed()) return;
    persistListing({id:vendor.id,kind:"shop",name:vendor.name,lat:vendor.lat,lng:vendor.lng,
      how:"admin-put",shop:{quickCheckout:true,menu:vendor.menu || []}});
  }
  function loadTestPins() {
    try { return JSON.parse(localStorage.getItem("sn:quick-pins") || "[]"); }
    catch { return []; }
  }
  function updateTestPins(pins, keepSheet) {
    try {
      localStorage.setItem("sn:quick-pins", JSON.stringify(pins));
    } catch (e) {
      if (drawerPlacement) showDrawerPlacement("Test pins", '<p class="note">This browser could not save the pins.</p>');
      else openSheet("Test pins", '<p class="note">This browser could not save the pins.</p>');
      return;
    }
    if (map && plotMark) {
      map.removeLayer(plotMark);
      plotMark = null;
    }
    paintActorsOnMap();
    if (!keepSheet) closeSheet();
    return true;
  }
  function isVendorRole(role) {
    return role === "vendor" || role === "delivery_services";
  }
  function insertActor(role) {
    if (!signed()) { needLogin("LOGIN to insert."); return; }
    if (!listPt) { say("Hold a map spot first."); return; }
    role = role === "driver" || role === "client" || role === "vendor" || role === "delivery_services" ? role : "vendor";
    var nameEl = null;
    var label = role === "delivery_services" ? "DELIVERY SERVICES" : role.toUpperCase();
    var ph = role === "delivery_services"
      ? "Courier / platform city office name"
      : (role === "vendor" ? "Shop / Google Business name" : role === "driver" ? "Driver name" : "Client / house name");
    showDrawerPlacement("NAME · " + label,
      '<p class="note">' + (role === "delivery_services"
        ? "Same UX as restaurant vendors — sells delivery, not products. DoorDash/DH list as this type."
        : ("Name this " + role + " at " + listPt.lat.toFixed(5) + ", " + listPt.lng.toFixed(5))) + "</p>" +
      '<input id="sn-actor-name" class="field" placeholder="' + ph + '" />' +
      (isVendorRole(role) ? '<input id="sn-actor-gbp" class="field" placeholder="Google Business Profile URL or place id" />' : "") +
      '<button type="button" class="sheet-go primary" data-act="save-actor" data-role="' + role + '">SAVE · VERIFY</button>' +
      '<button type="button" class="sheet-go" data-act="placement-close">CANCEL</button>');
    nameEl = $("sn-actor-name");
    if (nameEl) nameEl.focus();
  }
  function saveActor(role) {
    if (!signed() || !listPt) return;
    role = role === "driver" || role === "client" || role === "vendor" || role === "delivery_services" ? role : "vendor";
    var nm = $("sn-actor-name");
    var name = nm ? String(nm.value || "").trim() : "";
    if (!name) { say("Name required."); return; }
    var gbp = $("sn-actor-gbp");
    var gbpVal = gbp ? String(gbp.value || "").trim() : "";
    var actor = {
      id: (role === "delivery_services" ? "ds" : role[0]) + Date.now().toString(36),
      role: role,
      kind: role,
      vendor_type: isVendorRole(role) ? role : undefined,
      name: name.slice(0, 80),
      lat: listPt.lat,
      lng: listPt.lng,
      gbp: gbpVal,
      accountId: checkoutAccount(),
      owner: true,
      t: Date.now()
    };
    var ok = verifyActor(actor);
    if (!ok.ok) {
      showDrawerPlacement("VERIFY · " + (role === "delivery_services" ? "DELIVERY SERVICES" : role.toUpperCase()),
        '<p class="note">' + ok.msg + "</p>" +
        (isVendorRole(role) ? '<input id="sn-actor-gbp" class="field" placeholder="Google Business Profile URL" value="' + String(gbpVal).replace(/"/g, "") + '" />' : "") +
        '<button type="button" class="sheet-go primary" data-act="retry-verify" data-role="' + role + '" data-name="' + name.replace(/"/g, "") + '">RETRY VERIFY</button>' +
        '<button type="button" class="sheet-go" data-act="placement-close">CANCEL</button>');
      return;
    }
    actor.verified = true;
    var rows = loadActors();
    rows.unshift(actor);
    saveActors(rows);
    if (isVendorRole(role)) {
      shops.unshift({
        id: actor.id,
        name: actor.name,
        lat: actor.lat,
        lng: actor.lng,
        kind: role,
        phone: "",
        src: "listed",
        gbp: actor.gbp,
        role: role,
        vendor_type: role,
        menu: role === "delivery_services"
          ? [{ name: "City delivery", price: "3", note: "Overflow / zone rate", hours: "24/7", stock: "in" }]
          : undefined
      });
      shops = uniqPlaces(shops);
    }
    persistListing({ id: actor.id, kind: role, name: actor.name, lat: actor.lat, lng: actor.lng, gbp: actor.gbp, vendor_type: actor.vendor_type });
    paintActorsOnMap();
    paintShopsOnMap();
    clearDrawerPlacement();
    closeSheet();
    say((role === "delivery_services" ? "DELIVERY SERVICES" : role.toUpperCase()) + " verified · tap pin to start a transaction.");
    startTransaction(actor);
  }
  function verifyActor(actor) {
    loadVerify();
    if (!actor) return { ok: false, msg: "Missing actor." };
    if (actor.role === "vendor" || actor.role === "delivery_services") {
      var gbp = String(actor.gbp || "").trim();
      if (!gbp || !/(google\.|g\.page|maps\.app|business\.site|goo\.gl|g\.co|maps\.|place_id:|cid=)/i.test(gbp) && gbp.length < 8) {
        return { ok: false, msg: (actor.role === "delivery_services" ? "Delivery services" : "Vendors") + " verify via Google Business Profile. Paste the GBP / Maps link." };
      }
      verifyState.vendor = true; saveVerify();
      return { ok: true };
    }
    if (actor.role === "client") {
      if (!here || haversineKm(here, actor) > 0.35) {
        return { ok: false, msg: "House / client verify needs your GPS at the plot. Tap GPS, then retry." };
      }
      verifyState.client = true; saveVerify();
      return { ok: true };
    }
    if (actor.role === "driver") {
      ensureDriverGps();
      if (!here) return { ok: false, msg: "Drivers verify by keeping GPS open. Tap GPS and leave it on." };
      verifyState.driver = true; saveVerify();
      return { ok: true };
    }
    return { ok: false, msg: "Unknown role." };
  }
  var dispatchFix, recentGpsFix, gpsFixAt = 0;
  function recordGpsFix(coords) {
    recentGpsFix = dispatchFix = {lat:coords.latitude,lng:coords.longitude,accuracy:coords.accuracy};
    gpsFixAt = Date.now();
    return recentGpsFix;
  }
  function ensureDriverGps() {
    if (gpsWatchId != null || !navigator.geolocation) return;
    try {
      gpsWatchId = navigator.geolocation.watchPosition(function (pos) {
        if (!pos || !pos.coords) return;
        var firstFix=!dispatchFix;
        here = recordGpsFix(pos.coords);
        window.__SN_HERE = here;
        if(firstFix && driverAvailable()) refreshDispatch();
        paintCurrentLocation();
        paintGpsDrawer();
      }, function () {
        if (Date.now()-gpsFixAt > 60000) dispatchFix=null;
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    } catch (e) {}
  }
  function startTransaction(actor) {
    if (!actor) return;
    if (!signed()) { needLogin("LOGIN to start a transaction."); return; }
    vendor = null; drop = null;
    if (actor.role === "vendor" || actor.role === "delivery_services" || actor.kind === "vendor" || actor.kind === "shop" || actor.kind === "delivery_services") {
      var ds = actor.role === "delivery_services" || actor.kind === "delivery_services" || actor.vendor_type === "delivery_services";
      vendor = {
        name: actor.name,
        lat: actor.lat,
        lng: actor.lng,
        kind: ds ? "delivery_services" : "vendor",
        vendor_type: ds ? "delivery_services" : "vendor",
        phone: actor.phone || "",
        menu: actor.menu || (ds
          ? [{ name: "City delivery", price: "3", note: "Capacity / zone", hours: "24/7", stock: "in" }]
          : [{ name: "Order", price: "12", note: "Walkthrough" }]),
        gbp: actor.gbp
      };
      openVendor(vendor);
      say(ds ? "Transaction · delivery services (same UX as food). Set drop, then SEND." : "Transaction · vendor. Set drop (TO MY GPS), then SEND.");
      return;
    }
    if (actor.role === "client" || actor.kind === "client" || actor.kind === "drop") {
      drop = { lat: actor.lat, lng: actor.lng, name: actor.name };
      if (!vendor && shops[0]) vendor = shops[0];
      if (!vendor) {
        return;
      }
      showQuote();
      say("Transaction · client drop set. Confirm quote to walk the flow.");
      return;
    }
    if (actor.role === "driver" || actor.kind === "driver") {
      ensureDriverGps();
      openSheet("DRIVER · TX",
        '<p class="note">' + String(actor.name).replace(/[<>]/g, "") + " · GPS must stay open for verify.</p>" +
        '<button type="button" class="sheet-go primary" data-act="drv-walk">WALK DELIVERY FLOW</button>' +
        '<button type="button" class="sheet-go" data-act="peer-msg" data-id="' + actor.id + '">MESSAGE</button>');
      say("Transaction · driver. Walk a delivery or message.");
    }
  }
  function openPeerMessage(actor) {
    if (!actor) return;
    if (!signed()) { needLogin("LOGIN to message."); return; }
    peerThread = actor;
    openSheet("MESSAGE · " + String(actor.name || "peer").slice(0, 24).toUpperCase(),
      '<p class="note">Peer channel — for user-to-user issues. Product bugs go to AI Support (Cursor).</p>' +
      '<textarea id="sn-peer-msg" class="field" placeholder="Message ' + String(actor.name || "peer").replace(/"/g, "") + '"></textarea>' +
      '<button type="button" class="sheet-go primary" data-act="peer-send" data-id="' + actor.id + '">SEND PEER MSG</button>' +
      '<button type="button" class="sheet-go" data-act="close">HIDE</button>');
    var ta = $("sn-peer-msg");
    if (ta) ta.focus();
  }
  function sendPeerMessage(id) {
    var actor = loadActors().filter(function (a) { return String(a.id) === String(id); })[0] || peerThread;
    var ta = $("sn-peer-msg");
    var msg = ta ? String(ta.value || "").trim() : "";
    if (!msg) { say("Type a peer message."); return; }
    if (!actor) { say("No peer selected. Tap a pin on the map."); return; }
    try {
      var box = JSON.parse(localStorage.getItem("sn:peer-msg") || "[]") || [];
      box.unshift({ id: "m" + Date.now().toString(36), to: actor.id, toName: actor.name, role: actor.role, text: msg.slice(0, 1000), t: Date.now() });
      localStorage.setItem("sn:peer-msg", JSON.stringify(box.slice(0, 200)));
    } catch (e) {}
    closeSheet();
    say("Peer message to " + actor.name + " saved on-device.");
  }
  var testVendorBrands = [
    { logo: "pizzeria", photo: "pizza" }, { logo: "cafe", photo: "coffee" }, { logo: "taproom", photo: "beer" }
  ];
  function vendorBrand(row) {
    var name = row.name || "Vendor";
    var hash = Array.from(row.id || name).reduce(function (n, ch) { return (n * 31 + ch.codePointAt(0)) >>> 0; }, 0);
    var seed = row.brandIndex == null ? hash : row.brandIndex;
    var preset = testVendorBrands[seed % testVendorBrands.length];
    if (row.test) return {
      logo: row.logo || "/js/spacenet/assets/vendors/" + preset.logo + ".webp",
      photo: "/js/spacenet/assets/products/" + preset.photo + ".webp",
      phone: row.phone == null ? "+1 202-555-01" + String(seed % 100).padStart(2, "0") : row.phone
    };
    var logo = row.logo || row.photo || row.image || "";
    return { logo: /^https:\/\//i.test(logo) ? logo : "", phone: row.phone || "", hash: hash };
  }
  function vendorLogo(row) {
    var brand = vendorBrand(row);
    if (brand.logo && /^(https:\/\/|\/js\/spacenet\/assets\/|data:image\/jpeg;base64,)/.test(brand.logo)) {
      return '<img class="vendor-logo" src="' + escHtml(brand.logo) + '" alt="">';
    }
    var initials = (row.name || "Vendor").trim().split(/\s+/).slice(0, 2).map(function (word) { return Array.from(word)[0] || ""; }).join("");
    return '<span class="vendor-logo vendor-initials" style="--vendor-hue:' + (brand.hash % 360) + '">' + escHtml(initials.toUpperCase()) + '</span>';
  }
  function vendorContact(row) {
    var phone = vendorBrand(row).phone;
    return '<p class="profile-contact">' +
      (phone ? '<a href="tel:' + escHtml(phone.replace(/[^+\d]/g, "")) + '">' + escHtml(phone) + '</a>' : 'Phone unavailable') +
      (row.email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(row.email) ? ' · <a href="mailto:'+escHtml(row.email)+'">'+escHtml(row.email)+'</a>' : '') +
      (row.messaging && /^https:\/\/(wa\.me|api\.whatsapp\.com|m\.me|t\.me)\//i.test(row.messaging) ? ' · <a target="_blank" rel="noopener" href="'+escHtml(row.messaging)+'">Website messaging</a>' : '') +
      (row.streetAddress ? ' · '+escHtml(row.streetAddress) : '') + (row.hours ? ' · '+escHtml(row.hours) : '') +
      (row.website && /^https?:\/\//i.test(row.website) ? ' · <a href="'+escHtml(row.website)+'" target="_blank" rel="noopener">Website</a>' : '') +
      (row.test && row.phone == null ? ' <small>Test number</small>' : '') + '</p>';
  }
  function editTestVendorProfile() {
    var current = drawerProfile && drawerProfile.actor;
    if (!current || !current.test) return;
    var isVendor = current.role === "vendor";
    openSheet(isVendor ? "Vendor profile" : "Edit profile", '<form id="test-vendor-profile" class="test-form">' +
      '<label>' + (isVendor ? 'Vendor name' : 'Name') + '<input class="field" required maxlength="80" name="name" value="' + escHtml(current.name) + '"></label>' +
      (isVendor ? '<label>Contact number<input class="field" type="tel" maxlength="35" name="phone" value="' + escHtml(vendorBrand(current).phone) + '"></label>' : '') +
      '<label>' + (isVendor ? 'Logo' : 'Profile picture') + '<input class="field" type="file" accept="image/*" name="logo"></label>' +
      '<label>Cover photo<input class="field" type="file" accept="image/*" name="cover"></label>' +
      '<p class="note" role="alert"></p><button class="sheet-go primary">Save profile</button> ' +
      '<button type="button" class="sheet-go" data-act="close">Back</button></form>');
    $("test-vendor-profile").addEventListener("submit", async function (e) {
      e.preventDefault();
      var form = e.currentTarget;
      var data = new FormData(form);
      var button = form.querySelector("button");
      var name = data.get("name").trim(), phone = String(data.get("phone") || "").trim();
      if (!name || (phone && !/^\+?[0-9 ()-]{7,35}$/.test(phone))) {
        form.querySelector('[role="alert"]').textContent = "Enter a vendor name and a valid contact number.";
        return;
      }
      button.disabled = true;
      try {
        var photos = await Promise.all([menuPhoto(data.get("logo")), menuPhoto(data.get("cover"))]);
        if (!form.isConnected) return;
        var pins = loadTestPins(), pin = pins.find(function (row) { return row.id === current.id; });
        if (!pin) return;
        pin.name = name;
        if (isVendor && phone !== vendorBrand(current).phone) pin.phone = phone;
        if (photos[0]) pin[isVendor ? "logo" : "profile"] = photos[0];
        if (photos[1]) pin.cover = photos[1];
        if (updateTestPins(pins, true)) {
          if (isVendor && vendor && profileId(vendor) === profileId(pin)) { vendor = pin; renderVendorShop(); }
          else openActorSheet(pin);
        }
      } catch (error) {
        form.querySelector('[role="alert"]').textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }
  function paintActorsOnMap() {
    if (!map || typeof L === "undefined") return;
    actorMarks.forEach(function (m) { try { map.removeLayer(m); } catch (e) {} });
    actorMarks = [];
    var rows = loadActors().filter(function (actor) {
      return !isVendorRole(actor.role) || !shopMarks.some(function (mark) { return mark.options.vendorId === actor.id; });
    });
    rows.concat(loadTestPins(), savedDeliveryLocations()).forEach(function (a) {
      if (a && (a.role === "client" || a.role === "driver") && a.accountId && a.accountId !== checkoutAccount() && !isRoleOwner()) return;
      if (!a || !isFinite(a.lat) || !isFinite(a.lng)) return;
      var icon = isVendorRole(a.role) ? vendorLogo(a) : '<span aria-hidden="true">' + (actorIcons[a.role] || actorIcons.vendor) + '</span>';
      var title = (testRoles[a.role] || "Delivery service") + " · " + a.name;
      var mark = L.marker([a.lat, a.lng], {
        title: title, alt: title,
        icon: L.divIcon({
          className: "actor-pin" + (a.test ? " test-pin" : ""),
          html: icon,
          iconSize: [32, 32], iconAnchor: [16, 16]
        })
      });
      mark.bindTooltip(function () {
        var label = document.createElement("span");
        label.textContent = title;
        return label;
      }, { direction: "top" });
      mark.on("click", function (e) {
        if (e && e.originalEvent) L.DomEvent.stop(e.originalEvent);
        if (chooseWorkspacePoint(e.latlng)) return;
        if (pickingDestination) { nameDestination(e.latlng); return; }
        openActorSheet(a);
      });
      mark.addTo(map);
      mark.options.notificationKey=a.accountId || a.id;
      actorMarks.push(mark);
      paintNoticePin(mark);
    });
  }
  var drawerProfile = null;
  var nearbyPosts = [];
  var postsArea = "", postsFreshUntil = 0, postsRequest = 0;
  function profileId(actor) {
    return String(actor.id || (actor.name + ":" + actor.lat + "," + actor.lng));
  }
  function profileRole(actor) {
    if (actor.self && actor.role==="owner") return "Owner";
    if (actor.self && actor.role==="admin") return "Administrator";
    if (actor.role === "post") return "News";
    if (actor.role === "delivery_services" || actor.kind === "delivery_services") return "Delivery service";
    if (actor.role === "driver" || actor.kind === "driver") return "Driver";
    if (actor.role === "client" || actor.kind === "drop" || actor.savedDelivery) return "Client";
    return "Vendor";
  }
  function profileImage(value) {
    return typeof value === "string" && /^(https:\/\/|\/js\/spacenet\/assets\/|data:image\/jpeg;base64,)/i.test(value) ? value : "";
  }
  function profileRows(key, actor) {
    try {
      var rows = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(rows) ? rows.filter(function (row) { return row && row.profile === profileId(actor); }) : [];
    } catch (e) { return []; }
  }
  function profileUpdates(actor) {
    var remote = nearbyPosts.filter(function (post) {
      return String(post.peer || "") === profileId(actor) || (actor.peer && post.peer === actor.peer);
    });
    var posts = (Array.isArray(actor.posts) ? actor.posts : []).concat(remote, profileRows("sn:profile-posts", actor));
    return posts.filter(function (post) { return post && (post.text || post.note || post.title); })
      .sort(function (a, b) { return new Date(b.t || 0) - new Date(a.t || 0); }).slice(0, 12);
  }
  var profileOrderState = null;
  function loadProfileOrders(actor, history, offset) {
    var token = authToken();
    if (!token || (!actor.self && !profileIsVendor(actor))) return;
    var state = { id: profileId(actor), token: token, pending: true, history: history, offset: offset || 0 };
    profileOrderState = state;
    paintDrawerContent();
    var params = new URLSearchParams({ offset: state.offset });
    if (!actor.self) params.set("vendor", state.id);
    fetchJson("/api/profile-orders?" + params, { headers: { Authorization: "Bearer " + token } }).then(function (data) {
      if (profileOrderState !== state || token !== authToken()) return;
      state.pending = false;
      state.data = data && Array.isArray(data.items) ? data : null;
      paintDrawerContent();
    });
  }
  function profileOrdersFor(actor) {
    var state = profileOrderState;
    return state && state.id === profileId(actor) && state.token === authToken() ? state : null;
  }
  function orderHistoryMarkup(actor, state) {
    var data = state.data;
    return '<article class="drawer-profile"><section class="profile-section">' +
      '<button type="button" class="sheet-go" data-act="profile-main" aria-label="Back to profile">← Back</button>' +
      '<h2>' + escHtml(actor.name) + ' · Order history</h2>' +
      (state.pending ? '<p class="note">Loading orders…</p>' : !data ? '<p class="note">Order history unavailable.</p>'
        : data.items.map(function (row) {
          return '<div class="profile-entry"><b>' + escHtml(row.vendor_name || "Order") +
            '</b><p>' + escHtml(row.status) + (row.test ? ' · Test' : '') + '</p><time>' +
            escHtml(transactionDate(row.created_at)) + '</time></div>';
        }).join("") || '<p class="note">No orders yet.</p>') +
      (state.offset ? '<button type="button" class="sheet-go" data-act="profile-page" data-i="' + Math.max(0, state.offset - 30) + '">Previous</button>' : '') +
      (data && data.count > state.offset + 30 ? '<button type="button" class="sheet-go" data-act="profile-page" data-i="' + (state.offset + 30) + '">Next</button>' : '') +
      '</section></article>';
  }
  function developerMarkup(data) {
    const repo="https://github.com/notisastranov/astranov.eu";
    const link=(path,label)=>'<a class="sheet-go" target="_blank" rel="noopener noreferrer" href="'+repo+path+'">'+label+'</a>';
    const control=(op,label,id="")=>'<button type="button" class="sheet-go" data-act="dev-'+op+'" data-id="'+escHtml(id)+'">'+label+'</button>';
    const value=n=>Number(n).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:8})+" AV€";
    const submissions=data.work.map(w=>{
      let review="";
      if (data.owner && !w.mine && w.state==="submitted") {
        review='<p>Only approve work used for every order in the chosen payment flow. Rewards start on future sales.</p>'+
          '<label>Attribution <select class="field" required><option value="">Choose flow</option><option value="prepaid">Prepaid</option>'+
          '<option value="collection">Pay on delivery</option></select></label><div>'+
          control("approve","Verify PR and approve",w.id)+control("decline","Decline",w.id)+'</div>';
      }
      if (data.owner && w.state==="approved") review=control("retire","End future rewards",w.id);
      return '<article class="profile-entry">'+link("/pull/"+Number(w.pr),"PR #"+Number(w.pr))+" @"+escHtml(w.login)+
        ' · '+escHtml(w.state)+(w.stream?" · "+(w.stream==="collection"?"Pay on delivery":"Prepaid"):"")+
        '<p>'+escHtml(w.summary)+'</p><time>'+spaceNetDateTime(w.submitted)+'</time>'+review+'</article>';
    }).join("");
    return '<div id="sn-developers"><section class="profile-section">'+control("back","Back to account")+control("home","Refresh")+
      '<p class="note" role="status" id="sn-dev-status"></p><h3>Build SpaceNet</h3>'+
      '<p>Choose an issue, fork the code and open a pull request against main. Use your own editor and AI accounts. You pay your providers directly.</p>'+
      link("/issues","Find work")+link("/fork","Fork project")+link("/compare","Open a PR")+
      '<p class="note">From every 100 AV€ of eligible sales, SpaceNet collects 3 AV€. Approved developers share 1 AV€ and SpaceNet keeps 2 AV€. Wallets are credited daily at 00:00 Greece time. Test orders and refunds earn nothing.</p></section>'+
      (data.owner ? "" : !data.login ?
      '<form class="profile-section" data-dev="join"><label>Your GitHub username<input class="field" name="login" required maxlength="39" autocomplete="off" pattern="[A-Za-z0-9][A-Za-z0-9\\-]{0,38}"></label>'+
      '<button class="sheet-go" type="submit">Join as a developer</button></form>' :
      '<section class="profile-section"><h3>Rewards · @'+escHtml(data.login)+'</h3><p>'+value(data.earned)+' earned · '+Number(data.orders)+' sales · '+value(data.credited)+' credited</p>'+
      (!data.work.some(w=>w.state==="submitted" || w.state==="approved")?
        '<details><summary>Correct GitHub username</summary><form data-dev="join"><input class="field" name="login" aria-label="Correct GitHub username" maxlength="39" required><button class="sheet-go">Save username</button></form></details>':'')+
      '<p>'+value(data.pending)+' pending · Automatic payout at 00:00 Europe/Athens</p><p class="note">Fractions of a cent carry forward.</p>'+
      (data.credits.length?'<details><summary>Recent wallet credits</summary>'+data.credits.map(c=>'<p>'+spaceNetDateTime(c.paid)+' · '+value(c.amount)+'</p>').join("")+'</details>':'')+
      '</section><form class="profile-section" data-dev="submit"><h3>Submit a contribution</h3>'+
      '<label>Include this public code in your PR description<input class="field" readonly value="SpaceNet-'+escHtml(data.proof)+'"></label>'+
      control("copy","Copy code")+'<p class="note">Submit after merge. The owner checks authorship and selects qualifying transactions.</p>'+
      '<label>PR number<input class="field" name="pr" inputmode="numeric" pattern="[1-9][0-9]{0,8}" required></label>'+
      '<label>What changed and which sales does it support?<textarea class="field" name="summary" minlength="5" maxlength="240" required></textarea></label>'+
      '<button class="sheet-go" type="submit">Send for review</button></form>')+
      '<section class="profile-section"><h3>'+(data.owner?"Contribution review":"My contributions")+'</h3>'+
      (submissions || '<p class="note">No contributions yet.</p>')+'</section></div>';
  }
  async function developerAction(op,element) {
    const account=checkoutAccount();
    if (!account || op==="back") return openOwnProfile();
    if (op==="home") showDrawerPlacement("Developer workspace",'<div id="sn-developers"><p id="sn-dev-status" role="status">Loading…</p></div>');
    const panel=$("sn-developers"), status=$("sn-dev-status");
    if (!panel || panel.getAttribute("aria-busy")==="true") return;
    if (op==="copy") {
      const field=panel.querySelector("input[readonly]");
      field.select();
      try { await navigator.clipboard.writeText(field.value);element.textContent="Copied"; }
      catch {element.textContent="Select and copy the code";}return;
    }
    const form=element.tagName==="FORM";
    const details=form?Object.fromEntries(new FormData(element)):{id:element.dataset.id};
    if (op==="approve") {
      const select=element.closest("article").querySelector("select");
      if (!select.reportValidity()) return;
      details.stream=select.value;
    }
    panel.setAttribute("aria-busy","true");
    status.textContent=op==="approve"?"Checking GitHub…":"Loading…";
    const result=await commerceRequest("dev_"+op,details);
    if (account!==checkoutAccount() || panel!==$("sn-developers")) return;
    panel.removeAttribute("aria-busy");
    if (!result?.ok) {
      status.textContent=({unverified_pr:"Check the PR author, public code and merge into main.",reference_in_use:"This PR has already been submitted or approved.",
        limit:"Five submissions are awaiting review.",invalid_request:"Check your username, PR number and description.",access_denied:"Sign in again to continue.",
        unavailable:"This contribution is no longer available. Refresh to see its status."})[result?.error] || "Workspace unavailable. Try again.";
      if (op==="home") status.insertAdjacentHTML("afterend",'<button class="sheet-go" data-act="dev-home">Retry</button>');
      status.scrollIntoView({block:"nearest"});return;
    }
    showDrawerPlacement("Developer workspace",developerMarkup(result));
    $("sn-dev-status").textContent=({join:"Joined. Add your public code to your pull request.",submit:"Sent to the owner for review.",
      approve:"Approved for future orders.",decline:"Submission declined.",retire:"Future rewards ended."})[op] || "";
  }
  function openOwnProfile() {
    var person = checkoutAccount() && SNAuth.user();
    if (!person) {
      showDrawerProfile({id:"guest",self:true,role:"client",name:"Your account"},
        '<button type="button" class="sheet-go primary" data-act="google-login">Sign in with Google</button>');
      return true;
    }
    var addresses = deliveryLocations().filter(function (pin) { return pin.savedDelivery || pin.accountId === checkoutAccount(); });
    var providerSettings = (person.roles || []).some(role => ["owner","super_admin","admin"].includes(role))
      ? '<h3>Free AI providers</h3><select id="sn-provider"><option value="groq">Groq</option><option value="gemini">Gemini</option><option value="openrouter">OpenRouter Free</option></select>' +
        '<input class="field" id="sn-provider-key" type="password" autocomplete="off" placeholder="Provider API key">' +
        '<button class="sheet-go" data-act="save-provider">Save provider key</button><p id="sn-provider-status" role="status"></p>' : "";
    workspace.loadRoles();
    var menu = userRoleMarkup() + '<button class="sheet-go" data-act="map-pin-settings">Map pin and visibility</button>'  + (vendor && cartSubtotal() ? '<button class="sheet-go" data-act="checkout-return">Return to checkout</button> <button class="sheet-go" data-act="checkout-new-client">Add delivery address</button>' : '') + providerSettings + '<p>Google account · ' + (person.googleLinked ? 'Linked' : 'Unconfirmed') + '</p><p>Phone · ' +
      (person.phoneConfirmed ? 'Verified' : 'Unconfirmed') + '</p>' +
      '<label>Phone with country code<input id="sn-phone-number" type="tel" class="field" value="' + escHtml(person.phone || "") + '"></label>' +
      '<label>WhatsApp verification code<input id="sn-phone-code" inputmode="numeric" class="field"></label>' +
      '<button class="sheet-go" data-act="verify-phone">Send or confirm WhatsApp code</button><p id="sn-phone-result" role="status"></p>' + '<button class="sheet-go" data-act="profile-transactions">Transactions</button><button type="button" class="sheet-go" data-act="dev-home">Developer workspace</button><h3>Delivery addresses</h3><p class="note">' + escHtml(person.address || "") + '</p>' +
      addresses.map(function (pin) {
        return '<p><button type="button" class="sheet-go" data-act="profile-address" data-id="' +
          escHtml(pin.id) + '">' + escHtml(pin.name) + ' · Show on map</button></p>';
      }).join("") +
      '<button type="button" class="sheet-go" data-act="home-account">Manage account</button>';
    var role=person.creator || person.roles?.includes("owner")?"owner":person.roles?.includes("admin")?"admin":"client";
    showDrawerProfile({ id: person.id, self: true, role, name: person.name || "Your profile",
      photo: fleetPinAccount===person.id && fleetPinPreferences.photo || person.photo, cover: person.cover, phone: person.phone }, menu);
    return true;
  }
  function profileIsVendor(actor) {
    var role = profileRole(actor);
    return role === "Vendor" || role === "Delivery service";
  }
  var ownerProfileInfo=null;
  function isRoleOwner() {return window.SNAuth?.user()?.creator===true;}
  function ownerRolePanel(actor) {
    if(actor.self || !isRoleOwner()) return "";
    var info=ownerProfileInfo;
    if(!info || info.actor!==profileId(actor) || info.viewer!==checkoutAccount()) return "";
    if(!info.data?.linked) return '<p class="note">'+(info.data?.ok?"No linked user account.":"Account information unavailable.")+'</p>';
    var data=info.data;
    return '<section class="profile-section"><h3>User account</h3><p>'+[data.name,data.email,data.phone,data.id].filter(Boolean).map(escHtml).join(' · ') + '</p></section>';
  }
  async function fetchOwnerProfile(actor,role,enabled) {
    var viewer=checkoutAccount(), key=profileId(actor);
    if(!viewer || !isRoleOwner() || actor.self) return;
    var target=actor.discovered ? {vendor:key} : {account:actor.accountId || actor.id};
    var data=await listingAction({...target,kind:role?"owner-role-set":"owner-role-get",role,enabled});
    if(viewer!==checkoutAccount() || !isRoleOwner() || drawerProfile?.actor!==actor) return;
    ownerProfileInfo={viewer,actor:key,data};paintDrawerContent();
  }
  function profileMarkup(profile) {
    var actor = profile.actor, role = profileRole(actor);
    var isVendor = profileIsVendor(actor);
    var avatar = profileImage((isVendor && actor.logo) || actor.profile || actor.avatar || actor.avatar_url || actor.photo);
    var cover = profileImage(actor.cover || (actor.test && isVendor ? vendorBrand(actor).photo : ""));
    var state = profileOrdersFor(actor);
    if (state && state.history) return orderHistoryMarkup(actor, state);
    var posts = profileUpdates(actor);
    var stats = state && state.data;
    return '<article class="drawer-profile">' +
      '<div class="profile-cover" data-role="' + escHtml(role) + '">' +
        (cover ? '<img src="' + escHtml(cover) + '" alt="">' : '') +
        '<button type="button" class="sheet-x" data-act="profile-close" aria-label="Close profile">×</button>' +
      '<div class="profile-identity"><div class="profile-avatar">' +
        (avatar ? '<img src="' + escHtml(avatar) + '" alt="">' : isVendor ? vendorLogo(actor) :
          '<span aria-hidden="true">' + (actorIcons[actor.role] || "🏠") + '</span>') +
      '</div><div><h2>' + escHtml(actor.name || role) + '</h2><p class="note">' + escHtml(role) +
      (actor.test ? ' · Test profile' : actor.verified ? ' · Verified' : '') + '</p>' +
      (isVendor ? vendorContact(actor) : actor.self && actor.phone ? '<p class="note">' + escHtml(actor.phone) + '</p>' : '') + '</div></div></div>' +
      ownerRolePanel(actor) +
      (actor.quick ? '<nav aria-label="Pin type">' + Object.keys(testRoles).map(function (key) {
        return '<button class="sheet-go" data-act="quick-role" data-role="' + key + '" aria-pressed="' + (actor.role === key) + '">' + actorIcons[key] + ' ' + testRoles[key] + '</button>';
      }).join("") + '</nav>' : '') +
      (stats ? '<section class="profile-section"><p class="note">Orders today · <b>' + stats.today + '</b></p>' +
        (actor.self ? '<button type="button" class="sheet-go" data-act="profile-orders">Order history</button>' : '') + '</section>' : '') +
      (actor.self ? '<section class="profile-section">' + profile.menu + '</section></article>' : '') +
      (actor.self ? '' :
       '<nav class="profile-arrows"><button data-act="scroll-profile" data-id="vendor-menu" aria-label="Up to menu">↑ Menu</button>' +
        (stats ? '<button data-act="scroll-profile" data-id="vendor-pending">↓ Orders</button>' : '') +
        '</nav><section class="profile-section" id="vendor-menu"><h3>' + escHtml(isVendor ? storefrontTemplates[storefrontType(actor)][1] : "Menu") + '</h3>' +
        (stats && actor.discovered ? '<button class="sheet-go" data-act="review-listing">Review listing submissions</button>' : '') +
        ((stats?.can_manage_menu || actor.canEdit && actor.editorAccount===checkoutAccount()) ? '<button type="button" class="sheet-go" data-act="import-test-menu">Import menu</button>' : '') +
        profile.menu + '</section>' + (stats ? pendingMarkup(actor) : '') +
      (posts.length || actor.test ? '<section class="profile-section"><h3>Posts</h3>' +
      posts.map(function (post) {
        return '<div class="profile-entry"><p>' + escHtml(post.text || post.note || post.title) + '</p>' +
          (post.t && Number.isFinite(new Date(post.t).getTime()) ? '<time>' + escHtml(transactionDate(post.t)) + '</time>' : '') + '</div>';
      }).join("") +
      (actor.test ? '<form data-profile-action="post"><label class="profile-label">New test post<textarea class="field" name="text" maxlength="500" required></textarea></label>' +
        '<button type="submit" class="sheet-go">Post</button><p class="note" role="status"></p></form>' : '') + '</section>' : '') +
      '</article>');
  }
  function showDrawerProfile(actor, menu) {
    var changed = !drawerProfile || profileId(actor) !== profileId(drawerProfile.actor);
    if (changed) resetMapDrawer();
    drawerProfile = { actor: actor, menu: menu };
    if (changed || ownerProfileInfo?.actor!==profileId(actor)) fetchOwnerProfile(actor);
    if ($("sn-sheet").classList.contains("on")) closeSheet();
    else paintDrawerContent();
    var orders = profileOrdersFor(actor);
    if (changed || orders && orders.history) {
      profileOrderState = null;
      $("sheet").scrollTop = 0;
      loadProfileOrders(actor, false, 0);
      if (checkoutAccount()) vendorInbox(undefined,true);
    }
    if (changed || drawerH <= collapsedDrawerH()) setDrawerHeight(offerDrawerH());
    loadProfilePosts(actor);
  }
  function loadProfilePosts(actor) {
    if (actor.test || actor.savedDelivery || !Number.isFinite(actor.lat) || !Number.isFinite(actor.lng)) return;
    var area = actor.lat.toFixed(2) + "," + actor.lng.toFixed(2);
    if (postsArea === area && Date.now() < postsFreshUntil) return;
    if (postsArea !== area) nearbyPosts = [];
    postsArea = area;
    postsFreshUntil = Date.now() + 60000;
    var request = ++postsRequest;
    fetchJson("/api/space?lat=" + actor.lat.toFixed(2) + "&lng=" + actor.lng.toFixed(2)).then(function (data) {
      if (request !== postsRequest) return;
      nearbyPosts = data && Array.isArray(data.posts) ? data.posts : [];
      if (!data || data.ok === false) postsFreshUntil = 0;
      paintDrawerContent();
    });
  }
  function submitProfileEntry(event) {
    var form=event.target, actor=drawerProfile?.actor;
    if (!form.matches('[data-profile-action="post"]') || !actor?.test) return;
    event.preventDefault();
    var text=form.elements.text.value.trim();
    if (!text) return;
    var entry={profile:profileId(actor),text,created_at:new Date().toISOString(),t:Date.now()};
    try {
      var posts=JSON.parse(localStorage.getItem("sn:profile-posts") || "[]");
      localStorage.setItem("sn:profile-posts",JSON.stringify([entry,...posts].slice(0,200)));
      form.reset();
      paintDrawerContent();
    } catch {
      form.querySelector('[role="status"]').textContent="Could not save post.";
    }
  }
  function openActorSheet(a) {
    if (!a) return;
    var role = profileRole(a);
    if (role === "Vendor" || role === "Delivery service") { openVendor(a); return; }
    var id = escHtml(a.id);
    var menu = role === "News" ? '<input class="field" id="quick-headline" aria-label="Headline" placeholder="Headline" maxlength="80"><button class="sheet-go" data-act="quick-publish">Publish news</button>' : role === "Client"
      ? '<button type="button" class="sheet-go primary" data-act="test-client" data-id="' + id + '">Deliver here</button>'
      : a.test
        ? (testOrder && !testOrder.accepted && testOrder.drivers.some(function (d) { return d.id === a.id; })
          ? '<button type="button" class="sheet-go primary" data-act="test-driver" data-id="' + id + '">Show test offer</button>'
          : '<p class="note">No offer for this driver.</p>')
        : '<button type="button" class="sheet-go primary" data-act="start-tx" data-id="' + id + '">Start delivery</button>';
    if (a.quick && a.role==="driver" && checkoutAccount() && (!a.accountId || a.accountId===checkoutAccount())) menu = '<button class="sheet-go" data-act="driver-pin" data-id="'+id+'">Use this driver pin for offers</button>' + menu;
    showDrawerProfile(a, menu + (a.test ? '<button type="button" class="sheet-go" data-act="edit-test-vendor">Edit profile</button>' + removeTestPinButton(a) : ""));
  }
  function findActor(id) {
    var rows = loadActors();
    return rows.filter(function (a) { return String(a.id) === String(id); })[0] || null;
  }
  function goCityFromGlobe() {
    if (cityOn) closeCity();
    else stepTier(-1);
  }
  function paintViewBtn() {
    syncAmbient();
    var global = globalViewActive();
    $("q").placeholder = global ? "Search the globe" : "Search crawlers and commands";
    $("q").setAttribute("aria-label",$("q").placeholder);
    var level = $("sn-level");
    if (level) {
      level.hidden = tierI !== 3 || !!pendingOffer;
      if (!municipalityPoint || !countryMapActive()) level.textContent=countryMapActive() && chosenNation ?
        regionLevel+" · "+chosenNation[0] : regionLevel || "National";
    }
    paintGpsDrawer();
    queueTaskAreaRefresh();
  }

  function persistListing(row) {
    if (!row) return;
    row.id = row.id || (String(row.kind || "x")[0] + Date.now().toString(36));
    try {
      var mine = JSON.parse(localStorage.getItem("sn:mine") || "[]") || [];
      mine.unshift(row);
      localStorage.setItem("sn:mine", JSON.stringify(mine.slice(0, 80)));
    } catch (e) {}
    if (!signed()) {
      say("LOGIN to publish. Saved on this device.");
      if (window.SNAuth && SNAuth.google) SNAuth.google();
      return;
    }
    var t = authToken();
    fetch("/api/space", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: t ? "Bearer " + t : "" },
      body: JSON.stringify({ row: row })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) say("Listed.");
      else if (j && (j.need === "login" || j.error === "login")) say("LOGIN to publish.");
      else say("Listed on this device.");
    }).catch(function () { say("Listed on this device."); });
  }
  async function clearSpaceNetCache() {
    if (!window.caches || !caches.keys) return 0;
    var keys = (await caches.keys()).filter(function (key) { return /^sn-shell-/.test(key); });
    await Promise.all(keys.map(function (key) { return caches.delete(key); }));
    return keys.length;
  }
  async function refreshStartupShell() {
    if (!navigator.onLine || !navigator.serviceWorker) return;
    try {
      var worker=await navigator.serviceWorker.register("/sw.js",{scope:"/"});
      worker.update().catch(function () {});
      if (window.caches) {
        var keys=(await caches.keys()).filter(key=>/^sn-shell-\d+$/.test(key) && Number(key.slice(9))<Number(VER));
        await Promise.all(keys.map(key=>caches.delete(key)));
      }
    } catch {}
  }
  async function hardReset() {
    if (homeUpdating) return;
    homeUpdating = true;
    syncHomeControls();
    saveCheckoutDraft();
    try {
      sessionStorage.removeItem("sn:checkout-after-auth");
      sessionStorage.removeItem("sn:history-after-auth");
    } catch {}
    try { await clearSpaceNetCache(); } catch (e) {}
    try {
      if (navigator.serviceWorker) {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.filter(function (reg) {
          return [reg.active, reg.waiting, reg.installing].some(function (worker) {
            return worker && new URL(worker.scriptURL).pathname === "/sw.js";
          });
        }).map(function (reg) { return reg.unregister(); }));
      }
    } catch (e) {}
    var updated = new URL(location.href);
    ["listing","lat","lng"].forEach(key=>updated.searchParams.delete(key));
    updated.searchParams.set("v", homeVersion || VER);
    updated.searchParams.set("t", Date.now());
    location.replace(updated.href);
  }
  function openCompany() {
    openSheet("ASTRANOV",
      '<p class="note">Astranov Cybernetics Architecture. Founded 12/04/2026. SpaceNet is the live surface.</p>' +
      '<a class="sheet-go primary" href="https://astranov.eu">astranov.eu</a>');
  }
  var dockTabs = [];
  var dockFocus = "";
  function paintDockTabs() {
    var rail = $("sn-tabs");
    if (!rail) return;
    rail.innerHTML = "";
    dockTabs.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tab " + t.kind + (dockFocus === t.id && !t.min ? " on" : "");
      b.setAttribute("data-tab", t.id);
      b.appendChild(document.createTextNode(t.title));
      var fill = document.createElement("button");
      fill.type = "button";
      fill.className = "fill";
      fill.setAttribute("data-fill", t.id);
      fill.textContent = t.min ? "+" : "–";
      b.appendChild(fill);
      rail.appendChild(b);
    });
    var sh = $("sn-sheet");
    if (sh) {
      var focused = dockTabs.filter(function (t) { return t.id === dockFocus; })[0];
      var show = !!(focused && !focused.min && focused.kind !== "support" && focused.html);
      sh.classList.toggle("on", show);
      sh.classList.toggle("min", !!(focused && focused.min));
    }
  }
  function upsertTab(tab) {
    var i = -1;
    dockTabs.forEach(function (t, n) { if (t.id === tab.id) i = n; });
    if (i >= 0) dockTabs[i] = Object.assign(dockTabs[i], tab);
    else dockTabs.push(tab);
    dockFocus = tab.id;
    tab.min = false;
    paintDockTabs();
  }
  function minTab(id) {
    dockTabs.forEach(function (t) {
      if (t.id === id) t.min = !t.min;
    });
    var cur = dockTabs.filter(function (t) { return t.id === id; })[0];
    if (cur && !cur.min) dockFocus = id;
    paintDockTabs();
    if (id === "support" && cur && cur.min) document.body.classList.remove("sn-support");
    if (id === "support" && cur && !cur.min) document.body.classList.add("sn-support");
  }
  function focusTab(id) {
    var t = dockTabs.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    t.min = false;
    dockFocus = id;
    paintDockTabs();
    if (t.kind === "support") {
      document.body.classList.add("sn-support");
      var inp = $("in");
      if (inp) { inp.placeholder = "Support · type or tap MIC"; inp.focus(); }
    } else {
      if (t.html) openSheet(t.title, t.html);
    }
  }
  var sound = { enabled: false, master: 100, news: 65, offers: 65, ambient: 15, helper: 65 };
  var audioContext, ambientGain, ambientFilter, ambientBand = "", soundConfigured=false, deliveryFlashTimer;
  try {
    var savedSound = JSON.parse(localStorage.getItem("sn:sound"));
    if (savedSound) { Object.assign(sound,savedSound); soundConfigured=true; }
  } catch (e) {}
  function soundLevel(track) {
    return sound.enabled ? Math.max(0, Math.min(100, Number(sound[track]) || 0)) * Math.max(0,Math.min(100,Number(sound.master)||0)) / 10000 : 0;
  }
  function syncAmbient() {
    if (!audioContext || !ambientGain) return;
    var band = cityOn ? "city" : tierI === 3 ? "national" : "space";
    if (ambientBand !== band) {
      ambientBand = band;
      ambientFilter.frequency.setTargetAtTime({ space: 105, national: 240, city: 520 }[band], audioContext.currentTime, .4);
    }
    ambientGain.gain.setTargetAtTime(document.hidden ? 0 : soundLevel("ambient") * .28, audioContext.currentTime, .16);
  }
  function unlockAudio() {
    var Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return null;
    if (!audioContext) {
      audioContext = new Audio();
      var buffer = audioContext.createBuffer(1, audioContext.sampleRate * 3, audioContext.sampleRate);
      var data = buffer.getChannelData(0);
      var smooth = 0;
      for (var i = 0; i < data.length; i++) {
        smooth = smooth * .985 + (Math.random() * 2 - 1) * .015;
        data[i] = smooth * 3;
      }
      var noise = audioContext.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      ambientFilter = audioContext.createBiquadFilter();
      ambientFilter.type = "lowpass";
      ambientGain = audioContext.createGain();
      ambientGain.gain.value = 0;
      noise.connect(ambientFilter).connect(ambientGain).connect(audioContext.destination);
      noise.start();
    }
    if (audioContext.state === "suspended") audioContext.resume().catch(function () {});
    syncAmbient();
    return audioContext;
  }
  function bindSound() {
    var button=$("sn-sound"), slider=$("sn-volume");
    function paint() {
      var level=sound.enabled || !soundConfigured ? sound.master : 0;
      button.classList.toggle("on",level>0);
      $("sn-volume-value").value=level+"%";
      slider.value=level;
    }
    paint();
    bindQuickSlider("sn-sound","sn-volume-panel");
    slider.oninput=function() {
      sound.master=Number(slider.value);
      sound.enabled=sound.master>0;
      soundConfigured=true;
      try {localStorage.setItem("sn:sound",JSON.stringify(sound));} catch {}
      if (sound.enabled) unlockAudio();
      if (!sound.enabled) window.speechSynthesis?.cancel();
      tappedNewsAudio=false;
      applyNewsAudio();
      if (soundLevel("news") && newsPlayerReady && !cityOn) newsPlayer.playVideo();
      syncAmbient();
      paint();
    };
    document.addEventListener("visibilitychange",syncAmbient);
    document.addEventListener("pointerdown",unlockAudio,{once:true});
    document.addEventListener("keydown",unlockAudio,{once:true});
  }
  function playOfferBeep() {
    var volume = soundLevel("offers");
    if (!volume) return;
    var audio = unlockAudio();
    if (!audio) return;
    [880, 1320, 1760].forEach(function (frequency, i) {
      var start = audio.currentTime + i * .16;
      var oscillator = audio.createOscillator();
      var gain = audio.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(.0001, .17 * volume), start + .02);
      gain.gain.exponentialRampToValueAtTime(.0001, start + .23);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + .24);
    });
  }
  function paintOfferHud() {
    var countdown = $("sn-offer-time");
    if (countdown) countdown.textContent = offerCdLeft > 0 ? offerCdLeft + " s to accept" : "";
    paintViewBtn();
  }
  function signalDelivery() {
    if (document.hidden || document.body.classList.contains("delivery-flash")) return;
    document.body.classList.add("delivery-flash");
    clearTimeout(deliveryFlashTimer);
    deliveryFlashTimer=setTimeout(()=>document.body.classList.remove("delivery-flash"),780);
    var volume = soundConfigured ? sound.enabled ? sound.master/100 : 0 : 1;
    if (!volume) return;
    var audio = unlockAudio();
    if (!audio) return;
    [[185,390,0],[420,1390,.045],[805,2440,.09]].forEach(function ([from,to,delay]) {
      var start=audio.currentTime+delay;
      var tone=audio.createOscillator(), envelope=audio.createGain();
      tone.type="sine";
      tone.frequency.setValueAtTime(from,start);
      tone.frequency.exponentialRampToValueAtTime(to,start+.35);
      envelope.gain.setValueAtTime(.0001,start);
      envelope.gain.exponentialRampToValueAtTime(Math.max(.0001,.27*volume),start+.045);
      envelope.gain.exponentialRampToValueAtTime(.0001,start+.48);
      tone.connect(envelope).connect(audio.destination);
      tone.start(start);
      tone.stop(start+.5);
    });
  }
  function clearOfferCountdown() {
    clearInterval(offerCdTimer);
    offerCdTimer = null;
    offerCdLeft = 0;
  }
  function startOfferCountdown(seconds, onZero) {
    clearOfferCountdown();
    var deadline = Date.now() + seconds * 1000;
    offerCdLeft = seconds;
    paintOfferHud();
    signalDelivery();
    offerCdTimer = setInterval(function () {
      var remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (remaining === offerCdLeft) return;
      offerCdLeft = remaining;
      if (remaining === 3 || remaining === 1) playOfferBeep();
      paintOfferHud();
      if (remaining === 0) {
        clearOfferCountdown();
        onZero();
      }
    }, 200);
  }
  function ensureHopConfirms(job) {
    if (!job) return job;
    if (!job.confirms || typeof job.confirms !== "object") job.confirms = {};
    if (!job.confirms.pickup) {
      job.confirms.pickup = {
        vendor: !!(job.confirms.vendor),
        driver: !!(job.confirms.driver && job.stage >= 2)
      };
    }
    if (!job.confirms.deliver) {
      job.confirms.deliver = {
        driver: !!(job.confirms.driver && job.stage >= 3),
        client: !!(job.confirms.client)
      };
    }
    syncOrderStatus(job);
    return job;
  }
  /* Partner-friendly REST/JSON statuses (DoorDash/DH-familiar). No partner adapters here. */
  function syncOrderStatus(job) {
    if (!job) return;
    if (job.cancelled || job.status === "cancelled") { job.status = "cancelled"; return; }
    var p = job.confirms && job.confirms.pickup;
    var d = job.confirms && job.confirms.deliver;
    var vendorOk = !!(job.route && job.route.vendorConfirmed) || !!(p && p.vendor) || !!(job.confirms && job.confirms.vendor);
    var pickOk = !!(p && p.vendor && p.driver);
    var delOk = !!(d && d.driver && d.client);
    if (delOk || (job.stage || 0) >= 4) job.status = "delivered";
    else if (pickOk || (job.stage || 0) >= 2) job.status = "in_transit";
    else if (job.driverId || (job.driver && job.driver.id)) job.status = "assigned";
    else if (vendorOk) job.status = "confirmed";
    else if (job.paid || job.paidUpfront) job.status = "pending";
    else job.status = job.status || "pending";
  }
  function asPartnerOrder(job) {
    if (!job) return null;
    ensureHopConfirms(job);
    return {
      id: job.id,
      status: job.status || "pending",
      currency: job.currency || "AV€",
      delivery_fee: Number(job.driverPay != null ? job.driverPay : job.fee) || 0,
      order_total: Number(job.orderTotal != null ? job.orderTotal : 0) || 0,
      paid_upfront: !!job.paidUpfront,
      prep_min: job.prepMin != null ? job.prepMin : VENDOR_PREP_MIN,
      vendor: job.vendor ? { id: job.vendor.id || null, name: job.vendor.name, lat: job.vendor.lat, lng: job.vendor.lng } : null,
      dropoff: job.drop ? { lat: job.drop.lat, lng: job.drop.lng, name: job.drop.name || null } : null,
      driver: job.driver ? { id: job.driverId || job.driver.id || null, name: job.driver.name || null } : null,
      quote: job.quote || null,
      created_at: job.t || null,
      prompt: job.prompt || null,
      delay_fee: Number(job.delayFee) || 0,
      floor_surcharge: !!(job.quote && job.quote.floor),
      keep_pay: !!job.keepPay,
      messages: (job.thread || []).slice(0, 20)
    };
  }
  function ensureJobThread(job) {
    if (!job) return [];
    if (!Array.isArray(job.thread)) job.thread = [];
    return job.thread;
  }
  function postOrderMsg(job, fromRole, text, kind) {
    if (!job) return;
    var thr = ensureJobThread(job);
    thr.unshift({
      id: "om" + Date.now().toString(36),
      from: fromRole || "system",
      text: String(text || "").slice(0, 500),
      kind: kind || "chat",
      t: Date.now()
    });
    job.thread = thr.slice(0, 80);
    try {
      var box = JSON.parse(localStorage.getItem("sn:peer-msg") || "[]") || [];
      box.unshift({ id: "m" + Date.now().toString(36), jobId: job.id, from: fromRole, text: String(text || "").slice(0, 500), t: Date.now(), order: true });
      localStorage.setItem("sn:peer-msg", JSON.stringify(box.slice(0, 200)));
    } catch (e) {}
    saveJobs();
  }
  function threadHtml(job) {
    var thr = ensureJobThread(job);
    if (!thr.length) return '<p class="note">No order talk yet · one map for vendor / client / driver.</p>';
    return '<div class="order-thread">' + thr.slice(0, 6).map(function (m) {
      return '<p class="note"><b>' + String(m.from || "?").toUpperCase() + '</b> · ' + String(m.text || "").replace(/[<>]/g, "") + "</p>";
    }).join("") + "</div>";
  }
  function openOrderTalk(jobId, seed) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) { say("Order not found."); return; }
    if (!signed()) { needLogin("LOGIN to talk on this order."); return; }
    ensureHopConfirms(job);
    applyDelayFees(job);
    var prompt = job.prompt || null;
    var delayN = Number(job.delayFee) || 0;
    var html = '<p class="note">Same map · arrive → ready/wait → Yes/No → pickup → at client → pickup or cancel. Delay +1 AV€/min. Cancel: money stays driver+vendor.</p>' +
      (delayN ? '<p class="note">Delay fee: <b>' + delayN + ' AV€</b> (client).</p>' : "") +
      (job.cancelled ? '<p class="note"><b>CANCELLED</b> · pay kept by driver+vendor.</p>' : "") +
      threadHtml(job) +
      (prompt === "vendor-ready"
        ? '<p class="note"><b>ARRIVED</b> · vendor ready?</p>' +
          '<button type="button" class="sheet-go primary" data-act="order-ready" data-id="' + job.id + '">READY</button>' +
          '<button type="button" class="sheet-go" data-act="order-wait-2" data-id="' + job.id + '">NEED 2 MORE MINUTES</button>'
        : "") +
      (prompt === "wait-yesno"
        ? '<p class="note"><b>WAIT 2 MIN?</b> Yes = delay clock (+1 AV€/min). No = cancel (keep pay).</p>' +
          '<button type="button" class="sheet-go primary" data-act="order-wait-yes" data-id="' + job.id + '">YES · WAIT</button>' +
          '<button type="button" class="sheet-go" data-act="order-wait-no" data-id="' + job.id + '">NO</button>'
        : "") +
      (prompt === "pickup"
        ? '<p class="note"><b>PICKUP</b></p>' +
          '<button type="button" class="sheet-go primary" data-act="order-pickup" data-id="' + job.id + '">PICKUP · CONFIRM</button>'
        : "") +
      (prompt === "client-receive"
        ? '<p class="note"><b>AT CLIENT</b> · pickup or cancel (cancel: money stays driver+vendor).</p>' +
          '<button type="button" class="sheet-go primary" data-act="order-client-ok" data-id="' + job.id + '">CLIENT PICKUP · CONFIRM</button>' +
          '<button type="button" class="sheet-go" data-act="order-wait-2" data-id="' + job.id + '">NEED 2 MORE MINUTES</button>' +
          '<button type="button" class="sheet-go" data-act="order-cancel" data-id="' + job.id + '">CANCEL · KEEP PAY</button>'
        : "") +
      (!job.cancelled
        ? '<button type="button" class="sheet-go" data-act="order-arrived" data-id="' + job.id + '">DRIVER · I ARRIVED</button>' +
          '<button type="button" class="sheet-go" data-act="order-at-drop" data-id="' + job.id + '">DRIVER · AT CLIENT</button>'
        : "") +
      '<textarea id="sn-order-msg" class="field" placeholder="Peer reply on this order">' + String(seed || "").replace(/[<>]/g, "") + "</textarea>" +
      '<button type="button" class="sheet-go primary" data-act="order-send" data-id="' + job.id + '">SEND ON ORDER</button>' +
      '<button type="button" class="sheet-go" data-act="close">HIDE</button>';
    openSheet("ORDER TALK · " + String((job.vendor && job.vendor.name) || job.id).slice(0, 18).toUpperCase(), html);
  }
  function applyDelayFees(job) {
    if (!job || !job.waitUntil || job.cancelled || job.status === "delivered") return 0;
    var now = Date.now();
    if (now < job.waitUntil) return Number(job.delayFee) || 0;
    var mins = Math.max(1, Math.ceil((now - (job.waitStarted || job.waitUntil)) / 60000));
    var already = Number(job.delayAppliedMins) || 0;
    var add = Math.max(0, mins - already);
    if (add <= 0) return Number(job.delayFee) || 0;
    job.delayAppliedMins = mins;
    job.delayFee = (Number(job.delayFee) || 0) + add;
    job.fee = (Number(job.fee) || 0) + add;
    job.driverPay = (Number(job.driverPay != null ? job.driverPay : job.fee - add) || 0) + add;
    if (avcGet() >= add) avcSet(avcGet() - add);
    else job.delayOwed = (Number(job.delayOwed) || 0) + add;
    postOrderMsg(job, "system", "+" + add + " AV€ delay (" + mins + " min lost).", "delay");
    return job.delayFee;
  }
  function startWaitClock(job, mins) {
    mins = mins || 2;
    job.waitStarted = Date.now();
    job.waitUntil = Date.now() + mins * 60000;
    job.waitMins = mins;
  }
  function driverArrived(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    if (!signed()) { needLogin("LOGIN first."); return; }
    if (job.cancelled) { say("Order cancelled."); return; }
    postOrderMsg(job, "driver", "I arrived at vendor.", "arrived");
    job.prompt = "vendor-ready";
    job.confirms.pickup = job.confirms.pickup || { vendor: false, driver: false };
    job.confirms.pickup.driver = true;
    job.confirms.driver = true;
    syncOrderStatus(job);
    saveJobs();
    openOrderTalk(job.id);
    say("Arrived · vendor: ready or wait?");
  }
  function driverAtDrop(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    if (!signed()) { needLogin("LOGIN first."); return; }
    if (job.cancelled) { say("Order cancelled."); return; }
    ensureHopConfirms(job);
    if (!(job.confirms.pickup.vendor && job.confirms.pickup.driver)) {
      say("Finish pickup first.");
      return;
    }
    applyDelayFees(job);
    postOrderMsg(job, "driver", "I am at the client.", "at_client");
    job.prompt = "client-receive";
    job.confirms.deliver = job.confirms.deliver || { driver: false, client: false };
    job.confirms.deliver.driver = true;
    syncOrderStatus(job);
    saveJobs();
    openOrderTalk(job.id);
    say("At client · pickup or cancel (pay stays).");
  }
  function vendorReady(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    postOrderMsg(job, "vendor", "Ready.", "ready");
    job.prompt = "pickup";
    saveJobs();
    openOrderTalk(job.id);
    say("Ready · confirm pickup.");
  }
  function orderWait2(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    var who = job.prompt === "client-receive" ? "client" : "vendor";
    postOrderMsg(job, who, "Need 2 more minutes.", "wait");
    job.waitFrom = who;
    job.prompt = "wait-yesno";
    saveJobs();
    openOrderTalk(job.id);
    say("Wait asked · Yes / No?");
  }
  function orderWaitYes(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    postOrderMsg(job, "peer", "Yes · wait 2 min (+1 AV€/min if late).", "wait_yes");
    startWaitClock(job, 2);
    job.prompt = job.waitFrom === "client" ? "client-receive" : "vendor-ready";
    saveJobs();
    openOrderTalk(job.id);
    say("Wait Yes · +1 AV€/min after clock.");
  }
  function orderWaitNo(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    postOrderMsg(job, "peer", "No · will not wait.", "wait_no");
    orderCancelKeepPay(job.id, "Wait refused");
  }
  function orderPickup(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    applyDelayFees(job);
    postOrderMsg(job, "vendor", "Pickup confirmed.", "pickup");
    job.prompt = null;
    confirmHop(job.id, "pickup", "vendor");
    if (!(job.confirms.pickup && job.confirms.pickup.driver)) confirmHop(job.id, "pickup", "driver");
    postOrderMsg(job, "system", "Pickup done · drive to client.", "pickup_done");
    saveJobs();
    openOrderTalk(job.id);
    say("Pickup · next: at client.");
  }
  function clientReceived(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    applyDelayFees(job);
    postOrderMsg(job, "client", "Client pickup · confirmed.", "received");
    job.prompt = null;
    confirmHop(job.id, "deliver", "client");
    if (!(job.confirms.deliver && job.confirms.deliver.driver)) confirmHop(job.id, "deliver", "driver");
    openOrderTalk(job.id);
  }
  function orderCancelKeepPay(jobId, reason) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    applyDelayFees(job);
    job.cancelled = true;
    job.status = "cancelled";
    job.prompt = null;
    job.keepPay = true;
    job.cancelReason = reason || "cancelled";
    postOrderMsg(job, "system", "Cancelled · " + (reason || "") + " · money stays with driver + vendor (no refund).", "cancel");
    saveJobs();
    openOrderTalk(job.id);
    say("Cancelled · pay kept by driver+vendor.");
  }
  function sendOrderMsg(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    var ta = $("sn-order-msg");
    var msg = ta ? String(ta.value || "").trim() : "";
    if (!job || !msg) { say("Type a message on this order."); return; }
    applyDelayFees(job);
    postOrderMsg(job, "peer", msg, "chat");
    openOrderTalk(job.id);
    say("Order message sent.");
  }

  function hopHtml(job) {
    ensureHopConfirms(job);
    var p = job.confirms.pickup, d = job.confirms.deliver;
    var pickDone = !!(p.vendor && p.driver);
    var delDone = !!(d.driver && d.client);
    return '<div class="hop' + (pickDone ? " done" : "") + '"><b>1 · VENDOR HANDOFF</b><div class="pair">' +
      '<button type="button" class="' + (p.vendor ? "on" : "") + '" data-act="hop" data-hop="pickup" data-who="vendor" data-id="' + job.id + '">VENDOR</button>' +
      '<button type="button" class="' + (p.driver ? "on" : "") + '" data-act="hop" data-hop="pickup" data-who="driver" data-id="' + job.id + '">DRIVER</button>' +
      '</div><p class="note">Confirm + message · e.g. driver “I arrived” → vendor ready?</p></div>' +
      '<div class="hop' + (delDone ? " done" : "") + '"><b>2 · CUSTOMER RECEIVE</b><div class="pair">' +
      '<button type="button" class="' + (d.driver ? "on" : "") + '" data-act="hop" data-hop="deliver" data-who="driver" data-id="' + job.id + '"' + (pickDone ? "" : " disabled") + '>DRIVER</button>' +
      '<button type="button" class="' + (d.client ? "on" : "") + '" data-act="hop" data-hop="deliver" data-who="client" data-id="' + job.id + '"' + (pickDone ? "" : " disabled") + '>CUSTOMER</button>' +
      '</div><p class="note">Confirm + peer talk on this order.</p></div>' +
      threadHtml(job) +
      '<button type="button" class="sheet-go primary" data-act="order-arrived" data-id="' + job.id + '">DRIVER · I ARRIVED</button>' +
      '<button type="button" class="sheet-go" data-act="order-at-drop" data-id="' + job.id + '">AT CLIENT</button>' +
      '<button type="button" class="sheet-go" data-act="order-talk" data-id="' + job.id + '">ORDER TALK</button>' +
      '<button type="button" class="sheet-go" data-act="order-cancel" data-id="' + job.id + '">CANCEL · KEEP PAY</button>';
  }
  function clearDriverMark() {
    if (driverMark && map) try { map.removeLayer(driverMark); } catch (e) {}
    driverMark = null;
  }
  var orderMapMarks = [];
  var orderStatusMarks = new Map();
  var orderCustomerMark = null;
  var orderRouteId = null;
  function clearOrderMapMarks() {
    orderMapMarks.forEach(mark => mark.remove());
    orderMapMarks = [];
    orderCustomerMark=null;
  }
  function openOrderPeer(row,peer,label,controls) {
    var name = peer===row.driver_account ? row.driver_name : peer===row.buyer_account ? row.buyer_name : row.vendor?.name;
    if (peer && peer !== checkoutAccount()) openWorkspacePeer({peer},name || label,controls);
    else showDrawerPlacement(label,controls || '<p class="note">'+escHtml(trackingText(row))+'</p>');
  }
  function orderPeerButtons(row) {
    return '<nav class="map-order-peers" aria-label="People on this order">' +
      [["vendor","Vendor"],["driver","Delivery driver"],["buyer","Customer"]].map(function ([role,label]) {
        if (!row[role+"_account"] || row[role+"_account"]===checkoutAccount()) return "";
        return '<button class="sheet-go" data-act="map-order-peer" data-role="'+role+'" data-id="'+escHtml(row.id)+'">'+label+'</button>';
      }).join("") + '</nav>';
  }
  function placeDriverOnRoute(position, row) {
    clearDriverMark();
    if (!map || !position || ![position.lat,position.lng].every(Number.isFinite)) return;
    driverMark = L.circleMarker([position.lat, position.lng], {
      radius: 9, color: "#4df0ff", fillColor: "#1a3cff", fillOpacity: 0.95, weight: 2, bubblingMouseEvents:false
    }).bindTooltip("Delivery driver", { direction: "top" }).addTo(map);
    if(row?.driver_account) driverMark.on("click", e=> {
      if (chooseWorkspacePoint(e.latlng)) return;
      openOrderPeer(row,row.driver_account,"Delivery driver",'<p>'+escHtml(trackingText(row))+'</p>');
    });
  }
  function drawAcceptedRoute(job) {
    var from = job && (job.vendor || job.from);
    var to = job && (job.drop || job.to);
    if (!from || !to || ![from.lat,from.lng,to.lat,to.lng].every(n=>Number.isFinite(Number(n)))) return;
    if (!cityOn) openCity(from);
    if (!map) return;
    var row = trackedOrders.find(row=>row.id===job.id) || job;
    var start = row.picked_up_at && job.driver;
    drawRoute(start || from, to, start ? null : job.driver, row.id);
    placeDriverOnRoute(job.driver,row);
    if (row.buyer_account && row.buyer_account!==checkoutAccount()) {
      orderCustomerMark=L.marker([to.lat,to.lng],{
        icon:L.divIcon({className:"pin drop",html:'<span class="notice-symbol">👤</span>',iconSize:[32,32]}),
        title:"Customer · delivery address",bubblingMouseEvents:false
      }).addTo(map).on("click",function (event) {
        if (chooseWorkspacePoint(event.latlng)) return;
        var latest=trackedOrders.find(order=>order.id===row.id) || row;
        openOrderPeer(latest,latest.buyer_account,"Customer",'<p>'+escHtml(trackingText(latest))+'</p>'+trackingActions(latest));
      });
      orderMapMarks.push(orderCustomerMark);
      paintCustomerNotice();
    }
  }
  function deliveryRouteButton(order) {
    return order.drop && order.vendor
      ? '<button type="button" class="sheet-go" data-act="delivery-route" data-id="'+escHtml(order.id)+'">Show route on map</button>' : "";
  }
  function deliveryBrief(order) {
    var details = order.details || {};
    var items = details.items || [];
    var volume = items.reduce((ml,item)=>ml+(Number(item.volume_ml)||0)*Number(item.qty),0);
    var measured = items.length && items.every(item=>Number(item.volume_ml)>0);
    var time = Date.parse(details.deliver_by);
    var drop = order.drop;
    var address = drop && (typeof drop.address==="string" && drop.address.trim() || [drop.name, reportCoordinates(drop)].filter(Boolean).join(" · "));
    var payment = {cash:"Cash on delivery",wallet:"SpaceNet wallet",card:"Credit or debit card",test_credit:"SpaceNet test credit"}[details.payment_method];
    var paymentState = order.state==="cancelled" ? (order.resolution?.refund_cents>0 ? "Test credit refunded" : "Order cancelled") :
      {paid:"Paid",pending:"Awaiting payment",due:"Due on delivery",failed:"Payment failed"}[details.payment_state];
    var quote = order.route_quote;
    var distance = m=>(m/1000).toLocaleString("en-GB",{maximumFractionDigits:2})+" km";
    var fields = [
      ["Items",items.map(item=>item.qty+" × "+item.name).join(", ") || "Not recorded"],
      ["Volume",measured ? (volume/1000).toLocaleString("en-GB")+" L" : volume>0 ? "At least "+(volume/1000).toLocaleString("en-GB")+" L · some items unmeasured" : "Not recorded"],
      ["Delivery schedule",Number.isFinite(time) ? "Deliver by "+transactionDate(time)+" (Greece time)" : details.schedule==="asap" ? "As soon as possible" : "Not recorded"],
      ["Priority",details.priority==="vip" ? "VIP · direct delivery" : details.priority==="normal" ? "Normal" : "Not recorded"],
      ["Payment",[payment,payment && paymentState].filter(Boolean).join(" · ") || "Not recorded"],
      ["Customer",order.buyer_name || (order.mine ? "You" : order.state==="offered" ? "Available after acceptance" : "Name not recorded")],
      ["Delivery address",address || "Not recorded"]
    ];
    if (quote) fields.push(
      ["Driver to vendor",distance(quote.pickup_m)],
      ["Vendor to customer",distance(quote.delivery_m)],
      ["Customer to base",quote.return_m==null ? "No verified activity base · this leg is free" : distance(quote.return_m)]
    );
    else if(details.pricing==="route-v1") fields.push(["Delivery fee","Estimate · road price follows driver acceptance"]);
    return '<dl class="delivery-brief">'+fields.map(([label,value])=>'<dt>'+label+'</dt><dd>'+escHtml(value)+'</dd>').join("")+'</dl>';
  }
  function reportCoordinates(point) {
    return Number.isFinite(point.lat) && Number.isFinite(point.lng)
      ? point.lat.toFixed(5)+", "+point.lng.toFixed(5) : "";
  }
  function paintActiveOfferCard(job, mode) {
    ensureHopConfirms(job);
    var id = "offer-" + job.id;
    var feeN = Number(job.fee != null ? job.fee : job.total);
    var priceHtml = isFinite(feeN)
      ? '<div class="price">' + feeN.toLocaleString("en-GB") + " <small>AV€</small></div>"
      : '<div class="price">— <small>AV€</small></div>';
    var title = String((job.vendor && job.vendor.name) || job.shop || job.name || "OFFER");
    var note = escHtml(job.note || job.item || "Vendor → client with driver. Dual-confirm each hop.");
    var body;
    if (mode === "pending") {
      body = '<p id="sn-offer-time" class="note" role="timer"></p><div class="offer-actions">' +
        '<button type="button" class="decline" data-act="decline" data-id="' + job.id + '">DECLINE</button>' +
        '<button type="button" class="accept" data-act="accept" data-id="' + job.id + '">ACCEPT</button></div>';
    } else if (job.shared) {
      body = trackingActions(job);
    } else if (job.test) {
      body = '<button type="button" class="sheet-go primary" data-act="test-stage" data-id="' + escHtml(job.id) + '">' +
        testDeliveryStages[job.stage] + '</button>';
    } else {
      body = hopHtml(job);
    }
    var html = '<div class="offer-card" data-offer="' + escHtml(id) + '">' +
      priceHtml + (job.shared ? deliveryBrief(job) : "") +
      "<h3>" + escHtml(title.toUpperCase()) + "</h3>" +
      (job.shared ? "" : '<p class="note">' + note + (isFinite(Number(job.km)) ? " · " + Number(job.km).toFixed(1) + " km" : "") + "</p>") +
      body + (job.shared ? deliveryRouteButton(job) : "") + "</div>";
    upsertTab({ id: id, kind: "offer", title: title.slice(0, 16).toUpperCase(), html: html, min: false, jobId: job.id, mode: mode });
    paintDrawerContent();
    paintOfferHud();
    if (hiddenOfferId!==job.id) openOfferDrawer();
  }
  function closeOffer(jobId) {
    clearOfferCountdown();
    offerActiveId = null;
    pendingOffer = null;
    dockTabs = dockTabs.filter(function (t) { return !(t.kind === "offer" && String(t.jobId) === String(jobId)); });
    paintDrawerContent();
    paintOfferHud();
    if (orderRouteId === String(jobId)) {
      clearDriverMark();
      clearRoute();
    }
    setDrawerHeight(collapsedDrawerH());
  }
  function declineOffer(jobId) {
    if (!pendingOffer || String(pendingOffer.id) !== String(jobId)) return;
    if (pendingOffer.shared) { respondToDispatchOffer("decline",jobId); return; }
    var queued = pendingOffer;
    closeOffer(jobId);
    if (queued.test) {
      var next = queued.drivers.indexOf(queued.driver) + 1;
      if (offersArmed() && queued.drivers[next]) showTestOffer(testOrder, queued.drivers[next]);
      else advanceTestOrder();
    }
  }
  function acceptOffer(jobId) {
    if (!pendingOffer || String(pendingOffer.id) !== String(jobId)) return;
    if (pendingOffer.shared) { respondToDispatchOffer("accept",jobId); return; }
    clearOfferCountdown();
    if (pendingOffer.test) {
      pendingOffer = null;
      testOrder.accepted = true;
      paintActiveOfferCard(testOrder, "active");
      drawAcceptedRoute(testOrder);
      return;
    }
    var received = pendingOffer;
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job && received.jobId) job = jobs.find(function (row) { return row.id === received.jobId; });
    if (!job) job = received;
    ensureHopConfirms(job);
    if (!jobs.filter(function (j) { return String(j.id) === String(job.id); }).length) jobs.unshift(job);
    pendingOffer = null;
    dockTabs = dockTabs.filter(function (tab) { return tab.id !== "offer-" + received.id; });
    if (received.role === "driver" && received.driver) {
      job.driver = received.driver;
      job.driverId = received.driver.id;
    }
    job.stage = Math.max(job.stage || 0, 0);
    job.accepted = true;
    job.note = "Accepted · dual-confirm hops live.";
    saveJobs();
    offerActiveId = job.id;
    /* If this was a routed vendor offer, vendor confirm unlocks delivery */
    if (job.route && job.route.needsVendorConfirm && !job.route.vendorConfirmed) {
      vendorConfirmOrder(job.id);
      return;
    }
    paintActiveOfferCard(job, "active");
    drawAcceptedRoute(job);
    say("Accepted · vendor↔driver then driver↔customer.");
  }
  function confirmHop(jobId, hop, who) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId); })[0];
    if (!job) return;
    ensureHopConfirms(job);
    if (hop !== "pickup" && hop !== "deliver") return;
    if (!job.confirms[hop]) return;
    if (hop === "deliver" && !(job.confirms.pickup.vendor && job.confirms.pickup.driver)) {
      say("Finish vendor handoff first.");
      return;
    }
    job.confirms[hop][who] = true;
    /* mirror legacy flat flags for older UI */
    if (hop === "pickup" && who === "vendor") job.confirms.vendor = true;
    if (hop === "pickup" && who === "driver") job.confirms.driver = true;
    if (hop === "deliver" && who === "driver") job.confirms.driver = true;
    if (hop === "deliver" && who === "client") job.confirms.client = true;
    /* Every order step = confirmed action + messaging */
    postOrderMsg(job, who, hop === "pickup"
      ? (who === "driver" ? "Confirmed at vendor." : "Confirmed handoff ready.")
      : (who === "driver" ? "Confirmed delivered." : "Confirmed received."),
      "confirm");
    if (job.confirms.pickup.vendor && job.confirms.pickup.driver) job.stage = Math.max(job.stage, 2);
    if (job.confirms.deliver.driver && job.confirms.deliver.client) {
      job.stage = Math.max(job.stage, 4);
      say("Chain verified · " + ((job.vendor && job.vendor.name) || "job") + " delivered.");
      archiveTransaction(job, activeExchange);
    } else if (job.confirms.pickup.vendor && job.confirms.pickup.driver) {
      say("Pickup verified · en route to customer.");
      drawAcceptedRoute(job);
      paintDrawerContent();
    } else {
      say((who.toUpperCase()) + " confirmed · need both sides of this hop.");
      paintDrawerContent();
    }
    saveJobs();
    paintActiveOfferCard(job, "active");
    openJobs();
  }
  function throwOffer(job) {
    if (!job || !job.vendor || !job.drop || job.fee == null || !Number.isFinite(Number(job.fee))) return;
    if (![job.vendor.lat, job.vendor.lng, job.drop.lat, job.drop.lng].every(Number.isFinite)) return;
    if (!job.shared && ((testOrder && testOrder.accepted) || (pendingOffer && pendingOffer.test))) return;
    if (pendingOffer) closeOffer(pendingOffer.id);
    resetMapDrawer();
    job = Object.assign({}, job, { id: String(job.id || crypto.randomUUID()) });
    ensureHopConfirms(job);
    offerActiveId = job.id;
    drawerHome = false;
    drawerNews = "";
    $("logo").setAttribute("aria-expanded", "false");
    pendingOffer = job;
    hiddenOfferId=null;
    closeJobs();
    if(!$("sn-checkout-client") || !$("sn-sheet").classList.contains("on"))closeSheet();
    paintActiveOfferCard(job, "pending");
    $("sheet").scrollTop = 0;
    if (job.shared) drawAcceptedRoute(job);
    else {
      if (!cityOn) openCity(job.vendor);
      drawRoute(job.vendor, job.drop, job.driver);
    }
    if (!job.shared) startOfferCountdown(13, function () { declineOffer(job.id); });
  }
  function openOfferDrawer() {
    if (newsSelection) stopNews();
    fitPendingDrawer($("active-offer-body"));
  }
  function offerDrawerH() {
    return Math.max(collapsedDrawerH(), Math.min(maxDrawerH(), Math.round(visibleHeight() * (2 / 3))));
  }
  function collapsedDrawerH() { return drawerMinH+drawerNoticeH; }

  function openSupport() {
    if (checkoutAccount()) workspace.supportDesk();
    else openSupportRequest();
  }
  function openSupportRequest(message, subject, fromVoice) {
    showDrawerPlacement("Request support",
      '<form id="sn-support-request">' +
      '<label>Subject<input class="field" name="subject" minlength="5" maxlength="100" required></label>' +
      '<label>What happened?<textarea class="field" name="message" minlength="10" maxlength="1000" required></textarea></label>' +
      '<button class="sheet-go primary">Send support request</button>' +
      '<p role="status" class="note">Your request goes to the SpaceNet support desk.</p></form>',true);
    var form=$("sn-support-request");
    form.elements.subject.value=subject || "SpaceNet support";
    form.elements.message.value=(message || "").slice(0,1000);
    var receipt=form.querySelector('[role="status"]'), send=form.querySelector("button");
    var previous, requestId;
    form.addEventListener("submit",async function (event) {
      event.preventDefault();
      if (send.disabled) return;
      var entry={subject:form.elements.subject.value.trim(),message:form.elements.message.value.trim()};
      var content=JSON.stringify(entry);
      send.disabled=true;
      receipt.textContent="Sending request…";
      try {
        if (content!==previous) {
          requestId=crypto.randomUUID();
          previous=content;
        }
        var headers={"Content-Type":"application/json"}, token=authToken();
        if (token) headers.Authorization="Bearer "+token;
        var response=await fetch("/api/support",{
          method:"POST",headers:headers,body:JSON.stringify({...entry,request_id:requestId})
        });
        var reply=await response.json();
        if (!response.ok || !reply.ok || typeof reply.ticket!=="string") {
          if (response.status===409) previous=null;
          throw new Error(reply.error || "Support is temporarily unavailable. Try again.");
        }
        var confirmation="Request sent. Ticket "+reply.ticket+".";
        if (form.isConnected) {
          form.elements.subject.readOnly=true;
          form.elements.message.readOnly=true;
          send.hidden=true;
          receipt.textContent=confirmation;
          fitPendingDrawer(form.closest(".drawer-placement"));
        }
        speakIfVoice(confirmation,fromVoice);
      } catch (error) {
        receipt.textContent=error.message || "Could not send the request. Try again.";
        send.disabled=false;
        if (form.isConnected) fitPendingDrawer(form.closest(".drawer-placement"));
      }
    });
  }
  function systemStatus(fromVoice) {
    var order=relevantActiveOrder(), alert=deliveryAttention[0];
    var delivery=dispatchConnectionFailed ? dispatchConnectionMessage
      : alert ? alert.vendor.name+" · "+alert.label
      : order ? order.vendor.name+" · "+trackingText(order)
      : checkoutAccount() ? (trackingAccount===checkoutAccount() ? "No active orders." : "Checking for active orders…")
      : "Sign in to see your orders.";
    var version="Build "+VER+" · "+(navigator.onLine ? "Online" : "Offline");
    var offers=driverAvailable() ? (driverPosition() ? "Delivery offers on" : "Delivery offers on · waiting for a location")
      : checkoutAccount() && SNAuth.activeRoles().driver ? "Delivery offers paused" : "";
    showDrawerPlacement("System status",'<p role="status">'+escHtml(version)+'</p><p>'+escHtml(delivery)+'</p>'+
      (offers ? '<p>'+escHtml(offers)+'</p>' : "")+
      (layoutIssue ? '<p>Layout · '+escHtml(layoutIssue)+'</p>' : "")+
      '<p>Vendor crawler · '+escHtml(vendorCrawlerState)+'</p><p>News crawler · '+escHtml(newsCrawlerState)+'</p>'+
      (order || alert ? '<button class="sheet-go" data-act="track-order" data-id="'+escHtml((alert || order).id)+'">Open order</button>' : "")+
      (checkoutAccount() && dispatchConnectionFailed ? '<button class="sheet-go" data-act="retry-delivery">Retry delivery connection</button>' : "")+
      (layoutIssue ? '<button class="sheet-go" data-act="repair-layout">Rescan layout</button>' : "")+
      (claimMatches.length ? '<button class="sheet-go" data-act="claim-matches">Review possible business matches</button>' : "")+
      '<button class="sheet-go" data-act="request-support">Request support</button>',true);
    speakIfVoice(version+". "+delivery,fromVoice);
  }
  function supportCommand(command,fromVoice) {
    if (/^\/?(?:system status|delivery status|status|what(?:'s| is) happening|what(?:'s| is) wrong)[?.!]*$/i.test(command)) {
      systemStatus(fromVoice);
      return true;
    }
    if (/^\/?retry delivery connection[?.!]*$/i.test(command)) { retryDeliveryConnection(fromVoice); return true; }
    if (/^\/?(?:rescan|repair) layout[?.!]*$/i.test(command)) { repairLayout(); systemStatus(fromVoice); return true; }
    if (/^\/?(?:my business|claim my business)[?.!]*$/i.test(command)) { openClaimMatches(true); return true; }
    if (/^\/?(?:scan nearby|scan nearby shops)[?.!]*$/i.test(command)) { scanNearbyShops(); return true; }
    var match=command.match(/^\/?(support(?: request)?|(?:send|file) (?:a )?support request|report (?:a )?(?:bug|problem))(?=$|[ :.,!?])[\s:.,!?]*(.*)$/is);
    if (!match) return false;
    openSupportRequest(match[2],"SpaceNet support",fromVoice);
    return true;
  }
  function haversineKm(a, b) {
    var R = 6371;
    var p1 = (a.lat * Math.PI) / 180, p2 = (b.lat * Math.PI) / 180;
    var d1 = ((b.lat - a.lat) * Math.PI) / 180, d2 = ((b.lng - a.lng) * Math.PI) / 180;
    var x = Math.sin(d1 / 2) * Math.sin(d1 / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(d2 / 2) * Math.sin(d2 / 2);
    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function isNight() {
    var h = new Date().getHours();
    return h >= 22 || h < 7; /* night surcharge window 22:00–07:00 */
  }
  function quoteDelivery(from, to, opts) {
    opts = opts || {};
    var d = haversineKm(from, to);
    var parts = Math.max(0, Math.ceil(d || 0));
    /* Base: 1 AV€ per km or part-km · 3 AV€ minimum */
    var base = Math.max(3, parts);
    var night = (opts.night === true || (opts.night !== false && isNight())) ? 1 : 0;
    var extraKm = Math.max(0, Math.floor((d - 3) / 3)); /* +1 per each 3 km beyond 3 */
    var weather = (opts.rain || opts.weather) ? 1 : 0;
    /* +1 room service: basement / penthouse / any non-ground (not street/ground) */
    var floor = (opts.floor || opts.nonground || opts.room) ? 1 : 0;
    /* Surcharges included in the delivery price the client pays */
    var fee = base + night + extraKm + weather + floor;
    /* All delivery money → driver (no platform cut on delivery) */
    return {
      km: d,
      base: base,
      night: night,
      extraKm: extraKm,
      weather: weather,
      floor: floor,
      fee: fee,
      driver: fee,
      cut: 0,
      total: fee,
      payUpfront: true
    };
  }
  function loadJobs() {
    try { jobs = JSON.parse(localStorage.getItem("sn:jobs") || "[]") || []; } catch (e) { jobs = []; }
    if (!Array.isArray(jobs)) jobs = [];
    jobs.forEach(function (j) { ensureHopConfirms(j); });
  }
  function saveJobs() { try { jobs.forEach(syncOrderStatus); localStorage.setItem("sn:jobs", JSON.stringify(jobs)); } catch (e) {} }
  function authToken() {
    try { return (window.SNAuth && SNAuth.token && SNAuth.token()) || localStorage.getItem("sn:access") || ""; } catch (e) { return ""; }
  }
  function uniqPlaces(list) {
    var out = [], seen = {};
    list.forEach(function (p) {
      if (!p || !isFinite(p.lat) || !isFinite(p.lng) || !p.name) return;
      if (here && p.src !== "published-catalogue" && haversineKm(here, p) > 40) return;
      var k = p.name.toLowerCase() + ":" + p.lat.toFixed(4) + "," + p.lng.toFixed(4);
      if (seen[k]) return;
      seen[k] = 1;
      out.push(p);
    });
    return out.slice(0, 8);
  }
  function asPlace(row) {
    if (!row) return null;
    var lat = Number(row.lat != null ? row.lat : (row.center && row.center.lat));
    var lng = Number(row.lng != null ? row.lng : row.lon != null ? row.lon : (row.center && row.center.lon));
    var tags = row.tags || {};
    var name = row.name || tags.name || row.display_name || "";
    if (name && name.indexOf(",") >= 0) name = name.split(",")[0];
    if (!name || !isFinite(lat) || !isFinite(lng)) return null;
    return {
      id: String(row.vendor_id || row.id || row.osm_id || (name + lat + lng)),
      name: String(name).slice(0, 80),
      lat: lat,
      lng: lng,
      kind: row.kind || row.category || tags.amenity || tags.shop || "shop",
      phone: row.phone || tags.phone || tags["contact:phone"] || "",
      logo: row.logo || row.photo || row.image || "",
      emoji: row.emoji, email: row.email, hours: row.hours, externalOrdering: row.externalOrdering === true,
      website: row.website || tags.website || tags["contact:website"] || "",
      streetAddress: row.streetAddress || (typeof row.address === "string" ? row.address : row.street),
      cover: row.cover, profile: row.profile, peer: row.peer, posts: row.posts,
      quickCheckout:row.shop?.quickCheckout === true, accountId:row.shop?.contactAccount,
      menu: Array.isArray(row.shop?.menu) ? row.shop.menu : Array.isArray(row.menu) ? row.menu : undefined,
      src: row.src || "osm"
    };
  }
  function liftChrome() {
    var h = 0;
    ["sn-tasks"].forEach(function (id) {
      var el = $(id);
      if (!el || !el.classList.contains("on") || el.classList.contains("min")) return;
      var card = el.querySelector(".card");
      var r = visRect(card);
      if (r) h = Math.max(h, r.height);
    });
    document.documentElement.style.setProperty("--sheet-h", h + "px");
    layoutChrome();
    if (map && typeof map.invalidateSize === "function") {
      try { map.invalidateSize(); } catch (e) {}
    }
    if (routeLayer && map) fitOfferRoute();
  }
  var routeFreeZoom=false;
  function fitStreetBounds(bounds,maxZoom) {
    if (!cityOn || !map || !bounds.isValid()) return;
    var frame=map.getContainer().getBoundingClientRect();
    var top=Math.max(16,Math.round($("top").getBoundingClientRect().bottom-frame.top+12));
    var bottom=Math.max(16,Math.round(frame.bottom-$("drawer").getBoundingClientRect().top+14));
    if (top+bottom>=frame.height-24) return;
    var side=Math.min(60,Math.floor(frame.width*.19));
    map.stop().fitBounds(bounds,{paddingTopLeft:[side,top],paddingBottomRight:[side,bottom],maxZoom,animate:false});
  }
  function fitOfferRoute() {
    if (routeFreeZoom || gpsDriving || radarExpanded || mapSpaceView || !routeLayer ||
        $("drawer").classList.contains("open") && $("sn-gps-controls")) return;
    var bounds=L.latLngBounds([]).extend(routeLayer.getBounds());
    if (driverMark) bounds.extend(driverMark.getLatLng());
    fitStreetBounds(bounds,16);
  }
  function openSheet(title, html) {
    closeResourceMonitor();
    var sh = $("sn-sheet"), card = $("sn-sheet-card");
    if (!sh || !card) return;
    card.innerHTML = '<div class="sheet-bar"><b class="sheet-ttl"></b><button type="button" class="sheet-x" data-act="close">HIDE</button></div><div id="sn-sheet-body"></div>';
    card.querySelector(".sheet-ttl").textContent = title;
    card.querySelector("#sn-sheet-body").innerHTML = html;
    sh.classList.add("on");
    sh.scrollTop = 0;
    setDrawerHeight(Math.max(drawerH,offerDrawerH()));
    paintTopUpEstimate();
    materialize(true);
    liftChrome();
  }
  function closeSheet() { var sh = $("sn-sheet"); if (sh) sh.classList.remove("on"); materialize(needFilter()); liftChrome(); paintDrawerContent(); }
  function paintShopsOnMap() {
    if (!map || typeof L === "undefined") return;
    shopMarks.forEach(function (m) { try { map.removeLayer(m); } catch (e) {} });
    shopMarks = [];
    var discoveredIds = new Set(discoveredShops.map(shop => shop.id));
    var list = discoveredShops.concat(uniqPlaces(shops.filter(shop => !discoveredIds.has(shop.id))));
    list.forEach(function (s) {
      if (!isFinite(s.lat) || !isFinite(s.lng)) return;
      var mark = L.marker([s.lat, s.lng], {
        vendorId: s.id, title: s.name || "Vendor",
        icon: L.divIcon({ className: "actor-pin", html: s.logo ? vendorLogo(s) : escHtml(s.emoji || "🛰️"), iconSize: [32, 32], iconAnchor: [16, 16] })
      });
      mark.bindTooltip(function () {
        var name = document.createElement("span");
        name.textContent = s.name || "Vendor";
        return name;
      }, { direction: "top" });
      mark.on("click", function (e) {
        if (e && e.originalEvent) L.DomEvent.stop(e.originalEvent);
        if (chooseWorkspacePoint(e.latlng)) return;
        if (pickingDestination) { nameDestination(e.latlng); return; }
        openVendor(s);
      });
      mark.addTo(map);
      mark.options.notificationKey=s.id;
      shopMarks.push(mark);
      paintNoticePin(mark);
    });
    paintActorsOnMap();
  }
  function showFound() {
    if (!shops.length) { say("No real pin for that hunt. Try another name near GPS."); return; }
    var seat = shops[0].src === "published-catalogue" ? shops[0] : here || shops[0];
    if (seat) openCity(seat);
    paintShopsOnMap();
    var html = shops.map(function (s, i) {
      var ch = (s.name.match(/[A-Za-zΑ-Ωα-ω]/) || ["·"])[0].toUpperCase();
      return '<button type="button" class="pill" data-act="vendor" data-i="' + i + '"><span class="ph">' + ch + "</span><div><b></b><span></span></div></button>";
    }).join("");
    openSheet("FIND · " + shops.length, html);
    var body = $("sn-sheet-body");
    if (body) {
      var pills = body.querySelectorAll(".pill");
      shops.forEach(function (s, i) {
        if (!pills[i]) return;
        pills[i].querySelector("b").textContent = s.name;
        pills[i].querySelector("span").textContent = (s.kind || "shop") + (s.phone ? " · " + s.phone : "") + (here ? " · " + haversineKm(here, s).toFixed(1) + " km" : "");
      });
    }
    say(shops.length + " real pin" + (shops.length === 1 ? "" : "s") + ". Tap one to order.");
  }
  function fetchJson(url, opts) {
    return fetch(url, opts || {}).then(function (r) { return r.json().catch(function () { return null; }); }).catch(function () { return null; });
  }
  function huntApi(q) {
    var url = "/api/find?q=" + encodeURIComponent(q);
    if (here) url += "&lat=" + here.lat.toFixed(4) + "&lng=" + here.lng.toFixed(4);
    else url += "&op=vendor-catalogue";
    return fetchJson(url).then(function (j) {
      return ((j && j.places) || []).map(function (p) { return asPlace({...p,src:p.src || "find"}); }).filter(Boolean);
    });
  }
  function suggestLocal(q) {
    q = String(q || "").trim().toLowerCase();
    var pool = loadActors().concat(discoveredShops,shops);
    if (!q) return pool.slice(0, 8);
    return pool.filter(function (s) {
      return s && String(s.name || "").toLowerCase().indexOf(q) >= 0;
    }).slice(0, 8);
  }
  function paintSearchSuggest(q) {
    var box = $("sn-suggest");
    if (!box) return;
    if (globalViewActive() || SpaceNetAssistant.command(q)) { box.hidden=true;return; }
    var rows = suggestLocal(q);
    if (!rows.length) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = rows.map(function (s, i) {
      return '<button type="button" class="sug" data-act="suggest" data-i="' + i + '" data-name="' + String(s.name).replace(/"/g, "") + '">' +
        String(s.name).replace(/[<>]/g, "") + (s.famous ? " · famous" : "") + "</button>";
    }).join("");
    box.__rows = rows;
  }
  function hunt(q) {
    q = String(q || "").trim();
    if (!q) {
      shops = uniqPlaces(shops || []);
      if (shops.length) { if (!cityOn) openCity(shops[0]); paintShopsOnMap(); showFound(); }
      return;
    }
    materialize(true);
    say("Finding " + q + "…");
    var local = suggestLocal(q);
    var go = function () {
      /* Lean: one server path (/api/find). No browser Nominatim/Overpass (CORS + triple work). */
      huntApi(q).then(function (rows) {
        shops = uniqPlaces(local.concat(rows || []));
        showFound();
      });
    };
    if (!here) huntApi(q).then(function (rows) {
      if (rows.length) {
        shops = uniqPlaces(rows);
        showFound();
      } else locate(function (pt) { land(pt, false); go(); });
    });
    else go();
  }
  function pullListings() {
    if (!here) return;
    var url = "/api/space?lat=" + Number(here.lat).toFixed(2) + "&lng=" + Number(here.lng).toFixed(2);
    fetchJson(url, { cache: "no-store" }).then(function (j) {
      var rows = (j && (j.shops || j.rows || [])) || [];
      rows.forEach(function (r) {
        var p = asPlace(r);
        if (p && !loadTestPins().some(pin => pin.id === p.id)) shops.push(p);
      });
      shops = uniqPlaces(shops);
      if (shops.length) paintShopsOnMap();
    });
    if (!listingTried) {
      listingTried = true;
      /* Lean: nearby pins come from /api/space + famous locals; hunt uses /api/find only. */
      if (shops.length) {
        paintShopsOnMap();
        say("GPS " + here.lat.toFixed(4) + "," + here.lng.toFixed(4) + " · " + shops.length + " places around you.");
      } else if (here) say("GPS " + here.lat.toFixed(4) + "," + here.lng.toFixed(4) + " · talk a shop name to hunt");
    }
  }
  function vendorMenu(s) {
    var base = s && Array.isArray(s.menu) ? s.menu : [];
    var published = base.filter(item=>!item.sample);
    if (published.length) base=published;
    else if (s?.discovered && usesTestCheckout(s)) base=suggestedVendorMenu(s);
    return base.map(function (m, i) {
      return {
        i: i,
        sample:!!m.sample, weight_g:m.weight_g, volume_ml:m.volume_ml, temperature_c:m.temperature_c, expires:m.produced_at && m.lifetime_minutes ? Date.parse(m.produced_at)+60000*m.lifetime_minutes : null, source: m.source, name: m.name || ("Item " + (i + 1)),
        price: Number(m.price) || 0,
        note: m.note || m.desc || "",
        hours: m.hours || m.availability || "Today",
        stock: m.stock || "in",
        photo: m.photo || m.image || "",
        from: m.from, until: m.until, days: m.days, category: m.category,
        limited: Number.isInteger(m.quantity),
        quantity: Number.isInteger(m.quantity) && m.quantity >= 0 ? m.quantity : 99
      };
    });
  }
  function suggestedVendorMenu(shop) {
    var name=String(shop.name || "").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    var kind=[shop.kind,shop.category,shop.cuisine].join(" ").toLowerCase();
    var choices=[
      [ /souvlak|gyros?|gyro|kebab|ψησταρ|σουβλακ|γυρο|κεμπαπ/, [["Gyros pita",5.5],["Chicken souvlaki",3.5],["Greek salad",6]] ],
      [ /pizz|πιτσ/, [["Margherita pizza",9],["Mushroom pizza",11],["Garlic bread",4]] ],
      [ /coffee|café|cafe|espresso|καφε/, [["Espresso",2.5],["Freddo cappuccino",3.5],["Croissant",3]] ],
      [ /bakery|bread|αρτοποι|φουρν/, [["Sesame koulouri",1.5],["Cheese pie",3],["Sourdough loaf",4.5]] ],
      [ /ice cream|gelato|παγωτ/, [["Vanilla gelato",3],["Chocolate gelato",3],["Fruit sorbet",3.5]] ],
      [ /tavern|taverna|greek|ταβερν|μεζε/, [["Greek salad",6],["Grilled chicken",10],["Tzatziki and pita",4]] ],
      [ /fast.food|burger|μπεργκερ/, [["Chicken wrap",6],["Cheeseburger",7],["Fries",3]] ],
      [ /restaurant|food|dining|εστιατορ/, [["Mixed salad",6],["Grilled chicken plate",11],["Pasta with tomato",9]] ],
      [ /bar|pub|taproom/, [["Soft drink",3],["Bottled water",2],["Mixed nuts",4]] ],
      [ /supermarket|grocery|convenience|market/, [["Milk",2],["Bread",2],["Bottled water",1.5]] ],
      [ /jewel|silver|gold|κοσμημ/, [["Silver pendant",18],["Silver earrings",20],["Beaded bracelet",8]] ],
      [ /gift|souvenir|τουριστ/, [["Rhodes postcard",2],["Souvenir magnet",4],["Local keepsake",8]] ],
      [ /clothes|fashion|boutique/, [["Cotton T-shirt",12],["Scarf",9],["Cap",10]] ],
      [ /pharmacy|φαρμακ/, [["Plasters",3],["Sunscreen",10],["Hand sanitiser",4]] ],
      [ /cosmetics|beauty/, [["Hand cream",5],["Lip balm",3],["Cleansing gel",7]] ],
      [ /book|bookshop/, [["Paperback",12],["Travel guide",14],["Notebook",5]] ],
      [ /laundry|dry.clean/, [["Wash and fold",10],["Shirt pressing",4],["Dry-cleaning enquiry",0]] ],
      [ /optician|eyewear/, [["Glasses case",5],["Lens cloth",3],["Eye test enquiry",0]] ],
      [ /electronics|computer|it services/, [["USB cable",8],["Wall charger",12],["Power adapter",15]] ],
      [ /hotel|hostel|guest house/, [["Breakfast enquiry",0],["Room availability enquiry",0],["Airport transfer enquiry",0]] ]
    ];
    var match=choices.find(row=>row[0].test(name)) || choices.find(row=>row[0].test(kind));
    var items=match ? match[1] : [["Ask about products",0],["Check availability",0],["Request a quote",0]];
    return items.map(([label,price])=>({name:label,price,sample:true,note:price?"Suggested for test checkout":"Ask the vendor for details"}));
  }
  function cartQty(i) { return Math.max(0, Number((cart.items && cart.items[i]) || 0) | 0); }
  function cartSubtotal() {
    if (!vendor) return 0;
    var menu = vendorMenu(vendor), sum = 0;
    menu.forEach(function (m) { sum += cartQty(m.i) * m.price; });
    return Math.round(sum * 100) / 100;
  }
  function cartFee(sub) { return Math.round((Number(sub) || 0) * FEE_PCT * 100) / 100; }
  function orderCharge(subtotal, delivery) {
    var basis = subtotal + delivery;
    return Math.round((basis + cartFee(basis)) * 100) / 100;
  }
  function openVendor(s) {
    if (!vendor || profileId(s) !== profileId(vendor)) {
      var draft=recoveryRead("cart",checkoutAccount());
      cart = draft?.vendor?.id===s.id && Date.now()-draft.updated<=86400000 ? draft.cart : { items: {}, comment: "" };
    }
    vendor = s;
    loadStorefront(s);
    if (s.test || s.quickCheckout || s.externalOrdering) { renderVendorShop(); return; }
    if (map && isFinite(s.lat)) map.setView([s.lat, s.lng], 17);
    renderVendorShop();
    if (s.discovered || !s.registered && !s.menu?.length) fetchJson("/api/vendor-menu?vendor=" + encodeURIComponent(profileId(s)),{headers:authToken()?{Authorization:"Bearer "+authToken()}:{}}).then(function (data) {
      if ((!data?.found && !data?.registered) || vendor !== s || !drawerProfile || drawerProfile.actor !== s) return;
      var items = Array.isArray(data.items) && (data.items.some(item=>!item.sample) || !s.menu?.length) ? data.items : s.menu;
      var previousItems=vendorMenu(s);
      s.logo=data.logo || s.logo; s.cover=data.cover || s.cover; s.messaging=data.messaging || s.messaging;
      s.menuStored=data.stored;
      s.canEdit = data.canEdit;
      s.editorAccount = checkoutAccount();
      s.email = data.email || s.email;
      s.phone = data.phone || s.phone;
      s.website = data.website || s.website;
      s.streetAddress = data.streetAddress || [data.address?.street,data.address?.housenumber,data.address?.city].filter(Boolean).join(" ") || s.streetAddress;
      s.hours = data.hours || s.hours;
      s.registered = data.registered;
      s.menu = items;
      if (Object.keys(cart.items).length) {
        var updated=vendorMenu(s), quantities={}, removed=false;
        for (var previous of previousItems) {
          var count=cartQty(previous.i);
          if (!count) continue;
          var matches=updated.filter(item=>item.name===previous.name && item.price===previous.price &&
            item.sample===previous.sample && itemAvailable(item));
          if (matches.length!==1) { removed=true; continue; }
          quantities[matches[0].i]=(quantities[matches[0].i] || 0)+count;
        }
        cart.items=quantities;
        saveCheckoutDraft();
        if (removed) orderGuidance("Some selected items changed. Review the updated menu before ordering.");
      }
      renderVendorShop();
    });
    var ds = s && (s.vendor_type === "delivery_services" || s.kind === "delivery_services");
    say(s.name + (ds ? " · delivery services · same UX as food · AV€ · 3% fee." : " · profile + menu. Order in AV€ · 3% fee."));
  }
  function removeTestPinButton(pin) {
    return '<button type="button" class="sheet-go" data-act="remove-test-pin" data-id="' + escHtml(pin.id) + '">Remove pin</button>';
  }
  function itemAvailable(item) {
    if (item?.sample && vendor?.storefront) return false;
    if (!item || item.stock === "out" || item.quantity === 0 || (item.price <= 0 && !vendor?.externalOrdering) || item.expires && Date.now()>=item.expires) return false;
    if (item.days && !item.days.includes(new Date().getDay())) return false;
    if (!item.from || !item.until || item.from === item.until) return true;
    var now = new Date();
    var clock = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    return item.from < item.until
      ? clock >= item.from && clock < item.until
      : clock >= item.from || clock < item.until;
  }
  async function menuPhoto(file, size) {
    if (!file || !file.size) return "";
    if (!file.type.startsWith("image/") || file.size > 12 * 1024 * 1024) throw new Error("Choose an image under 12 MB.");
    var image;
    try {
      image = await createImageBitmap(file);
      var scale = Math.min(1, (size || 400) / Math.max(image.width, image.height));
      var preview = document.createElement("canvas");
      preview.width = Math.max(1, Math.round(image.width * scale));
      preview.height = Math.max(1, Math.round(image.height * scale));
      preview.getContext("2d").drawImage(image, 0, 0, preview.width, preview.height);
      return preview.toDataURL("image/jpeg", 0.78);
    } catch (e) {
      throw new Error("This photo could not be opened. Try a JPEG or PNG.");
    } finally {
      if (image) image.close();
    }
  }
  var starterProducts = [
    { name: "Margherita pizza", note: "Tomato, mozzarella and basil.", price: 12, photo: "/js/spacenet/assets/products/pizza.webp" },
    { name: "Espresso", note: "Freshly brewed espresso.", price: 3, photo: "/js/spacenet/assets/products/coffee.webp" },
    { name: "Amber beer", note: "Chilled amber beer, 330 ml.", price: 5, photo: "/js/spacenet/assets/products/beer.webp" }
  ];
  function productGallery() {
    var recent = loadTestPins().flatMap(function (pin) { return (pin.menu || []).slice().reverse(); });
    recent.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    var byName = new Map();
    recent.forEach(function (item) {
      var key = item.name.trim().toLowerCase();
      if (!byName.has(key)) byName.set(key, item);
    });
    var starters = starterProducts.map(function (item) {
      var key = item.name.toLowerCase();
      var reusable = byName.get(key);
      byName.delete(key);
      return reusable || item;
    });
    return starters.concat(Array.from(byName.values())).slice(0, 15);
  }
  function renderGallery(items) {
    return '<div class="product-gallery" aria-label="Product gallery">' + items.map(function (item, i) {
      var photo = item.photo ? '<img src="' + escHtml(item.photo) + '" alt="" loading="lazy">' : '';
      return '<button type="button" data-product="' + i + '">' + photo + '<span>' + escHtml(item.name) + '</span></button>';
    }).join("") + '</div>';
  }
  var menuColumns = ["photo", "description", "category", "price", "quantity", "available_from", "available_until", "days", "name","weight_g","temperature_c","produced_at","lifetime_minutes","volume_ml"];
  var menuDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  function downloadMenuTemplate() {
    var csv = menuColumns.join(",") + "\r\n" +
      ",Tomato and mozzarella,Pizza,12.00,20,11:00,22:00,Mon Tue Wed Thu Fri Sat Sun,Margherita pizza,350,60," + new Date().toISOString() + ",60,\r\n";
    var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    var download = document.createElement("a");
    download.href = url;
    download.download = "spacenet-menu-template.csv";
    download.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function readMenuCsv(csv) {
    var rows = [], row = [], value = "", quoted = false, closed = false;
    csv = csv.replace(/^\uFEFF/, "");
    for (var i = 0; i <= csv.length; i++) {
      var c = csv[i];
      if (quoted) {
        if (c !== '"') value += c || "";
        else if (csv[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (c === "," || c === "\n" || c === "\r" || c === undefined) {
        row.push(value.trim());
        value = "";
        closed = false;
        if (c !== ",") {
          if (row.some(Boolean)) rows.push(row);
          row = [];
          if (c === "\r" && csv[i + 1] === "\n") i++;
        }
      } else if (c === '"' && !value && !closed) quoted = true;
      else if (closed || c === '"') throw new Error("Check quoted cells in the CSV.");
      else value += c;
    }
    if (quoted) throw new Error("An item has an unclosed quote.");
    var header = rows.shift();
    var columns = [9,13].includes(header?.length) ? menuColumns.slice(0,header.length) : menuColumns;
    if (!header || header.map(function (cell) { return cell.toLowerCase(); }).join(",") !== columns.join(",")) {
      throw new Error("Use the column names and order in the sample CSV.");
    }
    if (!rows.length || rows.length > 200) throw new Error("Upload between 1 and 200 items.");
    return rows.map(function (cells, i) {
      var [photo, note, category, price, quantity, from, until, days, name, weight, temperature, produced, lifetime, volume] = cells;
      var weekdays = days ? Array.from(new Set(days.toLowerCase().split(/[\s;,]+/).filter(Boolean).map(function (day) { return menuDays.indexOf(day); }))) : null;
      var clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
      if (cells.length !== columns.length || weight && (!Number.isFinite(Number(weight)) || Number(weight)<=0) ||
          volume && (!/^\d{1,7}$/.test(volume) || Number(volume)<1) ||
          temperature && !Number.isFinite(Number(temperature)) || !!produced !== !!lifetime ||
          produced && (!/(Z|[+-]\d\d:\d\d)$/i.test(produced) || !Number.isFinite(Date.parse(produced)) || !/^\d+$/.test(lifetime) || Number(lifetime)<1 || Number(lifetime)>5256000) || !name || name.length > 80 || note.length > 300 || category.length > 60 ||
          photo && (photo.length > 2048 || !/^https:\/\/[^\s]+$/i.test(photo)) ||
          !/^\d{1,4}(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0 ||
          !/^\d{1,5}$/.test(quantity) || !!from !== !!until || from && (!clock.test(from) || !clock.test(until)) ||
          weekdays && (!weekdays.length || weekdays.includes(-1))) {
        throw new Error("Check item " + (i + 1) + " for missing or invalid values.");
      }
      return { name: name, photo: photo, note: note, category: category, price: Number(price),
        weight_g:weight?Number(weight):null, volume_ml:volume?Number(volume):null, temperature_c:temperature?Number(temperature):null, produced_at:produced || null,lifetime_minutes:lifetime?Number(lifetime):null, quantity: Number(quantity), days: weekdays, from: from, until: until, savedAt: Date.now(),
        hours: from && from !== until ? from + "–" + until : "All day" };
    });
  }
  function importTestMenu() {
    if (!vendor) return;
    var shop = vendor;
    var state = profileOrdersFor(shop);
    if (!shop.test && !(state?.data?.can_manage_menu || shop.canEdit && shop.editorAccount===checkoutAccount())) return;
    var vendorId = vendor.id;
    openSheet("Import menu", '<form id="sn-import-menu" class="test-form">' +
      '<p class="note">Use HTTPS photo links and save your spreadsheet as comma-separated CSV. Imported rows are added to your menu.</p>' +
      '<button type="button" class="sheet-go" data-act="menu-template">Download sample spreadsheet</button>' +
      '<label>Menu spreadsheet<input class="field" type="file" name="menuFile" accept=".csv,text/csv" required></label>' +
      '<p class="note" role="alert"></p><button class="sheet-go primary">Upload menu</button></form>');
    $("sn-import-menu").addEventListener("submit", async function (e) {
      e.preventDefault();
      var form = e.currentTarget, file = form.elements.menuFile.files[0];
      var alert = form.querySelector('[role="alert"]');
      var submit = form.querySelector('button:not([type])');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        if (!file || file.size > 512000) throw new Error("Choose a CSV file under 500 KB.");
        var items = readMenuCsv(await file.text());
        if (!form.isConnected || !$("sn-sheet").classList.contains("on") || !vendor || vendor.id !== vendorId) return;
        if (!shop.test) {
          var token = authToken();
          var result = await fetchJson("/api/vendor-menu?vendor=" + encodeURIComponent(vendorId), {
            method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
            body: JSON.stringify({ items: items })
          });
          if (!result || !Array.isArray(result.items)) throw new Error("The vendor menu could not be saved.");
          if (vendor === shop && token === authToken() && $("sn-import-menu") === form) {
            shop.registered = true;
            shop.menu = result.items;
            renderVendorShop();
          }
          return;
        }
        var pins = loadTestPins();
        var pin = pins.find(function (row) { return row.id === vendorId; });
        if (!pin) throw new Error("This vendor pin was removed.");
        pin.menu = (pin.menu || []).concat(items);
        if (!updateTestPins(pins, true)) throw new Error("Could not save the menu on this device.");
        vendor = pin;
        renderVendorShop();
      } catch (error) { alert.textContent = error.message; }
      finally { submit.disabled = false; }
    });
  }
  function editTestMenu() {
    if (!vendor || !vendor.test) return;
    var vendorId = vendor.id, gallery = productGallery(), galleryPhoto = "";
    openSheet("List an item",
      '<form id="test-item-form" class="test-form">' +
      '<button type="button" class="sheet-go" data-act="import-test-menu">Upload spreadsheet</button>' +
      '<button type="button" class="sheet-go" data-act="menu-template">Download sample spreadsheet</button>' +
      renderGallery(gallery) +
      '<p class="note" id="sn-product-selected" aria-live="polite"></p>' +
      '<label>Name<input class="field" name="name" maxlength="80" required></label>' +
      '<label>Photo<input class="field" name="photo" type="file" accept="image/*"></label>' +
      '<label>Description<textarea class="field" name="note" maxlength="300"></textarea></label>' +
      '<label>Price (AV€)<input class="field" name="price" type="number" min="0.01" max="99999" step="0.01" required></label>' +
      '<label>Volume (mL)<input class="field" name="volume" type="number" min="1" max="9999999"></label>' +
      '<label><input name="stock" type="checkbox" checked> Available</label>' +
      '<div class="test-times"><label>Available from<input class="field" type="time" lang="en-GB" name="from"></label>' +
      '<label>Available until<input class="field" type="time" lang="en-GB" name="until"></label></div>' +
      '<p class="note">Times use this device’s clock. Leave both blank for all day.</p>' +
      '<p role="alert" class="note"></p><button class="sheet-go primary">Save item</button>' +
      '<button type="button" class="sheet-go" data-act="test-menu">Back</button></form>');
    var form = $("test-item-form");
    form.addEventListener("click", function (e) {
      var card = e.target.closest("[data-product]");
      if (!card) return;
      var item = gallery[Number(card.dataset.product)];
      form.elements.name.value = item.name;
      form.elements.note.value = item.note || "";
      form.elements.price.value = item.price || "";
      form.elements.volume.value = item.volume_ml || "";
      form.elements.from.value = item.from || "";
      form.elements.until.value = item.until || "";
      form.elements.stock.checked = item.stock !== "out";
      form.elements.photo.value = "";
      galleryPhoto = item.photo || "";
      form.requestSubmit();
    });
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var data = new FormData(form);
      var alert = form.querySelector('[role="alert"]');
      var submit = form.querySelector('button:not([type])');
      var from = data.get("from"), until = data.get("until");
      var name = data.get("name").trim();
      if (!name) { alert.textContent = "Enter an item name."; return; }
      if (!!from !== !!until) { alert.textContent = "Enter both availability times."; return; }
      submit.disabled = true;
      try {
        var photo = (await menuPhoto(data.get("photo"))) || galleryPhoto;
        if (!form.isConnected || !$("sn-sheet").classList.contains("on") || !vendor || vendor.id !== vendorId) return;
        var pins = loadTestPins();
        var pin = pins.find(function (row) { return row.id === vendorId; });
        if (!pin) throw new Error("This vendor pin was removed.");
        pin.menu = (pin.menu || []).concat({
          name: name, photo: photo, note: data.get("note").trim(), price: Number(data.get("price")), volume_ml:Number(data.get("volume")) || null,
          stock: data.has("stock") ? "in" : "out", from: from, until: until, savedAt: Date.now(),
          hours: from && from !== until ? from + "–" + until : "All day"
        });
        if (updateTestPins(pins, true)) {
          vendor = pin;
          publishQuickVendor();
          renderVendorShop();
        }
      } catch (error) {
        alert.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
  }
  var testCredit = null;
  var testCreditToken = "";
  var testSubmitting = false;
  var directCheckoutAccount="";
  async function testCheckoutRequest(body,retried) {
    var token = authToken(), account=checkoutAccount();
    if (!token) return { error: "auth_required" };
    try {
      if(account && directCheckoutAccount===account && window.SNAuth?.checkoutRpc) {
        var direct=await SNAuth.checkoutRpc(body).catch(()=>null);
        if(direct && account!==checkoutAccount()) return {error:"auth_changed"};
        if(direct && direct.error!=="auth_required") {
          if(Number.isInteger(direct.balance_cents)){testCredit=direct.balance_cents;testCreditToken=token;paintTestCredit();}
          return direct;
        }
        directCheckoutAccount="";
      }
      var response = await fetch("/api/test-checkout", {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        signal:AbortSignal.timeout(12000),
        body: body ? JSON.stringify(body) : undefined
      });
      var result = await response.json().catch(()=>({error:"test_checkout_unavailable"}));
      if(response.status>=500 && window.SNAuth?.checkoutRpc && (!body || ["create","poll","presence"].includes(body.action))) {
        var recovered=await SNAuth.checkoutRpc(body).catch(()=>null);
        if(recovered){result=recovered;if(!result.error && account===checkoutAccount()) directCheckoutAccount=account;}
      }
      if ((response.status===401 || result.error==="auth_required") && !retried && account && window.SNAuth?.session) {
        if (token===authToken()) await SNAuth.session();
        if (account===checkoutAccount() && token!==authToken()) return testCheckoutRequest(body,true);
      }
      if (account !== checkoutAccount()) return {error:"auth_changed"};
      if (Number.isInteger(result.balance_cents)) {
        testCredit = result.balance_cents;
        testCreditToken = token;
        paintTestCredit();
      }
      return result;
    } catch (e) {
      return { error: "test_checkout_unavailable" };
    }
  }
  function testCoinText(cents) {
    return (cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 }) + " AV€";
  }
  function paintTestCredit() {
    var label = $("sn-test-credit");
    if (label) label.textContent = testCreditToken === authToken() && testCredit != null
      ? "Test credit: " + testCoinText(testCredit) : "Test credit unavailable";
  }
  function recoveryRead(key, account) {
    try {return JSON.parse(localStorage.getItem("sn:recovery:"+account+":"+key) || "null");}
    catch {return null;}
  }
  function recoveryWrite(key, account, data) {
    if (!account) return;
    var address="sn:recovery:"+account+":"+key;
    try {
      if (data==null) localStorage.removeItem(address);
      else localStorage.setItem(address,JSON.stringify(data));
    } catch {}
  }
  function saveCheckoutDraft() {
    var me=checkoutAccount();
    if (!me || !vendor) return;
    var note=$("sn-order-comment");
    if (note) cart.comment=note.value;
    if (Object.values(cart.items).some(Boolean)) recoveryWrite("cart",me,{
      vendor,cart,pin:pickedCheckoutAddress?.account===me?pickedCheckoutAddress:null,updated:Date.now()
    });
    else if (recoveryRead("cart",me)?.vendor?.id===vendor.id) recoveryWrite("cart",me,null);
  }
  var recoveredAccount="", recoveredCheckout=null;
  function recoverCheckoutDraft() {
    var me=checkoutAccount();
    if (!me || recoveredAccount===me) return;
    recoveredAccount=me;
    var draft=recoveryRead("cart",me);
    if (!draft?.vendor || !draft.cart?.items || Date.now()-draft.updated>86400000 ||
        (recoveryRead("create",me) || recoveryRead("vendor-order",me)) || $("sn-sheet").classList.contains("on") ||
        new URLSearchParams(location.search).has("listing") || new URLSearchParams(location.search).has("paypal")) return;
    var saved=draft.vendor.test?loadTestPins().find(pin=>pin.id===draft.vendor.id):draft.vendor;
    if (!saved) return;
    if (draft.pin?.account===me) pickedCheckoutAddress=draft.pin;
    recoveredCheckout={account:me,vendor:saved,cart:draft.cart};
    paintDeliveryAttention();
  }
  function continueRecoveredCheckout() {
    if (!recoveredCheckout || recoveredCheckout.account!==checkoutAccount()) return;
    ({vendor,cart}=recoveredCheckout);
    recoveredCheckout=null;
    paintDeliveryAttention();
    resumeCheckout();
  }
  function sameSubmission(a,b) {
    return JSON.stringify(a?.orders)===JSON.stringify(b?.orders);
  }
  function makeDeliverySubmission(payloads) {
    var me=checkoutAccount(), last=recoveryRead("create",me);
    if (last && JSON.stringify(last.orders.map(order=>order.payload))===JSON.stringify(payloads)) return last;
    if (last) return null;
    return {submitted:Date.now(), orders:payloads.map(payload=>({order_id:crypto.randomUUID(),payload}))};
  }
  var dispatchRecoveryAt=0;
  async function recoverSubmittedDelivery(me) {
    var saved=recoveryRead("create",me);
    if (!saved?.orders?.length || Date.now()<dispatchRecoveryAt || testSubmitting) return;
    if (Date.now()-saved.submitted>86400000) {
      recoveryWrite("create",me,null);
      orderGuidance("An earlier delivery needs review. Check Orders before submitting it again.");
      return;
    }
    dispatchRecoveryAt=Date.now()+12000;
    var data=await dispatchRequest("create",{orders:saved.orders,driver_position:driverAvailable()?driverPosition():null});
    if (me!==checkoutAccount() || !data.ok) return;
    if (sameSubmission(saved,recoveryRead("create",me))) {
      recoveryWrite("create",me,null);
      var draft=recoveryRead("cart",me);
      if (draft?.vendor?.id===saved.orders[0].payload.vendor.id) recoveryWrite("cart",me,null);
    }
    orderGuidance("Resumed your delivery request.");
    await displayDispatch(data);
  }
  var pickingDestination = false;
  var destinationDrawerHeight = 0;
  function checkoutAccount() {
    var account = window.SNAuth && SNAuth.user && SNAuth.user();
    return signed() && authToken() && account ? String(account.id || account.email) : "";
  }
  function resumeCheckout() {
    if (!vendor) return;
    saveCheckoutDraft();
    if (vendor.storefront?.fulfillment==="pickup") openStorefrontPickup(vendor);
    else if (vendor.storefront) openOrderScreen();
    else if (vendor.externalOrdering && !vendor.storefront) openVendorOrderRequest();
    else if (usesTestCheckout(vendor)) openTestCheckout();
    else openOrderScreen();
  }
  function openVendorOrderRequest() {
    var items=vendorMenu(vendor).filter(item=>cartQty(item.i)>0);
    if (!items.length) return;
    var lines=items.map(item=>cartQty(item.i)+" × "+item.name);
    var draft="mailto:"+vendor.email+"?subject="+encodeURIComponent("Order request for "+vendor.name)+"&body="+
      encodeURIComponent("Hello, please confirm availability and pricing for:\n\n"+lines.join("\n"));
    openSheet("Place order",
      '<ul>'+lines.map(line=>'<li>'+escHtml(line)+'</li>').join('')+'</ul>'+
      '<p class="note">The vendor confirms price, availability and delivery.</p>'+
      (vendor.email ? '<a class="sheet-go primary" href="'+escHtml(draft)+'">Email order request</a>' : '')+
      (vendor.phone ? '<a class="sheet-go" href="tel:'+escHtml(vendor.phone.replace(/[^+\d]/g,""))+'">Call to order</a>' : '')+
      '<a class="sheet-go" href="'+escHtml(vendor.website)+'" target="_blank" rel="noopener">Continue on vendor website</a>');
  }
  function requireCheckoutSignIn() {
    if (checkoutAccount()) return true;
    openSheet("Sign in to order", '<p class="note">Sign in to choose a delivery location and pay.</p>' +
      '<button type="button" class="sheet-go primary" data-act="checkout-sign-in">Sign in</button>');
    return false;
  }
  function startCheckoutSignIn() {
    try {
      sessionStorage.removeItem("sn:history-after-auth");
      sessionStorage.setItem("sn:checkout-after-auth", JSON.stringify({ vendor: vendor, cart: cart }));
    } catch (e) {}
    if (window.SNAuth && SNAuth.open) SNAuth.open();
  }
  function restoreCheckoutAfterAuth() {
    if (!checkoutAccount()) return;
    var draft, historyPending;
    try {
      historyPending = sessionStorage.getItem("sn:history-after-auth") === "1";
      sessionStorage.removeItem("sn:history-after-auth");
      draft = JSON.parse(sessionStorage.getItem("sn:checkout-after-auth") || "null");
      sessionStorage.removeItem("sn:checkout-after-auth");
    } catch (e) {}
    if (historyPending) {
      var historyAuth = $("sn-me-sheet");
      if (historyAuth) historyAuth.classList.remove("on");
      openTransactionHistory();
      return;
    }
    if (!draft || !draft.vendor || !draft.cart) return;
    vendor = draft.vendor.test ? loadTestPins().find(function (pin) { return pin.id === draft.vendor.id; }) : draft.vendor;
    if (!vendor) { closeSheet(); return; }
    cart = draft.cart;
    var authSheet = $("sn-me-sheet");
    if (authSheet) authSheet.classList.remove("on");
    resumeCheckout();
  }
  function deliveryStorageKey() { return "sn:client-locations:" + checkoutAccount(); }
  function savedDeliveryLocations() {
    if (!checkoutAccount()) return [];
    try {
      var saved = JSON.parse(localStorage.getItem(deliveryStorageKey()) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch (e) { return []; }
  }
  function deliveryLocations() {
    var account = checkoutAccount();
    var known = loadActors().concat(loadTestPins()).filter(function (pin) {
      return pin.role === "client" && (pin.accountId === account || pin.test && !pin.accountId);
    });
    return Array.from(new Map(savedDeliveryLocations().concat(known).map(function (pin) { return [pin.id, pin]; })).values());
  }
  var checkoutStops = [];
  function deliveryPicker() {
    return '<fieldset id="sn-checkout-client"><legend>Where should we deliver?</legend><label id="account-address-label" for="checkout-address">Account or selected address</label><select class="field" id="checkout-address" aria-label="Delivery address"></select><button type="button" class="sheet-go" data-act="checkout-new-client">Place a delivery pin on the map</button><button type="button" class="sheet-go" data-act="checkout-gps">Use my current GPS location</button><button type="button" class="sheet-go" id="save-delivery-pin" hidden>Save this location to my addresses</button></fieldset>';
  }
  function selectedDeliveries() { return checkoutStops.slice(); }
  var pickedCheckoutAddress=null;
  function mountDeliveryPicker(clients,update) {
    var options=clients.slice(), select=$("checkout-address");
    if(pickedCheckoutAddress && pickedCheckoutAddress.account===checkoutAccount()) options.unshift(pickedCheckoutAddress);
    options=Array.from(new Map(options.map(pin=>[pin.id,pin])).values());
    var pin=options.find(p=>deliverySelection.has(p.id)) || options[0];
    options.forEach(p=>select.add(new Option(p.name,p.id)));
    select.hidden=!options.length;
    $("account-address-label").hidden=!options.length;
    select.onchange=function(){
      checkoutStops=options.filter(p=>p.id===select.value);
      deliverySelection=new Set(checkoutStops.map(p=>p.id));
      var chosen=checkoutStops[0],save=$("save-delivery-pin");
      save.hidden=!chosen || chosen.id!==pickedCheckoutAddress?.id || clients.some(p=>p.id===chosen.id);
      save.onclick=function(){
        var saved=Object.assign({},chosen,{savedDelivery:true,role:"client",accountId:checkoutAccount()});
        try {localStorage.setItem(deliveryStorageKey(),JSON.stringify([saved,...savedDeliveryLocations().filter(p=>p.id!==saved.id)].slice(0,120)));save.hidden=true;}
        catch {orderGuidance("This browser could not save the address.");}
      };
      markDelivery(chosen);
      saveCheckoutDraft();
      update();
    };
    if(pin) select.value=pin.id;
    select.onchange();

  }
  var deliveryMarker;
  function markDelivery(pin) {
    if(deliveryMarker) {deliveryMarker.remove();deliveryMarker=null;}
    if(!map || !pin) return;
    requestAnimationFrame(()=>{if(cityOn && deliveryMarker) map.panInside([pin.lat,pin.lng],{paddingTopLeft:[20,85],paddingBottomRight:[20,Math.min(drawerH+35,window.innerHeight-140)],animate:false});});
    deliveryMarker=L.marker([pin.lat,pin.lng],{interactive:false,keyboard:false,zIndexOffset:1100,
      icon:L.divIcon({className:"delivery-destination",html:"📍",iconSize:[30,30],iconAnchor:[15,30]})})
      .addTo(map).bindTooltip("Deliver here",{permanent:true,direction:"top",offset:[0,-27]});
  }
  function deliveryTotal(entries) {
    var subtotal = cartSubtotal();
    return entries.reduce(function (sum, entry) {
      return sum + Math.round(orderCharge(subtotal, entry.quote.total) * 100);
    }, 0);
  }
  function checkoutDeliveries(clients, options) {
    return selectedDeliveries(clients).map(function (pin) { return { pin: pin, quote: quoteDelivery(vendor, pin, options) }; });
  }
  function advanceTestOrder() {
    testOrder = testOrderQueue.shift() || null;
    if (testOrder && offersArmed()) showTestOffer(testOrder, testOrder.drivers[0]);
  }
  function beginDestinationPick() {
    if (!vendor || !requireCheckoutSignIn()) return;
    var note = $("sn-order-comment");
    if (note) cart.comment = note.value;
    selectedDeliveries(deliveryLocations());
    if (!cityOn) openCity(vendor);
    map.closePopup();
    pickingDestination = true;
    destinationDrawerHeight = drawerH;
    $("sn-location-pick").hidden=false;
    measureDrawerNotice();
    setDrawerHeight(collapsedDrawerH());
    $("city").classList.add("picking-destination");
  }
  function endDestinationPick() {
    $("sn-location-pick").hidden=true;
    measureDrawerNotice();
    if (pickingDestination && destinationDrawerHeight) setDrawerHeight(destinationDrawerHeight);
    destinationDrawerHeight=0;
    pickingDestination=false;
    $("city").classList.remove("picking-destination");
  }
  function nameDestination(pt,label) {
    endDestinationPick();
    var account = checkoutAccount();
    if (!account) { requireCheckoutSignIn(); return; }
    pickedCheckoutAddress={id:crypto.randomUUID(),name:label || "Selected map location",lat:pt.lat,lng:pt.lng,account:account};
    deliverySelection=new Set([pickedCheckoutAddress.id]);
    if(!cityOn) openCity(pt);
    map.setView([pt.lat,pt.lng],map.getZoom());
    resumeCheckout();
  }
  function usesTestCheckout(shop) {
    return !!shop && !shop.externalOrdering && (shop.test || shop.quickCheckout || shop.discovered && !shop.claimed && !shop.verified);
  }
  function openTestCheckout() {
    if (!usesTestCheckout(vendor) || !cartSubtotal()) return;
    if (!requireCheckoutSignIn()) return;
    var shop = vendor;
    var clients = deliveryLocations();
    var pricing = dispatchPricing;

    openSheet("Checkout", '<form id="test-order-form" class="test-form">' +
      deliveryPicker(clients) +
      '<label>Street address and number<input name="street" class="field" maxlength="220" autocomplete="street-address" placeholder="For the selected map pin"></label>' +
      '<label>Deliver by<input name="deliver_by" type="datetime-local" lang="en-GB" step="1" class="field"></label>' +
      (pricing ? '<label>Priority<select class="field" name="priority"><option value="normal">Normal</option><option value="vip">VIP direct · +3 AV€</option></select></label>' : "") +
      '<p class="note" id="sn-test-total"></p>' +
      '<p class="note" id="sn-test-credit">Loading test credit…</p>' +
      '<button class="sheet-go primary place-order" disabled>Place order</button><p role="alert" class="note"></p></form>');
    var form = $("test-order-form");
    function showTotal() {
      var destinations = checkoutDeliveries(clients, {});
      form.querySelector('button:not([type])').disabled = !destinations.length;
      $("sn-test-total").textContent = destinations.length
        ? (pricing ? 'Estimated total: ' : 'Total including 3% fee: ') +
          testCoinText(deliveryTotal(destinations)+(form.elements.priority?.value==="vip" ? 300*destinations.length : 0)) +
          (pricing ? ' · confirm the final road price after a driver accepts' : '') : "";
    }
    mountDeliveryPicker(clients,showTotal);
    if (pricing) form.elements.priority.onchange=showTotal;
    testCheckoutRequest().then(paintTestCredit);
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (vendor !== shop || !requireCheckoutSignIn()) return;
      var alert = form.querySelector('[role="alert"]');
      var button = form.querySelector('button:not([type])');
      var lines = vendorMenu(shop).filter(function (item) { return cartQty(item.i) > 0; });
      if (testSubmitting || button.disabled) {
        orderGuidance("Your order is already being submitted.");
        alert.textContent = "Your order is already being submitted.";
        return;
      }
      if (!lines.length || lines.some(function (item) { return !itemAvailable(item); })) {
        orderGuidance("Check item availability in your cart.");
        alert.textContent = "Check the availability of the items in your cart.";
        return;
      }
      var destinations = checkoutDeliveries(clients, {});
      if (!destinations.length) return;
      var address = form.elements.street.value.trim();
      var deadline = form.elements.deliver_by.value;
      if (deadline && !(Date.parse(deadline)>Date.now())) {
        alert.textContent="Choose a delivery deadline in the future.";
        return;
      }
      if (lines.some(function (item) { return cartQty(item.i) * destinations.length > item.quantity && item.limited; })) {
        orderGuidance("Reduce the item quantity or choose fewer delivery stops.");
        alert.textContent = "There is insufficient stock for all selected addresses.";
        return;
      }
      var items = lines.map(function (item) {
        return { name: item.name, qty: cartQty(item.i), unit_cents: Math.round(item.price * 100), volume_ml:item.volume_ml || null };
      });
      var payloads = destinations.map(function (entry) {
        return {
          vendor: { id: shop.id, name: shop.name, lat: shop.lat, lng: shop.lng },
          drop: { id: entry.pin.id, name: entry.pin.name, lat: entry.pin.lat, lng: entry.pin.lng, address:address || entry.pin.address || null },
          items: items,
          pricing: pricing || undefined,
          priority: form.elements.priority?.value || "normal",
          schedule: deadline ? "deadline" : "asap",
          deliver_by: deadline ? new Date(deadline).toISOString() : null,
          delivery_cents: Math.round(entry.quote.driver * 100)
        };
      });
      var account=checkoutAccount(), submission=makeDeliverySubmission(payloads);
      if (!submission) {
        alert.textContent="A previous delivery request is being recovered. Check Orders before placing a new one.";
        return;
      }
      var orders=submission.orders;
      saveCheckoutDraft();
      recoveryWrite("create",account,submission);
      button.disabled = true;
      var addressFields = form.querySelector("fieldset");
      addressFields.disabled = true;
      testSubmitting = true;
      alert.textContent = "Sending your delivery request…";
      var result = await dispatchRequest("create",{orders:orders,driver_position:driverAvailable()?driverPosition():null});
      button.disabled = false;
      addressFields.disabled = false;
      testSubmitting = false;
      if (!result.ok) {
        alert.textContent = result.error === "insufficient_test_credit" ? "Not enough test credit for this order." :
          result.error === "auth_required" || result.error === "auth_changed" ? "Your session could not authorize this order. Your cart is saved here." :
          result.error === "dispatch_schema_missing" ? "Live dispatch is unavailable. Your cart is saved. The dispatch database update is required." :
          result.error === "checkout_config_missing" ? "The server has no checkout database connection. Your cart is saved." :
          "The order service did not confirm this order. Your cart is saved for retry.";
        return;
      }
      if (sameSubmission(submission,recoveryRead("create",account))) {
        recoveryWrite("create",account,null);
        recoveryWrite("cart",account,null);
      }
      if (!form.isConnected || vendor !== shop) {
        await displayDispatch(result);
        return;
      }
      cart.items = {};
      closeSheet();
      if (!result.assignment) {
        var pending = (result.checkout || []).filter(row=>orders.some(order=>order.order_id===row.id));
        orderGuidance(pending.some(row=>row.state==="offered") ? "Order sent. A nearby driver has 13 seconds to respond." : pending.some(row=>row.state==="waiting") ? waitingGuidance() : "Order submitted. Checking driver availability.");
        var controls = pending.map(row => row.state==="waiting" ? '<button class="sheet-go" data-act="dispatch-pickup" data-id="'+escHtml(row.id)+'">Choose vendor pickup · '+escHtml(row.vendor.name)+'</button>' : '').join(" ");
        var admin = SNAuth.user()?.roles?.some(role=>["admin","super_admin","owner"].includes(role));
        showDrawerPlacement("Delivery requested", '<p>'+(pending.some(row=>row.state==="offered") ? 'A nearby driver has received the offer.' : 'Looking for an available driver.')+'</p>'+controls+
          (controls && !SNAuth.activeRoles().driver ? '<button class="sheet-go" data-act="enable-delivery">Enable my delivery driver role</button>' : '') +
          (admin && controls ? '<button class="sheet-go" data-act="checkout-driver">Add driver at my location</button>' : '') +
          '<button class="sheet-go" data-act="checkout-another-vendor">Choose another vendor on the map for a new order</button>');
      }
      await displayDispatch(result);

    });
  }
  var testDeliveryStages = ["Confirm pickup", "Confirm delivery", "Client received"];
  function showTestOffer(order, driver) {
    closeSheet();
    order.driver = driver;
    order.note = order.item + " · " + driver.name + " → " + order.drop.name;
    throwOffer(order);
  }
  function offerTypeSelect(current) {
    return '<label>Offer type<select class="field" name="offer_type">'+Object.entries({goods:"Goods",service:"Service",support:"Support work",other:"Other"}).map(([key,label])=>
      '<option value="'+key+'"'+(current===key?" selected":"")+'>'+label+'</option>').join("")+'</select></label>';
  }
  function menuQuantity(item, available) {
    var qty = cartQty(item.i);
    return '<div class="profile-item-qty">' +
      '<button type="button" class="sheet-go" aria-label="Remove one ' + escHtml(item.name) + '" data-act="qty-minus" data-i="' + item.i + '"' + (qty ? "" : " disabled") + '>−</button>' +
      '<span aria-label="Quantity">' + qty + '</span>' +
      '<button type="button" class="sheet-go" aria-label="Add ' + escHtml(item.name) + ' to cart" data-act="qty-plus" data-i="' + item.i + '"' + (available && qty < Math.min(99, item.quantity) ? "" : " disabled") + '>+</button></div>';
  }
  var storefrontTemplates={
    hotel:["Hotel","Rooms and stays"],rental:["Car rental","Vehicles and rentals"],
    grocery:["Supermarket","Groceries"],food:["Fast food and restaurants","Food menu"],
    retail:["Retail store","Products"],services:["Service business","Services"]
  };
  function storefrontType(shop) {
    if (Object.hasOwn(storefrontTemplates,shop?.storefront?.template)) return shop.storefront.template;
    var tags=shop?.tags || {};
    var text=[shop?.category,shop?.kind,shop?.name,tags.tourism,tags.amenity,tags.shop].filter(Boolean).join(" ");
    if (/car[_ -]?rental|rent.?a.?car|vehicle rental|ενοικιάσεις αυτοκινήτων/i.test(text)) return "rental";
    if (/hotel|hostel|resort|guest.house|apartment|ξενοδοχ/i.test(text)) return "hotel";
    if (/super.?market|grocery|convenience|minimarket|παντοπωλ/i.test(text)) return "grocery";
    if (/restaurant|fast.food|cafe|café|bar|pizza|souvlaki|taverna|bakery|εστιατ|ταβέρν/i.test(text)) return "food";
    if (/service|repair|consult|plumb|clinic|staffing|support|υπηρεσ/i.test(text)) return "services";
    return "retail";
  }
  function canManageStorefront(shop) {
    return !!shop.storefrontManage && shop.storefrontAccount===checkoutAccount();
  }
  var mapSpaceView=null;
  var spaceKinds={car:"Car space",boat:"Boat berth",space:"Bookable space"};
  var spaceDimensions={car:[2.5,5,.25,6],boat:[4,12,1.5,6],space:[3,3,.5,2]};
  function clearMapSpaceView() {
    if (!mapSpaceView) return;
    mapSpaceView.layers.remove();
    mapSpaceView=null;
    $("city").classList.remove("picking-workspace-point");
  }
  function spaceLabel(space) {
    return space.label+" · "+space.width+" × "+space.length+" m";
  }
  function renderMapSpaces(view) {
    view.layers.clearLayers();
    var boundary=view.boundary;
    if (boundary.length) {
      (boundary.length>=3 && view.mode!=="boundary" ? L.polygon : L.polyline)(boundary,
        {color:"#75caff",weight:2,fillOpacity:.08,dashArray:"5 4",interactive:false}).addTo(view.layers);
      if (view.mode==="boundary") boundary.forEach(point=>L.circleMarker(point,{radius:3,color:"#a6f1ff",interactive:false}).addTo(view.layers));
    }
    for (var unit of view.spaces) {
      var available=!view.unavailable.has(unit.id);
      var marker=L.polygon(unit.outline,{color:!available?"#687c91":unit.id===view.selected?"#effaff":"#4df0ff",
        weight:unit.id===view.selected?3:1.5,fillOpacity:available?.26:.13,interactive:!view.mode,bubblingMouseEvents:false});
      var description=document.createElement("span");
      description.textContent=spaceLabel(unit)+(available?"":" · Booked for these times");
      marker.bindTooltip(description);
      marker.on("click",event=>{
        if (event.originalEvent) L.DomEvent.stop(event.originalEvent);
        if (!available) {view.status.textContent="This space is booked for those times.";return;}
        view.select(unit.id);
      }).addTo(view.layers);
    }
    $("city").classList.toggle("picking-workspace-point",!!view.mode);
  }
  function frameMapSpaces(view) {
    if (!cityOn || !map || !view.boundary.length) return;
    var top=$("top").getBoundingClientRect().bottom+12, bottom=innerHeight-$("drawer").getBoundingClientRect().top+12;
    if (top+bottom>innerHeight-30) return;
    var points=view.boundary.length>=3 ? view.boundary : view.spaces.flatMap(unit=>unit.outline);
    if (!points.length) return;
    map.fitBounds(L.latLngBounds(points),{maxZoom:19,paddingTopLeft:[32,top],paddingBottomRight:[32,bottom],animate:false});
  }
  function captureMapSpacePoint(point) {
    var view=mapSpaceView;
    if (!view?.mode || !view.root.isConnected) return false;
    var target=[point.lat,point.lng].map(number=>Number(number.toFixed(7)));
    if (view.mode==="boundary") {
      if (view.boundary.length>=48) {view.status.textContent="Use up to 48 boundary points.";return true;}
      if (!view.boundary.some(p=>p[0]===target[0] && p[1]===target[1])) view.boundary.push(target);
      view.status.textContent=view.boundary.length+" corners selected. Choose Finish boundary when ready.";
    } else {
      var unit=view.makeUnit(target);
      if (!unit) {view.status.textContent="Check the dimensions before placing a space.";return true;}
      view.spaces.push(unit);
      view.mode="";
      view.select(unit.id);
      view.status.textContent="Space placed. Add more or save the layout.";
    }
    view.paint();
    return true;
  }
  function mapSpaceError(code) {
    return {
      layout_changed:"The saved layout changed. Reopen it before continuing.",
      spaces_overlap_or_outside:"Spaces must be inside the boundary and cannot overlap.",
      reserved_spaces_changed:"This edit moves or removes a space with a future reservation.",
      invalid_times:"Choose a future period of 15 minutes to 60 days.",
      layout_missing:"This listing does not have a saved layout."
    }[code] || storefrontError(code);
  }
  function mapLayoutCommand(view,command) {
    var order=SpaceNetMapSpaces.command(command);
    if (!order) {view.status.textContent="Try “fit 20 cars”, “100 boats”, or “10 spaces”.";return view.status.textContent;}
    var fields=view.root.elements;
    if (fields.kind.value!==order.kind) {fields.kind.value=order.kind;view.setDefaults();}
    fields.count.value=order.count;
    return view.bulk();
  }
  async function openMapSpaceEditor(shop,instruction) {
    if (!canManageStorefront(shop) || ![shop.lat,shop.lng].every(Number.isFinite)) return;
    if (!cityOn) openCity(shop);
    showDrawerPlacement("Draw bookable spaces · "+shop.name,
      '<form class="test-form" id="sn-map-space-editor"><p class="note">Mark the area on the map, then place spaces or fit a layout.</p>'+
      '<div><button class="sheet-go" type="button" value="boundary">Draw boundary</button> <button class="sheet-go" type="button" value="undo">Undo corner</button> '+
      '<button class="sheet-go" type="button" value="finish">Finish boundary</button></div>'+
      '<label>Space type<select class="field" name="kind">'+Object.entries(spaceKinds).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join("")+'</select></label>'+
      '<div class="radar-controls"><label>Width (m)<input class="field" type="number" name="width" min=".5" max="100" step=".1" required></label>'+
      '<label>Length (m)<input class="field" type="number" name="length_m" min=".5" max="200" step=".1" required></label>'+
      '<label>Bearing (°)<input class="field" type="number" name="bearing" min="0" max="359" value="0" required></label>'+
      '<label>Price per hour (€)<input class="field" type="number" name="price" min="0" max="9999.99" step=".01" value="0" required></label></div>'+
      '<div><button class="sheet-go" type="button" value="place">Place one on the map</button> '+
      '<button class="sheet-go" type="button" value="update">Update selected space</button> '+
      '<button class="sheet-go" type="button" value="remove">Remove selected space</button></div>'+
      '<label>Selected space<select class="field" name="space" aria-label="Selected space"></select></label>'+
      '<details><summary>Fit multiple spaces</summary><label>Describe the layout<input class="field" name="instruction" maxlength="120" placeholder="Fit 20 cars"></label>'+
      '<div class="radar-controls"><label>Count<input class="field" type="number" name="count" min="1" max="160" value="20"></label>'+
      '<label>Side gap (m)<input class="field" type="number" name="gap" min=".1" max="50" step=".05"></label>'+
      '<label>Access aisle between rows (m)<input class="field" type="number" name="aisle" min=".1" max="100" step=".1"></label></div>'+
      '<button class="sheet-go" type="button" value="bulk">Generate layout</button></details>'+
      '<p class="note" role="status">Loading layout…</p><button class="sheet-go primary" type="submit" disabled>Save layout</button> '+
      '<button class="sheet-go" type="button" data-act="storefront-back">Back to storefront</button></form>',true);
    var root=$("sn-map-space-editor"), fields=root.elements, status=root.querySelector("[role=status]");
    var response=await commerceRequest("map_get",{vendor:shop.id});
    if (!root.isConnected) return;
    if (!response?.ok || !response.can_manage || !cityOn || !map) {status.textContent="The layout editor is unavailable for this listing.";return;}
    var plan=response.plan || {boundary:[],spaces:[],revision:0};
    var view={shop,root,status,layers:L.layerGroup().addTo(map),boundary:plan.boundary,spaces:plan.spaces,
      revision:plan.revision,selected:"",mode:"",unavailable:new Set()};
    mapSpaceView=view;
    function config() {
      return {width:Number(fields.width.value),length:Number(fields.length_m.value),bearing:Number(fields.bearing.value),
        price:Math.round(Number(fields.price.value)*100),kind:fields.kind.value};
    }
    function makeUnit(outline,settings,label,id=crypto.randomUUID()) {
      return {id,label,kind:settings.kind,width:settings.width,length:settings.length,bearing:settings.bearing,
        rate_cents:settings.price,outline};
    }
    view.setDefaults=function() {
      var [width,length,gap,aisle]=spaceDimensions[fields.kind.value];
      fields.width.value=width;fields.length_m.value=length;fields.gap.value=gap;fields.aisle.value=aisle;
    };
    view.makeUnit=function(point) {
      var settings=config(), outline=SpaceNetMapSpaces.outline(point,settings.width,settings.length,settings.bearing);
      if (outline.length) return makeUnit(outline,settings,spaceKinds[settings.kind]+" "+(view.spaces.length+1));
    };
    view.select=function(id) {
      view.selected=id;
      var unit=view.spaces.find(row=>row.id===id);
      if (unit) {
        fields.kind.value=unit.kind;view.setDefaults();
        fields.width.value=unit.width;fields.length_m.value=unit.length;fields.bearing.value=unit.bearing || 0;
        fields.price.value=unit.rate_cents/100;
      }
      view.paint();
    };
    view.paint=function() {
      fields.space.replaceChildren(new Option("Select a space",""),...view.spaces.map(unit=>new Option(spaceLabel(unit),unit.id)));
      fields.space.value=view.selected;
      root.querySelector("[value=place]").disabled=view.boundary.length<3 || view.spaces.length>=160;
      root.querySelector("[value=update]").disabled=root.querySelector("[value=remove]").disabled=!view.selected;
      root.querySelector("[value=undo]").disabled=view.mode!=="boundary" || !view.boundary.length;
      root.querySelector("[value=finish]").disabled=view.mode!=="boundary" || view.boundary.length<3;
      root.querySelector("[type=submit]").disabled=!!view.mode || view.boundary.length<3 || !view.spaces.length;
      renderMapSpaces(view);
    };
    view.bulk=function() {
      if (view.mode==="boundary" || !SpaceNetMapSpaces.boundaryIsValid(view.boundary)) {
        status.textContent="Draw and finish a valid boundary first.";return status.textContent;
      }
      var settings=config(), count=Number(fields.count.value);
      var layouts=SpaceNetMapSpaces.layout(view.boundary,{...settings,count,gap:Number(fields.gap.value),aisle:Number(fields.aisle.value)});
      if (!layouts.length) {status.textContent="No spaces fit with those dimensions, gaps and aisle. Adjust the settings.";return status.textContent;}
      view.mode="";view.selected="";
      view.spaces=layouts.map((outline,index)=>makeUnit(outline,settings,spaceKinds[settings.kind]+" "+(index+1)));
      view.paint();
      status.textContent=layouts.length===count ? "Drafted "+count+" spaces. Check the aisles and save." :
        "Only "+layouts.length+" of "+count+" fit. Adjust the dimensions or area, or save this draft.";
      return status.textContent;
    };
    fields.kind.onchange=view.setDefaults;
    fields.space.onchange=()=>view.select(fields.space.value);
    root.onclick=function(event) {
      var action=event.target.closest('button[type="button"]')?.value;
      if (action==="boundary") {
        view.boundary=[];view.mode="boundary";status.textContent="Tap at least three boundary corners, in order.";
      } else if (action==="undo" && view.mode==="boundary") {
        view.boundary.pop();status.textContent=view.boundary.length+" corners selected.";
      } else if (action==="finish") {
        if (!SpaceNetMapSpaces.boundaryIsValid(view.boundary)) {status.textContent="Draw a non-crossing boundary with at least three corners.";return;}
        view.mode="";status.textContent="Boundary ready. Place one space or fit a layout.";
      } else if (action==="place") {
        view.mode="place";status.textContent="Tap the center of the new space on the map.";
      } else if (action==="update") {
        var unit=view.spaces.find(row=>row.id===view.selected), settings=config();
        if (!unit) return;
        var center=unit.outline.reduce(([lat,lng],point)=>[lat+point[0]/4,lng+point[1]/4],[0,0]);
        var outline=SpaceNetMapSpaces.outline(center,settings.width,settings.length,settings.bearing);
        if (!outline.length) {status.textContent="Check the dimensions.";return;}
        Object.assign(unit,makeUnit(outline,settings,unit.label,unit.id));
        status.textContent="Space updated in the draft.";
      } else if (action==="remove") {
        view.spaces=view.spaces.filter(row=>row.id!==view.selected);view.selected="";
        status.textContent="Space removed from the draft.";
      } else if (action==="bulk") {
        if (fields.instruction.value.trim()) mapLayoutCommand(view,fields.instruction.value);
        else view.bulk();
        return;
      } else return;
      view.paint();
    };
    root.onsubmit=async function(event){
      event.preventDefault();
      if (view.mode || !SpaceNetMapSpaces.boundaryIsValid(view.boundary) || !view.spaces.length) return;
      var button=event.submitter;button.disabled=true;status.textContent="Saving layout…";
      var saved=await commerceRequest("map_save",{vendor:shop.id,revision:view.revision,boundary:view.boundary,spaces:view.spaces});
      if (mapSpaceView!==view || !root.isConnected) return;
      button.disabled=false;
      if (!saved?.ok) {status.textContent=mapSpaceError(saved?.error);return;}
      shop.mapSpacePlan=saved.plan;view.revision=saved.plan.revision;
      learnAssistantUse("bookings");
      status.textContent=view.spaces.length+" bookable spaces saved.";
    };
    fields.kind.value=/marina|boat|harbou?r|λιμαν/i.test((shop.category || "")+" "+shop.name)?"boat":"car";
    view.setDefaults();view.paint();frameMapSpaces(view);
    status.textContent=view.spaces.length ? view.spaces.length+" saved spaces. Select one to edit." : "Draw a boundary to begin.";
    if (instruction) {
      root.querySelector("details").open=true;
      fields.instruction.value=instruction;
      mapLayoutCommand(view,instruction);
    }
  }
  function localBookingTime(date) {
    return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19);
  }
  async function openMapSpaceBooking(shop) {
    if (!cityOn && [shop.lat,shop.lng].every(Number.isFinite)) openCity(shop);
    showDrawerPlacement("Book a mapped space · "+shop.name,
      '<form class="test-form" id="sn-map-space-booking"><div class="test-times"><label>Start<input class="field" name="starts" type="datetime-local" lang="en-GB" step="1" required></label>'+
      '<label>End<input class="field" name="ends" type="datetime-local" lang="en-GB" step="1" required></label></div><p class="note">Times use this device’s time zone. Payment is arranged with the vendor.</p>'+
      '<button class="sheet-go" type="button" id="sn-map-space-check">Check availability</button>'+
      '<label>Space<select class="field" name="space" aria-label="Space" required></select></label><p class="note" id="sn-map-space-price"></p>'+
      '<button class="sheet-go primary" type="submit" disabled>Reserve this space</button> '+
      '<button class="sheet-go" type="button" data-act="map-space-bookings">My space bookings</button>'+
      '<p role="status" class="note">Loading map spaces…</p></form>',true);
    var root=$("sn-map-space-booking"), fields=root.elements, status=root.querySelector("[role=status]");
    var result=await commerceRequest("map_get",{vendor:shop.id});
    if (!root.isConnected) return;
    var plan=result?.plan;
    if (!plan || !cityOn || !map) {status.textContent="This vendor has no bookable map layout.";return;}
    var view={shop,root,status,layers:L.layerGroup().addTo(map),boundary:plan.boundary,spaces:plan.spaces,unavailable:new Set(),selected:""};
    mapSpaceView=view;
    var start=new Date(Date.now()+30*60000), end=new Date(start.getTime()+3600000);
    fields.starts.value=localBookingTime(start);fields.ends.value=localBookingTime(end);
    var reserve=root.querySelector('[type=submit]'), check=$("sn-map-space-check"), valid=null, requestCount=0;
    function times() {
      var start0=new Date(fields.starts.value), end0=new Date(fields.ends.value);
      return Number.isFinite(start0.getTime()) && Number.isFinite(end0.getTime()) ?
        {starts_at:start0.toISOString(),ends_at:end0.toISOString()} : null;
    }
    view.select=function(id) {
      view.selected=id;fields.space.value=id;
      var slot=view.spaces.find(unit=>unit.id===id);
      var amount=$("sn-map-space-price");
      amount.textContent=slot ? slot.rate_cents ? euroCents(slot.rate_cents)+" per started hour" : "Price on request" : "";
      if (slot?.rate_cents && valid) amount.textContent+=" · estimated "+euroCents(Math.ceil((Date.parse(valid.ends_at)-Date.parse(valid.starts_at))/3600000)*slot.rate_cents);
      reserve.disabled=!valid || !slot || view.unavailable.has(id);
      renderMapSpaces(view);
    };
    function options() {
      fields.space.replaceChildren(new Option("Choose a space",""),...view.spaces.map(unit=>{
        var option=new Option(spaceLabel(unit)+(view.unavailable.has(unit.id)?" · Booked":""),unit.id);
        option.disabled=view.unavailable.has(unit.id);return option;
      }));
      view.select(view.unavailable.has(view.selected)?"":view.selected);
    }
    fields.space.onchange=()=>view.select(fields.space.value);
    for (var input of [fields.starts,fields.ends]) input.onchange=function() {
      requestCount++;valid=null;view.unavailable.clear();options();status.textContent="Check availability for the new times.";
    };
    check.onclick=async function() {
      if (!fields.starts.reportValidity() || !fields.ends.reportValidity()) return;
      var range=times(), serial=++requestCount;
      valid=null;reserve.disabled=true;status.textContent="Checking live availability…";
      var result=range && await commerceRequest("map_availability",{vendor:shop.id,...range});
      if (mapSpaceView!==view || !root.isConnected || serial!==requestCount) return;
      if (!result?.ok || result.revision!==plan.revision) {
        status.textContent=mapSpaceError(result?.ok?"layout_changed":result?.error || "invalid_times");return;
      }
      valid=range;view.unavailable=new Set(result.unavailable);options();
      status.textContent=(view.spaces.length-view.unavailable.size)+" spaces available. Select one on the map or in the list.";
    };
    root.onsubmit=async function(event){
      event.preventDefault();
      if (!valid || !view.selected || view.unavailable.has(view.selected)) return;
      if (!checkoutAccount()) {window.SNAuth?.open();return;}
      var booking={...valid,revision:plan.revision,space_id:view.selected}, account=checkoutAccount();
      reserve.disabled=true;status.textContent="Saving reservation…";
      var request=await storefrontSubmissionId("map-book",shop,JSON.stringify(booking));
      var result=await commerceRequest("map_book",{vendor:shop.id,id:request.id,...booking});
      if (result?.ok) request.done();
      if (mapSpaceView!==view || !root.isConnected || account!==checkoutAccount()) return;
      if (!result?.ok) {status.textContent=mapSpaceError(result?.error);reserve.disabled=false;return;}
      learnAssistantUse("bookings");
      openMapSpaceBookings(shop,result.state==="confirmed"?"Reservation confirmed.":"Request sent for vendor confirmation.");
    };
    options();frameMapSpaces(view);
    status.textContent="Set your times, then check availability.";
  }
  async function openMapSpaceBookings(shop,message="") {
    if (!checkoutAccount()) {window.SNAuth?.open();return;}
    showDrawerPlacement("Space bookings · "+shop.name,'<div id="sn-map-space-bookings"><p role="status">'+
      escHtml(message || "Loading bookings…")+'</p><div></div></div>',true);
    var root=$("sn-map-space-bookings"), result=await commerceRequest("map_bookings",{vendor:shop.id});
    if (!root.isConnected) return;
    var status=root.firstElementChild;
    if (!result?.ok) {status.textContent=mapSpaceError(result?.error);return;}
    status.textContent=message;
    status.nextElementSibling.innerHTML=(result.bookings || []).map(row=>'<article class="sn-txn"><b>'+escHtml(row.label)+'</b><span>'+
      escHtml(spaceNetDateTime(row.starts_at)+" – "+spaceNetDateTime(row.ends_at))+'</span><span>'+
      escHtml([row.state,row.quoted_cents?euroCents(row.quoted_cents)+" quoted":"Price on request",row.customer_name].filter(Boolean).join(" · "))+'</span>'+
      (result.can_manage && row.state==="pending"?'<button class="sheet-go" type="button" data-reservation="'+escHtml(row.id)+'" value="confirmed">Confirm</button> '+
        '<button class="sheet-go" type="button" data-reservation="'+escHtml(row.id)+'" value="declined">Decline</button> ':"")+
      (["pending","confirmed"].includes(row.state) && Date.parse(row.starts_at)>Date.now()?'<button class="sheet-go" type="button" data-reservation="'+
        escHtml(row.id)+'" value="cancelled">Cancel reservation</button>':"")+'</article>').join("") || '<p class="note">No space bookings for this listing.</p>';
    root.onclick=async function(event) {
      var button=event.target.closest("[data-reservation]");
      if (!button) return;
      button.disabled=true;
      var updated=await commerceRequest("map_respond",{vendor:shop.id,id:button.dataset.reservation,state:button.value});
      if (!root.isConnected) return;
      if (updated?.ok) openMapSpaceBookings(shop,"Booking "+updated.state+".");
      else {button.disabled=false;status.textContent=mapSpaceError(updated?.error);}
    };
  }

  async function loadStorefront(shop) {
    if (shop.test || shop.quickCheckout) return;
    var account=checkoutAccount();
    var [result,spaces]=await Promise.all([commerceRequest("get",{vendor:shop.id}),commerceRequest("map_get",{vendor:shop.id})]);
    if (vendor!==shop || account!==checkoutAccount() || !result?.ok) return;
    shop.mapSpacePlan=spaces?.plan || null;
    shop.storefront=result.settings;
    shop.storefrontManage=result.can_manage;
    shop.storefrontAccount=account;
    if (drawerProfile?.actor===shop) renderVendorShop();
  }
  function storefrontMarkup(shop) {
    if (shop.test || shop.quickCheckout || shop.externalOrdering && !shop.storefront && !shop.mapSpacePlan && !canManageStorefront(shop)) return "";
    var kind=storefrontType(shop), active=shop.storefront, manage=canManageStorefront(shop);
    var booking=kind==="hotel" || kind==="rental";
    var accent=/^#[\da-f]{6}$/i.test(active?.accent || "") ? active.accent : "#4df0ff";
    return '<div class="vendor-storefront vendor-menu-controls" style="--storefront-accent:'+accent+'"><div><strong>'+
      escHtml(active?.title || storefrontTemplates[kind][0])+'</strong>'+(active && !booking?'<p class="note">'+
      ({both:"Delivery and store pickup",delivery:"Delivery",pickup:"Store pickup"}[active.fulfillment] || "")+'</p>':"")+'</div>'+
      (active && booking?'<button class="sheet-go primary" data-act="storefront-book">'+(kind==="hotel"?"Book a stay":"Reserve a vehicle")+'</button>'+
        '<button class="sheet-go" data-act="storefront-bookings">'+(manage?"Manage bookings":"My bookings")+'</button>':"")+
      (shop.mapSpacePlan?.spaces?.length?'<button class="sheet-go primary" data-act="map-space-book">Book a mapped space</button>'+
        '<button class="sheet-go" data-act="map-space-bookings">'+(manage?"Manage space bookings":"My space bookings")+'</button>':"")+
      (manage?'<button class="sheet-go" data-act="map-space-editor">Draw bookable spaces</button>'+
        '<button class="sheet-go" data-act="storefront-settings">Customize storefront</button>'+
        (active?'<button class="sheet-go" data-act="storefront-pos">Cash register</button>':""):"")+'</div>';
  }
  function storefrontError(code) {
    return {
      sold_out:"Those dates exceed the available capacity. Choose different dates or fewer units.",
      invalid_dates_or_capacity:"Check the dates, minimum duration, and available units.",
      booking_changed:"This booking has changed. Reopen the booking list.",
      invoice_details_required:"Add your issuer name and tax ID in storefront settings and fill in the buyer details.",
      reference_in_use:"This receipt or payment reference is already recorded. Check the sales history.",
      access_denied:"This action requires permission on the listing.",
      invalid_request:"Check the information and try again."
    }[code] || "SpaceNet could not confirm the action. Try again or check the history.";
  }
  function openStorefrontSettings(shop) {
    if (!canManageStorefront(shop)) return;
    var settings=shop.storefront || {}, kind=storefrontType(shop);
    showDrawerPlacement("Customize "+shop.name,
      '<form class="test-form" id="sn-storefront-settings">'+
      '<label>Template<select class="field" name="template">'+Object.entries(storefrontTemplates).map(([key,[label]])=>
        '<option value="'+key+'"'+(key===kind?" selected":"")+'>'+label+'</option>').join("")+'</select></label>'+
      '<label>Storefront heading<input class="field" name="title" maxlength="80" value="'+escHtml(settings.title || "")+'"></label>'+
      '<label>Storefront accent<input type="color" name="accent" value="'+escHtml(settings.accent || "#4df0ff")+'"></label>'+
      '<label>Order fulfillment<select class="field" name="fulfillment">'+Object.entries({both:"Delivery and pickup",delivery:"Delivery",pickup:"Pickup"}).map(([key,label])=>
        '<option value="'+key+'"'+((settings.fulfillment || "both")===key?" selected":"")+'>'+label+'</option>').join("")+'</select></label>'+
      '<fieldset><legend>Booking rules</legend><label>Rooms or vehicles available per day<input class="field" name="capacity" type="number" min="1" max="200" value="'+
      escHtml(settings.capacity || 1)+'" required></label><label>Minimum nights or days<input class="field" name="min_days" type="number" min="1" max="30" value="'+
      escHtml(settings.min_days || 1)+'" required></label><label><input type="checkbox" name="instant"'+(settings.instant?" checked":"")+'> Confirm available bookings automatically</label></fieldset>'+
      '<fieldset><legend>Invoice draft issuer</legend><label>Legal name<input class="field" name="issuer_name" maxlength="120" value="'+escHtml(settings.issuer_name || "")+'"></label>'+
      '<label>Tax ID<input class="field" name="issuer_tax" maxlength="32" value="'+escHtml(settings.issuer_tax || "")+'"></label></fieldset>'+
      '<button class="sheet-go primary">Save storefront</button><button type="button" class="sheet-go" data-act="storefront-back">Back to storefront</button><p class="note" role="status"></p></form>',true);
    var form=$("sn-storefront-settings");
    form.onsubmit=async function(event){
      event.preventDefault();
      var status=form.querySelector("[role=status]"), button=event.submitter;
      button.disabled=true;status.textContent="Saving…";
      var value=Object.fromEntries(new FormData(form));
      var result=await commerceRequest("save",{...value,vendor:shop.id,instant:form.elements.instant.checked});
      if (!form.isConnected) return;
      button.disabled=false;
      if (!result?.ok) {status.textContent=storefrontError(result?.error);return;}
      shop.storefront=result.settings;
      openVendor(shop);
    };
  }
  function storefrontSubmissionId(kind, shop, signature) {
    var account=checkoutAccount(), key="sn:submit:"+kind+":"+account+":"+shop.id;
    return crypto.subtle.digest("SHA-256",new TextEncoder().encode(signature)).then(buffer=>{
      var hash=Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,"0")).join("");
      var previous;
      try {previous=JSON.parse(sessionStorage.getItem(key));} catch {}
      var id=previous?.hash===hash?previous.id:crypto.randomUUID();
      try {sessionStorage.setItem(key,JSON.stringify({id,hash}));} catch {}
      return {id,done(){try {sessionStorage.removeItem(key);} catch {}}};
    });
  }
  function openStorefrontBooking(shop) {
    if (!checkoutAccount()) {window.SNAuth?.open();return;}
    var rental=storefrontType(shop)==="rental";
    showDrawerPlacement(rental?"Reserve a vehicle":"Book a stay",
      '<form class="test-form" id="sn-storefront-booking"><p class="note">'+escHtml(shop.name)+'</p>'+
      '<div class="test-times"><label>'+(rental?"Pickup date":"Check-in")+'<input class="field" name="arrive" type="date" lang="en-GB" required></label>'+
      '<label>'+(rental?"Return date":"Check-out")+'<input class="field" name="depart" type="date" lang="en-GB" required></label></div>'+
      '<label>'+(rental?"Vehicles":"Rooms")+'<input class="field" name="units" type="number" min="1" max="'+escHtml(shop.storefront?.capacity || 1)+'" value="1" required></label>'+
      '<p class="note">Minimum '+escHtml(shop.storefront?.min_days || 1)+' '+(rental?"days":"nights")+
      ' · '+(shop.storefront?.instant?"Instant confirmation when available.":"Vendor confirmation required.")+' Payment is arranged with the vendor.</p>'+
      '<button class="sheet-go primary">Reserve</button><p class="note" role="status"></p></form>',true);
    var form=$("sn-storefront-booking");
    form.onsubmit=async function(event){
      event.preventDefault();
      var fields=Object.fromEntries(new FormData(form)), status=form.querySelector("[role=status]"), button=event.submitter;
      button.disabled=true;status.textContent="Checking availability…";
      var request=await storefrontSubmissionId("book",shop,JSON.stringify(fields));
      var result=await commerceRequest("book",{...fields,id:request.id,vendor:shop.id});
      if (result?.ok) request.done();
      if (!form.isConnected) return;
      button.disabled=false;
      if (!result?.ok) {status.textContent=storefrontError(result?.error);return;}
      openStorefrontBookings(shop,result.state==="confirmed"?"Reservation confirmed.":"Request sent for vendor confirmation.");
    };
  }
  async function openStorefrontBookings(shop, message="") {
    if (!checkoutAccount()) {window.SNAuth?.open();return;}
    showDrawerPlacement("Bookings · "+shop.name,'<div id="sn-storefront-bookings"><p role="status">'+escHtml(message || "Loading bookings…")+
      '</p><div></div></div>',true);
    var root=$("sn-storefront-bookings"), result=await commerceRequest("bookings",{vendor:shop.id});
    if (!root.isConnected) return;
    var status=root.firstElementChild, body=status.nextElementSibling;
    if (!result?.ok) {status.textContent=storefrontError(result?.error);return;}
    status.textContent=message;
    var canManage=result.can_manage===true;
    body.innerHTML=(result.bookings || []).map(row=>'<article class="sn-txn"><b>'+escHtml(spaceNetCalendarDate(row.arrive)+" – "+spaceNetCalendarDate(row.depart)+" · "+row.units+
      (row.template==="rental"?" vehicle(s)":" room(s)"))+'</b><span>'+escHtml([row.state,row.customer_name].filter(Boolean).join(" · "))+'</span>'+
      ((canManage && row.state==="pending")?'<button class="sheet-go" data-booking="'+escHtml(row.id)+'" value="confirmed">Confirm</button>'+
        '<button class="sheet-go" data-booking="'+escHtml(row.id)+'" value="declined">Decline</button>':"")+
      (["pending","confirmed"].includes(row.state)?'<button class="sheet-go" data-booking="'+escHtml(row.id)+'" value="cancelled">Cancel reservation</button>':"")+'</article>').join("") ||
      '<p class="note">No bookings for this listing.</p>';
    root.onclick=async function(event){
      var button=event.target.closest("[data-booking]");
      if (!button) return;
      button.disabled=true;
      var result=await commerceRequest("respond",{vendor:shop.id,id:button.dataset.booking,state:button.value});
      if (!root.isConnected) return;
      if (result?.ok) openStorefrontBookings(shop,"Booking "+result.state+".");
      else {button.disabled=false;status.textContent=storefrontError(result?.error);}
    };
  }
  function euroCents(cents) {
    return new Intl.NumberFormat(undefined,{style:"currency",currency:"EUR"}).format(Number(cents)/100);
  }
  function posItemMarkup() {
    return '<fieldset><legend>Sale item</legend><label>Description<input name="description" class="field" maxlength="100" required></label>'+
      '<label>Quantity<input name="qty" class="field" type="number" min="1" max="999" value="1" required></label>'+
      '<label>Unit price incl. VAT (€)<input name="price" class="field" type="number" min=".01" max="99999.99" step=".01" required></label>'+
      '<label>VAT rate (%)<input name="vat" class="field" type="number" min="0" max="100" step=".01" required></label>'+
      '<button type="button" class="sheet-go" data-pos-remove>Remove item</button></fieldset>';
  }
  function openPosTill(shop) {
    if (!canManageStorefront(shop)) return;
    showDrawerPlacement("Cash register · "+shop.name,
      '<form class="test-form" id="sn-pos-form"><button type="button" class="sheet-go" data-act="storefront-sales">Sales and receipts</button>'+
      '<div id="sn-pos-lines" class="pos-lines">'+posItemMarkup()+'</div><button type="button" id="sn-pos-add" class="sheet-go">Add item</button>'+
      '<p id="sn-pos-total" class="note"></p>'+
      '<label>Payment received by<select class="field" name="tender"><option value="cash">Cash</option><option value="external_card">External card terminal</option></select></label>'+
      '<label id="sn-pos-cash">Cash received (€)<input name="received" class="field" type="number" min=".01" step=".01" required></label>'+
      '<label id="sn-pos-terminal" hidden>Confirmed terminal transaction reference<input class="field" name="terminal_ref" minlength="3" maxlength="80" disabled required></label>'+
      '<details><summary>Invoice draft for a business customer</summary><label>Buyer legal name<input class="field" name="buyer" maxlength="120"></label>'+
      '<label>Buyer tax ID<input class="field" name="tax" maxlength="32"></label><label>Billing address<input class="field" name="address" maxlength="240"></label></details>'+
      '<button class="sheet-go primary">Record received payment</button><p class="note" role="status"></p></form>',true);
    var form=$("sn-pos-form"), lines=$("sn-pos-lines"), status=form.querySelector("[role=status]");
    function lineItems() {
      return Array.from(lines.querySelectorAll("fieldset")).map(row=>({
        name:row.querySelector('[name=description]').value.trim(),qty:Number(row.querySelector('[name=qty]').value),
        unit_cents:Math.round(Number(row.querySelector('[name=price]').value)*100),tax_bps:Math.round(Number(row.querySelector('[name=vat]').value)*100)
      }));
    }
    function putTotal() {
      var total=lineItems().reduce((sum,item)=>sum+item.qty*item.unit_cents,0);
      var cash=form.elements.tender.value==="cash";
      form.elements.received.min=(total/100).toFixed(2);
      $("sn-pos-total").textContent="Total "+euroCents(total);
      $("sn-pos-cash").hidden=!cash;form.elements.received.disabled=!cash;
      $("sn-pos-terminal").hidden=cash;form.elements.terminal_ref.disabled=cash;
    }
    form.oninput=putTotal;
    $("sn-pos-add").onclick=()=>{if(lines.children.length<40) {lines.insertAdjacentHTML("beforeend",posItemMarkup());putTotal();}};
    lines.onclick=event=>{var button=event.target.closest("[data-pos-remove]");if(button && lines.children.length>1){button.closest("fieldset").remove();putTotal();}};
    putTotal();
    form.onsubmit=async function(event){
      event.preventDefault();var button=event.submitter;button.disabled=true;status.textContent="Recording sale…";
      var fields=form.elements, invoice=[fields.buyer,fields.tax,fields.address].some(field=>field.value.trim())
        ? {name:fields.buyer.value.trim(),tax:fields.tax.value.trim(),address:fields.address.value.trim()} : null;
      var payload={items:lineItems(),tender:fields.tender.value,received_cents:Math.round(Number(fields.received.value)*100),
        terminal_ref:fields.terminal_ref.disabled?"":fields.terminal_ref.value.trim(),invoice};
      var request=await storefrontSubmissionId("sale",shop,JSON.stringify(payload));
      var result=await commerceRequest("sale",{...payload,id:request.id,vendor:shop.id});
      if (result?.ok) request.done();
      if (!form.isConnected) return;
      button.disabled=false;
      if (!result?.ok) {status.textContent=storefrontError(result?.error);return;}
      showPosSale(shop,result.sale);
    };
  }
  function downloadPosDocument(name,sale,invoice) {
    var doc=sale.invoice_details, title=invoice?"Invoice draft":"Counter sale record";
    if (invoice && !doc) return;
    var lines=sale.items.map(item=>'<tr><td>'+escHtml(item.name)+'</td><td>'+item.qty+'</td><td>'+euroCents(item.unit_cents)+'</td><td>'+
      (item.tax_bps/100)+'%</td><td>'+euroCents(item.qty*item.unit_cents)+'</td></tr>').join("");
    saveTransactionFile((invoice?"invoice-draft-":"counter-receipt-")+sale.id+".html",
      '<!doctype html><meta charset="utf-8"><title>'+title+'</title><style>body{font:15px system-ui;margin:32px}th,td{text-align:left;padding:8px}table{border-collapse:collapse;min-width:60%}tr{border-bottom:1px solid #bbb}</style>'+
      '<h1>'+title+'</h1><p>'+escHtml(name)+' · '+escHtml(sale.receipt_number)+' · '+escHtml(transactionDate(sale.created))+'</p>'+
      (invoice?'<p>Issuer '+escHtml(doc.issuer_name)+' · Tax ID '+escHtml(doc.issuer_tax)+'</p><p>Buyer '+escHtml(doc.buyer.name)+' · Tax ID '+
        escHtml(doc.buyer.tax)+' · '+escHtml(doc.buyer.address)+'</p><p>Fiscal submission pending.</p>':"")+
      (sale.voided_at?'<p>Void · '+escHtml(sale.void_reason)+'</p>':"")+
      '<table><thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>VAT</th><th>Line total</th></tr></thead><tbody>'+lines+
      '</tbody></table><p>VAT '+euroCents(sale.tax_cents)+' · Total '+euroCents(sale.total_cents)+'</p><p>'+escHtml(sale.tender==="cash"?"Cash":"External card terminal")+'</p>',"text/html");
  }
  function showPosSale(shop,sale) {
    showDrawerPlacement("Receipt "+sale.receipt_number,
      '<p>'+escHtml(shop.name)+' · '+euroCents(sale.total_cents)+' · '+(sale.voided_at?"Voided":"Recorded")+'</p>'+
      (sale.tender==="cash"?'<p>Change due '+euroCents(sale.received_cents-sale.total_cents)+'</p>':"")+
      '<button class="sheet-go" id="sn-pos-receipt" type="button">Download receipt</button>'+
      (sale.invoice_details?'<button class="sheet-go" id="sn-pos-draft" type="button">Download invoice draft</button>':"")+
      '<button class="sheet-go" id="sn-pos-new" type="button">New sale</button><button class="sheet-go" id="sn-pos-back" type="button">Sales history</button>'+
      (!sale.voided_at?'<details><summary>Record refund and void sale</summary><form id="sn-pos-void" class="test-form">'+
        '<label>Refund already returned to customer<textarea class="field" name="reason" minlength="3" maxlength="200" required></textarea></label>'+
        '<button class="sheet-go">Record void</button><p role="status" class="note"></p></form></details>':""),true);
    $("sn-pos-receipt").onclick=()=>downloadPosDocument(shop.name,sale,false);
    if ($("sn-pos-draft")) $("sn-pos-draft").onclick=()=>downloadPosDocument(shop.name,sale,true);
    $("sn-pos-new").onclick=()=>openPosTill(shop);
    $("sn-pos-back").onclick=()=>openPosHistory(shop);
    var form=$("sn-pos-void");
    if (form) form.onsubmit=async function(event){
      event.preventDefault();event.submitter.disabled=true;
      var result=await commerceRequest("void",{vendor:shop.id,id:sale.id,reason:form.elements.reason.value});
      if (!form.isConnected) return;
      if(result?.ok) showPosSale(shop,result.sale);
      else {event.submitter.disabled=false;form.querySelector("[role=status]").textContent=storefrontError(result?.error);}
    };
  }
  async function openPosHistory(shop) {
    showDrawerPlacement("Counter sales · "+shop.name,'<div id="sn-pos-history" role="status">Loading receipts…</div>',true);
    var root=$("sn-pos-history"), result=await commerceRequest("sales",{vendor:shop.id});
    if (!root.isConnected) return;
    if (!result?.ok) {root.textContent=storefrontError(result?.error);return;}
    shop.storefrontManage=true;shop.storefrontAccount=checkoutAccount();
    var sales=result.sales || [];
    root.innerHTML=sales.map(sale=>'<button class="sheet-go tracking-order" type="button" data-pos-sale="'+escHtml(sale.id)+'">Receipt '+
      sale.receipt_number+' · '+euroCents(sale.total_cents)+(sale.voided_at?' · Voided':'')+'</button>').join("") || '<p>No recorded sales.</p>';
    root.onclick=event=>{
      var id=event.target.closest("[data-pos-sale]")?.dataset.posSale, sale=sales.find(row=>row.id===id);
      if (sale) showPosSale(shop,sale);
    };
  }
  function openStorefrontPickup(shop) {
    if (!requireCheckoutSignIn()) return;
    var items=vendorMenu(shop).filter(item=>cartQty(item.i)>0 && itemAvailable(item)).map(item=>({name:item.name,qty:cartQty(item.i)}));
    if (!items.length) return;
    openSheet("Store pickup · "+shop.name,'<ul>'+items.map(item=>'<li>'+escHtml(item.qty+" × "+item.name)+'</li>').join("")+'</ul>'+
      '<p class="note">The vendor confirms when to collect. Pay at the shop.</p><button class="sheet-go primary" id="sn-pickup-request">Request pickup</button><p role="status"></p>');
    var button=$("sn-pickup-request"), status=button.nextElementSibling;
    button.onclick=async function(){
      button.disabled=true;var account=checkoutAccount(), request={kind:"order",vendor_ref:shop.id,items,
        drops:[{name:"Pickup at "+shop.name,lat:shop.lat,lng:shop.lng}]};
      var signature=JSON.stringify(request), previous=recoveryRead("vendor-order",account);
      if (previous && previous.signature!==signature) {status.textContent="A previous order request is still being recovered.";button.disabled=false;return;}
      var draft=previous || {request:{...request,request_id:crypto.randomUUID()},signature,submitted:Date.now()};
      recoveryWrite("vendor-order",account,draft);
      var result=await sendVendorOrder(account,draft);
      if (!button.isConnected || account!==checkoutAccount()) return;
      if (result?.ok) {
        cart.items={};openSheet("Pickup requested","<p>Awaiting vendor confirmation. Pay at the shop.</p>");
      } else {button.disabled=false;status.textContent="Pickup request saved. You can retry when connected.";}
    };
  }

  function renderVendorShop() {
    if (!vendor) return;
    var controls = vendor.test ? '<div class="vendor-menu-controls">' +
      '<button type="button" class="sheet-go" data-act="edit-test-menu">List an item</button>' +
      '<button type="button" class="sheet-go" data-act="edit-test-vendor">Edit vendor</button>' +
      '<button type="button" class="sheet-go" data-act="import-test-menu">Import menu</button>' +
      removeTestPinButton(vendor) + '</div>' : '';
    if (vendor.discovered) controls += '<button class="sheet-go" data-act="invite-listing">✉️ Invite vendor</button> ' +
      '<button class="sheet-go" data-act="claim-listing">Request ownership review</button> ' +
      '<button class="sheet-go" data-act="suggest-item">Suggest menu item</button>';
    if (!vendor.test && !vendor.quickCheckout) controls += '<button class="sheet-go" data-act="correct-map-listing">Correct map listing</button>';
    if (vendor.canEdit && vendor.editorAccount===checkoutAccount()) controls += '<button class="sheet-go" data-act="editor-add-item">Add menu item</button>';
    controls+=storefrontMarkup(vendor);
    var rows = vendorMenu(vendor).map(function (item) {
      var photo = profileImage(item.photo);
      var category = (item.name+" "+(item.category || "")).toLowerCase();
      var sample = /pizza|margherita/.test(category)?"pizza":/coffee|espresso|latte|cappuccino/.test(category)?"coffee":/beer|lager|ale\b/.test(category)?"beer":"";
      var thumbnail = photo || ((item.sample || vendor.test) && sample ? "/js/spacenet/assets/products/"+sample+".webp" : "");
      var available = itemAvailable(item);
      var details = [vendor.externalOrdering || !item.price ? "Price from vendor" : item.price + (item.sample ? " test AV€" : " AV€"), vendor.externalOrdering || item.sample ? "" : spaceNetOpeningHours(item.hours), item.category, item.weight_g && item.weight_g+" g", item.temperature_c!=null ? item.temperature_c+" °C" : "", item.expires ? (item.expires<=Date.now()?"Spoiled":"Deliver by "+spaceNetDateTime(item.expires)) : "",
        item.limited ? item.quantity + " in stock" : "", available ? "" : "Unavailable"].filter(Boolean);
      return '<article class="test-item profile-menu-item">' +
        (thumbnail ? '<img width="58" height="58" src="' + escHtml(thumbnail) + '" title="'+(photo?'Vendor photo':'Sample product photo')+'" alt="'+(photo?'':'Sample image')+'" loading="lazy">' : '<span class="item-placeholder" aria-label="Item image unavailable">📦</span>') +
        '<div class="profile-item-copy"><b>' + escHtml(item.name) + '</b><p class="note">' + escHtml(details.join(" · ")) + '</p>' +
        (item.note ? '<p class="note">' + escHtml(item.note) + '</p>' : '') +
        (item.source && /^https:\/\//.test(item.source) ? '<a href="' + escHtml(item.source) + '" target="_blank" rel="noopener">Published menu</a>' : '') +
        (vendor.canEdit && vendor.editorAccount===checkoutAccount() && vendor.menuStored && !item.sample ? '<button class="sheet-go" data-act="editor-edit-item" data-i="'+item.i+'">Edit</button>' : '') +
        '</div>' + menuQuantity(item, available) + '</article>';
    }).join("");
    if (vendorMenu(vendor).some(item=>item.sample)) controls+='<p class="note">Suggested items · vendor availability and prices are unconfirmed.</p>';
    showDrawerProfile(vendor, controls + (rows || '<p class="note">No menu items yet.</p>'));
  }
  function openOrderScreen() {
    if (!vendor) return;
    var menu = vendorMenu(vendor);
    var lines = menu.filter(function (m) { return cartQty(m.i) > 0; });
    if (!lines.length) { say("Add items with +."); return; }
    if (!requireCheckoutSignIn()) return;
    var clients = deliveryLocations();
    var rows = lines.map(function (m) {
      return '<div class="menu-row"><div class="menu-body"><b>' + String(m.name).replace(/[<>]/g, "") + "</b>" +
        '<span class="menu-meta">' + m.price + " AV€ each</span>" +
        '<div class="qty"><button type="button" data-act="qty-minus" data-i="' + m.i + '" data-order="1">−</button>' +
        '<em>' + cartQty(m.i) + "</em>" +
        '<button type="button" data-act="qty-plus" data-i="' + m.i + '" data-order="1">+</button></div></div></div>';
    }).join("");
    openSheet("Checkout", deliveryPicker() + rows +
      '<textarea id="sn-order-comment" class="field" placeholder="Order comments">' + escHtml(cart.comment || "") + '</textarea>' +
      '<div class="checkout test-form">' +
      '<p class="note" id="sn-cart-total"></p>' +
      '<button type="button" id="sn-pay-cart" class="sheet-go primary place-order" data-act="pay-avc" disabled>Place order</button>' +
      '</div>');
    function update() {
      var destinations = checkoutDeliveries(clients, quoteOpts);
      $("sn-pay-cart").disabled = !destinations.length;
      $("sn-cart-total").textContent = destinations.length
        ? destinations.length + (destinations.length === 1 ? ' delivery' : ' deliveries') + ' · total including 3% fee: ' + testCoinText(deliveryTotal(destinations))
        : "Cart " + cartSubtotal() + " AV€";
    }
    mountDeliveryPicker(clients,update);
  }

  var dispatchBusy = false, dispatchView = "", dispatchAccount = "", dispatchPricing = "";
  var dispatchQueue = Promise.resolve(), dispatchRevision = 0, renderedDispatch = 0, settlingDispatch = new Set();
  function dispatchRequest(action, details) {
    var request = {action:action, details:details || {}};
    if (action === "order_hold") return testCheckoutRequest(request);
    var account = checkoutAccount();
    var result = dispatchQueue.then(async function () {
      if (!account || account !== checkoutAccount()) return {error:"auth_changed"};
      var data = await testCheckoutRequest(request);
      return {...data, dispatchRevision:++dispatchRevision};
    });
    dispatchQueue = result.catch(function () {});
    return result;
  }
  async function respondToDispatchOffer(action,id) {
    var result = await submitDeliveryTransition(action,{id:id});
    if (result.ok) await displayDispatch(result);
    else if (result.error !== "auth_changed" && pendingOffer?.id === id) {
      orderGuidance(result.error === "assignment_changed" ? "This offer is no longer available." : "Could not respond to the offer. Checking its status.");
      refreshDispatch();
    }
  }
  async function submitDeliveryTransition(action,details) {
    if (!["accept","decline","ready","collect","complete","pickup"].includes(action)) return dispatchRequest(action,details);
    var account=checkoutAccount(), key=action+":"+details.id;
    var pending=recoveryRead("transitions",account) || {};
    pending[key] ||= {action,details,submitted:Date.now()};
    recoveryWrite("transitions",account,pending);
    var result=await dispatchRequest(action,details);
    if (result.ok || result.error==="assignment_changed" || result.error==="picked_up_required") {
      pending=recoveryRead("transitions",account) || {};
      delete pending[key];
      recoveryWrite("transitions",account,Object.keys(pending).length?pending:null);
    }
    return result;
  }
  var transitionRecoveryAt=0;
  async function recoverDeliveryTransitions(account) {
    if (Date.now()<transitionRecoveryAt) return;
    var pending=recoveryRead("transitions",account);
    if (!pending || !Object.keys(pending).length) return;
    transitionRecoveryAt=Date.now()+12000;
    for (var [key,entry] of Object.entries(pending)) {
      if (account!==checkoutAccount()) return;
      var limit=["accept","decline"].includes(entry.action)?180000:86400000;
      if (Date.now()-entry.submitted>limit) {
        var current=recoveryRead("transitions",account) || {};
        delete current[key];
        recoveryWrite("transitions",account,Object.keys(current).length?current:null);
        continue;
      }
      var result=await submitDeliveryTransition(entry.action,entry.details);
      if (account===checkoutAccount() && result.ok) await displayDispatch(result);
    }
  }
  var selectedDriverPin = null;
  function driverPosition() {
    return selectedDriverPin && selectedDriverPin.accountId === checkoutAccount() ? selectedDriverPin : dispatchFix;
  }
  function driverLocationControls() {
    return '<p>Receive offers at your current location or a driver pin.</p><button class="sheet-go" data-act="driver-current">Use current GPS location</button> ' +
      loadTestPins().filter(pin=>pin.role==="driver" && (!pin.accountId || pin.accountId===checkoutAccount())).map(pin=>
        '<button class="sheet-go" data-act="driver-pin" data-id="'+escHtml(pin.id)+'">Use '+escHtml(pin.name)+' pin</button>').join(" ");
  }
  function driverAvailable() {
    return !!(offersArmed() && checkoutAccount() && window.SNAuth?.activeRoles().driver);
  }
  var nextDispatchPoll=0, dispatchDelay=0, announcedDriverAccount="";
  async function refreshDispatch() {
    if (holdAccount !== checkoutAccount()) clearHoldRoutes();
    if (!checkoutAccount()) { paintDispatchOrders(); return; }
    if (dispatchBusy || Date.now()<nextDispatchPoll) return;
    dispatchBusy = true;
    try {
      var account = checkoutAccount();
      if (driverAvailable() && selectedDriverPin?.accountId !== account) ensureDriverGps();
      var changedAccount=dispatchAccount!==account;
      if (changedAccount) {
        dispatchView="";dispatchAccount=account;dispatchRecoveryAt=0;transitionRecoveryAt=0;
        selectedDriverPin=recoveryRead("driver-pin",account);
      }
      await recoverSubmittedDelivery(account);
      await recoverDeliveryTransitions(account);
      await recoverVendorOrder(account);
      if (account!==checkoutAccount()) return;
      var position = driverPosition();
      var active = driverAvailable() && !!position;
      var data = active || announcedDriverAccount === account || changedAccount && !offersArmed() && SNAuth.activeRoles().driver
        ? await dispatchRequest("presence",{active:active,lat:position?.lat,lng:position?.lng})
        : await dispatchRequest("poll",{});
      if (data.ok && account === checkoutAccount()) announcedDriverAccount = active ? account : "";
      dispatchDelay=data.ok?0:Math.min(30000,Math.max(4000,dispatchDelay*2));
      nextDispatchPoll=Date.now()+dispatchDelay;
      if (account!==checkoutAccount()) return;
      dispatchConnectionFailed=!data.ok;
      if (data.ok) {
        if ($("sn-order-status").textContent===dispatchConnectionMessage) orderGuidance("");
        await displayDispatch(data);
      } else {
        orderGuidance(dispatchConnectionMessage);
        paintDispatchOrders();
      }
    } finally { dispatchBusy = false; }
  }
  var trackedOrders=[], trackingAccount="", dispatchMessage="", dispatchConnectionFailed=false, deliveryAttention=[];
  var dispatchConnectionMessage="The delivery service is unavailable. Retrying; your orders are saved.";
  function relevantActiveOrder() {
    if (trackingAccount!==checkoutAccount()) return;
    var active=trackedOrders.filter(activeDelivery);
    var selected=recoveryRead("route",trackingAccount)?.id;
    return active.find(row=>row.id===selected) || active.find(row=>row.mine) || active[0];
  }
  function paintDeliveryAttention() {
    var order=relevantActiveOrder(), draft=recoveredCheckout?.account===checkoutAccount()?recoveredCheckout:null;
    var pending=deliveryAttention[0] || (order ? {...order,label:trackingText(order)} : null);
    var button=$("sn-delivery-attention"), visible=!!(pending || draft);
    var wasHidden=button.hidden;
    button.hidden=!visible;
    $("drawer").classList.toggle("delivery-pending",!!pending);
    button.dataset.id=pending?.id || "";
    button.dataset.act=pending?"track-order":"resume-saved-checkout";
    var label=pending ? pending.vendor.name+" · "+pending.label : draft ? "Continue checkout · "+draft.vendor.name : "";
    if (deliveryAttention.length>1) label+=" · +"+(deliveryAttention.length-1);
    if (wasHidden===visible || button.textContent!==label) {
      var previousMinimum=collapsedDrawerH();
      if (button.textContent!==label) button.firstElementChild.textContent=label;
      measureDrawerNotice();
      if (drawerH<=previousMinimum+8 && previousMinimum!==collapsedDrawerH()) setDrawerHeight(collapsedDrawerH());
    }
    paintSystemNotice();
  }
  function paintCustomerNotice() {
    var pending=deliveryAttention.some(item=>item.id===orderRouteId && item.phase==="deliver");
    if (orderCustomerMark) paintPinCount(orderCustomerMark,pending ? 1 : 0,pending);
  }
  function updateDeliveryAttention() {
    var account=checkoutAccount();
    if (!account || trackingAccount!==account) return;
    var saved=recoveryRead("delivery-attention",account) || {};
    var next={}, pending=[];
    var gps=Date.now()-gpsFixAt<45020 && recentGpsFix?.accuracy<=80 ? recentGpsFix : null;
    for (var row of trackedOrders) {
      if (row.state!=="paid" || row.driver_account!==account || !row.vendor?.id || row.issue) continue;
      var prior=saved[row.id] || {};
      var record=next[row.id]={...prior};
      var phase, label, urgent;
      if (dismissedDriverCard(row)) {next[row.id]=prior;continue;}
      if (row.picked_up_at) {
        phase="deliver";
        label="Customer awaiting delivery";
        urgent=!!(gps && row.drop && haversineKm(gps,row.drop)<=.12);
      } else {
        var km=gps ? haversineKm(gps,row.vendor) : null;
        if (km!==null && km<=.075) record.arrived=true;
        if (km!==null && km>=.19 && record.arrived) record.left=true;
        phase=record.left ? "missed" : row.ready_at ? "ready" : record.arrived ? "pickup" : "";
        urgent=phase==="ready" || phase==="missed" || phase==="pickup";
        label={missed:"Pickup still needs confirmation",ready:"Ready for pickup",pickup:"Confirm pickup at the vendor"}[phase];
      }
      if (phase) pending.push({id:row.id,vendor:row.vendor,phase,label,urgent});
    }
    deliveryAttention=pending.sort((a,b)=>Number(b.urgent)-Number(a.urgent));
    paintDeliveryAttention();
    paintCustomerNotice();
    var alert=deliveryAttention.find(item=>item.urgent && next[item.id].alerted!==item.phase);
    if (alert && !document.hidden && !pendingOffer && !pickingDestination && !drawerPointPicker && !$("sn-support-request") &&
      !$("sn-sheet").classList.contains("on") && !document.activeElement?.matches("input,textarea,select")) {
      next[alert.id].alerted=alert.phase;
      openTrackedOrder(alert.id,null,true);
      signalDelivery();
    }
    if (JSON.stringify(saved)!==JSON.stringify(next)) recoveryWrite("delivery-attention",account,Object.keys(next).length ? next : null);
  }
  function trackingText(row) {
    var states={waiting:"Looking for a driver",offered:"Offer sent to a driver",accepted:"Driver accepted",paid:"Driver assigned · checkout confirmed",done:"Delivery completed",pickup:"No driver is assigned. Choose pickup or try again.",collected_order:"Vendor pickup confirmed",payment_failed:"Payment failed",cancelled:"Order cancelled"};
    var text=states[row.state] || row.state;
    if(row.state==="accepted" && row.mine && row.details?.pricing==="route-v1") text=row.route_quote ? "Review and confirm delivery price" : "Calculating road distance";
    if(row.state==="paid") {
      var minutes=Math.ceil(VENDOR_PREP_MIN-(Date.now()-Date.parse(row.created))/60000);
      var action=deliveryAttention.find(item=>item.id===row.id)?.label;
      var overdue=Date.now()-Date.parse(row.picked_up_at || row.created)>2700000;
      text=action || (row.picked_up_at ? overdue?"Delivery overdue":"Driver on the way" :
        overdue?"Pickup overdue":row.ready_at?"Ready for pickup":minutes>0?"Awaiting pickup · estimated preparation "+minutes+" min":"Awaiting pickup");
    }
    if(row.issue && activeDelivery(row)) text="Problem reported · "+text;
    var nextStop=row.picked_up_at?row.drop:row.vendor;
    if(row.driver && nextStop && row.state==="paid") text+=" · Driver "+Math.round(haversineKm(row.driver,nextStop)*1000)+" m from "+(row.picked_up_at?"delivery":"vendor");
    return text;
  }
  function trackingMarkup(vendorId) {
    if(trackingAccount!==checkoutAccount()) return "";
    return trackedOrders.filter(row=>!vendorId || row.vendor.id===vendorId).map(row=>
      '<button class="sheet-go tracking-order" data-act="track-order" data-id="'+escHtml(row.id)+'">'+escHtml(row.vendor.name)+' · '+escHtml(trackingText(row))+'</button>').join("");
  }
  function activeDelivery(row) {
    return ["waiting","offered","accepted","paid","pickup"].includes(row.state);
  }
  function paintOrderMapPins() {
    if (!map) return;
    var rows = trackingAccount && trackingAccount===checkoutAccount() ? trackedOrders.filter(row=>activeDelivery(row) && !row.picked_up_at) : [];
    var vendors = new Map();
    rows.forEach(function (row) {
      if (!row.vendor?.id || ![row.vendor.lat,row.vendor.lng].every(Number.isFinite)) return;
      if (!vendors.has(row.vendor.id)) vendors.set(row.vendor.id,[]);
      vendors.get(row.vendor.id).push(row);
    });
    var shopIds=new Set(shopMarks.concat(actorMarks).map(mark=>mark.options.notificationKey));
    for (var ref of shopIds) vendors.delete(ref);
    for (var [ref,mark] of orderStatusMarks) {
      if (!vendors.has(ref)) { mark.remove(); orderStatusMarks.delete(ref); }
    }
    for (var [ref,orders] of vendors) {
      var point = orders[0].vendor;
      var description = point.name+" · Delivery orders";
      var current = orderStatusMarks.get(ref);
      if (current) {
        if (!current.getLatLng().equals([point.lat,point.lng])) current.setLatLng([point.lat,point.lng]);
        paintNoticePin(current);
        continue;
      }
      var icon = L.divIcon({className:"sn-map-order-pin",html:'<span class="notice-symbol">🏪</span>',iconSize:[32,32]});
      var orderMark = L.marker([point.lat,point.lng],{title:description,alt:description,icon,notificationKey:ref,zIndexOffset:500,bubblingMouseEvents:false}).addTo(map);
      orderMark.on("click",function (vendorRef,event) {
        if (chooseWorkspacePoint(event.latlng)) return;
        var active = trackedOrders.filter(row=>row.vendor?.id===vendorRef && activeDelivery(row));
        if (active.length===1) openTrackedOrder(active[0].id);
        else if (active.length) showDrawerPlacement(active[0].vendor.name,trackingMarkup(vendorRef));
      }.bind(null,ref));
      orderStatusMarks.set(ref,orderMark);
      paintNoticePin(orderMark);
    }
  }
  function paintDispatchOrders() {
    var account=checkoutAccount();
    paintOrderMapPins();
    shopMarks.concat(actorMarks).forEach(paintNoticePin);
    if ($("sn-task-manager") && taskArea?.account!==account) refreshTaskArea(true);
    paintTaskDeliveries();
  }
  var taskTopics={news:["News","latest news"],arts:["Arts and culture","arts culture"],weather:["Weather","weather forecast"],
    alerts:["Alerts","emergency alerts"],conflicts:["Conflicts","conflict security"],tech:["Technology breakthroughs","technology breakthroughs"]};
  var taskArea=null, taskAreaTimer;
  function taskBounds(bounds) {
    var west=bounds.getWest(), east=bounds.getEast(), wrap=lng=>((lng+180)%360+360)%360-180;
    return [Math.max(-90,bounds.getSouth()),east-west>=360?-180:wrap(west),Math.min(90,bounds.getNorth()),
      east-west>=360?180:wrap(east)].map(value=>Number(value.toFixed(4)));
  }
  function currentTaskArea() {
    if (cityOn && map) {
      var city=centeredTaskCity(), center=map.getCenter(), country=eventCountry(center)?.[0] || "";
      var scope={level:"city",bounds:taskBounds(city?.bounds || map.getBounds())};
      if (city?.polygons) scope.polygons=city.polygons;
      return {scope,title:city?.name ? "City · "+city.name : "City · visible street map",
        locality:city?.name || "",country,center};
    }
    if (regionLevel==="National" && chosenNation) {
      var boxes=chosenNation[1].map(poly=>poly[0]);
      return {scope:{level:"national",bounds:[Math.min(...boxes.map(box=>box[1])),Math.min(...boxes.map(box=>box[0])),
        Math.max(...boxes.map(box=>box[3])),Math.max(...boxes.map(box=>box[2]))],polygons:chosenNation[1].map(poly=>poly[1])},
        title:"National · "+chosenNation[0],locality:chosenNation[0]};
    }
    if (regionLevel && regionMap) {
      return {scope:{level:"international",bounds:taskBounds(regionMap.getBounds())},title:regionLevel+" · visible map",
        locality:eventCountry(regionMap.getCenter())?.[0] || "International"};
    }
    return {scope:{level:"global"},title:"Global",locality:""};
  }
  function centeredTaskCity() {
    return cityTaskArea?.bounds.contains(map.getCenter()) ? cityTaskArea : null;
  }
  function taskIncludesPoint(scope, point) {
    if (scope.level==="global") return true;
    if (!point) return false;
    var [south,west,north,east]=scope.bounds;
    return point.lat>=south && point.lat<=north &&
      (west<=east ? point.lng>=west && point.lng<=east : point.lng>=west || point.lng<=east) &&
      (!scope.polygons || scope.polygons.some(([perimeter,...holes])=>insideCountryRing(point,perimeter) &&
        !holes.some(ring=>insideCountryRing(point,ring))));
  }
  function paintTaskDeliveries() {
    var target=$("sn-area-deliveries");
    if (!target || !taskArea) return;
    var orders=checkoutAccount() && trackingAccount===checkoutAccount() ? trackedOrders.filter(row=>
      (activeDelivery(row) || row.state==="payment_failed") && taskIncludesPoint(taskArea.scope,row.vendor)) : [];
    var html=orders.slice(0,20).map(row=>'<button type="button" class="sheet-go tracking-order" data-act="track-order" data-id="'+escHtml(row.id)+'">'+
      escHtml(row.vendor.name)+" · "+escHtml(trackingText(row))+'</button>').join("") ||
      '<p class="note">'+(checkoutAccount()?"No open delivery orders in this area.":"Sign in to see delivery orders.")+'</p>';
    if (target.__content!==html) {target.__content=html;target.innerHTML=html;}
  }
  function taskNewsPreferences(level) {
    return recoveryRead("task-news-"+level,checkoutAccount() || "guest") || {};
  }
  async function loadTaskNews(area) {
    var topic=$("sn-task-topic").value, output=$("sn-task-articles"), serial=++area.newsRevision;
    var preference=taskNewsPreferences(area.scope.level)[topic];
    $("sn-task-weight").value=String(preference || 0);
    output.textContent="Loading stories…";
    if (area.scope.level==="city" && !area.locality) {
      area.place ||= fetchJson("/api/find?reverse=1&lat="+area.center.lat.toFixed(2)+"&lng="+area.center.lng.toFixed(2),
        {signal:AbortSignal.timeout(8500)});
      var place=await area.place;
      if (typeof place?.locality==="string") area.locality=place.locality.slice(0,65);
    }
    if (taskArea!==area || !output.isConnected || serial!==area.newsRevision) return;
    var placeName=[area.locality,area.country].filter(Boolean).join(", ");
    $("sn-task-news-area").textContent=placeName ? "Stories for "+placeName : area.scope.level==="city" ? "City name unavailable · showing worldwide stories" : "Worldwide stories";
    var query=[placeName,taskTopics[topic][1]].filter(Boolean).join(" ");
    var result=await fetchJson("/api/news?q="+encodeURIComponent(query),{signal:AbortSignal.timeout(8500)});
    if (taskArea!==area || !output.isConnected || serial!==area.newsRevision) return;
    output.innerHTML=(result?.articles || []).filter(row=>/^https:\/\/news\.google\.com\/rss\/articles\//.test(row.link))
      .slice(0,preference>0?8:preference<0?1:4).map(row=>'<a class="news-desk-clip" href="'+escHtml(row.link)+'" target="_blank" rel="noopener noreferrer"><span>'+
        escHtml(row.title)+'<small>'+escHtml(row.source)+'</small></span></a>').join("") ||
      '<p class="note">'+(result ? "No stories found for this topic and area." : "News sources are temporarily unavailable.")+'</p>';
  }
  async function refreshTaskArea(force) {
    var panel=$("sn-task-manager");
    if (!panel) return;
    var area=currentTaskArea(), key=JSON.stringify(area.scope), account=checkoutAccount();
    if (!force && taskArea?.key===key && taskArea.account===account) return;
    var sameLevel=taskArea?.scope.level===area.scope.level;
    var prefs=taskNewsPreferences(area.scope.level);
    area.key=key;area.account=account;area.newsRevision=0;
    taskArea=area;
    $("sn-task-area").textContent=area.title;
    if (!sameLevel) $("sn-task-topic").value=Object.keys(taskTopics).sort((a,b)=>(prefs[b]||0)-(prefs[a]||0))[0];
    paintTaskDeliveries();
    loadTaskNews(area);
    var metrics=$("sn-task-metrics");
    metrics.textContent=account?"Loading area statistics…":"Sign in to see area statistics.";
    if (!account) return;
    var data=await testCheckoutRequest({action:"area_stats",details:area.scope});
    if (taskArea!==area || !panel.isConnected || account!==checkoutAccount()) return;
    if (!data.ok || !Number.isFinite(data.tasks)) {
      metrics.textContent="Area statistics are unavailable. Use Refresh to try again.";
      return;
    }
    var amounts=new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
    metrics.innerHTML='<p class="note">'+(data.network?"Network activity":"Your activity")+
      ' · Last 30 days, plus older open tasks. Turnover is completed prepaid sales.</p><dl class="delivery-brief">'+
      [["Tasks created",data.tasks],["Completed",data.completed],["Pending",data.pending],["Problems",data.problems],["Delayed",data.delayed],
        ["Gross turnover",amounts.format(data.turnover)+" AV€"],["Completed test volume",amounts.format(data.test_cents/100)+" test AV€"]]
        .map(([label,value])=>'<dt>'+label+'</dt><dd>'+escHtml(value)+'</dd>').join("")+'</dl>';
  }
  function queueTaskAreaRefresh() {
    if (!$("sn-task-manager")) return;
    clearTimeout(taskAreaTimer);
    taskAreaTimer=setTimeout(()=>refreshTaskArea(false),350);
  }
  function openTaskManager() {
    taskArea=null;
    showDrawerPlacement("Area news and statistics",'<div id="sn-task-manager"><header><b id="sn-task-area"></b> '+
      '<button class="sheet-go" type="button" id="sn-task-refresh">Refresh</button></header>'+
      '<section class="profile-section" aria-label="Area statistics"><div id="sn-task-metrics" aria-live="polite"></div></section>'+
      '<section class="profile-section"><h3>Open delivery orders</h3><div id="sn-area-deliveries"></div>'+
      (checkoutAccount()?'<button class="sheet-go" data-act="hold-open">Open prepaid order payments</button>':"")+
      '</section><section class="profile-section"><h3>News and content</h3><div class="radar-controls">'+
      '<label><span id="sn-task-topic-label">Content</span><select id="sn-task-topic" aria-labelledby="sn-task-topic-label">'+Object.entries(taskTopics).map(([key,[label]])=>'<option value="'+key+'">'+label+'</option>').join("")+'</select></label>'+
      '<label><span id="sn-task-weight-label">Show in this view</span><select id="sn-task-weight" aria-labelledby="sn-task-weight-label"><option value="1">More</option><option value="0">Standard</option><option value="-1">Less</option></select></label></div>'+
      '<p id="sn-task-news-area" class="note"></p><div id="sn-task-articles" aria-live="polite"></div></section></div>',true);
    $("sn-task-refresh").onclick=()=>refreshTaskArea(true);
    $("sn-task-topic").onchange=()=>loadTaskNews(taskArea);
    $("sn-task-weight").onchange=function () {
      var level=taskArea.scope.level, prefs=taskNewsPreferences(level);
      prefs[$("sn-task-topic").value]=Number(this.value);
      recoveryWrite("task-news-"+level,checkoutAccount() || "guest",prefs);
      loadTaskNews(taskArea);
    };
    refreshTaskArea(true);
  }
  function trackingActions(row) {
    var account=checkoutAccount(), id=escHtml(row.id);
    var resolution=row.can_report || row.can_cancel
      ? ' <button type="button" class="sheet-go" data-act="delivery-resolve" data-id="'+id+'">'+(row.issue?"View reported problem":"Problem or cancellation")+'</button>' : "";
    var issue=row.issue && activeDelivery(row) ? '<p class="note">Reported problem · '+escHtml(row.issue.reason)+'</p>' : "";
    if (row.state==="paid" && row.driver_account===account) {
      var guidance=row.picked_up_at ? "Confirm completion after handing the order to the customer." :
        "Go to the vendor. Confirm pickup after receiving the items."+(resolution?" If pickup can’t happen, use the resolution options below.":"");
      return '<p class="note">'+guidance+'</p>'+issue+(row.picked_up_at
        ? '<button class="sheet-go primary" data-act="dispatch-complete" data-id="'+id+'">Confirm delivery completed</button>'
        : '<button class="sheet-go primary" data-act="dispatch-collect" data-id="'+id+'">Picked up from vendor</button>')+resolution;
    }
    if (row.state==="paid" && row.vendor_account===account && !row.picked_up_at && !row.ready_at) {
      return '<button class="sheet-go primary" data-act="dispatch-ready" data-id="'+id+'">Mark ready for pickup</button>'+resolution;
    }
    if(row.state==="accepted") return issue+deliveryPaymentButton(row)+resolution;
    if (row.mine && ["waiting","pickup"].includes(row.state)) {
      return '<button class="sheet-go" data-act="dispatch-pickup" data-id="'+id+'">Choose pickup</button>'+
        (row.state==="pickup" ? '<button class="sheet-go primary" data-act="dispatch-retry_delivery" data-id="'+id+'">Find a driver again</button>' : "")+resolution;
    }
    return issue+resolution;
  }
  function dismissedDriverCard(row) {
    var saved=recoveryRead("dismissed-driver-order",checkoutAccount());
    return saved?.id===row.id && saved.state===row.state && saved.picked_up_at===(row.picked_up_at || null) && saved.ready_at===(row.ready_at || null);
  }
  function openDeliveryResolution(row) {
    if (!row?.can_report && !row?.can_cancel) return;
    showDrawerPlacement("Resolve "+row.vendor.name,
      '<p class="note">'+(row.can_cancel
        ? row.state==="paid" ? "Cancelling closes this order and returns its original test credit to the buyer." : "Cancelling permanently closes this unpaid order."
        : "Report what happened so an administrator can review the order. The order remains open during review.")+'</p>'+
      '<form id="sn-delivery-resolution" class="test-form"><label>What happened?<textarea class="field" name="reason" maxlength="400" required></textarea></label>'+
      (row.can_report && !row.issue ? '<button type="submit" class="sheet-go" value="report_issue">Report problem</button>' : "")+
      (row.can_cancel ? '<button type="submit" class="sheet-go primary" value="cancel_test">'+
        (row.state==="paid"?"Cancel test order and return credit":"Cancel order")+'</button>' : "")+
      '<button type="button" class="sheet-go" data-act="track-order" data-id="'+escHtml(row.id)+'">Back to order</button><p class="note" role="status"></p></form>',true);
    var form=$("sn-delivery-resolution"), status=form.querySelector("[role=status]");
    if (row.issue?.reason) form.elements.reason.value=row.issue.reason;
    form.onsubmit=async function (event) {
      event.preventDefault();
      var action=event.submitter?.value;
      var reason=form.elements.reason.value.trim();
      if (!reason || !["cancel_test","report_issue"].includes(action)) return;
      var buttons=form.querySelectorAll("button[type=submit]");
      buttons.forEach(button=>button.disabled=true);
      status.textContent="Saving…";
      var account=checkoutAccount();
      var result=await dispatchRequest(action,{id:row.id,reason});
      if (account!==checkoutAccount()) return;
      if (result.ok) {
        await displayDispatch(result);
        if (!form.isConnected) return;
        if (result.resolution) {
          if (orderRouteId===row.id) {clearDriverMark();clearRoute();}
          showDrawerPlacement("Order closed",'<p role="status">'+(result.resolution.refund_cents>0
            ? escHtml(testCoinText(result.resolution.refund_cents))+' in test credit returned to the buyer.'
            : 'The order was cancelled.')+'</p>',true);
        } else {
          var updated=trackedOrders.find(order=>order.id===row.id);
          if (updated?.can_cancel && !row.can_cancel) {
            openDeliveryResolution(updated);
            $("sn-delivery-resolution").querySelector("[role=status]").textContent="Problem recorded. You can now review and close the order.";
          } else {
            status.textContent="Problem reported for administrator review.";
            event.submitter.remove();
            buttons.forEach(button=>button.disabled=false);
          }
        }
      } else {
        buttons.forEach(button=>button.disabled=false);
        status.textContent=result.error==="test_receipt_missing" ? "The test payment receipt is missing. This order remains open for review." :
          result.error==="assignment_changed" ? "The order has changed. Open it again from Orders." : "Could not save this decision. The order remains unchanged.";
      }
    };
  }
  function deliveryPaymentButton(row) {
    var quote=row.route_quote;
    if (!row.mine || !quote) return "";
    return '<button class="sheet-go primary" data-act="delivery-settle" data-id="'+escHtml(row.id)+'" data-cents="'+quote.fee_cents+'">Confirm '+testCoinText(quote.total_cents)+' total</button>';
  }
  function trackedDeliveryBrief(row) {
    if (row.mine && ["waiting","pickup"].includes(row.state)) return "";
    return (Number.isFinite(row.fee_cents) ? '<p>Delivery price <b>'+testCoinText(row.fee_cents)+'</b></p>' : "")+deliveryBrief(row);
  }
  var inspectedOrder = null, driverAssignment = null, quoteAttempts = new Map();
  function fetchDeliveryQuote(id) {
    var account=checkoutAccount();
    if (!account || Date.now()<(quoteAttempts.get(id) || 0)) return;
    quoteAttempts.set(id,Date.now()+10000);
    testCheckoutRequest({action:"route_quote",details:{id}}).then(function(result) {
      if (account!==checkoutAccount()) return;
      if (result.ok) refreshDispatch();
      else if (result.error==="route_unavailable") orderGuidance("Road directions are unavailable. SpaceNet will retry the quote before charging.");
    });
  }
  function openTrackedOrder(id, outsideView, fromMap) {
    if (!outsideView && trackingAccount!==checkoutAccount()) return;
    var row=outsideView || trackedOrders.find(order=>order.id===id) || (inspectedOrder?.id===id ? inspectedOrder : null);
    if(!row) {
      if (id===offerActiveId) { resetMapDrawer(); hiddenOfferId=null; paintDrawerContent(); openOfferDrawer(); }
      return;
    }
    inspectedOrder = row;
    recoveryWrite("route",checkoutAccount(),{id:row.id});
    showDrawerPlacement(row.vendor.name,'<p role="status" id="tracking-details">'+escHtml(trackingText(row))+'</p><div id="tracking-brief">'+trackedDeliveryBrief(row)+'</div><div id="tracking-actions">'+trackingActions(row)+'</div>' +
      deliveryRouteButton(row)+orderPeerButtons(row),true);
    $("tracking-details").dataset.id=id;
    if (row.drop && row.state!=="cancelled" && (!cityOn || !fromMap && orderRouteId!==row.id)) drawAcceptedRoute(row);
  }
  async function displayDispatch(data) {
    if (data.dispatchRevision < renderedDispatch) return;
    renderedDispatch = data.dispatchRevision;
    dispatchPricing=data.route_pricing==="route-v1" ? data.route_pricing : "";
    if(Array.isArray(data.tracking) || Array.isArray(data.checkout)) {
      trackedOrders=Array.isArray(data.tracking) ? data.tracking : data.checkout.map(row=>({...row,mine:true}));
      trackingAccount=checkoutAccount();
      var detail=$("tracking-details"), row=detail && trackedOrders.find(o=>o.id===detail.dataset.id);
      if(row) {
        detail.textContent=trackingText(row);
        for (var [element,html] of [[$("tracking-actions"),trackingActions(row)],[$("tracking-brief"),trackedDeliveryBrief(row)]]) {
          if(element.__snHTML!==html){element.__snHTML=html;element.innerHTML=html;}
        }
      }
      var routeOrder=trackedOrders.find(order=>order.id===orderRouteId);
      if (routeOrder) {
        if (driverMark && routeOrder.driver) driverMark.setLatLng([routeOrder.driver.lat,routeOrder.driver.lng]);
        else if (routeOrder.driver || driverMark) placeDriverOnRoute(routeOrder.driver,routeOrder);
      }
      shopMarks.concat(actorMarks).forEach(paintNoticePin);
      if(drawerProfile && !offerActiveId && !drawerPlacement && !drawerAI && !drawerHome && !drawerNews) paintDrawerCart(drawerProfile);
      for(var order of trackedOrders) {
        if(!order.mine || order.state!=="paid" || !order.picked_up_at || !order.driver) continue;
        var km=haversineKm(order.driver,order.drop), threshold=[1,2,3].find(n=>km<=n);
        if(!threshold) continue;
        var noticeKey="sn:delivery-distance:"+trackingAccount+":"+order.id;
        if(Number(sessionStorage.getItem(noticeKey) || 4)>threshold) {
          sessionStorage.setItem(noticeKey,String(threshold));
          orderGuidance("Your driver is within "+threshold+" km of your delivery location.");
        }
      }
    }
    var active = relevantActiveOrder();
    var nextMessage = active ? active.vendor.name+" · "+(active.state==="waiting" ? waitingGuidance() : trackingText(active)) : "";
    if (!nextMessage && $("sn-order-status").textContent===dispatchMessage) orderGuidance("");
    dispatchMessage=nextMessage;
    paintDispatchOrders();
    paintDeliveryAttention();
    var assignment = data.assignment;
    for (var accepting of trackedOrders) {
      if (accepting.mine && accepting.state==="accepted" && accepting.details?.pricing==="route-v1" && !accepting.route_quote) fetchDeliveryQuote(accepting.id);
    }
    var waiting = (data.checkout || []).find(row => row.state === "accepted" && row.pricing!=="route-v1");
    if (waiting && !settlingDispatch.has(waiting.id)) {
      settlingDispatch.add(waiting.id);
      try {
        var settled = await dispatchRequest("settle",{id:waiting.id});
        if (settled.error) {
          if (settled.error !== "auth_changed") orderGuidance(settled.error==="insufficient_test_credit"?"Payment failed. Check your test credit before placing another order.":"Could not confirm payment. Check your connection and order status.");
          return;
        }
        orderGuidance("Delivery accepted. Your order is confirmed.");
        await displayDispatch(settled);
      } finally { settlingDispatch.delete(waiting.id); }
      return;
    }
    if (assignment) {
      var tracked=trackedOrders.find(row=>row.id===assignment.id);
      var payload = assignment.payload;
      var position = driverPosition() || tracked?.driver;
      var phase = assignment.id + assignment.state + !!position + (tracked?.picked_up_at || "");
      var key = phase + (assignment.route_quote?.fee_cents ?? "") + (assignment.issue?.at || "");
      driverAssignment = {...tracked,id:assignment.id,state:assignment.state,shared:true,
        mine:assignment.mine ?? tracked?.mine,issue:assignment.issue ?? tracked?.issue,
        can_report:assignment.can_report ?? tracked?.can_report, can_cancel:assignment.can_cancel ?? tracked?.can_cancel,
        vendor:payload.vendor,drop:payload.drop,driver_account:checkoutAccount(),driver:position,
        details:{...payload,...tracked?.details,payment_method:"test_credit",
          payment_state:assignment.state==="paid" ? "paid" : "pending"},
        route_quote:assignment.route_quote,fee:(assignment.route_quote?.fee_cents ?? payload.delivery_cents)/100};
      if (assignment.state==="accepted" && payload.pricing==="route-v1" && !assignment.route_quote) fetchDeliveryQuote(assignment.id);
      orderGuidance("");
      if (dispatchView === key && offerActiveId === assignment.id) {
        if(assignment.state==="paid" && orderRouteId===assignment.id && driverMark && driverPosition()) driverMark.setLatLng(driverPosition());
        updateDeliveryAttention();
        paintDispatchOrders();
        return;
      }
      var job = driverAssignment;
      if (assignment.state === "offered") {
        if (!driverAvailable()) return;
        clearDrawerPlacement();
        throwOffer(job);
        startOfferCountdown(Math.max(1,Math.ceil((Date.parse(assignment.deadline)-Date.now())/1000)),refreshDispatch);
      } else {
        var keepSelection = hiddenOfferId === job.id || dismissedDriverCard(job);
        clearOfferCountdown(); pendingOffer=null; offerActiveId=job.id;
        if (keepSelection) hiddenOfferId=job.id;
        paintActiveOfferCard(job,assignment.state);
        if (!keepSelection && !radarExpanded && (!cityOn || orderRouteId!==job.id || !dispatchView.startsWith(phase))) drawAcceptedRoute(job);
      }
      dispatchView=key;
      updateDeliveryAttention();
      paintDispatchOrders();
      return;
    }
    driverAssignment=null;
    if (dispatchView && offerActiveId) closeOffer(offerActiveId);
    dispatchView="";
    updateDeliveryAttention();
    paintDispatchOrders();
  }
  function enableDeliveryRole() {
    var roles=SNAuth.activeRoles();
    if (!Object.hasOwn(roles,"driver")) {
      workspace.roleRequest("driver",SNAuth.user());
      return false;
    }
    if (!roles.driver) SNAuth.toggleRole("driver");
    return true;
  }
  function visitWorkspaceVendor(row) {
    openCity(row);
    var shop = Object.assign({discovered:true},discoveredShops.find(s=>s.id===row.id),row);
    var index = discoveredShops.findIndex(s=>s.id===row.id);
    if (index<0) discoveredShops.unshift(shop);
    else discoveredShops[index]=shop;
    paintShopsOnMap();
    openVendor(shop);
  }
  var powerAccount=null, powerOn=true;
  function offersArmed() {
    var account=checkoutAccount() || "guest";
    if (account!==powerAccount) {
      powerAccount=account;
      powerOn=recoveryRead("paused",account)!==true;
    }
    return powerOn;
  }
  function paintPower() {
    var button=$("sn-power"), on=offersArmed();
    button.classList.toggle("on",on);
    button.classList.toggle("off",!on);
    button.setAttribute("aria-pressed",String(on));
    button.title=on?"Pause offers for a break":"Resume offers";
    button.setAttribute("aria-label",button.title);
  }
  function orderGuidance(message) {
    var status=$("sn-order-status");
    var changed=status.textContent!==message;
    if (changed) status.textContent=message;
    $("sn-order-guidance").hidden=!message;
    if (changed && message && drawerH<=collapsedDrawerH()+8) fitPendingDrawer();
  }
  function waitingGuidance() {
    var steps=[];
    if (!window.SNAuth?.activeRoles().driver) steps.push("enable Delivery driver in your user menu");
    if (!driverPosition()) steps.push("choose your driver pin or allow GPS");
    if (!offersArmed()) steps.push("hold Power for three seconds");
    return "No driver is available yet. " + (steps.length ? "To receive this order yourself, "+steps.join(", ")+". " : "")+"You can also choose pickup in the drawer.";
  }
  function liveReceivers(role) {
    var rows = loadActors().filter(function (a) {
      return a && a.role === role && a.verified;
    });
    return rows;
  }
  function routeOrderToLive(job) {
    if (!job) return;
    job.route = job.route || { vendors: [], drivers: [], vendorConfirmed: false };
    var vendors = liveReceivers("vendor");
    var drivers = liveReceivers("driver");
    /* Prefer search-hit shops near drop/vendor */
    var near = (shops || []).slice(0, 12);
    near.forEach(function (s) {
      if (!s) return;
      vendors.push({ id: s.id || ("shop-" + s.name), role: "vendor", name: s.name, lat: s.lat, lng: s.lng, verified: true });
    });
    /* Dedupe by name+approx coords */
    function dedupe(list) {
      var seen = {}, out = [];
      list.forEach(function (a) {
        if (!a || !a.name) return;
        var k = String(a.name).toLowerCase() + ":" + (isFinite(a.lat) ? a.lat.toFixed(3) : "");
        if (seen[k]) return; seen[k] = 1; out.push(a);
      });
      return out.slice(0, 8);
    }
    job.route.vendors = dedupe(vendors);
    job.route.drivers = dedupe(drivers);
    job.route.needsVendorConfirm = true;
    job.stage = Math.max(job.stage || 0, 0);
    saveJobs();
    if (offersArmed()) {
      job.route.vendors.slice(0, 1).forEach(function (v) {
        throwOffer({
          id: job.id + "-v-" + v.id,
          name: v.name,
          fee: job.fee,
          vendor: v,
          drop: job.drop,
          km: job.km,
          note: "Incoming client order · confirm to start delivery",
          jobId: job.id,
          role: "vendor"
        });
      });
      if (job.route.drivers.length) {
        /* Drivers see offer only after vendor confirm — staged later */
      }
      say("Routed to " + job.route.vendors.length + " live vendor(s)" + (offersArmed() ? " · power ON" : "") + ".");
    } else {
      say("Order parked. Vendors/drivers with POWER ON receive live offers.");
    }
    return job;
  }
  var DRIVER_DAY_GOAL = 300; /* AV€/day target per driver */
  var VENDOR_PREP_MIN = 30; /* default prep window — allows farther under-cap drivers */

  function dayStartMs() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function driverKey(d) {
    if (!d) return "";
    return String(d.id || ("n:" + (d.name || "").toLowerCase()));
  }
  function driverIncomeToday(d) {
    var key = driverKey(d);
    if (!key) return 0;
    var t0 = dayStartMs();
    var sum = isFinite(Number(d.incomeToday)) ? Number(d.incomeToday) : 0;
    jobs.forEach(function (j) {
      if (!j || (j.t || 0) < t0) return;
      var dk = j.driverId || driverKey(j.driver);
      if (String(dk) !== key) return;
      sum += Number(j.driverPay != null ? j.driverPay : j.fee) || 0;
    });
    return sum;
  }
  /* Closest, or who needs work most (lowest income today). Cap ≥300 → others when prep allows. */
  function pickDeliveryDrivers(job, pool) {
    var origin = (job && job.vendor) || (job && job.drop) || here;
    var prep = Number(job && job.prepMin != null ? job.prepMin : VENDOR_PREP_MIN);
    var allowFar = prep >= VENDOR_PREP_MIN; /* half-hour prep → can skip capped closest */
    var rows = (pool || []).map(function (d) {
      return {
        id: d.id,
        name: d.name,
        lat: d.lat,
        lng: d.lng,
        role: "driver",
        verified: d.verified,
        km: origin && isFinite(d.lat) && isFinite(d.lng) ? haversineKm(origin, d) : 999,
        earn: driverIncomeToday(d)
      };
    });
    var open = rows.filter(function (d) { return d.earn < DRIVER_DAY_GOAL; });
    var use = (allowFar && open.length) ? open : (open.length ? open : rows);
    use.sort(function (a, b) {
      /* neediest first, then closest */
      if (a.earn !== b.earn) return a.earn - b.earn;
      return a.km - b.km;
    });
    if (!allowFar) {
      /* tight schedule: closest among under-cap (or all) */
      use.sort(function (a, b) {
        if (a.km !== b.km) return a.km - b.km;
        return a.earn - b.earn;
      });
    }
    return use.slice(0, 3);
  }
  function vendorConfirmOrder(jobId) {
    var job = jobs.filter(function (j) { return String(j.id) === String(jobId) || String(j.id) === String(String(jobId).split("-v-")[0]); })[0];
    if (!job) {
      var base = String(jobId || "").split("-v-")[0];
      job = jobs.filter(function (j) { return String(j.id) === base; })[0];
    }
    if (!job) { say("Order not found."); return; }
    ensureHopConfirms(job);
    job.route = job.route || {};
    job.route.vendorConfirmed = true;
    job.confirms.vendor = true;
    job.confirms.pickup = job.confirms.pickup || { vendor: false, driver: false };
    job.confirms.pickup.vendor = true;
    job.stage = Math.max(job.stage || 0, 1);
    if (job.prepMin == null) job.prepMin = VENDOR_PREP_MIN;
    var picks = pickDeliveryDrivers(job, job.route.drivers || liveReceivers("driver"));
    job.route.driverPicks = picks;
    if (picks[0]) {
      job.driver = { id: picks[0].id, name: picks[0].name, lat: picks[0].lat, lng: picks[0].lng };
      job.driverId = driverKey(picks[0]);
      job.route.pickReason = picks[0].earn < DRIVER_DAY_GOAL
        ? ("need " + Math.round(DRIVER_DAY_GOAL - picks[0].earn) + " to " + DRIVER_DAY_GOAL + " · " + picks[0].km.toFixed(1) + " km")
        : ("all near day-cap · closest " + picks[0].km.toFixed(1) + " km");
    }
    saveJobs();
    if (offersArmed() && picks.length) {
      picks.slice(0, 1).forEach(function (d) {
        throwOffer({
          id: job.id + "-d-" + d.id,
          name: "DELIVER · " + ((job.vendor && job.vendor.name) || "order"),
          fee: job.driverPay != null ? job.driverPay : job.fee,
          vendor: job.vendor,
          drop: job.drop,
          km: job.km,
          note: "Vendor confirmed · " + (job.driverPay != null ? job.driverPay : job.fee) + " AV€ → you · " + (d.earn < DRIVER_DAY_GOAL ? "needs work (" + Math.round(d.earn) + "/" + DRIVER_DAY_GOAL + ")" : "backup") + " · " + d.km.toFixed(1) + " km",
          jobId: job.id,
          role: "driver",
          driver: d,
          driverId: driverKey(d)
        });
      });
    }
    if (!pendingOffer) {
      paintActiveOfferCard(job, "active");
      drawAcceptedRoute(job);
      openJobs();
    }
    say("Vendor confirmed · routed to " + (picks[0] ? picks[0].name : "drivers") + (job.route.pickReason ? " (" + job.route.pickReason + ")" : "") + ".");
  }

  var inboxBusy=false, displayedNotice="", privateNotices=null, noticeAccount="";
  function paintPinCount(mark,count,urgent) {
    var el=mark.getElement();
    if(!el) return;
    el.classList.toggle("pin-urgent",urgent);
    var badge=el.querySelector(".notice-count");
    if(!count){badge?.remove();return;}
    if(!badge){badge=document.createElement("span");badge.className="notice-count";el.append(badge);}
    badge.textContent=count;
    badge.setAttribute("aria-label",count+" pending notifications");
  }
  function paintNoticePin(mark) {
    var account=checkoutAccount(), key=mark.options.notificationKey;
    var count=noticeAccount===account ? Number(privateNotices?.counts?.[key]) || 0 : 0;
    if (trackingAccount===account) count+=trackedOrders.filter(order=>activeDelivery(order) && order.vendor.id===key && !order.picked_up_at).length;
    var urgent=deliveryAttention.some(item=>item.vendor.id===key && item.phase!=="deliver");
    paintPinCount(mark,count,urgent);
  }
  function pendingMarkup(actor) {
    if(noticeAccount!==checkoutAccount() || privateNotices?.vendor!==profileId(actor)) return "";
    return '<section id="vendor-pending" class="profile-section"><h3>Pending orders</h3>'+ (privateNotices.pending.map(function(order) {
      return '<article><time>'+escHtml(transactionDate(order.created_at))+'</time> '+escHtml(order.items.map(i=>(i.qty || 1)+" × "+(i.name || "Item")).join(", "))+
        (order.channel==="listing_request" ? ' <button class="sheet-go" data-act="order-accept" data-id="'+escHtml(order.id)+'">Accept</button> <button class="sheet-go" data-act="order-decline" data-id="'+escHtml(order.id)+'">Decline</button>' : '')+'</article>';
    }).join("") || '<p class="note">No pending orders.</p>')+'</section>';
  }
  async function vendorInbox(vendorId, quiet) {
    var account=checkoutAccount();
    if(!account || inboxBusy || document.hidden) return;
    inboxBusy=true;
    try {
      var peer=drawerProfile?.actor && profileId(drawerProfile.actor);
      var scope=vendorId || (drawerProfile && profileIsVendor(drawerProfile.actor) ? profileId(drawerProfile.actor) : null);
      var [result,notices]=await Promise.all([listingAction({kind:"inbox",vendor:vendorId}),listingAction({kind:"notifications",vendor:scope,peer:drawerProfile?.actor?.accountId || drawerProfile?.actor?.id})]);
      if(account!==checkoutAccount() || !Array.isArray(result?.items) || !notices?.ok) return;
      refreshChatCount();
      notices.peer=peer;
      notices.vendor=scope;
      notices.messages.forEach(m=>{notices.counts[m.sender]=(notices.counts[m.sender]||0)+1;});
      privateNotices=notices;
      noticeAccount=account;
      shopMarks.concat(actorMarks,[...orderStatusMarks.values()]).forEach(paintNoticePin);
      if(!document.activeElement?.closest("form")) paintDrawerContent();
      var signature=account+":"+result.items.concat(notices.messages).map(row=>row.id).join(",");
      if(!vendorId && (quiet || signature===displayedNotice || !(result.items.length+notices.messages.length) ||
        pendingOffer || $("sn-sheet").classList.contains("on") || document.activeElement?.matches("input,textarea,select") ||
        drawerPlacement && !$("notification-list"))) return;
      displayedNotice=signature;
      var rows=result.items.map(function(order){
        var expired=order.delivery_deadline && Date.parse(order.delivery_deadline)<=Date.now();
        return '<article><b>'+escHtml(order.name)+'</b><p>'+escHtml(transactionDate(order.created_at))+' · '+escHtml(order.items.map(i=>i.qty+" × "+i.name+(i.sample?" (sample)":"")).join(", "))+'</p>'+
          (expired?"<p>Delivery deadline passed</p>":"")+
          (!order.vendor_seen_at?'<button class="sheet-go" data-act="order-seen" data-id="'+escHtml(order.id)+'">Mark read</button>':'')+'</article>';
      }).join("");
      if(!vendorId) rows+=notices.messages.map(m=>'<article><b>'+escHtml(m.name)+'</b><p>'+escHtml(m.body)+'</p><button class="sheet-go" data-act="message-read" data-id="'+escHtml(m.id)+'">Mark read</button> <button class="sheet-go" data-act="reply-message" data-id="'+escHtml(m.sender)+'">Reply</button></article>').join("");
      showDrawerPlacement(vendorId?"Vendor messages":"Notifications · "+(result.items.length+notices.messages.length),'<div id="notification-list">'+(rows||"<p>No orders yet.</p>")+'</div>');
      setDrawerHeight(Math.round(innerHeight/3));
    } finally {inboxBusy=false;}
  }
  function listingAction(data) {
    return fetchJson("/api/listing-action",{method:"POST",headers:{Authorization:"Bearer "+authToken(),"Content-Type":"application/json"},body:JSON.stringify(data)});
  }
  var vendorOrderRetry=0, vendorOrderBusy=false;
  async function sendVendorOrder(account,draft) {
    if (vendorOrderBusy || account!==checkoutAccount()) return null;
    vendorOrderBusy=true;
    try {
      var result=await listingAction(draft.request);
      if (result?.ok && recoveryRead("vendor-order",account)?.request.request_id===draft.request.request_id) {
        recoveryWrite("vendor-order",account,null);
        if (recoveryRead("cart",account)?.vendor?.id===draft.request.vendor_ref) recoveryWrite("cart",account,null);
      }
      return result;
    } finally {vendorOrderBusy=false;}
  }
  async function recoverVendorOrder(account) {
    if (vendorOrderBusy || Date.now()<vendorOrderRetry) return;
    var stored=recoveryRead("vendor-order",account);
    if (!stored?.request) return;
    if (Date.now()-stored.submitted>86400000) {
      recoveryWrite("vendor-order",account,null);
      orderGuidance("Review your earlier vendor request before submitting it again.");
      return;
    }
    vendorOrderRetry=Date.now()+12000;
    var result=await sendVendorOrder(account,stored);
    if (result?.ok && account===checkoutAccount()) orderGuidance("Your vendor request was recovered. Awaiting vendor confirmation.");
  }
  async function payCartAvc() {
    if (!requireCheckoutSignIn()) return;
    if (!$("sn-checkout-client")) return;
    var destinations = checkoutDeliveries(deliveryLocations(), quoteOpts);
    if (!destinations.length) return;
    var ta = $("sn-order-comment");
    if (ta) cart.comment = String(ta.value || "").trim().slice(0, 500);
    var tot = cartSubtotal();
    if (tot <= 0) { say("Cart empty."); return; }
    if (vendorMenu(vendor).some(function (item) {
      var qty = cartQty(item.i);
      return qty && (!itemAvailable(item) || item.limited && qty * destinations.length > item.quantity);
    })) { say("Check item availability for the selected addresses."); return; }
    if (vendor.discovered || vendor.storefront) {
      var button = $("sn-pay-cart");
      if (!button || button.disabled) return;
      button.disabled = true;
      $("sn-checkout-client").disabled=true;
      var request = {kind:"order",vendor_ref:vendor.id,items:vendorMenu(vendor).filter(m=>cartQty(m.i)).map(m=>({name:m.name,qty:cartQty(m.i),sample:m.sample})),
        drops:destinations.map(entry=>({name:entry.pin.name,lat:entry.pin.lat,lng:entry.pin.lng}))};
      var account=checkoutAccount(), previous=recoveryRead("vendor-order",account);
      var signature=JSON.stringify(request);
      if (previous && previous.signature!==signature) {
        orderGuidance("Your previous vendor request is being recovered.");
        button.disabled=false;
        $("sn-checkout-client").disabled=false;
        return;
      }
      var draft=previous || {request:{...request,request_id:crypto.randomUUID()},signature,submitted:Date.now()};
      saveCheckoutDraft();
      recoveryWrite("vendor-order",account,draft);
      var result=await sendVendorOrder(account,draft);
      if (account!==checkoutAccount()) return;
      if (!result?.ok) {
        orderGuidance("Your vendor request was saved. SpaceNet will retry when it reconnects.");
        if (button.isConnected) {button.disabled=false;$("sn-checkout-client").disabled=false;}
        return;
      }
      if (vendor?.id===request.vendor_ref) cart.items={};
      if (button.isConnected) openSheet("Order requested",'<p>Awaiting vendor confirmation. No payment collected.</p>');
      return;
    }
    var due = deliveryTotal(destinations) / 100;
    if (avcGet() < due) {
      openSheet("TOP UP AV€",
        '<p class="note">Need ' + due + " AV€ for the selected deliveries. You have " + Math.round(avcGet()) + " AV€.</p>" +
        paypalTopUpMarkup(10) +
        '<button type="button" class="sheet-go" data-act="topup" data-rail="stripe">STRIPE</button>' +
        '<button type="button" class="sheet-go" data-act="topup" data-rail="revolut">REVOLUT</button>');
      return;
    }
    avcSet(avcGet() - due);
    var placed = destinations.map(function (entry) {
      var q = entry.quote;
      var job = {
        id: "j" + crypto.randomUUID(),
        vendor: vendor,
        drop: entry.pin,
        km: q.km,
        fee: q.total,
        driverPay: q.driver,
        orderTotal: tot,
        cut: cartFee(tot + q.total),
        quote: { base: q.base, night: q.night, extraKm: q.extraKm, weather: q.weather, floor: q.floor },
        prepMin: VENDOR_PREP_MIN,
        currency: "AV€",
        items: Object.keys(cart.items).map(function (k) { return { i: Number(k), qty: cart.items[k] }; }),
        comment: cart.comment || "",
        stage: 0,
        confirms: { vendor: false, driver: false, client: false, pickup: { vendor: false, driver: false }, deliver: { driver: false, client: false } },
        paid: true,
        paidUpfront: true,
        status: "pending",
        t: Date.now()
      };
      jobs.unshift(job);
      recordOrderPayment(job, orderCharge(tot, q.total), job.cut);
      return job;
    });
    saveJobs();
    placed.forEach(routeOrderToLive);
    cart = { items: {}, comment: "" };
    closeSheet();
    openJobs();
    say("Paid " + due + " AV€ for " + placed.length + " delivery order(s). Vendor must confirm.");
  }
  function setDrop(pt) {
    drop = { lat: pt.lat, lng: pt.lng };
    if (!vendor) { say("Hunt a shop first."); return; }
    showQuote();
  }
  function showQuote() {
    if (!vendor || !drop) return;
    var q = quoteDelivery(vendor, drop, quoteOpts);
    var bits = [q.km.toFixed(2) + " km", "base " + q.base];
    if (q.night) bits.push("night +1");
    if (q.extraKm) bits.push("extra-km +" + q.extraKm);
    if (q.weather) bits.push("weather +1");
    if (q.floor) bits.push("non-ground +1");
    bits.push("all → driver · pay upfront");
    var html =
      '<p class="note"></p>' +
      '<button type="button" class="sheet-go" data-act="weather">' + (quoteOpts.rain ? "BAD WEATHER +1 ON" : "BAD WEATHER +1") + "</button>" +
      '<button type="button" class="sheet-go" data-act="floor">' + (quoteOpts.floor ? "NON-GROUND / ROOM +1 ON" : "NON-GROUND / ROOM +1") + "</button>" +
      (signed()
        ? '<button type="button" class="sheet-go primary" data-act="send">PAY DELIVERY · ' + orderCharge(0, q.total) + " AV€</button>"
        : '<button type="button" class="sheet-go primary" data-act="needlogin">LOGIN TO PAY · ' + q.total + " AV€</button>");
    openSheet("QUOTE", html);
    var note = $("sn-sheet-body") && $("sn-sheet-body").querySelector(".note");
    if (note) note.textContent = bits.join(" · ") + " · client pays " + q.total + " AV€ now.";
    drawRoute(vendor, drop);
    say("Delivery " + q.total + " AV€ · pay upfront · " + vendor.name);
  }
  var routeRevision = 0;
  function clearRoute() {
    routeRevision++;
    orderRouteId = null;
    clearOrderMapMarks();
    if (routeLayer && map) map.removeLayer(routeLayer);
    routeLayer=null;
  }
  var routeOptions = { signals: "Avoid traffic lights", highways: "Avoid highways", major: "Avoid major streets" };
  function routePreferencesKey() {return "sn:routes:"+(checkoutAccount() || "guest");}
  function routePreferences() {
    try { return JSON.parse(localStorage.getItem(routePreferencesKey()) || "{}") || {}; }
    catch { return {}; }
  }
  async function preferredRoute(routes, prefs) {
    if (routes.length < 2 || !Object.keys(routeOptions).some(key => prefs[key])) return routes[0];
    var paths = routes.map(route => new Set(route.legs.flatMap(leg => leg.annotation?.nodes || [])));
    var ids = Array.from(new Set(paths.flatMap(path => Array.from(path))));
    if (!ids.length || ids.length > 12000) return routes[0];
    var filters = [];
    if (prefs.signals) filters.push('node.n[highway=traffic_signals];');
    if (prefs.highways) filters.push('way(bn.n)[highway~"^(motorway|trunk)(_link)?$"];');
    if (prefs.major) filters.push('way(bn.n)[highway~"^(primary|secondary)(_link)?$"];');
    var query = '[out:json][timeout:6];node(id:' + ids.join(",") + ')->.n;(' + filters.join("") + ');out body;';
    var data = await fetchJson("https://overpass-api.de/api/interpreter", { method: "POST",
      body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(8000) });
    if (!data || !Array.isArray(data.elements)) return routes[0];
    var penalties = new Set(data.elements.flatMap(el => el.nodes || [el.id]));
    var scores = paths.map(path => Array.from(path).filter(id => penalties.has(id)).length);
    return routes[scores.indexOf(Math.min(...scores))];
  }
  function drawRoute(from, to, driver, orderId) {
    if (!map || typeof L === "undefined") return;
    clearRoute();
    routeFreeZoom=false;
    orderRouteId=orderId ? String(orderId) : null;
    var revision = routeRevision;
    var stops = driver && [driver.lat,driver.lng].every(Number.isFinite) ? [driver, from, to] : [from, to];
    routeLayer = L.polyline(stops.map(function (p) { return [p.lat, p.lng]; }), {
      className: "sn-route-line", color: "#79dfff", weight: 5, opacity: 0.95, dashArray: "6 5", bubblingMouseEvents:false
    }).addTo(map);
    if (!orderId) clearDriverMark();
    if (orderId) routeLayer.on("click",e=>{if (!chooseWorkspacePoint(e.latlng)) openTrackedOrder(orderId,null,true);});
    fitOfferRoute();
    var coords = stops.map(function (p) { return p.lng + "," + p.lat; }).join(";");
    var url = "https://router.project-osrm.org/route/v1/driving/" + coords + "?overview=full&geometries=geojson";
    var prefs = routePreferences();
    if (Object.keys(routeOptions).some(key => prefs[key])) url += "&alternatives=true&annotations=nodes";
    fetchJson(url).then(async function (j) {
      if (revision !== routeRevision) return;
      var best = j && j.routes && j.routes.length && await preferredRoute(j.routes, prefs);
      if (revision !== routeRevision) return;
      var geo = best && best.geometry;
      if (geo && geo.coordinates && geo.coordinates.length > 1) {
        routeLayer.setLatLngs(geo.coordinates.map(function (c) { return [c[1], c[0]]; }));
        routeLayer.setStyle({ dashArray: null });
        fitOfferRoute();
      }
    });
  }
  function sendJob() {
    if (!vendor || !drop) return;
    if (!signed()) return;
    var q = quoteDelivery(vendor, drop, quoteOpts);
    var due = orderCharge(0, q.total);
    if (avcGet() < due) {
      openSheet("TOP UP AV€",
        '<p class="note">Delivery and 3% fee ' + due + " AV€ due upfront. You have " + Math.round(avcGet()) + " AV€.</p>" +
        paypalTopUpMarkup(10) +
        '<button type="button" class="sheet-go" data-act="topup" data-rail="stripe">STRIPE</button>' +
        '<button type="button" class="sheet-go" data-act="topup" data-rail="revolut">REVOLUT</button>');
      return;
    }
    avcSet(avcGet() - due);
    var job = {
      id: "j" + Date.now().toString(36),
      vendor: vendor,
      drop: drop,
      km: q.km,
      fee: q.total,
      driverPay: q.driver,
      quote: { base: q.base, night: q.night, extraKm: q.extraKm, weather: q.weather, floor: q.floor },
      prepMin: VENDOR_PREP_MIN,
      stage: 0,
      confirms: { vendor: false, driver: false, client: false, pickup: { vendor: false, driver: false }, deliver: { driver: false, client: false } },
      paid: true,
      paidUpfront: true,
      status: "pending",
      t: Date.now()
    };
    jobs.unshift(job);
    saveJobs();
    recordOrderPayment(job, due, cartFee(q.total));
    routeOrderToLive(job);
    closeSheet();
    openJobs();
    say("Delivery " + q.total + " AV€ paid upfront · all to driver · vendor must confirm.");
    var t = authToken();
    fetch("/api/space", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: t ? "Bearer " + t : "" },
      body: JSON.stringify({ row: { id: job.id, kind: "job", lat: drop.lat, lng: drop.lng, name: vendor.name, avc: q.total } })
    }).catch(function () {});
  }
  function payJob(id) {
    var job = jobs.filter(function (j) { return j.id === id; })[0];
    if (!job) return;
    say("Opening PayPal for " + job.fee + " EUR…");
    fetch("/api/paypal/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: job.fee, origin: location.origin, reference: job.id })
    }).then(function (r) { return r.json(); }).then(function (j) {
      var url = (j && (j.approve || j.url)) || (j.links && j.links.filter(function (l) { return l.rel === "approve"; })[0] && j.links.filter(function (l) { return l.rel === "approve"; })[0].href);
      if (!url) { say((j && (j.error || j.message)) || "PayPal did not return approve."); return; }
      try { localStorage.setItem("sn:pay-job", job.id); } catch (e) {}
      location.href = url;
    }).catch(function () { say("PayPal dark. Job still pending confirm."); });
  }
  function confirmJob(id, who) {
    var job = jobs.filter(function (j) { return j.id === id; })[0];
    if (!job) return;
    ensureHopConfirms(job);
    if (who === "vendor") return confirmHop(id, "pickup", "vendor");
    if (who === "driver") {
      if (!(job.confirms.pickup.vendor && job.confirms.pickup.driver)) return confirmHop(id, "pickup", "driver");
      return confirmHop(id, "deliver", "driver");
    }
    if (who === "client") return confirmHop(id, "deliver", "client");
  }
  function advanceStage(id) {
    var job = jobs.filter(function (j) { return j.id === id; })[0];
    if (!job) return;
    ensureHopConfirms(job);
    var ok = job.confirms.pickup.vendor && job.confirms.pickup.driver && job.confirms.deliver.driver && job.confirms.deliver.client;
    if (!ok) {
      say("Both hops need dual confirm first.");
      return;
    }
    job.stage = Math.min(STAGES.length - 1, job.stage + 1);
    saveJobs();
    openJobs();
    say(STAGES[job.stage] + " · " + ((job.vendor && job.vendor.name) || "job"));
  }
  function materialize(need) {
    var row = $("sn-filters");
    if (!row) return;
    if (need) row.classList.add("mat");
    else row.classList.remove("mat");
    layoutChrome();
  }
  function needFilter() {
    var inp = $("in") || $("q");
    if (inp && inp.value.trim()) return true;
    var tasks = $("sn-tasks"), sheet = $("sn-sheet");
    if (tasks && tasks.classList.contains("on")) return true;
    if (sheet && sheet.classList.contains("on")) return true;
    return false;
  }
  function openJobs() {
    materialize(true);
    var sh = $("sn-tasks"); if (!sh) return;
    var card = sh.querySelector(".card");
    var list = $("sn-tasks-list");
    if (card) {
      var bar = card.querySelector(".sheet-bar");
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "sheet-bar";
        bar.innerHTML = '<b class="sheet-ttl">JOBS</b><button type="button" class="sheet-x" data-act="hide">HIDE</button>';
        if (list && list.parentNode === card) card.insertBefore(bar, list);
        else card.insertBefore(bar, card.firstChild);
      }
    }
    if (list) {
      if (!jobs.length) list.innerHTML = '<p class="note">One map for vendors, clients, drivers — peer talk. No separate apps. Hunt a pin, then SEND.</p>';
      else list.innerHTML = jobs.map(function (j) {
        ensureHopConfirms(j);
        var ok = j.confirms.pickup.vendor && j.confirms.pickup.driver && j.confirms.deliver.driver && j.confirms.deliver.client;
        var stages = STAGES.map(function (s, i) { return "<b class=\"" + (i <= j.stage && ok ? "on" : "") + "\">" + s + "</b>"; }).join("");
        return '<div class="pill" style="display:block">' +
          "<b>" + String(j.vendor && j.vendor.name || "job").replace(/</g, "") + "</b>" +
          "<span>" + (ok ? "VERIFIED" : "PENDING") + " · " + j.fee + " AV€ · " + (j.km || 0).toFixed(1) + " km</span>" +
          '<div class="stage">' + stages + "</div>" +
          (j.route && j.route.needsVendorConfirm && !j.route.vendorConfirmed
            ? '<button type="button" class="sheet-go primary" data-act="vendor-confirm-order" data-id="' + j.id + '">VENDOR RECEIVE · CONFIRM</button>'
            : "") +
          hopHtml(j) +
          (ok ? '<button type="button" class="sheet-go" data-act="next" data-id="' + j.id + '">NEXT STAGE</button>' : "") +
          (ok && !j.paid ? '<button type="button" class="sheet-go primary" data-act="pay" data-id="' + j.id + '">PAYPAL ' + j.fee + " €</button>" : "") +
          "</div>";
      }).join("");
    }
    sh.classList.add("on");
    paintDrawerContent();
  }
  function closeJobs() { var sh = $("sn-tasks"); if (sh) sh.classList.remove("on"); materialize(needFilter()); paintDrawerContent(); }
  function openFind() {
    materialize(true);
    var inp = $("in") || $("q");
    if (inp) { inp.focus(); say("Name a place or a shop. Ordinary language."); }
  }
  function openNode() {
    materialize(true);
    say(signed() ? "NODE · replica idle. Go live from Power after Terms." : "NODE · login required to go live.");
  }
  function openPower() { /* power is hold-to-toggle offers. no menu. */ }
  function closePower() { var sh = $("sn-power-sheet"); if (sh) sh.classList.remove("on"); }
  var hist=[], drawerAI=false, aiStatus="", aiPending=false, assistantActions=[], assistantAccount="";
  function resetAssistantAccount() {
    var account=checkoutAccount() || "guest";
    if (assistantAccount===account) return;
    if ($("sn-developers")) resetMapDrawer();
    assistantAccount=account;hist=[];assistantActions=[];
  }
  function speakIfVoice(text, fromVoice) {
    if (!fromVoice || !window.speechSynthesis) return;
    var volume=Math.max(0,Math.min(100,Number(sound.helper)||0))*Math.max(0,Math.min(100,Number(sound.master)||0))/10000;
    if (!volume) return;
    try {
      speechSynthesis.cancel();
      var utterance=new SpeechSynthesisUtterance(String(text || "").slice(0,420));
      utterance.lang=/[\u0370-\u03ff]/.test(text) ? "el-GR" : "en-GB";
      utterance.voice=speechSynthesis.getVoices().find(voice=>voice.localService && voice.lang.toLowerCase().startsWith(utterance.lang.slice(0,2).toLowerCase())) || null;
      utterance.volume=volume;
      speechSynthesis.speak(utterance);
    } catch {}
  }
  function showAI(status) {
    resetAssistantAccount();
    if (!drawerAI) resetMapDrawer();
    drawerAI=true;
    $("logo").setAttribute("aria-expanded","false");
    setDrawerHeight(Math.max(drawerH,Math.round(innerHeight*.42)));
    updateAIStatus(status);
  }
  function updateAIStatus(status) {
    aiStatus=status;
    paintDrawerContent();
    $("sn-ai-live").textContent=status;
    if (drawerAI) $("sheet").scrollTop=$("sheet").scrollHeight;
  }
  function assistantMemory() {
    return recoveryRead("assistant-use",checkoutAccount() || "guest") || {};
  }
  function learnAssistantUse(intent) {
    var account=checkoutAccount() || "guest";
    recoveryWrite("assistant-use",account,SpaceNetAssistant.record(assistantMemory(),intent));
  }
  function assistantButtons() {
    return '<div class="radar-controls">'+(assistantActions.length ? assistantActions.map(([action,label])=>
      '<button class="sheet-go" type="button" data-act="'+action+'">'+escHtml(label)+'</button>').join("") :
      SpaceNetAssistant.suggest(assistantMemory()).map(label=>'<button class="sheet-go" type="button" data-act="assistant-prompt" data-prompt="'+
        escHtml(label)+'">'+escHtml(label)+'</button>').join(""))+'</div>';
  }
  async function assistantAnswer(intent,shop,account) {
    var name=shop?.name;
    if (intent==="history") return [SpaceNetAssistant.summary(assistantMemory()),[]];
    if (intent==="build") return ["SpaceNet is running build "+VER+".", [["assistant-home","Open version and update"]]];
    if (intent==="map") {
      var area=currentTaskArea();
      return ["You’re viewing "+area.title+(name?". The last selected listing is "+name+".":"."),
        [["assistant-gps","Open GPS"]]];
    }
    if (intent==="bookings") {
      if (shop?.mapSpacePlan?.spaces?.length) {
        return [name+" has "+shop.mapSpacePlan.spaces.length+" mapped spaces. Choose your times to check live availability.",
          [["map-space-book","Check map-space availability"]]];
      }
      return [name && canManageStorefront(shop) ? "You can draw a boundary and add individual spaces or fit a layout for "+name+"." :
        "Select a vendor on the map. A listing with a saved layout shows a Book a mapped space action.",
        name && canManageStorefront(shop)?[["map-space-editor","Draw bookable spaces"]]:[]];
    }
    if (!account) return ["Sign in to see your tasks, wallet, and swarm rewards.", [["home-account","Sign in"]]];
    if (intent==="wallet") {
      await refreshWalletBalance();
      var balance=walletValue(account);
      return [Number.isFinite(balance) ? "Your wallet balance is "+walletMoney(balance)+" AV euros. The Wallet also has your charges and invoices." :
        "Your wallet balance is temporarily unavailable. Open Wallet to check your charges and invoices.", [["assistant-wallet","Open Wallet"]]];
    }
    if (intent==="fleet") {
      var rewards=await commerceRequest("earnings");
      if (!rewards?.ok) return ["Verified swarm rewards are temporarily unavailable.", [["home-resources","Open Device resources"]]];
      var total=(rewards.points || []).reduce((value,point)=>value+Number(point.earned || 0),0);
      return [total.toFixed(2)+" AV euros in settled swarm rewards over the last 30 days.", [["home-resources","Open Device resources"]]];
    }
    var order=relevantActiveOrder();
    if (intent==="next" && order) return [order.vendor.name+". "+trackingText(order)+". Open the order for its route and next step.",
      [["assistant-order","Open current order"],["assistant-radar","Open Radar tasks"]]];
    var radar=await commerceRequest("radar");
    if (!radar?.ok) return ["Task statistics are temporarily unavailable.", [["assistant-radar","Open Radar tasks"]]];
    var counts=radar.counts || {}, drivers=radar.drivers || {}, attention=radar.attention?.[0];
    return [(radar.network?"SpaceNet has ":"You have ")+(radar.outstanding || 0)+" open tasks. "+
      (counts.completed || 0)+" completed, "+(counts.delayed || 0)+" delayed, and "+(drivers.online || 0)+" drivers online in this view."+
      (intent==="next" && attention?" The first task to review is "+attention.name+".":""), [["assistant-radar","Open Radar tasks"]]];
  }
  async function csiAnswer(command,shop,account) {
    const {kind,phrase,intent,question,ref,message}=command;
    if (kind==="help") {
      const staff=window.SNAuth?.user()?.creator || window.SNAuth?.user()?.roles?.some(r=>["owner","admin","super_admin"].includes(r));
      return ["Astranov CSI · Ask “CSI what needs attention?” or “CSI wallet”."+
        (staff?" Use “CSI fix …” or “CSI change …” for a private coding request, “CSI status” for replies and “CSI cancel 1234abcd” to withdraw a queued request. Leave out passwords, keys and personal information.":"")+
        (isRoleOwner()?" Teach a public phrase with “CSI teach tasks | show my stops”. Remove it with “CSI forget show my stops”.":""),[]];
    }
    if (kind==="ask") {
      const learned=account?await commerceRequest("csi_examples"):null;
      if (account!==checkoutAccount()) return ["Account changed.",[]];
      const skill=SpaceNetAssistant.classify(question,learned?.examples);
      if (!skill) return ["I couldn’t match that to a SpaceNet tool. Try “CSI help”.",[]];
      learnAssistantUse(skill);
      return assistantAnswer(skill,shop,account);
    }
    if (!account) return ["Sign in to use private CSI commands.",[["home-account","Sign in"]]];
    if (kind==="cancel" && !ref) return ["Enter CSI cancel followed by the request number.",[]];
    if (message && (message.length>1800 || message.length<5)) return ["Use 5 to 1,800 characters for a change request.",[]];
    if (phrase && (phrase.length<4 || phrase.length>100)) return ["Use 4 to 100 characters for a shared example.",[]];
    const payload=kind==="send"?{id:crypto.randomUUID(),message}:phrase?{phrase,intent}:{ref};
    const result=await commerceRequest("csi_"+kind,payload);
    if (!result?.ok) return [({access_denied:"Only authorized SpaceNet staff can use this command. Teaching is owner-only.",
      sensitive:"Leave out personal details, keys and credentials.",not_queued:"That request is no longer queued. Check CSI status.",rate_limit:"Request limit reached. Try again in an hour."})[result?.error] ||
      "I couldn’t confirm the request. Check CSI status before retrying.",[]];
    if (kind==="learn") return ["Shared phrase saved for "+intent+".",[]];
    if (kind==="forget") return ["Removed that shared phrase.",[]];
    if (kind==="send") return ["Private coding request #"+result.ticket.slice(0,8)+" saved. Use CSI status to check progress.",[]];
    if (kind==="cancel") return ["Queued request #"+ref+" cancelled.",[]];
    return [result.items.map(x=>"#"+x.ref+" · "+x.state+" · "+spaceNetDateTime(x.changed)+"\n"+x.instruction+
      (x.result?"\n"+x.result:"")).join("\n\n") || "No matching coding requests.",[]];
  }
  async function talk(raw,fromVoice) {
    var question=String(raw || "").trim();
    if (!question || supportCommand(question,fromVoice)) return;
    var shop=vendor, account=checkoutAccount(), csi=SpaceNetAssistant.command(question), layout=!csi && SpaceNetMapSpaces.command(question);
    if (layout && mapSpaceView?.root.id==="sn-map-space-editor") {
      speakIfVoice(mapLayoutCommand(mapSpaceView,question),fromVoice);
      return;
    }
    if (layout && shop && canManageStorefront(shop)) {
      speakIfVoice("Opening the layout editor for "+shop.name+". Check the boundary and dimensions before saving.",fromVoice);
      await openMapSpaceEditor(shop,question);
      return;
    }
    if (aiPending) return;
    resetAssistantAccount();
    assistantActions=[];
    hist=hist.slice(-22);
    hist.push({role:"user",content:question});
    showAI("Checking SpaceNet…");
    aiPending=true;
    var intent=layout? "bookings":SpaceNetAssistant.intent(question);
    var [answer,actions]=["I can answer questions about SpaceNet tasks, the map, your wallet, swarm rewards, and booking spaces. Try “what needs attention?” or “CSI help”.",[]];
    try {
      if (csi) [answer,actions]=await csiAnswer(csi,shop,account);
      else if (intent) {
        learnAssistantUse(intent);
        [answer,actions]=await assistantAnswer(intent,shop,account);
      }
    } catch {
      answer="That information is temporarily unavailable. Try again or open its panel directly.";
    } finally {aiPending=false;}
    if (!drawerAI || account!==checkoutAccount()) return;
    assistantActions=actions;
    hist.push({role:"assistant",content:answer});
    updateAIStatus("");
    $("sn-ai-live").textContent=answer;
    speakIfVoice(answer,fromVoice);
  }

  var displayClockFormatters=new Map();
  function spaceNetDateTime(value,zone,timeOnly=false) {
    if (value==null || value==="") return "";
    var date=value instanceof Date?value:new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    zone ||= Intl.DateTimeFormat().resolvedOptions().timeZone;
    var formatter=displayClockFormatters.get(zone);
    if (!formatter) {
      formatter=new Intl.DateTimeFormat("en-GB",{calendar:"gregory",numberingSystem:"latn",timeZone:zone,
        day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
      displayClockFormatters.set(zone,formatter);
    }
    var parts=Object.fromEntries(formatter.formatToParts(date).map(({type,value})=>[type,value]));
    var clock=[parts.hour,parts.minute,parts.second].join(":");
    return timeOnly?clock:[parts.day,parts.month,parts.year.padStart(4,"0")].join("/")+" "+clock;
  }
  function spaceNetCalendarDate(value) {
    var parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    return parts?[parts[3],parts[2],parts[1]].join("/"):"";
  }
  function spaceNetOpeningHours(value) {
    return String(value || "").replace(/\b(?:[01]\d|2[0-4]):[0-5]\d\b(?!:)/g,clock=>clock+":00");
  }
  function paintNavigationClock() {
    var local=$("sn-local-time"), utc=$("sn-utc-time");
    if (!local || !utc) return;
    var now=new Date(), zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    var offset=-now.getTimezoneOffset(), digits=n=>String(n).padStart(2,"0");
    var label=(offset<0?"-":"+")+digits(Math.floor(Math.abs(offset)/60))+":"+digits(Math.abs(offset)%60);
    local.textContent=spaceNetDateTime(now,zone);
    utc.textContent=spaceNetDateTime(now,"UTC");
    local.dateTime=utc.dateTime=now.toISOString();
    $("sn-local-zone").textContent=(zone || "Device time")+" (UTC"+label+")";
  }
  var resourceFrames = 0;
  function closeResourceMonitor() {
    $("sn-resource-dialog").hidden=true;
    $("sn-resources").setAttribute("aria-expanded","false");
  }
  async function commerceRequest(action, details={}) {
    var account=checkoutAccount(), token=authToken();
    var headers={"Content-Type":"application/json"};
    if (token) headers.Authorization="Bearer "+token;
    var read=action==="get" || action==="map_get";
    var result=await fetchJson(read ? "/api/commerce?vendor="+encodeURIComponent(details.vendor)+(action==="map_get"?"&map=1":"") : "/api/commerce",{
      method:read ? "GET" : "POST",headers,cache:"no-store",
      body:read ? undefined : JSON.stringify({action,...details}),signal:AbortSignal.timeout(10500)
    });
    return account===checkoutAccount() ? result : null;
  }
  var fleetEarningsRequest=0;
  async function loadFleetEarnings() {
    var status=$("sn-fleet-earnings-status"), chart=$("sn-fleet-earnings-chart");
    var account=checkoutAccount(), request=++fleetEarningsRequest;
    chart.replaceChildren();
    status.textContent=account?"Loading verified rewards…":"Sign in to see rewards.";
    if (!account) return;
    var result=await commerceRequest("earnings");
    if (request!==fleetEarningsRequest || account!==checkoutAccount() || $("sn-resource-dialog").hidden) return;
    if (!result?.ok || !Array.isArray(result.points)) {status.textContent="Reward history is unavailable.";return;}
    var values=result.points.map(point=>Number(point.earned)||0);
    if (!values.length) {status.textContent="No settled rewards in the last 30 days.";return;}
    var max=Math.max(...values)||1, total=values.reduce((sum,value)=>sum+value,0);
    status.textContent=total>0 ? total.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})+" AV€ credited" :
      "No settled rewards in the last 30 days.";
    chart.innerHTML='<svg viewBox="0 0 300 94" role="img" aria-label="Daily settled swarm rewards"><title>Daily settled swarm rewards</title>'+
      values.map((value,i)=>{
        var height=82*value/max;
        return '<rect x="'+(10*i+1)+'" y="'+(84-height)+'" width="8" height="'+Math.max(1,height)+'" fill="'+(value?"#62c9ff":"#294b64")+
          '"><title>'+escHtml(spaceNetCalendarDate(result.points[i].date)+" · "+value.toFixed(2)+" AV€")+'</title></rect>';
      }).join("")+'</svg>';
  }
  function openFleetConnection() {
    var url=new URL("/",location.origin);url.searchParams.set("fleet","1");
    showDrawerPlacement("Connect another device",
      '<ol><li>Open this link on the other phone or computer.</li><li>Sign in with the same SpaceNet account.</li>'+
      '<li>Open Device resources on that device, set its budgets, then enable sharing. Keep SpaceNet open while it contributes.</li></ol>'+
      '<label>Connection link<input id="sn-fleet-link" class="field" readonly value="'+escHtml(url.href)+'"></label>'+
      '<button class="sheet-go primary" id="sn-fleet-copy" type="button">Copy link</button> '+
      '<button class="sheet-go" type="button" data-act="home-install">Manage connected devices</button>'+
      '<p class="note" role="status" id="sn-fleet-copy-status"></p>',true);
    $("sn-fleet-copy").onclick=async function () {
      try {await navigator.clipboard.writeText(url.href);if ($("sn-fleet-copy-status")) $("sn-fleet-copy-status").textContent="Link copied.";}
      catch {$("sn-fleet-link")?.select();}
    };
  }
  function bindResourceFleet() {
    var root=$("sn-resource-fleet"), names=resourceNames;
    var resources=Object.keys(names), device=resourceDeviceId(), account="";
    var initial=()=>({limits:Object.fromEntries(resources.map(key=>[key,30])),linked:false});
    var state={device:initial(),fleet:initial()}, available=false, queue=Promise.resolve(), queued=0;
    var pending={device:0,fleet:0}, editing={device:false,fleet:false};
    var sections=[["device","This device"],["fleet","Mining fleet"]];
    root.innerHTML=sections.map(([scope,label])=>'<fieldset id="sn-budget-'+scope+'"><legend>'+label+'</legend>'+
      resources.map(key=>'<label class="resource-budget"><span>'+names[key]+'</span><input type="range" min="0" max="100" value="30" data-limit="'+key+'" aria-label="'+label+' '+names[key]+'"><output>30%</output></label>').join("")+
      '<button class="sheet-go resource-lock" type="button" data-lock="'+scope+'" aria-pressed="false">Lock sliders together</button>'+
      (scope==="device" ? '<label><input id="sn-resource-opt-in" type="checkbox"> Make this device available for mining</label><p id="sn-resource-effective" class="note"></p>' :
      '<p id="sn-fleet-status" class="note" role="status"></p><ul id="sn-fleet-devices" class="resource-devices"></ul>')+'</fieldset>').join("")+
      '<p id="sn-resource-meter" class="note" role="status"></p>';
    var optIn=$("sn-resource-opt-in");
    function paintLimits(scope) {
      var group=$("sn-budget-"+scope);
      group.querySelectorAll("[data-limit]").forEach(input=>{
        var value=state[scope].limits[input.dataset.limit];
        if(Number(input.value)!==value) input.value=value;
        input.nextElementSibling.textContent=value+"%";
      });
      group.querySelector("[data-lock]").setAttribute("aria-pressed",String(state[scope].linked));
    }
    function render(data) {
      $("sn-budget-fleet").disabled=!account;
      optIn.disabled=!account;
      if (!account) {
        $("sn-fleet-status").textContent="Sign in to see devices on this account.";
        $("sn-fleet-devices").replaceChildren();
        $("sn-resource-effective").textContent="";
      } else if (!data?.ok) {
        $("sn-fleet-status").textContent="Fleet connection unavailable.";
      } else {
        for (var [scope] of sections) if (!pending[scope] && !editing[scope]) { state[scope]=data[scope]; paintLimits(scope); }
        if (!pending.device) { available=!!data.device.available; optIn.checked=available; }
        $("sn-resource-effective").textContent=data.fleetManaged && available
          ? "Fleet limits apply while this device is available." : "";
        var devices=data.devices || [];
        $("sn-fleet-status").textContent=devices.filter(row=>row.online).length+" online · "+
          devices.filter(row=>row.online && row.available).length+" available for mining";
        $("sn-fleet-devices").innerHTML=devices.map(row=>'<li><b>'+escHtml(row.label)+' · '+escHtml(row.device.slice(0,6))+'</b> · '+
          (row.online ? (row.background?"Background":"Online")+(row.available?" · Available for mining":" · Sharing off") :
          "Last seen "+escHtml(spaceNetDateTime(row.last_seen)))+'</li>').join("");
      }
      var meter=data?.metering;
      var amount=value=>Number(value).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})+" AV€";
      $("sn-resource-meter").textContent=!account ? "" : !meter ? "Awaiting verified contribution and usage data." :
        "Verified contribution "+amount(meter.contributed)+" · usage "+amount(meter.consumed)+
        " · reward "+amount(meter.reward)+" · amount due "+amount(meter.due)+
        (meter.settled_at ? " · Wallet updated" : Number(meter.due)>0 ? " · Wallet settlement pending" : "")+
        (Number(meter.due)>0 ? ". Increase your fleet contribution to cover usage." : "");
    }
    function send(action) {
      var owner=account;
      if (!owner) { render(); return; }
      if (action==="heartbeat" && queued) return;
      var form=deviceFormFactor();
      var details={device,label:form[0].toUpperCase()+form.slice(1),form_factor:form,installed:runningInstalled(),background:document.hidden};
      if(action!=="heartbeat"){pending[action]++;details={...details,...state[action],available};}
      queued++;
      queue=queue.then(async function(){
        var data=owner===checkoutAccount() && await fetchJson("/api/resource-fleet",{method:"POST",
          headers:{"Content-Type":"application/json",Authorization:"Bearer "+authToken()},
          body:JSON.stringify({action,details}),signal:AbortSignal.timeout(10000)});
        if(action!=="heartbeat") pending[action]--;
        if(owner===checkoutAccount() && owner===account) render(data);
      }).finally(()=>{queued--;}).catch(()=>{});
    }
    root.addEventListener("input",function(e){
      var key=e.target.dataset.limit;
      if (!key) return;
      var scope=e.target.closest("fieldset").id.slice("sn-budget-".length), value=Number(e.target.value);
      editing[scope]=true;
      state[scope]={...state[scope],limits:state[scope].linked ? Object.fromEntries(resources.map(name=>[name,value])) :
        {...state[scope].limits,[key]:value}};
      paintLimits(scope);
    });
    root.addEventListener("change",function(e){
      if(e.target===optIn){available=optIn.checked;send("device");}
      if(e.target.dataset.limit){
        var scope=e.target.closest("fieldset").id.slice("sn-budget-".length);
        editing[scope]=false;send(scope);
      }
    });
    root.addEventListener("click",function(e){
      var scope=e.target.dataset.lock;
      if (!scope) return;
      state[scope]={...state[scope],linked:!state[scope].linked};
      paintLimits(scope);send(scope);
    });
    function heartbeat() {
      var owner=checkoutAccount();
      if(owner!==account){
        account=owner;
        for(var [scope] of sections){editing[scope]=false;state[scope]=initial();paintLimits(scope);}
        available=false;optIn.checked=false;
        $("sn-fleet-devices").replaceChildren();
      }
      if (account) send("heartbeat");
      else render();
    }
    heartbeat();
    setInterval(heartbeat,30000);
    window.addEventListener("spacenet:signed-in",heartbeat);
    window.addEventListener("spacenet:signed-out",heartbeat);
    document.addEventListener("visibilitychange",heartbeat);
    return heartbeat;
  }
  function bindMonitor() {
    var button = $("sn-resources"), dialog = $("sn-resource-dialog");
    if (!button || !dialog) return;
    var refreshFleet=bindResourceFleet();
    var battery = null, blockedMs = 0, observer = null;
    var probeAt = 0, responseMs = null, probeFailed = false, probing = false;
    if (navigator.getBattery) {
      Promise.resolve().then(function () { return navigator.getBattery(); })
        .then(function (value) { battery = value; }).catch(function () {});
    }
    if (window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes("longtask")) {
      try {
        observer = new PerformanceObserver(function (list) {
          list.getEntries().forEach(function (entry) { blockedMs += entry.duration; });
        });
        observer.observe({ type: "longtask" });
      } catch (e) { observer = null; }
    }
    var metrics = [
      {name:"Battery",color:"#70e5ff"}, {name:"RAM",color:"#57aaff"},
      {name:"CPU",color:"#a1aaff"}, {name:"Network",color:"#a5eaff"},
      {name:"CPU temperature",color:"#888fff"}, {name:"Battery temperature",color:"#7fdfc4"}
    ];
    var metricAlerts=[], fileHandle=null, readingFile=false, hardware=null;
    var connect=$("sn-connect-monitor"), source=$("sn-monitor-source");
    connect.disabled=!window.showOpenFilePicker;
    if(connect.disabled) source.textContent="Live file access requires a desktop browser with a file picker such as Chrome or Edge.";
    connect.onclick=async function(){
      if(fileHandle){fileHandle=null;hardware=null;history=[];connect.textContent="Connect readings file";source.textContent="Browser readings";sample();return;}
      try {
        var handles=await window.showOpenFilePicker({types:[{description:"Astranov resource readings",accept:{"application/json":[".json"]}}]});
        fileHandle=handles[0];history=[];connect.textContent="Disconnect hardware readings";await readHardware();sample();
      } catch(error){if(error.name!=="AbortError")source.textContent="Could not open the readings file.";}
    };
    async function readHardware(){
      var handle=fileHandle;
      if(!handle || readingFile || document.hidden)return;
      readingFile=true;
      try {
        var file=await handle.getFile();
        if(file.size>8192) throw Error();
        var data=JSON.parse(await file.text());
        if(data.format!=="astranov-resources-v1" || !Number.isFinite(data.timestamp) || Math.abs(Date.now()-data.timestamp*1000)>10000) throw Error();
        if(handle===fileHandle){hardware=data;source.textContent="Live readings from this computer";}
      } catch {
        if(handle===fileHandle){hardware=null;source.textContent="Hardware readings stopped. Check the helper and reconnect its file.";}
      } finally {readingFile=false;}
    }
    async function probeNetwork() {
      if (probing || !navigator.onLine || document.hidden) return;
      probing = true;
      probeAt = performance.now();
      var controller = new AbortController();
      var timeout = setTimeout(function () { controller.abort(); }, 4502);
      try {
        var response = await fetch("/api/version?probe=" + Date.now(), { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Version endpoint unavailable");
        await response.json();
        responseMs = Math.round(performance.now() - probeAt);
        probeFailed = false;
      } catch (e) {
        responseMs = null;
        probeFailed = true;
      } finally {
        clearTimeout(timeout);
        probing = false;
      }
    }
    var history = [], values = [], alerts = [], lastSample = performance.now();
    function draw(canvas, overview) {
      var w = canvas.clientWidth || 300;
      var h = overview ? canvas.clientHeight : 210;
      var scale = window.devicePixelRatio || 1;
      {
        if (canvas.width !== Math.round(w * scale)) canvas.width = Math.round(w * scale);
        if (canvas.height !== Math.round(h * scale)) canvas.height = Math.round(h * scale);
      }
      var graph = canvas.getContext("2d");
      graph.setTransform(scale, 0, 0, scale, 0, 0);
      graph.clearRect(0, 0, w, h);
      if (!overview) {
        graph.strokeStyle = "rgba(126,233,255,.2)";
        graph.lineWidth = 1;
        for (var line = 1; line < metrics.length; line++) {
          graph.beginPath(); graph.moveTo(0, h * line / metrics.length); graph.lineTo(w, h * line / metrics.length); graph.stroke();
        }
      }
      (overview ? metrics.slice(0,4) : metrics).forEach(function(metric,i,list){
        var lane=h/list.length, left=overview?0:133;
        if(!overview){
          graph.font="bold 14px system-ui";
          graph.fillStyle=metricAlerts[i]?"#ff526e":metric.color;
          graph.fillText(metric.name,5,lane*(i+.5)+5);
        }
        graph.lineWidth=overview?1.5:2;
        var previous=null;
        history.forEach(function(sample,j){
          var value=sample.lines[i];
          if(!Number.isFinite(value)){previous=null;return;}
          var x=left+2+(w-left-4)*j/Math.max(1,history.length-1);
          var height=lane;
          var pad=overview?1:3;
          var y=i*lane+height-pad-(height-2*pad)*Math.min(1,Math.max(0,value));
          graph.strokeStyle=sample.high[i]?"#ff526e":metric.color;
          graph.beginPath();graph.moveTo(previous?.x ?? x-1,previous?.y ?? y);graph.lineTo(x,y);graph.stroke();
          previous={x,y};
        });
      });
    }
    function renderDetails() {
      draw($("sn-resource-chart"), false);
      $("sn-resource-readings").innerHTML = metrics.map(function (metric, i) {
        var lastAlert=history.slice().reverse().find(point=>point.high[i]);
        return '<dt><i style="background:' + (metricAlerts[i]?"#ff526e":metric.color) + '"></i>' + metric.name + '</dt><dd>' +
          escHtml(values[i] || "Unavailable") + (metricAlerts[i]?' · Alert':'') + (lastAlert && !metricAlerts[i]?' · Recent alert: '+escHtml(lastAlert.values[i]):'') + '</dd>';
      }).join("");
    }
    function sample() {
      var now = performance.now(), elapsed = now - lastSample;
      lastSample = now;
      var heap = performance.memory;
      var ram = heap && heap.jsHeapSizeLimit > 0 ? heap.usedJSHeapSize / heap.jsHeapSizeLimit : null;
      var cpu = observer && elapsed > 0 ? Math.min(1, blockedMs / elapsed) : null;
      var frames = elapsed >= 500 ? Math.round(resourceFrames * 1000 / elapsed) : null;
      var connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      var downlink = connection && Number.isFinite(connection.downlink) ? connection.downlink : null;
      var level = battery && Number.isFinite(battery.level) ? battery.level : null;
      var offline = !navigator.onLine;
      var memory = [];
      var performanceReadings = [];
      var network = [];
      blockedMs = 0;
      resourceFrames = 0;
      if (document.hidden) return;
      if (!fileHandle && now - probeAt >= 15000) probeNetwork();
      if (Number.isFinite(navigator.deviceMemory)) memory.push("Approx. " + navigator.deviceMemory + " GB device RAM");
      if (ram != null) memory.push(Math.round(ram * 100) + "% of JS heap limit");
      if (Number.isFinite(navigator.hardwareConcurrency)) performanceReadings.push(navigator.hardwareConcurrency + " logical cores visible");
      if (frames != null) performanceReadings.push(frames + " app FPS");
      if (cpu != null) performanceReadings.push(Math.round(cpu * 100) + "% page long-task time");
      if (downlink != null) network.push(downlink + " Mbps estimate");
      if (responseMs != null) network.push(responseMs + " ms SpaceNet response");
      else if (probeFailed) network.push("SpaceNet response unavailable");
      values = [
        level == null ? "Unavailable in this browser" : Math.round(level * 100) + "%" + (battery.charging ? " · charging" : ""),
        memory.join(" · ") || "Unavailable in this browser",
        performanceReadings.join(" · ") || "Unavailable in this browser",
        offline ? "Offline" : network.join(" · ") || "Online",
        "Unavailable in this browser", "Unavailable in this browser"
      ];
      alerts = [];
      if (level != null && level <= .15 && !battery.charging) alerts.push("Low battery");
      if (ram != null && ram >= .9) alerts.push("JS heap near limit");
      if (cpu != null && cpu >= .8) alerts.push("Main thread busy");
      if (offline) alerts.push("Network offline");
      var appPressure = cpu != null ? cpu : frames == null ? null : Math.max(0, 1 - frames / 60);
      var networkPressure = offline ? 1 : responseMs == null ? null : Math.min(1, responseMs / 1000);
      var lines=[level,ram,appPressure,networkPressure,null];
      metricAlerts=[level!=null && level<=.15 && !battery.charging,ram>=.9,cpu>=.8,offline || probeFailed || responseMs>=1000,false];
      if(fileHandle) {
        var d=hardware || {};
        function pct(n){return Number.isFinite(n)?n/100:null;}
        lines=[pct(d.battery),pct(d.ram),pct(d.cpu),pct(d.network_percent),Number.isFinite(d.cpu_temperature)?d.cpu_temperature/100:null,Number.isFinite(d.battery_temperature)?d.battery_temperature/100:null];
        values=[d.battery,d.ram,d.cpu].map(n=>Number.isFinite(n)?n.toFixed(1)+"%":"Sensor unavailable");
        values.push(Number.isFinite(d.mbps)?d.mbps.toFixed(2)+" Mbps"+(Number.isFinite(d.network_percent)?" · "+d.network_percent.toFixed(1)+"% link load":" · link capacity unavailable"):"Interface unavailable");
        for(var temp of [d.cpu_temperature,d.battery_temperature]) values.push(Number.isFinite(temp)?temp.toFixed(1)+" °C":"Sensor unavailable");
        metricAlerts=[lines[0]!=null && lines[0]<=.15 && d.charging===false,lines[1]>=.9,lines[2]>=.8,lines[3]>=.9,Number.isFinite(d.cpu_temperature) && d.cpu_temperature>=(d.temperature_limit || 85),Number.isFinite(d.battery_temperature) && d.battery_temperature>=(d.battery_temperature_limit || 50)];
      }
      alerts=metrics.filter((m,i)=>metricAlerts[i]).map(m=>m.name);
      history.push({lines:lines,high:metricAlerts.slice(),values:values.slice()});
      if (history.length > 60) history.shift();
      var label = "Device resources" + (alerts.length ? " · " + alerts.join(", ") : "");
      button.classList.toggle("alert", alerts.length > 0);
      button.title = label;
      button.setAttribute("aria-label", label);
      draw($("sn-spark"), true);
      if (!dialog.hidden) renderDetails();
    }
    button.addEventListener("click", function () {
      if (!dialog.hidden) { resetMapDrawer(); setDrawerHeight(collapsedDrawerH()); return; }
      resetMapDrawer();
      dialog.hidden=false;
      button.setAttribute("aria-expanded","true");
      renderDetails();
      fitPendingDrawer(dialog);
      probeNetwork();
      refreshFleet();
      loadFleetEarnings();
      paintCrawlerState();
    });
    $("resource-close").onclick=function(){resetMapDrawer();setDrawerHeight(collapsedDrawerH());};
    $("sn-restart-crawlers").onclick=restartCrawlers;
    sample();
    setInterval(async function(){await readHardware();sample();}, 1000);
    window.addEventListener("online", sample);
    window.addEventListener("offline", sample);
    window.addEventListener("spacenet:signed-in",()=>{if (!dialog.hidden) loadFleetEarnings();});
    window.addEventListener("spacenet:signed-out",()=>{if (!dialog.hidden) loadFleetEarnings();});
    if (new URLSearchParams(location.search).get("fleet")==="1") button.click();
  }
  var visualViewportTop=0, visualViewportBottom=0, viewportLayoutKey="";
  function visibleHeight() { return window.visualViewport?.height || window.innerHeight; }
  function resizeMapViewport() {
    var top=Math.max(0,Math.round(window.visualViewport?.offsetTop || 0));
    var bottom=Math.max(0,Math.round(innerHeight-visibleHeight()-top));
    var key=[innerWidth,innerHeight,top,bottom].join(":");
    if (key===viewportLayoutKey) return;
    viewportLayoutKey=key;
    visualViewportTop=top;
    visualViewportBottom=bottom;
    var root=document.documentElement;
    root.style.setProperty("--viewport-top",top+"px");
    root.style.setProperty("--viewport-bottom",bottom+"px");
    var wasCollapsed=drawerH<=collapsedDrawerH()+8;
    drawerMinH=Math.ceil(parseFloat(getComputedStyle($("drawer")).minHeight)) || 75;
    measureDrawerNotice();
    setDrawerHeight(wasCollapsed?collapsedDrawerH():drawerH);
    if (regionLevel && regionMap) regionMap.invalidateSize({animate:false,pan:false});
  }
  function layoutChrome() {
    var W=window.innerWidth, H=window.innerHeight-visualViewportBottom, pad=10;
    var gps=$("gps"), lift=drawerH;
    var money = $("sn-money");
    var powerBtn = $("sn-power"), soundBtn = $("sn-sound"), supportBtn = $("sn-support"), burgerBtn = $("sn-burger");
    var rowGap = 8;
    if (powerBtn && burgerBtn) {
      var brr = burgerBtn.getBoundingClientRect();
      if (brr && brr.bottom) {
        powerBtn.style.setProperty("left", Math.round(brr.left) + "px", "important");
        powerBtn.style.setProperty("right", "auto", "important");
        powerBtn.style.setProperty("top", Math.round(brr.bottom + rowGap) + "px", "important");
        powerBtn.style.setProperty("bottom", "auto", "important");
        if (soundBtn) {
          soundBtn.style.left = Math.round(brr.left) + "px";
          soundBtn.style.top = Math.round(brr.bottom + 2 * rowGap + powerBtn.offsetHeight) + "px";
        }
      }
    }
    if (supportBtn && money) {
      var mrr = money.getBoundingClientRect();
      if (mrr && mrr.bottom) {
        supportBtn.style.setProperty("right", Math.round(window.innerWidth - mrr.right) + "px", "important");
        supportBtn.style.setProperty("left", "auto", "important");
        supportBtn.style.setProperty("top", Math.round(mrr.bottom + rowGap) + "px", "important");
        supportBtn.style.setProperty("bottom", "auto", "important");
      }
    }
    var upperControls = Math.max(powerBtn ? powerBtn.getBoundingClientRect().bottom : 0,
      supportBtn ? supportBtn.getBoundingClientRect().bottom : 0);
    document.body.classList.toggle("drawer-covers-map-controls", H - lift < upperControls + 56);
    layoutQuickSliders();
    var skyBtn = $("sn-sky-btn");
    if (skyBtn) {
      var bw = Math.max(48, skyBtn.offsetWidth || 48);
      var bh = Math.max(64, skyBtn.offsetHeight || 64);
      var gpsR = visRect(gps);
      var x = W - bw - pad;
      var y = gpsR ? gpsR.top - bh - 10 : H - bh - pad - lift;
      y = Math.max(pad + 100, Math.min(y, H - bh - pad));
      skyBtn.style.setProperty("top", Math.round(y) + "px", "important");
      skyBtn.style.setProperty("left", Math.round(x) + "px", "important");
      skyBtn.style.setProperty("right", "auto", "important");
      skyBtn.style.setProperty("bottom", "auto", "important");
    }
    syncRadarHud();
  }
  var layoutIssue="", layoutFrame=0;
  function inspectLayout() {
    var names={ "sn-burger":"Menu","sn-resources":"Resource monitor",logo:"Home","sn-radar":"Radar","sn-money":"Wallet" };
    var controls=Object.keys(names).map(id=>({id,rect:$(id).getBoundingClientRect()})).filter(row=>row.rect.width && row.rect.height);
    var issue=controls.find(({rect})=>rect.left < -2 || rect.right>innerWidth+2);
    if (issue) return names[issue.id]+" extends beyond the display.";
    for (var [i, first] of controls.entries()) for (var second of controls.slice(i+1)) {
      var a=first.rect,b=second.rect;
      if (Math.min(a.right,b.right)-Math.max(a.left,b.left)>2 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2) {
        return names[first.id]+" overlaps "+names[second.id]+".";
      }
    }
    var graph=$("sn-spark").getBoundingClientRect(), frame=$("sn-resources").getBoundingClientRect();
    return graph.bottom>frame.bottom+2 ? "The resource graph extends past its panel." : "";
  }
  function repairLayout() {
    if (inspectLayout()) {
      var graph=$("sn-spark"), frame=$("sn-resources");
      if (graph.getBoundingClientRect().bottom>frame.getBoundingClientRect().bottom+2) {
        graph.style.removeProperty("height");
        graph.style.removeProperty("min-height");
      }
      layoutChrome();
    }
    layoutIssue=inspectLayout();
    paintSystemNotice();
  }
  function scheduleLayoutCheck() {
    if (layoutFrame) return;
    layoutFrame=requestAnimationFrame(function () {
      layoutFrame=0;
      repairLayout();
    });
  }
  async function retryDeliveryConnection(fromVoice) {
    if (!checkoutAccount()) { systemStatus(fromVoice); return; }
    nextDispatchPoll=0;
    dispatchRecoveryAt=0;
    transitionRecoveryAt=0;
    await refreshDispatch();
    systemStatus(fromVoice);
  }
  var claimAccount="",claimMatches=[],claimRevision=0;
  function paintSystemNotice() {
    var notice=$("sn-system-notice"), wasHidden=notice.hidden;
    var matches=claimAccount===checkoutAccount() && claimMatches.length;
    var label=!navigator.onLine ? "Offline. Pending work will resume after reconnecting."
      : layoutIssue ? layoutIssue+" Open System status."
      : matches && !relevantActiveOrder() && !pendingOffer ? "Review possible matches for your business." : "";
    notice.hidden=!label;
    notice.textContent=label;
    notice.dataset.act=label && matches && navigator.onLine && !layoutIssue ? "claim-matches" : "system-status";
    if (label && wasHidden && drawerH<=120 && !pickingDestination) fitPendingDrawer();
  }
  async function findClaimMatches(force) {
    var account=checkoutAccount(), token=authToken();
    if (!account || !token || (!force && claimAccount===account)) return;
    var revision=++claimRevision;
    claimAccount=account;
    claimMatches=[];
    var data=await fetchJson("/api/vendor-claims",{cache:"no-store",headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(7000)});
    if (account!==checkoutAccount() || claimAccount!==account || revision!==claimRevision) return;
    if (Array.isArray(data?.vendors)) {
      claimMatches=data.vendors.filter(row=>!recoveryRead("claim-request:"+row.id,account));
    } else {
      claimAccount="";
    }
    paintSystemNotice();
  }
  async function openClaimMatches(refresh) {
    if (!checkoutAccount()) { needLogin("Sign in with your verified business email or phone."); return; }
    if (refresh) {
      showDrawerPlacement("Business listings",'<p id="claim-search-status" role="status">Checking your verified business contact…</p>',true);
      await findClaimMatches(true);
      if (!$("claim-search-status")) return;
    }
    var matches=claimMatches.map(row=>'<p>'+escHtml(row.name)+' <button class="sheet-go" data-act="claim-match" data-id="'+
      escHtml(row.id)+'">Request ownership review</button></p>').join("");
    showDrawerPlacement("Business listings",'<p class="note">'+(claimAccount ? (matches
      ? "These unclaimed listings match a verified contact on your account. An owner reviews each request before access is granted."
      : "No unclaimed listing matches your verified contact.")
      : "Business lookup is unavailable. Try again.")+'</p>'+matches+'<p role="status" id="claim-search-status"></p>',true);
  }
  async function requestBusinessClaim(id,control) {
    var account=checkoutAccount(), row=claimMatches.find(match=>match.id===id), status=$("claim-search-status");
    if (!account || !row || !status || control.disabled) return;
    control.disabled=true;
    status.textContent="Sending request…";
    var result=await listingAction({kind:"claim",vendor_ref:id,note:"Requested ownership review after matching a verified business contact."});
    if (account!==checkoutAccount()) return;
    if (result?.ok) {
      recoveryWrite("claim-request:"+id,account,true);
      claimMatches=claimMatches.filter(match=>match.id!==id);
      paintSystemNotice();
      control.hidden=true;
      status.textContent="Ownership review requested for "+row.name+".";
    } else {
      control.disabled=false;
      status.textContent="Could not send the request. Try again.";
    }
  }
  var layoutKey = "";
  function maybeLayout() {
    var key = (intro ? "1" : "0") + ":" + window.innerWidth + "x" + window.innerHeight;
    if (key === layoutKey) return;
    layoutKey = key;
    layoutChrome();
  }
  var drawerMinH=75, drawerNoticeH=0, drawerH=drawerMinH;
  var drawerDrag = null;
  var cancelDrawerCoast;
  var cityRadarRange = null, cityRadarCenter = null;
  function measureDrawerNotice() {
    drawerNoticeH=Math.ceil($("sn-delivery-attention").getBoundingClientRect().height+
      $("sn-location-pick").getBoundingClientRect().height);
  }
  function maxDrawerH() {
    var header=$("top").getBoundingClientRect().bottom-visualViewportTop;
    var limit=visibleHeight()-Math.max(64,header+8);
    if (radarRouteList) limit=Math.min(limit,Math.max(collapsedDrawerH()+88,visibleHeight()*.36));
    return Math.max(collapsedDrawerH(),Math.floor(limit));
  }
  function fitPendingDrawer(content) {
    var limit=Math.max(collapsedDrawerH(),Math.min(390,Math.floor(visibleHeight()*.48)));
    setDrawerHeight(limit);
    var chrome=0;
    for (var id of ["cli-drag","handle","search","sn-delivery-attention","sn-order-guidance","sn-system-notice"]) {
      var element=$(id), height=element.getBoundingClientRect().height;
      if (!height) continue;
      var style=getComputedStyle(element);
      chrome+=height+(id==="search"?0:parseFloat(style.marginTop)||0)+(parseFloat(style.marginBottom)||0);
    }
    var body=content ? Math.max(content.scrollHeight,content.getBoundingClientRect().height) : 0;
    setDrawerHeight(Math.min(limit,Math.ceil(chrome+body+16)));
  }
  function setDrawerHeight(h, dragging) {
    var d = $("drawer");
    if (!d) return;
    if (!dragging && cancelDrawerCoast) cancelDrawerCoast();
    var minH = collapsedDrawerH();
    var maxH = maxDrawerH();
    drawerH = Math.max(minH, Math.min(maxH, Math.round(h)));
    document.documentElement.style.setProperty("--drawer-h", drawerH + "px");
    var open = drawerH > minH + 8;
    if (!open && newsSelection && newsPlayerReady) newsPlayer.pauseVideo();
    var wasOpen=d.classList.contains("open");
    d.classList.toggle("open", open);
    if (open && !wasOpen) paintNavigationClock();
    $("handle").setAttribute("aria-expanded", String(open));
    $("handle").setAttribute("aria-label", open ? "Collapse sheet" : "Expand sheet");
    $("sn-radar").setAttribute("aria-expanded",String(open && radarExpanded));
    layoutChrome();
    if (dragging) return;
    if (!cityOn || !map) return;
    map.invalidateSize({animate:false,pan:false});
    if (radarSelectedBounds && !routeFreeZoom) fitStreetBounds(radarSelectedBounds,17);
    else if (routeLayer) fitOfferRoute();
  }
  function escHtml(t) {
    return String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function transactionKey(purpose, account) { return "sn:" + purpose + ":" + account; }
  function loadAccountRows(purpose, account) {
    try {
      var rows = JSON.parse(localStorage.getItem(transactionKey(purpose, account)) || "[]");
      return Array.isArray(rows) ? rows : [];
    } catch (e) { return []; }
  }
  function writeAccountRows(purpose, account, rows) {
    try { localStorage.setItem(transactionKey(purpose, account), JSON.stringify(rows)); return true; }
    catch (e) { return false; }
  }
  function loadTxns() {
    var account = checkoutAccount();
    txns = account ? loadAccountRows("txns", account) : [];
  }
  function pullTxnsRemote() {
    var account = checkoutAccount(), token = authToken();
    if (!account) return;
    fetch("/api/transactions", {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (account !== checkoutAccount() || !j || !j.ok || !Array.isArray(j.items)) return;
      var united = new Map(loadAccountRows("txns", account).map(function (row) { return [row.client_id, row]; }));
      j.items.forEach(function (row) { united.set(row.client_id || row.id, row); });
      var sorted = Array.from(united.values()).sort(function (a, b) {
        return String(b.completed_at || b.created_at || "").localeCompare(String(a.completed_at || a.created_at || ""));
      });
      writeAccountRows("txns", account, sorted.slice(0, 400));
      paintDrawerContent();
    }).catch(function () {});
  }
  var txnsFlushing = new Set();
  async function flushTransactions() {
    var account = checkoutAccount(), token = authToken();
    if (!account || txnsFlushing.has(account)) return;
    txnsFlushing.add(account);
    try {
      while (account === checkoutAccount() && token === authToken()) {
        var pending = loadAccountRows("txn-outbox", account);
        if (!pending.length) break;
        var current = pending[0];
        var response = await fetch("/api/transactions", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(current)
        });
        var result = await response.json();
        if (!response.ok || !result.ok) break;
        var remaining = loadAccountRows("txn-outbox", account).filter(function (row) {
          return row.client_id !== current.client_id || JSON.stringify(row) !== JSON.stringify(current);
        });
        if (!writeAccountRows("txn-outbox", account, remaining)) break;
      }
    } catch (err) {
      // The next online event, sign-in, or transaction retries the saved rows.
    } finally { txnsFlushing.delete(account); }
  }
  function recordTransaction(row) {
    var account = checkoutAccount();
    if (!account) return;
    var queued = loadAccountRows("txn-outbox", account);
    var local = loadAccountRows("txns", account);
    if (!writeAccountRows("txn-outbox", account, [row].concat(queued.filter(function (entry) { return entry.client_id !== row.client_id; })))) {
      say("Transaction history could not be saved on this device.");
      return;
    }
    writeAccountRows("txns", account, [row].concat(local.filter(function (entry) { return entry.client_id !== row.client_id; })).slice(0, 400));
    flushTransactions();
  }
  function recordOrderPayment(job, amount, platformFee) {
    recordTransaction({
      client_id: "pay-" + job.id, kind: "order_payment", status: "paid",
      summary: (job.vendor && job.vendor.name) || "Order",
      amount_avc: amount, created_at: new Date(job.t).toISOString(),
      payload: { order_id: job.id, platform_fee: platformFee, delivery_fee: job.fee,
        vendor_id: job.vendor && profileId(job.vendor), client_location_id: job.drop && job.drop.id }
    });
  }
  function archiveTransaction(job, exchange) {
    loadTxns();
    var fee = Number((job && (job.fee != null ? job.fee : job.driverPay)) || 0) || 0;
    var name = String((job && job.vendor && job.vendor.name) || (job && job.name) || "TASK").replace(/[<>]/g, "");
    var row = {
      client_id: "tx-" + String((job && job.id) || Date.now()),
      kind: "delivery",
      status: "completed",
      summary: name + " · " + Math.round(fee) + " AV€",
      amount_avc: fee,
      payload: {
        jobId: job && job.id,
        stage: job && job.stage,
        km: job && job.km,
        vendor: job && job.vendor && job.vendor.name,
        vendor_id: job && job.vendor && profileId(job.vendor),
        driver_id: job && (job.driverId || (job.driver && job.driver.id)),
        client_location_id: job && job.drop && job.drop.id,
        drop: job && (job.drop || job.to)
      },
      exchange: (exchange || activeExchange || []).slice(-24),
      created_at: (job && job.created_at) || new Date().toISOString(),
      completed_at: new Date().toISOString()
    };
    recordTransaction(row);
    activeExchange = [];
    /* Close current-task chrome; history remains. */
    dockTabs = dockTabs.filter(function (t) { return !(t.kind === "offer" && String(t.jobId) === String(job && job.id)); });
    offerActiveId = null;
    pendingOffer = null;
    paintOfferHud();
    paintDockTabs();
    paintDrawerContent();
    setDrawerHeight(collapsedDrawerH());
  }
  function transactionDate(value) {
    return spaceNetDateTime(value,"Europe/Athens");
  }
  function transactionType(kind) {
    if (kind === "invoice") return "Invoice";
    if (kind === "test_order") return "Test order";
    if (kind === "pos_sale") return "Counter sale";
    if (kind === "resource_reward") return "Swarm reward";
    if (kind === "resource_charge") return "Resource charge";
    if (kind === "test_refund") return "Test credit returned";
    if (kind === "order_payment") return "Order payment";
    if (kind === "delivery") return "Delivery";
    return String(kind || "").replace(/^wallet:/, "Wallet · ").replace(/[_-]/g, " ");
  }
  async function historyPage(filters, offset, limit) {
    var token = authToken();
    var params = new URLSearchParams(Object.assign({ history: "1", offset: offset, limit: limit }, filters));
    var response = await fetch("/api/transactions?" + params, {
      headers: { Authorization: "Bearer " + token }, cache: "no-store"
    });
    var data = await response.json();
    if (token !== authToken() || !response.ok || !data.ok) throw new Error("History could not be loaded.");
    return data;
  }
  function saveTransactionFile(name, content, type) {
    var url = URL.createObjectURL(new Blob([content], { type: type + ";charset=utf-8" }));
    var download = document.createElement("a");
    download.href = url;
    download.download = name;
    download.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function downloadInvoice(row) {
    var doc = row.document;
    if (!doc || row.kind !== "invoice") return;
    var items = Array.isArray(doc.items) ? doc.items : [];
    var contents = '<!doctype html><html lang="en"><meta charset="utf-8"><title>' + escHtml(doc.id) +
      '</title><style>body{font:15px system-ui;margin:40px}td,th{padding:6px;text-align:left}table{border-collapse:collapse}tr{border-bottom:1px solid #bbb}</style>' +
      '<h1>Invoice ' + escHtml(doc.id) + '</h1><p>' + escHtml(transactionDate(row.event_at)) + ' · Athens time</p>' +
      '<p>Vendor ' + escHtml(doc.vendor) + ' · Order ' + escHtml(doc.order_id) + '</p>' +
      '<p>Record mark ' + escHtml(doc.mark || "Unavailable") +
      (doc.mydata_mark && !/^LOCAL-/i.test(doc.mydata_mark) ? ' · myDATA ' + escHtml(doc.mydata_mark) : '') + '</p>' +
      '<table><thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th></tr></thead><tbody>' +
      items.map(function (item) {
        return '<tr><td>' + escHtml(item.name || item.title || "") + '</td><td>' + escHtml(item.qty || item.quantity || "") +
          '</td><td>' + escHtml(item.price != null ? item.price : item.unit_price) + '</td></tr>';
      }).join("") + '</tbody></table>' +
      '<p>Subtotal ' + escHtml(doc.subtotal) + ' · Delivery ' + escHtml(doc.delivery_fee) + ' · Platform fee ' + escHtml(doc.platform_fee) +
      '</p><p><b>Total ' + escHtml(doc.total) + ' ' + escHtml(row.currency) + '</b></p></html>';
    saveTransactionFile(String(doc.id).replace(/[^\w.-]/g, "_") + ".html", contents, "text/html");
  }
  function csvCell(value) {
    var text = String(value == null ? "" : value);
    if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  async function exportHistory(filters) {
    var lines = ["Date (UTC),Type,Status,Description,Amount,Currency,Source,Role,Record ID,Account ID,Invoice ID,Platform fee,Retain until"];
    var offset = 0, page;
    do {
      page = await historyPage(filters, offset, 250);
      page.items.forEach(function (row) {
        lines.push([row.event_at, row.kind, row.status, row.summary, Number(row.amount), row.currency, row.source,
          row.access_role, row.id, row.account_id, row.document && row.document.id,
          row.document && row.document.platform_fee != null ? Number(row.document.platform_fee) : "", row.retain_until].map(csvCell).join(","));
      });
      offset += page.items.length;
    } while (page.items.length && offset < page.count);
    saveTransactionFile("spacenet-transactions.csv", "\ufeff" + lines.join("\r\n"), "text/csv");
  }
  var holdRoutes = [], holdAccount = "";
  function clearHoldRoutes() {
    holdRoutes.forEach(line => line.remove());
    holdRoutes = [];
  }
  async function openOrderHolds(id) {
    var account = checkoutAccount();
    var data = await dispatchRequest("order_hold",{});
    if (account !== checkoutAccount()) return;
    clearHoldRoutes();
    holdAccount = account;
    var rows = data.orders;
    if (!Array.isArray(rows)) { showDrawerPlacement("Order payments","<p>Could not load order payments. Sign in and retry.</p>"); return; }
    rows.forEach(row => {
      if (!map || !["held","review","disputed"].includes(row.state) ||
          ![row.origin,row.destination].every(pt=>Array.isArray(pt) && pt.length===2 && pt.every(Number.isFinite))) return;
      holdRoutes.push(L.polyline([row.origin,row.destination],{color:"#42cfff",weight:5,dashArray:"6 4"}).addTo(map)
        .on("click",()=>openOrderHolds(row.id)));
    });
    var row = rows.find(r=>r.id===id);
    if (!row) {
      showDrawerPlacement("Order payments", rows.map(r=>'<button class="sheet-go" data-act="hold-open" data-id="'+escHtml(r.id)+'">'+escHtml(r.name)+' · '+escHtml(r.state)+' · '+escHtml(r.total)+' AVC</button>').join(" ") || "<p>No prepaid orders.</p>");
      return;
    }
    var log = await dispatchRequest("order_hold",{id:id});
    if (account !== checkoutAccount()) return;
    var editable = ["held","review","disputed"].includes(row.state);
    var actions = editable ? row.roles.map(role=>{
      var options = row.state==="review" && role!=="admin" ? [] : [
        ["delivered",role==="vendor"?"I dispatched the goods":role==="driver"?"I delivered the order":role==="buyer"?"I received the order":"Release payment"],
        ["refund","Refund client "+row.total+" AVC"],
        ["driver_damage","Driver pays vendor "+row.goods+" AVC · refund client "+row.total+" AVC"],
        ["review","Request administrator review"]];
      options.push(["note","Add explanation"]);
      return '<fieldset><legend>'+escHtml(role)+'</legend>'+options.map(([decision,label])=>'<button class="sheet-go" data-act="hold-vote" data-role="'+role+'" data-decision="'+decision+'" data-id="'+escHtml(id)+'">'+escHtml(label)+'</button>').join(" ")+'</fieldset>';
    }).join("") : "";
    showDrawerPlacement(row.name, '<p>'+escHtml(row.state)+' · Goods '+escHtml(row.goods)+' AVC · Delivery '+escHtml(row.delivery)+' AVC · Total '+escHtml(row.total)+' AVC</p>'+
      (log.history || []).map(e=>'<p>'+escHtml(e.role)+' · '+escHtml(e.decision)+' '+escHtml(e.note)+'</p>').join("")+
      (editable?'<label>Explanation<textarea class="field" maxlength="1500" id="hold-explanation"></textarea></label>':'')+actions+
      '<button class="sheet-go" data-act="hold-open">All order payments</button>');
  }
  function walletFundingMarkup() {
    var cents=walletValue(checkoutAccount());
    return '<p id="sn-wallet-readout" role="status">'+
      (cents===null?"Checking wallet balance…":escHtml(walletMoney(cents))+" AV€ in wallet")+'</p>'+
      '<details><summary>Add money</summary><p class="wallet-promotion">Get 30% extra AV€ with every PayPal top-up</p>'+
      paypalTopUpMarkup(10)+'</details>';
  }
  function openTransactionHistory(wallet=false) {
    if (!checkoutAccount()) {
      openSheet("Transactions", '<p class="note">Sign in to view your account history and invoices.</p>' +
        '<button type="button" class="sheet-go primary" data-act="history-sign-in">Sign in</button>');
      return;
    }
    openSheet(wallet?"Wallet":"Transactions", (wallet?walletFundingMarkup():"")+'<form id="sn-history" class="test-form">' +
      '<label>Activity<select class="field" name="view"><option value="">All activity</option><option value="in">Money in</option>'+
      '<option value="out">Money out</option><option value="invoices">All invoices</option><option value="received">Invoices received</option>'+
      '<option value="issued">Invoices issued</option><option value="drafts">Counter invoice drafts</option></select></label>'+
      '<button type="button" class="sheet-go" data-act="hold-open">Order payments and disputes</button><div class="test-times"><label>From (Athens time)<input type="date" lang="en-GB" class="field" name="from"></label>' +
      '<label>Through (Athens time)<input type="date" lang="en-GB" class="field" name="to"></label></div>' +
      '<div class="test-times"><label>Type<select class="field" name="kind"><option value="">All types</option></select></label>' +
      '<label>Order<select class="field" name="sort"><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label></div>' +
      '<label id="sn-history-scope" hidden>Accounts<select class="field" name="scope"><option value="own">My account</option><option value="all">All accounts</option></select></label>' +
      '<button class="sheet-go primary">Apply filters</button> <button type="button" class="sheet-go" id="sn-history-export" disabled>Export CSV</button>' +
      '<p id="sn-history-status" class="note" role="status"></p>' +
      '<div id="sn-history-totals"></div><div id="sn-history-rows"></div>' +
      '<button type="button" class="sheet-go" id="sn-history-more" hidden>Show more</button></form>');
    flushTransactions();
    var form = $("sn-history"), status = $("sn-history-status"), totals = $("sn-history-totals"), rows = $("sn-history-rows");
    var more = $("sn-history-more"), exportButton = $("sn-history-export");
    var filters, offset = 0, generation = 0;
    async function load(reset) {
      var request = ++generation;
      if (reset) {
        rows.replaceChildren();totals.replaceChildren();filters=Object.fromEntries(new FormData(form));offset=0;
        if (filters.view) filters.kind="flow:"+filters.view;
      }
      more.hidden = true;
      exportButton.disabled = true;
      status.textContent = "Loading transactions…";
      try {
        var page = await historyPage(filters, offset, 50);
        if (!form.isConnected || request !== generation) return;
        var types = form.elements.kind;
        types.replaceChildren(new Option("All types", ""));
        page.types.forEach(function (kind) { types.append(new Option(transactionType(kind), kind)); });
        if (!filters.view) types.value=filters.kind;
        types.disabled=!!filters.view;
        $("sn-history-scope").hidden = !page.admin;
        if (reset) totals.innerHTML = page.totals.map(function (line) {
          return '<p class="note">' + escHtml(transactionType(line.kind)) + ' · ' + line.count + ' · ' +
            escHtml(line.total) + ' ' + escHtml(line.currency) +
            (line.source === "client_recorded" ? ' · client-recorded' : '') + '</p>';
        }).join("");
        page.items.forEach(function (row) {
          var entry = document.createElement("article");
          entry.className = "sn-txn";
          entry.innerHTML = '<b>' + escHtml(transactionType(row.kind)) + ' · ' + escHtml(row.summary) + '</b>' +
            '<span>' + escHtml(transactionDate(row.event_at)) + ' · ' + escHtml(row.status) + ' · ' +
            escHtml(row.amount) + ' ' + escHtml(row.currency) +
            ({in:" · Money in",out:" · Money out",issued:" · Issued",received:" · Received"}[row.direction] || "") + '</span>' +
            (row.source === "client_recorded" ? '<span>Client-recorded</span>' : '') +
            (row.account_id ? '<span>Account ' + escHtml(row.account_id) + '</span>' : '');
          if ((row.kind === "invoice" && row.document?.id) || row.document?.sale) {
            var button = document.createElement("button");
            button.type = "button";
            button.className = "sheet-go";
            button.textContent = row.kind==="invoice" ? "Download invoice" : "Download receipt";
            button.onclick=()=>row.kind==="invoice" ? downloadInvoice(row) : downloadPosDocument(row.document.vendor,row.document.sale,false);
            entry.append(button);
            if (row.document?.invoice_draft) {
              var draft=document.createElement("button");
              draft.type="button";draft.className="sheet-go";draft.textContent="Download invoice draft";
              draft.onclick=()=>downloadPosDocument(row.document.vendor,row.document.sale,true);
              entry.append(draft);
            }
          }
          rows.append(entry);
        });
        offset += page.items.length;
        status.textContent = page.count ? offset + " of " + page.count + " records" : "No transactions match.";
        more.hidden = offset >= page.count;
        exportButton.disabled = !page.count;
      } catch (err) {
        if (request === generation) status.textContent = "Transaction history is unavailable.";
      }
    }
    form.addEventListener("submit", function (e) { e.preventDefault(); load(true); });
    form.elements.view.onchange=()=>load(true);
    more.addEventListener("click", function () { load(false); });
    exportButton.addEventListener("click", async function () {
      exportButton.disabled = true;
      status.textContent = "Preparing CSV…";
      try { await exportHistory(filters); status.textContent = "CSV downloaded."; }
      catch (err) { status.textContent = "CSV export failed."; }
      finally { exportButton.disabled = false; }
    });
    if (wallet) refreshWalletBalance();
    load(true);
  }
  function currentTaskHtml() {
    var offers = dockTabs.filter(function (t) { return t.kind === "offer" && !t.min; });
    if (offers.length) return offers.map(function (t) { return t.html || ""; }).join("");
    var active = jobs.filter(function (j) { return j && j.stage < 4; }).slice(0, 1);
    if (!active.length) return '';
    return active.map(function (j) {
      var fee = isFinite(Number(j.fee)) ? Math.round(Number(j.fee)).toLocaleString("en-GB") : "—";
      var name = escHtml((j.vendor && j.vendor.name) || j.name || "JOB");
      var note = (isFinite(Number(j.km)) ? Number(j.km).toFixed(1) + " km · " : "") + (STAGES[j.stage] || "PENDING");
      return '<div class="offer-card lean-task"><div class="price">' + fee + ' <small>AV€</small></div><h3>' + name + '</h3><p class="note">' + escHtml(note) + "</p></div>";
    }).join("");
  }
  function exchangeHtml() {
    var rows = (hist || []).slice(-12);
    if (!rows.length) return '';
    return '<div class="sn-exch">' + rows.map(function (m) {
      var role = m.role === "user" ? "YOU" : "AI";
      return '<div class="sn-exch-row ' + (m.role === "user" ? "u" : "a") + '"><b>' + role + "</b><span>" + escHtml(m.content) + "</span></div>";
    }).join("") + "</div>";
  }
  function paintDrawerCart(profile) {
    var footer = $("sn-drawer-cart");
    var active = !!(profile && vendor && profileIsVendor(profile.actor) && profileId(profile.actor) === profileId(vendor));
    var state = profile && profileOrdersFor(profile.actor);
    footer.hidden = !profile;
    if (footer.hidden) return;
    var subtotal = cartSubtotal();
    var items = Object.values(cart.items).reduce(function (count, qty) { return count + qty; }, 0);
    var html = (active && !state?.history ? '<div class="drawer-cart-line"><span>Cart · ' + items + (items === 1 ? ' item' : ' items') +
      (vendor.externalOrdering ? '' : ' · <b>' + subtotal + ' AV€</b>') + '</span>' +
      '<button type="button" class="sheet-go primary" data-act="' + (vendor.storefront ? "storefront-order" : usesTestCheckout(profile.actor) ? "test-checkout" : "open-order") + '"' +
      ((vendor.externalOrdering ? items > 0 : subtotal > 0) ? '' : ' disabled') + '>Place order</button>'+trackingMarkup(profileId(vendor))+'</div>' : '') +
      (profile.actor.self ? '<nav class="drawer-cart-links" aria-label="Account sections">' +
        '<button type="button" class="sheet-go" data-act="profile-orders">History</button>' +
        '<button type="button" class="sheet-go" data-act="profile-chat">Conversations' +
        (chatCount.account===checkoutAccount() && chatCount.value ? ' · '+chatCount.value : '') + '</button></nav>' : "");
    footer.hidden = !html;
    if (footer.__snBody !== html) {
      footer.__snBody = html;
      footer.innerHTML = html;
    }
  }
  var chatCount={};
  function chatTarget(actor) {
    return actor.discovered || (profileIsVendor(actor) && !actor.accountId && !actor.peer) ? {vendor:profileId(actor)} : {peer:actor.accountId || actor.peer || actor.id};
  }
  async function refreshChatCount() {
    var actor=drawerProfile?.actor, account=checkoutAccount();
    if (!actor || !account) return;
    var data=await listingAction({...chatTarget(actor),kind:actor.self?"chat-list":"chat-count"});
    if (actor!==drawerProfile?.actor || account!==checkoutAccount() || !data?.ok) return;
    chatCount={key:profileId(actor),account:account,value:data.threads ? data.threads.reduce((n,row)=>n+Number(row.unread),0) : data.unread || 0};
    if (!$("sn-drawer-cart").hidden) paintDrawerCart(drawerProfile);
  }
  function openProfileChat(target,title) {
    if (!checkoutAccount()) {openOwnProfile();return;}
    openWorkspacePeer(target,title || "Conversation");
  }
  function jumpToProfileSection(id) {
    if (!["vendor-menu","vendor-pending"].includes(id)) return;
    var target = $(id);
    if (!target) return;
    var sheet = $("sheet");
    if (drawerH <= collapsedDrawerH() + 8) setDrawerHeight(offerDrawerH());
    sheet.scrollTop += target.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
  }
  var hiddenOfferId=null;
  function paintDrawerContent() {
    var sheet = $("sheet");
    if (!sheet) return;
    var task = currentTaskHtml();
    var offerSection=$("active-offer-section"),offerBody=$("active-offer-body");
    offerSection.hidden=!offerActiveId || hiddenOfferId===offerActiveId;
    if(offerActiveId){
      if(offerBody.__content!==task){offerBody.innerHTML=task;offerBody.__content=task;}
      task="";
    }else {offerBody.innerHTML="";offerBody.__content="";}

    var body = "";
    var profile = drawerAI || drawerNews || drawerHome || drawerPlacement ? null : drawerProfile;
    paintDrawerCart(profile);
    if (drawerAI) body = '<article class="drawer-profile"><header class="home-title"><h2>SpaceNet AI</h2>' +
      '<button type="button" class="sheet-x" data-act="ai-close" aria-label="Close SpaceNet AI">×</button></header>' +
      (aiStatus ? '<p class="sn-ai-status">' + escHtml(aiStatus) + '</p>' : '') + exchangeHtml() + assistantButtons() + '</article>';
    else if (drawerNews) body = newsDeskMarkup();
    else if (drawerHome) body = homeMarkup();
    else if (drawerPlacement) body = drawerPlacement;
    else if (profile) body = profileMarkup(profile);
    var profileKey = profile ? profileId(profile.actor) + ":" + checkoutAccount() : "";
    if (sheet.__snBody !== body || sheet.__snProfileKey !== profileKey) {
      var entry = sheet.__snProfileKey === profileKey && sheet.querySelector("form:focus-within[data-profile-action]");
      sheet.__snProfileKey = profileKey;
      var typed = entry && entry.elements.text.value;
      var qtyButton = sheet.contains(document.activeElement) && document.activeElement.closest("[data-i][data-act^=qty-]");
      var focusedQuantity = qtyButton && { index: qtyButton.dataset.i, action: qtyButton.dataset.act };
      var action = entry && entry.dataset.profileAction;
      sheet.__snBody = body;
      sheet.innerHTML = body;
      var replacement = action && sheet.querySelector('[data-profile-action="' + action + '"] textarea');
      if (replacement) { replacement.value = typed; replacement.focus({ preventScroll: true }); }
      if (focusedQuantity) {
        var nextButton = sheet.querySelector('[data-i="' + focusedQuantity.index + '"][data-act="' + focusedQuantity.action + '"]');
        if (nextButton && !nextButton.disabled) nextButton.focus({ preventScroll: true });
      }
    }
    var context=$("sn-drawer-context");
    var contact=profile && !profile.actor.self && profileRole(profile.actor)!=="News" && !profileOrdersFor(profile.actor)?.history ?
      workspace.section(chatTarget(profile.actor),profile.actor.name) : "";
    if (context.__content!==contact) { context.__content=contact; context.innerHTML=contact; }
    if (drawerHome) syncHomeControls();
    workspace?.syncConversation();
  }
  function bindPower() {
    var power=$("sn-power");
    if (power.__sn) return;
    power.__sn=true;
    paintPower();
    power.onclick=function() {
      var on=!offersArmed();
      powerOn=on;
      recoveryWrite("paused",powerAccount,on?null:true);
      paintPower();
      nextDispatchPoll=0;
      if (on && driverAvailable() && !driverPosition()) orderGuidance("Allow GPS or use a driver pin in Orders.");
      if (!on && pendingOffer) closeOffer(pendingOffer.id);
      if (!on && fleetPinPreferences.share_guest && checkoutAccount()) listingAction({kind:"fleet-pause-driver"});
      if (on && testOrder && !testOrder.accepted && !pendingOffer) showTestOffer(testOrder,testOrder.drivers[0]);
      refreshDispatch();
    };
  }
  function bindDrawer() {
    var d = $("drawer"), handle = $("handle");
    if (!d || !handle || d.__snDrawer) return;
    d.__snDrawer = true;
    setDrawerHeight(collapsedDrawerH());
    loadTxns();
    paintDrawerContent();
    pullTxnsRemote();
    flushTransactions();
    function toggleDrawer() {
      if (!d.classList.contains("open") && $("sn-gps-controls")) {
        fitPendingDrawer($("sheet").firstElementChild);
      } else if (!d.classList.contains("open") && !$("sheet").children.length && $("active-offer-section").hidden &&
        !radarExpanded && $("sn-resource-dialog").hidden && !$("sn-sheet").classList.contains("on")) {
        openRadarTasks();
      } else setDrawerHeight(d.classList.contains("open") ? collapsedDrawerH() : maxDrawerH());
    }
    handle.addEventListener("click", function (e) {
      if (e.detail === 0 || e.pointerType === "touch") toggleDrawer();
    });
    handle.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "touch" || e.button !== 0 || !e.isPrimary) return;
      drawerDrag = { y: e.clientY, h: drawerH, pid: e.pointerId, moved: false };
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", function (e) {
      if (!drawerDrag || e.pointerId !== drawerDrag.pid) return;
      var dy = drawerDrag.y - e.clientY;
      if (Math.abs(dy) < 6 && !drawerDrag.moved) return;
      drawerDrag.moved = true;
      setDrawerHeight(drawerDrag.h + dy, true);
    });
    function endDrag(e) {
      if (!drawerDrag || e.pointerId !== drawerDrag.pid) return;
      var drag = drawerDrag;
      drawerDrag = null;
      if (e.type === "pointercancel") setDrawerHeight(drag.h);
      else if (!drag.moved) toggleDrawer();
      else setDrawerHeight(drawerH);
    }
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
    var sheet = $("sheet");
    $("sn-news-touch").addEventListener("click", function () {
      if (!newsPlayerReady) return;
      if (newsPlayer.getPlayerState() === 1) newsPlayer.pauseVideo();
      else newsPlayer.playVideo();
    });
    bindNewsFeedback(sheet);
    $("sn-drawer-context").addEventListener("submit",workspace.submit);
    sheet.addEventListener("submit",function(event){
      if (event.target.dataset.dev) {event.preventDefault();developerAction(event.target.dataset.dev,event.target);return;}
      if (event.target.dataset.workspaceForm) { workspace.submit(event); return; }
      if(event.target.id==="sn-news-search"){
        event.preventDefault();
        researchNews(event.target.elements.topic.value);
      } else submitProfileEntry(event);
    });
    var touch = null, coastFrame = 0;
    cancelDrawerCoast = function () {
      if (coastFrame) cancelAnimationFrame(coastFrame);
      coastFrame = 0;
    };
    function moveBy(dy, scroll) {
      var before = scroll?.scrollTop || 0, height = drawerH;
      if (scroll && dy < 0 && drawerH === maxDrawerH()) {
        scroll.scrollTop += dy;
        dy -= scroll.scrollTop - before;
      }
      if (Math.abs(dy) >= 1) setDrawerHeight(drawerH + dy, true);
      if (scroll && dy > 0) scroll.scrollTop += Math.max(0, dy - (drawerH - height));
      return { moved: drawerH !== height || (scroll?.scrollTop || 0) !== before, resized: drawerH !== height };
    }
    var mouseDrag=null, suppressClick=false;
    d.addEventListener("pointerdown",function(e){
      if(e.pointerType!=="mouse" || e.button!==0 || handle.contains(e.target)) return;
      suppressClick=false;
      if (e.target.closest('#search,input[type="range"]')) return;
      mouseDrag={x:e.clientX,y:e.clientY,last:e.clientY,moved:false,id:e.pointerId};
    },true);
    window.addEventListener("pointermove",function(e){
      if(!mouseDrag || e.pointerId!==mouseDrag.id) return;
      var travel=Math.abs(e.clientY-mouseDrag.y);
      if(!mouseDrag.moved && (travel<8 || travel<Math.abs(e.clientX-mouseDrag.x))) return;
      mouseDrag.moved=true;e.preventDefault();
      setDrawerHeight(drawerH+mouseDrag.last-e.clientY,true);mouseDrag.last=e.clientY;
    },true);
    window.addEventListener("pointerup",function(e){
      if(!mouseDrag || mouseDrag.id!==e.pointerId)return;
      suppressClick=mouseDrag.moved;mouseDrag=null;
      if(suppressClick)setDrawerHeight(drawerH);
    },true);
    d.addEventListener("click",function(e){if(suppressClick){suppressClick=false;e.preventDefault();e.stopImmediatePropagation();}},true);
    function coast(state) {
      var velocity = state.velocity;
      var last = performance.now();
      function frame(now) {
        var dt = Math.min(32, now - last);
        last = now;
        var movement = moveBy(velocity * dt, state.scroll);
        state.resized = state.resized || movement.resized;
        velocity *= Math.exp(-dt / 165);
        if (movement.moved && Math.abs(velocity) >= .075) coastFrame = requestAnimationFrame(frame);
        else {
          coastFrame = 0;
          if (state.resized) setDrawerHeight(drawerH);
        }
      }
      coastFrame = requestAnimationFrame(frame);
    }
    d.addEventListener("touchstart", function (e) {
      if (coastFrame) setDrawerHeight(drawerH);
      if (e.touches.length !== 1 || e.target.closest('#search,input[type="range"]')) { touch = null; return; }
      var p = e.touches[0];
      touch = {
        x: p.clientX, y: p.clientY, lastY: p.clientY, lastTime: performance.now(),
        scroll: e.target.closest("#sheet,#sn-sheet,#drawer-tools"), moved: false, resized: false, velocity: 0
      };
    }, { passive: true,capture:true });
    d.addEventListener("touchmove", function (e) {
      if (!touch || e.touches.length !== 1) return;
      var p = e.touches[0];
      if (!touch.moved) {
        var travel = Math.abs(p.clientY - touch.y);
        if (travel < 7) return;
        if (Math.abs(p.clientX - touch.x) > travel) { touch = null; return; }
        touch.moved = true;
      }
      e.preventDefault();
      e.stopPropagation();
      var now = performance.now(), dy = touch.lastY - p.clientY;
      var elapsed = Math.max(8, now - touch.lastTime);
      var instant = Math.max(-2.4, Math.min(2.4, dy / elapsed));
      touch.velocity = .25 * touch.velocity + .75 * instant;
      touch.lastY = p.clientY;
      touch.lastTime = now;
      var fastRetract = dy < 0 && touch.velocity < -.65;
      var movement = moveBy(dy, fastRetract ? null : touch.scroll);
      touch.resized = touch.resized || movement.resized;
    }, { passive: false,capture:true });
    function finishTouch(e) {
      var state = touch;
      touch = null;
      if (!state) return;
      if (e.type === "touchend" && state.moved && performance.now() - state.lastTime < 90 &&
          Math.abs(state.velocity) >= .16 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        coast(state);
      } else if (state.resized) setDrawerHeight(drawerH);
    }
    d.addEventListener("touchend", finishTouch,true);
    d.addEventListener("touchcancel", finishTouch,true);
    window.addEventListener("resize", function () {
      if (pendingOffer || offerActiveId) setDrawerHeight(Math.round(window.innerHeight / 3));
      else setDrawerHeight(drawerH);
    });
  }
  var drawerNews = "";
  var newsQuery = "", newsSearchResults = null, newsSearchId=0;
  var newsDeskCache = Object.create(null);
  var newsDeskLoading = Object.create(null);
  var newsDeskTabs = { events: "News", investments: "Investments", culture: "Arts & Culture", spacenet: "SpaceNet" };
  var quoteGroups = ["Space", "AI and chips", "Technology", "Defense", "Automotive", "Shipping"];
  function newsLikes() {
    try { return JSON.parse(localStorage.getItem("sn:news-likes:" + (checkoutAccount() || "guest"))) || {}; }
    catch { return {}; }
  }
  function newsRank(item, prefs) {
    return Number(prefs[item.topic || "events"] || 0) +
      2 * Number(prefs["source:" + item.source] || 0);
  }
  function bindNewsFeedback(sheet) {
    var held, timer, x, y, suppress;
    function cancel() { clearTimeout(timer); held = null; }
    function show(target) {
      var old = sheet.querySelector(".news-feedback");
      if (old) old.remove();
      var item = newsDeskCache[drawerNews]?.data?.items?.find(row => row.id === target.dataset.id);
      var source = target.dataset.act === "news-video" && item?.source;
      var key = source ? "source:" + source : target.dataset.id;
      var panel = document.createElement("div");
      panel.className = "news-feedback";
      var label = document.createElement("small");
      label.textContent = source || newsDeskTabs[key];
      panel.append(label);
      ["More like this", "Less like this"].forEach(function (text, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "sheet-go";
        button.textContent = text;
        var value = index ? -1 : 1;
        button.setAttribute("aria-pressed", String(Number(newsLikes()[key]) === value));
        button.onclick = function () {
          var prefs = newsLikes();
          prefs[key] = value;
          localStorage.setItem("sn:news-likes:" + (checkoutAccount() || "guest"), JSON.stringify(prefs));
          newsRefresh = 0;
          paintDrawerContent();
        };
        panel.append(button);
      });
      target.after(panel);
    }
    var selector = '[data-act="news-video"],[data-act="news-desk"]';
    sheet.addEventListener("pointerdown", function (e) {
      cancel();
      suppress = null;
      held = e.target.closest(selector);
      if (!held || !e.isPrimary || e.button !== 0) return;
      x = e.clientX; y = e.clientY;
      timer = setTimeout(function () {
        if (held.isConnected) { suppress = held; show(held); }
      }, 500);
    });
    sheet.addEventListener("pointermove", function (e) {
      if (held && Math.hypot(e.clientX - x, e.clientY - y) > 8) cancel();
    });
    window.addEventListener("pointerup", cancel);
    window.addEventListener("pointercancel", cancel);
    sheet.addEventListener("contextmenu", function (e) {
      var target = e.target.closest(selector);
      if (target) { e.preventDefault(); cancel(); suppress = target; show(target); }
    });
    sheet.addEventListener("keydown", function (e) {
      var target = e.target.closest(selector);
      if (target && e.shiftKey && e.key === "Enter") {
        e.preventDefault(); show(target);
        target.nextElementSibling.querySelector("button").focus();
      }
    });
    sheet.addEventListener("click", function (e) {
      if (suppress && suppress.contains(e.target)) {
        suppress = null; e.preventDefault(); e.stopImmediatePropagation();
      }
    }, true);
  }
  function newsClipCards(items) {
    return items.filter(function (item) { return item && /^[\w-]{11}$/.test(item.id); }).map(function (item) {
      var where = item.location && item.location.kind === "story" ? " · " + escHtml(item.location.name) : "";
      return '<div><button type="button" class="news-desk-clip" data-act="news-video" data-id="' + item.id + '" aria-controls="sn-news-player" aria-expanded="false">' +
        '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + item.id + '/default.jpg">' +
        '<span><b>' + escHtml(item.title) + '</b><small>' + escHtml(item.source) + where + '</small></span></button>'+
        '<button type="button" class="sheet-go" data-act="news-research" data-topic="'+escHtml(item.title)+'">Research story</button></div>';
    }).join("");
  }
  function marketRows(items) {
    return quoteGroups.map(function (group) {
      var rows = items.filter(function (item) { return item.group === group; });
      if (!rows.length) return "";
      return '<section class="profile-section"><h3>' + group + '</h3>' + rows.map(function (item) {
        var quote = item.quote;
        var price = quote && Number.isFinite(quote.price) && Number.isFinite(quote.timestamp);
        var label = price ? quote.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + " " + escHtml(quote.currency)
          : item.symbol ? "Quote unavailable" : "Public listing unverified";
        return '<div class="market-row"><div><b>' + escHtml(item.name) + '</b>' +
          (item.symbol ? '<small>' + escHtml(item.symbol) + '</small>' : '') + '</div>' +
          '<div><b>' + label + '</b>' + (price ? '<small>' + (quote.stale ? 'Last available · ' : '') +
            escHtml(spaceNetDateTime(quote.timestamp)) + '</small>' : '') + '</div></div>';
      }).join("") + '</section>';
    }).join("");
  }
  function newsDeskMarkup() {
    var cached = newsDeskCache[drawerNews];
    var items = cached && cached.data && Array.isArray(cached.data.items) ? cached.data.items : [];
    var fallback = '<p class="note">' + (newsDeskLoading[drawerNews] ? "Loading…" :
      drawerNews === "investments" ? "Market quotes are temporarily unavailable." : "No recent videos available.") + '</p>';
    var liked = newsLikes();
    items = items.slice().sort((a,b) => newsRank(b, liked) - newsRank(a, liked));
    var body;
    if (newsQuery) {
      var research='https://news.google.com/search?q='+encodeURIComponent(newsQuery);
      body='<section class="profile-section"><h3>'+escHtml(newsQuery)+'</h3>'+
        '<button class="sheet-go" type="button" data-act="globe-topic-save" aria-pressed="'+isGlobeTopicSaved(newsQuery)+'">'+
        (isGlobeTopicSaved(newsQuery) ? "Saved topic" : "Save topic to globe")+'</button> '+
        '<p class="note" id="sn-globe-topic-status" role="status"></p>'+
        '<a class="sheet-go" href="'+escHtml(research)+'" target="_blank" rel="noopener noreferrer">Research across publishers</a>'+
        (newsSearchResults ? newsSearchResults.filter(row=>/^https:\/\/news\.google\.com\/rss\/articles\//.test(row.link)).map(row=>
          '<a class="news-desk-clip" href="'+escHtml(row.link)+'" target="_blank" rel="noopener noreferrer"><span>'+escHtml(row.title)+
          '<small>'+escHtml(row.source)+'</small></span></a>').join("") || '<p class="note">No articles returned for this topic.</p>' :
          '<p class="note" role="status">Searching news…</p>')+'</section>';
    } else if (drawerNews === "investments") {
      body = '<p class="note">Exchange quotes via Yahoo Finance. Prices may be delayed.</p>' + (marketRows(items) || fallback);
    } else if (drawerNews === "culture") {
      body = '<article class="fanes-feature"><img src="/js/spacenet/assets/fanes-illustration.webp" alt="">' +
        '<div><h3>Fanes, Village of Colors</h3><p class="note">Rhodes, Greece · Village art and heritage · Illustration</p>' +
        '<a class="sheet-go" href="https://www.openstreetmap.org/search?query=Fanes%2C%20Rhodes%2C%20Greece" target="_blank" rel="noopener noreferrer">Find Fanes on the map</a></div></article>' +
        '<section class="profile-section"><h3>Artists, film &amp; celebrities</h3>' + (newsClipCards(items) || fallback) + '</section>';
    } else if (drawerNews === "spacenet") {
      var links = cached && cached.data && Array.isArray(cached.data.socials) ? cached.data.socials : [];
      body = '<section class="profile-section"><h3>Latest from Notis Astranov</h3>' +
        (newsClipCards(items) || fallback) +
        '<a class="sheet-go" href="https://www.youtube.com/@notisastranov" target="_blank" rel="noopener noreferrer">Notis Astranov on YouTube</a>' +
        links.filter(function (link) { return link && /^https:\/\//.test(link.url); }).map(function (link) {
          return '<a class="sheet-go" target="_blank" rel="noopener noreferrer" href="' + escHtml(link.url) + '">' + escHtml(link.label) + '</a>';
        }).join(" ") + '</section>';
    } else {
      body = '<section class="profile-section"><h3>Current events</h3>' + (newsClipCards(items) || fallback) + '</section>';
    }
    return '<article class="drawer-profile"><header class="home-title"><h2>News</h2>' +
      '<button type="button" class="sheet-x" data-act="news-desk-close" aria-label="Close news">×</button></header>' +
      '<nav class="news-desk-tabs" aria-label="News sections">' + Object.keys(newsDeskTabs).sort((a,b) => Number(liked[b] || 0) - Number(liked[a] || 0)).map(function (key) {
        return '<button type="button" class="sheet-go" data-act="news-desk" data-id="' + key + '" aria-pressed="' +
          (drawerNews === key) + '">' + newsDeskTabs[key] + '</button>';
      }).join("") + '</nav><form id="sn-news-search"><label for="news-research-query">Search news</label>'+
      '<input class="field" type="search" id="news-research-query" name="topic" maxlength="100" required value="'+escHtml(newsQuery)+'">'+
      '<button class="sheet-go" type="submit">Research topic</button></form>'+
      '<button class="sheet-go" type="button" data-act="news-refresh">Refresh news</button> '+
      '<button class="sheet-go" type="button" data-act="home-resources">Crawler status and restart</button>'+
      '<p class="note" role="status">'+escHtml(newsCrawlerState)+'</p>'+body+'</article>';
  }
  function researchNews(query) {
    query=String(query || "").trim().slice(0,100);
    if (!query) return;
    openNewsDesk("events",query);
    var revision=++newsSearchId;
    fetchJson("/api/news?events=1&q="+encodeURIComponent(query),{cache:"no-store"}).then(function(data){
      if(revision!==newsSearchId || !drawerNews) return;
      newsSearchResults=Array.isArray(data?.articles) ? data.articles : [];
      paintDrawerContent();
    });
  }
  function openNewsDesk(section, query) {
    var opening = !drawerNews;
    resetMapDrawer();
    if (!Object.hasOwn(newsDeskTabs, section)) section = "events";
    drawerHome = false;
    $("logo").setAttribute("aria-expanded", "false");
    clearDrawerPlacement();
    drawerNews = section;
    newsQuery=query || "";
    newsSearchResults=null;
    newsSearchId++;
    if ($("sn-sheet").classList.contains("on")) closeSheet();
    paintDrawerContent();
    $("sheet").scrollTop = 0;
    if (opening || drawerH <= collapsedDrawerH() + 8) setDrawerHeight(offerDrawerH());
    if (!newsQuery) refreshNewsDesk(section);
  }
  function refreshNewsDesk(section, force) {
    var previous = newsDeskCache[section];
    if (newsDeskLoading[section] || (!force && previous && previous.until > Date.now())) return;
    newsDeskLoading[section] = true;
    newsCrawlerState="Refreshing…";
    paintCrawlerState();
    if (drawerNews===section) paintDrawerContent();
    var endpoint = section === "investments" ? "/api/market-news"
      : section === "culture" || section === "spacenet" ? "/api/news?section=" + section : "/api/news?events=1";
    if (force && section!=="investments") endpoint+="&refresh=1";
    fetchJson(endpoint, { cache:"no-store", signal:AbortSignal.timeout(12000) }).then(function (data) {
      newsDeskCache[section] = { data: data, until: Date.now() + (data && data.items && data.items.length ? 60000 : 15000) };
      newsDeskLoading[section] = false;
      newsCrawlerState=data?.items?.length ? "Updated "+spaceNetDateTime(Date.now(),undefined,true)+"." : data
        ? "No recent stories returned." : "News sources unavailable.";
      paintCrawlerState();
      if (drawerNews === section) paintDrawerContent();
    });
  }
  var drawerHome = false;
  var homeVersion = "";
  var homeLoading = false;
  var homeUpdating = false;
  function userRoleMarkup() {
    return workspace.rolesMarkup(SNAuth.activeRoles(),SNAuth.user());
  }
  function homeMarkup() {
    return '<article class="drawer-profile home-panel"><header class="home-title">' +
      '<h2>SpaceNet Home</h2><button type="button" class="sheet-x" data-act="home-close" aria-label="Close Home">×</button></header>' +
      '<section class="profile-section" aria-label="Version">' +
      '<div class="home-build"><span>Current <b>' + escHtml(VER) + '</b></span>' +
      '<span>Latest <b id="home-latest"></b></span></div>' +
      '<button type="button" id="home-update" class="home-update-button" data-act="home-update">Clear cache and reload</button>' +
      '<p class="note" id="home-update-status" role="status"></p></section>' +
      '</article>';
  }
  function syncHomeControls() {
    var slider = $("map-brightness");
    if (!slider) return;
    if (Number(slider.value) !== mapBrightness) slider.value = mapBrightness;
    $("brightness-value").textContent = mapBrightness + "%";
    if (!$("home-latest")) return;
    $("home-latest").textContent = homeVersion || (homeLoading ? "Checking…" : "Unavailable");
    $("home-update").disabled = homeUpdating;
    $("home-update-status").textContent = homeUpdating ? "Updating SpaceNet…" : "";
  }
  async function checkHomeVersion() {
    if (homeLoading) return;
    homeLoading = true;
    syncHomeControls();
    var data = await fetchJson("/api/version?home=" + Date.now(), { cache: "no-store" });
    homeVersion = data && /^\d{4,}$/.test(data.latest) ? String(data.latest) : "";
    homeLoading = false;
    if (drawerHome) syncHomeControls();
  }
  function openHomeDrawer() {
    var opening = !drawerHome;
    resetMapDrawer();
    drawerHome = opening;
    $("logo").setAttribute("aria-expanded", String(drawerHome));
    paintDrawerContent();
    $("sheet").scrollTop = 0;
    setDrawerHeight(drawerHome ? Math.max(offerDrawerH(), drawerH) : collapsedDrawerH());
    if (drawerHome) checkHomeVersion();
  }
  function bindLogo() {
    var logo = $("logo");
    if (!logo || logo.__sn) return;
    logo.__sn = true;
    logo.addEventListener("click", function (e) {
      e.preventDefault(); e.stopPropagation();
      openHomeDrawer();
    });
  }
  var globeLayers = {
    borders:"Country outlines", labels:"Continent labels", grid:"Coordinate grid",
    news:"News and events", sweep:"Radar sweep", saved:"Saved place pins"
  };
  function normalizeGlobePlace(row) {
    if (typeof row?.name !== "string" || !row.name.trim() || !Number.isFinite(row.lat) ||
      !Number.isFinite(row.lng) || Math.abs(row.lat)>90 || Math.abs(row.lng)>180) return null;
    return {name:row.name.trim().slice(0,160),lat:row.lat,lng:row.lng,
      context:String(row.context || "").slice(0,240),kind:String(row.kind || "").slice(0,40)};
  }
  function readGlobeView() {
    var defaults={borders:true,labels:true,grid:false,news:true,sweep:true,saved:true};
    var stored;
    try { stored=JSON.parse(localStorage.getItem("sn:globe-view")) || {}; } catch { stored={}; }
    for (var key of Object.keys(defaults)) {
      if (typeof stored.layers?.[key]==="boolean") defaults[key]=stored.layers[key];
    }
    return {layers:defaults,rotation:stored.rotation==="normal" ? "normal" : "device",
      places:Array.isArray(stored.places) ? stored.places.map(normalizeGlobePlace).filter(Boolean).slice(0,100) : [],
      topics:Array.isArray(stored.topics) ? stored.topics.filter(q=>typeof q==="string" && q.trim() && q.length<=100).slice(0,100) : []};
  }
  var globeView=readGlobeView(), globePlaceResults=[], globePreview=null, globeInspected=null, globePinElements=[];
  function syncGlobeRotation() {
    var seconds=globeMotionPreference.matches && globeView.rotation==="device" ? SIDEREAL_DAY_S : 300;
    if (seconds===globeDaySeconds) return;
    earthStartPhase=earthSpin();
    earthOpenTime=performance.now();
    globeDaySeconds=seconds;
  }
  syncGlobeRotation();
  globeMotionPreference.addEventListener?.("change",syncGlobeRotation);
  function globalViewActive() { return tierI===2 && !cityOn && !regionLevel; }
  function saveGlobeView() {
    try {localStorage.setItem("sn:globe-view",JSON.stringify(globeView));return true;}
    catch {return false;}
  }
  function globePlaceKey(place) {
    return [place.lat.toFixed(4),place.lng.toFixed(4),place.name.toLowerCase()].join(",");
  }
  function globeResult(place,key) {
    var saved=globeView.places.some(row=>globePlaceKey(row)===key);
    return '<article class="globe-result"><div><b>'+escHtml(place.name)+'</b>'+
      (place.context && place.context!==place.name ? '<small>'+escHtml(place.context)+'</small>' : '')+
      '</div><div class="globe-actions"><button type="button" class="sheet-go" data-act="globe-focus" data-id="'+escHtml(key)+'">Show on globe</button>'+
      '<button type="button" class="sheet-go" data-act="globe-place-save" data-id="'+escHtml(key)+'" aria-pressed="'+saved+'">'+
      (saved ? '★ Saved' : '☆ Save place')+'</button></div></article>';
  }
  function paintSavedGlobeItems() {
    var root=$("sn-globe-saved");
    if (!root) return;
    root.innerHTML=globeView.places.map(place=>globeResult(place,globePlaceKey(place))).join("")+
      globeView.topics.map(topic=>'<article class="globe-result"><div><b>'+escHtml(topic)+'</b><small>News topic</small></div>'+
        '<div class="globe-actions"><button type="button" class="sheet-go" data-act="globe-topic-open" data-id="'+escHtml(topic)+'">Research</button>'+
        '<button type="button" class="sheet-go" data-act="globe-topic-remove" data-id="'+escHtml(topic)+'">Remove</button></div></article>').join("") ||
      '<p class="note">Save a place or a news topic from search to find it here.</p>';
  }
  function openGlobeOptions(query) {
    if (!globalViewActive()) return;
    showDrawerPlacement("Global view",
      '<form id="sn-globe-search"><label for="sn-globe-query">Search places or topics</label>'+
      '<input class="field" id="sn-globe-query" type="search" name="query" required minlength="2" maxlength="100">'+
      '<div class="globe-actions"><button type="submit" class="sheet-go primary" value="places">Find places</button>'+
      '<button type="submit" class="sheet-go" value="topics">Research topic</button></div></form>'+
      '<p id="sn-globe-feedback" class="note" role="status"></p><div id="sn-globe-results"></div>'+
      '<fieldset class="globe-layer-options"><legend>Show on globe</legend>'+
      Object.entries(globeLayers).map(([id,label])=>'<label><input type="checkbox" value="'+id+'"'+
        (globeView.layers[id] ? " checked" : "")+'> '+label+'</label>').join("")+'</fieldset>'+
      '<label class="globe-rotation-option">Globe rotation <select id="sn-globe-rotation">'+
      '<option value="device">Device setting</option><option value="normal">Normal speed</option></select></label>'+
      '<details class="globe-saved" open><summary>Saved places and topics</summary><div id="sn-globe-saved"></div></details>');
    drawerBeforePlacement={height:collapsedDrawerH(),scroll:0};
    var form=$("sn-globe-search"), revision=0;
    var rotation=$("sn-globe-rotation");
    rotation.value=globeView.rotation;
    rotation.onchange=function() {
      globeView.rotation=rotation.value==="normal" ? "normal" : "device";
      syncGlobeRotation();
      globeFeedback(saveGlobeView() ? "" : "Rotation speed is available for this visit.");
    };
    globePlaceResults=[];
    paintSavedGlobeItems();
    $("sheet").querySelector(".globe-layer-options").onchange=function(event) {
      var key=event.target.value;
      if (!Object.hasOwn(globeLayers,key)) return;
      globeView.layers[key]=event.target.checked;
      if (key==="sweep" || key==="news") {
        globeRadar.target=null;
        globeRadar.lastFrame=0;
        showRadarDetection(null);
        newsRegionCheck=0;
      }
      var saved=saveGlobeView();
      $("sn-globe-feedback").textContent=saved ? "" : "Layer settings are available for this visit.";
      if (key==="saved") {globePreview=null;rebuildGlobePins();}
    };
    form.onsubmit=async function(event) {
      event.preventDefault();
      var term=form.elements.query.value.trim();
      if (term.length<2) return;
      if (event.submitter?.value==="topics") {researchNews(term);return;}
      var request=++revision, status=$("sn-globe-feedback"), results=$("sn-globe-results");
      globePlaceResults=[];
      results.replaceChildren();
      status.textContent="Finding places…";
      var data=await fetchJson("/api/find?op=globe-places&q="+encodeURIComponent(term),{signal:AbortSignal.timeout(13000)});
      if (!form.isConnected || request!==revision || !globalViewActive()) return;
      globePlaceResults=Array.isArray(data?.places) ? data.places.map(normalizeGlobePlace).filter(Boolean) : [];
      status.textContent=!data ? "Place search is temporarily unavailable." :
        globePlaceResults.length ? "" : "No places found. Try a city and country or research this as a topic.";
      results.innerHTML=globePlaceResults.map(place=>globeResult(place,globePlaceKey(place))).join("");
    };
    if (query) {
      form.elements.query.value=query.slice(0,100);
      form.requestSubmit(form.querySelector("[value=places]"));
    }
  }
  function globePlaceByKey(key) {
    return globeView.places.concat(globePreview || [],globeInspected || [],globePlaceResults).find(place=>globePlaceKey(place)===key);
  }
  function toggleGlobePlace(place) {
    var key=globePlaceKey(place), index=globeView.places.findIndex(row=>globePlaceKey(row)===key);
    if (index<0 && globeView.places.length>=100) {globeFeedback("Remove a saved place to add another.");return;}
    if (index>=0) globeView.places.splice(index,1);
    else globeView.places.unshift(place);
    if (globePreview && globePlaceKey(globePreview)===key) globePreview=null;
    globeFeedback(saveGlobeView() ? (index<0 ? "Place saved." : "Place removed.") : "The change is available for this visit.");
    rebuildGlobePins();
    paintSavedGlobeItems();
    document.querySelectorAll('[data-act=globe-place-save]').forEach(function(button) {
      if (button.dataset.id!==key) return;
      button.setAttribute("aria-pressed",String(index<0));
      button.textContent=index<0 ? "★ Saved" : "☆ Save place";
    });
  }
  function globeFeedback(message) {
    var status=$("sn-globe-feedback");
    if (status) status.textContent=message;
  }
  function isGlobeTopicSaved(topic) {
    return globeView.topics.some(row=>row.toLowerCase()===topic.toLowerCase());
  }
  function changeGlobeTopic(topic,remove) {
    if (!remove && globeView.topics.length>=100) {
      if ($("sn-globe-topic-status")) $("sn-globe-topic-status").textContent="Remove a saved topic to add another.";
      return;
    }
    if (remove) globeView.topics=globeView.topics.filter(row=>row.toLowerCase()!==topic.toLowerCase());
    else globeView.topics.unshift(topic);
    var saved=saveGlobeView();
    paintSavedGlobeItems();
    if (drawerNews && newsQuery) paintDrawerContent();
    if ($("sn-globe-topic-status")) $("sn-globe-topic-status").textContent=!saved ?
      "The change is available for this visit." : remove ? "Topic removed." : "Topic saved.";
  }
  function rebuildGlobePins() {
    var container=$("sn-globe-pins"), points=globeView.layers.saved ? globeView.places.slice() : [];
    if (globePreview) {
      var index=globeView.places.findIndex(row=>globePlaceKey(row)===globePlaceKey(globePreview));
      if (index<0 || !globeView.layers.saved) points.unshift(globePreview);
      else if (index>0 && globeView.layers.saved) points.unshift(points.splice(index,1)[0]);
    }
    container.replaceChildren();
    globePinElements=points.map(function(place) {
      var pin=document.createElement("button"), preview=place===globePreview && (!globeView.layers.saved || !globeView.places.includes(place));
      pin.type="button";
      pin.hidden=true;
      pin.className="globe-pin"+(preview?" preview":"");
      pin.dataset.act="globe-pin";
      pin.dataset.id=globePlaceKey(place);
      pin.setAttribute("aria-label",place.name);
      pin.title=place.name;
      pin.textContent=preview ? "●" : "★";
      container.append(pin);
      return {place,pin};
    });
  }
  function layoutGlobePins() {
    var container=$("sn-globe-pins"), show=globalViewActive() && globePinElements.length>0;
    if (container.hidden!==!show) container.hidden=!show;
    if (!show) return;
    var visible=[], floor=view.h-drawerH-16;
    for (var {place,pin} of globePinElements) {
      var point=project(place.lat,place.lng,cam);
      var hide=!point || point.z<.12 || point.y<65 || point.y>floor || point.x<16 || point.x>view.w-16 ||
        visible.some(other=>Math.abs(point.x-other.x)<27 && Math.abs(point.y-other.y)<27);
      if (pin.hidden!==hide) pin.hidden=hide;
      if (hide) continue;
      visible.push(point);
      pin.style.transform="translate("+Math.round(point.x)+"px,"+Math.round(point.y)+"px)";
    }
  }
  function focusGlobePlace(place) {
    resetMapDrawer();
    setDrawerHeight(collapsedDrawerH());
    intro=false;
    aim={lat:place.lat,lng:place.lng};
    globePreview=place;
    rebuildGlobePins();
    settleTier(2,aim);
    paintViewBtn();
  }
  function openGlobePin(place) {
    globeInspected=place;
    var key=globePlaceKey(place), saved=globeView.places.some(row=>globePlaceKey(row)===key);
    showDrawerPlacement(place.name,(place.context && place.context!==place.name ? '<p class="note">'+escHtml(place.context)+'</p>' : '')+
      '<div class="globe-actions"><button type="button" class="sheet-go primary" data-act="globe-open-map" data-id="'+escHtml(key)+'">Open on map</button>'+
      '<button type="button" class="sheet-go" data-act="globe-place-save" data-id="'+escHtml(key)+'" aria-pressed="'+saved+'">'+
      (saved ? "★ Saved" : "☆ Save place")+'</button></div><p class="note" role="status" id="sn-globe-feedback"></p>');
  }
  function bindSearchMic() {
    var form = $("search"), inp = $("q"), mic = $("mic");
    if (form && !form.__sn) {
      form.__sn = true;
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var command=String(inp.value || "").trim();
        inp.value="";
        if (supportCommand(command,false)) return;
        var ask=command.match(/^\/?ask(?:\s+|:\s*)(.+)$/i);
        if (ask || SpaceNetAssistant.command(command) || drawerAI && command || SpaceNetMapSpaces.command(command) && mapSpaceView?.root.id==="sn-map-space-editor") {
          talk(ask ? ask[1] : command,false);
          return;
        }
        if (aiPending) { showAI("Wait for SpaceNet AI to finish answering."); return; }
        var newsCommand=command.match(/^\/?news(?:\s+|:\s*)(.+)$/i);
        if (newsCommand) { researchNews(newsCommand[1]); return; }
        switch(command.toLowerCase().replace(/^\//,"")) {
          case "": break;
          case "help": case "commands":
            showDrawerPlacement("Crawler and system commands","<p>Scan nearby · Menu · Orders · News · Home · System status · My business · Support</p><p>Enter a vendor name or product to search.</p>");break;
          case "scan": case "scan nearby": case "scan nearby shops": case "scan shops": case "nearby":
            scanNearbyShops(); break;
          case "menu": if(vendor) openVendor(vendor); else showDrawerPlacement("Menu","<p>Select a vendor on the map.</p>");break;
          case "orders": case "task manager": openRadarTasks();break;
          case "news": openNewsDesk("events");break;
          case "home": openHomeDrawer();break;
          default: if (globalViewActive()) openGlobeOptions(command); else hunt(command);
        }
        materialize(needFilter());
      });
    }
    if (inp && !inp.__snMat) {
      inp.__snMat = true;
      inp.setAttribute("list", "sn-famous-list");
      inp.addEventListener("input", function () {
        materialize(needFilter());
        paintSearchSuggest(inp.value);
      });
      inp.addEventListener("focus", function () { paintSearchSuggest(inp.value || ""); });
      inp.addEventListener("blur", function () { setTimeout(function () { var box = $("sn-suggest"); if (box) box.hidden = true; }, 180); });
    }
    if (!mic || !inp || mic.__sn) return;
    mic.__sn = true;
    window.addEventListener("spacenet:signed-in",resetAssistantAccount);
    window.addEventListener("spacenet:signed-out",resetAssistantAccount);
    var recognition = null;
    var voiceAI=false, dictating=false, layoutView=null;
    var microphone=$("dictate");
    microphone.addEventListener("click",function(event){dictating=event.shiftKey;mic.click();dictating=false;});
    function voiceStatus(text) {
      if (layoutView && mapSpaceView===layoutView) layoutView.status.textContent=text;
      else updateAIStatus(text);
    }

    var errors = {
      "not-allowed": "Microphone access was denied. Allow access or type your question.",
      "audio-capture": "No microphone was detected. You can type your question.",
      "no-speech": "No speech detected. Tap AI Talk to try again.",
      network: "Transcription is unavailable. You can type your question."
    };
    function finish(rec) {
      if (recognition !== rec) return false;
      recognition = null;
      mic.setAttribute("aria-pressed", "false");
      microphone.setAttribute("aria-pressed","false");
      mic.textContent = "AI Talk";
      return true;
    }
    function cancelListening() {
      if (!recognition) return;
      var rec = recognition;
      finish(rec);
      rec.abort();
    }
    form.addEventListener("submit", cancelListening, true);
    mic.addEventListener("sn-cancel-listening", cancelListening);
    mic.addEventListener("click", function (event) {
      if (!recognition) {
        voiceAI=!dictating;
        layoutView=voiceAI && mapSpaceView?.root.id==="sn-map-space-editor" ? mapSpaceView : null;
      }
      if (recognition) {
        var current = recognition;
        voiceStatus("Finishing transcription…");
        try { current.stop(); }
        catch (error) { if (finish(current)) voiceStatus("Tap AI Talk to try again."); }
        return;
      }
      if (aiPending) { showAI("Wait for SpaceNet AI to finish answering."); return; }
      var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Rec) {
        if (layoutView) voiceStatus("Voice transcription is unavailable. Type the layout request in the drawer.");
        else showAI("Voice transcription is unavailable. Type a question in the search bar.");
        return;
      }
      var rec = new Rec();
      recognition = rec;
      var previous = inp.value;
      rec.lang = /^el(?:-|$)/i.test(navigator.language || "") ? "el-GR" : "en-GB";
      rec.interimResults = true;
      rec.continuous = false;
      mic.setAttribute("aria-pressed", "true");
      microphone.setAttribute("aria-pressed","true");
      mic.textContent = "Stop";
      window.speechSynthesis?.cancel();
      if (layoutView) voiceStatus("Listening for a layout request…");
      else if (voiceAI) showAI("Listening…");
      else $("sn-ai-live").textContent = "Listening…";
      rec.onresult = function (event) {
        if (recognition !== rec) return;
        var result = event.results[event.resultIndex];
        var transcript = result && result[0] && result[0].transcript.trim();
        if (!transcript) return;
        if (!voiceAI) inp.value=transcript;
        if (result.isFinal && finish(rec)) {
          if (layoutView) {
            if (mapSpaceView===layoutView) {
              layoutView.root.elements.instruction.value=transcript;
              speakIfVoice(mapLayoutCommand(layoutView,transcript),true);
            }
          } else if (voiceAI) talk(transcript,true);
          else { updateAIStatus(""); inp.focus(); }
        }
      };
      rec.onerror = function (event) {
        if (finish(rec)) {
          if (!inp.value) inp.value = previous;
          voiceStatus(errors[event.error] || "Transcription stopped. Tap AI Talk to retry.");
        }
      };
      rec.onend = function () {
        if (finish(rec)) voiceStatus("Tap AI Talk to try again or type your question.");
      };
      try { rec.start(); }
      catch (error) {
        finish(rec);
        voiceStatus("The microphone could not start. You can type your question.");
      }
    });
  }
  var radarExpanded=false, radarHeading=null, radarRange=.8, radarTeam="all";
  var radarWatch=null, radarSession=0, radarPosition=null, radarLocating=false;
  var radarTeams={all:["native","partner","guest"],native:["native"],red:["partner","guest"],partner:["partner"],guest:["guest"],off:[]};
  var fleetTeamLabels={native:"SpaceNet driver",partner:"Partner driver",guest:"Guest driver",client:"Customer"};
  try {
    var radarSettings=JSON.parse(localStorage.getItem("sn:radar")) || {};
    if (Object.hasOwn(radarTeams,radarSettings.team)) radarTeam=radarSettings.team;
    if ([.8,2,5].includes(radarSettings.range)) radarRange=radarSettings.range;
  } catch {}
  function radarOrigin() { return radarPosition || here || (cityOn && map ? map.getCenter() : null); }
  function radarTeamVisible(team) { return team==="client" || radarTeams[radarTeam].includes(team); }
  function radarBearing(a,b) {
    var rad=Math.PI/180, delta=(b.lng-a.lng)*rad;
    return (360+Math.atan2(Math.sin(delta)*Math.cos(b.lat*rad),
      Math.cos(a.lat*rad)*Math.sin(b.lat*rad)-Math.sin(a.lat*rad)*Math.cos(b.lat*rad)*Math.cos(delta))/rad)%360;
  }
  var radarTasksRequest=0, radarScopeRequest=0, radarDashboard=null, radarReturn=null, radarRouteList=null;
  var radarTaskRows=new Map(), radarMapRows=[], radarMapPins=[], radarMapLines=[], radarMapLayer=null, radarSelectedLine=null, radarSelectedBounds=null;
  var radarTaskKinds={delivery:"Delivery",order:"Order",booking:"Booking",space_booking:"Map-space booking",sale:"Counter sale"};
  var radarGroups={
    tasks:{ label:"Tasks", kind:"Task type", options:radarTaskKinds,
      counts:{total:"Total",pending:"Pending",ongoing:"Ongoing",completed:"Completed",cancelled:"Cancelled",problems:"Problems",delayed:"Delayed"}},
    drivers:{ label:"Drivers", kind:"Team", options:{native:"SpaceNet",partner:"Partner",guest:"Guest"},
      counts:{total:"All drivers",online:"Online",offline:"Offline",assigned:"Assigned"}},
    vendors:{ label:"Vendors", kind:"Category", options:{},counts:{total:"All vendors",listed:"Listed",unlisted:"Unlisted"}}
  };
  function radarFilter() { return radarDashboard.filters[radarDashboard.section]; }
  function radarRecordKey(row) { return row.kind+":"+row.id; }
  function radarHasPoint(row) { return row && Number.isFinite(row.lat) && Number.isFinite(row.lng) && Math.abs(row.lat)<=90 && Math.abs(row.lng)<=180; }
  function radarKindLabel(row) {
    return radarGroups[radarDashboard.section].options[row.kind] || row.kind;
  }
  function radarRecordLabel(row) {
    var label=radarKindLabel(row);
    return radarDashboard.section==="tasks" ? label+" #"+String(row.id).slice(0,8).toUpperCase() : label;
  }
  function radarRowMarkup(row) {
    var key=radarRecordKey(row);
    radarTaskRows.set(key,{...radarTaskRows.get(key),...row});
    var state=radarGroups[radarDashboard.section].counts[row.state] || row.state;
    var description=[radarRecordLabel(row),state,row.city,row.delayed?"Delayed":row.problem?"Needs review":""].filter(Boolean).join(" · ");
    return '<button class="sheet-go" type="button" data-radar-record="'+escHtml(key)+'"><strong>'+escHtml(row.name)+
      '</strong><small>'+escHtml(description)+'</small></button>';
  }
  function radarSelectOptions(select, choices, value) {
    select.replaceChildren(...choices.map(([key,label])=>new Option(label,key)));
    select.value=Array.from(select.options).some(option=>option.value===value)?value:"";
  }
  function radarPaintControls() {
    var db=radarDashboard, state=radarFilter(), section=radarGroups[db.section], form=$("radar-task-filters");
    for (var button of $("radar-scopes").querySelectorAll("button")) button.setAttribute("aria-pressed",String(button.dataset.scope===db.scope.level));
    for (var button of $("radar-groups").querySelectorAll("button")) button.setAttribute("aria-pressed",String(button.dataset.section===db.section));
    $("radar-country-label").hidden=db.scope.level!=="national";
    $("radar-city-form").hidden=db.scope.level!=="city";
    $("radar-city-form").elements.city.value=db.city || "";
    $("radar-kind-label").textContent=section.kind;
    var kinds=db.section==="vendors" ? Object.fromEntries(db.categories.map(kind=>[kind,kind])) : section.options;
    if (state.kind && !Object.hasOwn(kinds,state.kind)) kinds={...kinds,[state.kind]:state.kind};
    radarSelectOptions(form.elements.kind,[["","All "+(({tasks:"types",drivers:"teams",vendors:"categories"})[db.section])],...Object.entries(kinds)],state.kind);
    form.elements.sort.value=state.sort;
    form.elements.query.value=state.query;
    $("radar-task-counts").setAttribute("aria-label",db.section==="tasks"?"Lifetime task counts":section.label+" counts");
    $("radar-driver-scan").hidden=db.section!=="drivers";
    $("radar-driver-settings").hidden=db.section!=="drivers" || !checkoutAccount();
    $("radar-driver-settings").innerHTML=checkoutAccount()?
      '<details class="radar-options"><summary>Driver settings</summary>'+driverLocationControls()+
        (!SNAuth.activeRoles().driver?'<button class="sheet-go" data-act="enable-delivery">Enable delivery driver</button>':'')+'</details>':"";
  }
  function radarPaintCounts(counts={}, network=false) {
    var state=radarFilter(), labels=radarGroups[radarDashboard.section].counts;
    var focused=$("radar-task-counts").contains(document.activeElement)?document.activeElement.dataset.state:null;
    $("radar-task-counts").innerHTML=Object.entries(labels).map(([code,label])=>{
      var value=counts[code], count=Number(value || 0).toLocaleString();
      var pulse=network && code==="pending" && value>0;
      return '<button class="sheet-go'+(pulse?' radar-pending':'')+'" type="button" data-state="'+code+
        '" aria-controls="radar-results" aria-expanded="'+(state.state===code)+'">'+label+' <b>'+(value==null?"–":count)+'</b></button>';
    }).join("");
    if (focused) $("radar-task-counts").querySelector('[data-state="'+focused+'"]')?.focus({preventScroll:true});
  }
  async function loadRadarTasks(append=false, refit=true) {
    if (!radarExpanded || !radarDashboard) return;
    var db=radarDashboard, state=radarFilter(), section=radarGroups[db.section];
    var status=$("radar-task-status"), table=$("radar-task-rows"), more=$("radar-task-more");
    var account=checkoutAccount(), serial=++radarTasksRequest;
    if (!append) {
      db.offset=0;
      table.replaceChildren();
      $("radar-record").hidden=true;
      $("radar-record").replaceChildren();
      $("radar-results").hidden=state.state===null;
      radarTaskRows.clear();
      radarSetMapRows([]);
      var previous=leaveRadarRouteView();
      if (previous) setDrawerHeight(previous.height);
      radarPaintCounts();
    }
    more.hidden=true;
    if (!account) {status.textContent="Sign in to browse "+section.label.toLowerCase()+"." ;return;}
    status.textContent="Loading "+section.label.toLowerCase()+"…";
    var result=await commerceRequest("radar",{
      section:db.section, kind:state.kind, state:state.state==="total"?null:state.state,
      sort:state.sort,query:state.query,offset:db.offset,
      bounds:db.scope.bounds,polygons:db.scope.polygons,
      map:!append && (state.state!==null || db.showMap)
    });
    if (serial!==radarTasksRequest || !radarExpanded || account!==checkoutAccount()) return;
    if (!result?.ok) {
      status.textContent="Could not load "+section.label.toLowerCase()+". Press Apply to retry.";
      return;
    }
    db.network=result.network;
    if (!append) {
      radarPaintCounts(result.counts,result.network);
      if (db.section==="vendors") {
        db.categories=result.categories || [];
        radarSelectOptions($("radar-task-filters").elements.kind,[["","All categories"],...db.categories.map(name=>[name,name])],state.kind);
      }
      db.performance=result.performance || {};
      radarSetMapRows(result.map_rows || []);
      if (refit && globalViewActive() && db.scope.level==="global" && result.map_rows?.length && radarHasPoint(result.map_rows[0])) {
        intro=false;
        settleTier(2,result.map_rows[0],true);
      } else if (refit && db.scope.level==="city" && cityOn && radarMapPins.length) {
        fitStreetBounds(L.latLngBounds(radarMapPins.map(pin=>pin.point)),16);
      }
    }
    if (state.state!==null) {
      table.insertAdjacentHTML("beforeend",(result.rows || []).map(radarRowMarkup).join("") ||
        (!append?'<p class="note">No records match these filters.</p>':""));
      db.offset+=(result.rows || []).length;
      more.hidden=!result.more;
    }
    var matched=Number(result.matched ?? result.counts?.total ?? 0);
    var parts=[db.areaLabel,db.section==="tasks" ? (result.network?"Network":"Your tasks") : "",matched.toLocaleString()+" found"];
    if (result.map_limited) parts.push("Map shows up to 250 results. Narrow the area or filters to see others.");
    else if (!append && result.map_rows?.some(row=>radarHasPoint(row.customer))) parts.push("Dashed lines show delivery stops.");
    status.textContent=parts.filter(Boolean).join(" · ");
  }
  async function radarChangeScope(level, point, city) {
    if (!radarExpanded) return;
    var db=radarDashboard, revision=++radarScopeRequest;
    point=point || (cityOn && map ? map.getCenter() : regionLevel && regionMap ? regionMap.getCenter() : aim || here || pointUnder());
    if (!point) point={lat:36.434,lng:28.226};
    var country;
    if (level==="national") {
      await countryOutlinesRequest;
      if (!radarExpanded || revision!==radarScopeRequest) return;
      var countries=eventOutlines.map(row=>[row[0],row[0]]).sort((a,b)=>a[1].localeCompare(b[1]));
      country=eventCountry(point);
      if (db.country) country=eventOutlines.find(row=>row[0]===db.country) || country;
      country=country || eventOutlines.find(row=>row[0]==="Greece");
      if (!country) {$("radar-task-status").textContent="Country boundaries are unavailable.";return;}
      if (!country[1].some(poly=>insideCountryRing(point,poly[1][0]))) {
        var box=country[1][0][0];
        point={lat:(box[1]+box[3])/2,lng:(box[0]+box[2])/2};
      }
      radarSelectOptions($("radar-country"),countries,country[0]);
    }
    setGpsFollowing(false);
    if (level==="global") {
      leaveCityMap();
      if (regionLevel) hideRegions();
      intro=false; aim=point;
      settleTier(2,point,true);
      paintViewBtn();
    } else if (level==="city") {
      if (city && (!cityTaskArea || cityTaskArea.name!==city || !cityTaskArea.bounds.contains(point))) {
        focusCity(point,city,L.latLng(point).toBounds(14000));
      }
      else if (city && !cityOn) openCity(point);
      else if (!cityOn) openCity(point);
      if (city || !db.city) centerStreetMap(point,city?14:Math.max(14,map.getZoom()));
    } else {
      leaveCityMap();
      showRegions(point,country,true);
    }
    var area=currentTaskArea();
    db.scope=area.scope;
    if (db.scope.polygons && JSON.stringify(db.scope.polygons).length>85000) delete db.scope.polygons;
    db.areaLabel=area.title;
    db.center=point;
    db.country=country?.[0] || "";
    db.city=level==="city" ? city || area.locality || "" : "";
    db.showMap=true;
    radarPaintControls();
    loadRadarTasks();
  }
  function radarMapMoved(activeMap) {
    if (!radarExpanded || radarDashboard.scope.level!=="international" || activeMap!==regionMap) return;
    var bounds=taskBounds(activeMap.getBounds());
    if (JSON.stringify(radarDashboard.scope.bounds)===JSON.stringify(bounds)) return;
    radarDashboard.scope.bounds=bounds;
    loadRadarTasks(false,false);
  }
  async function radarFindCity(event) {
    event.preventDefault();
    var form=event.currentTarget, city=form.elements.city.value.trim();
    if (!city) return;
    var revision=++radarScopeRequest;
    $("radar-task-status").textContent="Finding "+city+"…";
    var data=await fetchJson("/api/find?"+new URLSearchParams({city}),{signal:AbortSignal.timeout(8500)});
    if (!radarExpanded || revision!==radarScopeRequest) return;
    var found=data?.places?.find(radarHasPoint);
    if (!found) {$("radar-task-status").textContent="No city found. Try the city and country.";return;}
    radarChangeScope("city",found,found.name || city);
  }
  function radarMapKey(role,point,reference) {
    return role+":"+(reference || point.lat.toFixed(5)+","+point.lng.toFixed(5));
  }
  function radarSetMapRows(rows) {
    radarMapRows=rows;
    radarMapLines=[];
    var pins=new Map(), tasks=radarDashboard?.section==="tasks";
    function add(role,point,ref,record,label) {
      if (!radarHasPoint(point)) return;
      var key=radarMapKey(role,point,role==="customer" && ref ? ref+":"+point.lat+":"+point.lng : ref);
      var pin=pins.get(key);
      if (!pin) {
        pin={role,point,label,ref,keys:[],counts:{pending:0,ongoing:0,completed:0,cancelled:0},team:point.team};
        pins.set(key,pin);
      }
      pin.keys.push(radarRecordKey(record));
      if (Object.hasOwn(pin.counts,record.state)) pin.counts[record.state]++;
    }
    for (var row of rows) {
      if (!radarHasPoint(row)) continue;
      if (!tasks) {
        var isDriver=radarDashboard.section==="drivers";
        add(isDriver?"driver":"vendor",isDriver?{...row,team:row.kind}:row,row.id,row,row.name);
        continue;
      }
      add("vendor",row,row.shop_ref,row,row.name);
      add("customer",row.customer,row.customer?.ref,row,"Delivery customer");
      add("driver",row.driver,row.driver?.ref,row,"Delivery driver");
      if (radarHasPoint(row.customer)) {
        var points=[row,row.customer];
        if (radarHasPoint(row.driver) && ["pending","ongoing"].includes(row.state)) points.unshift(row.driver);
        radarMapLines.push({key:radarRecordKey(row),points});
      }
    }
    radarMapPins=Array.from(pins.values());
    radarPaintMap();
  }
  function radarMapIcon(pin) { return {vendor:"🏪",driver:"🏍",customer:"👤"}[pin.role]; }
  function radarPinCounts(pin) { return radarDashboard.performance?.[pin.role+":"+pin.ref] || pin.counts; }
  function radarPinLabel(pin) {
    return pin.label+(radarDashboard?.network && radarDashboard.section==="tasks" ? " · "+
      Object.entries(radarPinCounts(pin)).map(([kind,n])=>n+" "+kind).join(" · ") : "");
  }
  function radarPinBadge(pin) {
    if (radarDashboard.section!=="tasks") return "";
    var stats=radarPinCounts(pin), codes={pending:"P",ongoing:"→",completed:"✓",cancelled:"×"};
    var values=radarDashboard.network ? Object.keys(codes).filter(key=>stats[key]>0).map(key=>
      '<b'+(key==="pending"?' class="radar-pending"':'')+'>'+Number(stats[key]).toLocaleString()+codes[key]+'</b>') : [];
    return '<span class="radar-badge">'+(values.join(" · ") || pin.keys.length)+'</span>';
  }
  function clearRadarMapLayer() {
    radarMapLayer?.remove();
    radarMapLayer=null;
    radarSelectedLine=null;
    radarSelectedBounds=null;
  }
  function radarPaintMap() {
    clearRadarMapLayer();
    var active=cityOn ? map : regionLevel ? regionMap : null;
    if (!active || !(radarMapPins.length || radarMapLines.length)) return;
    radarMapLayer=L.layerGroup().addTo(active);
    for (var line of radarMapLines) {
      L.polyline(line.points,{color:"#71caff",weight:3,opacity:.8,dashArray:"5 5",className:"radar-task-route",bubblingMouseEvents:false})
        .addTo(radarMapLayer).on("click",()=>radarOpenRecord(line.key));
    }
    for (var pin of radarMapPins) {
      L.marker(pin.point,{
        icon:L.divIcon({className:"radar-map-pin"+(pin.role==="driver" && pin.team!=="native"?" radar-other":""),html:radarMapIcon(pin)+radarPinBadge(pin),iconSize:[26,26],iconAnchor:[13,13]}),
        title:radarPinLabel(pin),alt:radarPinLabel(pin),zIndexOffset:420,bubblingMouseEvents:false
      }).addTo(radarMapLayer).on("click",()=>radarOpenPin(pin));
    }
  }
  function radarDrawGlobe() {
    if (!radarExpanded || cityOn || regionLevel || !radarMapPins.length) return;
    ctx.save();
    ctx.strokeStyle="#77caff"; ctx.lineWidth=1.5; ctx.setLineDash([3,3]);
    for (var line of radarMapLines) {
      ctx.beginPath();
      var previous=null;
      for (var point of line.points) {
        var p=project(point.lat,point.lng,cam);
        if (p) {if (previous) ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);}
        previous=p;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.textAlign="center"; ctx.textBaseline="middle";
    for (var pin of radarMapPins) {
      var p=project(pin.point.lat,pin.point.lng,cam);
      if (!p) continue;
      ctx.fillStyle="#08233c";
      ctx.beginPath(); ctx.arc(p.x,p.y,11,0,Math.PI*2); ctx.fill(); ctx.stroke();
      ctx.fillStyle="#eaf9ff"; ctx.font="11px system-ui";
      ctx.fillText(radarDashboard.section==="tasks"?pin.keys.length:radarMapIcon(pin),p.x,p.y);
    }
    ctx.restore();
  }
  function radarGlobeClick(point) {
    if (!radarExpanded) return false;
    var best=null, nearest=16;
    for (var pin of radarMapPins) {
      var p=project(pin.point.lat,pin.point.lng,cam);
      var distance=p?Math.hypot(p.x-point.x,p.y-point.y):Infinity;
      if (distance<nearest) {nearest=distance;best=pin;}
    }
    if (best) radarOpenPin(best);
    return !!best;
  }
  function leaveRadarRouteView() {
    var previous=radarRouteList;
    radarRouteList=null;
    if (previous) routeFreeZoom=true;
    delete $("radar-section").dataset.route;
    $("city").classList.remove("radar-route-focus");
    return previous;
  }
  function radarFocusRecord(row) {
    if (!radarHasPoint(row)) return;
    setGpsFollowing(false);
    gpsSeq++;
    routeFreeZoom=false;
    if (!cityOn) openCity(row);
    var key=radarRecordKey(row);
    var line=radarMapLines.find(candidate=>candidate.key===key);
    if (!line) {radarPaintMap();centerStreetMap(row,17);return;}
    radarRouteList ||= {height:drawerH,scroll:$("drawer-tools").scrollTop,key};
    $("radar-section").dataset.route="";
    $("city").classList.add("radar-route-focus");
    clearRadarMapLayer();
    radarMapLayer=L.layerGroup().addTo(map);
    var selected=L.polyline(line.points,{color:"#b9edff",weight:5,dashArray:"6 5",className:"radar-selected-route",
      interactive:false}).addTo(radarMapLayer);
    radarSelectedLine=selected;
    var stops=L.latLngBounds(line.points);
    radarSelectedBounds=stops;
    var locations=[["Pickup","A",row],["Drop-off","B",row.customer],["Driver","D",line.points.length>2?line.points[0]:null]];
    for (var [label,letter,point] of locations) {
      if (!radarHasPoint(point)) continue;
      L.marker(point,{icon:L.divIcon({className:"radar-route-stop",html:letter,iconSize:[25,25],iconAnchor:[12,12]}),
        title:label,alt:label,interactive:false,keyboard:false,zIndexOffset:840}).addTo(radarMapLayer);
    }
    $("drawer-tools").scrollTop=0;
    setDrawerHeight(Math.min(drawerH,collapsedDrawerH()+135,maxDrawerH()));
    var markerStatus=$("radar-route-status"), legend="A Pickup · B Drop-off"+(line.points.length>2?" · D Driver":"");
    markerStatus.textContent=legend+" · Loading road directions…";
    var coordinates=line.points.map(p=>p.lng+","+p.lat).join(";");
    fetchJson("https://router.project-osrm.org/route/v1/driving/"+coordinates+"?overview=full&geometries=geojson",
      {signal:AbortSignal.timeout(5500)}).then(data=>{
      if (radarSelectedLine!==selected) return;
      var points=data?.routes?.[0]?.geometry?.coordinates;
      if (!Array.isArray(points) || points.length<2 ||
          !points.every(point=>Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))) {
        markerStatus.textContent=legend+" · Dashed line connects the saved stops.";
        return;
      }
      selected.setLatLngs(points.map(([lng,lat])=>[lat,lng]));
      selected.setStyle({dashArray:null});
      markerStatus.textContent=legend;
      radarSelectedBounds=L.latLngBounds([]).extend(selected.getBounds()).extend(stops);
      if (!routeFreeZoom) fitStreetBounds(radarSelectedBounds,17);
    });
  }
  function scrollRadarRecord(panel) {
    var scroll=$("drawer-tools"), windowRect=scroll.getBoundingClientRect(), record=panel.getBoundingClientRect();
    var header=$("radar-section").firstElementChild.offsetHeight;
    if (record.top<windowRect.top+header || record.bottom>windowRect.bottom) {
      scroll.scrollTop+=record.top-windowRect.top-header-6;
    }
  }
  function radarOpenPin(pin) {
    if (pin.keys.length===1) {radarOpenRecord(pin.keys[0]);return;}
    var records=pin.keys.map(key=>radarTaskRows.get(key) || radarMapRows.find(row=>radarRecordKey(row)===key)).filter(Boolean);
    var panel=$("radar-record");
    $("radar-results").hidden=false;
    panel.hidden=false;
    panel.innerHTML='<header><b>'+escHtml(pin.label)+'</b><button type="button" class="sheet-go" data-radar-record-close>Back to list</button></header>'+
      (radarDashboard.network?'<p>'+escHtml(Object.entries(radarPinCounts(pin)).map(([state,count])=>count+" "+state).join(" · "))+'</p>':"")+
      '<div class="radar-pin-results">'+records.map(radarRowMarkup).join("")+'</div>';
    if (!cityOn && radarHasPoint(pin.point)) {openCity(pin.point);radarPaintMap();}
    centerStreetMap(pin.point,17);
    scrollRadarRecord(panel);
  }
  async function radarOpenRecord(key) {
    var mapped=radarMapRows.find(item=>radarRecordKey(item)===key);
    var row={...radarTaskRows.get(key),...mapped};
    if (!row.id) return;
    var panel=$("radar-record"), group=radarDashboard.section, state=radarGroups[group].counts[row.state] || row.state;
    var request=radarTasksRequest;
    panel.dataset.key=key;
    if (!mapped && group==="tasks" && ["delivery","order"].includes(row.kind) && radarHasPoint(row)) {
      panel.innerHTML='<p class="note">Loading the route…</p>';
      panel.hidden=false;
      var result=await commerceRequest("radar",{section:"tasks",kind:row.kind,record:row.id,map:true});
      if (!radarExpanded || request!==radarTasksRequest || panel.dataset.key!==key || panel.hidden) return;
      var point=result?.map_rows?.[0];
      if (point) {Object.assign(row,point);radarSetMapRows([...radarMapRows,point]);}
    }
    radarTaskRows.set(key,row);
    $("radar-results").hidden=false;
    panel.hidden=false;
    panel.innerHTML='<header><b>'+escHtml(row.name)+'</b><button class="sheet-go" type="button" data-radar-record-close>Back to list</button></header>'+
      '<p>'+escHtml([radarRecordLabel(row),state,row.city,row.stage?.replaceAll("_"," "),spaceNetDateTime(row.created),
        row.delayed?"Delayed":row.problem?"Needs review":""].filter(Boolean).join(" · "))+'</p>'+
      (group==="tasks" && (!radarHasPoint(row.customer)) ? '<p class="note">'+(["delivery","order"].includes(row.kind)?
        "No delivery destination available for this record.":"This task has no delivery route.")+'</p>':"")+
      (group==="tasks" && radarHasPoint(row.customer) ?
        '<p class="note" id="radar-route-status" role="status">A Pickup · B Drop-off · Loading road directions…</p>'+
        '<button class="sheet-go" type="button" data-radar-fit>Fit route</button> ':"")+
      (group==="drivers" && !radarHasPoint(row)?'<p class="note">No live location available.</p>':"")+
      (row.kind==="delivery" || (row.shop_ref && group==="vendors" && row.state==="listed") ?
        '<button class="sheet-go" type="button" data-radar-open="'+escHtml(key)+'">'+(group==="vendors"?"Open storefront":"Open delivery actions")+'</button>':"");
    radarFocusRecord(row);
    scrollRadarRecord(panel);
  }
  async function radarOpenActions(key, button) {
    var row=radarTaskRows.get(key);
    if (!radarExpanded || !row) return;
    var saved=radarDashboard, request=radarTasksRequest;
    if (row.kind==="delivery" && saved.section==="tasks") {
      button.disabled=true;
      var order=trackedOrders.find(item=>item.id===row.id) || (await commerceRequest("delivery",{id:row.id}))?.order;
      if (!radarExpanded || request!==radarTasksRequest || !button.isConnected) return;
      if (!order) {button.disabled=false;$("radar-task-status").textContent="Delivery actions are unavailable for this account.";return;}
      openTrackedOrder(row.id,order);
    } else if (saved.section==="vendors" && radarHasPoint(row)) {
      visitWorkspaceVendor({id:row.id,name:row.name,lat:row.lat,lng:row.lng,category:row.kind});
    } else return;
    radarReturn={dashboard:saved,account:checkoutAccount()};
    $("radar-return").hidden=false;
  }
  function openRadarTasks() {
    if (!radarExpanded) {toggleRadar();return;}
    $("drawer-tools").scrollTop=0;
    $("radar-close").focus({preventScroll:true});
  }
  function bindRadarDashboard() {
    $("radar-scopes").onclick=event=>{
      var level=event.target.closest("[data-scope]")?.dataset.scope;
      if (level) radarChangeScope(level);
    };
    $("radar-country").onchange=function(){radarDashboard.country=this.value;radarChangeScope("national");};
    $("radar-city-form").onsubmit=radarFindCity;
    $("radar-groups").onclick=event=>{
      var section=event.target.closest("[data-section]")?.dataset.section;
      if (!section || section===radarDashboard.section) return;
      radarDashboard.section=section;
      radarPaintControls();paintCityRadar();paintFleetVisibility();loadRadarTasks();
    };
    $("radar-task-counts").onclick=event=>{
      var state=event.target.closest("[data-state]")?.dataset.state;
      if (!state) return;
      var filter=radarFilter();
      filter.state=filter.state===state ? null : state;
      loadRadarTasks();
    };
    var form=$("radar-task-filters");
    function apply() {
      var filter=radarFilter();
      Object.assign(filter,Object.fromEntries(new FormData(form)));
      filter.state ??="total";
      loadRadarTasks();
    }
    form.onsubmit=event=>{event.preventDefault();apply();};
    form.onchange=event=>{if (event.target.tagName==="SELECT") apply();};
    $("radar-task-more").onclick=()=>loadRadarTasks(true);
    $("radar-results").onclick=event=>{
      var button=event.target.closest("button");
      if (button?.dataset.radarRecord) radarOpenRecord(button.dataset.radarRecord);
      if (button?.dataset.radarOpen) radarOpenActions(button.dataset.radarOpen,button);
      if (button?.hasAttribute("data-radar-fit") && radarSelectedBounds) {
        routeFreeZoom=false;
        fitStreetBounds(radarSelectedBounds,17);
      }
      if (button?.hasAttribute("data-radar-record-close")) {
        $("radar-record").hidden=true;
        $("radar-results").hidden=radarFilter().state===null;
        var previous=leaveRadarRouteView();
        radarPaintMap();
        if (previous) {
          setDrawerHeight(previous.height);
          $("drawer-tools").scrollTop=previous.scroll;
          Array.from($("radar-task-rows").children).find(row=>row.dataset.radarRecord===previous.key)?.focus({preventScroll:true});
        }
      }
    };
    $("radar-return").onclick=()=>{
      var saved=radarReturn;
      if (saved?.account===checkoutAccount()) toggleRadar(saved.dashboard);
    };
    for (var name of ["spacenet:signed-in","spacenet:signed-out"]) window.addEventListener(name,()=>{
      radarReturn=null;
      $("radar-return").hidden=true;
      if (radarExpanded) {radarPaintControls();loadRadarTasks();}
    });
  }

  function syncRadarHud() {
    var origin=radarOrigin(), account=checkoutAccount(), rows=[];
    if (cityOn && origin && account && account===fleetPinAccount) {
      for (var [key,entry] of fleetMapMarkers) {
        var row=entry.row, team=row.team;
        if (team==="client" || row.account===account || !radarTeamVisible(team)) continue;
        var km=haversineKm(origin,row);
        if (km<=radarRange) rows.push({key,row,km,angle:radarBearing(origin,row),dot:team==="native"?"radar-dot":"radar-dot red"});
      }
      rows.sort((a,b)=>a.km-b.km);
    }
    var blips=rows.map(p=>{
      var r=43*p.km/radarRange, angle=(p.angle-(radarHeading || 0))*Math.PI/180;
      return '<i class="'+p.dot+'" title="'+escHtml(p.row.name)+'" style="left:'+(50+r*Math.sin(angle))+'%;top:'+(50-r*Math.cos(angle))+'%"></i>';
    }).join("");
    paintRadarMarkup($("sn-radar-blips"),blips);
    if (!radarExpanded) return;
    var status = radarTeam==="off" ? "Driver pins are hidden." :
      !account ? "Sign in to see nearby drivers." :
      fleetAvailability==="restricted" ? "Driver locations are available to approved drivers, ambassadors, and the owner." :
      !origin ? radarLocating ? "Finding your location…" : "Allow location access or open a city map to scan nearby." :
      fleetAvailability==="offline" ? "Driver feed temporarily unavailable. Retrying…" :
      fleetAvailability==="loading" ? "Scanning for nearby drivers…" :
      rows.length ? rows.length+(rows.length===1 ? " driver nearby" : " drivers nearby") : "No matching drivers within this radius.";
    if ($("radar-scan-status").textContent!==status) $("radar-scan-status").textContent=status;
  }
  function paintRadarMarkup(el,html) {
    if (el.__snHTML===html) return;
    var focused=el.contains(document.activeElement) && document.activeElement.dataset.id;
    el.__snHTML=html;
    el.innerHTML=html;
    if (focused) Array.from(el.children).find(node=>node.dataset.id===focused)?.focus({preventScroll:true});
  }
  function compassReading(e) {
    var value=Number.isFinite(e.webkitCompassHeading)?e.webkitCompassHeading:
      (e.absolute && Number.isFinite(e.alpha)?360-e.alpha:null);
    if(value!==null) radarHeading=(value+(screen.orientation?.angle || 0)+360)%360;
  }
  function closeRadar() {
    radarExpanded=false;
    radarTasksRequest++;
    radarTaskRows.clear();
    radarSetMapRows([]);
    leaveRadarRouteView();
    $("radar-task-rows").replaceChildren();
    $("radar-record").replaceChildren();
    radarDashboard=null;
    radarScopeRequest++;
    radarSession++;
    if (radarWatch!==null) navigator.geolocation?.clearWatch(radarWatch);
    radarWatch=null;
    radarPosition=null;
    radarLocating=false;
    window.removeEventListener("deviceorientationabsolute",compassReading);
    window.removeEventListener("deviceorientation",compassReading);
    radarHeading=null;
    $("radar-section").hidden=true;
    $("sn-radar").setAttribute("aria-expanded","false");
    clearCityRadar();
    paintFleetVisibility();
    refreshFleetMap();
    syncRadarHud();
  }
  function centerRadar() {
    var point=radarPosition || here;
    if (!point) return;
    if (!cityOn) openCity(point);
    var zoom=radarRange===.8 ? 16 : radarRange===2 ? 15 : 14;
    centerStreetMap(point,zoom);
  }
  function centerStreetMap(point,zoom) {
    if (!cityOn || !map) return;
    var top=$("top").getBoundingClientRect().bottom, bottom=$("drawer").getBoundingClientRect().top;
    var visibleCenter=(top+bottom)/2;
    var offset=bottom>top+48 ? Math.max(0,map.getSize().y/2-visibleCenter) : 0;
    var target=map.project([point.lat,point.lng],zoom).add([0,offset]);
    var center=map.unproject(target,zoom);
    if (map.getZoom()!==zoom || !map.getCenter().equals(center)) map.setView(center,zoom,{animate:false});
  }
  function watchRadarLocation() {
    if (!navigator.geolocation || radarWatch!==null) return;
    var session=radarSession;
    radarLocating=true;
    radarWatch=navigator.geolocation.watchPosition(function (fix) {
      if (session!==radarSession) return;
      var point={lat:fix.coords.latitude,lng:fix.coords.longitude};
      var update=!radarPosition || haversineKm(radarPosition,point)>.04;
      radarLocating=false;
      radarPosition=point;
      paintCityRadar();
      paintFleetVisibility();
      syncRadarHud();
      if (update) refreshFleetMap();
    },function (error) {
      if (session!==radarSession) return;
      if (error.code===1 && radarWatch!==null) {
        navigator.geolocation.clearWatch(radarWatch);
        radarWatch=null;
      }
      radarLocating=false;
      syncRadarHud();
    },{enableHighAccuracy:true,timeout:10000,maximumAge:10000});
    syncRadarHud();
  }
  async function toggleRadar(saved) {
    if (radarExpanded) {
      if (drawerH<=collapsedDrawerH()+8) setDrawerHeight(offerDrawerH());
      else { closeRadar();setDrawerHeight(collapsedDrawerH()); }
      return;
    }
    resetMapDrawer();
    var area=currentTaskArea();
    radarDashboard=saved || {scope:area.scope,areaLabel:area.title,section:"tasks",city:cityOn?area.locality:"",
      center:area.center,country:chosenNation && regionLevel==="National"?chosenNation[0]:"",
      categories:[],filters:Object.fromEntries(Object.keys(radarGroups).map(section=>[section,
        {state:null,kind:"",query:"",sort:section==="tasks"?"newest":"name"}]))};
    radarExpanded=true;
    var session=++radarSession;
    showRadarDetection(null);
    $("radar-section").hidden=false;
    setDrawerHeight(offerDrawerH());
    $("drawer-tools").scrollTop=0;
    $("radar-close").focus({preventScroll:true});
    paintCityRadar();
    paintFleetVisibility();
    watchRadarLocation();
    syncRadarHud();
    if (saved || radarDashboard.scope.level==="national") radarChangeScope(radarDashboard.scope.level,radarDashboard.center,radarDashboard.city);
    else {radarPaintControls();loadRadarTasks();}
    refreshFleetMap();
    try {
      if(window.DeviceOrientationEvent?.requestPermission && await DeviceOrientationEvent.requestPermission()!=="granted") return;
      if(session===radarSession) {
        window.addEventListener("deviceorientationabsolute",compassReading);
        window.addEventListener("deviceorientation",compassReading);
      }
    } catch {}
  }
  function clearCityRadar() {
    cityRadarRange?.remove();
    cityRadarCenter?.remove();
    cityRadarRange=null;
    cityRadarCenter=null;
  }
  function radarScanActive() {
    return radarExpanded && radarDashboard.section==="drivers" && $("radar-driver-scan").open && cityOn;
  }
  function paintCityRadar() {
    var origin=radarScanActive() && radarTeam!=="off" && radarOrigin();
    if (!origin) {clearCityRadar();return;}
    var point=[origin.lat,origin.lng], radius=radarRange*1000;
    if (!cityRadarRange) {
      cityRadarRange=L.circle(point,{radius,color:"#6ddfff",weight:1.5,fillOpacity:.05,opacity:.75,dashArray:"5 5",interactive:false}).addTo(map);
      cityRadarCenter=L.circleMarker(point,{radius:4,color:"#cff7ff",fillColor:"#4dbaff",fillOpacity:1,weight:1,interactive:false}).addTo(map);
    } else {
      if (!cityRadarRange.getLatLng().equals(point)) {
        cityRadarRange.setLatLng(point);
        cityRadarCenter.setLatLng(point);
      }
      if (cityRadarRange.getRadius()!==radius) cityRadarRange.setRadius(radius);
    }
  }

  function bindChrome() {
    applyMapBrightness();
    syncHomeControls();
    bindQuickSlider("sn-brightness","sn-brightness-panel");
    document.addEventListener("input",function(e){
      if(e.target.id!=="map-brightness")return;
      mapBrightness = Number(e.target.value);
      try { localStorage.setItem("sn:map-brightness", mapBrightness); } catch (e) {}
      applyMapBrightness();
      syncHomeControls();
    });
    bindGps();
    bindLogo();
    bindSearchMic();
    bindDrawer();
    bindMonitor();
    bindSound();
    bindNews();
    $("radar-team").value=radarTeam;
    $("radar-range").value=String(radarRange);
    bindRadarDashboard();
    $("radar-close").onclick=function () {
      closeRadar();
      setDrawerHeight(collapsedDrawerH());
      $("sn-radar").focus({preventScroll:true});
    };
    $("radar-driver-scan").ontoggle=()=>{
      paintCityRadar();paintFleetVisibility();syncRadarHud();refreshFleetMap();
    };
    $("radar-center").onclick=function () {
      centerRadar();
      watchRadarLocation();
    };
    $("radar-team").onchange=$("radar-range").onchange=function (event) {
      radarTeam=$("radar-team").value;
      radarRange=Number($("radar-range").value);
      try {localStorage.setItem("sn:radar",JSON.stringify({team:radarTeam,range:radarRange}));} catch {}
      if (event.target.id==="radar-range") {
        centerRadar();
        refreshFleetMap();
      }
      paintCityRadar();
      paintFleetVisibility();
      syncRadarHud();
    };
    syncRadarHud();
    bindPower();
    var money = $("sn-money");
    if (money && !money.__sn) {
      money.__sn=true;
      money.addEventListener("click",function(event){
        event.preventDefault();
        event.stopPropagation();
        if (!checkoutAccount()) {window.SNAuth?.open();return;}
        openTransactionHistory(true);
      });
      document.addEventListener("input",event=>{if(event.target.id==="sn-add-eur")paintTopUpEstimate();});
    }
    paintMoney();
    var plus = $("plus"), file = $("sn-file");
    if (plus && file && !plus.__sn) {
      plus.__sn = true;
      plus.addEventListener("click", function (e) { e.preventDefault(); file.click(); });
      file.addEventListener("change", function () {
        var f = file.files && file.files[0];
        if (f) say("Got " + f.name + " · Grok reads after LOGIN.");
      });
    }
    resizeMapViewport();
    window.addEventListener("resize",resizeMapViewport);
    window.visualViewport?.addEventListener("resize",resizeMapViewport);
    window.visualViewport?.addEventListener("scroll",resizeMapViewport);
    var aBtn = $("sn-brand-a"), sBtn = $("sn-brand-s");
    if (aBtn && !aBtn.__sn) {
      aBtn.__sn = true;
      aBtn.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); openCompany(); });
    }
    if (sBtn && !sBtn.__sn) {
      sBtn.__sn = true;
      sBtn.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); hardReset(); });
    }
    var support = $("sn-support");
    if (support && !support.__sn) {
      support.__sn = true;
      support.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); openSupport(); });
    }
    var tabsRail = $("sn-tabs");
    if (tabsRail && !tabsRail.__sn) {
      tabsRail.__sn = true;
      tabsRail.addEventListener("click", function (e) {
        var fill = e.target.closest("[data-fill]");
        if (fill) { e.preventDefault(); e.stopPropagation(); minTab(fill.getAttribute("data-fill")); return; }
        var tab = e.target.closest("[data-tab]");
        if (tab) { e.preventDefault(); focusTab(tab.getAttribute("data-tab")); }
      });
    }
    var jobsBtn = $("sn-tasks-btn"), findBtn = $("sn-find-btn"), nodeBtn = $("sn-node-btn");
    if (jobsBtn) jobsBtn.addEventListener("click", openJobs);
    if (findBtn) findBtn.addEventListener("click", openFind);
    if (nodeBtn) nodeBtn.addEventListener("click", openNode);
    if (!window.__snEscSheets) {
      window.__snEscSheets = true;
      window.addEventListener("keydown", function (e) {
        var key = e.key || e.code;
        if (key !== "Escape" && key !== "Esc" && e.keyCode !== 27) return;
        var tasks = $("sn-tasks"), sheet = $("sn-sheet"), me = $("sn-me-sheet");
        if (tasks && tasks.classList.contains("on")) { e.preventDefault(); closeJobs(); return; }
        if (sheet && sheet.classList.contains("on")) { e.preventDefault(); closeSheet(); return; }
        if (me && me.classList.contains("on")) { e.preventDefault(); me.classList.remove("on"); return; }
      }, true);
    }
    document.addEventListener("click", function (e) {
      if (e.target.closest("#sn-burger,#sn-money,#sn-me,#sn-support")) {
        resetMapDrawer();
        setDrawerHeight(collapsedDrawerH());
      }
    },true);
    document.addEventListener("click", function (e) {
      if (e.target.closest("[data-workspace]")) {
        workspace.click(e,window.SNAuth?.activeRoles() || {},window.SNAuth?.user(),role=>SNAuth.toggleRole(role));
        return;
      }
      var t = e.target && e.target.closest ? e.target.closest("[data-act]") : e.target;
      var act = t && t.getAttribute && t.getAttribute("data-act");
      if (!act) return;
      var id = t.getAttribute("data-id");
      var i = Number(t.getAttribute("data-i"));
      if (act==="gps-recenter") requestGpsView(gpsDriving?"driving":"nearby");
      if (act==="gps-follow") setGpsFollowing(!gpsFollowing);
      if (act==="gps-nearby") scanNearbyShops();
      if (act==="globe-options") openGlobeOptions();
      if (["globe-focus","globe-pin","globe-place-save","globe-open-map"].includes(act) && globalViewActive()) {
        var place=globePlaceByKey(id);
        if (place) {
          if (act==="globe-focus") focusGlobePlace(place);
          if (act==="globe-pin") openGlobePin(place);
          if (act==="globe-place-save") toggleGlobePlace(place);
          if (act==="globe-open-map") {
            resetMapDrawer();
            setDrawerHeight(collapsedDrawerH());
            if (["country","region","state","province","continent"].includes(place.kind)) {
              showRegions(place,place.kind==="country" ? eventCountry(place) : null);
            } else openCity(place);
          }
        }
      }
      if (act==="globe-topic-save" && newsQuery) changeGlobeTopic(newsQuery,isGlobeTopicSaved(newsQuery));
      if (act==="globe-topic-open" && globeView.topics.includes(id)) researchNews(id);
      if (act==="globe-topic-remove" && globeView.topics.includes(id)) changeGlobeTopic(id,true);
      if (act === "hide") { closeJobs(); setDrawerHeight(collapsedDrawerH()); paintDrawerContent(); }
      if (act === "open-architect") { openArchitectAt(listPt); }
      if (act === "vendor-confirm-order") { vendorConfirmOrder(id); }
      if (act === "order-talk") { openOrderTalk(id); }
      if (act === "order-arrived") { driverArrived(id); }
      if (act === "order-at-drop") { driverAtDrop(id); }
      if (act === "order-ready") { vendorReady(id); }
      if (act === "order-wait-2") { orderWait2(id); }
      if (act === "order-wait-yes") { orderWaitYes(id); }
      if (act === "order-wait-no") { orderWaitNo(id); }
      if (act === "order-pickup") { orderPickup(id); }
      if (act === "order-client-ok") { clientReceived(id); }
      if (act === "order-cancel") { orderCancelKeepPay(id, "Client/peer cancel"); }
      if (act === "order-send") { sendOrderMsg(id); }
      if (act.startsWith("dev-")) {developerAction(act.slice(4),t);return;}
      if (act === "assistant-prompt") talk(t.dataset.prompt,false);
      if (act === "assistant-home") openHomeDrawer();
      if (act === "assistant-gps") openGpsDrawer();
      if (act === "assistant-wallet") openTransactionHistory(true);
      if (act === "assistant-radar") openRadarTasks();
      if (act === "assistant-order") {
        var order=relevantActiveOrder();if (order) openTrackedOrder(order.id,order);
      }
      if (act === "ai-close") {
        drawerAI = false;
        $("mic").dispatchEvent(new Event("sn-cancel-listening"));
        paintDrawerContent();
        $("mic").focus({ preventScroll: true });
      }
      if (act === "news-video") {
        var clip = newsDeskCache[drawerNews]?.data?.items?.find(item => item.id === id);
        if (clip) openNews(Object.assign({},clip,{button:t}));
      }
      if (act === "news-desk") openNewsDesk(id);
      if (act === "news-research") researchNews(t.dataset.topic);
      if (act === "news-refresh") {
        if (newsQuery) researchNews(newsQuery);
        else refreshNewsDesk(drawerNews || "events",true);
      }
      if (act === "news-desk-close") {
        drawerNews = "";
        paintDrawerContent();
        setDrawerHeight(collapsedDrawerH());
      }
      if (act === "home-close") openHomeDrawer();
      if (act === "nearby-shop") {
        var nearbyShop = nearbyScanResults.find(shop=>String(shop.id)===id);
        if (nearbyShop) openVendor(nearbyShop);
      }
      if (["dispatch-pickup","dispatch-complete","dispatch-collect","dispatch-ready","dispatch-retry_delivery"].includes(act)) {
        t.disabled=true;
        submitDeliveryTransition(act.slice("dispatch-".length),{id:id}).then(async function(result){
          if (!result.ok) {
            t.disabled=false;
            orderGuidance(result.error==="picked_up_required" ? "Confirm pickup at the vendor before closing this delivery." :
              "Could not update the order. Check its status and retry.");
            return;
          }
          if(act==="dispatch-pickup") {dismissDrawerPlacement();say("Pickup order confirmed.");}
          await displayDispatch(result);
          if(act==="dispatch-complete") showDrawerPlacement("Delivery completed",'<p role="status">The order is closed.</p>',true);
        });
      }
      if (act==="hide-active-offer"){
        hiddenOfferId=offerActiveId;
        if (driverAssignment?.id===offerActiveId && ["paid","accepted"].includes(driverAssignment.state)) {
          var {id:orderId,state,picked_up_at=null,ready_at=null}=driverAssignment;
          recoveryWrite("dismissed-driver-order",checkoutAccount(),{id:orderId,state,picked_up_at,ready_at});
          fitPendingDrawer();
        }
        paintDrawerContent();
      }
      if (act === "track-order") openTrackedOrder(id);
      if (act === "delivery-resolve") openDeliveryResolution(driverAssignment?.id===id ? driverAssignment : trackedOrders.find(row=>row.id===id));
      if (act === "area-news") openTaskManager();
      if (act === "delivery-route") {
        var delivery=driverAssignment?.id===id ? driverAssignment : trackedOrders.find(row=>row.id===id) || inspectedOrder;
        if(delivery?.id===id) drawAcceptedRoute(delivery);
      }
      if (act === "delivery-settle") {
        t.disabled=true;
        dispatchRequest("settle",{id,fee_cents:Number(t.dataset.cents)}).then(function(result) {
          if(result.ok) {orderGuidance("Payment confirmed. Your delivery is assigned.");displayDispatch(result);}
          else {
            t.disabled=false;
            orderGuidance(result.error==="insufficient_test_credit" ? "Not enough test credit. No payment was taken." : "Payment could not be confirmed. Check the current delivery quote.");
            refreshDispatch();
          }
        });
      }
      if (act === "map-order-peer") {
        var order = trackedOrders.find(row=>row.id===id) || (inspectedOrder?.id===id ? inspectedOrder : null);
        var label={vendor:"Vendor",driver:"Delivery driver",buyer:"Customer"}[t.dataset.role];
        if (order && label) openOrderPeer(order,order[t.dataset.role+"_account"],label,'<p>'+escHtml(trackingText(order))+'</p>');
      }
      if (act === "correct-map-listing" && drawerProfile?.actor) workspace.openCorrection(drawerProfile.actor);
      if (act === "hold-open") openOrderHolds(id);
      if (act === "hold-vote") {
        t.disabled=true;
        dispatchRequest("order_hold",{id:id,role:t.dataset.role,decision:t.dataset.decision,note:$("hold-explanation")?.value || ""}).then(function(result){
        if(result.ok) openOrderHolds(id);
        else {t.disabled=false;orderGuidance("Decision could not be recorded. Reopen the order and check its status.");}
        });
      }
      if (act === "home-account" && window.SNAuth && SNAuth.open) SNAuth.open();
      if (act === "save-provider") {
        var input = $("sn-provider-key"), result = $("sn-provider-status");
        var credential = input.value.trim();
        input.value = "";
        fetchJson("/api/ai-settings", { method:"POST", headers:{ Authorization:"Bearer " + authToken(),"Content-Type":"application/json" },
          body:JSON.stringify({provider:$("sn-provider").value,key:credential}) }).then(function (reply) {
          result.textContent = reply && reply.ok ? "Provider key saved." : "Could not save provider key.";
        });
      }
      if (act === "google-login" && window.SNAuth) SNAuth.google();
      if (act === "verify-phone") {
        var phone = $("sn-phone-number").value.trim(), code = $("sn-phone-code").value.trim();
        var status = $("sn-phone-result");
        SNAuth.verifyPhone(phone, code).then(function (message) { status.textContent = message; });
      }
      if (act === "scroll-profile") $(id)?.scrollIntoView({block:"start"});
      if (act === "order-accept" || act === "order-decline") {
        listingAction({kind:"order-status",id:id,status:act==="order-accept"?"accepted":"declined"}).then(function(reply){
          if(reply?.ok) vendorInbox(undefined,true); else t.textContent="Refresh orders";
        });
      }
      if (act === "message-read") listingAction({kind:"message-read",id:id}).then(function(reply){if(reply?.ok){dismissDrawerPlacement();vendorInbox();}});
      if (act === "reply-message") openProfileChat({peer:id},"Conversation");
      if (act === "profile-chat" && drawerProfile) {
        if (!drawerProfile.actor.self) openProfileChat(chatTarget(drawerProfile.actor),"Chat · "+drawerProfile.actor.name);
        else if(checkoutAccount()) {
          openSheet("Conversations",'<div id="chat-inbox" role="status">Loading…</div>');
          var box=$("chat-inbox"), account=checkoutAccount();
          listingAction({kind:"chat-list"}).then(function(data){
            if(!box.isConnected || account!==checkoutAccount()) return;
            box.innerHTML=data?.ok ? data.threads.map(row=>'<button class="sheet-go" data-act="reply-message" data-id="'+escHtml(row.peer)+'">'+escHtml(row.name)+' · '+Number(row.unread)+' unread</button>').join(" ") || "No conversations yet." : "Conversations unavailable.";
          });
        } else if(window.SNAuth?.open) SNAuth.open();
      }
      if (act === "order-inbox" && vendor) vendorInbox(vendor.id);
      if (act === "order-seen") {
        listingAction({kind:"inbox",seen:id}).then(function(reply){if(reply?.ok) dismissDrawerPlacement();});
      }
      if (act === "review-listing" && vendor) {
        var ref = vendor.id;
        listingAction({kind:"review",vendor_ref:ref}).then(function(result) {
          if (vendor?.id !== ref) return;
          openSheet("Listing submissions", !result?.ok ? "Review unavailable." : result.requests.map(function(row) {
            return '<p>' + escHtml(row.kind + " · " + row.note) + '</p><button class="sheet-go" data-act="approve-listing" data-id="' +
              escHtml(row.id) + '">Approve after verification</button>';
          }).join("") || "No pending submissions.");
        });
      }
      if (act === "approve-listing" && vendor) {
        listingAction({kind:"approve",id:id,vendor_ref:vendor.id}).then(function(result) {
          openSheet("Listing review",result?.ok ? "Approved." : "Approval unavailable.");
        });
      }
      if ((act === "editor-add-item" || act === "editor-edit-item") && vendor) {
        var selectedShop=vendor;
        var previous=act==="editor-edit-item"?vendor.menu[i]:null;
        $("editor-item")?.remove();
        var anchor=t.closest(".profile-menu-item") || t.closest(".vendor-menu-controls") || t;
        anchor.insertAdjacentHTML("afterend",'<form id="editor-item" class="test-form"><label>Name<input class="field" name="product" required maxlength="80"></label><label>Description<textarea class="field" name="note" maxlength="300"></textarea></label><label>Preview picture<input class="field" name="image" type="file" accept="image/*"></label>' + offerTypeSelect(previous?.offer_type) +
          '<label>Price (AV€)<input class="field" name="price" type="number" min=".01" max="9999.99" step=".01" required></label><label>Volume (mL)<input class="field" name="volume" type="number" min="1" max="9999999"></label><label>Stock<input class="field" name="stock" type="number" min="0" max="99999" value="1" required></label><fieldset><legend>Available days</legend>' +
          ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day,idx)=>'<label><input type="checkbox" name="day" value="'+idx+'" checked> '+day+'</label>').join(" ") +
          '</fieldset><label>From<input class="field" type="time" lang="en-GB" name="from"></label><label>Until<input class="field" type="time" lang="en-GB" name="until"></label><button class="sheet-go">Save item</button><p role="status"></p></form>');
        $("editor-item").scrollIntoView({block:"nearest"});
                if(previous) {
          var fields=$("editor-item").elements;
          fields.product.value=previous.name;fields.price.value=previous.price;fields.stock.value=previous.quantity ?? 99;
          fields.volume.value=previous.volume_ml || "";
          fields.note.value=previous.note || "";
          fields.from.value=previous.from || "";fields.until.value=previous.until || "";
          Array.from(fields.day).forEach(day=>{day.checked=!previous.days || previous.days.includes(Number(day.value));});
        }
        $("editor-item").onsubmit=async function(e) {
          e.preventDefault();
          var form=e.currentTarget, submit=form.querySelector("button");
          if (submit.disabled) return;
          submit.disabled=true;
          var fields=form.elements, days=new FormData(form).getAll("day").map(Number);
          if (!days.length || !!fields.from.value !== !!fields.until.value) {
            submit.disabled=false;
            form.querySelector("p").textContent="Select days and fill both times, or leave both times blank for all day.";
            return;
          }
          var photo;
          try {photo=await menuPhoto(fields.image.files[0]) || previous?.photo || "";}
          catch (error) {submit.disabled=false;form.querySelector("p").textContent=error.message;return;}
          if (!form.isConnected || selectedShop!==vendor) return;
          var item=Object.assign({category:""},previous,{name:fields.product.value,price:Number(fields.price.value),quantity:Number(fields.stock.value),volume_ml:Number(fields.volume.value) || null,
            note:fields.note.value,photo,offer_type:fields.offer_type.value,from:fields.from.value,until:fields.until.value,days});
          var response=await fetchJson("/api/vendor-menu?vendor="+encodeURIComponent(selectedShop.id),{method:"POST",headers:{Authorization:"Bearer "+authToken(),"Content-Type":"application/json"},body:JSON.stringify({items:[item],index:previous?i:null,previous:previous})});
          if(response?.items && vendor===selectedShop){vendor.menu=response.items;vendor.menuStored=true;cart.items={};form.remove();renderVendorShop();}
          else {submit.disabled=false;form.querySelector("p").textContent="Could not save item.";}
        };
      }
      if (act === "invite-listing" && vendor) {
        var invite = location.origin + "/?listing=" + encodeURIComponent(vendor.id) + "&lat=" + vendor.lat + "&lng=" + vendor.lng;
        var message = "Review the SpaceNet listing for " + vendor.name + " and request ownership: " + invite;
        if (navigator.share) navigator.share({text:message}).catch(function(){});
        else location.href = "mailto:?subject=SpaceNet%20vendor%20invitation&body=" + encodeURIComponent(message);
      }
      if ((act === "claim-listing" || act === "suggest-item") && vendor && requireCheckoutSignIn()) {
        var shop = vendor;
        var claim = act === "claim-listing";
        openSheet(claim ? "Ownership review" : "Suggest menu item", '<form id="listing-request"><label>' +
          (claim ? "Business contact and evidence of ownership" : "Item name") +
          '<textarea class="field" required maxlength="1200"></textarea></label>' +
          (claim ? '' : '<label>Price in euros<input name="price" class="field" type="number" required min=".01" step=".01"></label><label>Menu source<input name="source" class="field" type="url"></label>') + '<button class="sheet-go">Submit for review</button><p role="status"></p></form>');
        $("listing-request").onsubmit = async function(e) {
          e.preventDefault();
          var form=e.currentTarget;
          var result=await listingAction({kind:claim?"claim":"menu",vendor_ref:shop.id,note:claim ? form.querySelector("textarea").value : JSON.stringify({name:form.querySelector("textarea").value,price:Number(form.elements.price.value),source:form.elements.source.value})});
          form.querySelector("p").textContent=result?.ok?"Submitted for review.":"Submission unavailable.";
        };
      }
      if (act === "home-update") hardReset();
      if (act === "home-install") openDeviceHub();
      if (act === "fleet-connect") openFleetConnection();
      if (act === "map-space-editor" && vendor) openMapSpaceEditor(vendor);
      if (act === "map-space-book" && vendor) openMapSpaceBooking(vendor);
      if (act === "map-space-bookings") {
        var shopWithSpaces=mapSpaceView?.shop || vendor;
        if (shopWithSpaces) openMapSpaceBookings(shopWithSpaces);
      }
      if (act === "storefront-settings" && vendor) openStorefrontSettings(vendor);
      if (act === "storefront-back" && vendor) openVendor(vendor);
      if (act === "storefront-book" && vendor) openStorefrontBooking(vendor);
      if (act === "storefront-bookings" && vendor) openStorefrontBookings(vendor);
      if (act === "storefront-pos" && vendor) openPosTill(vendor);
      if (act === "storefront-sales" && vendor) openPosHistory(vendor);
      if (act === "storefront-pickup" && vendor) openStorefrontPickup(vendor);
      if (act === "storefront-order" && vendor) resumeCheckout();
      if (act === "home-device") openDeviceSettings(id);
      if (act === "home-resources") $("sn-resources").click();
      if (act === "map-pin-settings") openPinSettings();
      if (act === "owner-gps-share") {
        locate(async point=>{
          var reply=await listingAction({kind:"fleet-client-position",position:point});
          say(reply?.ok?"Location shared with the owner for up to 20 minutes.":"Location sharing was unavailable.");
          if (reply?.ok) refreshFleetMap(true);
        });
      }
      if (act === "owner-gps-hide") listingAction({kind:"fleet-hide-client"}).then(result=>{
        say(result?.ok?"Stopped sharing your current location.":"Could not stop sharing. Try again.");
        refreshFleetMap(true);
      });
      if (act === "placement-close") dismissDrawerPlacement();
      if (drawerProfile && (act === "profile-orders" || act === "profile-page" || act === "profile-main")) {
        loadProfileOrders(drawerProfile.actor, act !== "profile-main", i);
        $("sheet").scrollTop = 0;
      }
      if (act === "checkout-driver" && SNAuth.user()?.roles?.some(role=>["admin","owner","super_admin"].includes(role))) {
        locate(function(point) {
          listPt=point; placeTestPin("driver"); dispatchFix=point;
          if (!enableDeliveryRole()) return;
          showDrawerPlacement("Delivery driver",'<p>'+ (offersArmed() ? "Checking for nearby orders." : "Turn Power on to receive the order.")+'</p>');
          refreshDispatch();
        });
      }
      if (act === "checkout-profile") openOwnProfile();
      if (act === "checkout-return") resumeCheckout();
      if (act === "profile-address") {
        var address = deliveryLocations().find(function (pin) { return pin.id === id; });
        if (address && vendor && cartSubtotal()) { deliverySelection.add(address.id); resumeCheckout(); }
        else if (address) { openCity(address); setDrawerHeight(collapsedDrawerH()); }
      }
      if (act === "profile-jump") jumpToProfileSection(id);
      if (act === "profile-close") {
        resetMapDrawer();
        $("sheet").scrollTop = 0;
        setDrawerHeight(collapsedDrawerH());
      }
      if (act === "profile-transactions") openTransactionHistory();
      if (act === "profile-sign-in" && window.SNAuth && SNAuth.open) SNAuth.open();
      if (act === "edit-test-menu") editTestMenu();
      if (act === "edit-test-vendor") editTestVendorProfile();
      if (act === "test-menu") renderVendorShop();
      if (act === "import-test-menu") importTestMenu();
      if (act === "menu-template") downloadMenuTemplate();
      if (act === "test-checkout") openTestCheckout();
      if (act === "history-sign-in") {
        try {
          sessionStorage.removeItem("sn:checkout-after-auth");
          sessionStorage.setItem("sn:history-after-auth", "1");
        } catch (err) {}
        if (window.SNAuth && SNAuth.open) SNAuth.open();
      }
      if (act === "checkout-sign-in") startCheckoutSignIn();
      if (act === "checkout-another-vendor") {
        dismissDrawerPlacement();
        if (!cityOn && vendor) openCity(vendor);
        setDrawerHeight(collapsedDrawerH());
        orderGuidance("Tap another vendor on the map to start a new order.");
      }
      if (act === "checkout-gps") {
        var owner=checkoutAccount(), field=t.closest("fieldset");
        if(!navigator.geolocation){orderGuidance("GPS unavailable. Place a delivery pin on the map.");return;}
        t.disabled=true;
        var useCheckoutLocation = point => {
          if(!field.isConnected || field.disabled || checkoutAccount()!==owner) return;
          nameDestination(point,"Current GPS location");
        };
        if (recentGpsFix && Date.now()-gpsFixAt < 30000) useCheckoutLocation(recentGpsFix);
        else navigator.geolocation.getCurrentPosition(pos=>useCheckoutLocation(recordGpsFix(pos.coords)),
          ()=>{t.disabled=false;orderGuidance("Location unavailable. Allow location access or place a pin.");},
          {enableHighAccuracy:true,timeout:10000,maximumAge:5000});
      }
      if (act === "checkout-new-client") beginDestinationPick();
      if (act === "checkout-cancel-client") { endDestinationPick(); resumeCheckout(); }
      if (act === "test-client") {
        deliverySelection = new Set([id]);
        if (vendor && cartSubtotal() > 0) resumeCheckout();
        else openSheet("Delivery address selected", '<p class="note">Tap a test vendor to add items.</p>');
      }
      if (act === "test-driver" && testOrder && !testOrder.accepted && !pendingOffer) {
        var driver = testOrder.drivers.find(function (row) { return row.id === id; });
        if (driver && offersArmed()) showTestOffer(testOrder, driver);
        else if (driver) openSheet("Offers are off", '<p class="note">Turn on power to receive the test offer.</p>');
      }
      if (act === "test-stage" && testOrder && testOrder.id === id && testOrder.accepted) {
        testOrder.stage++;
        if (testOrder.stage === testDeliveryStages.length) {
          closeOffer(testOrder.id);
          advanceTestOrder();
        } else paintActiveOfferCard(testOrder, "active");
      }
      if (act === "test-pin") { placeTestPin(t.getAttribute("data-role")); }
      if (act === "remove-test-pin") {
        if (drawerProfile && profileId(drawerProfile.actor) === id) {
          drawerProfile = null;
          setDrawerHeight(collapsedDrawerH());
        }
        updateTestPins(loadTestPins().filter(function (pin) { return pin.id !== id; }));
      }
      if (act === "quick-role" && drawerProfile?.actor.quick) placeTestPin(t.dataset.role, drawerProfile.actor);
      if (act === "quick-publish" && drawerProfile?.actor.role === "post") {
        var post = drawerProfile.actor, headline = $("quick-headline").value.trim();
        if (!headline) { $("quick-headline").focus(); return; }
        if (!signed()) { needLogin("Sign in to publish news."); return; }
        persistListing({id:post.id,kind:"post",name:headline,lat:post.lat,lng:post.lng});
      }
      if ((act === "driver-current" || act === "driver-pin") && checkoutAccount()) {
        var account = checkoutAccount();
        function usePosition(point, gps) {
          if (checkoutAccount() !== account || !point) return;
          selectedDriverPin = gps ? null : {lat:point.lat,lng:point.lng,accountId:account};
          recoveryWrite("driver-pin",account,selectedDriverPin);
          if (gps) { dispatchFix=point; ensureDriverGps(); }
          if (!enableDeliveryRole()) return;
          showDrawerPlacement("Delivery driver", '<p>'+ (offersArmed() ? "Ready for nearby orders." : "Turn power on to receive nearby orders.")+'</p>');
          refreshDispatch();
        }
        if (act === "driver-current") locate(point=>usePosition(point,true));
        else usePosition(loadTestPins().find(pin=>pin.id===id && pin.role==="driver" && (!pin.accountId || pin.accountId===account)),false);
      }
      if (act === "enable-delivery" && checkoutAccount()) {
        if (!enableDeliveryRole()) return;
        ensureDriverGps();
        openRadarTasks();
        refreshDispatch();
      }
      if (act === "insert-actor") { placeTestPin(t.dataset.role); if(t.dataset.role==="vendor") publishQuickVendor(); }
      if (act === "save-actor") { saveActor(t.getAttribute("data-role")); }
      if (act === "retry-verify") {
        var rn = t.getAttribute("data-role");
        var nm2 = t.getAttribute("data-name") || "";
        var gbp2 = $("sn-actor-gbp");
        if ($("sn-actor-name")) {} else {
          /* recreate name field value via attribute */
        }
        showDrawerPlacement("NAME · " + (rn === "delivery_services" ? "DELIVERY SERVICES" : String(rn || "").toUpperCase()),
          '<input id="sn-actor-name" class="field" value="' + String(nm2).replace(/"/g, "") + '" />' +
          (rn === "vendor" || rn === "delivery_services" ? '<input id="sn-actor-gbp" class="field" placeholder="Google Business Profile URL" value="' + String(gbp2 && gbp2.value || "").replace(/"/g, "") + '" />' : "") +
          '<button type="button" class="sheet-go primary" data-act="save-actor" data-role="' + rn + '">SAVE · VERIFY</button>');
      }
      if (act === "start-tx") { startTransaction(findActor(id)); }
      if (act === "peer-msg") { openPeerMessage(findActor(id) || peerThread); }
      if (act === "peer-send") { sendPeerMessage(id); }
      if (act === "drv-walk") {
        if (!vendor) return;
        if (here) setDrop(here);
        else locate(function (pt) { land(pt, false); setDrop(pt); });
      }
      if (act === "suggest") {
        var box = $("sn-suggest");
        var rows = box && box.__rows;
        var si = Number(t.getAttribute("data-i"));
        if (rows && rows[si]) {
          var sug = rows[si];
          if ($("q")) $("q").value = sug.name;
          if (box) box.hidden = true;
          hunt(sug.name);
        }
      }
      if (act === "decline") { declineOffer(id || offerActiveId); }
      if (act === "accept") { acceptOffer(id || offerActiveId); }
      if (act === "hop") {
        var hop = t.getAttribute("data-hop");
        var who = t.getAttribute("data-who");
        confirmHop(id, hop, who);
      }
      if (act === "close") { closePower(); closeSheet(); closeJobs(); }
      if (act === "reload") location.reload();
      if (act === "terms") location.href = "/terms.html";
      if (act === "apply-vendor" || act === "apply-driver") say("Apply after LOGIN. Notis activates.");
      if (act === "withdraw") say("Withdraw after a real job. PayPal on origin.");
      if (act === "vendor" && isFinite(i) && shops[i]) openVendor(shops[i]);
      if (act === "gpsdrop") {
        if (here) setDrop(here);
        else locate(function (pt) { land(pt, false); setDrop(pt); });
      }
      if (act === "pindrop") { closeSheet(); say("Long tap the map to pin the drop."); }
      if (act === "weather") { quoteOpts.rain = !quoteOpts.rain; showQuote(); }
      if (act === "floor") { quoteOpts.floor = !quoteOpts.floor; showQuote(); }
      if (act === "send") sendJob();
      if (act === "needlogin") { if (window.SNAuth && SNAuth.google) SNAuth.google(); else say("LOGIN to order."); }
      if (act === "add-eur") {
        var eurEl2 = $("sn-add-eur");
        var n2 = Number(String(eurEl2 && eurEl2.value || "").replace(",", ".").trim());
        topUp("paypal", n2);
      }
      if (act === "assign-drv") {
        if (!signed()) { say("LOGIN to assign a driver."); return; }
        if (!vendor) { say("Open a shop first."); return; }
        openSheet("DRIVER",
          '<p class="note">Notis is the live approved driver. Others after papers + contract.</p>' +
          '<button type="button" class="sheet-go primary" data-act="drv-notis">ASSIGN NOTIS</button>');
      }
      if (act === "drv-notis") {
        say("Assigned to drv-notis · " + ((vendor && vendor.name) || "shop") + ". Set drop, then send.");
      }
      if (act === "add-item" || act === "qty-plus" || act === "qty-minus") {
        var item = vendor && vendorMenu(vendor)[i];
        if (!item || (act !== "qty-minus" && !itemAvailable(item))) return;
        var orderComment = $("sn-order-comment");
        if (orderComment) cart.comment = orderComment.value;
        var qty = Math.max(0, Math.min(99, item.quantity, cartQty(i) + (act === "qty-minus" ? -1 : 1)));
        if (qty) cart.items[i] = qty;
        else delete cart.items[i];
        saveCheckoutDraft();
        if (t.hasAttribute("data-order") && cartSubtotal()) openOrderScreen();
        else renderVendorShop();
      }
      if (act === "open-order") resumeCheckout();
      if (act === "back-vendor") renderVendorShop();
      if (act === "pay-avc") payCartAvc();
      if (act === "resume-saved-checkout") continueRecoveredCheckout();
      if (act === "topup") {
        var eurEl = $("sn-add-eur");
        topUp(t.getAttribute("data-rail") || "paypal",eurEl?.value,t);
      }
      if (act === "peer-video") {
        var vid = findActor(id) || peerThread || vendor;
        if (!vid) { say("No peer."); return; }
        openSheet("VIDEO · " + String(vid.name || "peer").slice(0, 20).toUpperCase(),
          '<p class="note">Peer video call (WebRTC lean stub). Real media uses browser permissions. Messaging stays the support channel for peer issues.</p>' +
          '<button type="button" class="sheet-go primary" data-act="peer-video-start" data-id="' + (vid.id || id || "") + '">START VIDEO</button>' +
          '<button type="button" class="sheet-go" data-act="peer-msg" data-id="' + (vid.id || id || "") + '">MESSAGE INSTEAD</button>');
      }
      if (act === "peer-video-start") {
        say("Video call requested · peer notified on-device.");
        try {
          var box = JSON.parse(localStorage.getItem("sn:peer-msg") || "[]") || [];
          box.unshift({ id: "v" + Date.now().toString(36), to: id, text: "[VIDEO CALL]", kind: "video", t: Date.now() });
          localStorage.setItem("sn:peer-msg", JSON.stringify(box.slice(0, 200)));
        } catch (e) {}
      }
      if (act === "list-kinds") {
        openSheet("PLACE",
          '<button type="button" class="sheet-go" data-act="kind" data-k="shop">Shop</button>' +
          '<button type="button" class="sheet-go" data-act="kind" data-k="villa">Villa</button>' +
          '<button type="button" class="sheet-go" data-act="kind" data-k="hotel">Hotel</button>' +
          '<button type="button" class="sheet-go" data-act="kind" data-k="car">Rent a car</button>');
      }
      if (act === "kind") {
        var k = t.getAttribute("data-k") || "shop";
        openSheet(k.toUpperCase(),
          '<input id="sn-place-name" placeholder="Shop name" />' +
          '<input id="sn-place-phone" placeholder="Phone (optional)" />' +
          '<textarea id="sn-place-menu" placeholder="One product per line: Name | price | note"></textarea>' +
          '<button type="button" class="sheet-go" data-act="pick-photo">PHOTO</button>' +
          '<button type="button" class="sheet-go primary" data-act="save-place" data-k="' + k + '">LIST</button>');
      }
      if (act === "pick-photo") {
        var file = $("sn-file");
        if (file) file.click();
      }
      if (act === "save-place") {
        var kn = t.getAttribute("data-k") || "shop";
        var nmEl = $("sn-place-name");
        var phEl = $("sn-place-phone");
        var muEl = $("sn-place-menu");
        var nm = nmEl ? String(nmEl.value || "").trim() : "";
        var phone = phEl ? String(phEl.value || "").trim() : "";
        var rawMenu = muEl ? String(muEl.value || "") : "";
        var menu = rawMenu.split(/\n+/).map(function (line) {
          var p = line.split("|").map(function (x) { return x.trim(); });
          if (!p[0]) return null;
          return { name: p[0], price: p[1] || "", note: p[2] || "" };
        }).filter(Boolean);
        if (!nm) { say("Name the place."); return; }
        if (!listPt) { say("Hold the street first."); return; }
        persistListing({ id: "p" + Date.now().toString(36), kind: "shop", place: kn, name: nm, phone: phone, menu: menu, lat: listPt.lat, lng: listPt.lng });
        shops.unshift({ name: nm, lat: listPt.lat, lng: listPt.lng, kind: kn, phone: phone, menu: menu, src: "listed" });
        shops = uniqPlaces(shops);
        paintShopsOnMap();
        closeSheet();
        say(nm + " listed · " + menu.length + " product" + (menu.length === 1 ? "" : "s") + ".");
      }
      if (act === "list-drop") {
        if (!listPt) { say("Hold the street first."); return; }
        persistListing({ id: "d" + Date.now().toString(36), kind: "drop", name: "drop", lat: listPt.lat, lng: listPt.lng });
        drop = { lat: listPt.lat, lng: listPt.lng };
        closeSheet();
        say("Delivery location listed.");
      }
      if (act === "list-base") {
        if (!listPt) { say("Hold the street first."); return; }
        persistListing({ id: "b" + Date.now().toString(36), kind: "driver", name: "base", lat: listPt.lat, lng: listPt.lng });
        closeSheet();
        say("Driver base listed.");
      }
      if (act === "list-post") {
        var titleEl = $("sn-post-name");
        var title = titleEl ? String(titleEl.value || "").trim() : "";
        if (!title) { say("Name the post."); return; }
        if (!listPt) { say("Hold first."); return; }
        persistListing({ id: "g" + Date.now().toString(36), kind: "post", name: title, lat: listPt.lat, lng: listPt.lng, place: listAlt });
        closeSheet();
      }
      if (act === "request-support") openSupportRequest();
      if (act === "system-status") systemStatus();
      if (act === "repair-layout") { repairLayout(); systemStatus(); }
      if (act === "retry-delivery") retryDeliveryConnection();
      if (act === "claim-matches") openClaimMatches(false);
      if (act === "claim-match") requestBusinessClaim(id,t);
      if (act === "cv") confirmJob(id, "vendor");
      if (act === "cd") confirmJob(id, "driver");
      if (act === "cc") confirmJob(id, "client");
      if (act === "next") advanceStage(id);
      if (act === "pay") payJob(id);
    });
    setInterval(()=>{if ($("drawer").classList.contains("open")) paintNavigationClock();},1000);
  }
  function openDeposit() {
    var money = $("sn-money");
    if (money) money.click();
  }
  function addFunds(eur) { topUp("paypal", eur); }
  function evolve(patch) {
    if (!patch || typeof patch !== "object") return;
    var keys = ["huntCap", "voice", "tip", "vip", "floor"];
    keys.forEach(function (k) {
      if (patch[k] == null) return;
      try { localStorage.setItem("sn:rule:" + k, String(patch[k])); } catch (e) {}
    });
    say("Rules updated.");
  }
  /* Sky applet removed from lean stamp chrome (no #sn-sky* nodes). Stubs keep call sites safe. */
  var SKY = [];
  function closeSky() { skyOn = false; }
  function openSky() { skyOn = false; }
  function drawSky() {}
  function bindSky() {}

  function createMapWorkspace({ request, account, escape, formatDate, openDrawer, openPeer, openAccount, refreshAccount, pickPoint, locate, showVendor, showOrder, updateVendor }) {
    var conversation = null;
    var roleState = null;
    var call = null;
    var callBusy = false;
    var incoming = [];
    var incomingBusy = false;
    var recording = null;
    var callPanel = document.getElementById("sn-map-call");
    var labels = { vendor: "Vendor", driver: "Delivery driver", ambassador: "Ambassador", owner: "Owner", support: "Support" };
    var finishStates = ["declined", "ended", "failed", "missed"];

    function button(text, action, data) {
      return '<button class="sheet-go" type="button" data-workspace="' + action + '"' +
        (data ? ' data-value="' + escape(data) + '"' : "") + ">" + escape(text) + "</button>";
    }

    function section(target, name) {
      if (!target) return "";
      if (!account()) return '<section class="profile-section"><h3>Messaging</h3>' + button("Sign in to message", "account") + "</section>";
      return '<section class="profile-section" id="map-conversation" data-peer="' + escape(target.peer || "") +
        '" data-vendor="' + escape(target.vendor || "") + '" data-name="' + escape(name || "") +
        '"><h3>Messages and calls</h3><p class="note" role="status">Loading conversation…</p>' +
        '<button type="button" class="sheet-go" hidden data-workspace="older">Earlier activity</button>' +
        '<div class="map-chat-history" role="log"></div><div class="map-chat-controls" hidden>' +
        button("Voice call", "call-start", "voice") + button("Video call", "call-start", "video") + button("Record voice message", "record") +
        '<form data-workspace-form="message"><label>Message<textarea name="text" class="field" maxlength="1000" required></textarea></label>' +
        '<button type="submit" class="sheet-go primary">Send message</button></form></div></section>';
    }

    function conversationRoot() { return document.getElementById("map-conversation"); }

    function resetConversation() {
      if (recording) stopRecording(false);
      conversation = null;
    }

    function syncConversation() {
      var root = conversationRoot();
      if (!root || !account()) { resetConversation(); return; }
      if (conversation?.account === account() && conversation.root === root) return;
      var key = (root.dataset.vendor || root.dataset.peer) + ":" + account();
      if (conversation?.key === key) {
        conversation.root = root;
        root.querySelector("textarea").value = conversation.draft || "";
        paintConversation(conversation);
        return;
      }
      resetConversation();
      conversation = { root, key, account: account(), rows: new Map(), draft: "", status: "Loading conversation…",
        target: root.dataset.vendor ? { vendor: root.dataset.vendor } : { peer: root.dataset.peer } };
      loadConversation();
    }

    function paintConversation(current) {
      if (conversation !== current || !current.root.isConnected) return;
      var box = current.root;
      var rows = [...current.rows.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
      var html = rows.map(function (row) {
        var when = '<time datetime="' + escape(row.created_at) + '">' + escape(formatDate(row.created_at)) + "</time>";
        var title = row.outgoing ? "You" : box.dataset.name || "Received";
        var body = row.kind === "voice" ? button("Play voice message", "voice-read", row.id) :
          row.kind === "call" ? escape((row.mode === "video" ? "Video" : "Voice") + " call · " + row.state +
            (row.ended_at ? " · " + formatDate(row.ended_at) : "")) : escape(row.body);
        return '<div class="profile-entry"><b>' + escape(title) + "</b> " + when + "<p>" + body + "</p></div>";
      }).join("") || (current.linked ? '<p class="note">No messages or calls yet.</p>' : "");
      var log = box.querySelector('[role="log"]');
      if (log.dataset.content !== html) { log.innerHTML = html; log.dataset.content = html; }
      box.querySelector('[role="status"]').textContent = current.status || "";
      box.querySelector(".map-chat-controls").hidden = !current.linked;
      box.querySelector('[data-workspace="older"]').hidden = !current.more;
    }

    async function loadConversation(action, fields, older) {
      var current = conversation;
      if (!current || current.account !== account()) return false;
      if (current.busy) {
        if (!action || older) return false;
        await current.busy;
        if (current !== conversation) return false;
      }
      var release;
      current.busy = new Promise(resolve=>{release=resolve;});
      var oldest = older && [...current.rows.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id))[0];
      try {
        var data = await request({ kind: action || "map-conversation", ...current.target, ...fields,
          ...(oldest ? { before: oldest.created_at, before_id: oldest.id } : {}) });
        if (current !== conversation) return false;
        current.linked = data?.linked === true || (!data?.ok && current.linked);
        current.status = !data?.ok ? "Could not sync. Try again." : data.linked ? "" :
          current.target.vendor ? "This listing has no connected vendor account." : "Messaging is available to connected accounts.";
        if (data?.rows) {
          data.rows.forEach(row => current.rows.set(row.id, row));
          if (older || current.more === undefined) current.more = data.rows.length >= 50;
        }
        paintConversation(current);
        return !!data?.linked;
      } finally { current.busy = null; release(); }
    }

    async function readVoice(control) {
      var current = conversation;
      control.disabled = true;
      var result = await request({ kind: "map-voice-read", ...current.target, id: control.dataset.value });
      if (conversation !== current) return;
      if (!result?.media || !/^data:audio\/(webm|ogg|mp4|aac|mpeg)(;codecs=[\w.-]+)?;base64,/.test(result.media)) {
        control.disabled = false;
        current.status = "Could not load this recording.";
        paintConversation(current);
        return;
      }
      var audio = document.createElement("audio");
      audio.controls = true;
      audio.src = result.media;
      control.replaceWith(audio);
      audio.play().catch(() => {});
    }

    function stopRecording(send) {
      if (!recording) return;
      var active = recording;
      clearTimeout(active.timer);
      recording = null;
      active.send = send;
      if (active.recorder.state !== "inactive") active.recorder.stop();
      active.control.textContent = "Record voice message";
    }

    async function startRecording(control) {
      if (recording) { stopRecording(true); return; }
      var current = conversation;
      control.disabled = true;
      var stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (current !== conversation) { stream.getTracks().forEach(track => track.stop()); return; }
        var mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
        var recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
        var active = { recorder, control, chunks: [] };
        recorder.ondataavailable = e => { if (e.data.size) active.chunks.push(e.data); };
        recorder.onstop = function () {
          stream.getTracks().forEach(track => track.stop());
          if (!active.send || current !== conversation) return;
          var blob = new Blob(active.chunks, { type: recorder.mimeType.split(";")[0] });
          if (blob.size < 25 || blob.size > 475000) {
            current.status = "Record a shorter voice message and try again.";
            paintConversation(current);
            return;
          }
          var reader = new FileReader();
          reader.onload = async function () {
            if (current === conversation) await loadConversation("map-voice", { media: reader.result });
          };
          reader.readAsDataURL(blob);
        };
        recorder.start();
        active.timer = setTimeout(() => stopRecording(true), 25000);
        recording = active;
        control.textContent = "Stop and send";
        current.status = "Recording · up to 25 seconds";
        paintConversation(current);
      } catch {
        stream?.getTracks().forEach(track => track.stop());
        current.status = "Microphone unavailable. Check browser permission.";
        paintConversation(current);
      } finally { control.disabled = false; }
    }

    function callMessage(message) {
      callPanel.querySelector('[role="status"]').textContent = message || "";
    }

    function paintCallPanel() {
      var controls = callPanel.querySelector(".map-call-actions");
      var wasHidden=callPanel.hidden;
      callPanel.hidden = !call && !incoming.length;
      if (wasHidden && !callPanel.hidden && !pickingDestination && !drawerPointPicker) {
        setDrawerHeight(Math.max(drawerH,Math.round(innerHeight/3)));
      }
      if (call) {
        controls.innerHTML = button("End call", "call-end");
        var video = callPanel.querySelector("video");
        video.hidden = call.mode !== "video";
        if (call.remote && video.srcObject !== call.remote) video.srcObject = call.remote;
        var audio = callPanel.querySelector("audio");
        if (call.remote && call.mode === "voice" && audio.srcObject !== call.remote) audio.srcObject = call.remote;
      } else {
        callPanel.querySelector("video").hidden = true;
        controls.innerHTML = incoming.map(row => "<p>" + escape(row.name) + " · " + escape(row.mode) + " call " +
          button("Answer", "call-answer", row.id) + button("Decline", "call-decline", row.id) + "</p>").join("");
        callMessage("");
      }
    }

    function endLocalCall() {
      var active = call;
      call = null;
      if (!active) return;
      active.stream?.getTracks().forEach(track => track.stop());
      active.pc.close();
      ["video", "audio"].forEach(tag => { callPanel.querySelector(tag).srcObject = null; });
      paintCallPanel();
      loadConversation();
    }

    async function endCall(failed) {
      var id = call?.id;
      endLocalCall();
      if (id) await request({ kind: "map-call-end", id, failed: !!failed });
      loadConversation();
    }

    async function createPeer(mode, id) {
      var current = account(), stream;
      var config = await request({ kind: "map-call-config" });
      if (current !== account()) throw Error("Account changed");
      var iceServers = config?.iceServers?.length ? config.iceServers : [{ urls: "stun:stun.l.google.com:19302" }];
      var pc = new RTCPeerConnection({ iceServers });
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === "video" }); }
      catch (error) { pc.close(); throw error; }
      if (current !== account()) { stream.getTracks().forEach(track => track.stop()); pc.close(); throw Error("Account changed"); }
      var active = { pc, stream, mode, id, account: current };
      call = active;
      stream.getTracks().forEach(track => pc.addTrack(track, stream));
      pc.ontrack = function (e) {
        active.remote = e.streams[0];
        if (active === call) paintCallPanel();
      };
      pc.onconnectionstatechange = function () {
        if (active !== call) return;
        if (pc.connectionState === "connected") {
          callMessage(mode === "video" ? "Video call connected" : "Voice call connected");
          if (active.id) request({ kind: "map-call-connect", id: active.id });
        } else if (pc.connectionState === "failed") endCall(true);
        else if (pc.connectionState === "disconnected") callMessage("Connection interrupted…");
      };
      paintCallPanel();
      return active;
    }

    async function localSdp(pc, description) {
      await pc.setLocalDescription(description);
      if (pc.iceGatheringState !== "complete") await new Promise(function (resolve) {
        var timer = setTimeout(done,7000);
        function done() { clearTimeout(timer); pc.removeEventListener("icegatheringstatechange", changed); resolve(); }
        function changed() { if (pc.iceGatheringState === "complete") done(); }
        pc.addEventListener("icegatheringstatechange", changed);
      });
      var sdp = pc.localDescription.sdp;
      if (!/^a=candidate:/m.test(sdp)) throw Error("call_relay_unavailable");
      return sdp;
    }

    async function startCall(mode, invitation) {
      if (call || callBusy || !account() || (!invitation && !conversation?.linked)) return;
      callBusy = true;
      var target = conversation?.target;
      var active;
      try {
        var pending;
        if (invitation) {
          pending = (await request({ kind: "map-call-status", id: invitation }))?.call;
          if (pending?.state !== "ringing") { await pollCalls(); return; }
        }
        active = await createPeer(pending?.mode || mode, pending?.id);
        callMessage(pending ? "Connecting…" : "Preparing call…");
        if (pending) {
          incoming = incoming.filter(row => row.id !== invitation);
          await active.pc.setRemoteDescription({ type: "offer", sdp: pending.offer });
          active.remoteSet = true;
          var answer = await localSdp(active.pc, await active.pc.createAnswer());
          if (call !== active) return;
          var accepted = await request({ kind: "map-call-answer", id: invitation, sdp: answer });
          if (accepted?.call?.state !== "connecting") throw Error("Unable to answer");
        } else {
          var offer = await localSdp(active.pc, await active.pc.createOffer());
          if (call !== active) return;
          var placed = await request({ kind: "map-call-start", mode, sdp: offer, ...target });
          if (!placed?.id) throw Error("Unable to start call");
          active.id = placed.id;
          if (call !== active) { await request({ kind: "map-call-end", id: active.id }); return; }
          callMessage("Ringing…");
        }
      } catch (error) {
        if (active === call) await endCall(true);
        if (conversation) {
          conversation.status = error.message === "call_relay_unavailable" ?
            "No call connection is available on this network." :
            "Could not connect. Check microphone and camera permissions and try again.";
          paintConversation(conversation);
        }
      } finally { callBusy = false; }
    }

    async function pollCalls() {
      var current = account();
      if (!current) { incoming = []; endLocalCall(); paintCallPanel(); return; }
      if (incomingBusy || callBusy) return;
      incomingBusy = true;
      try {
        var active = call;
        if (active?.id) {
          var state = (await request({ kind: "map-call-status", id: active.id }))?.call;
          if (active !== call) return;
          if (!state) return;
          if (finishStates.includes(state.state)) { endLocalCall(); return; }
          if (state.answer && !active.remoteSet) {
            await active.pc.setRemoteDescription({ type: "answer", sdp: state.answer });
            active.remoteSet = true;
            callMessage("Connecting…");
          }
          if (state.state === "connecting" && Date.now() - Date.parse(state.created_at) > 95000) await endCall(true);
          return;
        }
        var data = await request({ kind: "map-calls-incoming" });
        if (account() !== current || !data?.ok) return;
        var previous = incoming.map(row => row.id).join(",");
        incoming = data.rows || [];
        if (incoming.map(row => row.id).join(",") !== previous) paintCallPanel();
      } catch { if (call) await endCall(true); }
      finally { incomingBusy = false; }
    }

    function rolesMarkup(active, person) {
      var saved = roleState?.account === account() ? roleState : null;
      return '<section class="profile-section"><h3>Roles</h3><div class="home-roles">' +
        Object.entries(labels).map(function ([role,label]) {
          var status = saved?.roles.find(row => row.role === role)?.state;
          var subtitle = role === "vendor" ? saved?.vendor ? "Manage listing" : "Set up listing" :
            role === "owner" ? active.owner || saved?.owner ? "Activity and approvals" : "Reserved" :
            status === "requested" ? "Contract requested" : Object.hasOwn(active,role) ? active[role] ? "On duty" : "Off duty" : "Request contract";
          return '<button type="button" class="sheet-go" data-workspace="role" data-value="' + role +
            '"' + (role === "owner" && !(active.owner || active.admin || person.creator || saved?.owner) ? " disabled" : "") +
            '><span>' + label + '</span><small>' + subtitle + "</small></button>";
        }).join("") + "</div></section>";
    }

    async function loadRoles(force) {
      var me = account();
      if (!me || (!force && roleState?.account === me)) return;
      roleState = { account: me, roles: [] };
      var data = await request({ kind: "map-role-list" });
      if (account() !== me || !data?.ok) return;
      roleState = { ...data, account: me, roles: data.roles || [] };
      if (document.querySelector(".drawer-profile [data-workspace=role]")) openAccount();
    }

    var contractLinks = '<p><a class="sheet-go" href="/downloads/spacenet-symfonitiko-parochis-ypiresion.txt" download>Greek service agreement draft</a> ' +
      '<a class="sheet-go" href="https://docs.gov.gr/" target="_blank" rel="noopener">Greek digital signing service</a></p>';
    function roleRequest(role, person) {
      var existing = roleState?.account === account() && roleState.roles.find(row => row.role === role);
      if (existing?.state === "approved") { refreshAccount(); return; }
      if (existing?.state === "requested" && roleState.founder) {
        openPeer({ peer: roleState.founder }, "SpaceNet owner", contractLinks);
        return;
      }
      var prompt = { driver: "Service area, availability and vehicle type", ambassador: "Area, languages and proposed services",
        support: "Availability, languages and support experience" }[role];
      openDrawer(labels[role], contractLinks + '<form data-workspace-form="role" data-value="' + role + '">' +
        '<label>Legal name<input class="field" name="name" required minlength="2" maxlength="120" value="' + escape(person.name || "") + '"></label>' +
        '<label>Contact email or phone<input class="field" name="contact" required minlength="5" maxlength="200" value="' + escape(person.email || "") + '"></label>' +
        '<label>' + prompt + '<textarea class="field" name="details" required minlength="10" maxlength="1200"></textarea></label>' +
        '<button class="sheet-go primary">Message owner and request contract</button><p role="status"></p></form>');
    }

    async function supportDesk() {
      if (!account()) { openAccount(); return; }
      openDrawer("Support",'<div id="map-support-results"><p role="status">Loading support requests…</p></div>');
      var root = document.getElementById("map-support-results"), me = account();
      var [reply, roles] = await Promise.all([request({ kind:"map-support-list" }),request({ kind:"map-role-list" })]);
      if (!root?.isConnected || me !== account()) return;
      if (!reply?.ok) { root.textContent = "Support is unavailable. Try again."; return; }
      root.supportCases=roles?.owner===true ? reply.cases : [];
      root.innerHTML = '<button class="sheet-go primary" data-act="request-support">Request support</button>' +
        (roles?.owner===true ? button("System status","support-status") : "") +
        '<h3>' + (reply.staff ? "Support queue" : "Your support requests") + '</h3>' +
        (reply.cases.map(function (row) {
          var peer = row.requester === me ? row.agent : row.requester;
          return '<article class="profile-entry"><b>' + escape(row.subject) + '</b><p>' + escape(row.body) +
            '</p><p class="note">' + escape(row.state + " · " + formatDate(row.created_at) + (row.requester ? "" : " · Guest")) + '</p>' +
            (reply.staff && row.state === "open" && row.requester && row.requester !== me ? button("Accept request","support-claim",row.id) : "") +
            (row.agent && peer && (row.requester === me || row.agent === me) ?
              button("Open request","support-peer",JSON.stringify({peer,label:row.subject})) : "") +
            (row.state !== "closed" && (row.requester === me || row.agent === me || roles?.owner===true) ? button("Close request","support-close",row.id) : "") +
            (roles?.owner===true ? button("Copy for Codex","support-copy",row.id)+'<p class="note" role="status"></p>' : "") +
            '</article>';
        }).join("") || "<p>No support requests.</p>");
    }

    var vendorDraft = null;
    function vendorFields(point) {
      var draft = vendorDraft || {};
      var field = (name, label, attrs) => '<label>' + label + '<input class="field" name="' + name + '" ' + attrs +
        ' value="' + escape(draft[name] || "") + '"></label>';
      return '<form data-workspace-form="vendor" data-lat="' + point.lat + '" data-lng="' + point.lng + '">' +
        '<p class="note">Pin at ' + point.lat.toFixed(5) + ", " + point.lng.toFixed(5) + "</p>" +
        button("Move pin", "vendor-capture") +
        field("name", "Business name", "required minlength=2 maxlength=100") +
        field("category", "Type of business", "required minlength=2 maxlength=60") +
        field("phone", "Business phone", "type=tel required minlength=7 maxlength=35") +
        field("website", "Website", "type=url maxlength=400") +
        '<h3>First offer</h3>' + field("item", "Name", "required maxlength=80") + offerTypeSelect(draft.offer_type) +
        field("note", "Description", "maxlength=300") + '<label>Preview picture<input name="image" type="file" accept="image/*"></label>' +
        (draft.photo ? '<p class="note">Preview picture ready.</p>' : '') +
        field("price", "Price (AV€)", 'type=number min=0.01 max=9999.99 step=0.01 required') +
        '<fieldset><legend>Available days</legend>' + ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day,i)=>
          '<label><input type="checkbox" name="days" value="' + i + '"' + (!draft.days || draft.days.includes(String(i)) ? " checked" : "") + '> ' + day + '</label>').join(" ") + '</fieldset>' +
        field("from", "From", "type=time required") + field("until", "Until", "type=time required") +
        '<button class="sheet-go primary">Publish listing</button><p role="status"></p></form>';
    }

    function getVendorPoint() {
      openDrawer("Vendor location", '<p>Choose where you sell your products or services.</p>' +
        button("Pick on the map", "vendor-pick") + button("Use current GPS location", "vendor-gps"));
    }

    async function vendorRole() {
      var ref = roleState?.account === account() && roleState.vendor;
      if (!ref) { vendorDraft = { from: "09:00", until: "17:00" }; getVendorPoint(); return; }
      var data = await request({ kind: "map-vendor-location", vendor: ref });
      if (data?.ok) showVendor(data.vendor);
    }

    function correctionFields(vendor, position, draft, status) {
      var attrs = Object.entries({ id:vendor.id, lat:position.lat, lng:position.lng, category:vendor.category || "" })
        .map(([k,v]) => ' data-' + k + '="' + escape(v) + '"').join("");
      var fields = [["name","Business name",100],["phone","Phone",35],["website","Website URL",400],
        ["email","Email",200],["street","Street address",250],["hours","Opening hours",200]];
      return '<form data-workspace-form="correction"' + attrs + '><p class="note">Pin at ' + position.lat.toFixed(5) + ", " + position.lng.toFixed(5) + "</p>" +
        button("Correct location on map", "correction-point") + fields.map(([key,label,max]) =>
          '<label>' + label + '<input class="field" name="' + key + '" maxlength="' + max + '" value="' +
          escape(draft[key] || "") + '"' + (key === "name" ? " required" : "") + '></label>').join("") +
        '<button class="sheet-go primary">Save map correction</button><p role="status">' + escape(status || "") + '</p></form>';
    }

    function openCorrection(vendor) {
      if (!account()) { openAccount(); return; }
      openDrawer("Correct map listing", correctionFields(vendor,vendor,{...vendor,street:vendor.streetAddress}));
    }

    async function adminActivity(params) {
      var me = account();
      openDrawer("SpaceNet activity", '<div id="map-admin-results" role="status">Loading activity…</div>');
      var root = document.getElementById("map-admin-results");
      var data = await request({ kind: "map-admin-activity", ...params });
      if (me !== account() || !root?.isConnected) return;
      if (!data?.ok) { root.textContent = "Activity unavailable."; return; }
      var attention=data.orders.filter(row=>["pickup","payment_failed","cancelled","expired"].includes(row.state));
      var openTickets=(data.support || []).filter(row=>row.state!=="closed").length;
      root.innerHTML = "<h3>Needs attention</h3>" +
        '<p>'+attention.length+' of the '+data.orders.length+' displayed orders need review. '+openTickets+' support requests are open in recent activity.</p>'+
        '<button class="sheet-go" data-act="system-status">System status</button>' +
        '<button class="sheet-go" data-act="retry-delivery">Retry delivery connection</button>' +
        attention.map(row=>button((row.vendor?.name || "Order")+" · "+trackingText(row),"admin-order",row.id)).join("")+
        "<h3>Delivery activity</h3>" + data.orders.map(row =>
        button((row.vendor?.name || "Order") + " · " + row.state + " · " + formatDate(row.created), "admin-order", row.id)).join("") +
        (data.orders.length === 30 ? button("Older deliveries", "admin-older", JSON.stringify(data.orders.at(-1))) : "") +
        '<h3>Accounts</h3><form data-workspace-form="accounts"><label>Find an account<input class="field" name="query" maxlength="100"></label><button class="sheet-go">Search</button></form>' +
        data.accounts.map(row => "<p>" + escape(row.name) + " · " + (row.last_sign_in_at ? "Last sign-in " + escape(formatDate(row.last_sign_in_at)) : "No recorded sign-in") + "</p>").join("") +
        "<h3>Contract requests</h3>" + (data.roles.map(row => '<article class="profile-entry"><b>' + escape(row.applicant + " · " + labels[row.role]) +
          "</b><p>" + escape(row.contact + " · " + row.details) + "</p>" + (data.canApprove ?
            button("Open conversation", "admin-peer", JSON.stringify({ peer: row.account, name: row.applicant })) +
            '<form data-workspace-form="approve-role" data-account="' + escape(row.account) + '" data-role="' + escape(row.role) +
            '"><label>Verified signed agreement reference<input class="field" name="reference" required minlength="6" maxlength="200"></label><button class="sheet-go">Approve role</button><p role="status"></p></form>' : "") +
          "</article>").join("") || "<p>No pending requests.</p>") +
        "<h3>Map corrections</h3>" + (data.corrections.map(row => '<article class="profile-entry"><b>' + escape(row.patch.name) + "</b><p>" +
          escape([row.patch.street,row.patch.phone,row.patch.website,row.patch.email,row.patch.hours,row.patch.lat + ", " + row.patch.lng].filter(Boolean).join(" · ")) +
          "</p>" + button("Approve correction", "approve-correction", row.id) + "</article>").join("") || "<p>No corrections to review.</p>");
      if (data.support?.length) root.insertAdjacentHTML("beforeend","<h3>Support activity</h3>" + data.support.map(row =>
        "<p>" + escape(row.subject + " · " + row.state + " · " + formatDate(row.created_at)) + "</p>").join(""));
      root.adminOrders = data.orders;
    }

    async function submit(event) {
      var form = event.target;
      var action = form.dataset.workspaceForm;
      if (!action) return;
      event.preventDefault();
      var data = new FormData(form), fields = Object.fromEntries(data);
      var send = form.querySelector("button:not([type=button])");
      var status = form.querySelector('[role="status"]');
      if (send) send.disabled = true;
      try {
        if (action === "message") {
          if (await loadConversation("map-message", { text: fields.text })) {
            if (conversation) { conversation.draft = ""; conversation.root.querySelector("textarea").value = ""; }
          }
          return;
        }
        if (action === "accounts") { adminActivity({ account_query: fields.query }); return; }
        var reply;
        if (action === "role") {
          reply = await request({ kind: "map-role-request", role: form.dataset.value, ...fields });
          if (reply?.ok && form.isConnected) {
            roleState = null;
            openPeer({ peer: reply.peer }, "SpaceNet owner", contractLinks);
          }
        } else if (action === "vendor") {
          var days = data.getAll("days").map(Number);
          if (!days.length) { status.textContent = "Select at least one day."; return; }
          var { item, note, image, price, from, until, offer_type, ...business } = fields;
          var photo;
          try {photo=await menuPhoto(image) || vendorDraft?.photo || "";}
          catch (error) {status.textContent=error.message;return;}
          if (!form.isConnected) return;
          reply = await request({ kind: "map-vendor-save", ...business, lat: +form.dataset.lat, lng: +form.dataset.lng,
            item: { name: item, note, photo, price, from, until, days, offer_type } });
          if (reply?.vendor && form.isConnected) {
            var saved = await request({ kind: "map-vendor-location", vendor: reply.vendor });
            if (saved?.ok && form.isConnected) { roleState = null; showVendor({ ...saved.vendor, ...business }); }
          }
        } else if (action === "approve-role") {
          reply = await request({ kind: "map-role-approve", role: form.dataset.role, account: form.dataset.account, reference: fields.reference });
          if (reply?.ok && form.isConnected) { adminActivity(); return; }
        } else if (action === "correction") {
          var patch = { ...fields, lat: +form.dataset.lat, lng: +form.dataset.lng, category: form.dataset.category };
          reply = await request({ kind: "map-correction", vendor: form.dataset.id, patch });
          if (reply?.applied && form.isConnected) updateVendor({ ...patch, id: form.dataset.id });
          if (status) status.textContent = reply?.applied ? "Correction applied." : reply?.ok ? "Correction saved for review." : "Could not save. Check the details and retry.";
          return;
        }
        if (!reply?.ok && status) status.textContent = "Could not save. Check the details and retry.";
      } finally { if (send) send.disabled = false; }
    }

    async function click(event, activeRoles, user, toggleRole) {
      var control = event.target.closest("[data-workspace]");
      if (!control) return;
      var action = control.dataset.workspace, value = control.dataset.value;
      if (action === "account") openAccount();
      else if (action === "older") loadConversation(null, null, true);
      else if (action === "record") startRecording(control);
      else if (action === "voice-read") readVoice(control);
      else if (action === "call-start") startCall(value);
      else if (action === "call-answer") startCall(null, value);
      else if (action === "call-end") endCall(false);
      else if (action === "call-decline") { await request({ kind:"map-call-end", id:value }); pollCalls(); }
      else if (action === "role") {
        if (!user) { openAccount(); return; }
        if (value === "owner") adminActivity();
        else if (value === "vendor") vendorRole();
        else if (value === "support" && Object.hasOwn(activeRoles,value)) supportDesk();
        else if (Object.hasOwn(activeRoles,value)) { toggleRole(value); openAccount(); }
        else roleRequest(value,user);
      } else if (action === "vendor-capture") {
        var form=control.form, data = new FormData(form);
        try {
          var photo=await menuPhoto(data.get("image")) || vendorDraft?.photo || "";
          if (!form.isConnected) return;
          vendorDraft = { ...Object.fromEntries(data), days: data.getAll("days"),photo };
          getVendorPoint();
        } catch (error) {form.querySelector('[role="status"]').textContent=error.message;}
      } else if (action === "vendor-pick" || action === "vendor-gps") {
        var finish = point => openDrawer("Set up vendor", vendorFields(point));
        if (action === "vendor-pick") pickPoint("Tap the map to place your vendor",finish);
        else locate(finish);
      } else if (action === "correction-point") {
        var form = control.form, data = Object.fromEntries(new FormData(form));
        var vendor = { id: form.dataset.id, category: form.dataset.category };
        pickPoint("Tap the corrected location", point => openDrawer("Correct map listing",correctionFields(vendor,point,data)));
      } else if (action === "admin-order") {
        var row = document.getElementById("map-admin-results")?.adminOrders.find(row => row.id === value);
        if (row) showOrder(row);
      } else if (action === "admin-older") {
        var last = JSON.parse(value);
        adminActivity({ before: last.created, before_id: last.id });
      } else if (action === "admin-peer") {
        var peer = JSON.parse(value);
        openPeer({ peer: peer.peer }, peer.name, contractLinks);
      } else if (action === "support-claim" || action === "support-close") {
        control.disabled = true;
        var reply = await request({ kind:"map-" + action, id:value });
        if (reply?.ok && control.isConnected) supportDesk();
        else control.disabled = false;
      } else if (action === "support-peer") {
        var thread = JSON.parse(value);
        openPeer({peer:thread.peer},thread.label,button("Back to Support","support-desk"));
      } else if (action === "support-status") systemStatus();
      else if (action === "support-copy") {
        var row=$("map-support-results")?.supportCases.find(row=>row.id===value);
        if (!row) return;
        var receipt=control.parentElement.querySelector('[role="status"]');
        try {
          await navigator.clipboard.writeText([
            "Astranov.eu support request "+row.id, row.subject, row.body,
            "Reported "+formatDate(row.created_at)
          ].join("\n"));
          receipt.textContent="Copied. Paste the report in your Codex chat.";
        } catch (error) { receipt.textContent="Clipboard access is unavailable."; }
      } else if (action === "support-desk") supportDesk();
      else if (action === "approve-correction") {
        control.disabled = true;
        var data = await request({ kind:"map-correction-approve", id:value });
        if (data?.ok && control.isConnected) adminActivity();
        else control.disabled = false;
      }
    }

    document.addEventListener("input", function (event) {
      if (conversation?.root.contains(event.target) && event.target.name === "text") conversation.draft = event.target.value;
    });
    setInterval(function () {
      if (!account()) return;
      if (!document.hidden && conversation?.root.isConnected && !recording) loadConversation();
      pollCalls();
    }, 3500);

    function signOut() {
      roleState = null;
      resetConversation();
      incoming = [];
      endLocalCall();
      paintCallPanel();
    }

    return { section, syncConversation, resetConversation, rolesMarkup, loadRoles, roleRequest, submit, click, openCorrection, supportDesk, signOut };
  }

  var deferredBuild = "";
  var offlineInstall = false;
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
  });
  window.addEventListener("appinstalled", function () {
    offlineInstall = true;
    if ($("sn-device-mesh")) openDeviceHub();
  });
  function runningInstalled() {
    return offlineInstall || navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  }
  function deviceFormFactor() {
    var ua = navigator.userAgent || "";
    if (/iPad|Tablet/i.test(ua) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1 ||
        /Android/i.test(ua) && !/Mobile/i.test(ua)) return "tablet";
    if (navigator.userAgentData?.mobile || /Mobile|iPhone/i.test(ua)) return "phone";
    return "desktop";
  }
  function resourceDeviceId() {
    var id;
    try {
      id = localStorage.getItem("sn:resource-device");
      if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id || "")) return id;
      id = crypto.randomUUID();
      localStorage.setItem("sn:resource-device",id);
    } catch {
      id = resourceDeviceId.fallback ||= crypto.randomUUID();
    }
    return id;
  }
  async function resourceDeviceRequest(action,fields) {
    var account = checkoutAccount();
    if (!account) return null;
    var formFactor = deviceFormFactor();
    var req = await fetchJson("/api/resource-fleet", {
      method:"POST", headers:{Authorization:"Bearer "+authToken(),"Content-Type":"application/json"},
      body:JSON.stringify({action,details:{
        device:resourceDeviceId(), form_factor:formFactor, installed:runningInstalled(), background:document.hidden,
        label:formFactor[0].toUpperCase()+formFactor.slice(1), ...fields
      }}), signal:AbortSignal.timeout(8500)
    });
    return account===checkoutAccount() ? req : null;
  }
  var resourceNames = {battery:"Battery",ram:"RAM",cpu:"CPU",network:"Network",storage:"Storage"};
  var deviceRoles = {unassigned:"Unassigned","carry-on":"Carry-on",healthcare:"Healthcare",flip:"Flip device","data-center":"Data center","mining-rig":"Mining rig"};
  var deviceMesh = [], deviceMeshAccount = "";
  async function openDeviceHub() {
    var me=checkoutAccount();
    showDrawerPlacement("Connected devices",
      '<p class="note">Keep SpaceNet open on your linked devices and choose which resources to share. Verified sharing uses the SpaceNet reward rules.</p>' +
      (me ? '<div id="sn-device-mesh" role="status">Connecting to your devices…</div>' :
        '<button class="sheet-go" data-act="home-account">Sign in to link devices</button>') +
      '<button class="sheet-go" data-act="home-resources">Resource budgets and fleet limits</button>');
    var root=$("sn-device-mesh");
    if (!me || !root) return;
    var result=await resourceDeviceRequest("heartbeat",{});
    if (!root.isConnected || me!==checkoutAccount()) return;
    if (!result?.ok) {root.textContent="Could not load connected devices. Try again.";return;}
    deviceMesh=result.mesh || [];
    deviceMeshAccount=me;
    root.innerHTML='<h3>Your devices</h3>'+deviceMeshMarkup(deviceMesh)+
      '<p class="note">Open SpaceNet on another device and sign into this account to link it.</p>';
  }
  function deviceMeshMarkup(rows) {
    var center=rows.find(row=>row.current);
    var others=rows.filter(row=>row!==center);
    var positions=[[50,13],[75,23],[80,49],[75,75],[50,85],[25,75],[20,49],[25,23]];
    function node(row,position) {
      var style=position?' style="--node-x:'+position[0]+'%;--node-y:'+position[1]+'%"':'';
      return '<button type="button" class="sheet-go" data-act="home-device" data-id="'+escHtml(row.device)+'"'+style+'><strong>'+
        escHtml(row.label)+'</strong><br><small>'+escHtml([row.current?"This device":row.online?"Online":"Offline",
          deviceRoles[row.device_role]].filter(Boolean).join(" · "))+'</small></button>';
    }
    return '<div class="device-mesh"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+positions.map(([x,y],i)=>
      '<path class="'+(i<others.length?"connected":"")+'" d="M50 49 L'+x+' '+y+'"/>').join("")+'</svg>'+
      (center?node(center,[50,49]):'')+others.slice(0,8).map((row,i)=>node(row,positions[i])).join("")+'</div>'+
      (others.length>8?'<div class="device-list">'+others.slice(8).map(row=>node(row)).join("")+'</div>':'');
  }
  function openDeviceSettings(id) {
    if (deviceMeshAccount!==checkoutAccount()) return;
    var device=deviceMesh.find(row=>row.device===id);
    if (!device) return;
    var limits=device.limits || {};
    showDrawerPlacement(device.label,'<form id="sn-device-settings"><label>Name<input class="field" name="nickname" maxlength="40" value="'+escHtml(device.label)+'" required></label>'+
      '<p class="note">'+escHtml(device.form_factor)+' · '+(device.installed?"Installed":"Browser")+'</p>'+
      '<label>Device role<select class="field" name="device_role">'+Object.entries(deviceRoles).map(([role,label])=>
        '<option value="'+role+'"'+(role===device.device_role?" selected":"")+'>'+label+'</option>').join("")+'</select></label>'+
      '<label><input type="checkbox" name="available"'+(device.available?" checked":"")+'> Available for resource sharing</label>'+
      '<label><input type="checkbox" name="follow_fleet"'+(device.follow_fleet!==false?" checked":"")+'> Follow fleet resource limits</label>'+
      '<button type="button" class="sheet-go resource-lock" data-act="home-device-lock" aria-pressed="'+!!device.linked+'">Link sliders</button>'+
      Object.entries(resourceNames).map(([key,label])=>'<label class="resource-budget">'+label+
        '<input type="range" name="'+key+'" min="0" max="100" value="'+(limits[key] ?? 30)+'"><output>'+(limits[key] ?? 30)+'%</output></label>').join("")+
      '<button class="sheet-go primary">Save device</button> <button type="button" class="sheet-go" data-act="home-install">All devices</button><p role="status"></p></form>');
    var form=$("sn-device-settings");
    var lock=form.querySelector('[data-act="home-device-lock"]');
    lock.onclick=()=>lock.setAttribute("aria-pressed",String(lock.getAttribute("aria-pressed")!=="true"));
    form.oninput=function(e) {
      if (e.target.type!=="range") return;
      form.elements.follow_fleet.checked=false;
      if (lock.getAttribute("aria-pressed")==="true") form.querySelectorAll('input[type="range"]').forEach(input=>input.value=e.target.value);
      form.querySelectorAll('input[type="range"]').forEach(input=>input.nextElementSibling.value=input.value+"%");
    };
    form.onsubmit=async function(e) {
      e.preventDefault();
      var data=new FormData(form), save=form.querySelector('[type=submit],.primary');
      save.disabled=true;
      var result=await resourceDeviceRequest("device-settings",{
        target:id,nickname:data.get("nickname"),device_role:data.get("device_role"),available:data.has("available"),
        follow_fleet:data.has("follow_fleet"),linked:lock.getAttribute("aria-pressed")==="true",limits:Object.fromEntries(Object.keys(resourceNames).map(key=>[key,Number(data.get(key))]))
      });
      if (!form.isConnected) return;
      if (result?.ok) openDeviceHub();
      else {save.disabled=false;form.querySelector('[role="status"]').textContent="Could not save device settings.";}
    };
  }
  function bindAutomaticUpdates() {
    setInterval(checkAutomaticUpdate,60000);
    window.addEventListener("focus",checkAutomaticUpdate);
    navigator.serviceWorker?.addEventListener("message",event=>{
      if (event.data?.type==="sn-sw" && /^\d{4,}$/.test(event.data.ver) && Number(event.data.ver)>Number(VER)) deferredBuild=event.data.ver;
    });
  }
  async function checkAutomaticUpdate() {
    if (document.hidden || !navigator.onLine || homeUpdating || drawerHome) return;
    var version=await fetchJson("/api/version",{cache:"no-store",signal:AbortSignal.timeout(6500)});
    if (/^\d{4,}$/.test(version?.latest) && Number(version.latest)>Number(VER)) deferredBuild=version.latest;
    if (!deferredBuild) return;
    if (testSubmitting || paypalReturnPending || pickingDestination || drawerPointPicker || pendingOffer ||
        aiPending || $("q").value.trim() || $("mic").getAttribute("aria-pressed")==="true" ||
        $("sn-sheet").classList.contains("on") || document.querySelector("#sheet form, #sn-drawer-context form, #sn-map-call:not([hidden])")) return;
    try {
      if (sessionStorage.getItem("sn:last-update-attempt")===deferredBuild) return;
      sessionStorage.setItem("sn:last-update-attempt",deferredBuild);
    } catch {}
    homeVersion=deferredBuild;
    location.reload();
  }
  function layoutQuickSliders() {
    var support=$("sn-support").getBoundingClientRect(), button=$("sn-brightness");
    button.style.right=window.innerWidth-support.right+"px";
    button.style.top=Math.round(support.bottom+8)+"px";
    [["sn-brightness","sn-brightness-panel"],["sn-sound","sn-volume-panel"]].forEach(([id,panelId])=>{
      var anchor=$(id).getBoundingClientRect(), panel=$(panelId);
      if (panel.hidden) return;
      var lower=visRect($(id==="sn-sound"?"sn-me":"gps"));
      var top=Math.round(anchor.bottom+5), minimum=62;
      var bottom=Math.min($("drawer").getBoundingClientRect().top-7,lower?lower.top-7:Infinity);
      var height=Math.min(Math.max(minimum,bottom-top),window.innerHeight-visualViewportBottom-top-8);
      panel.style.left=Math.round(anchor.left)+"px";
      panel.style.top=top+"px";
      panel.style.height=Math.max(0,height)+"px";
      panel.classList.toggle("rail-no-room",height<minimum);
    });
  }
  function bindQuickSlider(id,panelId) {
    var button=$(id), panel=$(panelId), timer, pointer=null;
    function close() {
      clearTimeout(timer);
      pointer=null;
      panel.hidden=true;
      button.setAttribute("aria-expanded","false");
      if (panel.contains(document.activeElement)) button.focus({preventScroll:true});
    }
    function arm() {
      clearTimeout(timer);
      if (!panel.hidden && pointer===null) timer=setTimeout(close,3000);
    }
    button.onclick=()=>{
      if (!panel.hidden) {close();return;}
      panel.hidden=false;
      button.setAttribute("aria-expanded","true");
      layoutQuickSliders();
      arm();
    };
    panel.addEventListener("input",arm);
    panel.addEventListener("keydown",event=>{
      if (event.key==="Escape") close();
      else arm();
    });
    panel.addEventListener("pointerdown",event=>{
      pointer=event.pointerId;
      clearTimeout(timer);
    });
    function endPointer(event) {
      if (event.pointerId!==pointer) return;
      pointer=null;
      arm();
    }
    window.addEventListener("pointerup",endPointer);
    window.addEventListener("pointercancel",endPointer);
  }

  var fleetPinAccount="", fleetPinPreferences={}, fleetMapMarkers=new Map(), fleetFetchBusy=false;
  var fleetRefreshQueued=0, fleetAvailability="loading";
  function clearFleetMap() {
    fleetMapMarkers.forEach(entry=>entry.pin.remove());
    fleetMapMarkers.clear();
  }
  function fleetBounds(activeMap,scan) {
    var bounds=scan ? L.latLng(scan.lat,scan.lng).toBounds(radarRange*2000) : activeMap?.getBounds();
    if (!bounds) return {south:-90,north:90,west:-180,east:180};
    var west=bounds.getWest(), east=bounds.getEast(), wrap=n=>((n+540)%360)-180;
    return {south:Math.max(-90,bounds.getSouth()),north:Math.min(90,bounds.getNorth()),
      west:east-west>=360?-180:wrap(west),east:east-west>=360?180:wrap(east)};
  }
  function paintFleetVisibility() {
    var origin=radarScanActive() ? radarOrigin() : null;
    for (var {pin,map:activeMap,row} of fleetMapMarkers.values()) {
      var localDriver=origin && row.team!=="client";
      var visible=radarTeamVisible(row.team) && (!localDriver ||
        (row.account!==fleetPinAccount && haversineKm(origin,row)<=radarRange));
      if (visible && !activeMap.hasLayer(pin)) pin.addTo(activeMap);
      else if (!visible && activeMap.hasLayer(pin)) pin.remove();
    }
  }
  function openFleetPin(entry) {
    var target=entry.row;
    if (target.order_id && target.team==="client") {openTrackedOrder(target.order_id);return;}
    openWorkspacePeer({peer:target.account},entry.title);
  }
  async function refreshFleetMap(force) {
    var me=checkoutAccount(), activeMap=cityOn?map:regionLevel?regionMap:null;
    if (fleetPinAccount!==me || !activeMap) {
      clearFleetMap();
      if (fleetPinAccount!==me) {
        fleetPinPreferences={};
        fleetAvailability="loading";
      }
      fleetPinAccount=me;
    }
    if (!me || (!activeMap && !force && !fleetPinPreferences.share_guest)) return;
    if (fleetFetchBusy) {fleetRefreshQueued=Math.max(fleetRefreshQueued,force?2:1);return;}
    fleetFetchBusy=true;
    var scan=radarScanActive() ? radarOrigin() : null;
    var session=radarSession, range=radarRange;
    try {
      var guest=fleetPinPreferences.share_guest && offersArmed() && !window.SNAuth?.activeRoles().driver;
      if (guest) ensureDriverGps();
      var position=guest ? driverPosition() : null;
      var result=await listingAction({kind:"fleet-map",...fleetBounds(activeMap,scan),position,include_self:true});
      if (me!==checkoutAccount()) return;
      if (result?.ok) fleetPinPreferences=result.preferences || {};
      if (activeMap!==(cityOn?map:regionLevel?regionMap:null) || session!==radarSession || range!==radarRange) return;
      fleetAvailability=!result?.ok ? "offline" : result.visibility===false ? "restricted" : "ready";
      if (!result?.ok) {clearFleetMap();syncRadarHud();return;}
      if (!activeMap) return;
      var drivers=result.visibility===false ? [] : result.drivers || [];
      var points=drivers.concat((result.customers || []).map(row=>({...row,team:"client"})));
      var seen=new Set();
      points.forEach(row=>{
        if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return;
        var team=Object.hasOwn(fleetTeamLabels,row.team)?row.team:"guest";
        row={...row,team};
        var key=team+":"+row.account, title=fleetTeamLabels[team]+" · "+row.name;
        var photo=profileImage(row.photo);
        var markup=photo?'<img alt="" src="'+escHtml(photo)+'">':escHtml(row.emoji || (team==="client"?"👤":"🚴"));
        var entry=fleetMapMarkers.get(key);
        if (!entry || entry.map!==activeMap || entry.title!==title) {
          entry?.pin.remove();
          var pin=L.marker([row.lat,row.lng],{icon:iconForFleetPin(team,markup),title,alt:title,bubblingMouseEvents:false,zIndexOffset:team==="client"?290:300});
          entry={pin,map:activeMap,markup,row,title};
          pin.on("click",function(event){
            if (!chooseWorkspacePoint(event.latlng)) openFleetPin(entry);
          });
          fleetMapMarkers.set(key,entry);
        } else {
          if (!entry.pin.getLatLng().equals([row.lat,row.lng])) entry.pin.setLatLng([row.lat,row.lng]);
          if (entry.markup!==markup) entry.pin.setIcon(iconForFleetPin(team,markup));
          Object.assign(entry,{row,markup});
        }
        seen.add(key);
      });
      for (var [key,entry] of fleetMapMarkers) if (!seen.has(key)) {entry.pin.remove();fleetMapMarkers.delete(key);}
      paintFleetVisibility();
      syncRadarHud();
    } finally {
      fleetFetchBusy=false;
      if (fleetRefreshQueued) {
        var queuedForce=fleetRefreshQueued===2;
        fleetRefreshQueued=0;
        refreshFleetMap(queuedForce);
      }
    }
  }
  function iconForFleetPin(team,markup) {
    return L.divIcon({className:"fleet-map-pin fleet-"+team,html:markup,iconSize:[24,24],iconAnchor:[12,12]});
  }
  async function openPinSettings() {
    var me=checkoutAccount();
    if (!me) {openOwnProfile();return;}
    showDrawerPlacement("Map pin and visibility",'<div id="sn-pin-preferences" role="status">Loading your pin…</div>');
    var root=$("sn-pin-preferences");
    var data=await listingAction({kind:"fleet-map",...fleetBounds(null)});
    if (me!==checkoutAccount() || !root.isConnected) return;
    if (!data?.ok) {root.textContent="Pin settings are unavailable.";return;}
    fleetPinPreferences=data.preferences || {};
    root.innerHTML='<form id="sn-pin-form"><label>Pin emoji<input class="field" name="emoji" maxlength="12" value="'+escHtml(fleetPinPreferences.emoji || "🚴")+'" required></label>'+
      '<label>Upload a pin picture<input name="photo" type="file" accept="image/*"></label>'+
      '<label><input type="radio" name="image" value="keep" checked> Keep current picture</label> '+
      '<label><input type="radio" name="image" value="profile"> Use my profile picture</label> '+
      '<label><input type="radio" name="image" value="none"> Emoji only</label>'+
      '<p class="note">Delivery drivers can see blue SpaceNet team pins. Partner and guest drivers have red outlines.</p>'+
      '<label><input type="checkbox" name="share_guest"'+(fleetPinPreferences.share_guest?" checked":"")+'> Share my location as a guest or partner driver while available</label>'+
      '<button class="sheet-go primary">Save pin</button><p role="status"></p></form>'+
      '<button class="sheet-go" data-act="owner-gps-share">Share current location with the owner</button> '+
      '<button class="sheet-go" data-act="owner-gps-hide">Stop sharing with the owner</button>';
    $("sn-pin-form").onsubmit=async function(event) {
      event.preventDefault();
      var form=event.currentTarget, data=new FormData(form), status=form.querySelector('[role="status"]');
      var photo=fleetPinPreferences.photo || "", file=data.get("photo");
      if (data.get("image")==="none") photo="";
      if (data.get("image")==="profile") photo=/^https:\/\//.test(SNAuth.user()?.photo || "")?SNAuth.user().photo:"";
      try { if (file?.size) photo=await menuPhoto(file,96); } catch (error) {status.textContent=error.message;return;}
      if (me!==checkoutAccount() || !form.isConnected) return;
      var result=await listingAction({kind:"fleet-pin-save",photo,emoji:data.get("emoji").trim(),share_guest:data.has("share_guest")});
      if (!form.isConnected || me!==checkoutAccount()) return;
      status.textContent=result?.ok?"Map pin saved.":"Could not save. Choose an emoji and a smaller picture.";
      if (result?.ok) {
        fleetPinPreferences=result.preferences || {};
        refreshFleetMap(true);
      }
    };
  }

  function boot() {
    workspace = createMapWorkspace({
      request: listingAction, account: checkoutAccount, escape: escHtml, formatDate: transactionDate,
      openDrawer: showDrawerPlacement, openPeer: openWorkspacePeer, openAccount: openOwnProfile,
      refreshAccount: ()=>SNAuth.session(), pickPoint:pickWorkspacePoint, locate,
      showVendor:visitWorkspaceVendor, showOrder:row=>openTrackedOrder(row.id,row),
      updateVendor:row=>visitWorkspaceVendor({...row,streetAddress:row.street})
    });
    $("sn-radar").onclick=()=>toggleRadar();
    setInterval(function () {if (!document.hidden) syncRadarHud();},1000);
    setInterval(refreshFleetMap,7000);
    setInterval(refreshDispatch,2000);
    loadLand();
    loadBorders();
    canvas = $("g");
    if (!canvas) return;
    ctx = canvas.getContext("2d");
    seedStars();
    cam.yaw = (20 * Math.PI) / 180 - earthSpin();
    cam.pitch = 0.22;
    cam.dist = globalGlobeDistance;
    bindGlobe();
    loadVerify();
    shops = uniqPlaces(shops || []);
    bindChrome();
    window.addEventListener("resize",scheduleLayoutCheck);
    window.visualViewport?.addEventListener("resize",scheduleLayoutCheck);
    window.addEventListener("offline",paintSystemNotice);
    window.addEventListener("online",paintSystemNotice);
    window.addEventListener("pageshow",function(event) {
      if (event.persisted && navigator.onLine) {
        saveCheckoutDraft();
        location.reload();
      }
    });
    if (window.ResizeObserver) {
      var layoutObserver=new ResizeObserver(scheduleLayoutCheck);
      for (var id of ["sn-resources","sn-spark","logo","sn-radar","sn-money"]) layoutObserver.observe($(id));
    }
    scheduleLayoutCheck();
    rebuildGlobePins();
    bindAutomaticUpdates();
    loadTxns();
    pullTxnsRemote();
    paintMoney();
    setInterval(paintMoney, 4000);
    setInterval(refreshWalletBalance,20000);
    refreshWalletBalance();
    paintViewBtn();
    if (signed()) testCheckoutRequest();
    bindSky();
    loadJobs();
    finishPayPalReturn();
    refreshStartupShell();
    findClaimMatches(false);
    window.__SN_4510 = true;
    window.SN = {
      talk: talk, say: say, cam: cam,
      getMap: function () { return map; },
      openOwnProfile: openOwnProfile, openCity: openCity, closeCity: closeCity, listAt: listAt,
      goNamed: hunt, huntNamed: hunt, hunt: hunt,
      user: function () { return window.SNAuth && SNAuth.user ? SNAuth.user() : null; },
      paintMoney: paintMoney, evolve: evolve, addFunds: addFunds, avcGet: avcGet,
      visibleShops: function () { return discoveredShops.concat(shops); },
      jobs: function () { return jobs; },
      quoteDelivery: quoteDelivery,
      asPartnerOrder: asPartnerOrder,
      syncOrderStatus: syncOrderStatus,
      paintPower: function () { var p = $("sn-power"); if (p) p.hidden = false; },
      projectTest: function (lat, lng) { return project(lat, lng, cam); },
      throwOffer: throwOffer, fitOfferRoute: fitOfferRoute, openOfferDrawer: openOfferDrawer,
      txns: function () { return txns.slice(); },
      archiveTransaction: archiveTransaction,
      paintDrawerContent: paintDrawerContent,
      nudgeZoom: stepTier,
      drawRoute: drawRoute, architectUrl: architectUrl, openArchitectAt: openArchitectAt,
      goCityFromGlobe: goCityFromGlobe, startTransaction: startTransaction, openPeerMessage: openPeerMessage
    };
    window.addEventListener("spacenet:signed-in", function () {
      paintGpsDrawer();
      paintMoney();
      refreshWalletBalance();
      paintPower();
      refreshFleetMap(true);
      nextDispatchPoll=0;
      refreshDispatch();
      if (drawerProfile?.actor.self) openOwnProfile();
      else if (drawerProfile) {loadProfileOrders(drawerProfile.actor, false, 0);fetchOwnerProfile(drawerProfile.actor);}
      if (cityOn) paintActorsOnMap();
      paintDrawerContent();
      restoreCheckoutAfterAuth();
      recoverCheckoutDraft();
      findClaimMatches(false);
      finishPayPalReturn();
      pullTxnsRemote();
      flushTransactions();
    });
    setInterval(function(){vendorInbox(undefined,true);},15000);
    window.addEventListener("online",function(){
      flushTransactions();dispatchRecoveryAt=0;transitionRecoveryAt=0;vendorOrderRetry=0;nextDispatchPoll=0;refreshDispatch();finishPayPalReturn();
    });
    window.addEventListener("pagehide",saveCheckoutDraft);
    document.addEventListener("input",event=>{if (event.target.id==="sn-order-comment") saveCheckoutDraft();});
    window.addEventListener("spacenet:signed-out", function () {
      walletReadAccount="";
      walletReadCents=null;
      walletReadVersion++;
      paintMoney();
      workspace.signOut();
      clearFleetMap();
      fleetPinAccount="";
      fleetPinPreferences={};
      deviceMesh=[];
      deviceMeshAccount="";
      if (gpsWatchId!=null) {navigator.geolocation?.clearWatch(gpsWatchId);gpsWatchId=null;}
      stopDrivingMode();
      dispatchFix=null;
      selectedDriverPin=null;
      resetMapDrawer();
      clearDriverMark();
      clearRoute();
      inspectedOrder=null;
      recoveredAccount="";
      recoveredCheckout=null;
      claimAccount="";claimMatches=[];claimRevision++;
      paintSystemNotice();
      paintPower();
      trackedOrders=[];trackingAccount="";dispatchMessage="";dispatchConnectionFailed=false;dispatchView="";
      deliveryAttention=[];paintDeliveryAttention();orderGuidance("");
      if (pendingOffer?.shared || offerActiveId) closeOffer(offerActiveId);
      orderGuidance("");paintDispatchOrders();
      privateNotices=null;noticeAccount="";displayedNotice="";if($("notification-list")) dismissDrawerPlacement();
      shopMarks.concat(actorMarks).forEach(paintNoticePin);
      profileOrderState = null;
      deliverySelection.clear();
      pickedCheckoutAddress=null;markDelivery(null);
        if ($("sn-history") || $("sn-checkout-client") || $("sn-client-location-form")) closeSheet();
      paintDrawerContent();
      if (cityOn) paintActorsOnMap();
      if (pickingDestination) { endDestinationPick(); resumeCheckout(); }
    });
    window.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && pickingDestination) { endDestinationPick(); resumeCheckout(); }
    });
    restoreCheckoutAfterAuth();
    recoverCheckoutDraft();
    var link = new URLSearchParams(location.search);
    if (link.get("listing") && link.has("lat") && link.has("lng")) {
      var lat=Number(link.get("lat")), lng=Number(link.get("lng"));
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat)<=90 && Math.abs(lng)<=180) openCity({lat,lng});
    }
    Object.defineProperty(window, "__SN_INTRO", { get: function () { return intro; } });
    requestAnimationFrame(loop);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
