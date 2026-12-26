export const AUDIENCES = {
  "uk-sme": "UK SME",
  agency: "Agency partner",
} as const;

export type Audience = keyof typeof AUDIENCES;

export type Enquiry = {
  name: string;
  email: string;
  phone: string;
  company: string;
  audience: Audience | "";
  message: string;
};

export type ValidationResult =
  | { ok: true; honeypot: true }
  | { ok: true; honeypot: false; value: Enquiry }
  | { ok: false; error: string; status: number };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanLine(value: string, max: number): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeMessage(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

export function validateEnquiry(input: Record<string, string>): ValidationResult {
  if ((input.hp ?? "").trim() !== "") {
    return { ok: true, honeypot: true };
  }

  const name = cleanLine(input.name ?? "", 80);
  const email = cleanLine(input.email ?? "", 120).toLowerCase();
  const phone = cleanLine(input.phone ?? "", 40);
  const company = cleanLine(input.company ?? "", 120);
  const audience = cleanLine(input.audience ?? "", 20);
  const message = normalizeMessage(input.message ?? "");

  if (!name || !company || (!email && !phone)) {
    return { ok: false, status: 400, error: "Please add your name, company, and a phone or email." };
  }
  if (email && !EMAIL.test(email)) {
    return { ok: false, status: 400, error: "Enter an email we can reply to." };
  }
  if (phone && phone.replace(/\D/g, "").length < 9) {
    return { ok: false, status: 400, error: "Enter a valid phone number." };
  }
  if (audience && !(audience in AUDIENCES)) {
    return { ok: false, status: 400, error: "Tell us whether you are a UK SME or an agency partner." };
  }
  if (message.length > 2000) {
    return { ok: false, status: 400, error: "Please shorten the message to 2,000 characters." };
  }

  return {
    ok: true,
    honeypot: false,
    value: {
      name,
      email,
      phone,
      company,
      audience: (audience || "") as Audience | "",
      message,
    },
  };
}

export function enquiryText(value: Enquiry): { subject: string; text: string } {
  const subject = `UK enquiry: ${value.company} / ${value.name}`.slice(0, 150);
  const lines = [
    "New UK enquiry from https://www.zynlo.lk/uk",
    "",
    `Name: ${value.name}`,
    `Company: ${value.company}`,
  ];
  if (value.email) lines.push(`Email: ${value.email}`);
  if (value.phone) lines.push(`Phone: ${value.phone}`);
  if (value.audience) lines.push(`Audience: ${AUDIENCES[value.audience]}`);
  lines.push("", "Message:", value.message || "(none)");
  return { subject, text: lines.join("\n") };
}

export function enquiryEmailPayload(
  value: Enquiry,
  from: string,
  to: string,
): {
  from: string;
  to: string[];
  reply_to?: string;
  subject: string;
  text: string;
} {
  const { subject, text } = enquiryText(value);
  return {
    from,
    to: [to],
    ...(value.email ? { reply_to: value.email } : {}),
    subject,
    text,
  };
}
