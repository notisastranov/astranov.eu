const { createHmac } = require("node:crypto");
const { isIP } = require("node:net");
const config = require("../../sb-anon");

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const unavailable = "Support is temporarily unavailable. Your message is still in the drawer.";

function input(req) {
  let body = req.body;
  if (typeof body === "string") body = JSON.parse(body);
  const { request_id, subject, message } = body || {};
  if (typeof request_id !== "string" || !uuid.test(request_id) ||
      typeof subject !== "string" || typeof message !== "string") return null;
  const title = subject.trim(), details = message.trim();
  if (title.length < 5 || title.length > 100 || details.length < 10 || details.length > 1000) return null;
  return { request_id, title, details };
}

function guestSource(req) {
  const forwarded = process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : "";
  const address = String(forwarded || "").split(",")[0].trim();
  return isIP(address) ? address : req.socket?.remoteAddress || "unknown";
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") return res.status(200).json({ ok: true, desk: true });
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Method not allowed." });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
    return res.status(415).json({ ok: false, error: "Send the request as JSON." });
  }
  let request;
  try { request = input(req); } catch (_) {}
  if (!request) return res.status(400).json({ ok: false, error: "Enter a subject and describe the problem in 10 to 1,000 characters." });
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SB_SERVICE_ROLE_KEY;
  if (!service) return res.status(503).json({ ok: false, error: unavailable });
  try {
    let requester = null;
    let sb = config.envSb() || (await config.resolve()).sb;
    const auth = req.headers.authorization;
    if (auth) {
      const bearer = /^Bearer (\S+)$/i.exec(auth);
      if (!bearer) return res.status(401).json({ ok: false, error: "Sign in again to send this request." });
      const publicConfig = await config.resolve();
      sb = publicConfig.sb;
      const user = await fetch(sb + "/auth/v1/user", {
        headers: { apikey: publicConfig.anon, Authorization: auth },
        signal: AbortSignal.timeout(8000)
      });
      if (user.status === 401 || user.status === 403) {
        return res.status(401).json({ ok: false, error: "Sign in again to send this request." });
      }
      if (!user.ok) throw new Error("Support could not verify the account");
      requester = (await user.json()).id;
      if (typeof requester !== "string" || !uuid.test(requester)) throw new Error("Invalid support account");
    }
    const source = requester ? "account:" + requester : "guest:" + guestSource(req);
    const fingerprint = createHmac("sha256", service).update(source).digest("hex");
    const stored = await fetch(sb + "/rest/v1/rpc/sn_submit_support", {
      method: "POST",
      headers: { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json" },
      body: JSON.stringify({
        submission: request.request_id,
        requester_id: requester,
        client_fingerprint: fingerprint,
        subject_line: request.title,
        request_body: request.details
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!stored.ok) throw new Error("Support storage unavailable");
    const result = await stored.json();
    if (result.error === "rate_limited") {
      res.setHeader("Retry-After", "3600");
      return res.status(429).json({ ok: false, error: "Too many support requests. Try again in an hour." });
    }
    if (result.error === "conflict") return res.status(409).json({ ok: false, error: "This request ID has been used. Try sending again." });
    if (result.ticket !== request.request_id.toLowerCase()) throw new Error("Missing support receipt");
    return res.status(200).json({ ok: true, ticket: result.ticket });
  } catch (_) {
    return res.status(503).json({ ok: false, error: unavailable });
  }
};
