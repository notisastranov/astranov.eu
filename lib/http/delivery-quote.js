const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

module.exports = async function deliveryQuote(res, { sb, anon, auth, details }) {
  if (typeof details?.id !== "string" || !uuid.test(details.id)) return res.status(400).json({ error: "invalid_order" });
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SB_SERVICE_ROLE_KEY;
  if (!service) return res.status(503).json({ error: "route_unavailable" });

  const account = await fetch(sb + "/auth/v1/user", {
    headers: { apikey: anon, Authorization: auth }, signal: AbortSignal.timeout(3500)
  });
  if (account.status === 401 || account.status === 403) return res.status(401).json({ error: "auth_required" });
  if (!account.ok) return res.status(503).json({ error: "route_unavailable" });
  const viewer = (await account.json()).id;
  if (typeof viewer !== "string" || !uuid.test(viewer)) return res.status(401).json({ error: "auth_required" });

  async function quoteRpc(method, args) {
    const response = await fetch(sb + "/rest/v1/rpc/" + method, {
      method: "POST", signal: AbortSignal.timeout(3500),
      headers: { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json" },
      body: JSON.stringify({ order_id: details.id, viewer, ...args })
    });
    return response.ok ? response.json() : { error: "route_unavailable" };
  }

  const context = await quoteRpc("sn_delivery_quote_context");
  if (!context) return res.status(409).json({ error: "assignment_changed" });
  if (context.error) return res.status(503).json({ error: context.error });
  if (!context.quote) {
    const points = [context.pickup, context.vendor, context.drop];
    if (context.base) points.push(context.base);
    if (!points.every(point => Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 &&
        Number.isFinite(point.lng) && Math.abs(point.lng) <= 180)) {
      return res.status(503).json({ error: "route_unavailable" });
    }
    const path = points.map(point => point.lng.toFixed(5) + "," + point.lat.toFixed(5)).join(";");
    const response = await fetch("https://router.project-osrm.org/route/v1/driving/" + path + "?overview=false", {
      signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    const route = response?.ok && await response.json().catch(() => null);
    const legs = route?.routes?.[0]?.legs;
    if (route?.code !== "Ok" || !Array.isArray(legs) || legs.length !== points.length - 1 ||
        legs.some(leg => !Number.isFinite(leg.distance) || leg.distance < 0 || leg.distance > 100000)) {
      return res.status(503).json({ error: "route_unavailable" });
    }
    const quote = await quoteRpc("sn_save_delivery_quote", {
      assignment_driver: context.assignment_driver, meters: legs.map(leg => Math.round(leg.distance))
    });
    if (!quote || quote.error) return res.status(503).json({ error: quote?.error || "route_unavailable" });
  }
  return res.status(200).json({ ok: true });
};
