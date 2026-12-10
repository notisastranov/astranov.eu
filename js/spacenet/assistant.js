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
  const api={intent,record,suggest,summary};
  if (typeof module!=="undefined") module.exports=api;
  else root.SpaceNetAssistant=api;
})(globalThis);
