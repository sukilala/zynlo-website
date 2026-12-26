import assert from "node:assert/strict";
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
    assert.match(csp, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
    assert.match(csp, /connect-src 'self' https:\/\/cloudflareinsights\.com;/);
    assert.match(csp, /default-src 'self';/);
    assert.match(csp, /frame-ancestors 'none';/);

    const response = await worker.fetch(
      new Request("https://www.zynlo.lk/api/enquiry", { method: "OPTIONS" }),
      {} as Env,
    );
    assert.equal(response.headers.get("content-security-policy"), csp);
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
});
