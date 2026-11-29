/** PayPal server helper. Secrets stay in env. Never ship to the client. */
function mode() {
  var m = String(process.env.PAYPAL_MODE || process.env.PAYPAL_ENV || "live").toLowerCase();
  return m === "sandbox" || m === "test" ? "sandbox" : "live";
}
function base() {
  return mode() === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
}
function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  res.setHeader("Cache-Control", "no-store");
}
function keyed() {
  return !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
}
async function token() {
  var id = process.env.PAYPAL_CLIENT_ID || "";
  var secret = process.env.PAYPAL_CLIENT_SECRET || "";
  if (!id || !secret) throw new Error("paypal_not_configured");
  var r = await fetch(base() + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  var j = await r.json().catch(function () {
    return {};
  });
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || "paypal_token");
  return j.access_token;
}
function payee() {
  var merchant = String(process.env.PAYPAL_MERCHANT_ID || "").trim();
  var address = mode() === "live" ? "notisastranov@gmail.com" : String(process.env.PAYPAL_SANDBOX_PAYEE_EMAIL || "").trim();
  return address ? { email_address: address } :
    /^[2-9A-HJ-NP-Z]{13}$/.test(merchant) ? { merchant_id: merchant } : undefined;
}
function matchesPayee(order) {
  var expected = payee();
  if (!expected) return mode() === "sandbox";
  var units = order?.purchase_units;
  if (!Array.isArray(units) || units.length !== 1) return false;
  var actual = units[0].payee;
  if (expected.merchant_id) return actual?.merchant_id === expected.merchant_id;
  const actualEmail = String(actual?.email_address || "").trim().toLowerCase();
  if (actualEmail) return actualEmail === expected.email_address.toLowerCase();
  const knownMerchant = String(process.env.PAYPAL_MERCHANT_ID || "").trim();
  return /^[2-9A-HJ-NP-Z]{13}$/.test(knownMerchant) && actual?.merchant_id === knownMerchant;
}
module.exports = { mode, base, cors, keyed, token, payee, matchesPayee };
