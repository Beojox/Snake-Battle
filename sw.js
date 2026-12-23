self.addEventListener("push",event=>{
  let data={};
  try { data=event.data.json(); } catch {}
  const duel=data.kind==="duel";
  const body=data.expires>Date.now() && data.sender
    ? data.sender+(duel?" lädt dich zum Duell ein.":" möchte mit dir befreundet sein.")
    : "Schau unter Freunde nach neuen Anfragen und Einladungen.";
  event.waitUntil(self.registration.showNotification("Snake Battle",{
    body,icon:"/snake-192.png",tag:(duel?"duel":"friend")+"-"+data.sender
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const tab=tabs.find(t=>new URL(t.url).origin===self.location.origin);
    if(!tab) return self.clients.openWindow("/#freunde");
    await tab.focus();
    tab.postMessage("friends");
  })());
});
