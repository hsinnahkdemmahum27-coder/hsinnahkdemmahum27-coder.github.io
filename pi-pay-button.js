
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
      "#piPayBox .pipay-status{margin:10px 0 0;font-size:13px;line-height:1.7;color:#6b7d72;min-height:18px}" +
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
      '<p class="pipay-status">جاري التحقق من حساب Pi...</p>';

    var footer = document.querySelector("footer");
    if (footer && footer.parentNode) footer.parentNode.insertBefore(box, footer);
    else document.body.appendChild(box);

    els.box = box;
    els.count = box.querySelector(".pipay-count");
    els.total = box.querySelector(".pipay-total");
    els.btn = box.querySelector(".pipay-btn");
    els.status = box.querySelector(".pipay-status");
    els.btn.addEventListener("click", pay);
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

  async function initAuth() {
    // Pi Browser يعرّف نفسه في الـ user agent. المتصفح العادي يحمّل نفس SDK
    // لكن تسجيل الدخول يفشل فيه، فنعرض التنبيه من البداية بدل انتظار الفشل.
    var likelyPiBrowser = /PiBrowser|Pi Browser/i.test(navigator.userAgent || "");
    if (!likelyPiBrowser) setStatus("الدفع بعملة Pi يعمل داخل Pi Browser فقط.", "warn");

    var hasPi = await waitForPi(8000);
    if (!hasPi) {
      setStatus("الدفع بعملة Pi يعمل داخل Pi Browser فقط.", "warn");
      return;
    }
    try { await window.Pi.init({ version: "2.0" }); } catch (e) { /* مهيّأ مسبقاً من الصفحة */ }
    try {
      // بعض المتصفحات تترك authenticate معلّقاً بلا رد ولا خطأ — نضع سقفاً للانتظار
      var auth = await Promise.race([
        window.Pi.authenticate(["username", "payments"], onIncompletePaymentFound),
        new Promise(function (_, rej) { setTimeout(function () { rej(new Error("auth_timeout")); }, 12000); })
      ]);
      authed = true;
      var uname = auth && auth.user && auth.user.username ? auth.user.username : "";
      setStatus("تم تسجيل الدخول" + (uname ? " (@" + uname + ")" : "") + " — جاهز للدفع.", "ok");
    } catch (e) {
      authed = false;
      setStatus("ما قدرنا نسجل الدخول بحساب Pi. افتح الصفحة داخل Pi Browser وحاول مرة ثانية.", "err");
    }
    updateSummary();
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

    busy = true;
    updateSummary();
    setStatus("جاري فتح نافذة الدفع...", "");

    try {
      await new Promise(function (resolve, reject) {
        window.Pi.createPayment(
          {
            amount: total,
            memo: "أحمد شوبس — " + n + " صنف",
            metadata: { app: "ahmadshops", v: 1, items: items, total: total }
          },
          {
            onReadyForServerApproval: async function (paymentId) {
              try {
                var r = await fetch(WORKER_URL + "/approve", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ paymentId: paymentId })
                });
                var d = await r.json().catch(function () { return {}; });
                if (!r.ok || !d.ok) {
                  setStatus("ما تمت الموافقة على الدفع: " + describeError(d), "err");
                } else {
                  setStatus("تمت الموافقة — أكمل الدفع من المحفظة.", "");
                }
              } catch (e) {
                setStatus("ما وصلنا للخادم. تحقق من الإنترنت وحاول مرة ثانية.", "err");
              }
            },

            onReadyForServerCompletion: async function (paymentId, txid) {
              try {
                var r = await fetch(WORKER_URL + "/complete", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ paymentId: paymentId, txid: txid })
                });
                var d = await r.json().catch(function () { return {}; });
                if (r.ok && d.ok && d.verified) {
                  cart = [];
                  updateSummary();
                  setStatus("تم الدفع بنجاح ✅ رقم العملية: " + String(txid).slice(0, 12) + "…", "ok");
                  resolve();
                } else {
                  setStatus("الدفع ما تأكد: " + describeError(d) + " — لا تعتبره مدفوع، وأرسل لنا رقم العملية: " + txid, "err");
                  reject(new Error("complete_failed"));
                }
              } catch (e) {
                setStatus("ما تأكد الدفع. أرسل لنا رقم العملية: " + txid, "err");
                reject(e);
              }
            },

            onCancel: function () {
              setStatus("تم إلغاء الدفع.", "warn");
              reject(new Error("cancelled"));
            },

            onError: function (err) {
              setStatus("صار خطأ في الدفع: " + (err && err.message ? err.message : "غير معروف"), "err");
              reject(err || new Error("error"));
            }
          }
        );
      });
    } catch (e) {
      // الرسالة المناسبة معروضة أصلاً في setStatus
    } finally {
      busy = false;
      updateSummary();
    }
  }

  /* ====== ٧. التشغيل ====== */
  function start() {
    buildPanel();
    updateSummary();
    initAuth();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
