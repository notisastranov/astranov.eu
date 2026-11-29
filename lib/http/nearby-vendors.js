const {resolve} = require("../sb-anon");
const oldTown = require("../../supabase/functions/_shared/rhodes-old-town-osm.json");

function savedVendor(row) {
  const address = row.address || {}, tags = row.tags || {};
  const cleanPhoto = value => {
    if (typeof value !== "string") return undefined;
    if (/^File:/i.test(value)) return "https://commons.wikimedia.org/wiki/Special:FilePath/" + encodeURIComponent(value.slice(5).trim());
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password &&
          !url.searchParams.has("key") && !url.searchParams.has("api_key")) return url.href;
    } catch {}
  };
  return {
    id:row.id, name:row.name, lat:row.lat, lng:row.lng, category:row.category, emoji:row.emoji,
    phone:address.phone || tags.phone || tags["contact:phone"] || tags["contact:mobile"],
    website:address.website || tags.website || tags["contact:website"],
    email:address.email || tags.email || tags["contact:email"],
    streetAddress:[address.street,address.housenumber,address.city].filter(Boolean).join(" "),
    hours:tags.opening_hours, logo:cleanPhoto(tags.profile_url), cover:cleanPhoto(tags.cover_url),
    menu:Array.isArray(row.items) ? row.items : [],
    externalOrdering:tags.external_ordering === true,
    src:tags.source,
    cuisine:tags.cuisine,
    corrected:tags.map_corrected===true,
    osmRef:row.osm_id
  };
}

module.exports = async function(req,res) {
  const params = new URL(req.url,"https://spacenet.astranov.eu").searchParams;
  const lat = Number(params.get("lat")), lng = Number(params.get("lng"));
  if (req.method !== "GET" || !params.has("lat") || !params.has("lng") || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) return res.status(400).json({});
  const {businessVendorsNear, distanceMetres, mergeBusinessVendors} = await import("../../supabase/functions/_shared/business-vendors.mjs");
  const scan = params.get("scan") === "1";
  const radius = scan ? 500 : 1500;
  const center = {lat,lng};
  const nearby = businessVendorsNear(lat,lng,radius);
  const snapshot = oldTown.vendors.filter(row => distanceMetres(center,row) <= radius).map(row => {
    const profile = savedVendor({...row, osm_id:row.id, address:row,
      tags:{profile_url:row.logo,opening_hours:row.hours,source:"osm-snapshot",cuisine:row.cuisine}});
    return {...profile, streetAddress:row.streetAddress};
  });
  const matchName = row => row.name.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").trim();
  function withLocalSources(rows) {
    const inRange = row => typeof row.name === "string" && row.name.length &&
      Number.isFinite(row.lat) && Number.isFinite(row.lng) && distanceMetres(center,row) <= radius;
    const corrected = new Map();
    for (const row of rows) if (row.corrected) {
      corrected.set(row.id,row);
      if (row.osmRef) corrected.set(row.osmRef,row);
    }
    const vendors = rows.filter(inRange);
    for (const local of snapshot) {
      if (corrected.has(local.id) && !inRange(corrected.get(local.id))) continue;
      const index = vendors.findIndex(vendor => vendor.id === local.id || vendor.osmRef === local.osmRef ||
        (matchName(vendor) === matchName(local) && distanceMetres(vendor,local) <= 35));
      if (index === -1) vendors.push(local);
      else vendors[index] = {...local,...Object.fromEntries(Object.entries(vendors[index]).filter(([,value]) => value != null && value !== ""))};
    }
    return mergeBusinessVendors(vendors,nearby.filter(row=>!corrected.has(row.id) || inRange(corrected.get(row.id)))).map(row => {
      const patch=corrected.get(row.id) || corrected.get(row.osmRef);
      return patch ? {...row,...Object.fromEntries(Object.entries(patch).filter(([key,value]) =>
        value!=null && (key!=="menu" || value.length) && (key!=="externalOrdering" || value)))} : row;
    }).filter(inRange).sort((a,b) => distanceMetres(center,a) - distanceMetres(center,b)).slice(0,100);
  }
  function send(listings, cached) {
    res.setHeader("Cache-Control", scan || cached ? "no-store" : "public,s-maxage=300");
    return res.status(200).json({vendors:withLocalSources(listings),cached,radius,attribution:snapshot.length ? oldTown.attribution : undefined});
  }
  try {
    const {sb,anon} = await resolve();
    const filters = {select:"id,osm_id,name,lat,lng,category,emoji,address,tags,items",is_active:"eq.true",order:"id",limit:"500"};
    async function queryVendors(query) {
      const result = await fetch(sb+"/rest/v1/vendors?"+query,{headers:{apikey:anon,Authorization:"Bearer "+anon},signal:AbortSignal.timeout(4000)});
      if (!result.ok) throw Error();
      return (await result.json()).map(savedVendor);
    }
    async function savedVendors() {
      const dLat = radius / 111000;
      const dLng = Math.min(180,dLat / Math.max(0.00001,Math.cos(lat*Math.PI/180)));
      const query = new URLSearchParams(filters);
      query.append("lat","gte."+(lat-dLat));
      query.append("lat","lte."+(lat+dLat));
      if (lng-dLng < -180 || lng+dLng > 180) {
        const wrap = n => ((n+540)%360)-180;
        query.set("or","(lng.gte."+wrap(lng-dLng)+",lng.lte."+wrap(lng+dLng)+")");
      } else {
        query.append("lng","gte."+(lng-dLng));
        query.append("lng","lte."+(lng+dLng));
      }
      const staticRefs = [...new Set(snapshot.concat(nearby).map(row=>row.id))];
      const saved = await Promise.all([queryVendors(query), staticRefs.length
        ? queryVendors(new URLSearchParams({...filters,"tags->>map_corrected":"eq.true",or:"(id.in.("+staticRefs.join(",")+"),osm_id.in.("+staticRefs.join(",")+"))"})).catch(()=>[])
        : []]);
      return [...new Map(saved.flat().map(row=>[row.id,row])).values()];
    }
    if (params.get("saved") === "1") return send(await savedVendors(),true);

    const response = await fetch(sb+"/functions/v1/vendor-crawler", {method:"POST", headers:{apikey:anon,Authorization:"Bearer "+anon,"Content-Type":"application/json"},body:JSON.stringify({lat,lng,radius}),signal:AbortSignal.timeout(15000)}).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) : null;
    if (Array.isArray(data?.vendors) && data.vendors.length) {
      const vendors = data.vendors.map(row => {
        const profile = savedVendor({...row, osm_id:row.osmRef, address:{phone:row.phone,website:row.website,email:row.email},
          tags:{profile_url:row.logo,cover_url:row.cover,opening_hours:row.hours,external_ordering:row.externalOrdering,source:row.src,cuisine:row.cuisine},
          items:row.menu});
        return {...profile, streetAddress:row.streetAddress || profile.streetAddress};
      });
      const live = data.sources ? data.sources.osm > 0 || data.sources.google > 0 : true;
      const saved = await savedVendors().catch(() => []);
      const merged = new Map(vendors.map(row => [row.id,row]));
      for (const row of saved) if (row.corrected || (row.src==="spacenet" && !merged.has(row.id))) merged.set(row.id,row);
      return send([...merged.values()],!live);
    }
    const saved = await savedVendors();
    if (data?.ok || saved.length || nearby.length || snapshot.length) return send(saved,true);
    return res.status(503).json({error:"discovery_unavailable"});
  } catch {
    if (nearby.length || snapshot.length) return send([],true);
    return res.status(503).json({error:"discovery_unavailable"});
  }
};
