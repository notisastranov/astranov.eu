const { resolve } = require("../sb-anon");

module.exports = async function resourceFleet(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const authorization = req.headers.authorization || "";
  if (!/^Bearer \S+$/i.test(authorization)) return res.status(401).json({ error: "sign_in" });
  try {
    const { action, details } = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    if (!["heartbeat", "device", "fleet", "device-settings"].includes(action) || !details ||
        !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(details.device || "")) {
      return res.status(400).json({ error: "invalid_request" });
    }
    const { sb, anon } = await resolve();
    const response = await fetch(sb + "/rest/v1/rpc/sn_resource_fleet", {
      method: "POST",
      headers: { apikey: anon, Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ action, details }),
      signal: AbortSignal.timeout(8000)
    });
    if (response.ok) return res.status(200).json(await response.json());
    if (response.status === 401 || response.status === 403) return res.status(401).json({ error: "sign_in" });
    if (response.status === 400) return res.status(400).json({ error: "invalid_request" });
  } catch {}
  return res.status(503).json({ error: "fleet_unavailable" });
};
