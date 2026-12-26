(function () {
  document.documentElement.classList.add("js");
  var nav = document.getElementById("nav");
  if (nav) {
    var onScroll = function () {
      nav.classList.toggle("scrolled", window.scrollY > 8);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  var menuBtn = document.getElementById("menuBtn");
  var mobileMenu = document.getElementById("mobileMenu");
  function setMenu(open) {
    if (!menuBtn || !mobileMenu) return;
    mobileMenu.classList.toggle("open", open);
    mobileMenu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
    menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  }
  if (menuBtn && mobileMenu) {
    setMenu(false);
    menuBtn.addEventListener("click", function () {
      setMenu(mobileMenu.hidden);
    });
    mobileMenu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () { setMenu(false); });
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") setMenu(false);
    });
  }

  function turnstileToken(form) {
    var field = form.querySelector('[name="cf-turnstile-response"]');
    if (field && field.value) return field.value;
    if (window.turnstile && typeof window.turnstile.getResponse === "function") {
      try {
        return window.turnstile.getResponse() || "";
      } catch (e) {
        return "";
      }
    }
    return "";
  }

  function resetTurnstile(form) {
    if (!window.turnstile || typeof window.turnstile.reset !== "function") return;
    var widget = form.querySelector(".cf-turnstile");
    try {
      window.turnstile.reset(widget || undefined);
    } catch (e) {}
  }

  var audit = document.getElementById("auditForm");
  if (audit) {
    audit.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = document.getElementById("name").value.trim();
      var company = document.getElementById("company").value.trim();
      var emailEl = document.getElementById("email");
      var phoneEl = document.getElementById("phone");
      var email = emailEl ? emailEl.value.trim() : "";
      var phone = phoneEl ? phoneEl.value.trim() : "";
      var messageEl = document.getElementById("message");
      var message = messageEl ? messageEl.value.trim() : "";
      var err = document.getElementById("formErr");
      var button = audit.querySelector("button[type=submit]");
      if (!name || !company || (!email && !phone)) {
        err.hidden = false;
        err.textContent = "Please add your name, company, and a phone or email.";
        return;
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        err.hidden = false;
        err.textContent = "Enter an email we can reply to.";
        return;
      }
      if (phone && phone.replace(/\D/g, "").length < 9) {
        err.hidden = false;
        err.textContent = "Enter a valid phone number.";
        return;
      }
      var token = turnstileToken(audit);
      if (!token) {
        err.hidden = false;
        err.textContent = "Please complete the verification check and try again.";
        return;
      }
      err.hidden = true;
      if (button) button.disabled = true;
      var popup = window.open("about:blank", "_blank");
      if (popup) popup.opener = null;
      fetch("/api/enquiry", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ intent: "audit", "cf-turnstile-response": token })
      }).then(function (response) {
        return response.json().catch(function () { return { ok: false }; }).then(function (payload) {
          return { response: response, payload: payload };
        });
      }).then(function (result) {
        if (button) button.disabled = false;
        resetTurnstile(audit);
        if (result.payload && result.payload.ok) {
          var text = "Hi Zynlo, I would like a free Lost Revenue Audit.\nName: " + name + "\nCompany: " + company;
          if (email) text += "\nEmail: " + email;
          if (phone) text += "\nPhone: " + phone;
          if (message) text += "\nMessage: " + message;
          var url = "https://wa.me/94723589231?text=" + encodeURIComponent(text);
          if (popup && !popup.closed) popup.location = url;
          else window.location.href = url;
          return;
        }
        if (popup && !popup.closed) popup.close();
        err.hidden = false;
        err.textContent = (result.response.status === 400 && result.payload && result.payload.error)
          ? result.payload.error
          : "Please complete the verification check and try again.";
      }).catch(function () {
        if (button) button.disabled = false;
        resetTurnstile(audit);
        if (popup && !popup.closed) popup.close();
        err.hidden = false;
        err.textContent = "Please complete the verification check and try again.";
      });
    });
  }

  var enquiry = document.getElementById("enquiryForm");
  if (enquiry) {
    enquiry.addEventListener("submit", function (event) {
      event.preventDefault();
      var err = document.getElementById("formErr");
      var ok = document.getElementById("formOk");
      var fallback = document.getElementById("formFallback");
      var button = enquiry.querySelector("button[type=submit]");
      err.hidden = true;
      ok.hidden = true;
      fallback.hidden = true;

      var emailEl = document.getElementById("email");
      var phoneEl = document.getElementById("phone");
      var messageEl = document.getElementById("message");
      var audienceEl = enquiry.querySelector("input[name=audience]:checked");
      var data = {
        name: document.getElementById("name").value.trim(),
        email: emailEl ? emailEl.value.trim() : "",
        phone: phoneEl ? phoneEl.value.trim() : "",
        company: document.getElementById("company").value.trim(),
        audience: audienceEl ? audienceEl.value : "",
        message: messageEl ? messageEl.value.trim() : "",
        hp: document.getElementById("hp").value,
        "cf-turnstile-response": turnstileToken(enquiry)
      };
      if (!data.name || !data.company || (!data.email && !data.phone)) {
        err.hidden = false;
        err.textContent = "Please add your name, company, and a phone or email.";
        return;
      }
      if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) {
        err.hidden = false;
        err.textContent = "Enter an email we can reply to.";
        return;
      }
      if (data.phone && data.phone.replace(/\D/g, "").length < 9) {
        err.hidden = false;
        err.textContent = "Enter a valid phone number.";
        return;
      }

      button.disabled = true;
      fetch("/api/enquiry", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(data)
      }).then(function (response) {
        return response.json().catch(function () { return { ok: false }; }).then(function (payload) {
          return { response: response, payload: payload };
        });
      }).then(function (result) {
        button.disabled = false;
        if (result.payload && result.payload.ok) {
          document.getElementById("enquiryFields").hidden = true;
          ok.hidden = false;
          return;
        }
        resetTurnstile(enquiry);
        if (result.response.status === 400 && result.payload && result.payload.error) {
          err.hidden = false;
          err.textContent = result.payload.error;
          return;
        }
        fallback.hidden = false;
      }).catch(function () {
        button.disabled = false;
        resetTurnstile(enquiry);
        fallback.hidden = false;
      });
    });
  }
})();
