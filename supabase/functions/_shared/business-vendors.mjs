import vendors from './business-vendors.json' with { type: 'json' }

export function distanceMetres(a, b) {
  const radians = Math.PI / 180
  const lat = (a.lat - b.lat) * radians / 2
  const lng = (a.lng - b.lng) * radians / 2
  const value = Math.sin(lat) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lng) ** 2
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, value)))
}

function searchText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function websiteHost(value) {
  try {
    const url = new URL(value?.includes('://') ? value : 'https://' + value)
    return value ? url.hostname.replace(/^www\./, '') : ''
  } catch { return '' }
}

function publicVendor({ aliases, websiteAliases, ...vendor }) {
  return { ...vendor, src: 'published-catalogue' }
}

export function businessVendorsNear(lat, lng, radius) {
  return vendors.filter(vendor => distanceMetres({ lat, lng }, vendor) <= radius)
}

export function findBusinessVendors(query) {
  const phrase = ' ' + searchText(query) + ' '
  return vendors.filter(vendor => [vendor.name, ...(vendor.aliases || [])].some(name =>
    phrase.includes(' ' + searchText(name) + ' '),
  )).map(publicVendor)
}

export function sameBusinessVendor(vendor, row) {
  if (row.id === vendor.id) return true
  if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng) || distanceMetres(vendor, row) > 350) return false
  const name = searchText(row.name)
  if (name === searchText(vendor.name) || vendor.aliases?.some(alias => (' ' + name + ' ').includes(' ' + searchText(alias) + ' '))) return true
  const phone = String(row.phone || '').replace(/\D/g, '').slice(-10)
  if (phone.length === 10 && phone === vendor.phone?.replace(/\D/g, '').slice(-10)) return true
  const host = websiteHost(row.website)
  return !!host && [vendor.website, ...(vendor.websiteAliases || [])].some(website => host === websiteHost(website))
}

export function mergeBusinessVendors(rows, nearby) {
  return [
    ...nearby.map(vendor => {
      const saved = rows.find(row => row.id === vendor.id)
      return { ...publicVendor(vendor), ...(saved?.menu?.length ? { menu: saved.menu } : {}) }
    }),
    ...rows.filter(row => !nearby.some(vendor => sameBusinessVendor(vendor, row))),
  ]
}
