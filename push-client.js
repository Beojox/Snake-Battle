(() => {
  const button=document.getElementById("pushToggle");
  const hint=document.getElementById("pushHint");
  const social=document.getElementById("social");
  function showFriends(){
    social.open=true;
    window.dispatchEvent(new Event("friendsRefresh"));
    if (!social.hidden) social.scrollIntoView({block:"start"});
  }
  if("serviceWorker" in navigator)
    navigator.serviceWorker.addEventListener("message",e=>{ if(e.data==="friends") showFriends(); });
  let initialized=false;
  window.addEventListener("snakeLogin",async()=>{
    if(initialized) return;
    initialized=true;
    if(location.hash==="#freunde") showFriends();
    if(/iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches){
      hint.textContent="Für Mitteilungen in Safari über „Teilen“ zum Home-Bildschirm hinzufügen und dort öffnen (ab iOS 16.4).";
      return;
    }
    if(!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)){
      hint.textContent="Push-Mitteilungen sind hier nicht verfügbar.";
      return;
    }
    let sub,reg,key;
    const save=async()=>{
      await request("push",{enabled:true,subscription:sub.toJSON()});
      button.textContent="Mitteilungen ausschalten";
      hint.textContent="Anfragen und Duelle bei aktiver Anmeldung auf diesem Gerät.";
    };
    try {
      await navigator.serviceWorker.register("/sw.js");
      reg=await navigator.serviceWorker.ready;
      sub=await reg.pushManager.getSubscription();
      key=(await request("push",{config:true})).publicKey;
      button.hidden=false;
      button.disabled=true;
      if(sub && Notification.permission==="granted") await save();
      else hint.textContent="Für Freundschaftsanfragen und Duelleinladungen.";
    } catch {
      hint.textContent="Mitteilungen derzeit nicht verfügbar. Bitte Seite neu laden.";
      button.hidden=true;
      return;
    }
    button.disabled=false;
    async function renew(){
      if(!sub || button.disabled || document.hidden || Notification.permission!=="granted") return;
      try { await save(); } catch { hint.textContent="Mitteilungen derzeit nicht erreichbar. Bitte Anmeldung prüfen."; }
    }
    document.addEventListener("visibilitychange",renew);
    setInterval(renew,300000);
    button.onclick=async()=>{
      button.disabled=true;
      try {
        if(sub){
          await request("push",{enabled:false,subscription:sub.toJSON()});
          await sub.unsubscribe();
          sub=null;
          button.textContent="Mitteilungen aktivieren";
          hint.textContent="Mitteilungen sind ausgeschaltet.";
        } else {
          if(await Notification.requestPermission()!=="granted"){
            hint.textContent="Bitte Mitteilungen in den Geräteeinstellungen erlauben.";
            return;
          }
          const bytes=atob(key.replace(/-/g,"+").replace(/_/g,"/")+"=");
          sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(bytes,c=>c.charCodeAt(0))});
          try { await save(); }
          catch(e){ await sub.unsubscribe().catch(()=>{});sub=null;throw e; }
        }
      } catch {
        hint.textContent="Änderung fehlgeschlagen. Bitte erneut versuchen.";
      } finally { button.disabled=false; }
    };
  });
})();
