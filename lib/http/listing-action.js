const {createHmac} = require('node:crypto');
const {resolve} = require('../sb-anon');
module.exports = async function(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).json({});
  const authorization = req.headers.authorization || '';
  if (!/^Bearer \S+$/.test(authorization)) return res.status(401).json({});
  try {
    const data = typeof req.body==='string' ? JSON.parse(req.body) : req.body;
    if (!data || typeof data.kind !== "string" || JSON.stringify(data).length>(data.kind==="map-voice"?660000:data.kind==="map-vendor-save"?150000:32000)) return res.status(400).json({});
    const {sb,anon} = await resolve();
    if (["owner-role-get","owner-role-set","map-call-config"].includes(data.kind)) {
      const identity=await fetch(sb+"/auth/v1/user",{headers:{apikey:anon,Authorization:authorization},signal:AbortSignal.timeout(5000)});
      if (!identity.ok) return res.status(401).json({ok:false});
      const user=await identity.json();
      if (data.kind==="map-call-config") {
        const urls=(process.env.SN_TURN_URLS || "").split(",").map(url=>url.trim()).filter(url=>/^turns?:/.test(url));
        const secret=process.env.SN_TURN_SECRET;
        if (!urls.length || !secret) return res.status(200).json({ok:true,iceServers:[]});
        const username=Math.floor(Date.now()/1000+600)+":"+user.id;
        const credential=createHmac('sha1',secret).update(username).digest('base64');
        return res.status(200).json({ok:true,iceServers:[{urls,username,credential}]});
      }
      if (!user.email_confirmed_at || String(user.email).toLowerCase()!=="notisastranov@gmail.com") return res.status(403).json({ok:false});
    }
    const upstream = await fetch(sb+'/rest/v1/rpc/'+(data.kind.startsWith('fleet-')?'sn_fleet_map':data.kind.startsWith('map-')?'sn_map_workspace':['owner-role-get','owner-role-set'].includes(data.kind)?'sn_owner_roles':['radar-share','radar-list','radar-leave'].includes(data.kind)?'sn_radar_game':['chat-list','chat-count','chat-open','chat-send'].includes(data.kind)?'sn_profile_chat':data.kind==='inbox'?'sn_vendor_inbox':['message','message-read','notifications','order-status'].includes(data.kind)?'sn_notifications':'sn_listing_action'),{method:'POST',headers:{apikey:anon,Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify({data}),signal:AbortSignal.timeout(8000)});
    if (!upstream.ok) return res.status(upstream.status).json({ok:false});
    return res.status(200).json(await upstream.json());
  } catch {return res.status(503).json({ok:false});}
};
