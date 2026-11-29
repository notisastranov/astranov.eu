const {resolve} = require("../sb-anon");

module.exports = async function vendorOffers(req, res) {
  res.setHeader("Cache-Control", "public, max-age=20, s-maxage=30");
  if (req.method !== "GET") return res.status(405).json({error: "method"});
  try {
    const {sb, anon} = await resolve();
    const query = new URLSearchParams({
      select: "id,vendor_ref,vendor_name,published_at,lat,lng,item",
      order: "published_at.desc,id.desc",
      limit: "15"
    });
    const response = await fetch(sb + "/rest/v1/sn_vendor_offers?" + query, {
      headers: {apikey: anon, Authorization: "Bearer " + anon},
      signal: AbortSignal.timeout(5000)
    });
    if (response.ok) return res.status(200).json({offers: await response.json()});
  } catch {}
  res.setHeader("Cache-Control", "no-store");
  return res.status(503).json({error: "offers_unavailable"});
};
