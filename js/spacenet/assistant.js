(function (root) {
  "use strict";
  const intents = {
    next:/^(?:what (?:should|do) i do next|what(?:'s| is) next|what needs attention|help(?: me)?|τι κανω τωρα|βοηθεια)[?.!]?$|pending|overdue|που ειναι η παραγγελια|εκκρεμ/,
    tasks:/\b(?:tasks?|orders?|radar|drivers?|deliveries)\b|εργασι|παραγγελι|οδηγ/,
    wallet:/\b(?:wallet|balance|invoices?|receipts?|payments?)\b|πορτοφολ|υπολοιπ|τιμολογ/,
    fleet:/\b(?:fleet|device resources|swarm|mining|earnings)\b|συσκευ|στολ|κερδ/,
    map:/\b(?:where am i|current view|locate me|gps|map level|map view)\b|που ειμαι|χαρτ/,
    bookings:/\b(?:bookings?|reservations?|parking|marina|berths?|draw spaces?)\b|κρατησ|μαριν|σταθμευσ/,
    build:/\b(?:build|version|system status|release)\b|εκδοση|ενημερωσ/,
    history:/\b(?:learning|what (?:have you|did you) learn(?:ed|t)?|memory)\b|μαθ|μνημ/,
  };
  const names={
    next:"What needs attention?",tasks:"Show tasks and drivers",wallet:"Open my Wallet",fleet:"Show fleet and rewards",
    map:"Show my map view",bookings:"Help with bookings",build:"Which version is running?",history:"What have you learned?"
  };
  function intent(prompt) {
    const clean=String(prompt || "").trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"");
    return Object.keys(intents).find(key=>intents[key].test(clean)) || "";
  }
  function record(previous,key) {
    const learned={};
    for (const name of Object.keys(names)) {
      const count=Number(previous?.[name] || 0);
      if (Number.isFinite(count) && count>0) learned[name]=Math.min(500,Math.trunc(count));
    }
    if (Object.hasOwn(names,key)) learned[key]=Math.min(500,(learned[key] || 0)+1);
    return learned;
  }
  function suggest(learned) {
    return Object.keys(names).filter(key=>key!=="history")
      .sort((a,b)=>(learned?.[b] || 0)-(learned?.[a] || 0)).slice(0,3).map(key=>names[key]);
  }
  function summary(learned) {
    const top=Object.keys(names).filter(key=>key!=="history" && learned?.[key]>0)
      .sort((a,b)=>learned[b]-learned[a])[0];
    return top ? "I’ve learned which SpaceNet tools you use most on this device. Your most-used prompt is “"+names[top]+"”." :
      "I learn which SpaceNet tools you use on this device. I check the current records for answers about tasks, bookings and earnings.";
  }
  // Only an explicit CSI prefix opens the command grammar. Learning can route
  // a question to a read-only skill, never to the worker or wallet mutations.
  function command(input) {
    const match=String(input || "").trim().match(/^\/?(?:astranov\s+)?(?:csi|c s i)(?=$|[\s:,.!])[\s:,.!]*(.*)$/is);
    if (!match) return null;
    const q=match[1].trim();
    let m=q.match(/^(status|cancel)(?:\s+#?([a-f0-9]{8}))?[.!?]*$/i);
    if (m) return {kind:m[1].toLowerCase(),ref:m[2]?.toLowerCase() || ""};
    m=q.match(/^(fix|change|implement|build|repair|add|remove|update)\s+(.+)$/is);
    if (m) return {kind:"send",message:q};
    m=q.match(/^teach\s+(tasks|map|fleet|build|next|bookings|wallet)\s*\|\s*(.+)$/i);
    if (m) return {kind:"learn",intent:m[1].toLowerCase(),phrase:m[2].trim()};
    m=q.match(/^forget\s+(.+)$/i);
    if (m) return {kind:"forget",phrase:m[1].trim()};
    if (/^(help|commands|teach|cancel|forget|fix)?[.!?]*$/i.test(q)) return {kind:"help"};
    return {kind:"ask",question:q};
  }

  // A small single-layer text classifier trained from curated phrases.
  // Normalized unigram and bigram features, no third-party inference.
  function classify(text,examples=[]) {
    const features=s=>{
      const words=String(s).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"").match(/[\p{L}\p{N}]+/gu)?.slice(0,40)||[];
      return [...new Set(words.concat(words.slice(1).map((w,i)=>words[i]+" "+w)))];
    };
    const tokens=features(text);
    const samples=examples.filter(x=>Object.hasOwn(names,x.intent) && x.intent!=="history")
      .map(x=>({...x,features:features(x.phrase)})).filter(x=>x.features.length);
    const exact=samples.find(x=>x.features.join("|")===tokens.join("|"));
    if (exact) return exact.intent;
    const known=intent(text);
    if (known || !samples.length || !tokens.length) return known;
    const weights=new Map(), labels=Object.keys(names).filter(x=>x!=="history");
    function score(xs) {
      return labels.map(key=>[key,xs.reduce((sum,w)=>sum+(weights.get(key+":"+w)||0),0)/Math.sqrt(xs.length)])
        .sort((a,b)=>b[1]-a[1]);
    }
    for (let pass=0;pass<6;pass++) for (const {intent:key,features:xs} of samples) {
      const ranked=score(xs);
      const rival=ranked.find(([k])=>k!==key);
      if (ranked.find(([k])=>k===key)[1]>rival[1]+0.5) continue;
      for (const w of xs) for (const [k,d] of [[key,1],[rival[0],-1]]) {
        const id=k+":"+w;
        weights.set(id,(weights.get(id)||0)+d/Math.sqrt(xs.length));
      }
    }
    const [best,second]=score(tokens);
    return best[1]>=0.44 && best[1]-second[1]>0.18 ? best[0] : "";
  }
  const api={intent,record,suggest,summary,command,classify};
  if (typeof module!=="undefined") module.exports=api;
  else root.SpaceNetAssistant=api;
})(globalThis);
