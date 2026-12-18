(function () {
  "use strict";

  /* ====== ١. الإعداد ====== */
  var WORKER_URL = "https://ahmadshops-pay.ahmadshops.workers.dev"; // ← رابط الـ Worker (بدون / في الآخر)

  // ربط اسم الصنف في الموقع بمعرّفه في الخادم (نفس المعرّفات في pi-worker.js)
  var ID_BY_NAME = {
    "مهلبية": "muhallebi",
    "أرز بحليب": "rice_pudding",
    "حلوى الجبن": "cheese_halwa",
    "معجوقة": "majouqa",
    "بقلاوة": "baklava",
    "كنافة": "kunafa",
    "نابلسية": "nabulsiyya",
    "أسوار الست": "aswar_al_sitt",
    "هريسة": "harissa",
    "عش الطير": "ush_al_teer",
    "المبرومة": "mabrouma",
    "البلورية": "balouria",
    "الشعبيات": "shaabiyat"
  };
  var NAME_BY_ID = {};
  Object.keys(ID_BY_NAME).forEach(function (n) { NAME_BY_ID[ID_BY_NAME[n]] = n; });

  var MAX_QTY = 20;

  /* ====== ٢. الحالة ====== */
  var cart = [];        // [{id, qty}]
  var authed = false;   // هل نجح تسجيل الدخول بـ Pi؟
  var busy = false;     // منع الضغط المزدوج
  var els = {};

  /* ====== ٣. بناء صندوق الدفع ====== */
  function buildPanel() {
    var style = document.createElement("style");
    style.textContent =
      "#piPayBox{margin:18px 16px 0;padding:16px;border-radius:16px;background:#fff;border:1px solid #e2e9e4;font-family:inherit}" +
      "#piPayBox h3{margin:0 0 10px;font-size:16px;color:#1b6b3a}" +
      "#piPayBox .pipay-line{margin:0 0 6px;font-size:14px;color:#14231a}" +
      "#piPayBox .pipay-total{font-weight:800;color:#1b6b3a}" +
      "#piPayBox .pipay-btn{width:100%;margin-top:10px;border:none;border-radius:12px;padding:14px;font-family:inherit;font-weight:800;font-size:15px;background:#1b6b3a;color:#fff;cursor:pointer}" +
      "#piPayBox .pipay-btn:disabled{background:#c9d6ce;color:#6b7d72;cursor:default}" +
      "#piPayBox .pipay-login{width:100%;margin-top:8px;border:2px solid #1b6b3a;border-radius:12px;padding:12px;font-family:inherit;font-weight:800;font-size:15px;background:#fff;color:#1b6b3a;cursor:pointer}" +
      "#piPayBox .pipay-status{margin:10px 0 0;font-size:13px;line-height:1.7;color:#6b7d72;min-height:18px;word-break:break-word}" +
      "#piPayBox .pipay-status.ok{color:#1b6b3a}" +
      "#piPayBox .pipay-status.err{color:#c0392b}" +
      "#piPayBox .pipay-status.warn{color:#a06a00}";
    document.head.appendChild(style);

    var box = document.createElement("section");
    box.id = "piPayBox";
    box.innerHTML =
      '<h3>الدفع بعملة Pi</h3>' +
      '<p class="pipay-line pipay-count">السلة فاضية</p>' +
      '<p class="pipay-line pipay-total">الإجمالي: 0 Pi</p>' +
      '<button type="button" class="pipay-btn" disabled>ادفع بـ Pi</button>' +
      '<button type="button" class="pipay-login" style="display:none">سجّل الدخول بـ Pi</button>' +
      '<p class="pipay-status">جاري التحقق من حساب Pi...</p>';

    var footer = document.querySelector("footer");
    if (footer && footer.parentNode) footer.parentNode.insertBefore(box, footer);
    else document.body.appendChild(box);

    els.box = box;
    els.count = box.querySelector(".pipay-count");
    els.total = box.querySelector(".pipay-total");
    els.btn = box.querySelector(".pipay-btn");
    els.login = box.querySelector(".pipay-login");
    els.status = box.querySelector(".pipay-status");
    els.btn.addEventListener("click", pay);
    els.login.addEventListener("click", function () { initAuth(); });
  }

  function setStatus(msg, kind) {
    if (!els.status) return;
    els.status.textContent = msg || "";
    els.status.className = "pipay-status" + (kind ? " " + kind : "");
  }

  /* ====== ٤. السلة والإجمالي ====== */
  function sitePriceMilli(id) {
    var name = NAME_BY_ID[id];
    var list = (typeof PRODUCTS !== "undefined" && Array.isArray(PRODUCTS)) ? PRODUCTS : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].name === name) return Math.round(Number(list[i].price) * 1000);
    }
    return null;
  }

  function cartMilli() {
    var sum = 0;
    for (var i = 0; i < cart.length; i++) {
      var p = sitePriceMilli(cart[i].id);
      if (p === null) return null; // صنف ما له سعر معروف → نوقف
      sum += p * cart[i].qty;
    }
    return sum;
  }

  function cartCount() {
    return cart.reduce(function (n, i) { return n + i.qty; }, 0);
  }

  function updateSummary() {
    if (!els.box) return;
    var n = cartCount();
    var milli = cartMilli();
    els.count.textContent = n ? ("عدد الأصناف: " + n) : "السلة فاضية";
    els.total.textContent = "الإجمالي: " + (milli === null ? "—" : (milli / 1000).toFixed(2).replace(/0$/, "")) + " Pi";
    els.btn.disabled = !authed || busy || n === 0 || milli === null;
  }

  function addToCart(id) {
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].id === id) {
        if (cart[i].qty >= MAX_QTY) { setStatus("وصلت الحد الأقصى لكمية هذا الصنف.", "warn"); return; }
        cart[i].qty++;
        updateSummary();
        setStatus("تمت الإضافة للسلة.", "ok");
        return;
      }
    }
    cart.push({ id: id, qty: 1 });
    updateSummary();
    setStatus("تمت الإضافة للسلة.", "ok");
  }

  // نلتقط ضغطات زر "أضف للسلة" الموجودة أصلاً، بدون تعديل كودها
  document.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("#grid .add") : null;
    if (!btn) return;
    var card = btn.closest(".card");
    var nameEl = card ? card.querySelector(".name") : null;
    var name = nameEl ? nameEl.textContent.trim() : "";
    var id = ID_BY_NAME[name];
    if (!id) {
      setStatus("هذا الصنف غير مربوط بالدفع بعد: " + name, "warn");
      return;
    }
    addToCart(id);
  }, true);

  /* ====== ٥. تسجيل الدخول بـ Pi ====== */
  function waitForPi(ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() {
        if (window.Pi) return resolve(true);
        if (Date.now() - t0 > ms) return resolve(false);
        setTimeout(tick, 300);
      })();
    });
  }

  // دفع سابق ما اكتمل: نكمل تسجيله عندنا حتى يقدر يدفع من جديد
  function onIncompletePaymentFound(payment) {
    try {
      var txid = payment && payment.transaction && payment.transaction.txid;
      if (!txid || !payment.identifier) return;
      fetch(WORKER_URL + "/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId: payment.identifier, txid: txid })
      });
    } catch (e) { /* تجاهل: ما نوقف الصفحة */ }
  }

  function errText(e) {
    if (!e) return "unknown";
    var t = e.message || e.error || String(e);
    return String(t).slice(0, 220);
  }

  async function initAuth() {
    if (els.login) els.login.style.display = "none";
    setStatus("جاري التحقق من حساب Pi...", "");

    var hasPi = await waitForPi(8000);
    if (!hasPi) {
      setStatus("مكتبة Pi لم تُحمّل في هذه الصفحة. " + diag(), "err");
      if (els.login) els.login.style.display = "block";
      return;
    }

    try { await window.Pi.init({ version: "2.0" }); } catch (e) { }

    try {
      var auth = await Promise.race([
        window.Pi.authenticate(["username", "payments"], onIncompletePaymentFound),
        new Promise(function (_, rej) { setTimeout(function () { rej(new Error("auth_timeout_12s")); }, 12000); })
      ]);
      authed = true;
      var uname = auth && auth.user && auth.user.username ? auth.user.username : "";
      setStatus("تم تسجيل الدخول" + (uname ? " (@" + uname + ")" : "") + " — جاهز للدفع.", "ok");
      showUserBanner(uname);
      updateSummary();
      return;
    } catch (e1) {
      try {
        var auth2 = await window.Pi.authenticate(["username"], onIncompletePaymentFound);
        var u2 = auth2 && auth2.user && auth2.user.username ? auth2.user.username : "";
        authed = false;
        setStatus(
          "تم الدخول" + (u2 ? " (@" + u2 + ")" : "") + " لكن Pi رفض صلاحية الدفع (payments): " +
          errText(e1) + " | " + diag(),
          "err"
        );
        showUserBanner(u2);
      } catch (e2) {
        authed = false;
        setStatus("فشل تسجيل الدخول: " + errText(e2) + " | " + diag(), "err");
      }
      if (els.login) els.login.style.display = "block";
    }
    updateSummary();
  }

  // نفس السطر العلوي الذي كان يعرضه السكربت القديم "Pi: username"
  function showUserBanner(uname) {
    if (!uname || document.getElementById("piUserBanner")) return;
    var d = document.createElement("div");
    d.id = "piUserBanner";
    d.textContent = "Pi: " + uname;
    d.style.cssText = "margin:14px 16px 0;padding:12px 14px;border-radius:14px;background:#e8f3ec;color:#1b6b3a;border:1px solid #bfe3cd;text-align:center;font-weight:700";
    document.body.insertBefore(d, document.body.firstChild);
  }

  /* ====== ٦. الدفع ====== */
  function describeError(d) {
    var code = d && d.error ? String(d.error) : "";
    if (code.indexOf("amount_mismatch") === 0 || code.indexOf("total_mismatch") === 0) {
      return "المبلغ غير مطابق لأسعار الأصناف. حدّث الصفحة وحاول مرة ثانية.";
    }
    if (code.indexOf("unknown_item") === 0) return "فيه صنف غير معروف للخادم.";
    if (code === "payment_cancelled") return "الدفع ملغي.";
    if (code === "transaction_not_verified") return "العملية ما تأكدت على البلوكتشين.";
    if (code === "pi_complete_failed" || code === "pi_lookup_failed" || code === "pi_approve_failed") {
      return "الخادم ما قدر يوصل لـ Pi. حاول بعد شوي.";
    }
    if (code === "server_key_missing") return "الخادم غير مهيّأ (المفتاح السري ناقص).";
    return code ? ("خطأ: " + code) : "خطأ غير معروف.";
  }

  async function pay() {
    if (busy || !authed) return;
    var n = cartCount();
    if (!n) { setStatus("السلة فاضية — أضف صنف أول.", "warn"); return; }

    var milli = cartMilli();
    if (milli === null || milli <= 0) {
      setStatus("فيه صنف بدون سعر معروف — ما نقدر نكمل الدفع.", "err");
      return;
    }
    var total = milli / 1000;
    var items = cart.map(function (i) { return { id: i.id, qty: i.qty }; });

    // لازم مكتبة Pi موجودة فعلاً، وإلا نفشل بصوت عالي بدل ما يعلّق الزر
    if (!window.Pi || typeof window.Pi.createPayment !== "function") {
      setStatus("مكتبة Pi غير متاحة في هذه الصفحة. افتحها من داخل Pi Browser.", "err");
      return;
    }

    busy = true;
    updateSummary();
    setStatus("جاري فتح نافذة الدفع...", "");

    var settled = false;
    var opened = false;
    var resolvePayment = function () {};
    var rejectPayment = function () {};
    var timer = setTimeout(function () {
      if (settled || opened) return;
      settled = true;
      busy = false;
      updateSummary();
      setStatus("ما فتحت نافذة الدفع. أعد المحاولة، وإذا تكرر أرسل لنا هذا السطر: " + diag(), "err");
    }, 25000);

    try {
      // جلسة حديثة قبل الدفع: بعض الحالات لا تفتح النافذة بجلسة قديمة
      try {
        await window.Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
      } catch (e) { /* نكمل بالمحاولة على أي حال */ }

      await new Promise(function (resolve, reject) {
        resolvePayment = resolve;
        rejectPayment = reject;
        try {
          window.Pi.createPayment(
            {
              amount: total,
              memo: "أحمد شوبس — " + n + " صنف",
              metadata: { app: "ahmadshops", v: 1, items: items, total: total }
            },
            {
              onReadyForServerApproval: function (paymentId) {
              // علامة مرئية: إذا ظهرت هذه الجملة فالنداء وصل من Pi
              opened = true;
              setStatus("وصل طلب الموافقة — جاري إرساله للخادم...", "");
              fetch(WORKER_URL + "/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId: paymentId })
              })
                .then(function (r) {
                  return r.json().catch(function () { return {}; }).then(function (d) {
                    if (!r.ok || !d.ok) {
                      setStatus("ما تمت الموافقة (" + r.status + "): " + describeError(d) + (d && d.detail ? " | " + d.detail : ""), "err");
                    } else {
                      setStatus("تمت الموافقة — أكمل الدفع من المحفظة.", "");
                    }
                  });
                })
                .catch(function () {
                  setStatus("وصل طلب الموافقة لكن الإرسال فشل (شبكة أو منع CORS). " + diag(), "err");
                });
            },

            onReadyForServerCompletion: function (paymentId, txid) {
              opened = true;
              setStatus("وصل تأكيد الدفع — جاري التحقق...", "");
              fetch(WORKER_URL + "/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId: paymentId, txid: txid })
              })
                .then(function (r) {
                  return r.json().catch(function () { return {}; }).then(function (d) {
                    if (r.ok && d.ok && d.verified) {
                      cart = [];
                      updateSummary();
                      setStatus("تم الدفع بنجاح ✅ رقم العملية: " + String(txid).slice(0, 12) + "…", "ok");
                      resolvePayment();
                    } else {
                      setStatus("الدفع ما تأكد: " + describeError(d) + " — لا تعتبره مدفوع، وأرسل لنا رقم العملية: " + txid, "err");
                      rejectPayment(new Error("complete_failed"));
                    }
                  });
                })
                .catch(function (e) {
                  setStatus("ما تأكد الدفع. أرسل لنا رقم العملية: " + txid, "err");
                  rejectPayment(e);
                });
            },

            onCancel: function () {
                setStatus("تم إلغاء الدفع.", "warn");
                reject(new Error("cancelled"));
              },

              onError: function (err) {
                var msg = err && err.message ? err.message : "غير معروف";
                setStatus("صار خطأ في الدفع: " + msg + " | " + diag(), "err");
                reject(err || new Error("error"));
              }
            }
          );
        } catch (e) {
          setStatus("تعذّر بدء الدفع: " + (e && e.message ? e.message : "خطأ غير معروف"), "err");
          reject(e);
        }
      });
    } catch (e) {
      // الرسالة المناسبة معروضة أصلاً في setStatus
    } finally {
      settled = true;
      clearTimeout(timer);
      busy = false;
      updateSummary();
    }
  }

  // سطر تشخيصي قصير يظهر على الشاشة عند التعليق، عشان نعرف وين المشكلة
  function diag() {
    return [
      "origin=" + location.host,
      "Pi=" + (window.Pi ? "yes" : "no"),
      "createPayment=" + (window.Pi ? typeof window.Pi.createPayment : "n/a")
    ].join(" | ");
  }

  /* ====== ٧. التشغيل ====== */
  function start() {
    buildPanel();
    updateSummary();
    // تسخين الخادم مسبقاً حتى لا تُستهلك مهلة الموافقة في أول طلب بارد
    try { fetch(WORKER_URL + "/health", { cache: "no-store" }).catch(function () {}); } catch (e) {}
    initAuth();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();