const { resolve } = require("../sb-anon");
const storefront = new Set(["get","save","book","bookings","respond","sale","sales","void"]);
const operations = new Set(["radar","delivery","earnings"]);
const mapBookings = new Set(["map_get","map_save","map_bookings","map_availability","map_book","map_respond"]);

const workspace = new Set(["dev_home","dev_join","dev_submit","dev_approve","dev_decline","dev_retire",
  "csi_examples","csi_learn","csi_forget","csi_send","csi_status","csi_cancel"]);

// Only a verified owner can look up a submission. Never forward a SpaceNet token to GitHub.
async function mergedContribution(entry) {
  const repository="notisastranov/astranov.eu";
  if (!Number.isSafeInteger(entry.pr) || !entry.login || !entry.proof) return false;
  const response=await fetch("https://api.github.com/repos/"+repository+"/pulls/"+entry.pr,{
    headers:{Accept:"application/vnd.github+json","User-Agent":"Astranov-SpaceNet"},redirect:"error",signal:AbortSignal.timeout(3500)
  });
  if (response.status===404) return false;
  if (!response.ok) throw Error("github_unavailable");
  const pr=await response.json();
  return pr.number===entry.pr && pr.merged===true && pr.base?.repo?.full_name===repository && pr.base.ref==="main" &&
    pr.user?.login?.toLowerCase()===entry.login && String(pr.body || "").includes("SpaceNet-"+entry.proof);
}

module.exports = async function commerce(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET","POST"].includes(req.method)) return res.status(405).json({ error:"method" });
  try {
    const query=new URL(req.url,"https://astranov.eu").searchParams;
    const data = req.method === "GET"
      ? { action:query.get("map")==="1" ? "map_get" : "get", vendor:query.get("vendor") }
      : typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!data || (!storefront.has(data.action) && !operations.has(data.action) && !mapBookings.has(data.action) && !workspace.has(data.action)) ||
        JSON.stringify(data).length>(["map_save","radar"].includes(data.action)?100000:26000))
      return res.status(400).json({ error:"invalid_request" });
    const authorization = req.headers.authorization || "";
    if (!["get","map_get","map_availability"].includes(data.action) && !/^Bearer \S+$/i.test(authorization))
      return res.status(401).json({ error:"sign_in" });
    const { sb, anon } = await resolve();
    if (!anon) return res.status(503).json({ error:"service_unavailable" });
    const rpc=workspace.has(data.action) ? "sn_csi_workspace" : operations.has(data.action) ? "sn_operations" : mapBookings.has(data.action) ? "sn_map_booking" : "sn_storefront";
    const request = data => fetch(sb + "/rest/v1/rpc/" + rpc, {
      method:"POST", headers:{ apikey:anon, Authorization:authorization || "Bearer "+anon, "Content-Type":"application/json" },
      body:JSON.stringify({data}), signal:AbortSignal.timeout(8500)
    });
    if (data.action==="dev_approve") {
      const check=await request({action:"dev_verify",id:data.id});
      if (!check.ok) return res.status(check.status===401?401:403).json({error:"access_denied"});
      if (!await mergedContribution(await check.json())) return res.status(409).json({error:"unverified_pr"});
    }
    const upstream=await request(data);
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
