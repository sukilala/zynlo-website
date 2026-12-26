interface Env {
  /** Set with `npx wrangler secret put RESEND_API_KEY`. Absent until that secret exists. */
  RESEND_API_KEY?: string;
  /** Set with `npx wrangler secret put TURNSTILE_SECRET_KEY`. Absent in local dev, which skips verification. */
  TURNSTILE_SECRET_KEY?: string;
}
