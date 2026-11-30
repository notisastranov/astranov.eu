const { resolve } = require("../sb-anon");

function phoneForms(phone) {
  const digits = phone.replace(/[^\d]/g, "");
  if (digits.length < 8 || digits.length > 15) return [];
  const forms = [phone, digits, "+" + digits, "00" + digits];
  if (digits.startsWith("30") && digits.length === 12) {
    const local = digits.slice(2);
    const spaced = local.slice(0, 5) + " " + local.slice(5);
    forms.push(local, spaced, "+30 " + local, "+30 " + spaced);
  }
  return [...new Set(forms)];
}

module.exports = async function vendorClaims(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "method" });
  const authorization = req.headers.authorization || "";
  if (!/^Bearer \S+$/i.test(authorization)) return res.status(401).json({ error: "auth_required" });
  try {
    const { sb, anon } = await resolve();
    const headers = { apikey: anon, Authorization: authorization };
    const signal = AbortSignal.timeout(5500);
    const auth = await fetch(sb + "/auth/v1/user", { headers, signal });
    if (auth.status === 401 || auth.status === 403) return res.status(401).json({ error: "auth_required" });
    if (!auth.ok) throw new Error("Account verification unavailable");
    const user = await auth.json();
    const email = user.email_confirmed_at && /^[^\s@]{1,100}@[^\s@]{1,100}$/.test(user.email || "") ? user.email : "";
    const phones = user.phone_confirmed_at && /^[\d+ ()-]{8,32}$/.test(user.phone || "") ? phoneForms(user.phone) : [];
    const expressions = [];
    function addContacts(fields, values) {
      if (!values.length) return;
      const terms = [...new Set(values)].map(value => JSON.stringify(value)).join(",");
      for (const field of fields) expressions.push(field + ".in.(" + terms + ")");
    }
    addContacts(["address->>email", "tags->>email", 'tags->>"contact:email"'], email ? [email, email.toLowerCase()] : []);
    addContacts(["address->>phone", "tags->>phone", 'tags->>"contact:phone"', 'tags->>"contact:mobile"'], phones);
    if (!expressions.length) return res.status(200).json({ vendors: [] });
    const query = new URLSearchParams({
      select: "id,name,lat,lng", is_active: "eq.true", owner_id: "is.null",
      or: "(" + expressions.join(",") + ")", order: "name,id", limit: "12"
    });
    const response = await fetch(sb + "/rest/v1/vendors?" + query, { headers, signal });
    if (!response.ok) throw new Error("Vendor lookup unavailable");
    return res.status(200).json({ vendors: await response.json() });
  } catch {
    return res.status(503).json({ error: "vendor_lookup_unavailable" });
  }
};
