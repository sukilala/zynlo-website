import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { enquiryEmailPayload, enquiryText, validateEnquiry } from "./enquiry.ts";
import worker from "./index.ts";

const valid = {
  name: "Amelia Clarke",
  email: "amelia@northshore.example",
  company: "Northshore Solar",
  audience: "uk-sme",
  message: "We want a 2-week pilot for homeowner survey bookings.",
  hp: "",
};

describe("validateEnquiry", () => {
  it("accepts a complete UK SME enquiry", () => {
    const result = validateEnquiry(valid);
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      assert.equal(result.value.email, "amelia@northshore.example");
      assert.equal(result.value.audience, "uk-sme");
    }
  });

  it("accepts an agency partner", () => {
    const result = validateEnquiry({ ...valid, audience: "agency" });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) assert.equal(result.value.audience, "agency");
  });

  it("accepts a missing message", () => {
    const result = validateEnquiry({ ...valid, message: "   " });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) assert.equal(result.value.message, "");
  });

  it("accepts a missing audience", () => {
    const result = validateEnquiry({ ...valid, audience: "" });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) assert.equal(result.value.audience, "");
  });

  it("accepts a phone number in place of email", () => {
    const result = validateEnquiry({ ...valid, email: "", phone: "+94 72 358 9231" });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      assert.equal(result.value.email, "");
      assert.equal(result.value.phone, "+94 72 358 9231");
    }
  });

  it("rejects a submission with neither email nor phone", () => {
    const result = validateEnquiry({ ...valid, email: "", phone: "" });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.error, "Please add your name, company, and a phone or email.");
    }
  });

  it("builds a Resend payload for a phone-only enquiry without reply_to", () => {
    const result = validateEnquiry({ ...valid, email: "", phone: "+94 72 358 9231", message: "" });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      const payload = enquiryEmailPayload(result.value, "Zynlo Website <hello@zynlo.lk>", "hello@zynlo.lk");
      assert.equal(payload.reply_to, undefined);
      assert.equal(payload.to[0], "hello@zynlo.lk");
      assert.match(payload.text, /Phone: \+94 72 358 9231/);
      assert.equal(payload.text.includes("Email:"), false);
    }
  });

  it("sets reply_to when an email is present", () => {
    const result = validateEnquiry(valid);
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      const payload = enquiryEmailPayload(result.value, "Zynlo Website <hello@zynlo.lk>", "hello@zynlo.lk");
      assert.equal(payload.reply_to, "amelia@northshore.example");
    }
  });

  it("rejects an email without a domain", () => {
    const result = validateEnquiry({ ...valid, email: "amelia@" });
    assert.equal(result.ok, false);
  });

  it("rejects an unknown audience", () => {
    const result = validateEnquiry({ ...valid, audience: "founder" });
    assert.equal(result.ok, false);
  });

  it("treats a filled honeypot as a silent success", () => {
    const result = validateEnquiry({ ...valid, hp: "https://spam.example", message: "" });
    assert.deepEqual(result, { ok: true, honeypot: true });
  });

  it("strips line breaks from the name used in the subject", () => {
    const result = validateEnquiry({ ...valid, name: "Amelia\r\nBcc: evil@example.com" });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      assert.equal(result.value.name.includes("\n"), false);
      assert.equal(enquiryText(result.value).subject.includes("\n"), false);
      assert.equal(enquiryText(result.value).subject.includes("—"), false);
    }
  });

  it("rejects a message over 2,000 characters", () => {
    const result = validateEnquiry({ ...valid, message: "a".repeat(2001) });
    assert.equal(result.ok, false);
  });

  it("accepts a 2,000-character message after form posts turn newlines into CRLF", () => {
    const typed = Array.from({ length: 11 }, (_, index) => (index === 10 ? "b".repeat(190) : "a".repeat(180))).join("\n");
    assert.equal(typed.length, 2000);
    const posted = typed.replace(/\n/g, "\r\n");
    assert.equal(posted.length, 2010);
    const result = validateEnquiry({ ...valid, message: posted });
    assert.equal(result.ok, true);
    if (result.ok && !result.honeypot) {
      assert.equal(result.value.message, typed);
      assert.equal(result.value.message.includes("\r"), false);
    }
  });
});

describe("Content-Security-Policy", () => {
  it("allows Cloudflare Web Analytics while keeping strict directives in sync", async () => {
    const headersPath = path.resolve(import.meta.dirname, "../public/_headers");
    const headersText = fs.readFileSync(headersPath, "utf8");
    const match = headersText.match(/Content-Security-Policy:\s*(.+)/);
    assert.ok(match, "public/_headers should define Content-Security-Policy");
    const csp = match[1].trim();
    assert.match(csp, /script-src 'self' https:\/\/static\.cloudflareinsights\.com https:\/\/challenges\.cloudflare\.com;/);
    assert.match(csp, /connect-src 'self' https:\/\/cloudflareinsights\.com https:\/\/challenges\.cloudflare\.com;/);
    assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com;/);
    assert.match(csp, /default-src 'self';/);
    assert.match(csp, /frame-ancestors 'none';/);

    const response = await worker.fetch(
      new Request("https://www.zynlo.lk/api/enquiry", { method: "OPTIONS" }),
      {} as Env,
    );
    assert.equal(response.headers.get("content-security-policy"), csp);
  });
});

function assetVersion(fileName: string): string {
  const filePath = path.resolve(import.meta.dirname, "../public", fileName);
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 12);
}

function htmlFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...htmlFiles(full));
    else if (entry.name.endsWith(".html")) files.push(full);
  }
  return files;
}

describe("static assets", () => {
  it("cache-busts site.css and site.js while keeping the long cache headers", () => {
    const cssVersion = assetVersion("site.css");
    const jsVersion = assetVersion("site.js");
    const publicDir = path.resolve(import.meta.dirname, "../public");
    const pages = htmlFiles(publicDir);
    assert.ok(pages.length >= 8, "expected the public HTML pages");
    for (const page of pages) {
      const html = fs.readFileSync(page, "utf8");
      assert.match(html, new RegExp(`href="/site\\.css\\?v=${cssVersion}"`), `${page} should cache-bust site.css`);
      assert.match(html, new RegExp(`src="/site\\.js\\?v=${jsVersion}"`), `${page} should cache-bust site.js`);
      assert.equal(html.includes('href="/site.css"'), false, `${page} still references unversioned site.css`);
      assert.equal(html.includes('src="/site.js"'), false, `${page} still references unversioned site.js`);
    }

    const workerSource = fs.readFileSync(path.resolve(import.meta.dirname, "index.ts"), "utf8");
    assert.match(workerSource, new RegExp(`href="/site\\.css\\?v=${cssVersion}"`));

    const headersText = fs.readFileSync(path.join(publicDir, "_headers"), "utf8");
    assert.match(headersText, /\/\*\.css\n {2}Cache-Control: public, max-age=86400, stale-while-revalidate=604800/);
    assert.match(headersText, /\/\*\.js\n {2}Cache-Control: public, max-age=86400, stale-while-revalidate=604800/);
  });

  it("keeps a native FAQ marker and readable primary hover contrast", () => {
    const css = fs.readFileSync(path.resolve(import.meta.dirname, "../public/site.css"), "utf8");
    assert.equal(css.includes("list-style: none"), false);
    assert.equal(css.includes("::-webkit-details-marker"), false);
    assert.match(css, /\.faq-item summary::marker/);
    assert.match(css, /\.prose a\.btn-primary:hover,\s*\.prose a\.btn-primary:focus-visible \{ color: #111; \}/);
    assert.match(css, /\.mobile-menu \.btn-primary:hover,\s*\.mobile-menu \.btn-primary:focus-visible \{ color: #111; \}/);
  });

  it("publishes the approved UK seat prices and drops the old rate-card wording", () => {
    const uk = fs.readFileSync(path.resolve(import.meta.dirname, "../public/uk/index.html"), "utf8");
    const terms = fs.readFileSync(path.resolve(import.meta.dirname, "../public/terms/index.html"), "utf8");
    assert.match(uk, /id="pricing"/);
    assert.match(uk, /£352\.50/);
    assert.match(uk, /£705/);
    assert.match(uk, /per seat \/ two weeks/);
    assert.match(uk, /per seat \/ month/);
    assert.match(uk, /Start the pilot/);
    assert.match(uk, /"price": "352\.50"/);
    assert.match(uk, /"price": "705"/);
    assert.match(uk, /"priceCurrency": "GBP"/);
    assert.equal(uk.includes("no public rate card"), false);
    assert.equal(uk.includes("Pricing is discussed on the brief"), false);
    assert.equal(uk.includes("discussed case by case"), false);
    assert.equal(terms.includes("does not list a figure"), false);
    assert.match(terms, /£705 per seat per month/);
    assert.match(terms, /£352\.50 per seat/);
  });

  it("publishes the approved UK data-handling list without extra compliance claims", () => {
    const uk = fs.readFileSync(path.resolve(import.meta.dirname, "../public/uk/index.html"), "utf8");
    assert.match(uk, /id="data"/);
    assert.match(uk, /How we handle your data\./);
    assert.match(uk, /We sign a Data Processing Agreement before any work starts, and act only on your instructions\./);
    assert.match(uk, /Transfers outside the UK are covered by the UK's standard contract terms \(IDTA or UK Addendum\)\./);
    assert.match(uk, /We only call data you've screened against TPS and CTPS, and we stop calling anyone who asks, straight away\./);
    assert.match(uk, /Calls are recorded with notice, and recordings are deleted when you ask or when the agreed retention period ends\./);
    assert.match(uk, /Your data lives in our CRM on Google Cloud, encrypted in transit and at rest\. Only approved staff can sign in, each with their own login and role\./);
    assert.match(uk, /Every agent signs an NDA and is trained on data protection\./);
    assert.match(uk, /If anything goes wrong, we tell you within 24 hours so you can meet your 72-hour ICO deadline\./);
    assert.equal(/GDPR compliant/i.test(uk), false);
    assert.equal(/end-to-end encryption/i.test(uk), false);
    assert.equal(/ISO 27001|SOC 2|certified/i.test(uk), false);
  });
});

describe("POST /api/enquiry", () => {
  it("accepts a phone-only enquiry past validation", async () => {
    const response = await worker.fetch(
      new Request("https://www.zynlo.lk/api/enquiry", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          name: "Amelia Clarke",
          company: "Northshore Solar",
          phone: "+94 72 358 9231",
          hp: "",
        }),
      }),
      {} as Env,
    );
    assert.equal(response.status, 503);
    const payload = await response.json() as { ok: boolean; error?: string };
    assert.equal(payload.ok, false);
    assert.equal((payload.error ?? "").includes("phone or email"), false);
  });

  it("tells a no-JavaScript visitor to use WhatsApp when delivery fails", async () => {
    const response = await worker.fetch(
      new Request("https://www.zynlo.lk/api/enquiry", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          name: "Amelia Clarke",
          company: "Northshore Solar",
          phone: "+94 72 358 9231",
          hp: "",
        }),
      }),
      {} as Env,
    );
    assert.equal(response.status, 503);
    const html = await response.text();
    assert.match(html, /<h1>Please use WhatsApp<\/h1>/);
    assert.match(html, /Use WhatsApp and include your name, company, and what you need/);
    assert.match(html, /href="https:\/\/wa\.me\/94723589231"/);
    assert.equal(html.includes("Please email us directly"), false);
    assert.equal(html.includes("hello@zynlo.lk"), false);
  });
});

describe("Turnstile", () => {
  const originalFetch = globalThis.fetch;

  function enquiryRequest(body: Record<string, string>, headers: Record<string, string> = {}) {
    return new Request("https://www.zynlo.lk/api/enquiry", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        origin: "https://www.zynlo.lk",
        ...headers,
      },
      body: JSON.stringify(body),
    }) as Parameters<NonNullable<typeof worker.fetch>>[0];
  }

  it("skips verification when TURNSTILE_SECRET_KEY is not set", async () => {
    const response = await worker.fetch(enquiryRequest(valid), {} as Env);
    assert.equal(response.status, 503);
    const payload = await response.json() as { ok: boolean };
    assert.equal(payload.ok, false);
  });

  it("rejects a missing token with a 400 JSON error", async () => {
    const response = await worker.fetch(enquiryRequest(valid), { TURNSTILE_SECRET_KEY: "test-secret" } as Env);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "Please complete the verification check and try again.",
    });
  });

  it("tells a no-JavaScript visitor to use WhatsApp when verification cannot run", async () => {
    const uk = fs.readFileSync(path.resolve(import.meta.dirname, "../public/uk/index.html"), "utf8");
    assert.match(uk, /Without JavaScript, use WhatsApp and include your name, company, and a phone or email/);
    assert.equal(uk.includes("This form still sends if JavaScript is off"), false);

    const response = await worker.fetch(
      new Request("https://www.zynlo.lk/api/enquiry", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://www.zynlo.lk",
        },
        body: new URLSearchParams({
          name: "Amelia Clarke",
          company: "Northshore Solar",
          phone: "+94 72 358 9231",
          hp: "",
        }),
      }) as Parameters<NonNullable<typeof worker.fetch>>[0],
      { TURNSTILE_SECRET_KEY: "test-secret" } as Env,
    );
    assert.equal(response.status, 400);
    const html = await response.text();
    assert.match(html, /<h1>Please use WhatsApp<\/h1>/);
    assert.match(html, /Use WhatsApp and include your name, company, and what you need/);
    assert.match(html, /href="https:\/\/wa\.me\/94723589231"/);
    assert.equal(html.includes("Please complete the verification check"), false);
  });

  it("asks a native form post to retry when a Turnstile token fails", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        return new Response(JSON.stringify({ success: false, "error-codes": ["timeout-or-duplicate"] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    try {
      const response = await worker.fetch(
        new Request("https://www.zynlo.lk/api/enquiry", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: "https://www.zynlo.lk",
          },
          body: new URLSearchParams({
            name: "Amelia Clarke",
            company: "Northshore Solar",
            phone: "+94 72 358 9231",
            hp: "",
            "cf-turnstile-response": "expired-token",
          }),
        }) as Parameters<NonNullable<typeof worker.fetch>>[0],
        { TURNSTILE_SECRET_KEY: "test-secret" } as Env,
      );
      assert.equal(response.status, 400);
      const html = await response.text();
      assert.match(html, /<h1>Check the form<\/h1>/);
      assert.match(html, /Please complete the verification check and try again/);
      assert.equal(html.includes("needs JavaScript"), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects a failed token after Siteverify", async () => {
    const calls: { url: string; body: string }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: String(init?.body ?? "") });
      if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        return new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    try {
      const response = await worker.fetch(
        enquiryRequest(
          { ...valid, "cf-turnstile-response": "bad-token" },
          { "CF-Connecting-IP": "203.0.113.10" },
        ),
        { TURNSTILE_SECRET_KEY: "test-secret" } as Env,
      );
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        ok: false,
        error: "Please complete the verification check and try again.",
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
      const posted = new URLSearchParams(calls[0]?.body);
      assert.equal(posted.get("secret"), "test-secret");
      assert.equal(posted.get("response"), "bad-token");
      assert.equal(posted.get("remoteip"), "203.0.113.10");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps enquiry validation unchanged after a verified token", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    try {
      const response = await worker.fetch(
        enquiryRequest({
          name: "Amelia Clarke",
          company: "Northshore Solar",
          hp: "",
          "cf-turnstile-response": "good-token",
        }),
        { TURNSTILE_SECRET_KEY: "test-secret" } as Env,
      );
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        ok: false,
        error: "Please add your name, company, and a phone or email.",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("accepts a verified audit check without sending email", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    try {
      const response = await worker.fetch(
        enquiryRequest({ intent: "audit", "cf-turnstile-response": "good-token" }),
        { TURNSTILE_SECRET_KEY: "test-secret" } as Env,
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
