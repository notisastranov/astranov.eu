// vendor-crawler: Overpass, Google Places and published merchant catalogues → vendors table
// Builds map-ready rows with GBP-style fields (name, hours, phone, website, photo)
// and social links from OSM contact:* / website discovery.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { businessVendorsNear, distanceMetres, sameBusinessVendor } from '../_shared/business-vendors.mjs'

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }

function json(body: object, status = 200) {
  return new Response(JSON.stringify(body), { status, headers })
}

const CAT: Record<string, { emoji: string; category: string; delivery: boolean }> = {
  restaurant: { emoji: '🍴', category: 'restaurant', delivery: true },
  cafe: { emoji: '☕', category: 'cafe', delivery: true },
  fast_food: { emoji: '🍟', category: 'fast_food', delivery: true },
  pizza: { emoji: '🍕', category: 'restaurant', delivery: true },
  bakery: { emoji: '🥖', category: 'bakery', delivery: true },
  ice_cream: { emoji: '🍨', category: 'cafe', delivery: true },
  bar: { emoji: '🍻', category: 'bar', delivery: false },
  pub: { emoji: '🍺', category: 'bar', delivery: false },
  pharmacy: { emoji: '💊', category: 'pharmacy', delivery: true },
  supermarket: { emoji: '🛒', category: 'supermarket', delivery: true },
  convenience: { emoji: '🛍️', category: 'shop', delivery: true },
  clothes: { emoji: '👕', category: 'shop', delivery: false },
  electronics: { emoji: '💻', category: 'shop', delivery: false },
  computer: { emoji: '💻', category: 'Business IT', delivery: false },
  office_supplies: { emoji: '🧾', category: 'Office supplies', delivery: false },
  gift: { emoji: '🎁', category: 'Gift shop', delivery: false },
  jewelry: { emoji: '💍', category: 'Jewellery', delivery: false },
  souvenirs: { emoji: '🎁', category: 'Souvenirs', delivery: false },
  cash_register: { emoji: '🧾', category: 'POS and cash registers', delivery: false },
  it: { emoji: '💻', category: 'Business IT', delivery: false },
  books: { emoji: '📖', category: 'shop', delivery: false },
  sports: { emoji: '🏀', category: 'shop', delivery: false },
  hairdresser: { emoji: '💇', category: 'service', delivery: false },
  beauty: { emoji: '💅', category: 'service', delivery: false },
  gym: { emoji: '🏃', category: 'fitness', delivery: false },
  hotel: { emoji: '🏨', category: 'hotel', delivery: false },
  hospital: { emoji: '🏥', category: 'health', delivery: false },
  marketplace: { emoji: '🏬', category: 'shop', delivery: true },
  greengrocer: { emoji: '🥬', category: 'grocery', delivery: true },
  butcher: { emoji: '🥩', category: 'grocery', delivery: true },
}

const OVERPASS_ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

function socialsFromTags(tags: Record<string, string>) {
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = tags[k]
      if (v && String(v).trim()) return String(v).trim()
    }
    return null
  }
  const normalize = (u: string | null, hostHint?: string) => {
    if (!u) return null
    let s = u.trim()
    if (/^@/.test(s) && hostHint) s = hostHint + s.slice(1)
    if (!/^https?:\/\//i.test(s) && /^[\w.-]+\.\w/.test(s)) s = 'https://' + s
    if (!/^https?:\/\//i.test(s) && hostHint && !s.includes('/')) s = hostHint + s.replace(/^@/, '')
    return s
  }
  return {
    facebook: normalize(pick('contact:facebook', 'facebook'), 'https://facebook.com/'),
    instagram: normalize(pick('contact:instagram', 'instagram'), 'https://instagram.com/'),
    twitter: normalize(pick('contact:twitter', 'twitter', 'contact:x'), 'https://x.com/'),
    youtube: normalize(pick('contact:youtube', 'youtube'), 'https://youtube.com/'),
    tiktok: normalize(pick('contact:tiktok', 'tiktok'), 'https://tiktok.com/@'),
    linkedin: normalize(pick('contact:linkedin', 'linkedin'), 'https://linkedin.com/'),
  }
}

function profileTags(tags: Record<string, string>, source: string, extra: Record<string, unknown> = {}) {
  const social = socialsFromTags(tags)
  const website = tags.website || tags['contact:website'] || tags.url || null
  const phone = tags.phone || tags['contact:phone'] || tags['contact:mobile'] || null
  const image = tags.image || tags['image:0'] || tags.wikimedia_commons || null
  const aboutParts = [
    tags.description,
    tags.cuisine ? 'Cuisine: ' + tags.cuisine : null,
    tags.opening_hours ? 'Hours: ' + tags.opening_hours : null,
  ].filter(Boolean)
  return {
    source,
    profile_source: source,
    amenity: tags.amenity || null,
    shop: tags.shop || null,
    cuisine: tags.cuisine || null,
    opening_hours: tags.opening_hours || null,
    phone,
    website,
    email: tags.email || tags['contact:email'] || null,
    cover_url: image,
    profile_url: image,
    about: aboutParts.join(' · ') || null,
    social,
    google_place_id: extra.google_place_id || null,
    google_rating: extra.google_rating ?? null,
    google_reviews: extra.google_reviews ?? null,
    google_photo_url: extra.google_photo_url || null,
    brand: tags.brand || null,
    ...extra,
  }
}

function metaFor(kind: string) {
  return CAT[kind] ?? { emoji: '🏬', category: kind.replace(/_/g, ' '), delivery: false }
}

function elLatLng(el: any): { lat: number; lng: number } | null {
  if (el.lat != null && el.lon != null) return { lat: el.lat, lng: el.lon }
  if (el.center?.lat != null && el.center?.lon != null) return { lat: el.center.lat, lng: el.center.lon }
  return null
}

function rowFromOsm(el: any) {
  const tags = el.tags || {}
  const name = tags.name || tags.brand || tags.operator
  const pos = elLatLng(el)
  if (!name || !pos) return null
  const amenity = tags.shop || tags.craft || tags.amenity || tags.tourism || tags.office || 'shop'
  const meta = metaFor(amenity)
  const id = String(el.id)
  const prefix = el.type === 'way' ? 'osm_w_' : el.type === 'relation' ? 'osm_r_' : 'osm_'
  return {
    osm_id: prefix + id,
    name: String(name),
    emoji: meta.emoji,
    category: meta.category,
    lat: pos.lat,
    lng: pos.lng,
    address: {
      street: tags['addr:street'] ?? null,
      housenumber: tags['addr:housenumber'] ?? null,
      city: tags['addr:city'] ?? null,
      postcode: tags['addr:postcode'] ?? null,
      phone: tags.phone || tags['contact:phone'] || null,
      website: tags.website || tags['contact:website'] || null,
    },
    tags: profileTags(tags, 'osm'),
    items: [],
    delivery_enabled: meta.delivery,
    is_active: true,
  }
}

async function fetchOverpass(lat: number, lng: number, radius: number) {
  const query = `[out:json][timeout:6];
(
  nwr["shop"]["shop"!~"^(vacant|no|closed|disused|construction)$"][~"^(name|brand|operator)$"~"."](around:${radius},${lat},${lng});
  nwr["craft"]["name"](around:${radius},${lat},${lng});
  nwr["amenity"~"^(restaurant|cafe|fast_food|bakery|ice_cream|bar|pub|pharmacy|marketplace|food_court)$"]["name"](around:${radius},${lat},${lng});
  nwr["office"="it"]["name"](around:${radius},${lat},${lng});
  nwr["tourism"~"^(hotel|hostel|guest_house)$"]["name"](around:${radius},${lat},${lng});
  nwr["leisure"="fitness_centre"]["name"](around:${radius},${lat},${lng});
);
out tags center qt 650;`

  let lastErr = 'overpass failed'
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        headers: { 'User-Agent': 'AstranovSpaceNet/1.0 (vendor-crawler)' },
        signal: AbortSignal.timeout(6500),
      })
      if (!resp.ok) {
        lastErr = `Overpass HTTP ${resp.status}`
        continue
      }
      const data = await resp.json()
      const rows = (data.elements ?? []).map(rowFromOsm).filter(Boolean) as any[]
      if (rows.length || !data.remark) return rows
    } catch (e) {
      lastErr = String(e)
    }
  }
  throw new Error(lastErr)
}

async function fetchGooglePlaces(lat: number, lng: number, radius: number) {
  const key = Deno.env.get('GOOGLE_PLACES_API_KEY') || Deno.env.get('GOOGLE_MAPS_API_KEY') || ''
  if (!key) return [] as any[]

  const types = ['restaurant', 'cafe', 'bakery', 'meal_takeaway', 'supermarket', 'pharmacy', 'store']
  const byPlace = new Map<string, any>()

  const batches = await Promise.all(types.map(async (type) => {
    try {
      const url = new URL('https://maps.googleapis.com/maps/api/place/nearbysearch/json')
      url.searchParams.set('location', `${lat},${lng}`)
      url.searchParams.set('radius', String(Math.min(radius, 5000)))
      url.searchParams.set('type', type)
      url.searchParams.set('key', key)
      const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(4500) })
      if (!resp.ok) return []
      const data = await resp.json()
      return data.results || []
    } catch {
      return []
    }
  }))
  for (const [index, type] of types.entries()) {
      for (const p of batches[index]) {
        if (!p.place_id || !p.name || !p.geometry?.location) continue
        if (byPlace.has(p.place_id)) continue
        const meta = metaFor(
          type === 'meal_takeaway' ? 'fast_food' : type === 'store' ? 'convenience' : type,
        )
        byPlace.set(p.place_id, {
          osm_id: 'ggl_' + p.place_id,
          name: p.name,
          emoji: meta.emoji,
          category: meta.category,
          lat: p.geometry.location.lat,
          lng: p.geometry.location.lng,
          address: {
            street: p.vicinity || null,
            housenumber: null,
            city: null,
            postcode: null,
            phone: null,
            website: null,
          },
          tags: profileTags(
            {
              name: p.name,
              opening_hours: p.opening_hours?.open_now != null
                ? (p.opening_hours.open_now ? 'Open now' : 'Closed now')
                : '',
            },
            'google_places',
            {
              google_place_id: p.place_id,
              google_rating: p.rating ?? null,
              google_reviews: p.user_ratings_total ?? null,
              about: [p.vicinity, p.rating != null ? `★ ${p.rating}` : null, p.types?.[0]]
                .filter(Boolean)
                .join(' · '),
            },
          ),
          items: [],
          delivery_enabled: meta.delivery,
          is_active: true,
        })
      }
  }

  // Details pass for website/phone (cap to keep latency reasonable)
  const details = [...byPlace.values()].slice(0, 18)
  await Promise.all(
    details.map(async (row) => {
      try {
        const pid = row.tags?.google_place_id
        if (!pid) return
        const url = new URL('https://maps.googleapis.com/maps/api/place/details/json')
        url.searchParams.set('place_id', pid)
        url.searchParams.set('fields', 'formatted_phone_number,international_phone_number,website,url,opening_hours')
        url.searchParams.set('key', key)
        const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(3500) })
        if (!resp.ok) return
        const data = await resp.json()
        const r = data.result || {}
        if (r.website) {
          row.address.website = r.website
          row.tags.website = r.website
        }
        const phone = r.international_phone_number || r.formatted_phone_number
        if (phone) {
          row.address.phone = phone
          row.tags.phone = phone
        }
        if (r.opening_hours?.weekday_text?.length) {
          row.tags.opening_hours = r.opening_hours.weekday_text.join('; ')
        }
        if (r.url) row.tags.google_maps_url = r.url
      } catch (_) {}
    }),
  )

  return [...byPlace.values()]
}

function mergeRows(a: any[], b: any[]) {
  const out = new Map<string, any>()
  const populated = (row: Record<string, unknown> = {}) => Object.fromEntries(
    Object.entries(row).filter(([, value]) => value != null && value !== ''),
  )
  const keyOf = (r: any) => {
    if (r.osm_id) return r.osm_id
    return `${r.name}|${Number(r.lat).toFixed(4)}|${Number(r.lng).toFixed(4)}`
  }
  for (const r of a) out.set(keyOf(r), r)
  for (const r of b) {
    const k = keyOf(r)
    const prev = out.get(k)
    if (!prev) {
      // Dedup by proximity + similar name
      let found: string | null = null
      for (const [pk, pv] of out) {
        if (Math.abs(pv.lat - r.lat) < 0.00035 && Math.abs(pv.lng - r.lng) < 0.00035) {
          const n1 = String(pv.name || '').toLowerCase()
          const n2 = String(r.name || '').toLowerCase()
          if (n1 === n2 || n1.includes(n2.slice(0, 6)) || n2.includes(n1.slice(0, 6))) {
            found = pk
            break
          }
        }
      }
      if (found) {
        const base = out.get(found)
        out.set(found, {
          ...base,
          tags: {
            ...(base.tags || {}),
            ...populated(r.tags),
            social: { ...(base.tags?.social || {}), ...populated(r.tags?.social) },
            profile_source: base.tags?.profile_source === 'osm' && r.tags?.profile_source === 'google_places'
              ? 'hybrid'
              : (r.tags?.profile_source || base.tags?.profile_source),
            cover_url: base.tags?.cover_url || r.tags?.cover_url || r.tags?.google_photo_url,
            profile_url: base.tags?.profile_url || r.tags?.profile_url || r.tags?.google_photo_url,
          },
          address: { ...(base.address || {}), ...populated(r.address) },
        })
      } else {
        out.set(k, r)
      }
    } else {
      out.set(k, {
        ...prev,
        tags: { ...(prev.tags || {}), ...populated(r.tags) },
        address: { ...(prev.address || {}), ...populated(r.address) },
      })
    }
  }
  return [...out.values()]
}

serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const sbUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const authorization = req.headers.get('Authorization')
  const trustedIngestion = Boolean(serviceKey && authorization === `Bearer ${serviceKey}`)
  if (!trustedIngestion && (!anonKey || authorization !== `Bearer ${anonKey}`)) {
    return json({ error: 'unauthorized' }, 401)
  }

  try {
    const body = await req.json().catch(() => ({}))
    const lat = Number(body.lat)
    const lng = Number(body.lng)
    if (body.lat == null || body.lng == null || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return json({ error: 'lat and lng required' }, 400)
    }

    // Client may send radius_km (SpaceNetBrain) or radius meters
    let radius = Number(body.radius)
    if (!isFinite(radius) || radius <= 0) {
      const km = Number(body.radius_km ?? body.radiusKm ?? 2)
      radius = isFinite(km) && km > 0 ? Math.round(km * 1000) : 2000
    }
    radius = Math.max(400, Math.min(radius, 8000))

    const [osmRows, gglRows] = await Promise.all([
      fetchOverpass(lat, lng, radius).catch(() => [] as any[]),
      trustedIngestion ? fetchGooglePlaces(lat, lng, radius).catch(() => [] as any[]) : [],
    ])
    const center = { lat, lng }
    const catalogue = businessVendorsNear(lat, lng, radius)
    const catalogueRows = catalogue.map(vendor => ({
      id: vendor.id,
      osm_id: 'catalogue_' + vendor.id,
      name: vendor.name,
      emoji: vendor.emoji,
      category: vendor.category,
      lat: vendor.lat,
      lng: vendor.lng,
      address: { street: vendor.streetAddress, phone: vendor.phone, website: vendor.website, email: vendor.email },
      tags: {
        source: 'published-catalogue',
        profile_url: vendor.logo,
        opening_hours: vendor.hours,
        external_ordering: vendor.externalOrdering === true,
      },
      items: vendor.menu,
      delivery_enabled: false,
      is_active: true,
    }))
    const providerRows = mergeRows(osmRows, gglRows)
      .filter(row => distanceMetres(center, row) <= radius && !catalogue.some(vendor => sameBusinessVendor(vendor, {
        ...row,
        phone: row.address?.phone || row.tags?.phone,
        website: row.address?.website || row.tags?.website,
      })))
      .sort((a, b) => distanceMetres(center, a) - distanceMetres(center, b))
      .slice(0, 250)
    const rows = [...catalogueRows, ...providerRows]

    let upserted = 0
    let dbError: string | null = null
    let published = rows
    if (rows.length && sbUrl) {
      // The public map supplies the anon key. Only an explicit service-role
      // request can use paid Google discovery or persist crawler observations.
      const sb = createClient(sbUrl, trustedIngestion ? serviceKey : anonKey)
      const ids = rows.map(r => r.osm_id)
      const fields = 'id,osm_id,name,category,emoji,lat,lng,address,tags,items,is_active'
      const readSaved = () => sb.from('vendors').select(fields).in('osm_id', ids)
      let { data: saved, error: readError } = await readSaved()
      if (readError) dbError = 'storage_unavailable'
      if (trustedIngestion && !readError) {
        const known = new Set((saved || []).map(r => r.osm_id))
        const fresh = rows.filter(r => !known.has(r.osm_id)).map(r => ({ ...r, id: r.id || r.osm_id }))
        if (fresh.length) {
          const { error } = await sb.from('vendors').upsert(fresh, { onConflict: 'id', ignoreDuplicates: true })
          if (error) dbError = 'storage_unavailable'
          else {
            upserted = fresh.length
            const refreshed = await readSaved()
            if (!refreshed.error) saved = refreshed.data
          }
        }
      }
      const savedById = new Map((saved || []).map(row => [row.osm_id, row]))
      published = rows.filter(observed => savedById.get(observed.osm_id)?.is_active !== false).map(observed => {
        const row = savedById.get(observed.osm_id)
        if (!row) return observed
        return { ...row, tags: {...observed.tags,...row.tags,
          profile_url: row.tags?.profile_url || observed.tags?.profile_url,
          cover_url: row.tags?.cover_url || observed.tags?.cover_url}, address: {...observed.address,...row.address,
          phone: row.address?.phone || observed.address?.phone,
          website: row.address?.website || observed.address?.website} }
      })
    }
    const vendors = published.sort((a, b) => distanceMetres(center, a) - distanceMetres(center, b)).map(r => ({
      id:r.id || r.osm_id, name:r.name, category:r.category, emoji:r.emoji, lat:r.lat, lng:r.lng,
      phone:r.address?.phone || r.tags?.phone, website:r.address?.website || r.tags?.website,
      email:r.address?.email || r.tags?.email, hours:r.tags?.opening_hours,
      streetAddress:[r.address?.street,r.address?.housenumber,r.address?.city].filter(Boolean).join(' '),
      menu:r.items || [], logo:r.tags?.profile_url, cover:r.tags?.cover_url,
      externalOrdering:r.tags?.external_ordering === true, src:r.tags?.source, osmRef:r.osm_id, cuisine:r.tags?.cuisine
    }))

    return json({
      ok: true,
      count: rows.length,
      upserted,
      sources: { osm: osmRows.length, google: gglRows.length, catalogue: catalogueRows.length },
      dbError,
      vendors,
    })
  } catch {
    return json({ ok: false, error: 'vendor_crawler_unavailable' }, 500)
  }
})
