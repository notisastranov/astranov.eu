const { resolve } = require("../sb-anon");
const storefront = new Set(["get","save","book","bookings","respond","sale","sales","void"]);
const operations = new Set(["radar","delivery","earnings"]);

module.exports = async function commerce(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET","POST"].includes(req.method)) return res.status(405).json({ error:"method" });
  try {
    const data = req.method === "GET"
      ? { action:"get", vendor:new URL(req.url,"https://astranov.eu").searchParams.get("vendor") }
      : typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!data || (!storefront.has(data.action) && !operations.has(data.action)) || JSON.stringify(data).length>26000)
      return res.status(400).json({ error:"invalid_request" });
    const authorization = req.headers.authorization || "";
    if (data.action !== "get" && !/^Bearer \S+$/i.test(authorization)) return res.status(401).json({ error:"sign_in" });
    const { sb, anon } = await resolve();
    if (!anon) return res.status(503).json({ error:"service_unavailable" });
    const upstream = await fetch(sb + "/rest/v1/rpc/" + (operations.has(data.action) ? "sn_operations" : "sn_storefront"), {
      method:"POST", headers:{ apikey:anon, Authorization:authorization || "Bearer "+anon, "Content-Type":"application/json" },
      body:JSON.stringify({data}), signal:AbortSignal.timeout(8500)
    });
    const result = await upstream.json();
    if (upstream.ok) return res.status(200).json(result);
    if (upstream.status===401 || upstream.status===403) return res.status(upstream.status).json({error:"access_denied"});
    if (result.code==="23505") return res.status(409).json({error:"reference_in_use"});
    if (upstream.status===400) return res.status(400).json({error:"invalid_request"});
  } catch (error) {
    if (error instanceof SyntaxError) return res.status(400).json({error:"invalid_request"});
  }
  return res.status(503).json({error:"service_unavailable"});
};
