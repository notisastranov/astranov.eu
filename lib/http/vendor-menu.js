const { resolve } = require("../sb-anon");
const publishedMenu = require("../published-menu");
const oldTown = require("../../supabase/functions/_shared/rhodes-old-town-osm.json");

async function publishedListing(ref, signal) {
  const saved = oldTown.vendors.find(row => row.id === ref);
  // The only external lookup accepts an OpenStreetMap element ID.
  const match = /^osm_(?:(w|r)_)?([1-9]\d{0,15})$/.exec(ref);
  if (!match || saved?.website) return saved;
  const type = match[1] === "w" ? "way" : match[1] === "r" ? "relation" : "node";
  try {
    const response = await fetch(`https://api.openstreetmap.org/api/0.6/${type}/${match[2]}.json`, {
      signal, headers: { Accept: "application/json", "User-Agent": "AstranovSpaceNet/1.0 (vendor profiles)" }
    });
    if (!response.ok) return saved;
    const { elements } = await response.json();
    const tags = elements?.find(row => row.type === type && String(row.id) === match[2])?.tags;
    if (!tags || tags.disused || tags.abandoned || ![tags.shop,tags.amenity,tags.craft,tags.office,tags.tourism].some(Boolean)) return saved;
    return { ...saved, website: tags.website || tags["contact:website"] || saved?.website,
      email: tags.email || tags["contact:email"] || saved?.email, phone: tags.phone || tags["contact:phone"] || saved?.phone,
      hours: tags.opening_hours || saved?.hours, tags };
  } catch { return saved; }
}

function cleanProduct(row) {
  if (!row || typeof row.name !== "string" || !row.name.trim() || row.name.length > 80 ||
      typeof row.note !== "string" || row.note.length > 300 ||
      typeof row.category !== "string" || row.category.length > 60 ||
      typeof row.photo !== "string" || row.photo.length > 140000 || (row.photo && !/^(?:https:\/\/\S{1,2040}|data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2})$/.test(row.photo)) ||
      !["goods", "service", "support", "other"].includes(row.offer_type || "goods") ||
      !Number.isFinite(row.price) || row.price < 0.01 || row.price > 9999.99 ||
      !Number.isInteger(row.quantity) || row.quantity < 0 || row.quantity > 99999 ||
      (row.days != null && (!Array.isArray(row.days) || !row.days.length ||
        row.days.length > 7 || row.days.some(day => !Number.isInteger(day) || day < 0 || day > 6)))) return null;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!!row.from !== !!row.until || (row.from && (typeof row.from !== "string" || typeof row.until !== "string" ||
      !time.test(row.from) || !time.test(row.until)))) return null;
  if (row.weight_g != null && (!Number.isFinite(row.weight_g) || row.weight_g<=0) ||
      row.volume_ml != null && (!Number.isInteger(row.volume_ml) || row.volume_ml<1 || row.volume_ml>9999999) ||
      row.temperature_c != null && !Number.isFinite(row.temperature_c) ||
      !!row.produced_at !== !!row.lifetime_minutes ||
      row.produced_at && (!Number.isFinite(Date.parse(row.produced_at)) || !Number.isInteger(row.lifetime_minutes) || row.lifetime_minutes<1 || row.lifetime_minutes>5256000)) return null;
  return {
    weight_g:row.weight_g ?? null, volume_ml:row.volume_ml ?? null, temperature_c:row.temperature_c ?? null, produced_at:row.produced_at || null, lifetime_minutes:row.lifetime_minutes || null,
    name: row.name.trim(), note: row.note, category: row.category, photo: row.photo,
    offer_type: row.offer_type || "goods",
    price: Math.round(row.price * 100) / 100, quantity: row.quantity, days: row.days || null,
    from: row.from || "", until: row.until || "",
    hours: row.from && row.from !== row.until ? row.from + "–" + row.until : "All day"
  };
}

module.exports = async function vendorMenu(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "method" });
  const vendor = new URL(req.url, "https://spacenet.astranov.eu").searchParams.get("vendor") || "";
  if (!/^[\w:-]{1,128}$/.test(vendor)) return res.status(400).json({ error: "invalid_vendor" });
  const write = req.method === "POST";
  const auth = req.headers.authorization || "";
  if (write && !/^Bearer \S+$/i.test(auth)) return res.status(401).json({ error: "auth_required" });
  try {
    const { anon, sb } = await resolve();
    if (!anon) return res.status(503).json({ error: "menu_unavailable" });
    const headers = { apikey: anon, Authorization: write ? auth : "Bearer " + anon };
    const signal = AbortSignal.timeout(5000);
    if (!write) {
      const filters = new URLSearchParams({ id: "eq." + vendor, select: "items,address,name,category,tags", limit: 1 });
      const response = await fetch(sb + "/rest/v1/vendors?" + filters, { headers, signal });
      if (!response.ok) return res.status(503).json({ error: "menu_unavailable" });
      const [row] = await response.json();
      const discovered = row ? null : await publishedListing(vendor, signal);
      const saved = Array.isArray(row?.items) ? row.items : [];
      const site = row?.address?.website || row?.tags?.website || row?.tags?.["contact:website"] || discovered?.website;
      const knownPhone = row?.address?.phone || row?.tags?.phone || row?.tags?.["contact:phone"] || discovered?.phone;
      const found = typeof site === "string" && site ? await publishedMenu(site.startsWith("//") ? "https:" + site :
        /^https?:\/\//i.test(site) ? site.replace(/^http:/i,"https:") : "https://" + site) : {};
      const published = saved.filter(item=>item && !item.sample);
      const items = published.length ? published : found.items || [];
      let canEdit = false;
      if (row && /^Bearer \S+$/i.test(auth)) {
        const check = await fetch(sb+"/rest/v1/rpc/sn_can_edit_menu",{method:"POST",headers:{apikey:anon,Authorization:auth,"Content-Type":"application/json"},body:JSON.stringify({vendor_ref:vendor}),signal:AbortSignal.timeout(4000)}).catch(() => null);
        canEdit = Boolean(check?.ok && await check.json().catch(() => false) === true);
      }
      return res.status(200).json({registered:Boolean(row),found:Boolean(row || discovered),stored:!!saved.length,items,canEdit,
        logo:found.logo || discovered?.logo,cover:found.cover,messaging:found.messaging,
        email:row?.address?.email || row?.tags?.email || row?.tags?.["contact:email"] || discovered?.email || found.email,
        phone:knownPhone || found.phone,website:site,address:row?.address,streetAddress:discovered?.streetAddress,
        hours:row?.tags?.opening_hours || discovered?.hours || found.hours});
    }
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 200) {
      return res.status(400).json({ error: "invalid_menu" });
    }
    const products = body.items.map(cleanProduct);
    if (products.some(row => !row)) return res.status(400).json({ error: "invalid_menu" });
    const edit = Number.isInteger(body.index) && products.length===1;
    const response = await fetch(sb + "/rest/v1/rpc/" + (edit?"sn_replace_menu_item":"sn_append_vendor_menu"), {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, signal,
      body: JSON.stringify(edit?{vendor_ref:vendor,position_idx:body.index,previous:body.previous,product:products[0]}:{ vendor_ref: vendor, products })
    });
    if (!response.ok) return res.status(response.status === 403 || response.status === 401 ? 403 : 503).json({ error: "menu_unavailable" });
    return res.status(200).json({ items: await response.json() });
  } catch (error) {
    return res.status(error instanceof SyntaxError ? 400 : 503).json({ error: "menu_unavailable" });
  }
};
