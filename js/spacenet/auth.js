/* SpaceNet auth — Google, or an Astranov account that is not Google. */
(function () {
  if (window.SNAuth) return;
  var SB = "https://lkoatrkhuigdolnjsbie.supabase.co";
  var ANON = "";
  var authOrigin=SB;
  var spaceNet=!!document.getElementById("gps");
  var refreshCookie=spaceNet?"__Host-sn_spacenet_rt":"sn_rt", authRevision=0;
  function loadCfg(cb) {
    fetch("/api/public-config").then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.sb) SB = j.sb;
      authOrigin = j?.authUrl === "https://auth.astranov.eu" ? j.authUrl : SB;
      if (j && j.anon) ANON = j.anon;
      if (cb) cb();
    }).catch(function () { if (cb) cb(); });
  }
  function read(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function hostOk(h) { return h==="astranov.eu" || h?.endsWith(".astranov.eu"); }
  function setCook(name, value, maxAge, hostOnly) {
    var bits = [name + "=" + encodeURIComponent(value || ""), "path=/", "max-age=" + (maxAge == null ? 2592000 : maxAge), "secure", "samesite=lax"];
    if (!hostOnly && hostOk(location.hostname)) bits.push("domain=.astranov.eu");
    document.cookie = bits.join("; ");
  }
  function getCook(name) {
    var all = document.cookie ? document.cookie.split("; ") : [];
    for (var i = 0; i < all.length; i++) {
      var n = all[i].indexOf("=");
      if (n > 0 && all[i].slice(0, n) === name) return decodeURIComponent(all[i].slice(n + 1));
    }
    return "";
  }
  function clearLegacyCookies(at) {
    if (at && getCook("sn_at")!==at) return;
    setCook("sn_at","",0,true);
    setCook("sn_rt","",0,true);
    if (!at || getCook("sn_at")===at) {
      setCook("sn_at","",0);
      setCook("sn_rt","",0);
    }
  }
  function saveCredentials(session,share=false) {
    var previous=read("sn:access","");
    write("sn:access",session.access_token);
    if (spaceNet) {
      setCook(refreshCookie,session.refresh_token,session.refresh_token?2592000:0,true);
      if (previous) clearLegacyCookies(previous);
    }
    if (!spaceNet || share) {
      setCook("sn_at",session.access_token,2592000);
      setCook("sn_rt",session.refresh_token,session.refresh_token?2592000:0);
    }
  }
  function dropQuiet() {
    var previous=token();
    write("sn:user","");write("sn:access","");write("sn:pkce","");write("sn:pending-email","");
    setCook(refreshCookie,"",0,spaceNet);
    if (!spaceNet || previous) clearLegacyCookies(spaceNet?previous:null);
    setCook("sn_pkce","",0);setCook("sn_back","",0);
  }
  function paintSignedOut() {
    paintMe();
    window.dispatchEvent(new Event("spacenet:signed-out"));
  }
  function talk(s) { if (window.SN && SN.say) SN.say(s); else { var el = document.getElementById("line"); if (el) el.textContent = s; } }
  function headers(extra) {
    var h = Object.assign({ apikey: ANON, "Content-Type": "application/json" }, extra || {});
    var t = token();
    if (t) h.Authorization = "Bearer " + t;
    return h;
  }
  function rnd(n) {
    var a = new Uint8Array(n);
    crypto.getRandomValues(a);
    var s = "";
    for (var i = 0; i < a.length; i++) s += "abcdefghijklmnopqrstuvwxyz0123456789"[a[i] % 36];
    return s;
  }
  function b64url(buf) {
    var b = String.fromCharCode.apply(null, new Uint8Array(buf));
    return btoa(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  function challenge(ver) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(ver)).then(b64url);
  }
  function verifiedCreator(u) {
    return !!u.email_confirmed_at && String(u.email).toLowerCase()==="notisastranov@gmail.com";
  }
  function assignedRoles(u) {
    var meta = u.app_metadata || {};
    var values = Array.isArray(meta.roles) ? meta.roles.slice() : [];
    if (meta.role) values.push(meta.role);
    if (verifiedCreator(u)) values.push("owner");
    var roles = values.map(function (role) {
      if (role === "delivery_driver") return "driver";
      if (role === "super_admin") return "admin";
      if (role === "user") return "client";
      return role;
    });
    return Array.from(new Set(roles.filter(function (role) {
      return ["client", "vendor", "driver", "support", "ambassador", "partner", "owner", "admin"].includes(role);
    })));
  }
  function activeRoles() {
    var account = user();
    if (!account || !account.email) return {};
    var key = "sn:roles:" + (account.id || account.email.toLowerCase());
    var saved;
    try {
      var raw = read(key, "");
      saved = raw ? JSON.parse(raw) : {};
      if (!raw) {
        var legacy = JSON.parse(localStorage.getItem("sn:roles") || "null");
        if (legacy) {
          ["client", "vendor", "driver"].forEach(function (role) {
            if (typeof legacy[role] === "boolean") saved[role] = legacy[role];
          });
          localStorage.setItem(key, JSON.stringify(saved));
          localStorage.removeItem("sn:roles");
        }
      }
    } catch (e) { saved = {}; }
    if (account.creator && !read(key+":owner-initialized","")) {
      saved={};write(key,"{}");write(key+":owner-initialized","1");
    }
    var activity = {};
    ["client", "vendor", "driver", "support", "ambassador", "partner", "admin", "owner"].forEach(function (role) {
      var granted = account.creator || account.roles?.includes(role);
      if (["client", "vendor"].includes(role) || granted) {
        if(!account.creator && account.roleSwitches?.[role]===false) return;
        activity[role] = saved && typeof saved[role] === "boolean" ? saved[role] : granted || role === "client" || account.roleSwitches?.[role]===true;
      }
    });
    return activity;
  }
  function toggleRole(role) {
    var account = user();
    if (!account || !account.email) return false;
    var preferences = activeRoles();
    if (!Object.hasOwn(preferences, role)) return false;
    preferences[role] = !preferences[role];
    write("sn:roles:" + (account.id || account.email.toLowerCase()), JSON.stringify(preferences));
    if (window.SN && SN.paintDrawerContent) SN.paintDrawerContent();
    return true;
  }
  function saveUser(u) {
    if (!u) return;
    var row = {
      id: u.id || u.sub || "",
      email: u.email || "",
      roles: assignedRoles(u),
      creator:verifiedCreator(u),
      roleSwitches:u.app_metadata?.role_switches || {},
      name: (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || u.name || "",
      photo: (u.user_metadata && (u.user_metadata.avatar_url || u.user_metadata.picture)) || u.picture || "",
      address: u.user_metadata && u.user_metadata.address,
      cover: u.user_metadata && (u.user_metadata.cover_url || u.user_metadata.cover),
      phone: u.phone || (u.user_metadata && u.user_metadata.phone) || read("sn:phone", "") || "",
      googleLinked: (u.identities || []).some(identity => identity.provider === "google") || u.app_metadata?.provider === "google",
      phoneConfirmed: !!(u.phone && u.phone_confirmed_at),
      verified: !!(u.email_confirmed_at || (u.app_metadata && u.app_metadata.provider === "google") || (u.identities && u.identities.length))
    };
    var previous=user();
    var key="sn:roles:"+row.id;
    try {
      var prefs=JSON.parse(read(key,"{}"));
      Object.entries(row.roleSwitches).forEach(function(entry) {
        if(previous?.id!==row.id || previous.roleSwitches?.[entry[0]]!==entry[1]) prefs[entry[0]]=entry[1];
      });
      if(Object.keys(row.roleSwitches).length) write(key,JSON.stringify(prefs));
    } catch {}
    write("sn:user", JSON.stringify(row));
    paintMe();
    if (window.SN && SN.paintMoney) SN.paintMoney();
    window.dispatchEvent(new Event("spacenet:signed-in"));
    return row;
  }
  function user() {
    if (spaceNet && !token()) return null;
    try {return JSON.parse(read("sn:user","null") || "null");} catch {return null;}
  }
  function token() {
    return read("sn:access","") || (!spaceNet?getCook("sn_at"):"");
  }
  function authStatus(message) {
    var status=document.getElementById("sn-auth-status");
    if (status) status.textContent=message;
    else talk(message);
  }
  function google(extra) {
    loadCfg(function () {
      var here=location.href.split("#")[0], localCallback=spaceNet && location.hostname==="astranov.eu";
      if (localCallback) setCook("sn_back","",0);
      else if (location.hostname!=="astranov.eu") setCook("sn_back",here,600);
      var ver=rnd(64);
      write("sn:pkce",ver);
      setCook("sn_pkce",localCallback?"":ver,localCallback?0:600);
      talk("Opening Google…");
      var params=new URLSearchParams({provider:"google",redirect_to:"https://astranov.eu/?auth=google",
        scopes:extra?"email profile "+extra:"email profile",prompt:"select_account",code_challenge_method:"S256"});
      if (ANON) params.set("apikey",ANON);
      challenge(ver).then(function (ch) {
        params.set("code_challenge",ch);
        location.href=authOrigin+"/auth/v1/authorize?"+params;
      }).catch(function () {
        authStatus("Google sign-in could not start. Reload Astranov.eu and try again.");
      });
    });
  }
  function youtube() {
    write("sn:yt-want", "1");
    google("https://www.googleapis.com/auth/youtube.readonly");
  }
  function yt() { return read("sn:yt", ""); }
  function x() {
    loadCfg(function () {
      var dest = location.origin + "/?auth=x";
      try {sessionStorage.setItem("sn:x-pending","yes");} catch {}
      talk("Opening X…");
      location.href = authOrigin + "/auth/v1/authorize?provider=twitter&redirect_to=" + encodeURIComponent(dest)
        + (ANON ? "&apikey=" + encodeURIComponent(ANON) : "");
    });
  }
  function out() {
    var at=token();
    authRevision++;
    dropQuiet();
    write("sn:yt","");
    if (at) fetch(authOrigin+"/auth/v1/logout?scope=local",{method:"POST",
      headers:{apikey:ANON,Authorization:"Bearer "+at}}).catch(function () {});
    paintSignedOut();
    talk("Signed out.");
  }
  function mailFields() {
    var email = (document.getElementById("sn-mail") || {}).value || "";
    var password = (document.getElementById("sn-pass") || {}).value || "";
    return { email: String(email).trim(), password: String(password) };
  }
  function mailUp() {
    var fields=mailFields();
    if (!fields.email || fields.password.length<8) {authStatus("Enter your email and a password with at least 8 characters.");return;}
    loadCfg(async function () {
      authStatus("Creating your account…");
      var revision=++authRevision;
      if (spaceNet) write("sn:pending-email",JSON.stringify({email:fields.email.toLowerCase(),expires:Date.now()+3600000}));
      try {
        var redirect=encodeURIComponent("https://astranov.eu/?auth=email");
        var response=await fetch(authOrigin+"/auth/v1/signup?redirect_to="+redirect,{
          method:"POST",headers:{apikey:ANON,"Content-Type":"application/json"},
          body:JSON.stringify(fields)
        });
        var result=await response.json();
        if (response.ok && result.access_token) {
          if (await takeUser(result.access_token,false,{session:result,revision})) {
            document.getElementById("sn-me-sheet")?.classList.remove("on");return;
          }
        }
        authStatus(response.ok ? "Check your inbox for an account confirmation link." :
          "Account setup could not finish. Try signing in or continue with Google.");
      } catch {
        authStatus("Account setup is temporarily unavailable. Try again.");
      }
    });
  }
  function password(email, pass) {
    email = String(email || "").trim();
    pass = String(pass || "");
    if (!email || !pass) return Promise.resolve({ ok: false, error: "Email and password." });
    var revision=++authRevision;
    return new Promise(function (resolve) {
      loadCfg(function () {
        fetch(authOrigin + "/auth/v1/token?grant_type=password", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({ email: email, password: pass })
        }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
          if (x.j && x.j.access_token) {
            return takeUser(x.j.access_token,false,{session:x.j,revision}).then(function (ok) {
              resolve(ok ? { ok: true, user: user() } : { ok: false, error: "Account has no email." });
            });
          }
          resolve({ ok: false, error: (x.j && (x.j.error_description || x.j.msg || x.j.error)) || "Sign-in refused." });
        }).catch(function () { resolve({ ok: false, error: "Sign-in did not finish." }); });
      });
    });
  }
  function mailIn() {
    var b = mailFields();
    if (!b.email || !b.password) {authStatus("Enter your email and password.");return;}
    authStatus("Signing in…");
    password(b.email,b.password).then(function (res) {
      if (res.ok) {
        paintMe();
        document.getElementById("sn-me-sheet")?.classList.remove("on");
      } else {
        authStatus("Sign-in could not finish. Check your email and password or continue with Google.");
      }
    });
  }
  function setPassword(pw) {
    pw = String(pw || "");
    if (pw.length < 8) return Promise.resolve({ ok: false, error: "8 characters." });
    if (!token()) return Promise.resolve({ ok: false, error: "Sign in with Google first." });
    return fetch(authOrigin + "/auth/v1/user", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ password: pw })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
      if (x.ok) return { ok: true };
      return { ok: false, error: (x.j && (x.j.error_description || x.j.msg || x.j.error)) || "Password was not set." };
    }).catch(function () { return { ok: false, error: "Password was not set." }; });
  }
  async function verifyPhone(phone, code) {
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) return "Enter the number with its country code.";
    if (!token()) return "Sign in first.";
    try {
      var response = await fetch(authOrigin + "/auth/v1/" + (code ? "verify" : "user"), {
        method: code ? "POST" : "PUT", headers: headers(),
        body: JSON.stringify(code ? { phone: phone, token: code, type: "phone_change" } : { phone: phone, channel: "whatsapp" })
      });
      if (!response.ok) return code ? "Code could not be verified." : "WhatsApp verification unavailable.";
      if (code) { await takeUser(token(), true); return "Verification submitted. Reopen your profile for the current status."; }
      return "Enter the code sent through WhatsApp.";
    } catch { return "Verification unavailable."; }
  }
  function savePhone(raw) {
    var tel = String(raw || "").replace(/[^\d+ ]/g, "").trim();
    write("sn:phone", tel);
    var u = user() || {};
    u.phone = tel; u.phoneConfirmed = false;
    write("sn:user", JSON.stringify(u));
    talk(tel ? "Phone stored. It does not verify this id." : "Phone cleared.");
    paintMe();
  }
  async function takeUser(at,quiet,options={}) {
    var before=token(), revision=options.revision ?? authRevision;
    var response=await fetch(authOrigin+"/auth/v1/user",{
      headers:{apikey:ANON,Authorization:"Bearer "+at},cache:"no-store"
    });
    if (response.status===401 || response.status===403) return false;
    if (!response.ok) throw new Error("Account verification unavailable");
    var current=await response.json();
    if (revision!==authRevision || before!==token() || !current?.id || !current.email) return false;
    if (options.account && current.id!==options.account ||
        options.email && String(current.email).toLowerCase()!==options.email) return false;
    if (options.session) {
      saveCredentials(options.session,options.share);
      write("sn:pending-email","");
    } else write("sn:access",at);
    saveUser(current);
    if (!quiet) talk("Signed in as "+current.email+".");
    return true;
  }
  function applyReturn() {
    var query=new URLSearchParams(location.search), fragment=new URLSearchParams(location.hash.slice(1));
    var err=query.get("error_description") || query.get("error") || fragment.get("error_description") || fragment.get("error");
    function clean() {history.replaceState({},"",location.pathname);}
    function failed() {
      clean();
      openMe();
      authStatus("Sign-in could not finish. Please try again.");
      return false;
    }
    if (err) return Promise.resolve(failed());
    var at=fragment.get("access_token"), code=query.get("code");
    if (at) {
      var expected, twitter=false;
      if (spaceNet) {
        try {
          if (query.get("auth")==="email") {
            var pending=JSON.parse(read("sn:pending-email","null"));
            if (pending?.expires>Date.now()) expected=pending.email;
          }
          twitter=query.get("auth")==="x" && sessionStorage.getItem("sn:x-pending")==="yes";
          if (twitter) sessionStorage.removeItem("sn:x-pending");
        } catch {}
        if (!expected && !twitter) {clean();return Promise.resolve(false);}
      }
      var revision=++authRevision;
      return takeUser(at,false,{session:{access_token:at,refresh_token:fragment.get("refresh_token")},email:expected,revision})
        .then(function (ok) {
          if (!ok) return failed();
          if (fragment.get("provider_token")) write("sn:yt",fragment.get("provider_token"));
          clean();
          return true;
        }).catch(failed);
    }
    if (code) {
      if (spaceNet && location.hostname==="astranov.eu") {
        var back;
        try {back=new URL(getCook("sn_back"));} catch {}
        if (back?.protocol==="https:" && ["www.astranov.eu","spacenet.astranov.eu"].includes(back.hostname) &&
            getCook("sn_pkce")) {
          // Let the origin with the PKCE verifier finish sign-in. Do not send a session across origins.
          clean();
          setCook("sn_back","",0);
          location.replace(back.origin+"/?"+new URLSearchParams({auth:"google",code}));
          return Promise.resolve(false);
        }
      }
      var ver=read("sn:pkce","") || getCook("sn_pkce");
      if (spaceNet && !ver) return Promise.resolve(failed());
      var body=ver?{grant_type:"pkce",auth_code:code,code_verifier:ver}:
        {grant_type:"authorization_code",code,redirect_uri:location.origin+"/?auth=google"};
      var attempt=++authRevision;
      return fetch(authOrigin+"/auth/v1/token?grant_type="+encodeURIComponent(body.grant_type),{
        method:"POST",headers:{apikey:ANON,"Content-Type":"application/json"},body:JSON.stringify(body)
      }).then(function (r) {return r.json();}).then(async function (session) {
        if (attempt!==authRevision) return false;
        write("sn:pkce","");
        setCook("sn_pkce","",0);
        if (!session?.access_token) return failed();
        var ok=await takeUser(session.access_token,false,{session,revision:attempt,share:!!getCook("sn_back")});
        if (!ok) return failed();
        if (session.provider_token) write("sn:yt",session.provider_token);
        clean();bounce();
        return true;
      }).catch(failed);
    }
    return Promise.resolve(!!user());
  }
  function bounce() {
    var back = getCook("sn_back");
    setCook("sn_back", "", 0);
    if (!back) return;
    try {
      var u = new URL(back);
      if (u.protocol !== "https:" || !hostOk(u.hostname)) return;
      if (u.origin === location.origin) return;
      location.href = u.origin + u.pathname + u.search;
    } catch (e) {}
  }
  var pendingSession;
  function session() {
    if (!pendingSession) pendingSession=readSession().finally(function(){pendingSession=null;});
    return pendingSession;
  }
  async function readSession() {
    var revision=authRevision;
    await new Promise(resolve=>loadCfg(resolve));
    var at=token(), expected=user()?.id, rt=getCook(refreshCookie);
    if (revision!==authRevision || !at || spaceNet && !expected) return null;
    // Older sessions can refresh only when the shared access token matches this browser's saved session.
    if (!rt && spaceNet && getCook("sn_at")===at) rt=getCook("sn_rt");
    try {
      if (await takeUser(at,true,{account:spaceNet?expected:null,revision})) return user();
      if (revision!==authRevision || at!==token()) return null;
      if (rt) {
        var response=await fetch(authOrigin+"/auth/v1/token?grant_type=refresh_token",{
          method:"POST",headers:{apikey:ANON,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:rt})
        });
        if (response.status>=500 || response.status===429) return null;
        var session=await response.json();
        if (revision!==authRevision || at!==token()) return null;
        if (session?.access_token && (!spaceNet || !session.user?.id || session.user.id===expected) &&
            await takeUser(session.access_token,true,{session,account:spaceNet?expected:null,revision})) return user();
      }
      if (revision===authRevision && at===token()) {dropQuiet();paintSignedOut();}
    } catch {}
    return null;
  }
  function css() {
    if (document.getElementById("sn-me-css")) return;
    var s = document.createElement("style");
    s.id = "sn-me-css";
    s.textContent =
      "#sn-me{position:fixed!important;left:var(--safe-l,max(10px,env(safe-area-inset-left)))!important;right:auto!important;top:auto!important;bottom:var(--map-button-bottom,calc(max(6px,env(safe-area-inset-bottom)) + var(--drawer-h,28px) + var(--gap,8px)))!important;z-index:52!important;width:var(--ctrl,36px)!important;height:var(--ctrl,36px)!important;padding:0;border-radius:999px;overflow:hidden;border:1px solid rgba(77,240,255,.7);background:rgba(4,16,28,.94);color:#4df0ff;display:flex!important;align-items:center;justify-content:center;box-shadow:0 0 6px rgba(77,240,255,.16)}" +
      "#sn-me.in,#sn-me.out{display:flex!important}" +
      "#sn-me .lbl{display:none}" +
      "#sn-me img,#sn-me .ph{width:var(--ctrl,36px);height:var(--ctrl,36px);object-fit:cover;display:flex;align-items:center;justify-content:center;font:800 12px system-ui;color:#4df0ff}" +
      "#sn-me-sheet{position:fixed;inset:0;z-index:80;display:none}" +
      "#sn-me-sheet.on{display:block}" +
      "#sn-me-sheet .bg{position:absolute;inset:0}" +
      "#sn-me-sheet .card{position:absolute;left:50%;top:max(58px,env(safe-area-inset-top));width:min(360px,94vw);transform:translateX(-50%);padding:12px;background:rgba(4,14,28,.96);border:1px solid rgba(126,233,255,.45);border-radius:16px}" +
      "#sn-me-sheet .bar{display:flex;align-items:center;gap:8px;margin:0 0 10px}" +
      "#sn-me-sheet .ttl{flex:1;font:800 11px system-ui;letter-spacing:.16em;color:#7ee9ff}" +
      "#sn-me-sheet .x,#sn-me-sheet button.go{height:40px;padding:0 12px;border:1px solid rgba(126,233,255,.35);background:rgba(4,16,28,.9);color:#e8fbff;border-radius:10px}" +
      "#sn-me-sheet button.go{display:flex;width:100%;margin:8px 0 0;align-items:center;gap:10px;font:800 13px system-ui;color:#7ee9ff;text-align:left}" +
      "#sn-me-sheet button.role{justify-content:space-between}" +
      "#sn-me-sheet button.role i{width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-style:normal;font-size:18px;border:1px solid rgba(126,233,255,.35);background:transparent;color:#6a8ea0}" +
      "#sn-me-sheet button.role b{flex:1}" +
      "#sn-me-sheet button.role em{font:800 11px system-ui;letter-spacing:.12em;color:#6a8ea0}" +
      "#sn-me-sheet button.role.on{border-color:#1a3cff;background:rgba(26,60,255,.22);color:#fff}" +
      "#sn-me-sheet button.role.on i{background:#1a3cff;color:#fff;border-color:#1a3cff}" +
      "#sn-me-sheet button.role.on em{color:#7eb0ff}" +
      "#sn-me-sheet button.role.client.on i{background:#0b6b45;border-color:#0b6b45}" +
      "#sn-me-sheet button.role.driver.on i{background:#1a3cff;border-color:#1a3cff}" +
      "#sn-me-sheet button.role.vendor.on i{background:#9a3412;border-color:#9a3412}" +
      "#sn-me-sheet .who{display:flex;align-items:center;gap:10px;margin:0 0 12px}" +
      "#sn-me-sheet .who img,#sn-me-sheet .who .ph{width:52px;height:52px;border-radius:99px;object-fit:cover;background:rgba(77,240,255,.12);display:flex;align-items:center;justify-content:center;color:#4df0ff;font-size:22px}" +
      "#sn-me-sheet input{display:block;width:100%;height:40px;margin:8px 0 0;padding:0 10px;border:1px solid rgba(126,233,255,.28);background:rgba(4,16,28,.9);color:#e8fbff;border-radius:10px}" +
      "#sn-me-sheet .note{margin:8px 0 0;font:500 12px/1.35 system-ui;color:#8ec8d8}";
    document.head.appendChild(s);
  }
  function face(u) {
    if (u && u.photo) return '<img alt="" src="' + String(u.photo).replace(/"/g, "") + '">';
    var src = (u && (u.name || u.email)) || "Y";
    var m = String(src).match(/[A-Za-zΑ-Ωα-ωΆ-Ώά-ώ]/);
    var ch = (m ? m[0] : "Y").toUpperCase();
    return '<span class="ph">' + ch + "</span>";
  }
  function paintMe() {
    css();
    var u = user();
    var inNow = !!(u && u.email);
    document.body.classList.toggle("sn-in", inNow);
    var btn = document.getElementById("sn-me");
    if (!btn) return;
    btn.className = inNow ? "in" : "out";
    if (!inNow) {
      btn.innerHTML = '<span class="ph">IN</span>';
      btn.setAttribute("aria-label", "Login");
    } else {
      btn.innerHTML = face(u);
      var role=u.creator || u.roles?.includes("owner")?"Owner":u.roles?.includes("admin")?"Administrator":"";
      btn.setAttribute("aria-label",[u.name || u.email || "Signed in",role].filter(Boolean).join(" · "));
    }
    if (window.SN && SN.paintMoney) SN.paintMoney();
  }
  function fillBody() {
    var body = document.getElementById("sn-me-body");
    if (!body) return;
    var u = user();
    var inNow = !!(u && u.email);
    var name = inNow ? (u.name || u.email) : "Guest";
    var mail = inNow ? u.email : "Not signed in";
    var tel = (u && u.phone) || read("sn:phone", "") || "";
    var mine = "";
    try {
      if (window.SN && typeof SN.walletLabel === "function") mine = SN.walletLabel();
      else if (inNow && window.SN && SN.avcGet) mine = Math.round(SN.avcGet()).toLocaleString("en-GB") + " ⭐";
      else mine = "0.00 ⭐";
    } catch (e) { mine = inNow ? "" : "0.00 ⭐"; }
    body.innerHTML =
      '<div class="who">' + face(u) + "<div><b>" + String(name).replace(/[<>]/g, "") + "</b><span>" + (inNow ? String(mail).replace(/[<>]/g, "") : "Not signed in") + "</span></div></div>" +
      (inNow && mine ? '<p class="note">' + mine + "</p>" : "") +

      (inNow
        ? '<input id="sn-newpass" type="password" placeholder="Astranov password" autocomplete="new-password"/>' +
          '<button type="button" class="go" data-act="set-pass">SET ASTRANOV PASSWORD</button>' +
          '<button type="button" class="go" data-act="out">SIGN OUT</button>'
        : '<p class="sn-auth-intro">Use Google or your Astranov email account.</p>' +
          '<button type="button" class="go sn-google-sign-in" data-act="google">Continue with Google</button>' +
          '<form id="sn-email-form" class="sn-signin-form">' +
          '<label for="sn-mail">Email address</label><input id="sn-mail" type="email" autocomplete="username" required/>' +
          '<label for="sn-pass">Password</label><input id="sn-pass" type="password" autocomplete="current-password" required/>' +
          '<button type="submit" class="go primary">Sign in with email</button>' +
          '<button type="button" class="go sn-create-account" data-act="mail-up">Create an account</button></form>' +
          '<nav class="sn-auth-policies" aria-label="Account policies"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>') +
      '<p id="sn-auth-status" role="status"></p>';
    if (!inNow) body.querySelector(".who")?.remove();
  }
  function openMe() {
    css();
    var sh = document.getElementById("sn-me-sheet");
    if (!sh) {
      sh = document.createElement("div");
      sh.id = "sn-me-sheet";
      sh.innerHTML = '<div class="bg" data-act="close"></div><div class="card" role="dialog" aria-modal="true" aria-labelledby="sn-auth-title">' +
        '<div class="bar"><img class="sn-auth-mark" src="/icon-192.png" alt=""><b class="ttl" id="sn-auth-title">Sign in to Astranov</b>' +
        '<button type="button" class="x" data-act="close" aria-label="Close sign-in">×</button></div><div id="sn-me-body"></div></div>';
      sh.addEventListener("submit",function (event) {
        if (event.target.id==="sn-email-form") {event.preventDefault();mailIn();}
      });
      document.body.appendChild(sh);
      sh.addEventListener("click", function (e) {
        var b = e.target.closest("[data-act]");
        var act = b && b.getAttribute("data-act");
        if (act === "close") { sh.classList.remove("on"); return; }
        if (act === "google") { google(); return; }
        if (act === "mail-in") { mailIn(); return; }
        if (act === "mail-up") { mailUp(); return; }
        if (act === "youtube") { youtube(); return; }
        if (act === "twitter") { x(); return; }
        if (act === "set-pass") {
          var pw = (document.getElementById("sn-newpass") || {}).value || "";
          setPassword(pw).then(function (res) { talk(res.ok ? "Astranov password set. It signs in on every Astranov product." : (res.error || "Password was not set.")); });
          return;
        }
        if (act === "out") { out(); fillBody(); return; }
        if (act === "terms") { talk("Terms: work legal at that GPS. Notis activates roles."); return; }
      });
    }
    fillBody();
    sh.classList.add("on");
    sh.querySelector("#sn-auth-title").textContent=user()?.email?"Astranov account":"Sign in to Astranov";
    sh.querySelector(".sn-google-sign-in, .x")?.focus();
  }
  function boot() {
    css();
    paintMe();
    var btn = document.getElementById("sn-me");
    if (btn && !btn.__sn4221) {
      btn.__sn4221 = true;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (!user()?.email || !window.SN || !SN.openOwnProfile || !SN.openOwnProfile()) openMe();
      });
    }
    var search = new URLSearchParams(location.search);
    var hash = location.hash || "";
    var needNet = !!(search.get("code") || search.get("error") || /access_token=/.test(hash) || token());
    if (!needNet) return;
    loadCfg(function () {
      applyReturn().then(function () { paintMe(); refreshRoleChanges(); });
    });
  }
  async function refreshRoleChanges() {
    var at=token(), current=user(), revision=authRevision;
    if (!at || document.hidden || !SB || !ANON) return;
    try {
      var response=await fetch(authOrigin+"/auth/v1/user",{headers:{apikey:ANON,Authorization:"Bearer "+at},cache:"no-store"});
      if (!response.ok) {
        if (spaceNet && response.status===401 && token()===at && revision===authRevision) await session();
        return;
      }
      var latest=await response.json();
      if (token()!==at || revision!==authRevision || !latest.id) return;
      if (spaceNet && current?.id && current.id!==latest.id) {
        authRevision++;dropQuiet();paintSignedOut();return;
      }
      if (current?.id!==latest.id || current.creator!==verifiedCreator(latest) || JSON.stringify(assignedRoles(latest))!==JSON.stringify(current.roles) ||
          JSON.stringify(latest.app_metadata?.role_switches || {})!==JSON.stringify(current.roleSwitches || {})) saveUser(latest);
    } catch {}
  }
  setInterval(refreshRoleChanges,30000);
  // The signed-in browser can reach the same RPC when the checkout proxy is unavailable.
  async function checkoutRpc(body) {
    if (!ANON || !token()) return null;
    var action=body?.action;
    var name=!body?"sn_test_balance":action==="order_hold"?"sn_hold_action":action?"sn_dispatch":null;
    if(!name) return null;
    var response=await fetch(SB+"/rest/v1/rpc/"+name,{
      method:"POST",headers:headers(),signal:AbortSignal.timeout(8000),
      body:JSON.stringify(action==="order_hold"?{details:body.details}:body || {})
    });
    var value=await response.json();
    if(response.ok) return body?value:{balance_cents:value};
    if(["PGRST202","42P01","42883"].includes(value.code)) return {error:"dispatch_schema_missing"};
    if(response.status===401) return {error:"auth_required"};
    return null;
  }
  async function walletBalance(account) {
    var at=token();
    if (!at || !account || user()?.id!==account) return null;
    if (!ANON) await new Promise(resolve=>loadCfg(resolve));
    if (!ANON || token()!==at) return null;
    var query=new URLSearchParams({select:"balance",user_id:"eq."+account,limit:"1"});
    var response=await fetch(SB+"/rest/v1/balance_ledger?"+query,{
      headers:headers(),cache:"no-store",signal:AbortSignal.timeout(5500)
    }).catch(()=>null);
    if (!response?.ok || token()!==at || user()?.id!==account) return null;
    var rows=await response.json().catch(()=>null);
    if (!Array.isArray(rows)) return null;
    var cents=Math.round(Number(rows[0]?.balance || 0)*100);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  window.SNAuth = {walletBalance:walletBalance, checkoutRpc:checkoutRpc, verifyPhone: verifyPhone, activeRoles: activeRoles, toggleRole: toggleRole, google: google, mailIn: mailIn, mailUp: mailUp, password: password, setPassword: setPassword, session: session, youtube: youtube, yt: yt, x: x, out: out, savePhone: savePhone, user: user, token: token, boot: boot, paint: paintMe, open: openMe };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
