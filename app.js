(() => {
  const cfg = window.BPC_CONFIG || {};
  const configReady = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("PASTE_") && !cfg.SUPABASE_ANON_KEY.includes("PASTE_");
  // "View as" visitor mode: this tab loads the site with no session (the real sign-in stays saved)
  const VA_VISITOR=(()=>{try{return sessionStorage.getItem("bpc-view-visitor")==="1";}catch(e){return false;}})();
  const client = configReady ? (VA_VISITOR?window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY,{auth:{storageKey:"bpc-visitor-auth",persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}):window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)) : null;
  // BPC Trio fixture details are cached for 45 s; any tournament action (submit, confirm, admin…) clears the cache
  let trioFx=null,tnRoundNames={};
  if(client){const rpc0=client.rpc.bind(client);const READS=/^tournament_(trio_fixtures?|trio_top_performers|rosters|standings_for_stage|my_matches)$/;client.rpc=(fn,args,o)=>{if(/^tournament_/.test(fn)&&!READS.test(fn))trioFx=null;return rpc0(fn,args,o);};}
  const $ = id => document.getElementById(id);
  // Temporary notice while Supabase is restricted (quota refills on 10 Dec 2026). It shows only
  // when Supabase actually refuses requests, so it disappears by itself once service is back.
  (function pauseCheck(){
    const until=Date.parse("2026-12-20T00:00:00+06:00");
    if(!configReady||Date.now()>until)return;
    const show=on=>{const el=$("pauseNotice");if(el)el.classList.toggle("hidden",!on);document.documentElement.classList.toggle("bpc-paused",on);};
    const probe=()=>fetch(cfg.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/site_content?select=key&limit=1",{headers:{apikey:cfg.SUPABASE_ANON_KEY},cache:"no-store"})
      .then(r=>show(!r.ok&&(r.status===402||r.status===403||r.status>=500||r.status===429)))
      .catch(()=>show(navigator.onLine!==false));
    const go=()=>{probe();};
    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",go);else go();
    setInterval(()=>{if(!document.hidden)probe();},10*60e3);
  })();
  const state = {
  session:null,
  profile:null,
  player:null,
  isAdmin:false,
  tnAdmin:false,
  signup:false,
  recoveryMode:false,
  members:[],
  registeredPlayers:[],
  canAccessFunds:false
};
  const BRAND_DEFAULTS={name:"Brahmanbaria Pes Club",subtitle:"Official Website",logo_path:null};
  let siteBranding={...BRAND_DEFAULTS};
  function renderBranding(){
    $("siteBrandName").textContent=siteBranding.name||BRAND_DEFAULTS.name;
    $("siteBrandSubtitle").textContent=siteBranding.subtitle||BRAND_DEFAULTS.subtitle;
    const logo=$("siteLogo"),fallback=$("siteLogoFallback");
    if(siteBranding.logo_path&&client){
      logo.onerror=()=>{logo.onerror=null;logo.src="icons/icon-192.png";logo.classList.add("is-crest");};
      logo.src=client.storage.from("bpc-posters").getPublicUrl(siteBranding.logo_path).data.publicUrl;
      logo.classList.remove("hidden");fallback.classList.add("hidden");
      logo.classList.remove("is-crest");
    }else{logo.src="icons/icon-192.png";logo.classList.add("is-crest");logo.classList.remove("hidden");fallback.classList.add("hidden");}
  }
  async function loadBranding(){
    renderBranding();
    if(!client)return;
    const {data,error}=await client.from("site_branding").select("club_name,subtitle,logo_path").eq("id",1).maybeSingle();
    if(!error&&data)siteBranding={name:data.club_name||BRAND_DEFAULTS.name,subtitle:data.subtitle||BRAND_DEFAULTS.subtitle,logo_path:data.logo_path||null};
    renderBranding();
    $("brandNameInput").value=siteBranding.name;
    $("brandSubtitleInput").value=siteBranding.subtitle;
  }
  loadBranding();
  $("brandingForm").addEventListener("submit",async e=>{
    e.preventDefault();
    if(!state.isAdmin||!state.session){status("brandingStatus","Only an admin can save website branding.","error");return;}
    const name=$("brandNameInput").value.trim(),subtitle=$("brandSubtitleInput").value.trim(),file=$("brandLogoFile").files?.[0];
    if(!name||!subtitle){status("brandingStatus","Enter both the club name and subtitle.","error");return;}
    if(file&&file.size>8*1024*1024){status("brandingStatus","Logo must be 8 MB or smaller.","error");return;}
    if(file&&![ "image/jpeg","image/png","image/webp","image/gif"].includes(file.type)){status("brandingStatus","Choose a JPG, PNG, WEBP, or GIF logo.","error");return;}
    const btn=$("saveBrandingBtn");btn.disabled=true;status("brandingStatus","Saving website branding…");
    try{
      let logoPath=siteBranding.logo_path;
      if(file){
        const lg=await shrinkImage(file,512,true);
        logoPath="branding/"+Date.now()+"-"+(lg.name||file.name||"logo").replace(/[^a-zA-Z0-9._-]/g,"_");
        const up=await client.storage.from("bpc-posters").upload(logoPath,lg,{contentType:lg.type,upsert:false,cacheControl:"31536000"});
        if(up.error)throw up.error;
      }
      const {error}=await client.from("site_branding").upsert({id:1,club_name:name,subtitle,logo_path:logoPath,updated_by:state.session.user.id,updated_at:new Date().toISOString()},{onConflict:"id"});
      if(error)throw error;
      siteBranding={name,subtitle,logo_path:logoPath};renderBranding();$("brandLogoFile").value="";
      status("brandingStatus","Branding saved. The website header is updated.","success");
    }catch(err){status("brandingStatus",err.message||"Could not save branding. Run the branding SQL migration first.","error");}
    finally{btn.disabled=false;}
  });
  let posterSlides = [];
  let posterIndex = 0;
  let posterTimer = null;
  // The club runs on Bangladesh time, so dates and months follow Asia/Dhaka (not UTC, which is 6 hours behind).
  function bdToday(){try{return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}catch(e){const d=new Date(Date.now()+6*3600e3);return d.toISOString().slice(0,10);}}
  const monthNow = bdToday().slice(0,7);
  $("monthPicker").value = monthNow;
  $("historyMonth").value = monthNow;
  $("matchDate").value = bdToday();

  function toast(msg){if(/read-only transaction|Preview only/i.test(String(msg)))msg="Preview only: nothing is saved while you’re viewing as someone else.";const t=$("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),3200);}
  function status(id,msg,type=""){const el=$(id);if(!el)return;el.textContent=msg;el.className="status "+type;}
  // Clean layout: standing rules sit behind one small "Rules" control instead of open text.
  function infoTip(html,label){return '<details class="cl-info"><summary>'+(label||"Rules")+'</summary><div class="cl-info-body">'+html+'</div></details>';}
  function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  function monthDate(v){return v ? v+"-01" : bdToday();}
  function prettyDate(v){if(!v)return "—";const d=new Date(v+"T12:00:00");return d.toLocaleDateString(undefined,{day:"2-digit",month:"short",year:"numeric"});}
  // Smooth page transitions (View Transitions API), with a shared photo from list to profile
  let vtPhoto=null,vtTarget=null;
  function showView(name,opts){
    const cur=document.querySelector(".view:not(.hidden)");
    const rm=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(!document.startViewTransition||rm||document.hidden||(cur&&cur.id==="view-"+name)){vtPhoto=null;return showViewInner(name,opts);}
    if(vtTarget===name)return;vtTarget=name;
    const src=vtPhoto;vtPhoto=null;
    if(src&&name==="player")src.style.viewTransitionName="pv-photo";
    const t=document.startViewTransition(async()=>{
      if(src)src.style.viewTransitionName="";
      showViewInner(name,opts);
      if(src&&name==="player"){
        const dst=document.querySelector("#view-player .pf-av");
        if(dst)dst.style.viewTransitionName="pv-photo";
      }
    });
    t.updateCallbackDone.catch(()=>{}).finally(()=>{vtTarget=null;});t.ready.catch(()=>{});
    t.finished.finally(()=>{const d=document.querySelector("#view-player .pf-av");if(d)d.style.viewTransitionName="";}).catch(()=>{});
  }
  function showViewInner(name,opts){
    if(name==="account"&&state.session&&!state.recoveryMode)name="profile";
    if(name==="funds"&&!state.canAccessFunds){toast("BPC Funds is restricted to authorized accounts.");name="home";}
    if(name==="player"){const cur=document.querySelector(".view:not(.hidden)");if(cur&&cur.id!=="view-player")state.pfFrom=cur.id.replace("view-","");}
    document.querySelectorAll(".view").forEach(v=>v.classList.add("hidden"));
    const target=$("view-"+name);if(target)target.classList.remove("hidden");
    document.querySelectorAll(".navlink").forEach(b=>b.classList.toggle("active",b.dataset.view===name));
    document.querySelectorAll(".navgroup").forEach(g=>{g.classList.remove("open");const b=g.querySelector(".navgroup-btn");b.setAttribute("aria-expanded","false");b.classList.toggle("active",!!g.querySelector(".navlink.active"));});
    $("nav").classList.remove("open");
    if(name!=="home")clipsPause();
    document.body.dataset.view=name;
    if(name==="home"){applySky();setTimeout(parallax,0);maybeAutoPotm();loadSpot();loadHomeClips();loadHomeMatchday();loadPublicPoster();loadHomeTicker();loadHomeAuction();loadHomeTeam();loadHomeHouses();loadHomeStories();}
    else { $("uclPosterSection").classList.add("hidden"); if(posterTimer){clearInterval(posterTimer);posterTimer=null;} }
    if(name==="leaderboard")loadLeaderboard();
    if(name==="h2h")loadH2hPage();
    if(name==="player")renderPlayerPage();
    if(name==="stories")loadStories();
    if(name==="houses")loadHousesPage();
    if(name==="auction")loadAuctionPage();else if(typeof auStop==="function")auStop();
    if(name==="academy")loadAcademy();
    if(name==="history")loadHistory();
    if(name==="official")loadOfficialPage();
    if(name==="tournaments"){tnOpen=null;applyTnVisibility();loadTournaments();loadAuctionStrip();}
    if(name==="funds")loadFundsPage();
    if(name==="admin")loadAdmin();
    if(name==="profile")loadProfile();
    if(name==="about")loadAbout();
    if(name==="club")loadClub();
    if(name==="team")loadTeamPage();
    if(name==="rules")loadRules();
    if(!(opts&&opts.fromRoute))setRoute(name==="player"&&state.viewPlayerId?"player/"+state.viewPlayerId:name==="team"&&tmSlug?"team/"+tmSlug:name);
    if(name!=="player")document.title=(VIEW_TITLES[name]?VIEW_TITLES[name]+" · ":"")+SITE_TITLE;
    updateTabbar();
    window.scrollTo({top:0,behavior:"smooth"});
  }


  // ---- Page addresses (#/page) and titles ----
  const SITE_TITLE="Brahmanbaria Pes Club";
  const VIEW_TITLES={academy:"Main v Academy",leaderboard:"Leaderboard",h2h:"Head to Head",player:"Player",stories:"Stories",account:"Sign in",submit:"Submit result",history:"Match history",admin:"Admin",funds:"BPC Funds",profile:"My dashboard",houses:"House Cup",series:"Team series",auction:"Bid Cup",tournaments:"Tournaments",official:"Official matches",rules:"Rules",about:"About BPC",club:"Squad & History",team:"Bid team"};
  function setRoute(path,replace){
    const want="#/"+path;
    if(path==="home"&&(!location.hash||location.hash==="#/"||location.hash==="#/home")){if(location.hash==="#/home")history.replaceState(null,"",location.pathname+location.search);return;}
    if(location.hash===want)return;
    try{if(replace)history.replaceState(null,"",want);else history.pushState(null,"",want);}catch(e){}
  }
  function isAuthHash(){return /access_token=|type=recovery|error_description=/.test(location.hash);}
  function routeFromHash(){
    if(isAuthHash())return false;
    const bm=location.hash.match(/^#\/bid\/([0-9a-f-]{36})\/([0-9a-f-]{36})/);
    if(bm){auId=bm[1];window.__bidMatchWant=bm[2];showView("auction",{fromRoute:true});return true;}
    const m=location.hash.match(/^#\/([a-z0-9-]+)(?:\/([A-Za-z0-9-]+))?/);
    if(!m){if(!location.hash||location.hash==="#/"){showView("home",{fromRoute:true});return true;}return false;}
    const [,page,arg]=m;
    if(page==="player"&&arg){state.viewPlayerId=arg;pfScope={mode:"all",month:monthNow};showView("player",{fromRoute:true});return true;}
    if(page==="honours"){clubTab="honours";showView("club",{fromRoute:true});return true;}
    if(page==="team"&&arg){tmSlug=arg;showView("team",{fromRoute:true});return true;}
    if(page==="academy"&&arg){acWeek=arg;acMatchTab="details";showView("academy",{fromRoute:true});return true;}
    if(page==="tournaments"&&arg){showView("tournaments",{fromRoute:true});setTimeout(()=>openTournament(arg,{fromRoute:true}),60);return true;}
    if(page==="home"||$("view-"+page)){showView(page,{fromRoute:true});return true;}
    return false;
  }
  window.addEventListener("popstate",()=>{routeFromHash();});
  document.addEventListener("click",e=>{const a=e.target.closest('a[href^="#rl-"]');if(!a)return;e.preventDefault();const t=document.getElementById(a.getAttribute("href").slice(1));if(t){t.scrollIntoView({behavior:"smooth",block:"start"});t.setAttribute("tabindex","-1");t.focus({preventScroll:true});}});
  document.addEventListener("click",e=>{const a=e.target.closest('a[data-view][href^="#/"]');if(a)e.preventDefault();},true);


  // ---- Squad & History (club_squad, club_trophies, site_content 'club_history') ----
  const CLUB_TEAMS=[["main","Main Team","The first team that plays official COBEG matches."],["academy","Academy Team","Young and rising players, pushing for a Main Team place."],["legend","Legend Team","Senior players and club leaders."]];
  let clubSq=null,clubHist=null,clubTro=null,clubForm=null,clubTab="squad",clubEdit=null,clubAdd=null;
  async function loadClub(force){
    if(force||!clubSq){
      const [a,b,c,d]=await Promise.all([client.from("club_squad").select("*").order("sort").order("shirt"),client.from("site_content").select("value").eq("key","club_history").maybeSingle(),client.from("club_trophies").select("*").order("year",{ascending:false}),client.rpc("club_team_form")]);
      clubSq=a.data||[];clubHist=(b.data&&b.data.value)||{};clubTro=c.data||[];clubForm=d.data||[];
    }
    if(state.isAdmin&&!(state.registeredPlayers||[]).length){const {data}=await client.from("active_player_directory").select("id,display_name").order("display_name");state.registeredPlayers=data||[];}
    await ensureAvatars();renderClub();
  }
  document.addEventListener("click",e=>{const t=e.target.closest("[data-club-tab]");if(!t)return;clubTab=t.dataset.clubTab;document.querySelectorAll("[data-club-tab]").forEach(b=>b.setAttribute("aria-selected",String(b===t)));renderClub();});
  function clubFmtDate(d){try{return new Date(d+"T00:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});}catch(e){return d||"";}}
  function clubPct(w,pl,d){return pl?Math.round((w+(d||0)/2)/pl*100):0;}
  function renderClub(){
    $("clubSquad").classList.toggle("hidden",clubTab!=="squad");$("clubHistory").classList.toggle("hidden",clubTab!=="history");$("clubHonours").classList.toggle("hidden",clubTab!=="honours");
    document.querySelectorAll("[data-club-tab]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.clubTab===clubTab)));
    if(clubTab==="squad")renderClubSquad();else if(clubTab==="history")renderClubHistory();else renderHonours();
  }
  function clubFormLine(team){
    if(team==="legend")return "";
    if(!clubForm.length)return '<p class="cs-form">No Main v Academy fixture finished yet.</p>';
    let w=0,l=0,d=0;const last=clubForm.slice(0,5).map(f=>{const mine=team==="main"?f.main_wins:f.academy_wins,theirs=team==="main"?f.academy_wins:f.main_wins;const r=mine>theirs?"W":mine<theirs?"L":"D";return '<i class="f-'+r+'" title="'+esc(f.title)+': '+mine+'–'+theirs+'">'+r+'</i>';});
    clubForm.forEach(f=>{const mine=team==="main"?f.main_wins:f.academy_wins,theirs=team==="main"?f.academy_wins:f.main_wins;if(mine>theirs)w++;else if(mine<theirs)l++;else d++;});
    return '<p class="cs-form">Main v Academy: <b>'+w+'W '+d+'D '+l+'L</b><span class="cs-last">'+last.join("")+'</span></p>';
  }
  function renderClubSquad(){
    const adm=!!state.isAdmin,pl=state.registeredPlayers||[];
    const recent=d=>d&&(Date.now()-new Date(d).getTime())<60*864e5;
    const card=r=>{
      const nm=r.name,pid=r.player_id;
      if(adm&&clubEdit===r.id){
        return '<form class="cs-card cs-editing" data-club-save="'+r.id+'"><label>Name<input name="name" value="'+esc(nm)+'" required></label><div class="cs-row"><label>No.<input name="shirt" type="number" min="0" max="999" value="'+(r.shirt??"")+'"></label><label>Team<select name="team">'+CLUB_TEAMS.map(t=>'<option value="'+t[0]+'"'+(t[0]===r.team?' selected':'')+'>'+t[1]+'</option>').join("")+'</select></label></div><label>Site profile<select name="player_id"><option value="">Not linked</option>'+pl.map(p=>'<option value="'+p.id+'"'+(p.id===pid?' selected':'')+'>'+esc(p.display_name)+'</option>').join("")+'</select></label><label>Role<input name="role" value="'+esc(r.role||"")+'" placeholder="e.g. Captain"></label><div class="cs-row"><button class="primary" type="submit">Save</button><button class="secondary" type="button" data-club-cancel>Cancel</button><button class="reject-btn" type="button" data-club-del="'+r.id+'">Remove</button></div></form>';
      }
      return '<div class="cs-card"'+(pid?' data-player="'+esc(pid)+'" role="button" tabindex="0"':'')+'><span class="cs-no" aria-hidden="true">'+(r.shirt??"")+'</span><span class="avatar cs-av"'+(pid?av(nm,{id:pid}):"")+'>'+esc(initials(nm))+'</span><span class="cs-name"><b>'+esc(nm)+'</b><small>'+(r.shirt!=null?'No. '+r.shirt:'')+(r.role?' · '+esc(r.role):'')+'</small>'+(r.team==="main"&&recent(r.promoted_at)?'<em class="cs-promo">Promoted</em>':'')+'</span>'+(adm?'<button type="button" class="cs-editbtn" data-club-edit="'+r.id+'" aria-label="Edit '+esc(nm)+'">Edit</button>':'')+'</div>';
    };
    $("clubSquad").innerHTML=CLUB_TEAMS.map(([k,title,sub])=>{
      const rows=clubSq.filter(r=>r.team===k);
      return '<section class="cs-team cs-'+k+'"><header class="cs-head"><div><h3>'+title+' <span>'+rows.length+' players</span></h3><p>'+sub+'</p>'+clubFormLine(k)+'</div><button type="button" class="secondary" data-club-card="'+k+'">Download squad card</button></header><div class="cs-grid">'+rows.map(card).join("")+
        (adm?(clubAdd===k?'<form class="cs-card cs-editing" data-club-new="'+k+'"><label>Name<input name="name" required></label><div class="cs-row"><label>No.<input name="shirt" type="number" min="0" max="999"></label></div><label>Site profile<select name="player_id"><option value="">Not linked</option>'+pl.map(p=>'<option value="'+p.id+'">'+esc(p.display_name)+'</option>').join("")+'</select></label><label>Role<input name="role"></label><div class="cs-row"><button class="primary" type="submit">Add</button><button class="secondary" type="button" data-club-cancel>Cancel</button></div></form>':'<button type="button" class="cs-card cs-add" data-club-add="'+k+'">+ Add player</button>'):'')+
        '</div></section>';
    }).join("")+'<p class="small">Squad as registered on <a href="'+esc(clubHist.source||"https://cobegbd.com/club/1027/")+'" target="_blank" rel="noopener">COBEG</a>. Tap a player to open their profile.</p>';
  }
  document.addEventListener("click",async e=>{
    const ed=e.target.closest("[data-club-edit]");if(ed){e.preventDefault();e.stopPropagation();clubEdit=ed.dataset.clubEdit;clubAdd=null;renderClubSquad();return;}
    if(e.target.closest("[data-club-cancel]")){clubEdit=null;clubAdd=null;renderClubSquad();return;}
    const ad=e.target.closest("[data-club-add]");if(ad){clubAdd=ad.dataset.clubAdd;clubEdit=null;renderClubSquad();return;}
    const dl=e.target.closest("[data-club-del]");if(dl){if(!confirm("Remove this player from the squad list?"))return;const {error}=await client.from("club_squad").delete().eq("id",dl.dataset.clubDel);if(error)return toast(error.message);clubEdit=null;toast("Removed.");loadClub(true);return;}
    const cc=e.target.closest("[data-club-card]");if(cc){clubSquadCard(cc.dataset.clubCard);return;}
    const td=e.target.closest("[data-tro-del]");if(td){if(!confirm("Remove this trophy?"))return;const {error}=await client.from("club_trophies").delete().eq("id",td.dataset.troDel);if(error)return toast(error.message);loadClub(true);return;}
  },true);
  document.addEventListener("submit",async e=>{
    const f=e.target;if(!f.matches("[data-club-save],[data-club-new],#troForm"))return;e.preventDefault();
    const v=Object.fromEntries(new FormData(f));
    if(f.id==="troForm"){const {error}=await client.from("club_trophies").insert({title:v.title.trim(),year:v.year?Number(v.year):null,team:v.team,result:v.result.trim()||"Champion"});if(error)return toast(error.message);toast("Trophy added.");return loadClub(true);}
    const row={name:v.name.trim(),shirt:v.shirt===""?null:Number(v.shirt),player_id:v.player_id||null,role:(v.role||"").trim()||null};
    let error;
    if(f.dataset.clubSave){row.team=v.team;({error}=await client.from("club_squad").update(row).eq("id",f.dataset.clubSave));}
    else{row.team=f.dataset.clubNew;row.sort=clubSq.filter(r=>r.team===row.team).length+1;({error}=await client.from("club_squad").insert(row));}
    if(error)return toast(error.message);
    clubEdit=null;clubAdd=null;toast("Saved.");loadClub(true);
  });
  function renderClubHistory(){
    const H=clubHist||{},O=H.official||{},M=H.main||{},A=H.academy||{},T=H.alltime||{},adm=!!state.isAdmin;
    const lead=(H.leaders||[]).map(x=>'<li><span>'+esc(x.role)+'</span><b>'+esc(x.name)+'</b></li>').join("");
    const stat=(k,big,sub)=>'<div class="ch-stat"><small>'+k+'</small><b>'+big+'</b><span>'+sub+'</span></div>';
    const seasons=(H.seasons||[]);const maxPl=Math.max(1,...seasons.map(x=>x.pl));
    const troTeam={club:"BPC",main:"Main Team",academy:"Academy Team",legend:"Legend Team"};
    const promos=clubSq.filter(r=>r.promoted_at).sort((a,b)=>b.promoted_at.localeCompare(a.promoted_at)).map(r=>esc(r.name)+' promoted to the Main Team ('+clubFmtDate(r.promoted_at)+')');
    $("clubHistory").innerHTML=
      '<article class="ch-hero"><img src="icons/icon-192.png" alt="" width="84" height="84"><div><h3>Brahmanbaria Pes Club</h3><p class="ch-motto">“'+esc(H.motto||"")+'”</p><p class="ch-meta">Founded '+clubFmtDate(H.founded)+' · '+esc(H.location||"")+' · '+esc(H.stage||"")+' club on COBEG</p></div><ul class="ch-lead">'+lead+'</ul></article>'+
      '<div class="ch-stats">'+stat("Official record (all-time)",(O.w||0)+'W '+(O.d||0)+'D '+(O.l||0)+'L',(O.pl||0)+' matches · rank #'+(O.rank||"–")+' on COBEG')+stat("Main Team · season "+(M.season||""),(M.w||0)+' wins',(M.pl||0)+' played · '+(M.gf||0)+'–'+(M.ga||0)+' goals')+stat("Academy Team (all-time)",(A.w||0)+' wins',(A.pl||0)+' played · rank #'+(A.rank||"–"))+stat("Every match since 2021",(T.pl||0).toLocaleString()+' matches',(T.w||0).toLocaleString()+' wins · '+(Math.round(((T.w||0)+(T.d||0)/2)/(T.pl||1)*1000)/10)+'% win rate')+'</div>'+
      '<section class="ch-block"><h3>Trophy cabinet</h3>'+(clubTro.length?'<ul class="ch-tro">'+clubTro.map(t=>'<li><span class="ch-cup" aria-hidden="true">🏆</span><div><b>'+esc(t.title)+'</b><small>'+esc(t.result)+(t.year?' · '+t.year:'')+' · '+troTeam[t.team||"club"]+'</small></div>'+(adm?'<button type="button" class="reject-btn" data-tro-del="'+t.id+'">Remove</button>':'')+'</li>').join("")+'</ul>':'<p class="small">No trophies added yet.</p>')+
        (adm?'<form id="troForm" class="ch-troform"><input name="title" placeholder="Tournament, e.g. Legends Cup S2" required><input name="year" type="number" min="2021" max="2100" placeholder="Year"><input name="result" placeholder="Champion"><select name="team"><option value="club">BPC</option><option value="main">Main Team</option><option value="academy">Academy Team</option><option value="legend">Legend Team</option></select><button class="primary" type="submit">Add trophy</button></form>':'')+'</section>'+
      '<section class="ch-block"><h3>Season by season</h3><div class="ch-seasons">'+seasons.map(x=>'<div class="ch-season"><b>'+esc(x.y)+'</b><span class="ch-bar"><i style="width:'+Math.round(x.pl/maxPl*100)+'%"></i></span><span class="ch-sn">'+x.pl+' played · '+x.w+'W '+x.d+'D '+x.l+'L · <b>'+clubPct(x.w,x.pl,x.d)+'%</b></span></div>').join("")+'</div><p class="small">COBEG seasons. Win rate counts a draw as half a win, as COBEG does. 2022 has no recorded matches.</p></section>'+
      '<section class="ch-block"><h3>All-time top performers</h3><div class="ch-boards">'+(H.leaders_board||[]).map(b=>'<div class="ch-board"><small>'+esc(b.k)+'</small><ol>'+b.rows.map(r=>'<li><span>'+esc(r[0])+'</span><b>'+r[1]+'</b></li>').join("")+'</ol></div>').join("")+'</div></section>'+
      '<section class="ch-block"><h3>Milestones</h3><ul class="ch-miles">'+promos.concat(H.milestones||[]).map(m=>'<li>'+(m.indexOf("<")>=0?m:esc(m))+'</li>').join("")+'</ul></section>'+
      '<section class="ch-block"><h3>Tournaments played</h3><div class="ch-chips">'+(H.tournaments||[]).map(t=>'<span>'+esc(t)+'</span>').join("")+'</div></section>'+
      '<p class="small">Club records from <a href="'+esc(H.source||"")+'" target="_blank" rel="noopener">COBEG</a>, updated '+clubFmtDate(H.updated)+'.</p>';
  }
  // ---- Honours (solo/duo roll of honour, Bid trophy cabinet) and Bid team pages ----
  let hnRows=null,hnNames={},hnNow=null,tmSlug=null,hnAddOpen=false;
  const TM_COL={rangers:["#0f6b3c","#22a35f"],invincible:["#7a1020","#d23a4c"],falcons:["#6b3a00","#e58a16"],phoenix:["#7a1d05","#f0662e"],"the-elite-team":["#2e1a6b","#7b55e0"],trojans:["#3d3000","#b8902a"],"durbol-rajshahi":["#063f3b","#15a193"]};
  function tmSlugOf(n){return String(n||"").toLowerCase().replace(/^bpc\s+/,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");}
  function tmCol(n){const k=tmSlugOf(n);if(TM_COL[k])return TM_COL[k];let h=0;for(const ch of k)h=(h*31+ch.charCodeAt(0))%360;return ["hsl("+h+" 55% 22%)","hsl("+h+" 65% 48%)"];}
  function tmInit(n){const w=String(n||"").replace(/^bpc\s+/i,"").replace(/^the\s+/i,"").split(/\s+/).filter(Boolean);return (w.length>1?w[0][0]+w[1][0]:(w[0]||"?").slice(0,2)).toUpperCase();}
  function tmLogo(n){const k=tmSlugOf(n);const r=(hnNow||[]).find(x=>tmSlugOf(x.team_name)===k);return r&&r.team_logo||"";}
  function tmCrest(n,size){const c=tmCol(n),lg=tmLogo(n);return '<span class="tm-crest" style="--c1:'+c[0]+';--c2:'+c[1]+';--sz:'+(size||44)+'px" aria-hidden="true">'+(lg?'<img src="'+esc(lg)+'" alt="" loading="lazy">':'<b>'+esc(tmInit(n))+'</b>')+'</span>';}
  async function loadHonours(force){
    if(hnRows&&!force)return;
    const [a,b,c]=await Promise.all([client.from("honours").select("*").order("sort"),client.from("honour_names").select("*"),client.rpc("bid_teams_now")]);
    hnRows=a.data||[];hnNames={};(b.data||[]).forEach(r=>{hnNames[r.alias.toLowerCase()]=r;});hnNow=c.data||[];
    if(!clubSq){const q=await client.from("club_squad").select("name,player_id");clubSq=q.data||[];}
  }
  function hnWho(raw){const n=String(raw||"").trim(),a=hnNames[n.toLowerCase()];const canon=a?a.canonical:n;let pid=a&&a.player_id;if(!pid){const sq=(clubSq||[]).find(r=>r.player_id&&r.name.toLowerCase()===canon.toLowerCase());if(sq)pid=sq.player_id;}return {name:canon,pid};}
  function hnName(raw,cls){const w=hnWho(raw);return w.pid?'<a class="hn-who '+(cls||"")+'" href="#/player/'+esc(w.pid)+'" data-player="'+esc(w.pid)+'">'+esc(w.name)+'</a>':'<span class="hn-who '+(cls||"")+'">'+esc(w.name)+'</span>';}
  function hnPeople(s){return String(s||"").split("+").map(x=>x.trim()).filter(Boolean);}
  async function renderHonours(){
    const box=$("clubHonours");if(!hnRows)box.innerHTML=skel("rows");
    await loadHonours();await ensureAvatars();
    const adm=!!state.isAdmin,solo=hnRows.filter(r=>r.kind!=="bid"),bid=hnRows.filter(r=>r.kind==="bid").sort((a,b)=>(b.season||0)-(a.season||0));
    // hall of fame: titles per person (duo counts for both)
    const fame={};solo.forEach(r=>{hnPeople(r.champion).forEach(n=>{const w=hnWho(n);(fame[w.name]=fame[w.name]||{w,t:0,r:0,list:[]}).t++;fame[w.name].list.push(r.title);});hnPeople(r.runner_up).forEach(n=>{const w=hnWho(n);(fame[w.name]=fame[w.name]||{w,t:0,r:0,list:[]}).r++;});});
    const top=Object.values(fame).filter(x=>x.t).sort((a,b)=>b.t-a.t||b.r-a.r||a.w.name.localeCompare(b.w.name)).slice(0,5);
    const teams={};bid.forEach(r=>{[[r.champion,"t"],[r.runner_up,"r"]].forEach(([n,k])=>{if(!n)return;const s=tmSlugOf(n);(teams[s]=teams[s]||{name:n,t:0,r:0})[k]++;});});
    const tList=Object.entries(teams).sort((a,b)=>b[1].t-a[1].t||b[1].r-a[1].r);
    const years={};solo.forEach(r=>{const y=r.year||(r.title.match(/20\d\d/)||[])[0]||"Other";(years[y]=years[y]||[]).push(r);});
    const yKeys=Object.keys(years).sort((a,b)=>a==="Other"?1:b==="Other"?-1:b.localeCompare(a));
    const badge=r=>(r.kind==="duo"?'<em class="hn-tag duo">Duo</em>':'')+(r.note?'<em class="hn-tag">'+esc(r.note)+'</em>':'');
    const del=r=>adm?'<button type="button" class="hn-del" data-hn-del="'+r.id+'" aria-label="Remove '+esc(r.title)+'">×</button>':'';
    const avOf=w=>'<span class="avatar hn-av"'+(w.pid?av(w.name,{id:w.pid}):"")+'>'+esc(initials(w.name))+'</span>';
    box.innerHTML=
      '<header class="hn-hero"><div><p class="hn-kicker">Brahmanbaria Pes Club</p><h3>Roll of honour</h3><p>Every champion of BPC’s internal tournaments, from the first Intra Solo in 2023 to the Bid Cup dynasties.</p></div><div class="hn-hero-stats"><span><b>'+solo.length+'</b>solo &amp; duo titles</span><span><b>'+bid.length+'</b>Bid seasons</span><span><b>'+Object.keys(fame).filter(k=>fame[k].t).length+'</b>different champions</span></div></header>'+
      (top.length?'<section class="hn-block"><h3>Hall of fame</h3><div class="hn-fame">'+top.map((x,i)=>'<div class="hn-famer'+(i===0?' first':'')+'"'+(x.w.pid?' data-player="'+esc(x.w.pid)+'" role="button" tabindex="0"':'')+'>'+avOf(x.w)+'<div><b>'+esc(x.w.name)+'</b><small>'+x.t+(x.t>1?' titles':' title')+(x.r?' · '+x.r+' runner-up':'')+'</small></div><span class="hn-count" aria-hidden="true">'+x.t+'</span></div>').join("")+'</div></section>':'')+
      '<section class="hn-block"><div class="hn-bhead"><h3>Bid trophy cabinet</h3><span class="small">Tap a team to open its page</span></div><div class="hn-dyn">'+tList.map(([s,t])=>'<a class="hn-dteam" href="#/team/'+esc(s)+'" data-team="'+esc(s)+'">'+tmCrest(t.name,48)+'<span><b>'+esc(t.name)+'</b><small>'+(t.t?'<i class="gold">'+'★'.repeat(t.t)+'</i> '+t.t+'× champion'+(t.t>1?'s':''):'No title yet')+(t.r?' · '+t.r+'× runner-up':'')+'</small></span></a>').join("")+'</div>'+
        '<div class="hn-seasons">'+bid.map(r=>'<article class="hn-season"><div class="hn-snum"><small>Season</small><b>'+String(r.season||"").padStart(2,"0")+'</b></div><div class="hn-final"><a class="hn-fteam win" href="#/team/'+esc(tmSlugOf(r.champion))+'" data-team="'+esc(tmSlugOf(r.champion))+'">'+tmCrest(r.champion,40)+'<span><small>Champion</small><b>'+esc(r.champion)+'</b></span></a>'+(r.runner_up?'<a class="hn-fteam" href="#/team/'+esc(tmSlugOf(r.runner_up))+'" data-team="'+esc(tmSlugOf(r.runner_up))+'">'+tmCrest(r.runner_up,34)+'<span><small>Runner-up</small><b>'+esc(r.runner_up)+'</b></span></a>':'')+'</div>'+
          '<details class="hn-squads"><summary>Squads</summary><p><b>'+esc(r.champion)+':</b> '+hnName(r.champion_captain,"cap")+(r.champion_squad||[]).map(n=>', '+hnName(n)).join("")+'</p>'+(r.runner_up?'<p><b>'+esc(r.runner_up)+':</b> '+hnName(r.runner_captain,"cap")+(r.runner_squad||[]).map(n=>', '+hnName(n)).join("")+'</p>':'')+'</details>'+del(r)+'</article>').join("")+'</div></section>'+
      '<section class="hn-block"><h3>Solo &amp; duo tournaments</h3>'+yKeys.map(y=>'<div class="hn-year"><h4>'+esc(y==="Other"?"Year not recorded":y)+'</h4><ol class="hn-list">'+years[y].map(r=>'<li><span class="hn-t"><b>'+esc(r.title)+'</b>'+badge(r)+'</span><span class="hn-c"><i class="medal g" aria-label="Champion">1</i>'+hnPeople(r.champion).map(n=>hnName(n)).join(" + ")+'</span><span class="hn-r"><i class="medal s" aria-label="Runner-up">2</i>'+(hnPeople(r.runner_up).map(n=>hnName(n)).join(" + ")||"–")+'</span>'+del(r)+'</li>').join("")+'</ol></div>').join("")+'</section>'+
      (adm?'<section class="hn-block"><button type="button" class="secondary" data-hn-addtoggle>'+(hnAddOpen?'Close':'Add a record')+'</button>'+(hnAddOpen?'<form id="hnForm" class="hn-form"><label>Type<select name="kind"><option value="solo">Solo</option><option value="duo">Duo</option><option value="bid">Bid season</option></select></label><label>Tournament<input name="title" required placeholder="e.g. Intra Bid Season 08"></label><label>Year<input name="year" type="number" min="2021" max="2100"></label><label>Bid season no.<input name="season" type="number" min="1"></label><label>Champion<input name="champion" required placeholder="Name, team, or A + B for duo"></label><label>Runner-up<input name="runner_up"></label><label>Champion captain (Bid)<input name="champion_captain"></label><label>Champion squad (Bid, comma-separated)<input name="champion_squad"></label><label>Runner-up captain (Bid)<input name="runner_captain"></label><label>Runner-up squad (Bid, comma-separated)<input name="runner_squad"></label><button class="primary" type="submit">Save record</button></form>':'')+'</section>':'');
  }
  document.addEventListener("click",async e=>{
    const tg=e.target.closest("[data-hn-addtoggle]");if(tg){hnAddOpen=!hnAddOpen;renderHonours();return;}
    const d=e.target.closest("[data-hn-del]");if(d){if(!confirm("Remove this record?"))return;const {error}=await client.from("honours").delete().eq("id",d.dataset.hnDel);if(error)return toast(error.message);await loadHonours(true);renderHonours();return;}
    const t=e.target.closest("[data-team]");if(t){e.preventDefault();tmSlug=t.dataset.team;showView("team");}
  });
  document.addEventListener("submit",async e=>{
    if(e.target.id!=="hnForm")return;e.preventDefault();const v=Object.fromEntries(new FormData(e.target));const arr=x=>String(x||"").split(",").map(s=>s.trim()).filter(Boolean);
    const row={kind:v.kind,title:v.title.trim(),year:v.year?Number(v.year):null,season:v.season?Number(v.season):null,champion:v.champion.trim(),runner_up:v.runner_up.trim()||null,champion_captain:v.champion_captain.trim()||null,champion_squad:arr(v.champion_squad),runner_captain:v.runner_captain.trim()||null,runner_squad:arr(v.runner_squad),sort:(v.kind==="bid"?100:0)+hnRows.length+1};
    const {error}=await client.from("honours").insert(row);if(error)return toast(error.message);toast("Saved.");hnAddOpen=false;await loadHonours(true);renderHonours();
  });
  async function loadTeamPage(){
    const box=$("teamPage");box.innerHTML=skel("rows");
    await loadHonours();await ensureAvatars();
    const bid=hnRows.filter(r=>r.kind==="bid").sort((a,b)=>(a.season||0)-(b.season||0));
    const finals=bid.filter(r=>tmSlugOf(r.champion)===tmSlug||tmSlugOf(r.runner_up)===tmSlug);
    const now=(hnNow||[]).find(x=>tmSlugOf(x.team_name)===tmSlug);
    const name=finals.length?(tmSlugOf(finals[0].champion)===tmSlug?finals[0].champion:finals[0].runner_up):(now?now.team_name:"");
    if(!name){box.innerHTML='<div class="panel"><h3>Team not found</h3><p>This Bid team has no record yet.</p><button class="secondary" type="button" data-go-honours>Back to the trophy cabinet</button></div>';return;}
    document.title=name+" · "+SITE_TITLE;
    const c=tmCol(name),titles=finals.filter(r=>tmSlugOf(r.champion)===tmSlug),runs=finals.length-titles.length;
    const maxS=Math.max(...bid.map(r=>r.season||0),now&&now.season||0);
    const strip=[];for(let s=1;s<=maxS;s++){const f=finals.find(r=>r.season===s);const k=f?(tmSlugOf(f.champion)===tmSlug?"c":"r"):(now&&now.season===s?"now":"x");strip.push('<span class="tm-s '+k+'" title="Season '+s+(k==="c"?": Champion":k==="r"?": Runner-up":k==="now"?": taking part now":": no final recorded")+'"><small>S'+s+'</small><b>'+(k==="c"?"🏆":k==="r"?"2nd":k==="now"?"Now":"–")+'</b></span>');}
    const pl={};const addP=(raw,won,cap,s)=>{if(!raw)return;const w=hnWho(raw);const p=pl[w.name]=pl[w.name]||{w,f:0,t:0,cap:0,seasons:[]};p.f++;if(won)p.t++;if(cap)p.cap++;p.seasons.push(s);};
    finals.forEach(r=>{const won=tmSlugOf(r.champion)===tmSlug;addP(won?r.champion_captain:r.runner_captain,won,true,r.season);(won?r.champion_squad:r.runner_squad||[]).forEach(n=>addP(n,won,false,r.season));});
    const players=Object.values(pl).sort((a,b)=>b.t-a.t||b.f-a.f||b.cap-a.cap||a.w.name.localeCompare(b.w.name));
    const riv={};finals.forEach(r=>{const won=tmSlugOf(r.champion)===tmSlug,o=won?r.runner_up:r.champion;if(!o)return;const k=tmSlugOf(o);(riv[k]=riv[k]||{name:o,w:0,l:0})[won?"w":"l"]++;});
    const caps=[...new Set(finals.map(r=>tmSlugOf(r.champion)===tmSlug?r.champion_captain:r.runner_captain).filter(Boolean).map(n=>hnWho(n).name))];
    box.innerHTML=
      '<button type="button" class="tm-back" data-go-honours>← Bid trophy cabinet</button>'+
      '<header class="tm-hero" style="--c1:'+c[0]+';--c2:'+c[1]+'">'+tmCrest(name,104)+'<div class="tm-hero-txt"><p class="hn-kicker">BPC Intra Bid</p><h2>'+esc(name)+'</h2><p class="tm-trophies">'+(titles.length?'<i>'+'🏆'.repeat(titles.length)+'</i>':'')+'<span>'+titles.length+'× champion'+(titles.length===1?'':'s')+' · '+runs+'× runner-up · '+finals.length+(finals.length===1?' final':' finals')+'</span></p>'+(caps.length?'<p class="tm-caps">Captains: '+caps.map(n=>hnName(n)).join(", ")+'</p>':'')+'</div>'+
        (now?'<div class="tm-now"><small>Season '+esc(now.season||"")+' · now</small><b>'+(now.player_id?'<a href="#/player/'+esc(now.player_id)+'" data-player="'+esc(now.player_id)+'">'+esc(now.manager||"")+'</a>':esc(now.manager||""))+'</b><span>Manager</span></div>':'')+'</header>'+
      '<section class="tm-block"><h3>Season by season</h3><div class="tm-strip">'+strip.join("")+'</div></section>'+
      '<section class="tm-block"><h3>Finals</h3>'+(finals.length?'<div class="tm-finals">'+finals.slice().reverse().map(r=>{const won=tmSlugOf(r.champion)===tmSlug,o=won?r.runner_up:r.champion,cap=won?r.champion_captain:r.runner_captain,sq=(won?r.champion_squad:r.runner_squad)||[];return '<article class="tm-final '+(won?"won":"lost")+'"><div class="tm-fhead"><span class="tm-res">'+(won?"Champions":"Runners-up")+'</span><b>Season '+String(r.season).padStart(2,"0")+'</b><span class="tm-vs">v '+(o?'<a href="#/team/'+esc(tmSlugOf(o))+'" data-team="'+esc(tmSlugOf(o))+'">'+esc(o)+'</a>':"–")+'</span></div><div class="tm-sq">'+(cap?'<span class="tm-pchip cap">'+hnName(cap)+'<i title="Captain">C</i></span>':'')+sq.map(n=>'<span class="tm-pchip">'+hnName(n)+'</span>').join("")+'</div></article>';}).join("")+'</div>':'<p class="small">No final yet.</p>')+'</section>'+
      (players.length?'<section class="tm-block"><h3>All-time players <span class="small">'+players.length+' in finals</span></h3><div class="tm-players">'+players.map(p=>'<div class="tm-player"'+(p.w.pid?' data-player="'+esc(p.w.pid)+'" role="button" tabindex="0"':'')+'><span class="avatar hn-av"'+(p.w.pid?av(p.w.name,{id:p.w.pid}):"")+'>'+esc(initials(p.w.name))+'</span><div><b>'+esc(p.w.name)+(p.cap?' <em class="tm-c">C</em>':'')+'</b><small>'+(p.t?p.t+(p.t>1?' titles':' title')+' · ':'')+p.f+(p.f>1?' finals':' final')+' · S'+p.seasons.join(", S")+'</small></div></div>').join("")+'</div></section>':'')+
      (Object.keys(riv).length?'<section class="tm-block"><h3>Final rivals</h3><div class="tm-rivals">'+Object.entries(riv).map(([k,r])=>'<a class="tm-rival" href="#/team/'+esc(k)+'" data-team="'+esc(k)+'">'+tmCrest(r.name,36)+'<span><b>'+esc(r.name)+'</b><small>Won '+r.w+' · Lost '+r.l+' in finals</small></span></a>').join("")+'</div></section>':'')+
      '<p class="small">From BPC’s Intra Bid trophy cabinet. Only finalists’ squads are recorded.</p>';
    window.scrollTo({top:0});
  }
  document.addEventListener("click",e=>{if(e.target.closest("[data-go-honours]")){clubTab="honours";showView("club");setRoute("honours",true);}});

  async function clubSquadCard(team){
    const T=CLUB_TEAMS.find(t=>t[0]===team),rows=clubSq.filter(r=>r.team===team).sort((a,b)=>(a.shirt??999)-(b.shirt??999));
    const col={main:["#101d35","#2459e8"],academy:["#3a1c00","#e07a12"],legend:["#2b2205","#d9a62e"]}[team];
    const W=1080,cols=2,rh=64,Hh=330+Math.ceil(rows.length/cols)*rh+120;
    const cv=document.createElement("canvas");cv.width=W;cv.height=Hh;const c=cv.getContext("2d");
    const g=c.createLinearGradient(0,0,0,Hh);g.addColorStop(0,col[0]);g.addColorStop(1,"#05080f");c.fillStyle=g;c.fillRect(0,0,W,Hh);
    c.fillStyle=col[1];c.fillRect(0,0,W,14);
    const logo=await loadImg("icons/icon-192.png");if(logo)c.drawImage(logo,70,70,120,120);
    c.fillStyle="#fff";c.font="800 30px Inter,sans-serif";c.fillText("BRAHMANBARIA PES CLUB",220,112);
    c.font="900 72px Inter,sans-serif";c.fillText(T[1],220,186);
    c.fillStyle="#c5d1e9";c.font="600 26px Inter,sans-serif";c.fillText(rows.length+" players · "+new Date().getFullYear(),220,232);
    rows.forEach((r,i)=>{const x=70+(i%cols)*480,y=300+Math.floor(i/cols)*rh;
      c.fillStyle="#ffffff10";rrect(c,x,y,450,rh-12,12);c.fill();
      c.fillStyle=col[1];rrect(c,x,y,70,rh-12,12);c.fill();
      c.fillStyle="#fff";c.font="900 26px Inter,sans-serif";c.textAlign="center";c.fillText(r.shirt??"–",x+35,y+35);
      c.textAlign="left";c.font="700 24px Inter,sans-serif";let n=r.name;while(c.measureText(n).width>350&&n.length>3)n=n.slice(0,-2);if(n!==r.name)n+="…";c.fillText(n,x+88,y+35);});
    c.fillStyle="#8e9bb5";c.font="600 22px Inter,sans-serif";c.fillText("mehrabahmed25.github.io/bpc-club-performance",70,Hh-50);
    presentCard(cv,"bpc-"+team+"-team.png","BPC "+T[1]+" squad");
  }

  // ---- Rules page (editable by admins) ----
  // monthly award rules: from Jan 2027 80 matches v COBEG XI and 10 different COBEG XI players
  function awRules(month){const k=String(month||"").slice(0,7);return k>="2027-01"?{total:0,cobeg:80,opps:10}:{total:40,cobeg:25,opps:5};}
  let rulesData=null,rulesDraft=null;
  const RULES_DEF={title:"Rules",subtitle:"How matches count, how the monthly award works, and how BPC competitions are run.",sections:[
    {title:"Monthly league",body:"- Every approved and counted friendly match earns points: 3 for a win, 1 for a draw, 0 for a loss.\n- At most **120 counted matches** per player each month.\n- Counted matches against the same player each month: **8** if the opponent is in COBEG XI, **5** if the opponent is in the Academy list, **3** against anyone else.\n- Each player has his own limits, so one match can count for one player and not the other. Example: once you reach 120, your new matches stop counting for you, but still count for an opponent who is under his limits.\n- Matches over the limits are still approved and kept in your history. They don't count for the table, but they do count in Head to Head, along with tournament games.\n- The table is ordered by points, then goal difference, then wins, then head-to-head points.\n- These rules apply from January 2027. Earlier months used 80 matches a month and 5 against the same player."},
    {title:"Monthly award",body:"To be eligible for the monthly award, a player needs, within the same month:\n- at least **80 counted matches against COBEG XI players**,\n- covering at least **10 different COBEG XI players**.\n\nThe award ring on the leaderboard and the tracker on your dashboard show your progress. (Until December 2026 the award needed 40 matches, 25 against COBEG XI and 5 different COBEG XI players.)"},
    {title:"Submitting results",body:"- Enter the final score exactly as played, with the correct opponent and date.\n- A result counts only after an admin approves it. Pending or rejected results do not affect the table.\n- An admin may reject a result that is wrong, duplicated or cannot be confirmed."},
    {title:"BPC Trio",body:"- **Teams.** Each team has 3 players in a fixed original lineup: 1st, 2nd and 3rd pick. Only the Management Committee can change it.\n- **Fixtures.** Each fixture is three 1v1 games: 1st pick v 1st pick, 2nd v 2nd, 3rd v 3rd. The team that wins more games takes 3 points; a draw is 1 point.\n- **Home and swap.** Every fixture has a home team, and home games are shared out evenly. Only the home captain may switch their 1st and 2nd pick, once per fixture, before the deadline and before boards 1 or 2 are played. The 3rd pick stays, and there is no counter-swap.\n- **Walkover.** If a player cannot play a round, their captain reports it and an admin confirms. That board goes 3–0 to the opponent. If both players are missing, neither team gets the board.\n- **Replacement.** A player who leaves the tournament is replaced by the Management Committee in the same slot, before the round starts. Each team has up to 2 replacements.\n- **Man of the Match.** The winning captain chooses the MOTM from their own players who played, within 24 hours. After that, an admin chooses."},
    {title:"Other tournaments",body:"Every tournament lists its own format, deadlines and scoring on its Info tab. Where a tournament's own rules differ from this page, the tournament's rules apply.\n\n[See tournaments](#/tournaments)"},
    {title:"Fair play",body:"- Play your own matches on your own account, and report scores honestly.\n- Treat opponents and admins with respect, in games and in the club group.\n- The Management Committee has the final say on disputes and on anything these rules do not cover."}
  ]};
  function rlInline(t){
    return esc(t).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>").replace(/\[([^\]]+)\]\((#\/[a-z0-9/-]+|https:\/\/[^\s)]+)\)/gi,(m,txt,url)=>url.startsWith("#/")?'<a class="secondary rl-btn" href="'+url+'" data-rl-route="'+url.slice(2)+'">'+txt+'</a>':'<a href="'+url+'" target="_blank" rel="noopener">'+txt+'</a>');
  }
  function rlBody(src){
    const out=[];let list=null,para=[];
    const flushP=()=>{if(para.length){out.push('<p>'+para.map(rlInline).join("<br>")+'</p>');para=[];}};
    const flushL=()=>{if(list){out.push('<ul>'+list.map(x=>'<li>'+rlInline(x)+'</li>').join("")+'</ul>');list=null;}};
    String(src||"").split("\n").forEach(raw=>{const l=raw.trim();
      if(/^[-•*]\s+/.test(l)){flushP();(list||(list=[])).push(l.replace(/^[-•*]\s+/,""));}
      else if(!l){flushP();flushL();}
      else{flushL();para.push(l);}});
    flushP();flushL();return out.join("");
  }
  const rlVal=()=>{const d=rulesData||{};return {title:(d.title||"").trim()||RULES_DEF.title,subtitle:(d.subtitle||"").trim()||RULES_DEF.subtitle,sections:Array.isArray(d.sections)&&d.sections.length?d.sections:RULES_DEF.sections};};
  async function loadRules(){
    if(client&&!rulesData){const {data}=await client.from("site_content").select("value,updated_at").eq("key","rules").maybeSingle();rulesData=(data&&data.value)||{};rulesData._at=data&&data.updated_at;}
    const v=rlVal();
    $("rulesTitle").textContent=v.title;$("rulesSubtitle").textContent=(v.subtitle&&v.subtitle!==RULES_DEF.subtitle)?v.subtitle:"";document.title=v.title+" · "+SITE_TITLE;
    $("rulesToc").innerHTML='<b>On this page</b>'+v.sections.map((x,k)=>'<a href="#rl-'+k+'">'+esc(x.title)+'</a>').join("");
    $("rulesBody").innerHTML=v.sections.map((x,k)=>'<section class="rl-sec" id="rl-'+k+'"><span class="rl-no">'+(k+1)+'</span><div><h3>'+esc(x.title)+'</h3>'+rlBody(x.body)+'</div></section>').join("");
    $("rulesBody").querySelectorAll("[data-rl-route]").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();try{history.pushState(null,"","#/"+a.dataset.rlRoute);}catch(_){}routeFromHash();}));
    $("rulesUpdated").textContent=rulesData&&rulesData._at?"Last updated "+new Date(rulesData._at).toLocaleDateString(undefined,{day:"numeric",month:"long",year:"numeric"})+".":"";
    const ed=$("rulesEdit");ed.classList.toggle("hidden",!state.isAdmin);
    if(state.isAdmin&&!ed.dataset.filled){ed.dataset.filled="1";rulesFill(v);}
  }
  function rulesFill(v){
    $("rlTitleIn").value=(rulesData&&rulesData.title)||"";$("rlSubtitleIn").value=(rulesData&&rulesData.subtitle)||"";
    rulesDraft=v.sections.map(x=>({title:x.title,body:x.body}));rulesRenderEditor();
  }
  function rulesReadEditor(){
    $("rlSections").querySelectorAll(".rl-ed").forEach((f,k)=>{if(rulesDraft[k]){rulesDraft[k].title=f.querySelector("input").value;rulesDraft[k].body=f.querySelector("textarea").value;}});
  }
  function rulesRenderEditor(){
    const box=$("rlSections"),n=rulesDraft.length;
    box.innerHTML=rulesDraft.map((x,k)=>'<fieldset class="rl-ed"><legend>Section '+(k+1)+'</legend>'
      +'<label>Heading<input maxlength="80" value="'+esc(x.title)+'"></label>'
      +'<label>Text<textarea rows="'+Math.min(14,Math.max(4,String(x.body).split("\n").length+1))+'" maxlength="4000">'+esc(x.body)+'</textarea></label>'
      +'<div class="rl-ed-act"><button type="button" class="secondary" data-rl-mv="'+k+'" data-d="-1"'+(k===0?' disabled':'')+'>Move up</button><button type="button" class="secondary" data-rl-mv="'+k+'" data-d="1"'+(k===n-1?' disabled':'')+'>Move down</button><button type="button" class="reject-btn" data-rl-del="'+k+'">Remove</button></div></fieldset>').join("");
    box.querySelectorAll("[data-rl-mv]").forEach(b=>b.addEventListener("click",()=>{rulesReadEditor();const k=+b.dataset.rlMv,t=k+(+b.dataset.d);[rulesDraft[k],rulesDraft[t]]=[rulesDraft[t],rulesDraft[k]];rulesRenderEditor();}));
    box.querySelectorAll("[data-rl-del]").forEach(b=>b.addEventListener("click",()=>{rulesReadEditor();const k=+b.dataset.rlDel;if(!confirm('Remove the section "'+(rulesDraft[k].title||"untitled")+'"? It disappears when you save.'))return;rulesDraft.splice(k,1);rulesRenderEditor();}));
  }
  if($("rulesEdit")){
    $("rlAdd").addEventListener("click",()=>{rulesReadEditor();rulesDraft.push({title:"",body:""});rulesRenderEditor();const f=[...$("rlSections").querySelectorAll(".rl-ed input")].pop();if(f)f.focus();});
    $("rlUndo").addEventListener("click",()=>{rulesFill(rlVal());status("rulesStatus","Form reset to the saved rules.");});
    $("rlDefault").addEventListener("click",()=>{if(!confirm("Replace the form with the original rules? Nothing changes on the page until you save."))return;$("rlTitleIn").value="";$("rlSubtitleIn").value="";rulesDraft=RULES_DEF.sections.map(x=>({...x}));rulesRenderEditor();status("rulesStatus","Original rules loaded into the form. Save to publish them.");});
    $("rulesEdit").addEventListener("submit",async e=>{
      e.preventDefault();if(!state.isAdmin||!state.session)return;
      rulesReadEditor();
      const sections=rulesDraft.map(x=>({title:String(x.title||"").trim().slice(0,80),body:String(x.body||"").trim().slice(0,4000)})).filter(x=>x.title||x.body);
      if(sections.some(x=>!x.title)){status("rulesStatus","Every section needs a heading.","error");return;}
      if(!sections.length){status("rulesStatus","Add at least one section.","error");return;}
      const value={title:$("rlTitleIn").value.trim(),subtitle:$("rlSubtitleIn").value.trim(),sections};
      const btn=e.target.querySelector("button[type=submit]");btn.disabled=true;status("rulesStatus","Saving…");
      const at=new Date().toISOString();
      const {error}=await client.from("site_content").upsert({key:"rules",value,updated_at:at,updated_by:state.session.user.id});
      btn.disabled=false;
      if(error){status("rulesStatus",error.message,"error");return;}
      rulesData={...value,_at:at};$("rulesEdit").dataset.filled="";
      status("rulesStatus","Rules saved. Everyone sees the new version now.","success");loadRules();
      $("rulesTitle").scrollIntoView({behavior:"smooth",block:"start"});
    });
  }

  // ---- About page (every text editable by admins) ----
  let aboutData=null;
  const ABOUT_DEF={
    title:"About BPC",subtitle:"Brahmanbaria Pes Club: who we are and how the club is run.",
    intro_title:"Brahmanbaria Pes Club",
    intro:"Brahmanbaria Pes Club (BPC) is an eFootball club from Brahmanbaria, Bangladesh. Members play friendly matches through the month, compete for the monthly award, and take part in club tournaments, the BPC Trio and the Bid Cup.",
    run_title:"What we run",
    run:[{title:"Monthly league",desc:"Friendly matches counted toward a monthly table and award."},{title:"Tournaments",desc:"Club cups, the BPC Trio team league and special events."},{title:"Bid Cup",desc:"A live player auction run inside the club."},{title:"House Cup",desc:"A monthly club-wide competition between houses."}],
    committee_title:"Management Committee",
    contact_title:"Contact",contact:"For questions, results or disputes, message the Management Committee on Facebook."
  };
  const abVal=k=>{const v=aboutData&&aboutData[k];return (Array.isArray(v)?v.length:String(v||"").trim())?v:ABOUT_DEF[k];};
  function paraHtml(t){return String(t||"").split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean).map(p=>'<p>'+esc(p).replace(/\n/g,"<br>")+'</p>').join("");}
  function aboutFillForm(){
    const d=aboutData||{};
    const set=(id,v)=>{const el=$(id);if(el)el.value=v||"";};
    set("abTitleIn",d.title);set("abSubtitleIn",d.subtitle);set("abIntroTitleIn",d.intro_title);set("aboutIntroInput",d.intro);
    set("abRunTitleIn",d.run_title);set("abRunIn",(Array.isArray(d.run)?d.run:[]).map(r=>r.title+(r.desc?": "+r.desc:"")).join("\n"));
    set("abComTitleIn",d.committee_title);set("aboutCommitteeInput",(Array.isArray(d.committee)?d.committee:[]).map(c=>c.name+(c.role?", "+c.role:"")).join("\n"));
    set("abContactTitleIn",d.contact_title);set("abContactIn",d.contact);
    if(!(Array.isArray(d.run)&&d.run.length))set("abRunIn",ABOUT_DEF.run.map(r=>r.title+": "+r.desc).join("\n"));
  }
  async function loadAbout(){
    if(!client)return;
    if(!aboutData){const {data}=await client.from("site_content").select("value").eq("key","about").maybeSingle();aboutData=(data&&data.value)||{};}
    $("aboutTitle").textContent=abVal("title");$("aboutSubtitle").textContent=abVal("subtitle");
    $("aboutIntroTitle").textContent=abVal("intro_title");$("aboutIntro").innerHTML=paraHtml(abVal("intro"));
    $("aboutRunTitle").textContent=abVal("run_title");
    $("aboutRun").innerHTML=abVal("run").map(r=>'<li><b>'+esc(r.title)+'</b>'+(r.desc?'<span>'+esc(r.desc)+'</span>':'')+'</li>').join("");
    $("aboutComTitle").textContent=abVal("committee_title");
    const com=Array.isArray(aboutData.committee)?aboutData.committee:[];
    $("aboutCommittee").innerHTML=com.length?'<ul class="ab-com">'+com.map(c=>'<li><span class="ab-av" aria-hidden="true"'+av(c.name)+'>'+esc(initials(c.name))+'</span><div><b>'+esc(c.name)+'</b><small>'+esc(c.role||"")+'</small></div></li>').join("")+'</ul>':'<p class="small">The committee list will appear here soon.</p>';
    $("aboutContactTitle").textContent=abVal("contact_title");$("aboutContact").innerHTML=paraHtml(abVal("contact"));
    document.title=abVal("title")+" · "+SITE_TITLE;
    const ed=$("aboutEdit");ed.classList.toggle("hidden",!state.isAdmin);
    if(state.isAdmin&&!ed.dataset.filled){ed.dataset.filled="1";aboutFillForm();}
  }
  if($("aboutEdit")){
    $("abReset").addEventListener("click",()=>{aboutFillForm();status("aboutStatus","Form reset to the saved version.");});
    $("aboutEdit").addEventListener("submit",async e=>{
      e.preventDefault();if(!state.isAdmin||!state.session)return;
      const v=id=>$(id).value.trim();
      const lines=id=>$(id).value.split("\n").map(l=>l.trim()).filter(Boolean);
      const committee=lines("aboutCommitteeInput").slice(0,30).map(l=>{const k=l.indexOf(",");return k<0?{name:l.slice(0,60),role:""}:{name:l.slice(0,k).trim().slice(0,60),role:l.slice(k+1).trim().slice(0,60)};}).filter(c=>c.name);
      const run=lines("abRunIn").slice(0,12).map(l=>{const k=l.indexOf(":");return k<0?{title:l.slice(0,60),desc:""}:{title:l.slice(0,k).trim().slice(0,60),desc:l.slice(k+1).trim().slice(0,200)};}).filter(r=>r.title);
      const value={title:v("abTitleIn"),subtitle:v("abSubtitleIn"),intro_title:v("abIntroTitleIn"),intro:v("aboutIntroInput"),run_title:v("abRunTitleIn"),run,committee_title:v("abComTitleIn"),committee,contact_title:v("abContactTitleIn"),contact:v("abContactIn")};
      const btn=e.target.querySelector("button[type=submit]");btn.disabled=true;status("aboutStatus","Saving…");
      const {error}=await client.from("site_content").upsert({key:"about",value,updated_at:new Date().toISOString(),updated_by:state.session.user.id});
      btn.disabled=false;
      if(error){status("aboutStatus",error.message,"error");return;}
      aboutData=value;status("aboutStatus","About page saved. Everyone sees the new text now.","success");loadAbout();
      $("aboutTitle").scrollIntoView({behavior:"smooth",block:"start"});
    });
  }
  (function(){const y=new Date().getFullYear(),m=new Date().getMonth();const fy=$("ftYear");if(fy)fy.textContent=y;const fs=$("ftSeason");if(fs)fs.textContent="Season "+(m>=6?y+"–"+String(y+1).slice(2):(y-1)+"–"+String(y).slice(2));})();


  // ================= Submit form: limits up front =================
  let limSeq=0;
  async function refreshSubmitLimits(){
    const box=$("submitLimits");if(!box||!client||!state.session)return;
    const type=$("opponentType").value,member=state.members.find(m=>m.id===$("cobegOpponent").value);
    const opp=type==="cobeg"?(member?.name||""):type==="academy"?$("academyOpponent").value:$("otherOpponent").value;
    const date=$("matchDate").value;
    if(!opp||!date){box.classList.add("hidden");return;}
    const seq=++limSeq;
    const {data,error}=await client.rpc("get_submit_limits",{p_opponent_name:opp,p_date:date});
    if(seq!==limSeq)return;
    if(error||!data){box.classList.add("hidden");return;}
    const meter=(label,used,pend,max,warnTxt)=>{
      const full=used>=max,near=!full&&used+pend>=max;
      const pct=Math.min(100,Math.round(used/max*100));
      return '<div class="lim-row'+(full?' full':near?' near':'')+'"><div class="lim-top"><span>'+label+'</span><b>'+used+' of '+max+'</b></div><div class="lim-bar"><i style="width:'+pct+'%"></i></div>'
        +(pend?'<small>'+pend+' more waiting for approval.</small>':'')+(full?'<small class="lim-warn">'+warnTxt+'</small>':near?'<small class="lim-warn">Your pending results will reach the limit if approved.</small>':'')+'</div>';
    };
    box.innerHTML=meter('Counted v '+esc(opp)+(data.pair_kind==="cobeg"?' (COBEG XI)':data.pair_kind==="academy"?' (Academy)':'')+' in '+esc(data.month),data.pair_total,data.pair_pending,data.pair_max,data.pair_max+' of '+data.pair_max+' reached'+(data.pair_kind==="cobeg"?' (COBEG XI opponent)':data.pair_kind==="academy"?' (Academy opponent)':'')+'. You can still submit: more matches v '+esc(opp)+' this month go to Head to Head only and don’t count for your leaderboard.')
      +meter('Your counted matches in '+esc(data.month),data.month_total,data.month_pending,data.month_max,data.month_max+' of '+data.month_max+' reached. More matches this month go to Head to Head only and don’t count for your leaderboard.');
    box.classList.remove("hidden");
  }
  ["opponentType","cobegOpponent","academyOpponent","otherOpponent","matchDate"].forEach(id=>{const el=$(id);if(el)el.addEventListener("change",refreshSubmitLimits);});

  // ================= View as (site owner only): see the site as a visitor, a regular member or a chosen person =================
  function myUid(){return state.viewAs?state.viewAs.target:(state.session&&state.session.user.id);}
  const VA_ERR={message:"Preview only: nothing is saved while you’re viewing as someone else."};
  if(client)try{
    const st=client.storage.from.bind(client.storage);
    client.storage.from=b=>{const o=st(b);if(!(state.viewAs||VA_VISITOR))return o;return new Proxy(o,{get(t,k){if(["upload","update","remove","move","copy"].includes(k))return async()=>({data:null,error:VA_ERR});const v=t[k];return typeof v==="function"?v.bind(t):v;}});};
    const uu=client.auth.updateUser.bind(client.auth);client.auth.updateUser=async(...a)=>(state.viewAs?{data:null,error:VA_ERR}:uu(...a));
    const fi=client.functions.invoke.bind(client.functions);client.functions.invoke=async(...a)=>((state.viewAs||VA_VISITOR)?{data:null,error:VA_ERR}:fi(...a));
  }catch(e){console.warn("view-as guards",e);}
  let vaTimer=null,vaPeople=null;
  function vaRender(){
    let bar=$("vaBar");
    const on=VA_VISITOR||state.viewAs;
    if(on){
      const v=state.viewAs,label=VA_VISITOR?"a visitor (signed out)":v.mode==="member"?esc(v.name||"a member")+" · a regular member":esc(v.name||"this person");
      const until=v&&v.expires_at?' · ends '+new Date(v.expires_at).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):'';
      if(!bar){bar=document.createElement("div");bar.id="vaBar";bar.className="va-bar";bar.setAttribute("role","status");document.body.prepend(bar);document.body.classList.add("va-on");}
      bar.innerHTML='<span class="va-eye" aria-hidden="true">👁</span><span class="va-t"><b>Viewing as '+label+'</b><small>Read-only preview'+until+'. Nothing you press is saved.</small></span><button type="button" id="vaSwitch" class="va-b">Switch</button><button type="button" id="vaExit" class="va-b va-x">Exit</button>';
      requestAnimationFrame(()=>document.documentElement.style.setProperty("--va-h",bar.offsetHeight+"px"));
      clearTimeout(vaTimer);if(v&&v.expires_at)vaTimer=setTimeout(()=>location.reload(),Math.max(5000,new Date(v.expires_at)-Date.now()+3000));
    }else if(bar){bar.remove();document.body.classList.remove("va-on");}
    let btn=$("vaBtn");
    if(state.vaOwner&&!on){if(!btn&&$("bellBtn")){btn=document.createElement("button");btn.id="vaBtn";btn.type="button";btn.className="va-open";btn.title="View the site as someone else";btn.setAttribute("aria-label","View as");btn.innerHTML='<span aria-hidden="true">👁</span><b>View as</b>';$("bellBtn").before(btn);}}
    else if(btn)btn.remove();
    if(state.vaOwner&&!on){try{if(sessionStorage.getItem("bpc-va-reopen")){sessionStorage.removeItem("bpc-va-reopen");setTimeout(vaOpen,300);}}catch(e){}}
  }
  async function vaOpen(){
    let ov=$("vaModal");if(ov)ov.remove();
    ov=document.createElement("div");ov.id="vaModal";ov.className="va-ov";
    ov.innerHTML='<div class="va-box" role="dialog" aria-modal="true" aria-labelledby="vaTitle"><h3 id="vaTitle">View the site as…</h3><p class="small">A read-only preview of the whole site. Nothing is saved, and nobody can tell you’re looking. It ends by itself after 1 hour.</p>'
      +'<div class="va-opts"><button type="button" class="va-opt" data-va="visitor"><span>🌐</span><b>Visitor</b><small>Someone who isn’t signed in</small></button><button type="button" class="va-opt" data-va="member"><span>🙂</span><b>Regular member</b><small>A signed-in player with no special role</small></button></div>'
      +'<label class="va-search">A specific person<input type="search" id="vaQ" placeholder="Search a name" autocomplete="off"></label><div id="vaList" class="va-list"><p class="small">Loading…</p></div>'
      +'<div class="au-act"><button type="button" class="secondary" data-vaclose>Close</button></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener("click",e=>{if(e.target===ov||e.target.closest("[data-vaclose]"))ov.remove();});
    setTimeout(()=>{const q=$("vaQ");if(q)q.focus();},50);
    if(!vaPeople){const {data,error}=await client.rpc("view_as_people");if(error){$("vaList").innerHTML='<p class="status error">'+esc(error.message)+'</p>';return;}vaPeople=data||[];}
    vaList("");
  }
  function vaList(q){
    const box=$("vaList");if(!box||!vaPeople)return;q=(q||"").toLowerCase();
    const L=vaPeople.filter(p=>!q||p.name.toLowerCase().includes(q)).slice(0,60);
    box.innerHTML=L.length?L.map(p=>'<button type="button" class="va-p" data-vap="'+esc(p.id)+'"><b>'+esc(p.name)+'</b>'+(p.tags||[]).map(t=>'<em>'+esc(t)+'</em>').join("")+'</button>').join(""):'<p class="small">No one matches.</p>';
  }
  async function vaStart(mode,player){
    if(mode==="visitor"){if(state.viewAs)await client.rpc("view_as_stop");try{sessionStorage.setItem("bpc-view-visitor","1");}catch(e){}location.reload();return;}
    const {data,error}=await client.rpc("view_as_start",{p_mode:mode,p_player:player||null});
    if(error){toast(error.message);return;}
    toast("Opening the site as "+(data&&data.name||"them")+"…");setTimeout(()=>location.reload(),300);
  }
  async function vaExit(){
    if(VA_VISITOR){try{sessionStorage.removeItem("bpc-view-visitor");}catch(e){}location.reload();return;}
    await client.rpc("view_as_stop");location.reload();
  }
  document.addEventListener("click",e=>{
    const t=e.target;if(!t.closest)return;
    if(t.closest("#vaBtn")){vaOpen();return;}
    if(t.closest("#vaExit")){vaExit();return;}
    if(t.closest("#vaSwitch")){if(VA_VISITOR){try{sessionStorage.removeItem("bpc-view-visitor");sessionStorage.setItem("bpc-va-reopen","1");}catch(x){}location.reload();return;}vaOpen();return;}
    const o=t.closest("[data-va]");if(o){vaStart(o.dataset.va);return;}
    const p=t.closest("[data-vap]");if(p){vaStart("person",p.dataset.vap);return;}
  });
  document.addEventListener("input",e=>{if(e.target.id==="vaQ")vaList(e.target.value);});
  vaRender();
  // ================= Notification bell =================
  const bell={items:[],timer:null,open:false};
  const BELL_KEY="bpc-bell-seen";
  function bellSeen(){try{return new Set(JSON.parse(localStorage.getItem(BELL_KEY)||"[]"));}catch(e){return new Set();}}
  function bellMarkSeen(ids){if(state.viewAs||VA_VISITOR)return;try{const s=bellSeen();ids.forEach(i=>s.add(i));localStorage.setItem(BELL_KEY,JSON.stringify([...s].slice(-300)));}catch(e){}}
  function bellAgo(t){if(!t)return "";const d=(Date.now()-new Date(t))/60000;if(d<0){const h=Math.round(-d/60);return h<1?"within the hour":"in "+(h<48?h+"h":Math.round(h/24)+"d");}if(d<1)return "just now";if(d<60)return Math.round(d)+"m ago";if(d<1440)return Math.round(d/60)+"h ago";return Math.round(d/1440)+"d ago";}
  async function loadBell(){
    const btn=$("bellBtn");if(!btn||!client)return;
    if(!state.session){btn.classList.add("hidden");bell.items=[];return;}
    btn.classList.remove("hidden");
    const {data,error}=await client.rpc("get_my_notifications");
    if(error||!Array.isArray(data))return;
    let items=data.slice();
    const logged=items.filter(x=>x.title==="Match logged against you");
    if(logged.length>1){
      items=items.filter(x=>x.title!=="Match logged against you");
      logged.sort((a,b)=>new Date(b.at)-new Date(a.at));
      items.push({id:"og-"+logged.map(x=>x.id).join("").length+"-"+logged[0].id,kind:"info",title:logged.length+" matches logged against you",body:"Latest: "+logged[0].body,at:logged[0].at,link:"history"});
    }
    const rank={admin:0,bad:1,warn:2,info:3,good:4};
    items.sort((a,b)=>(rank[a.kind]??5)-(rank[b.kind]??5)||new Date(b.at||0)-new Date(a.at||0));
    bell.items=items;bellRender();
  }
  function bellRender(){
    const seen=bellSeen(),n=bell.items.filter(x=>!seen.has(x.id)).length;
    const c=$("bellCount");c.textContent=n>9?"9+":String(n);c.classList.toggle("hidden",!n);
    $("bellBtn").setAttribute("aria-label",n?"Notifications, "+n+" new":"Notifications");
    const list=$("bellList");
    if(!bell.items.length){list.innerHTML='<div class="bell-empty"><b>You are all caught up.</b><span>Deadlines, results and captain tasks show up here.</span></div>';return;}
    list.innerHTML=bell.items.map(x=>'<button type="button" class="bell-it k-'+esc(x.kind||"info")+(seen.has(x.id)?'':' new')+'" data-link="'+esc(x.link||"")+'"><i aria-hidden="true"></i><span><b>'+esc(x.title)+'</b><small>'+esc(x.body||"")+'</small><em>'+esc(x.due?"Due "+bellAgo(x.due):bellAgo(x.at))+'</em></span></button>').join("");
  }
  function bellToggle(open){
    const p=$("bellPanel"),b=$("bellBtn");bell.open=open===undefined?!bell.open:open;
    p.classList.toggle("hidden",!bell.open);b.setAttribute("aria-expanded",bell.open?"true":"false");
    if(bell.open){bellRender();setTimeout(()=>{bellMarkSeen(bell.items.map(x=>x.id));const c=$("bellCount");c.classList.add("hidden");},1200);const f=p.querySelector(".bell-it,.bell-x");if(f)f.focus();}
    else bellRender();
  }
  if($("bellBtn")){
    $("bellBtn").addEventListener("click",e=>{e.stopPropagation();bellToggle();if(bell.open)loadBell();});
    $("bellClose").addEventListener("click",()=>{bellToggle(false);$("bellBtn").focus();});
    $("bellList").addEventListener("click",e=>{const it=e.target.closest(".bell-it");if(!it)return;bellToggle(false);const l=it.dataset.link;if(!l)return;try{history.pushState(null,"","#/"+l);}catch(_){}routeFromHash();});
    document.addEventListener("click",e=>{if(bell.open&&!e.target.closest("#bellPanel,#bellBtn"))bellToggle(false);});
    document.addEventListener("keydown",e=>{if(e.key==="Escape"&&bell.open){bellToggle(false);$("bellBtn").focus();}});
    bell.timer=setInterval(()=>{if(!document.hidden&&state.session)loadBell();},120000);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden&&state.session)loadBell();});
  }


  // ================= Admin inbox, jump links and recount =================
  async function loadAdminInbox(){
    const box=$("adminInbox");if(!box||!client||!state.isAdmin)return;
    const {data:d,error}=await client.rpc("get_admin_inbox");
    if(error||!d){box.innerHTML='<div class="status error">'+esc(error?.message||"Inbox unavailable.")+'</div>';return;}
    const sum=a=>(a||[]).reduce((t,x)=>t+Number(x.n||0),0);
    const when=t=>new Date(t).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
    const tile=(n,label,hint,items,kind,go)=>'<article class="ai-tile'+(n?' on k-'+kind:'')+'"><div class="ai-n">'+n+'</div><div class="ai-body"><b>'+label+'</b><small>'+(n?hint:"All clear")+'</small>'
      +(n&&items&&items.length?'<div class="ai-links">'+items.map(x=>'<button type="button" class="ai-link" data-ai-tour="'+esc(x.id)+'">'+esc(x.name)+(items.length>1||x.n>1?' · '+x.n:'')+'</button>').join("")+'</div>':'')
      +(n&&go?'<button type="button" class="ai-link" data-ai-go="'+go+'">Open</button>':'')+'</div></article>';
    const logTxt=l=>{const x=l.details||{};
      if(l.action==="delete_match")return 'Deleted '+esc(x.player||"")+' '+esc(x.score||"")+' '+esc(x.opponent||"")+' ('+esc(x.date||"")+')'+(x.reason?': '+esc(x.reason):'');
      if(l.action==="recount_month")return 'Recounted '+esc(x.month||"")+': '+esc(x.changed)+' match'+(x.changed==1?'':'es')+' changed';
      return esc(l.action);};
    const total=Number(d.pending_results||0)+sum(d.trio_review)+sum(d.walkovers)+sum(d.motm_missing)+sum(d.overdue);
    box.innerHTML='<div class="ai-head"><div><h2>Inbox</h2><p>'+(total?total+' thing'+(total===1?'':'s')+' need'+(total===1?'s':'')+' a decision.':'Nothing is waiting on you.')+'</p></div><button type="button" class="secondary" id="aiRefresh">Refresh</button></div>'
      +'<div class="ai-grid">'
      +tile(Number(d.pending_results||0),"Results to approve","Friendly matches from members.",null,"warn","results")
      +tile(sum(d.trio_review),"Trio games to review","Scores pending or disputed.",d.trio_review,"warn")
      +tile(sum(d.walkovers),"Walkover reports","Captains reported a missing player.",d.walkovers,"warn")
      +tile(sum(d.motm_missing),"MOTM to choose","Captains did not pick in 24 hours.",d.motm_missing,"warn")
      +tile(sum(d.overdue),"Overdue fixtures","Deadline passed without a result. Extend it or award a walkover.",d.overdue,"bad")
      +tile(sum(d.due_soon),"Due in 48 hours","Fixtures with a deadline coming up.",d.due_soon,"info")
      +'</div>'
      +'<details class="ai-log"'+((d.log||[]).length?'':' hidden')+'><summary>Recent admin changes</summary><ul>'+(d.log||[]).map(l=>'<li><span>'+logTxt(l)+'</span><small>'+esc(l.actor)+' · '+esc(when(l.created_at))+'</small></li>').join("")+'</ul></details>';
    $("aiRefresh").addEventListener("click",loadAdminInbox);
    box.querySelectorAll("[data-ai-tour]").forEach(b=>b.addEventListener("click",()=>{try{history.pushState(null,"","#/tournaments/"+b.dataset.aiTour);}catch(e){}routeFromHash();}));
    box.querySelectorAll("[data-ai-go]").forEach(b=>b.addEventListener("click",()=>{const t=$("adm-"+b.dataset.aiGo);if(t)t.scrollIntoView({behavior:"smooth",block:"start"});}));
  }
  function buildAdminJump(){
    const nav=$("adminJump");if(!nav||nav.dataset.built)return;
    const heads=[...document.querySelectorAll("#adminContent .section-head.compact")].filter(hd=>hd.querySelector("h2")&&!hd.closest(".hidden:not(#adminContent)"));
    nav.innerHTML='<b>Jump to</b>'+heads.map((hd,i)=>{if(!hd.id)hd.id="adm-s"+i;return '<a href="#'+hd.id+'" data-jump="'+hd.id+'">'+esc(hd.querySelector("h2").textContent)+'</a>';}).join("");
    nav.addEventListener("click",e=>{const a=e.target.closest("[data-jump]");if(!a)return;e.preventDefault();const t=$(a.dataset.jump);if(t)t.scrollIntoView({behavior:"smooth",block:"start"});});
    nav.dataset.built="1";
  }
  if($("recountCheck")){
    $("recountMonth").value=monthNow;
    const run=async apply=>{
      const mv=$("recountMonth").value;if(!mv){status("recountStatus","Choose a month.","error");return;}
      if(apply&&!confirm("Apply the recount for this month? Counted flags change exactly as listed."))return;
      status("recountStatus",apply?"Applying…":"Checking…");
      const {data,error}=await client.rpc("admin_recount_month",{p_month:mv+"-01",p_apply:apply});
      if(error){status("recountStatus",error.message,"error");return;}
      const rows=(data.rows||[]).slice(0,12).map(r=>esc(r.player)+' '+esc(r.score)+' '+esc(r.opponent)+' ('+esc(r.date)+') → '+(r.counted?'counts':'does not count')).join("<br>");
      if(!data.changed){$("recountApply").classList.add("hidden");status("recountStatus",data.month+": everything already follows the rules. Nothing to change.","success");return;}
      if(apply){$("recountApply").classList.add("hidden");$("recountStatus").innerHTML='<span class="ok">'+data.changed+' match'+(data.changed===1?'':'es')+' updated for '+esc(data.month)+'.</span>';$("recountStatus").className="status success";loadAdminInbox();return;}
      $("recountStatus").className="status";$("recountStatus").innerHTML=data.changed+' match'+(data.changed===1?'':'es')+' would change in '+esc(data.month)+':<br>'+rows+(data.changed>12?'<br>…and '+(data.changed-12)+' more':'');
      $("recountApply").classList.remove("hidden");
    };
    $("recountCheck").addEventListener("click",()=>run(false));
    $("recountApply").addEventListener("click",()=>run(true));
    $("recountMonth").addEventListener("change",()=>{$("recountApply").classList.add("hidden");status("recountStatus","");});
  }

  // ---- Mobile tab bar ----
  function updateTabbar(){
    const tb=$("tabbar");if(!tb)return;
    const signed=!!state.session;
    const fab=tb.querySelector("[data-tab=fab]"),me=tb.querySelector("[data-tab=me]");
    if(fab)fab.querySelector("span:last-child").textContent=signed?"Submit":"Sign in";
    if(me)me.querySelector("span:last-child").textContent=signed?"Me":"Account";
    const cur=document.querySelector(".view:not(.hidden)");const name=cur?cur.id.replace("view-",""):"home";
    const map={home:"home",leaderboard:"leaderboard",tournaments:"tournaments",submit:"fab",profile:"me",account:"me"};
    tb.querySelectorAll("button").forEach(b=>{const on=map[name]===b.dataset.tab;b.classList.toggle("on",on);if(on)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
  }
  const tabbarEl=$("tabbar");
  if(tabbarEl)tabbarEl.addEventListener("click",e=>{
    const b=e.target.closest("button[data-tab]");if(!b)return;
    const t=b.dataset.tab;
    showView(t==="fab"?(state.session?"submit":"account"):t==="me"?"account":t);
  });
  document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
  $("menuBtn").addEventListener("click",()=>$("nav").classList.toggle("open"));
  // grouped navigation menus
  const closeNavGroups=except=>document.querySelectorAll(".navgroup.open").forEach(g=>{if(g!==except){g.classList.remove("open");g.querySelector(".navgroup-btn").setAttribute("aria-expanded","false");}});
  document.querySelectorAll(".navgroup-btn").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();const g=b.parentElement;closeNavGroups(g);const on=g.classList.toggle("open");b.setAttribute("aria-expanded",on?"true":"false");}));
  document.addEventListener("click",e=>{if(!e.target.closest(".navgroup"))closeNavGroups();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"){const g=document.querySelector(".navgroup.open");if(g){closeNavGroups();g.querySelector(".navgroup-btn").focus();}}});
  $("monthPicker").addEventListener("change",loadLeaderboard);
  $("refreshLeaderboard").addEventListener("click",loadLeaderboard);
  $("historyMonth").addEventListener("change",loadHistory);
  $("refreshHistory").addEventListener("click",loadHistory);
  $("refreshPending").addEventListener("click",loadAdmin);
  $("toggleAllMatchHistory").addEventListener("click",async()=>{
    const panel=$("allMatchHistoryPanel");
    const opening=panel.classList.contains("hidden");
    panel.classList.toggle("hidden",!opening);
    $("toggleAllMatchHistory").textContent=opening?"Hide all match history":"Show all match history";
    if(opening)await loadAllMatchHistory();
  });
  $("refreshAllMatchHistory").addEventListener("click",loadAllMatchHistory);

  if(!configReady){
    status("leaderboardStatus","Setup required: open config.js and paste your Supabase Project URL and anon/public key.","error");
    $("leaderboardBody").innerHTML='<tr><td colspan="12" class="empty">Complete the setup steps in README.md to connect the database.</td></tr>';
    $("authSubmit").disabled=true;$("matchSubmit").disabled=true;
  }


  /* ================= Home spotlight (admin-managed message + link + poster) ================= */
  // Stored in site_content key "spotlight". The match poster is drawn by the site from saved text,
  // so it costs no storage or bandwidth and works for signed-out visitors too.
  let spotCfg=null,spotTick=null;
  const spotInitials=n=>String(n||"?").trim().split(/\s+/).map(w=>w[0]).join("").slice(0,3).toUpperCase();
  const spotHue=n=>{let h=0;for(const ch of String(n))h=(h*31+ch.charCodeAt(0))%360;return h;};
  function spotWhen(at){
    if(!at)return "";
    const d=new Date(at),diff=d-Date.now();
    const clock=d.toLocaleString("en-GB",{weekday:"short",day:"numeric",month:"short",hour:"numeric",minute:"2-digit",hour12:true,timeZone:"Asia/Dhaka"});
    if(diff<=0)return clock;
    const h=Math.floor(diff/3600000),m=Math.floor(diff%3600000/60000);
    return clock+" · in "+(h?h+"h ":"")+m+"m";
  }
  function spotPosterHtml(c){
    const p=c.poster||{};
    if(p.type==="image"&&p.image_path){
      const u=client.storage.from("bpc-posters").getPublicUrl(p.image_path).data.publicUrl;
      return '<figure class="spot-img"><img src="'+esc(u)+'" alt="'+esc(c.title||"Poster")+'" loading="lazy"></figure>';
    }
    if(p.type!=="matchup"||!(p.a||p.b))return "";
    const side=(n,k)=>'<div class="spot-team t-'+k+'" style="--h:'+spotHue(n)+'"><span class="spot-mono">'+esc(spotInitials(n))+'</span><b>'+esc(n||"TBD")+'</b></div>';
    return '<div class="spot-poster" role="img" aria-label="'+esc((p.kicker||"Match")+": "+(p.a||"TBD")+" v "+(p.b||"TBD"))+'">'+
      '<i class="spot-beam b1"></i><i class="spot-beam b2"></i>'+
      '<div class="spot-ph"><img src="icons/icon-192.png" alt="" class="spot-crest"><span>'+esc(p.comp||"Brahmanbaria Pes Club")+'</span></div>'+
      '<div class="spot-kicker">'+esc(p.kicker||"MATCHDAY")+'</div>'+
      '<div class="spot-vs">'+side(p.a,"a")+'<em>VS</em>'+side(p.b,"b")+'</div>'+
      (p.at?'<div class="spot-at" data-spot-at="'+esc(p.at)+'">'+esc(spotWhen(p.at))+'</div>':'')+
    '</div>';
  }
  function renderSpot(){
    const box=$("homeSpot");if(!box)return;
    const c=spotCfg;
    const closed=(()=>{try{return localStorage.getItem("bpc_spot_closed");}catch(e){return null;}})();
    if(!c||!c.on||(c.until&&new Date(c.until)<new Date())||closed===String(c.v)){box.classList.add("hidden");box.innerHTML="";return;}
    const url=/^https?:\/\//i.test(c.url||"")?c.url:"";
    const discord=/discord\.(gg|com)/i.test(url);
    const poster=spotPosterHtml(c);
    box.innerHTML='<div class="spot-card'+(poster?'':' no-poster')+'">'+
      '<div class="spot-copy">'+(c.tag?'<span class="spot-tag">'+esc(c.tag)+'</span>':'')+
        '<h2>'+esc(c.title||"")+'</h2>'+(c.text?'<p>'+esc(c.text)+'</p>':'')+
        (url?'<a class="spot-btn'+(discord?' is-discord':'')+'" href="'+esc(url)+'" target="_blank" rel="noopener">'+(discord?'<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18 18 0 0 0-5.6 0L8.6 3a19.6 19.6 0 0 0-4.9 1.4C.6 9-.3 13.5.1 18a19.8 19.8 0 0 0 6 3l1.3-2.1a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12.2 0l.5.4c-.6.4-1.3.7-2 1L18 21a19.7 19.7 0 0 0 6-3c.5-5.2-.8-9.7-3.7-13.6ZM8 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z"/></svg>':'')+esc(c.btn||"Open link")+'</a>':'')+
      '</div>'+poster+
      '<button type="button" class="spot-x" aria-label="Hide this message">✕</button></div>';
    box.classList.remove("hidden");
    box.querySelector(".spot-x").onclick=()=>{try{localStorage.setItem("bpc_spot_closed",String(c.v));}catch(e){}box.classList.add("hidden");};
    clearInterval(spotTick);
    const at=box.querySelector("[data-spot-at]");
    if(at)spotTick=setInterval(()=>{if(!document.body.contains(at)){clearInterval(spotTick);return;}at.textContent=spotWhen(at.dataset.spotAt);},30000);
  }
  async function loadSpot(){
    if(!client)return;
    try{const {data}=await client.from("site_content").select("value").eq("key","spotlight").maybeSingle();spotCfg=(data&&data.value)||null;}catch(e){spotCfg=null;}
    renderSpot();
  }
  // ---- admin editor ----
  const spotLocal=iso=>{if(!iso)return "";const d=new Date(iso);const p=n=>String(n).padStart(2,"0");return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+"T"+p(d.getHours())+":"+p(d.getMinutes());};
  const spotIso=v=>v?new Date(v).toISOString():null;
  let spotAdminReady=false,spotFixtures=[];
  async function loadSpotAdmin(){
    const f=$("spotForm");if(!f||!state.isAdmin)return;
    if(!spotCfg)await loadSpot();
    const c=spotCfg||{},p=c.poster||{type:"matchup"};
    $("spotOn").checked=!!c.on;$("spotTag").value=c.tag||"";$("spotTitle").value=c.title||"";$("spotText").value=c.text||"";
    $("spotBtn").value=c.btn||"";$("spotUrl").value=c.url||"";$("spotUntil").value=spotLocal(c.until);
    $("spotPosterType").value=p.type||"matchup";$("spotKicker").value=p.kicker||"";$("spotComp").value=p.comp||"";
    $("spotA").value=p.a||"";$("spotB").value=p.b||"";$("spotAt").value=spotLocal(p.at);
    const showFs=()=>{$("spotMatchup").classList.toggle("hidden",$("spotPosterType").value!=="matchup");$("spotImage").classList.toggle("hidden",$("spotPosterType").value!=="image");};
    showFs();
    const {data:tours}=await client.from("tournament_tournaments").select("id,name,status,hidden_at").not("status","in","(archived,cancelled,draft)").is("hidden_at",null).order("created_at",{ascending:false});
    $("spotTour").innerHTML='<option value="">Choose tournament</option>'+(tours||[]).map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join("");
    const {data:posters}=await client.from("site_posters").select("id,title,image_path").eq("is_active",true).order("published_at",{ascending:false}).limit(30);
    $("spotPosterId").innerHTML='<option value="">Choose a posted announcement</option>'+(p.image_path&&!(posters||[]).some(x=>x.image_path===p.image_path)?'<option value="'+esc(p.image_path)+'" selected>Current spotlight poster</option>':'')+(posters||[]).map(x=>'<option value="'+esc(x.image_path)+'"'+(x.image_path===p.image_path?' selected':'')+'>'+esc(x.title||"Announcement")+'</option>').join("");
    if(spotAdminReady)return;spotAdminReady=true;
    $("spotPosterType").addEventListener("change",showFs);
    const preview=()=>{const pth=$("spotPosterId").value,box=$("spotPreview");if(!pth){box.classList.add("hidden");box.innerHTML="";return;}
      box.innerHTML='<img src="'+esc(client.storage.from("bpc-posters").getPublicUrl(pth).data.publicUrl)+'" alt="Poster preview">';box.classList.remove("hidden");};
    $("spotPosterId").addEventListener("change",preview);preview();
    $("spotFile").addEventListener("change",async()=>{
      const file=$("spotFile").files?.[0];if(!file)return;
      if(file.size>8*1024*1024){status("spotStatus","Image must be 8 MB or smaller.","error");return;}
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)){status("spotStatus","Please choose a JPG, PNG or WEBP image.","error");return;}
      status("spotStatus","Uploading poster…");
      try{
        const small=await shrinkImage(file,1200);
        const path="spotlight/"+Date.now()+"-"+(small.name||file.name||"poster").replace(/[^a-zA-Z0-9._-]/g,"_");
        const up=await withTimeout(client.storage.from("bpc-posters").upload(path,small,{contentType:small.type||file.type,upsert:false,cacheControl:"31536000"}),120000,"The upload");
        if(up.error)throw up.error;
        const sel=$("spotPosterId"),o=document.createElement("option");o.value=path;o.textContent="Uploaded: "+(file.name||"poster");sel.insertBefore(o,sel.options[1]||null);sel.value=path;
        $("spotPosterType").value="image";showFs();preview();$("spotFile").value="";
        status("spotStatus","Poster uploaded ("+Math.round((small.size||file.size)/1024)+" KB). Press Save spotlight to put it live.","success");
      }catch(err){status("spotStatus","Could not upload the poster: "+(err.message||"unknown error"),"error");}
    });
    $("spotTour").addEventListener("change",async()=>{
      const tid=$("spotTour").value,sel=$("spotFixture");sel.disabled=true;sel.innerHTML='<option value="">Loading…</option>';
      if(!tid){sel.innerHTML='<option value="">Choose fixture</option>';return;}
      const tour=(tours||[]).find(t=>t.id===tid);
      const [{data:ms},{data:ros},{data:parts}]=await Promise.all([
        client.from("tournament_matches").select("id,stage_id,round_number,match_number,participant_a_id,participant_b_id,status,deadline_at").eq("tournament_id",tid).not("participant_b_id","is",null).order("round_number",{ascending:false}).order("match_number"),
        client.rpc("tournament_rosters",{p_tournament_id:tid}),
        client.from("tournament_participants").select("id,external_name,user_id").eq("tournament_id",tid)]);
      const names={};(ros||[]).forEach(r=>{if(r.team_name)names[r.participant_id]=r.team_name;});
      const uids=(parts||[]).filter(x=>x.user_id&&!names[x.id]).map(x=>x.user_id);
      if(uids.length){const {data:pl}=await client.from("players").select("user_id,display_name").in("user_id",uids);const byU={};(pl||[]).forEach(x=>byU[x.user_id]=x.display_name);(parts||[]).forEach(x=>{if(!names[x.id])names[x.id]=x.external_name||byU[x.user_id]||"TBD";});}
      (parts||[]).forEach(x=>{if(!names[x.id])names[x.id]=x.external_name||"TBD";});
      const open=(ms||[]).filter(m=>!["approved","completed","cancelled"].includes(m.status));
      const list=(open.length?open:(ms||[])).slice(0,30);
      const labels=await Promise.all(list.map(m=>client.rpc("tn_round_label",{p_match_id:m.id}).then(r=>r.data||("Round "+m.round_number),()=>"Round "+m.round_number)));
      spotFixtures=list.map((m,i)=>({id:m.id,round:labels[i],a:names[m.participant_a_id]||"TBD",b:names[m.participant_b_id]||"TBD",at:m.deadline_at,comp:tour?tour.name:""}));
      sel.innerHTML='<option value="">Choose fixture</option>'+spotFixtures.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.round+": "+x.a+" v "+x.b)+'</option>').join("");
      sel.disabled=false;
    });
    $("spotFixture").addEventListener("change",()=>{
      const x=spotFixtures.find(y=>y.id===$("spotFixture").value);if(!x)return;
      $("spotA").value=x.a;$("spotB").value=x.b;$("spotComp").value=x.comp;$("spotKicker").value=String(x.round).replace(/^Round /,"Round ").toUpperCase();
      if(x.at)$("spotAt").value=spotLocal(x.at);
    });
    const save=async on=>{
      const v={on,v:Date.now(),tag:$("spotTag").value.trim(),title:$("spotTitle").value.trim(),text:$("spotText").value.trim(),btn:$("spotBtn").value.trim(),url:$("spotUrl").value.trim(),until:spotIso($("spotUntil").value),
        poster:{type:$("spotPosterType").value,kicker:$("spotKicker").value.trim(),comp:$("spotComp").value.trim(),a:$("spotA").value.trim(),b:$("spotB").value.trim(),at:spotIso($("spotAt").value),image_path:$("spotPosterId").value||null}};
      if(v.url&&!/^https?:\/\//i.test(v.url)){status("spotStatus","The button link must start with https://","error");return;}
      if(on&&!v.title){status("spotStatus","Add a headline first.","error");return;}
      const {error}=await client.from("site_content").upsert({key:"spotlight",value:v,updated_at:new Date().toISOString(),updated_by:state.session.user.id});
      if(error){status("spotStatus","Could not save: "+error.message,"error");return;}
      spotCfg=v;$("spotOn").checked=on;renderSpot();
      status("spotStatus",on?"Saved. It's live at the top of Home.":"Turned off. Your text is kept for next time.","success");toast(on?"Spotlight is live.":"Spotlight turned off.");
    };
    $("spotForm").addEventListener("submit",e=>{e.preventDefault();save($("spotOn").checked);});
    $("spotOff").addEventListener("click",()=>save(false));
  }
  function renderPosterSlide(){
    const section=$("uclPosterSection");
    if(!posterSlides.length){section.classList.add("hidden");return;}
    if(posterIndex>=posterSlides.length)posterIndex=0;
    if(posterIndex<0)posterIndex=posterSlides.length-1;
    const p=posterSlides[posterIndex];
    $("posterTitle").textContent=p.title||"Club Announcement";
    $("posterImage").src=client.storage.from("bpc-posters").getPublicUrl(p.image_path).data.publicUrl;
    $("posterImage").alt=p.title||"Club announcement";
    $("posterCaption").textContent=posterSlides.length>1?(posterIndex+1)+" of "+posterSlides.length:"";
    // optional link: "#/auction/<id>" opens that Bid Cup's sign-up page, a web address opens in a new tab
    const lk=p.link_url||"",am=lk.match(/^#\/auction\/([0-9a-f-]{36})$/i),img=$("posterImage");
    img.removeAttribute("data-auction");img.classList.toggle("poster-link",!!lk);img.onclick=null;img.removeAttribute("role");img.removeAttribute("tabindex");
    let cta=$("posterCta");if(!cta){cta=document.createElement("div");cta.id="posterCta";cta.className="poster-cta";img.after(cta);}
    if(am){img.dataset.auction=am[1];img.setAttribute("role","link");img.tabIndex=0;cta.innerHTML='<button type="button" class="primary" data-auction="'+esc(am[1])+'">Sign up for the Bid Cup</button>';}
    else if(/^https?:\/\//.test(lk)){img.setAttribute("role","link");img.tabIndex=0;img.onclick=()=>window.open(lk,"_blank","noopener");cta.innerHTML='<a class="primary" href="'+esc(lk)+'" target="_blank" rel="noopener">Open</a>';}
    else cta.innerHTML="";
    const controls=$("posterControls");
    controls.classList.toggle("hidden",posterSlides.length<2);
    const indicators=$("posterIndicators");
    indicators.innerHTML=posterSlides.map((slide,i)=>'<button type="button" class="poster-indicator'+(i===posterIndex?' active':'')+'" aria-label="Show announcement '+(i+1)+'" aria-current="'+(i===posterIndex?'true':'false')+'" data-poster-index="'+i+'"></button>').join("");
    indicators.querySelectorAll("[data-poster-index]").forEach(button=>button.addEventListener("click",()=>{posterIndex=Number(button.dataset.posterIndex);renderPosterSlide();restartPosterTimer();}));
    section.classList.remove("hidden");
  }
  function restartPosterTimer(){
    if(posterTimer){clearInterval(posterTimer);posterTimer=null;}
    if(posterSlides.length>1)posterTimer=setInterval(()=>{posterIndex=(posterIndex+1)%posterSlides.length;renderPosterSlide();},6000);
  }
  async function loadPublicPoster(){
    if(!client)return;
    const section=$("uclPosterSection");
    const {data,error}=await client.from("site_posters").select("id,title,image_path,published_at,expires_at,link_url").eq("is_active",true).neq("title","BPC Home Banner").lte("published_at",new Date().toISOString()).gt("expires_at",new Date().toISOString()).order("published_at",{ascending:false}).limit(30);
    if(error||!data||!data.length){
      posterSlides=[];if(posterTimer){clearInterval(posterTimer);posterTimer=null;}
      section.classList.add("hidden");return;
    }
    posterSlides=data;
    posterIndex=0;
    renderPosterSlide();
    restartPosterTimer();
  }
  $("posterPrev").addEventListener("click",()=>{posterIndex=(posterIndex-1+posterSlides.length)%posterSlides.length;renderPosterSlide();restartPosterTimer();});
  $("posterNext").addEventListener("click",()=>{posterIndex=(posterIndex+1)%posterSlides.length;renderPosterSlide();restartPosterTimer();});



  // ================= Highlight clips banner =================
  const CLIP_KIND={goal:"Goal",pass:"Pass",save:"Save",skill:"Skill"};
  const clipUrl=p=>client.storage.from("bpc-clips").getPublicUrl(p).data.publicUrl;
  const cl={list:[],i:0,muted:true,paused:false,obs:null,sig:""};
  function clipsPause(){const v=document.querySelector("#homeClips video");if(v)v.pause();}
  async function loadHomeClips(){
    const box=$("homeClips");if(!box||!client)return;
    const {data,error}=await client.from("site_clips").select("id,title,player_name,kind,video_path,created_at").eq("is_active",true).order("created_at",{ascending:false}).limit(12);
    if(error||!data||!data.length){cl.list=[];cl.sig="";box.classList.add("hidden");box.innerHTML="";return;}
    const sig=data.map(x=>x.id).join();
    if(sig===cl.sig&&box.innerHTML){box.classList.remove("hidden");clipPlay();return;}
    cl.list=data;cl.sig=sig;cl.i=0;
    const still=window.matchMedia&&window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    cl.paused=true;cl.started=false; // saves bandwidth: the video only downloads after a tap
    box.innerHTML='<div class="clips-stage"><video class="clips-video" playsinline muted preload="none" aria-describedby="clipCap"></video><button type="button" class="clips-start" aria-label="Play highlights"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg><span>Tap to watch</span></button>'
      +'<div class="clips-bars" aria-hidden="true">'+data.map(()=>'<span><i></i></span>').join("")+'</div>'
      +'<div class="clips-top"><span class="clips-tag">Highlights</span><span class="clips-count" aria-live="polite"></span></div>'
      +'<div class="clips-ctrl">'
        +(data.length>1?'<button type="button" class="clips-btn" data-clip="prev" aria-label="Previous clip"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>':'')
        +'<button type="button" class="clips-btn" data-clip="play" aria-label="Pause"><svg viewBox="0 0 24 24" class="ic-pause"><path d="M8 5v14M16 5v14"/></svg><svg viewBox="0 0 24 24" class="ic-play"><path d="M7 4l13 8-13 8z"/></svg></button>'
        +'<button type="button" class="clips-btn" data-clip="sound" aria-label="Turn sound on"><svg viewBox="0 0 24 24" class="ic-mute"><path d="M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6"/></svg><svg viewBox="0 0 24 24" class="ic-sound"><path d="M4 9h4l5-4v14l-5-4H4zM17 8a5 5 0 0 1 0 8M19.5 5.5a8.5 8.5 0 0 1 0 13"/></svg></button>'
        +(data.length>1?'<button type="button" class="clips-btn" data-clip="next" aria-label="Next clip"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>':'')
      +'</div></div>'
      +'<div class="clips-cap" id="clipCap"><span class="clips-kind"></span><b class="clips-title"></b><small class="clips-player"></small></div>';
    box.classList.remove("hidden");
    const v=box.querySelector("video");
    box.querySelector(".clips-start").addEventListener("click",()=>{cl.started=true;cl.paused=false;box.classList.add("started");clipShow();});
    v.addEventListener("ended",()=>{if(cl.list.length>1){cl.i=(cl.i+1)%cl.list.length;clipShow();}else{v.currentTime=0;clipPlay();}});
    v.addEventListener("timeupdate",()=>{const b=box.querySelectorAll(".clips-bars i")[cl.i];if(b&&v.duration)b.style.width=(v.currentTime/v.duration*100)+"%";});
    v.addEventListener("click",()=>{if(!cl.started){cl.started=true;box.classList.add("started");}cl.paused=!cl.paused;cl.paused?v.pause():clipPlay();clipSync();});
    box.querySelectorAll("[data-clip]").forEach(b=>b.addEventListener("click",()=>{
      const k=b.dataset.clip;
      if(!cl.started){cl.started=true;box.classList.add("started");}
      if(k==="next"){cl.i=(cl.i+1)%cl.list.length;cl.paused=false;clipShow();}
      else if(k==="prev"){cl.i=(cl.i-1+cl.list.length)%cl.list.length;cl.paused=false;clipShow();}
      else if(k==="play"){cl.paused=!cl.paused;cl.paused?v.pause():clipPlay();clipSync();}
      else if(k==="sound"){cl.muted=!cl.muted;v.muted=cl.muted;if(!cl.muted&&cl.paused){cl.paused=false;clipPlay();}clipSync();}
    }));
    box.onkeydown=e=>{if(e.key==="ArrowRight"&&cl.list.length>1){cl.i=(cl.i+1)%cl.list.length;clipShow();}if(e.key==="ArrowLeft"&&cl.list.length>1){cl.i=(cl.i-1+cl.list.length)%cl.list.length;clipShow();}};
    if(cl.obs)cl.obs.disconnect();
    if("IntersectionObserver" in window){cl.obs=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting){if(cl.started)clipPlay();}else v.pause();}),{threshold:.35});cl.obs.observe(box);}
    clipShow();
  }
  function clipShow(){
    const box=$("homeClips"),c=cl.list[cl.i];if(!box||!c)return;
    const v=box.querySelector("video");
    if(cl.started){v.preload="auto";v.src=clipUrl(c.video_path);}v.muted=cl.muted;
    box.querySelector(".clips-kind").textContent=CLIP_KIND[c.kind]||"Clip";
    box.querySelector(".clips-kind").dataset.kind=c.kind;
    box.querySelector(".clips-title").textContent=c.title;
    box.querySelector(".clips-player").textContent=c.player_name||"";
    box.querySelector(".clips-count").textContent=cl.list.length>1?(cl.i+1)+" of "+cl.list.length:"";
    box.querySelectorAll(".clips-bars span").forEach((sp,k)=>{sp.classList.toggle("done",k<cl.i);const i=sp.querySelector("i");i.style.width=k<cl.i?"100%":"0%";});
    const cap=box.querySelector(".clips-cap");cap.classList.remove("in");void cap.offsetWidth;cap.classList.add("in");
    clipPlay();clipSync();
  }
  function clipPlay(){
    const box=$("homeClips"),v=box&&box.querySelector("video");if(!v||cl.paused||!cl.started)return;
    const hv=$("view-home");if(!hv||hv.classList.contains("hidden")||document.hidden)return;
    const p=v.play();if(p&&p.catch)p.catch(()=>{cl.paused=true;clipSync();});
  }
  function clipSync(){
    const box=$("homeClips");if(!box)return;
    box.classList.toggle("is-paused",cl.paused);box.classList.toggle("is-muted",cl.muted);
    const pb=box.querySelector('[data-clip="play"]');if(pb)pb.setAttribute("aria-label",cl.paused?"Play":"Pause");
    const sb=box.querySelector('[data-clip="sound"]');if(sb)sb.setAttribute("aria-label",cl.muted?"Turn sound on":"Turn sound off");
  }
  document.addEventListener("visibilitychange",()=>{if(document.hidden)clipsPause();else clipPlay();});

  // Rejects if a step takes too long, so an upload can never sit on "Uploading…" forever.
  function withTimeout(promise,ms,what){
    let t;
    return Promise.race([promise,new Promise((_,rej)=>{t=setTimeout(()=>rej(new Error((what||"This step")+" took too long. Check your connection and try again.")),ms);})]).finally(()=>clearTimeout(t));
  }
  // Shrinks an image before upload (max 1600px, WebP or JPEG). GIFs and already-small files are left alone.
  async function shrinkImage(file,maxSide,keepAlpha){
    maxSide=maxSide||1600;
    if(!file||file.type==="image/gif"||file.type==="image/svg+xml")return file;
    try{
      const url=URL.createObjectURL(file);
      const img=await withTimeout(new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=url;}),20000,"image load");
      URL.revokeObjectURL(url);
      const k=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
      if(k===1&&file.size<350*1024)return file;
      const cv=document.createElement("canvas");cv.width=Math.round(img.naturalWidth*k);cv.height=Math.round(img.naturalHeight*k);
      cv.getContext("2d").drawImage(img,0,0,cv.width,cv.height);
      const tryType=t=>withTimeout(new Promise(r=>cv.toBlob(b=>r(b&&b.type===t?b:null),t,.84)),20000,"image encode").catch(()=>null);
      const b=(await tryType("image/webp"))||(keepAlpha?null:await tryType("image/jpeg"));
      if(!b||b.size>=file.size)return file;
      const ext=b.type==="image/webp"?".webp":".jpg";
      return new File([b],file.name.replace(/\.[a-z0-9]+$/i,"")+ext,{type:b.type});
    }catch(e){return file;}
  }
  async function loadClipAdmin(){
    const box=$("clipAdminList");if(!box||!client||!state.isAdmin)return;
    const {data,error}=await client.from("site_clips").select("id,title,player_name,kind,video_path,is_active,created_at").order("created_at",{ascending:false}).limit(40);
    if(error){status("clipAdminStatus",error.message,"error");return;}
    if(!data||!data.length){box.innerHTML='<div class="panel soft">No clips uploaded yet.</div>';return;}
    box.innerHTML=data.map(c=>'<article class="poster-admin-item clip-admin-item"><video src="'+esc(clipUrl(c.video_path))+'" preload="none" controls muted playsinline aria-label="Preview of '+esc(c.title)+'"></video><div><b>'+esc(c.title)+'</b><p class="small">'+esc(CLIP_KIND[c.kind]||c.kind)+(c.player_name?' · '+esc(c.player_name):'')+' · '+(c.is_active?'Showing on Home':'Hidden')+' · '+new Date(c.created_at).toLocaleDateString()+'</p></div>'
      +'<div class="clip-admin-act"><button type="button" class="secondary" data-clip-toggle="'+esc(c.id)+'" data-on="'+(c.is_active?1:0)+'">'+(c.is_active?'Hide':'Show')+'</button><button type="button" class="reject-btn" data-clip-del="'+esc(c.id)+'" data-path="'+esc(c.video_path)+'">Delete</button></div></article>').join("");
    box.querySelectorAll("[data-clip-toggle]").forEach(b=>b.addEventListener("click",async()=>{
      b.disabled=true;
      const {error}=await client.from("site_clips").update({is_active:b.dataset.on!=="1"}).eq("id",b.dataset.clipToggle);
      if(error){b.disabled=false;status("clipAdminStatus",error.message,"error");return;}
      status("clipAdminStatus",b.dataset.on==="1"?"Clip hidden from the Home page.":"Clip is showing on the Home page.","success");
      loadClipAdmin();cl.sig="";loadHomeClips();
    }));
    box.querySelectorAll("[data-clip-del]").forEach(b=>b.addEventListener("click",async()=>{
      if(!confirm("Delete this clip for good? The video file is removed too."))return;
      b.disabled=true;
      const {error}=await client.from("site_clips").delete().eq("id",b.dataset.clipDel);
      if(error){b.disabled=false;status("clipAdminStatus",error.message,"error");return;}
      await client.storage.from("bpc-clips").remove([b.dataset.path]);
      status("clipAdminStatus","Clip deleted.","success");
      loadClipAdmin();cl.sig="";loadHomeClips();
    }));
  }
  function clipDuration(file){return new Promise(res=>{const v=document.createElement("video");v.preload="metadata";const u=URL.createObjectURL(file);const done=d=>{URL.revokeObjectURL(u);res(d);};v.onloadedmetadata=()=>done(v.duration);v.onerror=()=>done(null);setTimeout(()=>done(null),8000);v.src=u;});}
  if($("clipForm"))$("clipForm").addEventListener("submit",async e=>{
    e.preventDefault();
    if(!state.isAdmin||!state.session)return;
    const file=$("clipFile").files?.[0],title=$("clipTitle").value.trim();
    if(!title){status("clipAdminStatus","Give the clip a title.","error");return;}
    if(!file){status("clipAdminStatus","Choose a video first.","error");return;}
    if(!["video/mp4","video/webm","video/quicktime"].includes(file.type)){status("clipAdminStatus","Please choose an MP4, WEBM or MOV video.","error");return;}
    if(file.size>8*1024*1024){status("clipAdminStatus","The video must be 8 MB or smaller to keep the site within its bandwidth limit. Export it as MP4 at 720p (most phones and editors have this option), or trim it.","error");return;}
    const dur=await clipDuration(file);
    if(dur&&dur>61){status("clipAdminStatus","The video must be 60 seconds or shorter. This one is "+Math.round(dur)+" seconds.","error");return;}
    const btn=$("publishClipBtn");btn.disabled=true;status("clipAdminStatus","Uploading clip…");
    const ext=(file.name.split(".").pop()||"mp4").toLowerCase().replace(/[^a-z0-9]/g,"");
    const path="clips/"+Date.now()+"-"+Math.random().toString(36).slice(2,8)+"."+ext;
    try{
      const up=await client.storage.from("bpc-clips").upload(path,file,{contentType:file.type,upsert:false,cacheControl:"31536000"});
      if(up.error)throw up.error;
      const {error}=await client.from("site_clips").insert({title,player_name:$("clipPlayer").value.trim()||null,kind:$("clipKind").value,video_path:path,created_by:state.session.user.id});
      if(error){await client.storage.from("bpc-clips").remove([path]);throw error;}
      $("clipForm").reset();
      status("clipAdminStatus","Clip uploaded. It now plays first in the Home page banner.","success");
      loadClipAdmin();cl.sig="";loadHomeClips();
    }catch(err){status("clipAdminStatus",err.message||"Could not upload the clip.","error");}
    finally{btn.disabled=false;}
  });

  async function loadPosterAdmin(){
    if(!client||!state.isAdmin)return;
    const box=$("posterAdminList");
    const {data,error}=await client.from("site_posters").select("id,title,image_path,published_at,expires_at,is_active").order("created_at",{ascending:false}).limit(20);
    if(error){status("posterAdminStatus",error.message,"error");return;}
    if(!data?.length){box.innerHTML='<div class="panel soft">No posters published yet.</div>';return;}
    box.innerHTML=data.map(p=>'<article class="poster-admin-item"><div><b>'+esc(p.title)+'</b><p class="small">'+(p.is_active?"Active":"Removed")+' · Expires '+new Date(p.expires_at).toLocaleString()+'</p></div>'+(p.is_active?'<button class="reject-btn" data-remove-poster="'+esc(p.id)+'">Remove now</button>':'<span class="pill">Inactive</span>')+'</article>').join("");
    box.querySelectorAll("[data-remove-poster]").forEach(b=>b.addEventListener("click",()=>deactivatePoster(b.dataset.removePoster)));
  }

  async function deactivatePoster(id){
    if(!state.isAdmin)return;
    const {error}=await client.from("site_posters").update({is_active:false}).eq("id",id);
    if(error){status("posterAdminStatus",error.message,"error");return;}
    status("posterAdminStatus","Poster removed from the website.","success");
    await loadPosterAdmin();await loadPublicPoster();
  }

  $("posterForm").addEventListener("submit",async e=>{
    e.preventDefault();
    if(!state.isAdmin||!state.session)return;
    const file=$("posterFile").files?.[0];
    const title=$("posterUploadTitle").value.trim()||"Club announcement";
    if(!file){status("posterAdminStatus","Choose an image first.","error");return;}
    if(file.size>8*1024*1024){status("posterAdminStatus","Image must be 8 MB or smaller.","error");return;}
    if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type)){status("posterAdminStatus","Please choose a JPG, PNG, WEBP, or GIF image.","error");return;}
    const btn=$("publishPosterBtn");btn.disabled=true;status("posterAdminStatus","Uploading image…");
    try{
      const small=await shrinkImage(file,1600);
      const path="posters/"+Date.now()+"-"+(small.name||file.name||"poster").replace(/[^a-zA-Z0-9._-]/g,"_");
      const up=await withTimeout(client.storage.from("bpc-posters").upload(path,small,{contentType:small.type||file.type,upsert:false,cacheControl:"31536000"}),120000,"The upload");
      if(up.error)throw up.error;
      const {error:insertError}=await client.from("site_posters").insert({title,image_path:path,is_active:true,created_by:state.session.user.id,expires_at:"9999-12-31T23:59:59.000Z"});
      if(insertError)throw insertError;
      $("posterFile").value="";status("posterAdminStatus","Poster uploaded and published. It will remain visible until you remove it.","success");
      await loadPosterAdmin();await loadPublicPoster();
    }catch(err){console.error("Poster upload failed:",err);status("posterAdminStatus","Could not post the announcement: "+(err.message||"unknown error"),"error");}
    finally{btn.disabled=false;}
  });

  function setAuthUI(){
    setTimeout(()=>{if(typeof loadBell==="function")loadBell();},0);
    setTimeout(()=>{if(state.player)checkMyBadges();},2500);
    setTimeout(()=>{if(typeof updateTabbar==="function")updateTabbar();const hv=$("view-home");if(hv&&!hv.classList.contains("hidden")&&typeof loadHomeMatchday==="function")loadHomeMatchday();},0);
    if(state.recoveryMode){
      $("accountNav").textContent="Reset password";
      document.querySelectorAll(".auth-only,.admin-only").forEach(x=>x.classList.add("hidden"));
      $("historySignIn").classList.remove("hidden");
      $("historyContent").classList.add("hidden");
      $("authTitle").textContent="Choose a new password";
      $("authForm").innerHTML='<label>New password<input id="newRecoveryPassword" type="password" minlength="8" autocomplete="new-password" required placeholder="At least 8 characters"></label><label>Confirm new password<input id="confirmRecoveryPassword" type="password" minlength="8" autocomplete="new-password" required placeholder="Enter the password again"></label><button id="saveRecoveryPassword" class="primary" type="submit">Save new password</button><div id="recoveryMessage" class="status"></div>';
      $("authForm").onsubmit=async e=>{
        e.preventDefault();
        const password=$("newRecoveryPassword").value;
        if(password.length<8){status("recoveryMessage","Password must be at least 8 characters.","error");return;}
        if(password!==$("confirmRecoveryPassword").value){status("recoveryMessage","The passwords do not match.","error");return;}
        const btn=$("saveRecoveryPassword");btn.disabled=true;
        try{
          const {error}=await client.auth.updateUser({password});
          if(error)throw error;
          state.recoveryMode=false;
          history.replaceState(null,"",location.pathname+location.search);
          setAuthUI();
          toast("Password updated successfully.");
        }catch(err){status("recoveryMessage",err.message||"Could not update the password. Open the recovery email link again.","error");}
        finally{if($("saveRecoveryPassword"))$("saveRecoveryPassword").disabled=false;}
      };
      showView("account");
      return;
    }
    const signed=!!state.session;
    $("accountNav").textContent=signed?"Me":"Sign in";
    document.querySelectorAll(".auth-only").forEach(x=>x.classList.toggle("hidden",!signed));
    document.querySelectorAll(".admin-only").forEach(x=>x.classList.toggle("hidden",!state.isAdmin));
    $("fundsNav").classList.toggle("hidden",!state.canAccessFunds);
    $("historySignIn").classList.toggle("hidden",signed);
    $("historyContent").classList.toggle("hidden",!signed);
    if(signed){
      $("authTitle").textContent="You're signed in";
      $("authForm").innerHTML='<h3>Signed in as '+esc(state.profile?.display_name||state.session.user.email)+'</h3><p>Use the navigation to submit a match, view your history or open your dashboard.</p><button type="button" class="primary" id="openProfile">Open my dashboard</button><button type="button" class="secondary" id="signOutBtn" style="margin-left:8px">Sign out</button>';
      $("openProfile").onclick=()=>showView("profile");
      $("signOutBtn").onclick=signOut;
    } else {
      $("authTitle").textContent=state.signup?"Create your member account":"Welcome back";
      $("authForm").innerHTML=authFormMarkup();
      wireAuthForm();
    }
  }
  function authFormMarkup(){return '<label id="displayNameLabel" '+(state.signup?'':'class="hidden"')+'>Display name<input id="displayName" autocomplete="name" placeholder="Your player name" '+(state.signup?'required':'')+'></label><label>Email address<input id="email" type="email" autocomplete="email" required placeholder="you@example.com"></label><label>Password<input id="password" type="password" autocomplete="'+(state.signup?'new-password':'current-password')+'" minlength="8" required placeholder="At least 8 characters"></label><button id="authSubmit" class="primary" type="submit">'+(state.signup?'Create account':'Sign in')+'</button>'+(state.signup?'':'<button id="forgotPw" class="text-button" type="button">Forgot password?</button>')+'<button id="toggleAuth" class="text-button" type="button">'+(state.signup?'Already have an account? Sign in':'Need an account? Create one')+'</button><div id="authMessage" class="status"></div>';}
  function wireAuthForm(){
    $("authForm").onsubmit=async e=>{
      e.preventDefault();if(!client)return;
      const email=$("email").value.trim(),password=$("password").value;
      const btn=$("authSubmit");btn.disabled=true;
      try{
        let result;
        if(state.signup){
          const name=$("displayName").value.trim();if(!name)throw new Error("Please enter your player name.");
          result=await client.auth.signUp({email,password,options:{data:{display_name:name}}});
          if(result.error)throw result.error;
          status("authMessage","Account created. If email confirmation is enabled, check your inbox to confirm before signing in.","success");
          state.signup=false;
          if(result.data.session){state.session=result.data.session;await loadIdentity();setAuthUI();if(state.session){toast("Account created.");showView("profile");}else showView("account");}
        }else{
          result=await client.auth.signInWithPassword({email,password});
          if(result.error)throw result.error;
          state.session=result.data.session;await loadIdentity();setAuthUI();if(state.session){toast("Welcome back.");showView("profile");}else showView("account");
        }
      }catch(err){status("authMessage",err.message||String(err),"error");}
      finally{if($("authSubmit"))$("authSubmit").disabled=false;}
    };
    $("toggleAuth").onclick=()=>{state.signup=!state.signup;setAuthUI();};
    const fp=$("forgotPw");
    if(fp)fp.onclick=async()=>{
      // Sends Supabase's reset link; the link opens this site in "Reset password" mode (handled above).
      const email=$("email").value.trim();
      if(!email||!$("email").checkValidity()){status("authMessage","Type your account email above, then tap Forgot password? again.","error");$("email").focus();return;}
      const wait=Number(localStorage.getItem("bpc_pw_reset_at")||0)+60000-Date.now();
      if(wait>0){status("authMessage","A reset link was just sent. Please wait "+Math.ceil(wait/1000)+" s before asking again.","error");return;}
      fp.disabled=true;
      try{
        const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname.replace(/index\.html$/,"")});
        if(error)throw error;
        localStorage.setItem("bpc_pw_reset_at",String(Date.now()));
        status("authMessage","If an account uses "+email+", a password reset link is on its way. Check your inbox and spam folder, open the link on this device, then choose a new password.","success");
      }catch(err){
        const m=String(err.message||err);
        status("authMessage",/rate|limit|too many|429/i.test(m)?"Too many reset emails were sent recently. Please try again in an hour, or ask an admin to send you a reset link.":"Could not send the reset email: "+m,"error");
      }finally{fp.disabled=false;}
    };
  }
  $("dbPhotoPick").addEventListener("click",()=>$("dbPhotoFile").click());
  $("dbAvatar").addEventListener("click",()=>$("dbPhotoFile").click());
  $("dbPhotoFile").addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";changePhoto(f);});
  $("dbPhotoRemove").addEventListener("click",removePhoto);
  $("dbSignOut").addEventListener("click",()=>signOut());
  async function signOut(){await client.auth.signOut();state.session=null;state.profile=null;state.player=null;state.isAdmin=false;state.tnAdmin=false;state.isTnManager=false;setAuthUI();toast("Signed out.");showView("home");}
  async function loadIdentity(){
    if(!client||!state.session)return;
    try{const {data}=await client.rpc("view_as_status");state.vaOwner=!!(data&&data.owner);state.viewAs=data&&data.active?data:null;}catch(e){state.vaOwner=false;state.viewAs=null;}
    vaRender();
    const uid=myUid();
    const [pr,pl]=await Promise.all([
      client.from("profiles").select("*").eq("id",uid).maybeSingle(),
      client.from("players").select("*").eq("user_id",uid).maybeSingle()
    ]);
    state.profile=pr.data||{display_name:state.session.user.email,role:"player"};
    state.player=pl.data||null;state.isAdmin=state.profile.role==="admin";
    if(state.player&&state.player.removed_at&&!state.isAdmin){
      await client.auth.signOut();state.session=null;state.profile=null;state.player=null;state.isAdmin=false;state.tnAdmin=false;state.isTnManager=false;
      toast("This account has been removed by an admin.");return;
    }
    state.isTnManager=false;
    if(!state.isAdmin){const mg=await client.from("tournament_managers").select("user_id").eq("user_id",uid).maybeSingle();state.isTnManager=!mg.error&&!!mg.data;}
    state.tnAdmin=state.isAdmin||state.isTnManager;
    if(state.player&&!state.player.active)toast("Your player profile is inactive. Contact an admin.");
  }
  
async function loadMembers() {
  if (!client) return;

  const [membersResult, playersResult, academyResult] = await Promise.all([
    client
      .from("cobeg_members")
      .select("id,name,active")
      .eq("active", true)
      .order("name"),

    client
      .from("active_player_directory")
      .select("id,display_name")
      .order("display_name"),
    client.from("academy_list").select("player_id")
  ]);

  if (membersResult.error) {
    console.error("Could not load COBEG XI members:", membersResult.error);
    toast("Could not load COBEG XI members.");
    return;
  }

  state.members = membersResult.data || [];
  if(typeof applyTheme==="function")setTimeout(applyTheme,0);

  if (playersResult.error) {
    console.error("Could not load registered players:", playersResult.error);
    toast("Could not load registered player suggestions.");
    return;
  }

  state.registeredPlayers = playersResult.data || [];

  // Populate the COBEG XI dropdown.
  const cobegSelect = $("cobegOpponent");
  cobegSelect.innerHTML =
    '<option value="">Choose COBEG XI member</option>';

  state.members.forEach(member => {
    const option = document.createElement("option");
    option.value = member.id;
    option.textContent = member.name;
    cobegSelect.appendChild(option);
  });

  // Compare first names without regard to case or extra spaces.
  function normalizeFirstName(name) {
    return (name || "")
      .trim()
      .split(/\s+/)[0]
      .toLowerCase();
  }

  const cobegFirstNames = new Set(
    state.members.map(member => normalizeFirstName(member.name))
  );

  // Academy list players get their own dropdown; Other = everyone who is neither COBEG XI nor Academy.
  const nk = n => String(n || "").trim().toLowerCase().replace(/\s+/g, " ");
  const cobegKeys = new Set(state.members.map(m => nk(m.name)));
  const academyIds = new Set(((academyResult && academyResult.data) || []).map(r => r.player_id));
  state.academyIds = academyIds;
  const academyPlayers = state.registeredPlayers.filter(p => academyIds.has(p.id) && !cobegKeys.has(nk(p.display_name)));
  const acSel = $("academyOpponent");
  if (acSel) {
    const prev = acSel.value;
    acSel.innerHTML = '<option value="">Choose Academy player</option>' + academyPlayers.map(p => '<option value="' + esc(p.display_name) + '">' + esc(p.display_name) + '</option>').join("");
    if (prev && academyPlayers.some(p => p.display_name === prev)) acSel.value = prev;
  }
  // Exclude registered players whose first name matches a COBEG XI member, and Academy players.
  const otherPlayers = state.registeredPlayers.filter(player =>
    !cobegFirstNames.has(normalizeFirstName(player.display_name)) && !cobegKeys.has(nk(player.display_name)) && !academyIds.has(player.id)
  );

  // Populate the Other opponent dropdown.
  const otherSelect = $("otherOpponent");

  if (otherSelect) {
    const previousValue = otherSelect.value;

    otherSelect.innerHTML =
      '<option value="">Choose registered player</option>';

    otherPlayers.forEach(player => {
      const option = document.createElement("option");
      option.value = player.display_name;
      option.textContent = player.display_name;
      otherSelect.appendChild(option);
    });

    if (
      previousValue &&
      otherPlayers.some(player => player.display_name === previousValue)
    ) {
      otherSelect.value = previousValue;
    }
  }
}
    
  $("opponentType").addEventListener("change",()=>{
 const t=$("opponentType").value;
 $("cobegOpponentLabel").classList.toggle("hidden",t!=="cobeg");
 $("academyOpponentLabel").classList.toggle("hidden",t!=="academy");
 $("otherOpponentLabel").classList.toggle("hidden",t!=="other");
 $("cobegOpponent").required=t==="cobeg";
 $("academyOpponent").required=t==="academy";
 $("otherOpponent").required=t==="other";
});
  $("opponentType").dispatchEvent(new Event("change"));
  // Search box: finds a player in either list and fills in the opponent type and player for you.
  (function oppSearch(){
    const inp=$("oppSearch"),list=$("oppSearchList");if(!inp||!list)return;
    const norm=t=>String(t||"").toLowerCase().replace(/\s+/g," ").trim();
    let hits=[],active=-1;
    const pool=()=>[["cobeg","cobegOpponent","COBEG XI"],["academy","academyOpponent","Academy"],["other","otherOpponent","Other"]].flatMap(([type,id,tag])=>[...$(id).options].filter(o=>o.value).map(o=>({type,id,tag,value:o.value,name:o.textContent.trim()})));
    const close=()=>{list.classList.add("hidden");inp.setAttribute("aria-expanded","false");active=-1;};
    function show(){
      const q=norm(inp.value);if(!q){close();return;}
      const seen=new Set();
      hits=pool().filter(p=>norm(p.name).includes(q)&&!seen.has(p.type+p.value)&&seen.add(p.type+p.value))
        .sort((a,b)=>(norm(a.name).startsWith(q)?0:1)-(norm(b.name).startsWith(q)?0:1)||a.name.localeCompare(b.name)).slice(0,8);
      list.innerHTML=hits.length?hits.map((p,i)=>'<button type="button" role="option" class="opp-hit'+(i===active?' on':'')+'" data-i="'+i+'"><span>'+esc(p.name)+'</span><em class="t-'+p.type+'">'+p.tag+'</em></button>').join(""):'<div class="opp-none">No player found</div>';
      list.classList.remove("hidden");inp.setAttribute("aria-expanded","true");
    }
    function pick(p){
      $("opponentType").value=p.type;$("opponentType").dispatchEvent(new Event("change",{bubbles:true}));
      const sel=$(p.id);sel.value=p.value;sel.dispatchEvent(new Event("change",{bubbles:true}));
      inp.value=p.name;close();
    }
    inp.addEventListener("input",()=>{active=-1;show();});
    inp.addEventListener("focus",()=>{if(inp.value)show();});
    inp.addEventListener("keydown",e=>{
      if(list.classList.contains("hidden"))return;
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();active=(active+(e.key==="ArrowDown"?1:-1)+hits.length)%Math.max(1,hits.length);show();}
      else if(e.key==="Enter"){e.preventDefault();const p=hits[active>=0?active:0];if(p)pick(p);}
      else if(e.key==="Escape")close();
    });
    list.addEventListener("pointerdown",e=>e.preventDefault()); // keep focus so the tap registers
    list.addEventListener("click",e=>{const b=e.target.closest(".opp-hit");if(b)pick(hits[+b.dataset.i]);});
    inp.addEventListener("blur",()=>setTimeout(close,120));
    // choosing by hand in the boxes clears a stale search text
    ["opponentType","cobegOpponent","academyOpponent","otherOpponent"].forEach(id=>$(id).addEventListener("change",e=>{if(e.isTrusted)inp.value="";}));
    $("matchForm").addEventListener("reset",close);
  })();
  
$("matchForm").addEventListener("submit", async e => {
  e.preventDefault();

  if (!client || !state.session) {
    toast("Please sign in first.");
    showView("account");
    return;
  }

  if (!state.player || !state.player.active) {
    status(
      "matchMessage",
      "Your player profile is not active. Contact an admin.",
      "error"
    );
    return;
  }

  const type = $("opponentType").value;
  const member = state.members.find(
    m => m.id === $("cobegOpponent").value
  );

  const opponent = type === "cobeg"
    ? (member?.name || "")
    : type === "academy" ? $("academyOpponent").value
    : $("otherOpponent").value;

  const date = $("matchDate").value;
  const pg = Number($("playerGoals").value);
  const og = Number($("opponentGoals").value);

  if (
    !opponent ||
    !date ||
    $("playerGoals").value.trim() === "" ||
    $("opponentGoals").value.trim() === "" ||
    !Number.isInteger(pg) ||
    !Number.isInteger(og) ||
    pg < 0 ||
    og < 0
  ) {
    status(
      "matchMessage",
      "Please select an opponent, choose a date, and enter valid scores.",
      "error"
    );
    return;
  }

  if (
    opponent.trim().toLowerCase() ===
    state.player.display_name.trim().toLowerCase()
  ) {
    status(
      "matchMessage",
      "You cannot submit yourself as your opponent.",
      "error"
    );
    return;
  }

  const btn = $("matchSubmit");
  btn.disabled = true;
  btn.textContent = "Submitting…";

  try {
    const { data, error } = await client.rpc("submit_match", {
      p_opponent_name: opponent,
      p_match_date: date,
      p_player_goals: pg,
      p_opponent_goals: og,
      p_notes: $("matchNotes").value,
      p_cobeg_member_id: type === "cobeg" ? member?.id ?? null : null
    });

    if (error) throw error;

    $("matchForm").reset();
    $("matchDate").value = new Date().toISOString().slice(0, 10);
    $("submitLimits").classList.add("hidden");loadBell();

    $("opponentType").dispatchEvent(
      new Event("change", { bubbles: true })
    );

    celebrateSubmit(pg,og);
    status(
      "matchMessage",
      "Result submitted successfully. It is now pending admin approval. Reference: " + data,
      "success"
    );

    toast("Result submitted for review.");
  } catch (err) {
    console.error("Match submission failed:", err);
    status(
      "matchMessage",
      err.message || "Submission failed. Please try again.",
      "error"
    );
  } finally {
    btn.disabled = false;
    btn.textContent = "Submit result";
  }
});

  async function loadLeaderboard(){
    if(!client)return;
    const month=$("monthPicker").value||monthNow;
    $("leaderboardMonthLabel").textContent=new Date(month+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"})+" leaderboard";
    status("leaderboardStatus","Loading rankings…");
    {const lb0=$("leaderboardBody");if(lb0&&!lb0.querySelector("tr[data-pid]"))lb0.innerHTML=skel("rows");}
    const wantMoves=month===monthNow;
    const formP=client.rpc("get_recent_form",{p_limit:5}).then(r=>r.data||[],()=>[]);
    const [{data,error},prev]=await Promise.all([client.rpc("get_leaderboard",{p_month:monthDate(month)}),wantMoves?client.rpc("get_leaderboard_asof",{p_month:monthDate(month),p_cutoff:ymd(addDays(new Date(bdToday()+"T12:00:00"),-7))}):Promise.resolve({data:null}),ensureAvatars()]);
    if(error){status("leaderboardStatus",error.message,"error");return;}
    const moves=rankMoves(data,prev&&prev.data);
    const {data:cobegTotals,error:cobegError}=await client.rpc("get_cobeg_match_totals",{p_month:monthDate(month)});
    if(cobegError){status("leaderboardStatus","Leaderboard loaded, but COBEG XI match totals could not be loaded: "+cobegError.message,"error");return;}
    const cobegByPlayer={};
    (cobegTotals||[]).forEach(row=>{cobegByPlayer[row.player_id]=Number(row.total_mp_vs_cobeg_xi)||0;});
    const meId=state.player&&state.player.id,mine=meId&&data.some(r=>r.player_id===meId);
    status("leaderboardStatus",data.length+" player"+(data.length===1?"":"s")+" this month · Approved and counted results only."+(meId&&!mine?" You have no counted match this month yet, so you will appear after your first approved result.":""));
    const hmap=await houseMap().catch(()=>null);
    const formRows=await formP,formBy={};formRows.forEach(f=>formBy[f.player_id]=f.form);
    const body=$("leaderboardBody");
    const oldTop={};body.querySelectorAll("tr[data-pid]").forEach(tr=>{oldTop[tr.dataset.pid]=tr.getBoundingClientRect().top;});
    const maxPts=Math.max(1,...data.map(r=>Number(r.points)||0)),myId=state.player&&state.player.id;
    if(!data.length){body.innerHTML='<tr><td colspan="13" class="empty">No counted matches this month yet. Players appear here after their first approved result.</td></tr>';return;}
    body.innerHTML=data.map(r=>{
      const total=cobegByPlayer[r.player_id]||0;
      const AR=awRules(month),eligible=!!r.award_eligible&&total>=AR.cobeg;
      const fm=(formBy[r.player_id]||"").split("").map(c=>'<i class="fd '+c.toLowerCase()+'" title="'+({W:"Win",D:"Draw",L:"Loss"})[c]+'"></i>').join("");
      const pct=AR.total?Math.round((Math.min(Number(r.matches_played)||0,AR.total)/AR.total+Math.min(total,AR.cobeg)/AR.cobeg+Math.min(Number(r.cobeg_opponents)||0,AR.opps)/AR.opps)/3*100):Math.round((Math.min(total,AR.cobeg)/AR.cobeg+Math.min(Number(r.cobeg_opponents)||0,AR.opps)/AR.opps)/2*100);
      const ring='<span class="aw-ring'+(eligible?' ok':'')+'" style="--p:'+(eligible?100:pct)+'" title="'+(eligible?"Award eligible":"Award progress "+pct+"%")+'"><b>'+(eligible?"✓":pct+"%")+'</b></span>';
      return '<tr data-pid="'+esc(r.player_id)+'"'+(myId&&r.player_id===myId?' class="is-me"':'')+'><td class="'+(r.rank<=3?'rank-'+r.rank:'')+'"><span class="rk">'+r.rank+'</span>'+moveHtml(moves[r.player_id])+'</td><td><div class="player-cell link-player" data-player="'+esc(r.player_id)+'"><span class="avatar"'+av(r.player_name,{id:r.player_id})+'>'+esc(initials(r.player_name))+'</span><span class="pc-name"><b>'+esc(r.player_name)+'</b>'+hsDot(hmap,r.player_id)+(myId&&r.player_id===myId?'<em class="you">You</em>':'')+(fm?'<span class="lb-form" aria-label="Recent form">'+fm+'</span>':'')+'</span></div></td><td>'+r.matches_played+'</td><td>'+r.wins+'</td><td>'+r.draws+'</td><td>'+r.losses+'</td><td>'+r.goals_for+'</td><td>'+r.goals_against+'</td><td>'+signed(r.goal_difference)+'</td><td class="points"><div class="pts-cell"><b>'+r.points+'</b><span class="pts-bar"><i style="width:'+Math.round((Number(r.points)||0)/maxPts*100)+'%"></i></span></div></td><td>'+r.cobeg_opponents+'/'+AR.opps+'</td><td>'+total+'/'+AR.cobeg+'</td><td>'+ring+'</td></tr>';
    }).join("");
    body.querySelectorAll("tr[data-pid]").forEach(tr=>{const x=moves[tr.dataset.pid];if(x&&x.d)tr.classList.add(x.d>0?"flash-up":"flash-down");});
    // re-shuffle: rows slide from their old position when the table reloads
    if(Object.keys(oldTop).length&&!matchMedia("(prefers-reduced-motion: reduce)").matches){
      body.querySelectorAll("tr[data-pid]").forEach(tr=>{
        const o=oldTop[tr.dataset.pid];if(o==null)return;
        const dy=o-tr.getBoundingClientRect().top;
        if(Math.abs(dy)>2&&tr.animate)tr.animate([{transform:"translateY("+dy+"px)"},{transform:"none"}],{duration:520,easing:"cubic-bezier(.2,.9,.3,1)"});
      });
    }
    renderPodium(data);
  }
  function renderPodium(rows,target){
    const el=target||$("lbPodium");if(!el)return;
    const top=(rows||[]).filter(r=>Number(r.matches_played)>0).slice(0,3);
    if(top.length<3){el.classList.add("hidden");el.innerHTML="";return;}
    const slot=(r,i)=>'<div class="pod pod-'+(i+1)+' link-player" data-player="'+esc(r.player_id)+'" style="--d:'+([.25,.1,.4][i])+'s"><span class="pod-num" aria-hidden="true">'+(i+1)+'</span>'+(i===0?'<svg class="pod-crown" viewBox="0 0 48 32" aria-hidden="true"><path d="M3 28 L7 8 L17 18 L24 3 L31 18 L41 8 L45 28 Z" fill="currentColor"/></svg>':'<span class="pod-rank">'+(i+1)+'</span>')+'<span class="pod-avatar"'+av(r.player_name,{id:r.player_id})+'>'+esc(initials(r.player_name))+'</span><b class="pod-name">'+esc(r.player_name)+'</b><span class="pod-pts">'+esc(r.points)+'<small> pts</small></span><span class="pod-rec">'+esc(r.wins)+'W '+esc(r.draws)+'D '+esc(r.losses)+'L · GD '+signed(Number(r.goal_difference)||0)+'</span></div>';
    el.innerHTML=[1,0,2].map(i=>slot(top[i],i)).join("");
    el.classList.remove("hidden");
  }
  function signed(n){return n>0?"+"+n:n;}

  
// Counted cap v the same opponent in a month, per player, matching the server (mr_pair_cap):
// from January 2027 it depends on the opponent: 8 COBEG XI, 5 Academy list, 3 anyone else; earlier months 5.
function pairCapFor(opponentName,matchDate,extraNames){
  if(String(matchDate||"")<"2027-01-01")return 5;
  const nk=v=>String(v||"").trim().replace(/\s+/g," ").toLowerCase();
  const key=nk(opponentName);
  if((state.members||[]).some(c=>c.active!==false&&nk(c.name)===key))return 8;
  const ids=state.academyIds||new Set();
  const dirName=id=>{const p=(state.registeredPlayers||[]).find(x=>x.id===id);return p?p.display_name:(extraNames&&extraNames[id])||"";};
  for(const id of ids){if(nk(dirName(id))===key)return 5;}
  return 3;
}
async function ensureLimitLists(){
  if(!state.academyIds&&typeof loadMembers==="function"){try{await loadMembers();}catch(err){}}
}
async function loadHistory(){
  if(!client)return;

  if(!state.session){
    $("historySignIn").classList.remove("hidden");
    $("historyContent").classList.add("hidden");
    return;
  }

  $("historySignIn").classList.add("hidden");
  $("historyContent").classList.remove("hidden");
  status("historyStatus","Loading your history…");

  let q = client.from("matches")
    .select("id,player_id,opponent_name,match_date,player_goals,opponent_goals,result,points,status,counted,exclusion_reason,submitted_at")
    .order("match_date",{ascending:false})
    .order("submitted_at",{ascending:false})
    .limit(500);

  const month = $("historyMonth").value;
  if(month){
    const d1 = month + "-01";
    const d = new Date(d1 + "T12:00:00");
    d.setMonth(d.getMonth()+1);
    q = q.gte("match_date",d1).lt("match_date",d.toISOString().slice(0,10));
  }

  const {data,error} = await q;
  if(error){
    status("historyStatus",error.message,"error");
    return;
  }

  const matches = data || [];
  await ensureLimitLists();
  const playerIds = [...new Set(matches.map(m=>m.player_id))];
  const playerNames = {};

  if(playerIds.length){
    // Use the readable directory exposed to signed-in players.
    // Direct reads from "players" may be restricted by row-level security,
    // causing valid submitted-by names to appear as "Unknown player".
    const {data:players,error:playersError} = await client
      .from("active_player_directory")
      .select("id,display_name")
      .in("id",playerIds);

    if(playersError){
      status("historyStatus",playersError.message,"error");
      return;
    }

    (players || []).forEach(p=>{
      if(p.id && p.display_name) playerNames[p.id] = p.display_name;
    });
  }

  const myName = (state.player?.display_name || state.profile?.display_name || "")
    .trim().toLowerCase();

  // Personal history includes matches I submitted and matches submitted against me.
  const myPlayerId = state.player?.id || null;
  const personalMatches = matches.filter(m=>{
    const submittedName = (playerNames[m.player_id] || "").trim().toLowerCase();
    const opponentName = (m.opponent_name || "").trim().toLowerCase();
    return (myPlayerId && m.player_id === myPlayerId) ||
      submittedName === myName ||
      opponentName === myName;
  });

  const normalizeHistoryName = v => String(v || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const historyPairKey = m => [
    normalizeHistoryName(playerNames[m.player_id] || "Unknown player"),
    normalizeHistoryName(m.opponent_name || "Unknown opponent")
  ].sort().join("::");
  // Approved results alone advance the sequence, matching the admin history logic.
  const historySequences = {};
  matches.filter(m => m.status === "approved").slice().sort((a,b) =>
    String(a.match_date || "").localeCompare(String(b.match_date || "")) ||
    String(a.submitted_at || "").localeCompare(String(b.submitted_at || "")) ||
    String(a.id || "").localeCompare(String(b.id || ""))
  ).forEach(m => {
    const monthKey = String(m.match_date || m.submitted_at || "").slice(0,7) || "unknown";
    const key = monthKey + "|" + historyPairKey(m);
    historySequences[m.id] = (historySequences[key] || 0) + 1;
    historySequences[key] = historySequences[m.id];
  });

  const rows = personalMatches.map(m=>{
    const submittedName = (playerNames[m.player_id] || "").trim();
    const isOpponentView =
      submittedName.toLowerCase() !== myName &&
      (m.opponent_name || "").trim().toLowerCase() === myName;
    const common = {
      ...m,
      historySubmittedBy: submittedName || "—",
      historyLineup: (submittedName || "Unknown player") + " vs " + (m.opponent_name || "Unknown opponent"),
      historySequence: historySequences[m.id] || null,
      historyCap: pairCapFor(isOpponentView ? submittedName : m.opponent_name, m.match_date)
    };

    if(!isOpponentView){
      return {
        ...common,
        historyPlayerGoals: m.player_goals,
        historyOpponentGoals: m.opponent_goals,
        historyResult: m.result,
        historyPoints: m.points
      };
    }

    const myGoals = m.opponent_goals;
    const theirGoals = m.player_goals;
    const historyResult = myGoals > theirGoals ? "WIN" : myGoals < theirGoals ? "LOSS" : "DRAW";
    const historyPoints = myGoals > theirGoals ? 3 : myGoals === theirGoals ? 1 : 0;
    return {
      ...common,
      historyPlayerGoals: myGoals,
      historyOpponentGoals: theirGoals,
      historyResult,
      historyPoints
    };
  });

  status("historyStatus",rows.length+" personal results in this view.");

  $("historyBody").innerHTML = rows.length
    ? rows.map(m=>
      '<tr><td>'+prettyDate(m.match_date)+'</td>'+
      '<td>'+esc(m.historySubmittedBy)+'</td>'+
      '<td>'+esc(m.historyLineup)+'</td>'+
      '<td><b>'+m.historyPlayerGoals+' – '+m.historyOpponentGoals+'</b></td>'+
      '<td>'+esc(m.historyResult)+'</td>'+
      '<td>'+(m.historyPoints ?? m.points)+'</td>'+
      '<td>'+(m.historySequence?'<span class="pill">'+m.historySequence+'/'+m.historyCap+'</span>':'<span class="muted">—</span>')+'</td>'+
      '<td><span class="pill '+(m.status==="approved"?"good":m.status==="rejected"?"bad":"pending")+'">'+esc(m.status)+'</span></td>'+
      '<td><span class="pill '+(m.counted?"good":"")+'">'+(m.counted?"Yes":"No")+'</span></td></tr>'
    ).join("")
    : '<tr><td colspan="9" class="empty">No match results found for this month.</td></tr>';
}
  async function loadMyTournamentMatches(){
    const box=$("myTournamentSection"),next=$("dbNext");if(!box)return;
    const nextEmpty=(title,text)=>{if(next)next.innerHTML='<small>Your next match</small><div class="db-vs">'+esc(title)+'</div><p class="db-sub">'+esc(text)+'</p><button type="button" class="primary" id="dbBrowse">Browse tournaments</button>';$("dbBrowse")?.addEventListener("click",()=>showView("tournaments"));};
    if(!client||!state.session){box.classList.add("hidden");return;}
    const {data,error}=await client.rpc("tournament_my_matches");
    if(error){box.classList.add("hidden");nextEmpty("Tournament fixtures unavailable","They will appear here once the tournament system is ready.");return;}
    const rows=data||[];
    const upcoming=rows.filter(r=>!["approved","completed","bye"].includes(r.status));
    const results=rows.filter(r=>["approved","completed"].includes(r.status)).sort((a,b)=>new Date(b.approved_at||0)-new Date(a.approved_at||0));
    // hero: the match that needs attention first
    const waiting=upcoming.filter(r=>["scheduled","rejected"].includes(r.status)).sort((a,b)=>(a.deadline_at?new Date(a.deadline_at):Infinity)-(b.deadline_at?new Date(b.deadline_at):Infinity));
    if(next){
      const n=waiting[0];
      if(n){
        const left=n.deadline_at?timeLeft(n.deadline_at):null;
        const when=!n.deadline_at?'No deadline set':left?'Score due in '+left:'Deadline passed, contact an admin';
        next.innerHTML='<small>Your next match, '+esc(n.tournament_name)+'</small><div class="db-vs"><b>'+esc(n.my_name)+'</b><em>vs</em><b>'+esc(n.opponent_name||"TBD")+'</b></div><div class="db-when'+(n.deadline_at&&!left?' late':'')+'">'+esc(when)+'</div>'+(n.can_submit?'<button type="button" class="primary" id="dbJump">Enter the score</button>':'');
        $("dbJump")?.addEventListener("click",()=>$("myTournamentUpcoming").scrollIntoView({behavior:"smooth",block:"start"}));
      }else if(upcoming.length)nextEmpty("Nothing left for you to send",upcoming[0].note||"Your latest score is with the admins.");
      else nextEmpty("Nothing waiting for you","When a tournament fixture is published it shows up here with its deadline.");
    }
    if(!rows.length){box.classList.add("hidden");return;}
    box.classList.remove("hidden");status("myTournamentStatus","");
    // which side of the fixture the player is on, so each score goes to the right column
    const sideMap={};
    const submittable=upcoming.filter(r=>r.can_submit).map(r=>r.match_id);
    if(submittable.length){const q=await client.from("tournament_matches").select("id,participant_a_id").in("id",submittable);(q.data||[]).forEach(m=>{const r=rows.find(x=>x.match_id===m.id);if(r)sideMap[m.id]=m.participant_a_id===r.my_participant_id;});}
    const where=r=>esc(r.stage_name)+(r.group_name?', group '+esc(r.group_name):'')+', round '+r.round_number;
    $("myTournamentUpcoming").innerHTML=upcoming.length?'<div class="db-upcoming">'+upcoming.map(r=>{
      const mode=r.can_submit?"player":"view";
      const iAmA=mode==="player"?sideMap[r.match_id]!==false:true;
      const me={name:r.my_name,you:true},opp={name:r.opponent_name||"TBD",you:false};
      const open=["scheduled","rejected"].includes(r.status);
      return renderBoard({id:r.match_id,mode,mine:true,done:false,left:iAmA?me:opp,right:iAmA?opp:me,
        head:'<div class="db-up-head"><b>'+esc(r.tournament_name)+'</b><span class="small">'+where(r)+'</span></div>',
        foot:(open?dueChip(r.deadline_at,true):'')+(r.note?'<span class="db-note">'+esc(r.note)+'</span>':'')+'<button type="button" class="secondary" data-my-open="'+esc(r.tournament_id)+'">View tournament</button>'});
    }).join("")+'</div>':'<div class="tn-empty">No upcoming tournament matches right now.</div>';
    const label={win:"Win",draw:"Draw",loss:"Loss"};
    $("myTournamentResults").innerHTML=results.length?'<div class="db-results">'+results.map(r=>'<article class="db-result '+esc(r.outcome)+'"><div class="db-result-main"><span class="small">'+esc(r.tournament_name)+', '+where(r)+'</span><b>'+esc(r.my_name)+'<span class="db-score">'+esc(r.my_score)+' – '+esc(r.opponent_score)+'</span>'+esc(r.opponent_name||"")+'</b></div><div class="db-result-side"><span class="pill '+(r.outcome==="win"?"good":r.outcome==="loss"?"bad":"pending")+'">'+esc(label[r.outcome]||r.outcome)+'</span><span>'+(r.approved_at?'Approved '+esc(new Date(r.approved_at).toLocaleDateString([],{dateStyle:"medium"})):'')+'</span></div></article>').join("")+'</div>':'<div class="tn-empty">No approved tournament results yet.</div>';
    bindScoreForms(box,()=>{toast("Score submitted. An admin will review it.");loadMyTournamentMatches();},msg=>{status("myTournamentStatus",msg,"error");toast(msg);});
    box.querySelectorAll("[data-my-open]").forEach(b=>b.onclick=async()=>{showView("tournaments");await openTournament(b.dataset.myOpen);});
  }
  async function loadProfile(){
    if(!client||!state.session){showView("account");return;}
    loadMyTournamentMatches();
    const dbName=state.player?.display_name||"";$("profileHeading").textContent=dbName?"Welcome back, "+dbName.split(" ")[0]:"Your dashboard";paintDbAvatar();$("dbSub").textContent="Fixtures, deadlines and results in one place.";
    // Same source as the leaderboard, so the dashboard always agrees with it. This counts matches
    // you submitted AND matches another member logged against you.
    const month=$("monthPicker").value||monthNow,pm=monthDate(month);
    $("dbMonthHead").textContent="Friendly matches in "+new Date(month+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
    const [lb,ct,mine]=await Promise.all([
      client.rpc("get_leaderboard",{p_month:pm}),
      client.rpc("get_cobeg_match_totals",{p_month:pm}),
      client.rpc("get_my_month_stats",{p_month:pm})
    ]);
    if(lb.error){$("profileStats").innerHTML='<div class="panel">'+esc(lb.error.message)+'</div>';return;}
    let me=(lb.data||[]).find(r=>r.player_id===state.player?.id);
    if(!me&&state.player)me={player_id:state.player.id,matches_played:0,wins:0,draws:0,losses:0,goals_for:0,goals_against:0,goal_difference:0,points:0,cobeg_opponents:0,rank:null};
    if(!me){$("profileStats").innerHTML="";$("eligibilityBars").innerHTML="";$("eligibilityText").textContent="Your player profile was not found. Contact an admin.";return;}
    const n=v=>Number(v)||0,played=n(me.matches_played),opps=n(me.cobeg_opponents);
    const cobegMatches=n((ct.data||[]).find(r=>r.player_id===me.player_id)?.total_mp_vs_cobeg_xi);
    const pending=mine.error?0:n(mine.data?.[0]?.pending_matches);
    const vals=[["Matches",played,""],["Wins",n(me.wins),"good"],["Draws",n(me.draws),""],["Losses",n(me.losses),"bad"],["Goals for",n(me.goals_for),""],["Goals against",n(me.goals_against),""],["Goal difference",signed(n(me.goal_difference)),""],["Points",n(me.points),"main"]];
    $("profileStats").innerHTML=vals.map(x=>'<div class="stat-card'+(x[2]?' tone-'+x[2]:'')+'"><small>'+x[0]+'</small><b>'+x[1]+'</b></div>').join("");
    // Award rules (month-aware): from Jan 2027, 80+ matches v COBEG XI covering 10+ different COBEG XI players.
    const need=awRules(month);
    const bar=(label,v,max)=>'<div class="db-bar-row"><span><b>'+v+'</b> of '+max+' '+label+'</span><div class="tn-track"><span class="'+(v>=max?'done':'')+'" style="width:'+Math.round(Math.min(v,max)/max*100)+'%"></span></div></div>';
    $("eligibilityBars").innerHTML=(need.total?bar("matches played this month",played,need.total):'')+bar("matches against COBEG XI players",cobegMatches,need.cobeg)+bar("different COBEG XI players faced",opps,need.opps);
    const eligible=played>=need.total&&cobegMatches>=need.cobeg&&opps>=need.opps;
    const gaps=[];
    if(played<need.total)gaps.push((need.total-played)+" more match"+(need.total-played===1?"":"es")+" in total");
    if(cobegMatches<need.cobeg)gaps.push((need.cobeg-cobegMatches)+" more match"+(need.cobeg-cobegMatches===1?"":"es")+" against COBEG XI players");
    if(opps<need.opps)gaps.push((need.opps-opps)+" more different COBEG XI player"+(need.opps-opps===1?"":"s"));
    $("eligibilityText").textContent=(eligible?"You are currently eligible for the monthly award.":"To be eligible you still need "+gaps.join(", ")+".")+" The award needs "+need.total+" matches in the month, including at least "+need.cobeg+" against COBEG XI players and "+need.opps+" different COBEG XI players.".replace(" The award needs 0 matches in the month, including at least"," The award needs at least")+(pending?" Pending matches this month: "+pending+".":"");
  }

  async function loadAdmin(){
    if(!client||!state.session)return;
    await loadIdentity();
    $("adminDenied").classList.toggle("hidden",state.isAdmin);
    $("adminContent").classList.toggle("hidden",!state.isAdmin);
    if(state.isAdmin)loadSpotAdmin().catch(()=>{});
    if(!state.isAdmin)return;
    loadAdminInbox();buildAdminJump();
    Promise.all([loadTheme(),loadThemeHidden()]).then(themeAdminRender);
    loadArticleAdmin();
    loadHousesAdmin();
    await loadPosterAdmin();
    loadClipAdmin();
    await loadFundsAccessAdmin();
    status("adminStatus","Loading pending submissions…");
    const {data,error}=await client.from("matches").select("id,player_id,opponent_name,match_date,player_goals,opponent_goals,result,points,notes,submitted_at").eq("status","pending").order("submitted_at",{ascending:true}).limit(100);
    if(error){status("adminStatus",error.message,"error");return;}
    $("pendingCount").textContent=(data||[]).length+" pending";
    status("adminStatus","Review each result before approving.");
    const playerIds=[...new Set((data||[]).map(m=>m.player_id))];
    let players={};
    if(playerIds.length){const p=await client.from("players").select("id,display_name").in("id",playerIds);(p.data||[]).forEach(x=>players[x.id]=x.display_name);}
    $("pendingList").innerHTML=(data||[]).length?(data||[]).map(m=>'<article class="pending-card"><div><h3>'+esc(players[m.player_id]||"Player")+' <span class="muted">vs</span> '+esc(m.opponent_name)+'</h3><p>'+prettyDate(m.match_date)+' · Score <b>'+m.player_goals+' – '+m.opponent_goals+'</b> · '+m.result+' · '+m.points+' pts</p><p>'+esc(m.notes||"No notes")+'</p><small>Submitted '+new Date(m.submitted_at).toLocaleString()+'</small></div><div class="pending-actions"><button class="approve-btn" data-approve="'+m.id+'">Approve</button><button class="reject-btn" data-reject="'+m.id+'">Reject</button></div></article>').join(""):'<div class="panel soft">No pending submissions. All caught up!</div>';
    document.querySelectorAll("[data-approve]").forEach(b=>b.onclick=()=>reviewMatch(b.dataset.approve,true));
    document.querySelectorAll("[data-reject]").forEach(b=>b.onclick=()=>reviewMatch(b.dataset.reject,false));
    const members=await client.from("cobeg_members").select("id,name,active").order("name");
    state.members=members.data||[];
    setTimeout(applyTheme,0);
    await renderPlayerLists();
    

const ps = await client
  .from("players")
  .select("id,user_id,display_name,active,created_at,removed_at")
  .order("created_at", { ascending: false })
  .limit(300);

if (ps.error) {
  status("adminStatus", ps.error.message, "error");
  return;
}

const allPlayers = ps.data || [];
const removedCount = allPlayers.filter(p => p.removed_at).length;
const shown = allPlayers.filter(p => showRemovedPlayers || !p.removed_at);
const bar = $("playersRemovedBar");
if (bar) {
  bar.hidden = !removedCount;
  bar.innerHTML = '<span>' + removedCount + ' removed player' + (removedCount === 1 ? '' : 's') + ' hidden from the live site.</span>' +
    '<button type="button" class="secondary" id="toggleRemovedPlayers">' + (showRemovedPlayers ? 'Hide removed' : 'Show removed') + '</button>';
  const tg = $("toggleRemovedPlayers");
  if (tg) tg.onclick = () => { showRemovedPlayers = !showRemovedPlayers; loadAdmin(); };
}

$("playersBody").innerHTML = shown.map(p =>
  '<tr' + (p.removed_at ? ' class="is-removed"' : '') + '>' +
    '<td>' + esc(p.display_name) + '</td>' +
    '<td><span class="pill ' + (p.removed_at ? 'bad' : p.active ? 'good' : 'bad') + '">' +
      (p.removed_at ? 'Removed' : p.active ? 'Active' : 'Inactive') +
    '</span></td>' +
    '<td>' + prettyDate(p.created_at?.slice(0, 10)) + '</td>' +
    '<td class="player-actions">' +
      '<button type="button" class="recovery-btn" data-recover="' + esc(p.id) + '">Recover Account</button> ' +
      (p.removed_at ? '' : '<button type="button" class="recovery-btn" data-rename="' + esc(p.id) + '">Rename</button> ') +
      (p.removed_at
        ? '<button type="button" class="recovery-btn" data-restore="' + esc(p.id) + '">Restore</button>'
        : (p.user_id === state.session?.user?.id ? '' : '<button type="button" class="recovery-btn danger-btn" data-remove="' + esc(p.id) + '">Remove</button>')) +
    '</td>' +
  '</tr>'
).join("") || '<tr><td colspan="4" class="small">No players yet.</td></tr>';
    $("playersBody").querySelectorAll("[data-recover]").forEach(button=>{
      button.onclick=()=>recoverPlayerAccount(button.dataset.recover,button);
    });
    $("playersBody").querySelectorAll("[data-rename]").forEach(button=>{
      button.onclick=()=>startRename(button.dataset.rename,button);
    });
    $("playersBody").querySelectorAll("[data-remove]").forEach(button=>{
      button.onclick=()=>setPlayerRemoved(button.dataset.remove,true,button);
    });
    $("playersBody").querySelectorAll("[data-restore]").forEach(button=>{
      button.onclick=()=>setPlayerRemoved(button.dataset.restore,false,button);
    });
  }

  var showRemovedPlayers=false;
  function startRename(playerId,button){
    if(!state.isAdmin||!state.session)return;
    const tr=button.closest("tr"),cell=tr&&tr.querySelector("td");if(!cell||cell.querySelector(".rn-form"))return;
    const old=cell.textContent.trim();
    cell.innerHTML='<form class="rn-form"><label class="sr-only" for="rn-'+esc(playerId)+'">New name for '+esc(old)+'</label><input id="rn-'+esc(playerId)+'" maxlength="40" value="'+esc(old)+'" autocomplete="off"><div class="rn-acts"><button type="submit" class="primary">Save</button><button type="button" class="secondary" data-rn-cancel>Cancel</button></div><small class="rn-msg" role="status"></small></form>';
    const f=cell.querySelector("form"),inp=f.querySelector("input"),msg=f.querySelector(".rn-msg");
    inp.focus();inp.select();
    const restore=()=>{cell.textContent=old;};
    f.querySelector("[data-rn-cancel]").onclick=restore;
    inp.addEventListener("keydown",e=>{if(e.key==="Escape")restore();});
    f.addEventListener("submit",async e=>{
      e.preventDefault();
      const nn=inp.value.trim();if(!nn||nn===old){restore();return;}
      const btns=f.querySelectorAll("button");btns.forEach(b=>b.disabled=true);msg.textContent="Checking…";
      const dry=await client.rpc("admin_rename_member",{p_player_id:playerId,p_new_name:nn,p_apply:false});
      if(dry.error){msg.textContent=dry.error.message;msg.classList.add("bad");btns.forEach(b=>b.disabled=false);return;}
      const d=dry.data,n=Number(d.matches)||0;
      if(!confirm("Rename “"+d.old+"” to “"+d.new+"”?\n\n"+(n?n+" past match"+(n===1?"":"es")+" where they were the opponent will move to the new name, so their history stays linked.":"No past matches need updating.")+"\n\nTheir profile, the leaderboard and every list will show the new name.")){btns.forEach(b=>b.disabled=false);msg.textContent="";return;}
      msg.textContent="Renaming…";
      const r=await client.rpc("admin_rename_member",{p_player_id:playerId,p_new_name:nn,p_apply:true});
      if(r.error){msg.textContent=r.error.message;msg.classList.add("bad");btns.forEach(b=>b.disabled=false);return;}
      toast("Renamed to "+r.data.new+".");
      status("adminStatus","“"+r.data.old+"” is now “"+r.data.new+"”"+(n?". "+n+" past match"+(n===1?"":"es")+" updated.":"."),"success");
      if(state.player&&state.player.id===playerId)state.player.display_name=r.data.new;
      try{if(typeof loadMembers==="function")await loadMembers();}catch(err){}
      loadAdmin();
    });
  }
  async function setPlayerRemoved(playerId,remove,button){
    if(!state.isAdmin||!state.session)return;
    const name=button.closest("tr")?.querySelector("td")?.textContent?.trim()||"this player";
    const msg=remove
      ?"Remove "+name+"?\n\nThey will disappear from the leaderboard, player lists and tournaments on the live site, and will be signed out. All their matches and data are kept, and you can restore them later."
      :"Restore "+name+"? They will appear on the live site again and can sign in.";
    if(!confirm(msg))return;
    button.disabled=true;
    const {error}=await client.rpc(remove?"admin_remove_player":"admin_restore_player",{p_player_id:playerId});
    if(error){button.disabled=false;status("adminStatus",error.message,"error");return;}
    status("adminStatus",name+(remove?" was removed from the live site.":" was restored."),"success");
    toast(remove?"Player removed.":"Player restored.");
    loadAdmin();
  }

  let headToHeadFilter={a:"",b:""};
  $("searchHeadToHead").addEventListener("click",()=>{const a=$("headToHeadPlayerA").value,b=$("headToHeadPlayerB").value;if(!a||!b){status("allMatchHistoryStatus","Choose both players to search.","error");return;}if(a===b){status("allMatchHistoryStatus","Choose two different players.","error");return;}headToHeadFilter={a,b};loadAllMatchHistory();});
  $("clearHeadToHead").addEventListener("click",()=>{headToHeadFilter={a:"",b:""};$("headToHeadPlayerA").value="";$("headToHeadPlayerB").value="";loadAllMatchHistory();});

  async function loadAllMatchHistory(){
    if(!client||!state.isAdmin)return;
    status("allMatchHistoryStatus","Loading all match records…");
    try{
      // Page through the full table so lineup sequence counts are not cut off at 1,000 rows.
      const pageSize=1000;
      let matches=[],from=0;
      while(true){
        const {data,error}=await client.from("matches")
          .select("id,player_id,opponent_name,match_date,player_goals,opponent_goals,result,points,status,counted,exclusion_reason,submitted_at,approved_at")
          .order("match_date",{ascending:false})
          .order("submitted_at",{ascending:false})
          .range(from,from+pageSize-1);
        if(error)throw error;
        const page=data||[];
        matches=matches.concat(page);
        if(page.length<pageSize)break;
        from+=pageSize;
      }
      // Populate the head-to-head selectors from registered player profiles,
      // not only from players who already have a match in the current history result.
      const {data:players,error:playersError}=await client.from("players")
        .select("id,display_name")
        .order("display_name",{ascending:true});
      if(playersError)throw playersError;
      const names={};
      (players||[]).forEach(p=>{if(p.id&&p.display_name)names[p.id]=p.display_name;});
      // Keep names for match records even if a legacy player profile is no longer present.
      const missingIds=[...new Set(matches.map(m=>m.player_id).filter(id=>id&&!names[id]))];
      for(let i=0;i<missingIds.length;i+=200){
        const batch=missingIds.slice(i,i+200);
        const {data:legacyPlayers,error:legacyError}=await client.from("players")
          .select("id,display_name").in("id",batch);
        if(legacyError)throw legacyError;
        (legacyPlayers||[]).forEach(p=>{if(p.id&&p.display_name)names[p.id]=p.display_name;});
      }
      await ensureLimitLists();
      const normalize=v=>String(v||"").trim().replace(/\s+/g," ").toLocaleLowerCase();
      const playerOptions=Object.entries(names).map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
      for(const id of ["headToHeadPlayerA","headToHeadPlayerB"]){
        const el=$(id),selected=el.value;
        el.innerHTML='<option value="">Choose player</option>'+playerOptions.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join("");
        if(selected&&playerOptions.some(p=>p.id===selected))el.value=selected;
      }
      const monthLabel=month=>new Date(month+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
      const pairKey=m=>{
        const a=normalize(names[m.player_id]||"Unknown player");
        const b=normalize(m.opponent_name||"Unknown opponent");
        return [a,b].sort().join("::");
      };
      // Only approved results receive a lineup sequence; pending/rejected rows remain visible but do not advance it.
      const sequences={};
      matches.filter(m=>m.status==="approved").slice().sort((a,b)=>
        String(a.match_date||"").localeCompare(String(b.match_date||"")) ||
        String(a.submitted_at||"").localeCompare(String(b.submitted_at||"")) ||
        String(a.id||"").localeCompare(String(b.id||""))
      ).forEach(m=>{
        const month=String(m.match_date||m.submitted_at||"").slice(0,7)||"unknown";
        const key=month+"|"+pairKey(m);
        sequences[m.id]=(sequences[key]||0)+1;
        sequences[key]=sequences[m.id];
      });
      const allMatches=matches;
      const filteredMatches=headToHeadFilter.a&&headToHeadFilter.b?allMatches.filter(m=>{const submitted=normalize(names[m.player_id]||"");const opponent=normalize(m.opponent_name||"");const a=normalize(names[headToHeadFilter.a]||"");const b=normalize(names[headToHeadFilter.b]||"");return (submitted===a&&opponent===b)||(submitted===b&&opponent===a);}):allMatches;
      const groups={};
      filteredMatches.forEach(m=>{
        const month=String(m.match_date||m.submitted_at||"").slice(0,7)||"unknown";
        (groups[month]||(groups[month]=[])).push(m);
      });
      const months=Object.keys(groups).sort((a,b)=>b.localeCompare(a));
      const renderMonth=month=>{
        const rows=groups[month].map(m=>{
          const submittedBy=names[m.player_id]||"Unknown player";
          const opponent=m.opponent_name||"Unknown opponent";
          const seq=sequences[m.id]||null;
          const capA=pairCapFor(opponent,m.match_date,names),capB=pairCapFor(submittedBy,m.match_date,names);
          const seqHtml=!seq?'<span class="muted">Not counted (not approved)</span>':String(m.match_date||"")<"2027-01-01"?'<span class="pill">'+seq+'/5</span>':'<span class="pill" title="'+esc(submittedBy+': '+seq+' of '+capA+' · '+opponent+': '+seq+' of '+capB)+'">'+seq+' · '+capA+' / '+capB+'</span>';
          const official=m.status==="approved"&&m.counted===true;
          return '<tr><td>'+prettyDate(m.match_date)+'</td>'+
            '<td>'+esc(submittedBy)+'</td>'+
            '<td>'+esc(submittedBy)+' <span class="muted">vs</span> '+esc(opponent)+'</td>'+
            '<td><b>'+m.player_goals+' – '+m.opponent_goals+'</b></td>'+
            '<td>'+seqHtml+'</td>'+
            '<td>'+esc(m.result||"—")+'</td>'+
            '<td><span class="pill '+(m.status==="approved"?"good":m.status==="rejected"?"bad":"pending")+'">'+esc(m.status||"unknown")+'</span></td>'+
            '<td><span class="pill '+(official?"good":"")+'">'+(official?"Yes":"No")+'</span></td>'+
            '<td>'+esc(m.exclusion_reason||"—")+'</td>'+
            '<td>'+esc(m.submitted_at?new Date(m.submitted_at).toLocaleString():"—")+'</td>'+
            '<td><button type="button" class="reject-btn ai-del" data-del-match="'+esc(m.id)+'" data-desc="'+esc(submittedBy+' '+m.player_goals+'–'+m.opponent_goals+' '+opponent+', '+prettyDate(m.match_date))+'">Delete</button></td></tr>';
        }).join("");
        return '<details class="panel month-history-group" open><summary><b>'+esc(monthLabel(month))+'</b><span class="muted">'+groups[month].length+' submissions</span></summary>'+
          '<div class="table-wrap"><table><thead><tr><th>Match date</th><th>Submitted by</th><th>Complete lineup</th><th>Score</th><th>Lineup sequence</th><th>Result</th><th>Status</th><th>Officially counted</th><th>Exclusion reason</th><th>Submitted at</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>'+rows+'</tbody></table></div></details>';
      };
      $("allMatchHistoryGroups").innerHTML=months.length
        ?months.map(renderMonth).join("")
        :'<div class="panel soft">No match records found.</div>';
      $("allMatchHistoryGroups").querySelectorAll("[data-del-match]").forEach(b=>b.addEventListener("click",async()=>{
        const why=prompt("Delete this match for good?\n\n"+b.dataset.desc+"\n\nThe month is recounted afterwards, so another match may start counting. Reason (optional):","");
        if(why===null)return;
        b.disabled=true;
        const {data,error}=await client.rpc("admin_delete_match",{p_match_id:b.dataset.delMatch,p_reason:why.trim()||null});
        if(error){b.disabled=false;status("allMatchHistoryStatus",error.message,"error");return;}
        const ch=data?.recount?.changed||0;
        toast("Match deleted."+(ch?" "+ch+" other match"+(ch===1?"":"es")+" changed counting.":""));
        loadAllMatchHistory();loadAdminInbox();
      }));
      status("allMatchHistoryStatus",headToHeadFilter.a&&headToHeadFilter.b?filteredMatches.length+" matching submissions between "+(names[headToHeadFilter.a]||"Player A")+" and "+(names[headToHeadFilter.b]||"Player B")+". Includes both directions and all statuses.":"Showing all "+matches.length+" submissions across "+months.length+" match month(s). Each lineup is counted in both directions together. Only approved results advance the lineup sequence; pending and rejected submissions remain visible but do not count. “Officially counted” means approved and counted. Monthly groups are based on match date.");
    }catch(err){
      status("allMatchHistoryStatus",err.message||"Could not load all match history.","error");
    }
  }

  async function recoverPlayerAccount(playerId,button){
    if(!state.isAdmin||!state.session)return;
    const playerName=button.closest("tr")?.querySelector("td")?.textContent?.trim()||"this player";
    if(!confirm("Send a password reset email to the registered email address for "+playerName+"? The email address will not be displayed."))return;
    button.disabled=true;
    const originalText=button.textContent;
    button.textContent="Sending…";
    status("adminStatus","Requesting password reset email for "+playerName+"…");
    try{
      const {data,error}=await client.functions.invoke("admin-account-recovery",{body:{player_id:playerId}});
      if(error)throw error;
      if(data?.error)throw new Error(data.error);
      status("adminStatus",data?.message||"Password reset email requested.","success");
    }catch(err){
      console.error("Account recovery request failed:",err);
      status("adminStatus",err.message||"Could not request a password reset email.","error");
    }finally{button.disabled=false;button.textContent=originalText;}
  }

  async function reviewMatch(id,approve){
    if(!client||!state.isAdmin)return;
    let reason="";
    if(!approve){reason=prompt("Reason for rejection (optional):")??"";if(reason===null)return;}
    const {data,error}=approve?await client.rpc("approve_match",{p_match_id:id}):await client.rpc("reject_match",{p_match_id:id,p_reason:reason});
    if(error){status("adminStatus",error.message,"error");return;}
    status("adminStatus",data|| (approve?"Approved.":"Rejected."),"success");await loadAdmin();loadLeaderboard();
  }
  // ---- COBEG XI and Academy lists (admin) ----
  async function renderPlayerLists(){
    const [dir,ac]=await Promise.all([client.from("active_player_directory").select("id,display_name").order("display_name"),client.from("academy_list").select("player_id,added_at")]);
    const players=dir.data||[],byId={};players.forEach(p=>byId[p.id]=p.display_name);
    const key=n=>String(n||"").trim().toLowerCase().replace(/\s+/g," ");
    const act=(state.members||[]).filter(m=>m.active),cobegKeys=new Set(act.map(m=>key(m.name)));
    const acIds=new Set((ac.data||[]).map(r=>r.player_id));
    $("memberList").innerHTML=act.length?act.map(m=>'<span class="member-chip">'+esc(m.name)+'<button type="button" class="chip-x" data-cobegrm="'+esc(m.id)+'" aria-label="Remove '+esc(m.name)+' from COBEG XI" title="Remove">×</button></span>').join(""):'<p class="small">No COBEG XI players yet.</p>';
    const acList=[...acIds].map(id=>({id,name:byId[id]||"Player"})).sort((a,b)=>a.name.localeCompare(b.name));
    $("academyList").innerHTML=acList.length?acList.map(m=>'<span class="member-chip">'+esc(m.name)+'<button type="button" class="chip-x" data-acadrm="'+esc(m.id)+'" aria-label="Remove '+esc(m.name)+' from Academy" title="Remove">×</button></span>').join(""):'<p class="small">No Academy players yet. Add them above.</p>';
    $("newMemberPlayer").innerHTML='<option value="">Choose a player to add</option>'+players.filter(p=>!cobegKeys.has(key(p.display_name))).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+'</option>').join("");
    $("newAcademyPlayer").innerHTML='<option value="">Choose a player to add</option>'+players.filter(p=>!acIds.has(p.id)).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+(cobegKeys.has(key(p.display_name))?' (COBEG XI)':'')+'</option>').join("");
  }
  async function listCall(fn,args,msg){const {error}=await client.rpc(fn,args);if(error){status("adminStatus",error.message,"error");return false;}toast(msg);const m=await client.from("cobeg_members").select("id,name,active").order("name");state.members=m.data||[];await renderPlayerLists();loadMembers();return true;}
  $("memberForm").addEventListener("submit",async e=>{
    e.preventDefault();if(!state.isAdmin)return;const id=$("newMemberPlayer").value;if(!id)return;
    await listCall("cobeg_admin_add",{p_player:id},"Added to COBEG XI.");
  });
  $("academyForm").addEventListener("submit",async e=>{
    e.preventDefault();if(!state.isAdmin)return;const id=$("newAcademyPlayer").value;if(!id)return;
    await listCall("academy_list_add",{p_player:id},"Added to Academy.");
  });
  document.addEventListener("click",async e=>{
    const t=e.target;if(!t.closest)return;
    const c=t.closest("[data-cobegrm]");if(c){if(!confirm("Remove this player from COBEG XI? Their past results stay."))return;await listCall("cobeg_admin_remove",{p_id:c.dataset.cobegrm},"Removed from COBEG XI.");return;}
    const a=t.closest("[data-acadrm]");if(a){if(!confirm("Remove this player from the Academy list?"))return;await listCall("academy_list_remove",{p_player:a.dataset.acadrm},"Removed from Academy.");return;}
  });


  // Official Matches is isolated from the friendly-match tables and leaderboard.
  const officialState={players:[],seasons:[],matches:[],editors:[],mode:"all",comm:"all",month:"",fixtures:[],aliases:[],loaded:false,canEdit:false};
  const officialResult=(gf,ga)=>gf>ga?"Win":gf<ga?"Loss":"Draw";
  function officialStats(playerId,season){
    const rows=officialState.matches.filter(m=>m.player_id===playerId&&(officialState.comm==="all"||m.community===officialState.comm)&&(!season||(m.match_date>=season.start_date&&m.match_date<=season.end_date)));
    const s={played:rows.length,w:0,d:0,l:0,gf:0,ga:0,pts:0};
    rows.forEach(m=>{s.gf+=Number(m.goals_for);s.ga+=Number(m.goals_against);if(m.goals_for>m.goals_against){s.w++;s.pts+=3;}else if(m.goals_for===m.goals_against){s.d++;s.pts++;}else s.l++;});
    s.gd=s.gf-s.ga;return s;
  }
  function renderOfficialStandings(){
    const M=officialState.mode;
    let season=M==="season"?officialState.seasons.find(s=>s.id===$("officialSeasonPicker").value):null;
    if(M==="month"){
      const cur=bdToday().slice(0,7),mp=$("officialMonthPicker");
      const ms=[...new Set([cur,...officialState.matches.filter(m=>m.match_date&&(officialState.comm==="all"||m.community===officialState.comm)).map(m=>String(m.match_date).slice(0,7))])].filter(k=>k<=cur).sort().reverse();
      const pick=ms.includes(officialState.month)?officialState.month:cur;officialState.month=pick;
      mp.innerHTML=ms.map(k=>'<option value="'+k+'">'+esc(new Date(k+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"}))+'</option>').join("");mp.value=pick;
      const [y,mo]=pick.split("-").map(Number),last=new Date(Date.UTC(y,mo,0)).getUTCDate();
      season={start_date:pick+"-01",end_date:pick+"-"+String(last).padStart(2,"0")};
    }
    $("officialSeasonPickerWrap").classList.toggle("hidden",M!=="season");
    $("officialMonthPickerWrap").classList.toggle("hidden",M!=="month");
    $("officialAllTimeTab").className=M==="all"?"primary":"secondary";
    $("officialMonthTab").className=M==="month"?"primary":"secondary";
    $("officialSeasonTab").className=M==="season"?"primary":"secondary";
    $("officialSeasonDates").textContent=M==="season"&&season?prettyDate(season.start_date)+" – "+prettyDate(season.end_date):"";
    const rows=officialState.players.map(p=>({p,s:officialStats(p.id,season)})).filter(r=>(officialState.comm==="all"&&M!=="month")||r.s.played>0).sort((a,b)=>b.s.pts-a.s.pts||b.s.gd-a.s.gd||b.s.w-a.s.w||a.p.display_name.localeCompare(b.p.display_name));
    $("officialStandingsBody").innerHTML=rows.length?rows.map((r,i)=>'<tr><td>'+ (i+1)+'</td><td>'+esc(r.p.display_name)+'</td><td>'+r.s.played+'</td><td>'+r.s.w+'</td><td>'+r.s.d+'</td><td>'+r.s.l+'</td><td>'+r.s.gf+'</td><td>'+r.s.ga+'</td><td>'+ (r.s.gd>0?"+":"")+r.s.gd+'</td><td class="points">'+r.s.pts+'</td></tr>').join(""):(M==="month"?'<tr><td colspan="10" class="empty">No '+(officialState.comm==="cobeg"?"COBEG ":"official ")+'matches this month yet.</td></tr>':'<tr><td colspan="10" class="empty">No registered players found.</td></tr>');
  }
  async function loadOfficialPage(){
    if(!client){status("officialStatus","Database connection is not configured.","error");return;}
    status("officialStatus","Loading official standings…");
    try{
      const [p,s,m,e]=await Promise.all([
        client.from("official_player_directory").select("id,display_name,active").order("display_name"),
        client.from("official_seasons").select("id,name,start_date,end_date,is_closed").order("start_date",{ascending:false}),
        client.from("official_matches").select("id,player_id,match_date,goals_for,goals_against,created_at,community,competition,matchday,opponent_name,opponent_club").order("match_date",{ascending:false}),
        state.session?client.from("official_matches_editors").select("user_id,assigned_at"):Promise.resolve({data:[],error:null})
      ]);
      for(const x of [p,s,m,e])if(x.error)throw x.error;
      officialState.players=p.data||[];officialState.seasons=s.data||[];officialState.matches=m.data||[];officialState.editors=e.data||[];
      {const f=await client.from("official_cobeg_fixtures").select("*").order("match_date",{ascending:false});officialState.fixtures=f.data||[];}
      const uid=state.session?.user?.id;
      officialState.canEdit=!!uid&&(state.isAdmin||officialState.editors.some(x=>x.user_id===uid));
      $("officialEditorPanel").classList.toggle("hidden",!officialState.canEdit);
      const editorAdminControls=$("officialEditorAdminControls");if(editorAdminControls)editorAdminControls.classList.toggle("hidden",!state.isAdmin);
      const seasonPicker=$("officialSeasonPicker"),old=seasonPicker.value;
      seasonPicker.innerHTML=officialState.seasons.length?officialState.seasons.map(x=>'<option value="'+x.id+'">'+esc(x.name)+(x.is_closed?' (closed)':'')+'</option>').join(""):'<option value="">No seasons created</option>';
      if(officialState.seasons.some(x=>x.id===old))seasonPicker.value=old;
      $("officialPlayer").innerHTML=officialState.players.map(x=>'<option value="'+x.id+'">'+esc(x.display_name)+'</option>').join("");
      $("officialMatchDate").value=$("officialMatchDate").value||bdToday();
      $("officialEditorAccount").innerHTML='<option value="">Choose registered account</option>';
      if(state.isAdmin){
        const {data:accounts,error}=await client.from("players").select("user_id,display_name").not("user_id","is",null).order("display_name");
        if(error)throw error;
        $("officialEditorAccount").innerHTML='<option value="">Choose registered account</option>'+(accounts||[]).map(x=>'<option value="'+x.user_id+'">'+esc(x.display_name)+'</option>').join("");
      }
      if(officialState.canEdit){const a=await client.from("official_cobeg_aliases").select("alias_key,player_id");officialState.aliases=a.data||[];}
      renderOfficialStandings();renderOfficialResults();renderOfficialSeasons();renderOfficialEditors();renderCobegFixtures();
      status("officialStatus",officialState.mode==="season"&&!officialState.seasons.length?"Create a season to view season-specific standings.":"Official standings updated.","success");
    }catch(err){status("officialStatus",err.message||"Could not load official matches. Run the official-matches SQL migration first.","error");}
  }
  function renderOfficialResults(){
    const sorted=[...officialState.matches].sort((a,b)=>b.match_date.localeCompare(a.match_date));
    $("officialResultsBody").innerHTML=sorted.length?sorted.map(m=>{const p=officialState.players.find(x=>x.id===m.player_id);return '<tr><td>'+prettyDate(m.match_date)+'</td><td>'+esc(p?.display_name||"Registered player")+(m.opponent_name?'<br><small class="muted">vs '+esc(m.opponent_name)+(m.opponent_club?' ('+esc(m.opponent_club)+')':'')+(m.community==="cobeg"?' · COBEG':'')+'</small>':'')+'</td><td>'+m.goals_for+' – '+m.goals_against+'</td><td>'+officialResult(m.goals_for,m.goals_against)+'</td><td><button type="button" class="secondary" data-official-edit="'+m.id+'">Edit</button> <button type="button" class="reject-btn" data-official-delete="'+m.id+'">Delete</button></td></tr>';}).join(""):'<tr><td colspan="5" class="empty">No official results recorded yet.</td></tr>';
    document.querySelectorAll("[data-official-edit]").forEach(b=>b.onclick=()=>{const m=officialState.matches.find(x=>x.id===b.dataset.officialEdit);if(!m)return;$("officialResultId").value=m.id;$("officialPlayer").value=m.player_id;$("officialMatchDate").value=m.match_date;$("officialGoalsFor").value=m.goals_for;$("officialGoalsAgainst").value=m.goals_against;$("officialSaveResult").textContent="Update official result";$("officialCancelEdit").classList.remove("hidden");$("officialResultForm").scrollIntoView({behavior:"smooth",block:"center"});});
    document.querySelectorAll("[data-official-delete]").forEach(b=>b.onclick=async()=>{if(!confirm("Delete this official result? Standings will be recalculated."))return;const {error}=await client.from("official_matches").delete().eq("id",b.dataset.officialDelete);if(error){status("officialEditorStatus",error.message,"error");return;}toast("Official result deleted.");await loadOfficialPage();});
  }
  function renderOfficialSeasons(){
    $("officialSeasonAdminList").innerHTML=officialState.seasons.map(s=>'<span class="member-chip">'+esc(s.name)+' · '+prettyDate(s.start_date)+'–'+prettyDate(s.end_date)+(s.is_closed?' · Closed':'')+' <button type="button" class="secondary" data-season-edit="'+s.id+'">Edit</button> <button type="button" class="secondary" data-season-close="'+s.id+'">'+(s.is_closed?'Reopen':'Close')+'</button></span>').join("")||'<span class="small">No seasons yet.</span>';
    document.querySelectorAll("[data-season-edit]").forEach(b=>b.onclick=()=>{const s=officialState.seasons.find(x=>x.id===b.dataset.seasonEdit);if(!s)return;$("officialSeasonId").value=s.id;$("officialSeasonName").value=s.name;$("officialSeasonStart").value=s.start_date;$("officialSeasonEnd").value=s.end_date;$("officialSaveSeason").textContent="Update season";$("officialCancelSeasonEdit").classList.remove("hidden");});
    document.querySelectorAll("[data-season-close]").forEach(b=>b.onclick=async()=>{const s=officialState.seasons.find(x=>x.id===b.dataset.seasonClose);if(!s)return;const {error}=await client.from("official_seasons").update({is_closed:!s.is_closed}).eq("id",s.id);if(error){status("officialEditorStatus",error.message,"error");return;}await loadOfficialPage();});
  }
  function renderOfficialEditors(){
    $("officialEditorList").innerHTML=state.isAdmin?officialState.editors.map(e=>{const p=officialState.players.find(x=>x.user_id===e.user_id);return '<span class="member-chip">'+esc(p?.display_name||"Assigned account")+' <button type="button" class="reject-btn" data-editor-remove="'+e.user_id+'">Remove</button></span>';}).join("")||'<span class="small">No designated editor assigned.</span>':"";
    document.querySelectorAll("[data-editor-remove]").forEach(b=>b.onclick=async()=>{if(!confirm("Remove this page editor?"))return;const {error}=await client.from("official_matches_editors").delete().eq("user_id",b.dataset.editorRemove);if(error){status("officialEditorStatus",error.message,"error");return;}await loadOfficialPage();});
  }

  /* ---------- COBEG scorecard import ---------- */
  function renderCobegFixtures(){
    const box=$("cobegFixtures");if(!box)return;
    box.classList.toggle("hidden",officialState.comm!=="cobeg");
    document.querySelectorAll("[data-off-comm]").forEach(b=>b.classList.toggle("on",b.dataset.offComm===officialState.comm));
    const F=officialState.fixtures;let w=0,d=0,l=0;
    F.forEach(f=>{if(f.remaining>0)return;if(f.bpc_wins>f.opp_wins)w++;else if(f.bpc_wins<f.opp_wins)l++;else d++;});
    $("cobegRecord").textContent=F.length?F.length+" fixtures · won "+w+", drawn "+d+", lost "+l+(F.some(f=>f.remaining>0)?" · "+F.filter(f=>f.remaining>0).length+" still in progress":""):"No COBEG scorecards imported yet.";
    $("cobegFixturesBody").innerHTML=F.length?F.map(f=>{
      const res=f.remaining>0?'<span class="pill">In progress · '+f.remaining+' left</span>':f.bpc_wins>f.opp_wins?'<span class="pill good">Won</span>':f.bpc_wins<f.opp_wins?'<span class="pill bad">Lost</span>':'<span class="pill">Drawn</span>';
      return '<tr><td>'+(f.match_date?prettyDate(f.match_date):"")+'</td><td>'+esc(f.competition||"COBEG")+(f.matchday?'<br><small class="muted">'+esc(f.matchday)+'</small>':'')+'</td><td>'+esc(f.opponent_club||"")+(f.source_url?' <a href="'+esc(f.source_url)+'" target="_blank" rel="noopener">match page</a>':'')+'</td><td><b>BPC '+f.bpc_wins+' – '+f.opp_wins+'</b>'+(f.draws?'<br><small class="muted">'+f.draws+' drawn</small>':'')+'</td><td>'+res+'</td></tr>';
    }).join(""):'<tr><td colspan="5" class="empty">No COBEG fixtures yet.</td></tr>';
  }
  document.querySelectorAll("[data-off-comm]").forEach(b=>b.addEventListener("click",()=>{officialState.comm=b.dataset.offComm;renderOfficialStandings();renderCobegFixtures();}));
  const cobegKey=t=>String(t||"").normalize("NFKC").toLowerCase().replace(/\(@[^)]*\)?/g," ").replace(/@\S+/g," ").replace(/[^a-z0-9\u0980-\u09ff ]+/g," ").replace(/\s+/g," ").trim();
  const MONTHS={jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11};
  function cobegDate(mon,day){
    const m=MONTHS[mon.slice(0,3).toLowerCase()];if(m===undefined)return null;
    const now=new Date();let y=now.getFullYear();if(m-now.getMonth()>2)y--;
    return y+"-"+String(m+1).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  }
  function cobegMatchPlayer(name){
    const key=cobegKey(name);if(!key)return {id:"",how:"none"};
    const al=officialState.aliases.find(a=>a.alias_key===key);if(al)return {id:al.player_id,how:"saved"};
    const P=officialState.players.filter(p=>p.active!==false&&!/old account/i.test(p.display_name));
    const exact=P.filter(p=>cobegKey(p.display_name)===key);if(exact.length===1)return {id:exact[0].id,how:"exact"};
    const flat=key.replace(/ /g,"");const fl=P.filter(p=>cobegKey(p.display_name).replace(/ /g,"")===flat);if(fl.length===1)return {id:fl[0].id,how:"exact"};
    const kt=key.split(" ");let best=[],bestN=0;
    P.forEach(p=>{const pt=cobegKey(p.display_name).split(" ").filter(x=>x.length>1);if(!pt.length)return;
      const inter=pt.filter(t=>kt.includes(t)).length;
      const ok=inter===pt.length||inter===kt.filter(x=>x.length>1).length;   // one name contains the other
      if(!ok||!inter)return;if(inter>bestN){bestN=inter;best=[p];}else if(inter===bestN)best.push(p);});
    if(best.length===1)return {id:best[0].id,how:"guess"};
    return {id:"",how:"none"};
  }
  function parseCobeg(text){
    const out={competition:"",matchday:"",opponent_club:"",bpcSide:null,source_match_id:"",source_url:"",rows:[]};
    const url=text.match(/https?:\/\/(?:www\.)?cobegbd\.com\/match\/(\d+)\/?/i);
    if(url){out.source_match_id=url[1];out.source_url="https://cobegbd.com/match/"+url[1]+"/";}
    const lines=text.split(/\r?\n/).map(l=>l.normalize("NFKC").replace(/[\u200d\ufe0f]/g,"").trim()).filter(Boolean);
    let date=null,slot="";
    const isBpc=t=>/brahmanbaria\s*pes\s*club|\bbpc\b/i.test(t);
    for(const raw of lines){
      if(/cobegbd\.com|download the cobeg|rules:|^📌|^📲|^👉|^\[/i.test(raw))continue;
      if(!out.competition&&/matchday/i.test(raw)){const m=raw.match(/^(.*?)\s*[—–-]+\s*(matchday\s*\d+)/i);if(m){out.competition=m[1].trim();out.matchday=m[2].replace(/\s+/," ").replace(/^m/,"M");}else out.competition=raw;continue;}
      if(out.bpcSide===null&&isBpc(raw)&&!/🆚|\bvs\b/i.test(raw)){
        const parts=raw.split(/\s*(?:⚒|⚔|✖|×|\||\bvs\b|\bv\b)\s*/i).filter(x=>x.trim());
        if(parts.length>=2){const bi=parts.findIndex(isBpc);out.bpcSide=bi===0?"left":"right";out.opponent_club=parts[bi===0?1:0].replace(/[^\p{L}\p{N} .'&-]/gu,"").trim();out.opponent_club=out.opponent_club.charAt(0)+out.opponent_club.slice(1).toLowerCase();}
        continue;
      }
      const sl=raw.match(/^([^:|]{2,30}):\s*([A-Za-z]{3,9})\s+(\d{1,2})\b/);
      if(sl&&!/🆚/.test(raw)){slot=sl[1].trim();date=cobegDate(sl[2],sl[3])||date;continue;}
      if(/^(match remaining|wins|captain|referee|assistant)\b/i.test(raw))continue;
      const vs=raw.split(/\s*(?:🆚|\bvs\b)\s*/i);
      if(vs.length!==2)continue;
      const clean=t=>t.replace(/🔑/g," ").replace(/\(@[^)]*\)?/g," ").replace(/[^\p{L}\p{N} .'_-]/gu," ").replace(/\s+/g," ").trim();
      const L=clean(vs[0]),R=clean(vs[1]);
      const lm=L.match(/^(.*?)(?:\s+(\d{1,2}))?$/),rm=R.match(/^(?:(\d{1,2})\s+)?(.*)$/);
      const ln=lm[1].trim(),ls=lm[2],rn=rm[2].trim(),rs=rm[1];
      if(!ln||!rn)continue;
      out.rows.push({slot,date,left:ln,right:rn,ls:ls==null?null:+ls,rs:rs==null?null:+rs,hostLeft:/🔑/.test(vs[0])});
    }
    // which side is ours: team line first, then whichever side has more name matches
    const lHits=out.rows.filter(r=>cobegMatchPlayer(r.left).id).length,rHits=out.rows.filter(r=>cobegMatchPlayer(r.right).id).length;
    if(!out.bpcSide)out.bpcSide=lHits>rHits?"left":"right";
    out.rows.forEach(r=>{
      const ours=out.bpcSide==="left";r.name=ours?r.left:r.right;r.opp=ours?r.right:r.left;
      r.gf=ours?r.ls:r.rs;r.ga=ours?r.rs:r.ls;r.played=r.gf!=null&&r.ga!=null;
      const mt=cobegMatchPlayer(r.name);r.player_id=mt.id;r.how=mt.how;
    });
    return out;
  }
  let cobegParsed=null;
  function renderCobegPreview(){
    const box=$("cobegPreview"),P=cobegParsed;if(!P){box.innerHTML="";return;}
    const opts=id=>'<option value="">Not a BPC player / skip</option>'+officialState.players.filter(p=>(p.active!==false&&!/old account/i.test(p.display_name))||p.id===id).map(p=>'<option value="'+p.id+'"'+(p.id===id?' selected':'')+'>'+esc(p.display_name)+'</option>').join("");
    const played=P.rows.filter(r=>r.played),toSave=played.filter(r=>r.player_id);
    let w=0,d=0,l=0;played.forEach(r=>{if(r.gf>r.ga)w++;else if(r.gf<r.ga)l++;else d++;});
    const problems=[];if(!P.source_match_id)problems.push("No cobegbd.com/match link found. Paste the whole post, including the link.");
    if(!P.rows.length)problems.push("No game lines found (lines with 🆚).");
    if(P.rows.some(r=>!r.date))problems.push("Some games have no date line above them.");
    const dup=toSave.map(r=>r.player_id).filter((x,i,a)=>a.indexOf(x)!==i);if(dup.length)problems.push("The same BPC player is picked on two lines. Fix the player column.");
    const existing=P.source_match_id&&officialState.fixtures.some(f=>f.source_match_id===P.source_match_id);
    box.innerHTML='<div class="cobeg-sum"><div><b>'+esc(P.competition||"COBEG")+'</b>'+(P.matchday?' · '+esc(P.matchday):'')+'</div><div>BPC vs <b>'+esc(P.opponent_club||"?")+'</b> · match '+esc(P.source_match_id||"?")+(existing?' · <span class="pill">Already imported, saving will update it</span>':'')+'</div>'
      +'<div class="cobeg-tally">BPC <b>'+w+'</b> – <b>'+l+'</b> '+esc(P.opponent_club||"opponent")+(d?' · '+d+' drawn':'')+' · '+(P.rows.length-played.length)+' not played yet</div></div>'
      +(problems.length?'<div class="status error">'+problems.map(esc).join("<br>")+'</div>':'')
      +'<div class="table-wrap"><table class="cobeg-tbl"><thead><tr><th>Date</th><th>BPC player</th><th>Score</th><th>Opponent</th><th></th></tr></thead><tbody>'
      +P.rows.map((r,i)=>'<tr class="'+(!r.played?'cobeg-wait':!r.player_id?'cobeg-skip':'')+'"><td>'+(r.date?prettyDate(r.date):'?')+'<br><small class="muted">'+esc(r.slot)+'</small></td>'
        +'<td><small class="muted">COBEG: '+esc(r.name)+'</small><br><select data-cobeg-pl="'+i+'">'+opts(r.player_id)+'</select>'+(r.how==="guess"?'<br><small class="cobeg-guess">Best guess, check it</small>':'')+'</td>'
        +'<td><b>'+(r.played?r.gf+' – '+r.ga:'–')+'</b></td><td>'+esc(r.opp)+'</td>'
        +'<td>'+(!r.played?'<span class="pill">Not played yet</span>':!r.player_id?'<span class="pill bad">Skipped</span>':'<span class="pill '+(r.gf>r.ga?'good':r.gf<r.ga?'bad':'')+'">'+officialResult(r.gf,r.ga)+'</span>')+'</td></tr>').join("")
      +'</tbody></table></div>'
      +'<div class="official-form-actions"><button type="button" class="primary" id="cobegSave"'+(problems.length||!toSave.length?' disabled':'')+'>Save '+toSave.length+' result'+(toSave.length===1?'':'s')+'</button></div>';
    box.querySelectorAll("[data-cobeg-pl]").forEach(sel=>sel.addEventListener("change",()=>{const r=P.rows[+sel.dataset.cobegPl];r.player_id=sel.value;r.how=sel.value?"picked":"none";renderCobegPreview();}));
    $("cobegSave")?.addEventListener("click",saveCobeg);
  }
  async function saveCobeg(){
    const P=cobegParsed;if(!P)return;
    const played=P.rows.filter(r=>r.played),rows=played.filter(r=>r.player_id);
    let w=0,d=0,l=0;played.forEach(r=>{if(r.gf>r.ga)w++;else if(r.gf<r.ga)l++;else d++;});
    if(!confirm("Save "+rows.length+" COBEG results for BPC vs "+(P.opponent_club||"opponent")+"?"))return;
    const btn=$("cobegSave");btn.disabled=true;btn.textContent="Saving…";
    const dates=P.rows.map(r=>r.date).filter(Boolean).sort();
    const payload={source_match_id:P.source_match_id,source_url:P.source_url,competition:P.competition,matchday:P.matchday,opponent_club:P.opponent_club,match_date:dates[0]||bdToday(),
      bpc_wins:w,opp_wins:l,draws:d,remaining:P.rows.length-played.length,
      results:rows.map(r=>({player_id:r.player_id,match_date:r.date||bdToday(),goals_for:r.gf,goals_against:r.ga,opponent_name:r.opp,source_name:r.name,alias_key:r.how==="exact"||r.how==="saved"?"":cobegKey(r.name)}))};
    const {data,error}=await client.rpc("official_cobeg_import",{p:payload});
    if(error){btn.disabled=false;btn.textContent="Save";status("officialEditorStatus",error.message,"error");toast(error.message);return;}
    toast("COBEG scorecard saved: "+(data?.added||0)+" added, "+(data?.updated||0)+" updated.");
    $("cobegPaste").value="";cobegParsed=null;$("cobegPreview").innerHTML="";$("cobegClear").classList.add("hidden");
    officialState.comm="cobeg";await loadOfficialPage();
  }
  $("cobegRead")?.addEventListener("click",()=>{
    const t=$("cobegPaste").value.trim();if(!t){toast("Paste a COBEG scorecard first.");return;}
    cobegParsed=parseCobeg(t);renderCobegPreview();$("cobegClear").classList.remove("hidden");
  });
  $("cobegClear")?.addEventListener("click",()=>{$("cobegPaste").value="";cobegParsed=null;renderCobegPreview();$("cobegClear").classList.add("hidden");});
  $("officialAllTimeTab").addEventListener("click",()=>{officialState.mode="all";renderOfficialStandings();});
  $("officialSeasonTab").addEventListener("click",()=>{officialState.mode="season";renderOfficialStandings();});
  $("officialMonthTab").addEventListener("click",()=>{officialState.mode="month";officialState.comm="cobeg";renderOfficialStandings();renderCobegFixtures();});
  $("officialMonthPicker").addEventListener("change",e=>{officialState.month=e.target.value;renderOfficialStandings();});
  $("officialSeasonPicker").addEventListener("change",renderOfficialStandings);
  $("officialResultForm").addEventListener("submit",async ev=>{
    ev.preventDefault();if(!officialState.canEdit)return;
    const id=$("officialResultId").value;
    const row={player_id:$("officialPlayer").value,match_date:$("officialMatchDate").value,goals_for:Number($("officialGoalsFor").value),goals_against:Number($("officialGoalsAgainst").value),updated_by:state.session.user.id};
    if(!row.player_id||!row.match_date||row.goals_for<0||row.goals_against<0||!Number.isInteger(row.goals_for)||!Number.isInteger(row.goals_against)){status("officialEditorStatus","Choose a player, date, and valid whole-number scores.","error");return;}
    const result=id?await client.from("official_matches").update(row).eq("id",id):await client.from("official_matches").insert({...row,created_by:state.session.user.id});
    if(result.error){status("officialEditorStatus",result.error.message,"error");return;}
    $("officialResultForm").reset();$("officialResultId").value="";$("officialSaveResult").textContent="Save official result";$("officialCancelEdit").classList.add("hidden");toast(id?"Official result updated.":"Official result saved.");await loadOfficialPage();
  });
  $("officialCancelEdit").addEventListener("click",()=>{$("officialResultForm").reset();$("officialResultId").value="";$("officialSaveResult").textContent="Save official result";$("officialCancelEdit").classList.add("hidden");});
  $("officialSeasonForm").addEventListener("submit",async ev=>{
    ev.preventDefault();if(!officialState.canEdit)return;
    const id=$("officialSeasonId").value,name=$("officialSeasonName").value.trim(),start_date=$("officialSeasonStart").value,end_date=$("officialSeasonEnd").value;
    if(!name||!start_date||!end_date||end_date<start_date){status("officialEditorStatus","Enter a season name and valid date range.","error");return;}
    const payload={name,start_date,end_date,updated_by:state.session.user.id};
    const result=id?await client.from("official_seasons").update(payload).eq("id",id):await client.from("official_seasons").insert({...payload,created_by:state.session.user.id});
    if(result.error){status("officialEditorStatus",result.error.message,"error");return;}
    $("officialSeasonForm").reset();$("officialSeasonId").value="";$("officialSaveSeason").textContent="Save season";$("officialCancelSeasonEdit").classList.add("hidden");toast("Season saved.");await loadOfficialPage();
  });
  $("officialCancelSeasonEdit").addEventListener("click",()=>{$("officialSeasonForm").reset();$("officialSeasonId").value="";$("officialSaveSeason").textContent="Save season";$("officialCancelSeasonEdit").classList.add("hidden");});


  // Tournament module: separate tables only; never writes to friendly-match or funds tables.
  function tournamentSlug(value){
    return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,70);
  }
  function tournamentDate(value){
    if(!value)return "Not set";
    const d=new Date(value);return Number.isNaN(d.getTime())?"Not set":d.toLocaleString();
  }
  // Tournament managers: accounts a full admin allows to run the Tournaments page only.
  async function loadTnManagers(){
    if(!state.isAdmin||!client)return;
    const [acc,acs]=await Promise.all([
      client.from("players").select("user_id,display_name").not("user_id","is",null).order("display_name"),
      client.from("tournament_managers").select("user_id,granted_at").order("granted_at",{ascending:true})
    ]);
    if(acc.error||acs.error){status("tnManagersStatus",(acc.error||acs.error).message,"error");return;}
    const accounts=acc.data||[],granted=acs.data||[],names={};
    accounts.forEach(a=>{names[a.user_id]=a.display_name||"Registered account";});
    $("tnManagerAccount").innerHTML='<option value="">Choose a registered account</option>'+accounts.filter(a=>!granted.some(g=>g.user_id===a.user_id)).map(a=>'<option value="'+esc(a.user_id)+'">'+esc(a.display_name||"Registered account")+'</option>').join("");
    $("tnManagersCount").textContent=granted.length;
    $("tnManagersList").innerHTML=granted.length?granted.map(g=>{const nm=names[g.user_id]||"Registered account";return '<div class="tn-mgr"><span class="tn-avatar" aria-hidden="true"'+av(nm,{uid:g.user_id})+'>'+esc(initials(nm))+'</span><div><b>'+esc(nm)+'</b><span class="small">Manager since '+esc(tournamentDate(g.granted_at))+'</span></div><button type="button" class="reject-btn" data-tn-mgr-revoke="'+esc(g.user_id)+'">Remove access</button></div>';}).join(""):'<div class="tn-empty">No managers yet. Full admins always have access.</div>';
    $("tnManagersList").querySelectorAll("[data-tn-mgr-revoke]").forEach(b=>b.addEventListener("click",async()=>{
      if(!state.isAdmin)return;
      const uid=b.dataset.tnMgrRevoke;
      if(!confirm("Remove tournament access for "+(names[uid]||"this account")+"?"))return;
      const {error}=await client.rpc("tournament_admin_set_manager",{p_user_id:uid,p_grant:false});
      if(error){status("tnManagersStatus",error.message,"error");return;}
      toast("Tournament access removed.");await loadTnManagers();
    }));
  }
  $("tnManagerForm").addEventListener("submit",async ev=>{
    ev.preventDefault();
    if(!state.isAdmin){status("tnManagersStatus","Only a full admin can grant tournament access.","error");return;}
    const uid=$("tnManagerAccount").value;
    if(!uid){status("tnManagersStatus","Choose an account first.","error");return;}
    const {error}=await client.rpc("tournament_admin_set_manager",{p_user_id:uid,p_grant:true});
    if(error){status("tnManagersStatus",error.message,"error");return;}
    status("tnManagersStatus","");toast("Tournament access granted.");await loadTnManagers();
  });
  function applyTnVisibility(){
    const open=!!tnOpen;
    $("tournamentDetail").classList.toggle("hidden",!open);
    $("tournamentList").classList.toggle("hidden",open);
    $("tournamentTabs").classList.toggle("hidden",open||!tnRows.length);
    $("tournamentAdminPanel").classList.toggle("hidden",open||!state.tnAdmin);
    $("tnManagersPanel").classList.toggle("hidden",open||!state.isAdmin);
    $("view-tournaments")?.classList.toggle("tn-focus",open);
  }
  function tournamentCard(t){
    const cat=tnCategory(t),c=tnCounts[t.id]||{confirmed:0,pending:0},limit=t.participant_limit,id=esc(t.id);
    const players=(limit?c.confirmed+' of '+limit:c.confirmed)+(c.confirmed===1&&!limit?' player':' players');
    const fill=limit?'<div class="tn-track" role="img" aria-label="'+c.confirmed+' of '+limit+' places filled"><span style="width:'+Math.min(100,Math.round(c.confirmed/limit*100))+'%"></span></div>':'';
    const reg=t.status==="registration_open"&&t.registration_deadline?'<span>Registration closes '+esc(tournamentDate(t.registration_deadline))+'</span>':'';
    let admin="";
    if(state.tnAdmin){
      if(t.status==="draft")admin='<button type="button" class="primary" data-tournament-publish="'+id+'">Open registration</button>';
      else if(cat==="live")admin='<button type="button" class="secondary" data-tn-end="'+id+'">End tournament</button><button type="button" class="secondary quiet" data-tn-archive="'+id+'">Archive</button>';
      else if(cat==="finished")admin='<button type="button" class="secondary quiet" data-tn-archive="'+id+'">Archive</button>';
      else if(cat==="archived")admin='<button type="button" class="secondary" data-tn-restore="'+id+'">Restore</button>'+(t.hidden_at?'<button type="button" class="secondary" data-tn-unhide="'+id+'">Unhide</button>':'<button type="button" class="secondary quiet" data-tn-hide="'+id+'">Hide</button>');
    }
    return '<article class="tn-card tn-'+cat+' tn-st-'+esc(t.status)+(t.hidden_at?' is-hidden':'')+'"><div class="tn-card-top"><span class="tn-glyph">'+tnGlyph(t.format)+'</span><div class="tn-card-title"><h3>'+esc(t.name)+'</h3><div class="tn-chips"><span class="tn-chip">'+esc(TN_FORMAT[t.format]||t.format)+'</span><span class="tn-chip">'+(t.competition_type==="team"?"Team":"Individual")+'</span>'+(state.tnAdmin&&c.pending?'<span class="tn-chip warn">'+c.pending+' waiting for approval</span>':'')+'</div></div>'+tnStateHtml(t.status)+'</div>'
      +'<p class="tn-desc">'+esc(t.description||"No description yet.")+'</p><div class="tn-fill"><span><b>'+esc(players)+'</b></span>'+fill+reg+'</div>'
      +'<div class="tn-actions"><button type="button" class="'+(t.status==="draft"?"secondary":"primary")+'" data-tournament-open="'+id+'">View tournament</button>'+admin+'</div></article>';
  }
  function renderTournamentList(){
    const groups={live:[],finished:[],archived:[],drafts:[]};
    tnRows.forEach(t=>groups[tnCategory(t)].push(t));
    const hiddenCount=groups.archived.filter(t=>t.hidden_at).length;
    if(!tnShowHidden)groups.archived=groups.archived.filter(t=>!t.hidden_at);
    const tabs=[["live","Live"],["finished","Finished"]];
    if(state.tnAdmin)tabs.push(["archived","Archived"]);
    if(state.tnAdmin&&groups.drafts.length)tabs.push(["drafts","Drafts"]);
    if(!tabs.some(x=>x[0]===tnFilter))tnFilter="live";
    $("tournamentTabs").innerHTML=tabs.map(x=>'<button type="button" role="tab" class="tn-tab" aria-selected="'+(x[0]===tnFilter)+'" data-tn-tab="'+x[0]+'">'+x[1]+'<i>'+groups[x[0]].length+'</i></button>').join("");
    const empty={live:'No live tournaments right now.'+(state.tnAdmin?' Create one above to get started.':' Check back soon.'),finished:'Nothing has finished yet. Ended tournaments and their results will show up here.',archived:'No archived tournaments.',drafts:'No drafts.'}[tnFilter];
    const list=groups[tnFilter];
    const hideBar=tnFilter==="archived"&&hiddenCount?'<div class="tn-hidebar"><span>'+(tnShowHidden?"Showing "+hiddenCount+" hidden tournament"+(hiddenCount===1?"":"s")+".":hiddenCount+" tournament"+(hiddenCount===1?" is":"s are")+" hidden.")+'</span><button type="button" class="secondary" data-tn-togglehidden>'+(tnShowHidden?"Hide them again":"Show hidden")+'</button></div>':'';
    $("tournamentList").innerHTML=hideBar+(list.length?list.map(tournamentCard).join(""):'<div class="tn-empty" style="grid-column:1/-1">'+esc(empty)+'</div>');
    $("tournamentList").querySelector("[data-tn-togglehidden]")?.addEventListener("click",()=>{tnShowHidden=!tnShowHidden;renderTournamentList();});
    $("tournamentTabs").querySelectorAll("[data-tn-tab]").forEach(b=>b.addEventListener("click",()=>{tnFilter=b.dataset.tnTab;renderTournamentList();}));
    const L=$("tournamentList");
    L.querySelectorAll("[data-tournament-open]").forEach(b=>b.addEventListener("click",()=>openTournament(b.dataset.tournamentOpen)));
    L.querySelectorAll("[data-tournament-publish]").forEach(b=>b.addEventListener("click",()=>publishTournament(b.dataset.tournamentPublish)));
    const row=id=>tnRows.find(x=>x.id===id);
    L.querySelectorAll("[data-tn-end]").forEach(b=>b.addEventListener("click",()=>tnLifecycle(row(b.dataset.tnEnd),"completed")));
    L.querySelectorAll("[data-tn-archive]").forEach(b=>b.addEventListener("click",()=>tnLifecycle(row(b.dataset.tnArchive),"archived")));
    L.querySelectorAll("[data-tn-hide]").forEach(b=>b.addEventListener("click",()=>tnHide(row(b.dataset.tnHide),true)));
    L.querySelectorAll("[data-tn-unhide]").forEach(b=>b.addEventListener("click",()=>tnHide(row(b.dataset.tnUnhide),false)));
    L.querySelectorAll("[data-tn-restore]").forEach(b=>b.addEventListener("click",()=>tnLifecycle(row(b.dataset.tnRestore),"completed")));
  }
  // End, archive or restore a tournament (admin). Records are kept in every case.
  // Hide or unhide an archived tournament (nothing is deleted).
  async function tnHide(t,hide){
    if(!state.tnAdmin||!t)return;
    const {error}=await client.rpc("tournament_admin_set_hidden",{p_tournament_id:t.id,p_hidden:hide});
    if(error){const m=/could not find the function|schema cache/i.test(error.message)?"Hiding is not enabled in the database yet.":error.message;status("tournamentStatus",m,"error");toast(m);return;}
    toast(hide?"Hidden. Use “Show hidden” in the Archived tab to bring it back.":"Tournament is visible again.");
    tnOpen=null;tnFilter="archived";await loadTournaments();
  }
  async function tnLifecycle(t,target){
    if(!state.tnAdmin||!t)return;
    const restoring=t.status==="archived"&&target==="completed";
    const msg=restoring?"Restore “"+t.name+"” to the Finished tab?"
      :target==="completed"?"End “"+t.name+"”? Results and history stay visible, but new fixtures and score submissions close. You can archive it afterwards."
      :"Archive “"+t.name+"”? It moves to the Archived tab. All records are kept and you can restore it later.";
    if(!confirm(msg))return;
    const {error}=await client.rpc("tournament_admin_set_status",{p_tournament_id:t.id,p_status:target,p_reason:null});
    if(error){status("tournamentStatus",error.message,"error");toast(error.message);return;}
    toast(target==="archived"?"Tournament archived.":restoring?"Tournament restored.":"Tournament ended.");
    tnFilter=target==="archived"?"archived":"finished";
    tnOpen=null;
    await loadTournaments();
  }
  async function loadTournaments(){
    await ensureAvatars();
    if(!client){status("tournamentStatus","Supabase connection is not configured.","error");return;}
    status("tournamentStatus","Loading tournaments…");
    const {data,error}=await client.from("tournament_tournaments")
      .select("id,name,slug,description,competition_type,format,status,visibility,registration_mode,registration_requires_approval,registration_deadline,participant_limit,score_workflow,created_at,hidden_at")
      .order("created_at",{ascending:false});
    if(error){
      $("tournamentList").innerHTML='<div class="panel soft">Tournament storage is not ready yet. An administrator must run the reviewed BPC Tournaments SQL migration in Supabase.</div>';
      status("tournamentStatus",error.message,"error");return;
    }
    tnRows=data||[];tnCounts={};
    if(tnRows.length){
      const q=await client.from("tournament_participants").select("tournament_id,status").in("tournament_id",tnRows.map(t=>t.id));
      (q.data||[]).forEach(p=>{const c=tnCounts[p.tournament_id]||(tnCounts[p.tournament_id]={confirmed:0,pending:0});if(p.status==="confirmed")c.confirmed++;else if(p.status==="pending")c.pending++;});
    }
    status("tournamentStatus","");
    renderTournamentList();
    applyTnVisibility();
    if(state.isAdmin)loadTnManagers();
  }
  // ---- Create-tournament wizard (admins and managers) -------------------------------
  const TN_PICK_FORMAT=[["round_robin","Round robin","Everyone plays everyone. Best for smaller fields."],["knockout","Knockout","Win to advance. Lose and you are out."],["group_knockout","Groups, then knockout","A group stage first, then knockout rounds for the qualifiers."],["swiss","Swiss","A fixed number of rounds, paired by current points."]];
  const TN_PICK_FLOW=[["participant_admin","Players submit, admin approves","Either player sends the score and an admin approves it. Recommended."],["participant_opponent_admin","Players submit, opponent confirms, admin approves","The other player must confirm the score before the admin sees it."],["admin_entered","Admin enters every score","Players cannot submit. Admins type the scores in."]];
  const TN_PICK_JOIN=[["both","Players sign up, and I can add players","Open sign-ups, plus you can add anyone yourself."],["self","Players sign up themselves","Players join from the tournament page."],["admin","I add the players","Sign-ups stay closed. You build the list."]];
  const TN_PICK_SEE=[["all_members","Everyone signed in","Every member can find and follow it."],["participants_admins","Only its players and admins","Hidden from members who are not taking part."]];
  const tnOpt=(name,val,title,text,on)=>'<label class="tn-opt"><input type="radio" name="'+name+'" value="'+esc(val)+'"'+(on?' checked':'')+'><span><b>'+esc(title)+'</b><small>'+esc(text)+'</small></span></label>';
  function openTnWizard(){
    if(!state.tnAdmin||!state.session)return;
    const d={name:"",description:"",type:"individual",format:"round_robin",join:"both",approval:false,deadline:"",limit:"",see:"all_members",flow:"participant_admin",multi:false,teamSize:"3",games:"3"};
    const STEPS=["Basics","Players","Scores"];let step=0,busy=false;
    const ov=document.createElement("div");ov.className="modal-overlay";
    ov.innerHTML='<div class="modal-box tn-wiz" role="dialog" aria-modal="true" aria-labelledby="wizTitle"><div class="tn-wiz-head"><div><h3 id="wizTitle">New tournament</h3><p class="small" id="wizSub"></p></div><button type="button" class="tn-wiz-x" id="wizX" aria-label="Close">&times;</button></div><ol class="tn-wiz-steps" id="wizSteps"></ol><div class="tn-wiz-body" id="wizBody"></div><div class="status" id="wizErr" role="alert"></div><div class="tn-wiz-foot" id="wizFoot"></div></div>';
    document.body.appendChild(ov);
    const $w=id=>ov.querySelector("#"+id);
    const close=()=>{ov.remove();document.removeEventListener("keydown",onKey);};
    const onKey=e=>{if(e.key==="Escape"&&!busy)close();};
    document.addEventListener("keydown",onKey);
    $w("wizX").onclick=()=>{if(!busy)close();};
    const err=m=>{$w("wizErr").textContent=m||"";};
    const summary=()=>{
      const f=TN_PICK_FORMAT.find(x=>x[0]===d.format)[1],fl=TN_PICK_FLOW.find(x=>x[0]===d.flow)[1],j=TN_PICK_JOIN.find(x=>x[0]===d.join)[1];
      const rows=[["Name",d.name.trim()],["Type",d.type==="team"?"Teams":"Individual players"],...(d.multi?[["Fixtures",d.games+" games per fixture, "+d.teamSize+" players per team"]]:[]),["Format",f],["Joining",j+(d.join!=="admin"&&d.approval?", approved by you":"")],["Visible to",TN_PICK_SEE.find(x=>x[0]===d.see)[1]],["Scores",fl]];
      if(d.join!=="admin"&&d.deadline)rows.push(["Sign-ups close",tournamentDate(new Date(d.deadline).toISOString())]);
      if(d.limit)rows.push(["Player limit",d.limit]);
      return '<dl class="tn-sum">'+rows.map(r=>'<div><dt>'+esc(r[0])+'</dt><dd>'+esc(r[1])+'</dd></div>').join("")+'</dl>';
    };
    function render(){
      err("");
      $w("wizSteps").innerHTML=STEPS.map((x,i)=>'<li class="'+(i===step?'on':i<step?'done':'')+'"><span>'+(i<step?'&#10003;':i+1)+'</span>'+x+'</li>').join("");
      $w("wizSub").textContent=["Name it and pick how it is played.","Choose who can join and how.","Choose how scores are reported, then review."][step];
      let body="";
      if(step===0){
        body='<label class="tn-field">Tournament name<input id="wName" maxlength="120" required placeholder="e.g. BPC Autumn Cup" value="'+esc(d.name)+'"></label>'
          +'<label class="tn-field">Short description <em>(optional)</em><textarea id="wDesc" rows="2" maxlength="3000" placeholder="Rules, prizes, anything players should know">'+esc(d.description)+'</textarea></label>'
          +'<fieldset class="tn-set"><legend>Who plays</legend><div class="tn-opts two">'+tnOpt("wType","individual","Individual players","Each player enters on their own.",d.type==="individual")+tnOpt("wType","team","Teams","A player registers a team with a name.",d.type==="team")+'</div></fieldset>'
          +'<div id="wTeamBox" class="'+(d.type==="team"?'':'hidden')+'"><label class="tn-switch"><input type="checkbox" id="wMulti"'+(d.multi?' checked':'')+'><span><b>Each fixture is several 1v1 games</b><small>Like a trio match: every team lines up its players and each board is its own game. The team with more games wins.</small></span></label>'
          +'<div id="wMultiBox" class="tn-two '+(d.multi?'':'hidden')+'"><label class="tn-field">Players per team<input type="number" id="wTeamSize" min="2" max="11" step="1" value="'+esc(d.teamSize)+'"></label><label class="tn-field">Games per fixture<input type="number" id="wGames" min="2" max="11" step="1" value="'+esc(d.games)+'"></label></div></div>'
          +'<fieldset class="tn-set"><legend>Format</legend><div class="tn-opts two">'+TN_PICK_FORMAT.map(x=>tnOpt("wFormat",x[0],x[1],x[2],d.format===x[0])).join("")+'</div></fieldset>';
      }else if(step===1){
        body='<fieldset class="tn-set"><legend>How do players join?</legend><div class="tn-opts">'+TN_PICK_JOIN.map(x=>tnOpt("wJoin",x[0],x[1],x[2],d.join===x[0])).join("")+'</div></fieldset>'
          +'<div id="wSignup" class="'+(d.join==="admin"?'hidden':'')+'"><label class="tn-switch"><input type="checkbox" id="wApproval"'+(d.approval?' checked':'')+'><span><b>I approve each sign-up</b><small>Off means players are confirmed straight away.</small></span></label>'
          +'<div class="tn-two"><label class="tn-field">Sign-ups close <em>(optional)</em><input type="datetime-local" id="wDeadline" value="'+esc(d.deadline)+'"></label><label class="tn-field">Player limit <em>(optional)</em><input type="number" id="wLimit" min="2" step="1" placeholder="No limit" value="'+esc(d.limit)+'"></label></div></div>'
          +'<fieldset class="tn-set"><legend>Who can see it?</legend><div class="tn-opts two">'+TN_PICK_SEE.map(x=>tnOpt("wSee",x[0],x[1],x[2],d.see===x[0])).join("")+'</div></fieldset>';
      }else{
        body='<fieldset class="tn-set"><legend>How are scores reported?</legend><div class="tn-opts">'+TN_PICK_FLOW.map(x=>tnOpt("wFlow",x[0],x[1],x[2],d.flow===x[0])).join("")+'</div></fieldset><h4 class="tn-sum-h">Review</h4>'+summary()
          ;
      }
      $w("wizBody").innerHTML=body;
      $w("wizFoot").innerHTML=(step>0?'<button type="button" class="secondary" id="wBack">Back</button>':'<button type="button" class="secondary" id="wCancel">Cancel</button>')
        +(step<2?'<button type="button" class="primary" id="wNext">Continue</button>':'<button type="button" class="secondary" id="wDraft">Save as draft</button><button type="button" class="primary" id="wCreate">Create and open sign-ups</button>');
      wire();
      $w("wizBody").querySelector("input,textarea")?.focus({preventScroll:true});
    }
    function read(){
      const g=id=>$w(id);
      if(step===0){d.name=g("wName").value;d.description=g("wDesc").value;d.type=ov.querySelector('input[name=wType]:checked').value;d.multi=d.type==="team"&&!!g("wMulti")?.checked;if(g("wTeamSize")){d.teamSize=g("wTeamSize").value;d.games=g("wGames").value;}d.format=ov.querySelector('input[name=wFormat]:checked').value;}
      else if(step===1){d.join=ov.querySelector('input[name=wJoin]:checked').value;d.approval=!!g("wApproval")?.checked;d.deadline=g("wDeadline")?.value||"";d.limit=g("wLimit")?.value||"";d.see=ov.querySelector('input[name=wSee]:checked').value;}
      else{d.flow=ov.querySelector('input[name=wFlow]:checked').value;}
    }
    function validate(){
      if(step===0){if(!tournamentSlug(d.name.trim())||d.name.trim().length<3)return "Give the tournament a name of at least 3 letters.";
        if(d.multi){const sz=Number(d.teamSize),gm=Number(d.games);
          if(!Number.isInteger(sz)||sz<2||sz>11)return "Players per team must be a whole number from 2 to 11.";
          if(!Number.isInteger(gm)||gm<2||gm>sz)return "Games per fixture must be a whole number from 2 up to the team size.";}}
      if(step===1&&d.join!=="admin"){
        if(d.limit&&(!Number.isInteger(Number(d.limit))||Number(d.limit)<2))return "The player limit must be a whole number of 2 or more.";
        if(d.deadline&&new Date(d.deadline)<=new Date())return "Sign-ups must close at a time in the future.";
      }
      return "";
    }
    function wire(){
      $w("wCancel")&&($w("wCancel").onclick=()=>close());
      $w("wBack")&&($w("wBack").onclick=()=>{read();step--;render();});
      $w("wNext")&&($w("wNext").onclick=()=>{read();const m=validate();if(m){err(m);return;}step++;render();});
      ov.querySelectorAll('input[name=wType]').forEach(r=>r.addEventListener("change",()=>{$w("wTeamBox").classList.toggle("hidden",ov.querySelector('input[name=wType]:checked').value!=="team");}));
      $w("wMulti")&&($w("wMulti").onchange=()=>{$w("wMultiBox").classList.toggle("hidden",!$w("wMulti").checked);});
      ov.querySelectorAll('input[name=wJoin]').forEach(r=>r.addEventListener("change",()=>{$w("wSignup").classList.toggle("hidden",r.value==="admin"&&r.checked);}));
      ov.querySelectorAll('input[name=wFlow]').forEach(r=>r.addEventListener("change",()=>{read();$w("wizBody").querySelector(".tn-sum").outerHTML=summary();}));
      $w("wizBody").querySelectorAll("input[type=text],input:not([type]),textarea").forEach(i=>i.addEventListener("keydown",e=>{if(e.key==="Enter"&&i.tagName!=="TEXTAREA"){e.preventDefault();$w("wNext")?.click();}}));
      $w("wDraft")&&($w("wDraft").onclick=()=>submit(false));
      $w("wCreate")&&($w("wCreate").onclick=()=>submit(true));
    }
    async function submit(openNow){
      if(busy)return;read();const m=validate();if(m){err(m);return;}
      busy=true;ov.querySelectorAll("button").forEach(b=>b.disabled=true);err("");$w("wCreate")&&($w("wCreate").textContent="Creating…");
      const base=tournamentSlug(d.name.trim());
      const payload={name:d.name.trim(),slug:base,description:d.description.trim()||null,competition_type:d.type,format:d.format,status:"draft",visibility:d.see,registration_mode:d.join,registration_requires_approval:d.join!=="admin"&&d.approval,registration_deadline:d.join!=="admin"&&d.deadline?new Date(d.deadline).toISOString():null,participant_limit:d.join!=="admin"&&d.limit?Number(d.limit):null,score_workflow:d.flow,created_by:state.session.user.id};
      if(d.multi)payload.rules_json={team_size:Number(d.teamSize),games_per_fixture:Number(d.games)};
      let res=await client.from("tournament_tournaments").insert(payload).select("id").single();
      if(res.error&&res.error.code==="23505"){payload.slug=base.slice(0,64)+"-"+Math.random().toString(36).slice(2,6);res=await client.from("tournament_tournaments").insert(payload).select("id").single();}
      if(res.error){busy=false;ov.querySelectorAll("button").forEach(b=>b.disabled=false);err(res.error.message);$w("wCreate")&&($w("wCreate").textContent="Create and open sign-ups");return;}
      const id=res.data.id;
      // Simple formats get their stage now; entrants are lined up automatically when round 1 is generated.
      if(d.format!=="group_knockout")await client.rpc("tournament_admin_setup_stages",{p_tournament_id:id,p_group_count:4});
      if(openNow)await client.from("tournament_tournaments").update({status:"registration_open",updated_at:new Date().toISOString()}).eq("id",id).eq("status","draft");
      close();toast(openNow?"Tournament created and sign-ups are open.":"Draft saved. Open sign-ups when you are ready.");
      await loadTournaments();await openTournament(id);
    }
    render();
  }
  $("tnCreateBtn").addEventListener("click",openTnWizard);
  // Group setup dialog: how many groups, and how players are split. Resolves to {groups,random} or null.
  function askGroups(confirmed){
    return new Promise(resolve=>{
      const ov=document.createElement("div");ov.className="modal-overlay";
      ov.innerHTML='<div class="modal-box" role="dialog" aria-modal="true"><h3>Set up groups</h3><p class="small">'+confirmed+' confirmed player'+(confirmed===1?"":"s")+'. Each group needs at least two.</p>'
        +'<label>Number of groups (2 to 8)<input id="agN" type="number" min="2" max="8" value="'+Math.min(8,Math.max(2,Math.min(4,Math.floor(confirmed/2))))+'"></label>'
        +'<fieldset class="tn-set"><legend>How are players split?</legend><div class="tn-opts">'
        +tnOpt("agMode","order","In sign-up order","Players are dealt into the groups one by one, so each group gets an even spread.",true)
        +tnOpt("agMode","random","Random draw","Players are placed in the groups at random. You can redraw until fixtures are generated.",false)+'</div></fieldset>'
        +'<div class="toolbar"><button type="button" class="primary" id="agOk">Set up groups</button><button type="button" class="secondary" id="agCancel">Cancel</button></div><div class="status" id="agErr" role="alert"></div></div>';
      document.body.appendChild(ov);
      const close=v=>{ov.remove();resolve(v);};
      ov.querySelector("#agCancel").onclick=()=>close(null);
      ov.addEventListener("click",e=>{if(e.target===ov)close(null);});
      ov.querySelector("#agOk").onclick=()=>{
        const n=Number(ov.querySelector("#agN").value);
        if(!Number.isInteger(n)||n<2||n>8){ov.querySelector("#agErr").textContent="Enter a whole number from 2 to 8.";return;}
        if(confirmed<n*2){ov.querySelector("#agErr").textContent="You need at least "+(n*2)+" confirmed players for "+n+" groups.";return;}
        close({groups:n,random:ov.querySelector("input[name=agMode]:checked").value==="random"});
      };
    });
  }
  // Small text/number prompt dialog. Resolves to the entered string, or null if cancelled.
  function askText(o){
    return new Promise(resolve=>{
      const ov=document.createElement("div");ov.className="modal-overlay";
      ov.innerHTML='<div class="modal-box" role="dialog" aria-modal="true"><h3>'+esc(o.title)+'</h3>'+(o.text?'<p class="small">'+esc(o.text)+'</p>':'')+'<label>'+esc(o.label)+'<input id="atInput" type="'+(o.type||"text")+'"'+(o.min!=null?' min="'+o.min+'"':'')+(o.max!=null?' max="'+o.max+'"':'')+' maxlength="100" value="'+esc(o.value||"")+'" placeholder="'+esc(o.placeholder||"")+'"></label><div class="toolbar"><button type="button" class="primary" id="atOk">'+esc(o.confirmText||"Continue")+'</button><button type="button" class="secondary" id="atCancel">Cancel</button></div><div class="status" id="atErr" role="alert"></div></div>';
      document.body.appendChild(ov);
      const inp=ov.querySelector("#atInput");inp.focus();inp.select();
      const close=v=>{ov.remove();resolve(v);};
      const ok=()=>{const v=inp.value.trim();const m=o.validate?o.validate(v):"";if(m){ov.querySelector("#atErr").textContent=m;return;}close(v);};
      ov.querySelector("#atCancel").onclick=()=>close(null);
      ov.querySelector("#atOk").onclick=ok;
      inp.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();ok();}else if(e.key==="Escape")close(null);});
      ov.addEventListener("click",e=>{if(e.target===ov)close(null);});
    });
  }
  async function publishTournament(id){
    if(!state.tnAdmin)return;
    const {error}=await client.from("tournament_tournaments").update({status:"registration_open",updated_at:new Date().toISOString()}).eq("id",id).eq("status","draft");
    if(error){status("tournamentStatus",error.message,"error");return;}
    toast("Registration opened.");await loadTournaments();
  }
  const fmtDeadline=d=>new Date(d).toLocaleString([],{dateStyle:"medium",timeStyle:"short"});
  const toLocalInput=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  // Date/time picker dialog. Resolves to an ISO string, "" (no deadline) or null (cancelled).
  function askDeadline(opts){
    return new Promise(resolve=>{
      const ov=document.createElement("div");ov.className="modal-overlay";
      ov.innerHTML='<div class="modal-box" role="dialog" aria-modal="true"><h3>'+esc(opts.title)+'</h3><p class="small">'+esc(opts.text||"")+'</p>'
        +'<label>Deadline<input type="datetime-local" id="dlInput" value="'+esc(opts.defaultValue||toLocalInput(new Date(Date.now()+7*864e5)))+'"></label>'
        +(opts.allowNone?'<label class="check-row"><input type="checkbox" id="dlNone"> No deadline</label>':'')
        +'<div class="toolbar"><button type="button" class="primary" id="dlOk">'+esc(opts.confirmText||"Save")+'</button><button type="button" class="secondary" id="dlCancel">Cancel</button></div><div class="status" id="dlErr"></div></div>';
      document.body.appendChild(ov);
      const close=v=>{ov.remove();resolve(v);};
      ov.querySelector("#dlCancel").onclick=()=>close(null);
      ov.addEventListener("click",e=>{if(e.target===ov)close(null);});
      ov.querySelector("#dlOk").onclick=()=>{
        if(ov.querySelector("#dlNone")?.checked)return close("");
        const v=ov.querySelector("#dlInput").value,d=new Date(v);
        if(!v||isNaN(d)){ov.querySelector("#dlErr").textContent="Choose a date and time"+(opts.allowNone?", or tick No deadline.":".");return;}
        if(d<=new Date()){ov.querySelector("#dlErr").textContent="The deadline must be in the future.";return;}
        close(d.toISOString());
      };
    });
  }
  // ---- Tournament presentation helpers ----
  var tnFilter="live",tnOpen=null,tnRows=[],tnCounts={},tnShowHidden=false;
  const TN_ENDED=["completed","archived","cancelled"];
  const TN_STATE={draft:["Draft",""],registration_open:["Registration open","open"],registration_closed:["Registration closed",""],in_progress:["Live","live"],paused:["Paused",""],completed:["Finished","done"],archived:["Archived","done"],cancelled:["Cancelled","done"]};
  const TN_FORMAT={round_robin:"Round robin",knockout:"Knockout",group_knockout:"Groups + knockout",swiss:"Swiss"};
  const TN_FLOW={participant_admin:"Players submit, admin approves",admin_entered:"Admin enters scores",participant_opponent_admin:"Players submit, opponent confirms, admin approves"};
  const TN_MATCH={pending_result:"Awaiting admin approval",pending_confirmation:"Awaiting opponent confirmation",disputed:"Under admin review",postponed:"Postponed",cancelled:"Cancelled"};
  function tnCategory(t){return t.status==="draft"?"drafts":t.status==="archived"?"archived":["completed","cancelled"].includes(t.status)?"finished":"live";}
  function tnStateHtml(st){const x=TN_STATE[st]||[String(st).replaceAll("_"," "),""];return '<span class="tn-state '+x[1]+'">'+esc(x[0])+'</span>';}
  // ---- Profile pictures: tiny JPEGs in the public "avatars" bucket, looked up by id, user id or name ----
  function paintDbAvatar(){
    const el=$("dbAvatar");if(!el)return;
    const name=state.player?.display_name||"";
    el.textContent=initials(name||"?");
    const u=avUrl({uid:state.session?.user?.id,name});
    el.style.backgroundImage=u?"url('"+u+"')":"";
    el.toggleAttribute("data-av",!!u);
    const rm=$("dbPhotoRemove");if(rm)rm.hidden=!u;
  }
  // Shrink to a 192px square JPEG (about 8-15 KB) before upload so storage stays tiny.
  function shrinkAvatar(file){
    return new Promise((resolve,reject)=>{
      const img=new Image(),url=URL.createObjectURL(file);
      img.onload=()=>{
        URL.revokeObjectURL(url);
        const side=Math.min(img.width,img.height),size=192,c=document.createElement("canvas");
        c.width=c.height=size;
        c.getContext("2d").drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,size,size);
        c.toBlob(b=>b?resolve(b):reject(new Error("Could not process this image.")),"image/jpeg",0.78);
      };
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("That file is not a readable image."));};
      img.src=url;
    });
  }
  async function changePhoto(file){
    if(!file||!state.session||!state.player)return;
    const msg=$("dbPhotoMsg");msg.textContent="Uploading…";
    try{
      if(!/^image\//.test(file.type))throw new Error("Choose an image file.");
      const blob=await shrinkAvatar(file);
      const path=state.session.user.id+"/avatar.jpg";
      const up=await client.storage.from("avatars").upload(path,blob,{upsert:true,contentType:"image/jpeg",cacheControl:"3600"});
      if(up.error)throw up.error;
      const r=await client.rpc("set_my_avatar",{p_set:true});if(r.error)throw r.error;
      await ensureAvatars(true);paintDbAvatar();msg.textContent="Photo updated.";toast("Profile photo updated.");
    }catch(e){msg.textContent=e.message||"Could not upload the photo.";}
  }
  async function removePhoto(){
    if(!state.session)return;const msg=$("dbPhotoMsg");msg.textContent="Removing…";
    try{
      await client.storage.from("avatars").remove([state.session.user.id+"/avatar.jpg"]);
      const r=await client.rpc("set_my_avatar",{p_set:false});if(r.error)throw r.error;
      await ensureAvatars(true);paintDbAvatar();msg.textContent="Photo removed.";
    }catch(e){msg.textContent=e.message||"Could not remove the photo.";}
  }
  var avMap={id:{},uid:{},name:{}},avP=null;
  function avKey(n){return String(n||"").trim().replace(/\s+/g," ").toLowerCase();}
  function ensureAvatars(force){
    if(!client)return Promise.resolve();
    if(avP&&!force)return avP;
    avP=(async()=>{try{
      const {data}=await client.from("player_avatars").select("id,user_id,display_name,avatar_updated_at");
      const m={id:{},uid:{},name:{}};
      // Build the photo map straight away; each picture then loads only where it is shown
      // (waiting for every photo first made profiles slow and pulled every avatar from storage).
      (data||[]).forEach(r=>{const u=client.storage.from("avatars").getPublicUrl(r.user_id+"/avatar.jpg").data.publicUrl+"?v="+encodeURIComponent(r.avatar_updated_at);m.id[r.id]=u;m.uid[r.user_id]=u;m.name[avKey(r.display_name)]=u;});
      avMap=m;
    }catch(e){console.warn("Avatars unavailable",e);}})();
    return avP;
  }
  function avUrl(o){o=o||{};return (o.id&&avMap.id[o.id])||(o.uid&&avMap.uid[o.uid])||avMap.name[avKey(o.name)]||"";}
  function av(name,o){const u=avUrl(Object.assign({name},o));return u?' data-av="1" style="background-image:url(\''+esc(u)+'\')"':'';}

  // ================= Head to Head + club legends =================
  var h2hReady=false;
  function nameOf(p){return p?p.display_name:"";}
  function avBig(name,id,cls){return '<span class="'+cls+'" aria-hidden="true"'+av(name,{id:id})+'>'+esc(initials(name))+'</span>';}
  async function loadH2hPage(){
    if(!client)return;
    $("legendsMonth").value=$("legendsMonth").value||monthNow;
    await ensureAvatars();
    if(!h2hReady){
      const {data}=await client.from("active_player_directory").select("id,display_name").order("display_name");
      state.h2hPlayers=data||[];
      const opts='<option value="">Choose player</option>'+state.h2hPlayers.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+'</option>').join("");
      $("h2hA").innerHTML=opts;$("h2hB").innerHTML=opts;
      if(state.player&&state.player.active)$("h2hA").value=state.player.id;
      h2hReady=true;
    }
    renderH2h();loadLegends();
  }
  let h2hSrc="all";
  async function renderH2h(){
    const a=$("h2hA").value,b=$("h2hB").value,box=$("h2hResult");
    const P=id=>(state.h2hPlayers||[]).find(p=>p.id===id);
    if(!a||!b||a===b){
      box.innerHTML='<div class="h2h-empty"><b>'+(a&&a===b?"Pick two different players.":"Choose two players to start the rivalry.")+'</b><span>Every result between them shows up here: league, extra friendlies and tournament games.</span></div>';return;
    }
    box.innerHTML=skel("cards");
    let {data,error}=await client.rpc("get_head_to_head_all",{p_a:a,p_b:b});
    if(error){const r=await client.rpc("get_head_to_head",{p_a:a,p_b:b});data=(r.data||[]).map(m=>Object.assign({source:"league",label:"League"},m));error=r.error;}
    if(error){box.innerHTML='<div class="h2h-empty"><b>Could not load this rivalry.</b><span>'+esc(error.message)+'</span></div>';return;}
    const allMs=data||[],isFr=m=>m.source==="league"||m.source==="extra",cnt={all:allMs.length,friendly:allMs.filter(isFr).length,tournament:allMs.filter(m=>m.source==="tournament").length,academy:allMs.filter(m=>m.source==="academy").length};
    if(!cnt[h2hSrc])h2hSrc="all";
    const A=nameOf(P(a)),B=nameOf(P(b)),ms=allMs.filter(m=>h2hSrc==="all"||(h2hSrc==="friendly"?isFr(m):m.source===h2hSrc));
    const chips=allMs.length&&[cnt.friendly,cnt.tournament,cnt.academy].filter(Boolean).length>1?'<div class="h2h-src" role="tablist" aria-label="Which matches">'+[["all","All"],["friendly","Friendlies"],["tournament","Tournaments"],["academy","Main v Academy"]].filter(([k])=>k==="all"||cnt[k]).map(([k,l])=>'<button type="button" role="tab" aria-selected="'+(k===h2hSrc)+'" class="'+(k===h2hSrc?'on':'')+'" data-h2h-src="'+k+'">'+l+' <i>'+cnt[k]+'</i></button>').join("")+'</div>':'';
    const n=ms.length;
    const t={w:[0,0],gf:[0,0],cs:[0,0],big:[0,0],d:0,streak:[0,0]};
    let run=[0,0];
    // oldest first for streaks; ms arrives newest first
    [...ms].reverse().forEach(m=>{
      t.gf[0]+=m.a_goals;t.gf[1]+=m.b_goals;
      if(m.b_goals===0)t.cs[0]++;if(m.a_goals===0)t.cs[1]++;
      if(m.a_goals>m.b_goals){t.w[0]++;run[0]++;run[1]=0;t.big[0]=Math.max(t.big[0],m.a_goals-m.b_goals);}
      else if(m.a_goals<m.b_goals){t.w[1]++;run[1]++;run[0]=0;t.big[1]=Math.max(t.big[1],m.b_goals-m.a_goals);}
      else{t.d++;run=[0,0];}
      t.streak[0]=Math.max(t.streak[0],run[0]);t.streak[1]=Math.max(t.streak[1],run[1]);
    });
    const pct=v=>n?Math.round(v/n*100):0;
    const share=[pct(t.w[0]),pct(t.d),pct(t.w[1])];
    // keep the three segments adding to 100
    share[1]=Math.max(0,100-share[0]-share[2]);
    const lead=t.w[0]===t.w[1]?-1:(t.w[0]>t.w[1]?0:1);
    const names=[A,B];
    let verdict;
    if(!n)verdict={t:"No clashes on record",s:"Somebody has to start this rivalry. Play it, submit it, settle it."};
    else if(lead===-1)verdict=t.d>=Math.max(t.w[0],t.w[1])?{t:"The draw merchants",s:"Nobody can separate them. "+t.d+" draw"+(t.d===1?"":"s")+" in "+n+" meetings."}:{t:"Dead level",s:t.w[0]+" wins each. The next meeting decides who gets bragging rights."};
    else{
      const W=names[lead],L=names[1-lead],w=t.w[lead],l=t.w[1-lead];
      if(n>=3&&l===0)verdict={t:W+" owns "+L,s:"Unbeaten in "+n+" meetings. "+L+" is still waiting for a first win."};
      else if(w>=2*l&&n>=3)verdict={t:W+" is in "+L+"'s head",s:w+" wins to "+l+". "+L+" needs a miracle, or at least a plan."};
      else verdict={t:W+" holds the edge",s:w+"–"+l+" in wins. "+L+" will want revenge."};
    }
    const last=ms[0];
    const lastTxt=last?'Last meeting: '+esc(A)+' '+last.a_goals+'–'+last.b_goals+' '+esc(B)+' · '+prettyDate(last.match_date):'';
    const row=(label,x,y,fmt)=>{
      const f=fmt||(v=>v),tot=(Number(x)+Number(y))||1;
      const xw=x>y?"lead":"",yw=y>x?"lead":"";
      return '<div class="h2h-row"><b class="'+xw+'">'+esc(f(x))+'</b><div class="h2h-meter"><i style="width:'+Math.round(Number(x)/tot*100)+'%"></i><u style="width:'+Math.round(Number(y)/tot*100)+'%"></u><span>'+esc(label)+'</span></div><b class="'+yw+'">'+esc(f(y))+'</b></div>';
    };
    const avg=g=>n?(g/n).toFixed(2):"0.00";
    const form=side=>ms.slice(0,5).map(m=>{
      const x=side?m.b_goals:m.a_goals,y=side?m.a_goals:m.b_goals;
      return '<i class="fm '+(x>y?'w':x<y?'l':'d')+'">'+(x>y?'W':x<y?'L':'D')+'</i>';
    }).join("")||'<em>—</em>';
    box.innerHTML=chips+
      '<div class="h2h-arena">'+
        '<div class="h2h-side h2h-left link-player'+(lead===0?' is-lead':'')+'" data-player="'+esc(a)+'">'+avBig(A,a,"h2h-av")+'<b class="h2h-name">'+esc(A)+'</b><span class="h2h-wins">'+t.w[0]+'<small>wins</small></span><span class="h2h-form">'+form(0)+'</span></div>'+
        '<div class="h2h-mid"><span class="h2h-vs">VS</span><span class="h2h-played">'+n+' meeting'+(n===1?'':'s')+'</span></div>'+
        '<div class="h2h-side h2h-right link-player'+(lead===1?' is-lead':'')+'" data-player="'+esc(b)+'">'+avBig(B,b,"h2h-av")+'<b class="h2h-name">'+esc(B)+'</b><span class="h2h-wins">'+t.w[1]+'<small>wins</small></span><span class="h2h-form">'+form(1)+'</span></div>'+
      '</div>'+
      (n?'<div class="h2h-share" role="img" aria-label="Win share"><i class="s-a" style="width:'+share[0]+'%"></i><i class="s-d" style="width:'+share[1]+'%"></i><i class="s-b" style="width:'+share[2]+'%"></i></div>'+
         '<div class="h2h-share-key"><span>'+esc(A)+' '+share[0]+'%</span><span>Draws '+share[1]+'%</span><span>'+esc(B)+' '+share[2]+'%</span></div>':'')+
      '<div class="h2h-verdict"><b>'+esc(verdict.t)+'</b><span>'+esc(verdict.s)+'</span>'+(lastTxt?'<small>'+lastTxt+'</small>':'')+'</div>'+
      (n?'<div class="h2h-stats">'+
        row("Wins",t.w[0],t.w[1])+row("Goals scored",t.gf[0],t.gf[1])+row("Goals per match",avg(t.gf[0]),avg(t.gf[1]),v=>v)+
        row("Clean sheets",t.cs[0],t.cs[1])+row("Biggest win (margin)",t.big[0],t.big[1],v=>v?"+"+v:"—")+row("Best winning run",t.streak[0],t.streak[1])+
      '</div>'+
      '<h3 class="h2h-hist-title">Match history</h3><div class="h2h-hist">'+ms.map(m=>{
        const r=m.a_goals>m.b_goals?"a":m.a_goals<m.b_goals?"b":"d";
        return '<div class="h2h-m r-'+r+'"><span class="d">'+prettyDate(m.match_date)+'<em class="h2h-tag t-'+esc(m.source||"league")+'">'+esc(m.label||"League")+'</em></span><span class="n l'+(r==="a"?' win':'')+'">'+esc(A)+'</span><span class="sc">'+m.a_goals+' – '+m.b_goals+'</span><span class="n r'+(r==="b"?' win':'')+'">'+esc(B)+'</span></div>';
      }).join("")+'</div>':'');
    box.querySelectorAll("[data-h2h-src]").forEach(x=>x.addEventListener("click",()=>{h2hSrc=x.dataset.h2hSrc;renderH2h();}));
  }
  $("h2hA").addEventListener("change",renderH2h);
  $("h2hB").addEventListener("change",renderH2h);
  $("h2hSwap").addEventListener("click",()=>{const x=$("h2hA").value;$("h2hA").value=$("h2hB").value;$("h2hB").value=x;renderH2h();});
  $("legendsMonth").addEventListener("change",loadLegends);



  // ---- date + rank-movement helpers ----
  function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x;}
  function ymd(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
  // rank now vs rank a week ago; null map when there is nothing to compare against
  function rankMoves(now,prev){
    const m={};
    if(!now||!prev||!prev.some(r=>Number(r.matches_played)>0))return m;
    // last week's list still holds players with no matches yet; renumber among players who had played
    const pm={};prev.filter(r=>Number(r.matches_played)>0).sort((a,b)=>Number(a.rank)-Number(b.rank)).forEach((r,i)=>pm[r.player_id]={matches_played:r.matches_played,rank:i+1});
    now.forEach(r=>{
      const p=pm[r.player_id];
      if(!p||Number(p.matches_played)===0){m[r.player_id]=Number(r.matches_played)>0?{isNew:true}:null;return;}
      m[r.player_id]={d:Number(p.rank)-Number(r.rank)};
    });
    return m;
  }
  function moveHtml(x){
    if(!x)return "";
    if(x.isNew)return '<i class="mv new" title="New in the table this week">NEW</i>';
    if(x.d>0)return '<i class="mv up" title="Up '+x.d+' since last week">▲'+x.d+'</i>';
    if(x.d<0)return '<i class="mv down" title="Down '+(-x.d)+' since last week">▼'+(-x.d)+'</i>';
    return '<i class="mv same" title="No change since last week">–</i>';
  }
  function timeAgo(iso){
    const s=Math.max(1,Math.round((Date.now()-new Date(iso).getTime())/1000));
    if(s<60)return "just now";if(s<3600)return Math.floor(s/60)+"m ago";if(s<86400)return Math.floor(s/3600)+"h ago";
    if(s<604800)return Math.floor(s/86400)+"d ago";return prettyDate(String(iso).slice(0,10));
  }

  // ================= Auto-written stories (EN + BN templates) =================
  var artLang=(function(){try{return localStorage.getItem("bpc_lang")==="bn"?"bn":"en";}catch(e){return "en";}})();
  var storyHome=[],adminArticles=[],adminArtTab="draft";
  const BN_ORD={1:"১ম",2:"২য়",3:"৩য়",4:"৪র্থ",5:"৫ম",6:"৬ষ্ঠ",7:"৭ম",8:"৮ম",9:"৯ম",10:"১০ম"};
  const ordEn=n=>{const v=n%100;if(v>=11&&v<=13)return n+"th";return n+({1:"st",2:"nd",3:"rd"}[n%10]||"th");};
  const ordL=(n,l)=>l==="bn"?(BN_ORD[n]||(Number(n).toLocaleString("bn-BD")+"তম")):ordEn(n);
  const numL=(n,l)=>l==="bn"?Number(n).toLocaleString("bn-BD"):String(n);
  const hashSeed=s=>{let h=0;for(const c of String(s))h=(h*31+c.charCodeAt(0))|0;return Math.abs(h);};
  const STORY_TAGS={en:{thrashing:"Big win",thriller:"Goal fest",upset:"Upset",nemesis:"Hoodoo broken",streak_end:"Run ended",milestone:"Milestone"},
                    bn:{thrashing:"বড় জয়",thriller:"গোলের উৎসব",upset:"চমক",nemesis:"অভিশাপ কাটল",streak_end:"ধারা থামল",milestone:"মাইলফলক"}};
  function articleText(art,l){
    const f=art.facts||{},h=f.h2h||{},seed=hashSeed(art.id);
    const pick=(arr,k)=>arr[(seed+(k||0))%arr.length];
    const n=x=>numL(x,l),bn=l==="bn";
    const A=f.a.name,B=f.b.name;
    const win=f.winner==="a"?f.a:f.winner==="b"?f.b:null,los=f.winner==="a"?f.b:f.winner==="b"?f.a:null;
    const W=win?win.name:A,L=los?los.name:B;
    const wg=win?win.goals:f.a.goals,lg=los?los.goals:f.b.goals;
    const dt=new Date(f.date+"T12:00:00").toLocaleDateString(bn?"bn-BD":"en-GB",{day:"numeric",month:"long"});
    const sc=n(wg)+"–"+n(lg),margin=f.margin,total=f.total;
    const avg=f.avg_total!=null?Number(f.avg_total).toLocaleString(bn?"bn-BD":"en",{minimumFractionDigits:1,maximumFractionDigits:1}):null;
    // head-to-head sentence, from the point of view of (x, y)
    const h2hLine=(x,y,xw,yw)=>{
      const pl=Number(h.played||0);
      if(!f.b.id)return "";
      if(!pl)return bn?"এটি ছিল তাদের প্রথম গণনাকৃত মুখোমুখি।":"It was their first counted meeting.";
      const dr=Number(h.draws||0);
      return bn?"আগের "+n(pl)+"টি গণনাকৃত ম্যাচে "+x+" জিতেছে "+n(xw)+"টি, "+y+" "+n(yw)+"টি"+(dr?", আর ড্র "+n(dr)+"টি।":"।")
               :"In their "+pl+" earlier counted meeting"+(pl===1?"":"s")+", "+x+" has won "+xw+" and "+y+" "+yw+(dr?", with "+dr+" drawn.":".");
    };
    const winnerSideWins=win?(f.winner==="a"?h.a_wins:h.b_wins):h.a_wins,loserSideWins=win?(f.winner==="a"?h.b_wins:h.a_wins):h.b_wins;
    const rankLine=()=>{
      if(win&&los&&win.rank&&los.rank&&Number(win.mp)>0&&Number(los.mp)>0)
        return bn?"ম্যাচের আগে টেবিলে "+W+" ছিল "+ordL(win.rank,l)+" স্থানে, আর "+L+" ছিল "+ordL(los.rank,l)+" স্থানে।"
                 :"Before the match, "+W+" sat "+ordL(win.rank,l)+" in the table and "+L+" "+ordL(los.rank,l)+".";
      return "";
    };
    const subj=f.subject||null,S=subj?subj.name:"";
    const sIsA=subj&&subj.id===f.a.id;
    const sg=subj?(sIsA?f.a.goals:f.b.goals):0,og=subj?(sIsA?f.b.goals:f.a.goals):0,O=subj?(sIsA?B:A):"";
    let H,ST,P=[];
    switch(art.kind){
      case "thrashing":
        H=bn?pick([L+"-কে "+sc+" গোলে উড়িয়ে দিল "+W,W+"-এর গোলবন্যা: "+L+" "+n(margin)+" গোলে পিছিয়ে",L+"-কে "+n(margin)+" গোলের শিক্ষা দিল "+W]):pick([W+" routs "+L+" "+sc,sc+": "+W+" runs riot against "+L,W+" hands "+L+" a "+margin+"-goal lesson"]);
        ST=bn?dt+"-এর ম্যাচে "+n(margin)+" গোলের ব্যবধান: বন্ধুত্বপূর্ণ ম্যাচ হয়ে উঠল দাপুটে জয়ের গল্প।":"A "+margin+"-goal gap on "+dt+" turned a friendly into a statement.";
        P=[bn?dt+" তারিখে "+W+" কোনো সন্দেহ রাখেনি। "+L+"-কে "+sc+" ব্যবধানে হারিয়েছে তারা। BPC-র বন্ধুত্বপূর্ণ ম্যাচে "+n(margin)+" গোলের ব্যবধান তুলনামূলক বিরল।"
              :W+" left no doubt on "+dt+", beating "+L+" "+sc+". A margin of "+margin+" goals is uncommon in BPC friendlies and this one was never in question.",
           h2hLine(W,L,winnerSideWins,loserSideWins),rankLine(),
           bn?pick([L+" নিশ্চয়ই প্রতিশোধ চাইবে, আর "+W+" প্রস্তুত থাকবে।","খুব শিগগিরই "+L+"-এর পক্ষ থেকে রিভেঞ্জ ম্যাচের দাবি আসতে পারে।"],1)
             :pick(["Expect "+L+" to ask for a rematch. "+W+" will be ready.","Do not be surprised if "+L+" asks for a return fixture very soon."],1)];
        break;
      case "thriller":
        H=win?(bn?pick([n(total)+" গোলের থ্রিলারে জিতল "+W,W+" "+sc+" "+L+": গোলের উৎসব"]):pick([total+" goals! "+W+" edges a thriller with "+L,W+" "+sc+" "+L+": a goal feast"]))
             :(bn?n(total)+" গোল, তবু বিজয়ী নেই: "+A+" আর "+B+"-র ড্র":total+" goals and no winner: "+A+" and "+B+" share the spoils");
        ST=avg?(bn?"এক ম্যাচে "+n(total)+" গোল, যেখানে ক্লাবের গড় ম্যাচপ্রতি "+avg+"।":total+" goals in one match, against a club average of "+avg+" per game."):(bn?dt+"-এর ম্যাচে গোলের ছড়াছড়ি।":"A match full of goals on "+dt+".");
        P=[win?(bn?dt+" তারিখে "+W+" "+L+"-কে "+sc+" গোলে হারিয়েছে, ম্যাচজুড়ে গোলের ছড়াছড়ি ছিল। মোট গোল "+n(total)+"টি।":W+" beat "+L+" "+sc+" on "+dt+" in a match where the goals never stopped. "+total+" goals were scored in total.")
              :(bn?dt+" তারিখে "+A+" ও "+B+" "+n(f.a.goals)+"–"+n(f.b.goals)+" গোলে ড্র করেছে; ম্যাচজুড়ে গোলের ছড়াছড়ি ছিল।":A+" and "+B+" drew "+f.a.goals+"–"+f.b.goals+" on "+dt+" in a match where the goals never stopped."),
           avg?(bn?"ক্লাবের গড় ম্যাচপ্রতি "+avg+" গোল, তাই এই ম্যাচ স্বাভাবিকের চেয়ে অনেক বেশি গোলের ছিল।":"The club average is "+avg+" goals per match, so this one ran well above the usual pace."):"",
           h2hLine(W,L,winnerSideWins,loserSideWins),
           bn?"পরের দেখায় ডিফেন্ডারদের একটু বাড়তি মনোযোগ দিতে হবে।":"Defences will want a word with themselves before the next meeting."];
        break;
      case "upset":
        H=bn?pick(["চমক! "+L+"-কে হারিয়ে দিল "+W,"শীর্ষ তিনের "+L+"-কে হারাল "+W,"অঘটন: "+W+"-র কাছে হার "+L+"-এর"]):pick(["Upset! "+W+" stuns "+L,W+" topples top-three "+L,"Shock result: "+W+" beats "+L]);
        ST=bn?"টেবিলে "+n(f.np)+" জনের মধ্যে "+ordL(win.rank,l)+" স্থানে থেকেও "+ordL(los.rank,l)+" স্থানের "+L+"-কে হারাল "+W+"।":ordL(win.rank,l)+" of "+f.np+" in the table, "+W+" took down "+ordL(los.rank,l)+"-placed "+L+".";
        P=[bn?dt+" তারিখে "+W+" মাসের অন্যতম চমকপ্রদ ফল করেছে, "+L+"-কে "+sc+" গোলে হারিয়ে। ম্যাচের আগে টেবিলে "+W+" ছিল "+ordL(win.rank,l)+" আর "+L+" "+ordL(los.rank,l)+"।"
              :W+" pulled off one of the results of the month on "+dt+", beating "+L+" "+sc+". Before the match "+W+" was "+ordL(win.rank,l)+" in the table and "+L+" was "+ordL(los.rank,l)+".",
           h2hLine(W,L,winnerSideWins,loserSideWins),
           bn?"এমন ফলই টেবিলকে জীবন্ত রাখে: র‍্যাংকিং যা-ই হোক, কেউ নিরাপদ নয়।":"Results like this keep the table honest: nobody is safe, whatever their ranking."];
        break;
      case "nemesis":
        H=bn?pick(["অবশেষে "+L+"-কে হারাল "+W,"অভিশাপ কাটল: "+L+"-র বিপক্ষে প্রথম জয় "+W+"-র",L+"-র বিপক্ষে অপেক্ষার অবসান "+W+"-র"]):pick([W+" finally beats "+L,"Hoodoo broken: "+W+" beats "+L+" at last",W+" ends the wait against "+L]);
        ST=bn?n(f.n)+"টি ম্যাচ জয়হীন থাকার পর "+dt+" তারিখে জয়ের দেখা পেল "+W+"।":"After "+f.n+" meetings without a win, "+W+" got there on "+dt+".";
        P=[bn?dt+" তারিখে "+W+" "+L+"-কে "+sc+" গোলে হারিয়েছে। আগের "+n(f.n)+"টি মুখোমুখিতে জয় ছিল না তাদের।":W+" beat "+L+" "+sc+" on "+dt+", their first win in the fixture after "+f.n+" previous meetings without one.",
           bn?"এতদিন ম্যাচআপে "+L+"-এরই নিয়ন্ত্রণ ছিল; এখন তারা আগের অবস্থা ফেরাতে চাইবে।":L+" had been in control of this matchup and will want the old order back.",
           bn?"প্রতিটি প্রতিদ্বন্দ্বিতার একটি মোড় দরকার। এটি হয়তো সেই মোড়।":"Every rivalry needs a turning point. This might be it."];
        break;
      case "streak_end": {
        const lost=sg<og;
        H=lost?(bn?pick([S+"-এর "+n(f.n)+" ম্যাচের জয়ের ধারা থামাল "+O,"ধারা শেষ: টানা "+n(f.n)+" জয়ের পর থামল "+S]):pick([O+" ends "+S+"'s "+f.n+"-match winning run","The run is over: "+S+" stopped after "+f.n+" wins"]))
            :(bn?S+"-কে রুখে দিয়ে "+n(f.n)+" ম্যাচের জয়ের ধারা থামাল "+O:O+" holds "+S+" and ends a "+f.n+"-match winning run");
        ST=bn?dt+"-এর আগে টানা "+n(f.n)+"টি ম্যাচ জিতেছিল "+S+"।":S+" had won "+f.n+" in a row before "+dt+".";
        P=[lost?(bn?"টানা "+n(f.n)+"টি ম্যাচ জেতার পর "+dt+" তারিখে "+O+"-এর কাছে "+n(og)+"–"+n(sg)+" গোলে হারল "+S+"। ধারা শেষ।":S+" had won "+f.n+" matches in a row, but on "+dt+" "+O+" won "+og+"–"+sg+". The run is over.")
                :(bn?"টানা "+n(f.n)+"টি ম্যাচ জেতার পর "+dt+" তারিখে "+O+"-র সাথে "+n(sg)+"–"+n(og)+" গোলে ড্র করল "+S+"।":S+" had won "+f.n+" matches in a row, but on "+dt+" drew "+sg+"–"+og+" with "+O+"."),
           h2hLine(S,O,sIsA?h.a_wins:h.b_wins,sIsA?h.b_wins:h.a_wins),
           bn?"এমন ধারা সহজে আসে না; এখন নতুন করে শুরু করতে হবে "+S+"-কে।":"Runs like that do not come easily, and now "+S+" has to start another."];
        break;}
      case "milestone": {
        const res=sg>og?(bn?O+"-কে "+n(sg)+"–"+n(og)+" গোলে হারিয়ে":"beating "+O+" "+sg+"–"+og):sg===og?(bn?O+"-র সাথে "+n(sg)+"–"+n(og)+" গোলে ড্র করে":"drawing "+sg+"–"+og+" with "+O):(bn?O+"-র কাছে "+n(sg)+"–"+n(og)+" গোলে হেরে":"losing "+sg+"–"+og+" to "+O);
        H=bn?pick([n(f.n)+"তম ম্যাচে "+S,S+"-এর মাইলফলক: "+n(f.n)+"টি গণনাকৃত ম্যাচ"]):pick([S+" reaches "+f.n+" counted matches","Milestone for "+S+": match number "+f.n]);
        ST=bn?n(f.n)+"টি গণনাকৃত BPC ম্যাচ, আর এখনও চলছে।":f.n+" counted BPC matches and still going.";
        P=[bn?dt+" তারিখে "+S+" BPC লিগে "+n(f.n)+"তম ম্যাচ খেলেছে — "+res+"।":"On "+dt+", "+S+" played match number "+f.n+" in the BPC league, "+res+".",
           bn?"এমন নিয়মিত অংশগ্রহণই ক্লাবের টেবিলকে সচল রাখে।":"That kind of regular showing is what keeps the club table moving."];
        break;}
      default: H=A+" "+f.a.goals+"–"+f.b.goals+" "+B;ST="";P=[];
    }
    const out={headline:H,standfirst:ST,paras:P.filter(Boolean),tag:(STORY_TAGS[l]||STORY_TAGS.en)[art.kind]||""};
    const ed=art.edited&&art.edited[l];
    if(ed){if(ed.headline)out.headline=ed.headline;if(ed.standfirst!=null)out.standfirst=ed.standfirst;if(Array.isArray(ed.body)&&ed.body.length)out.paras=ed.body;}
    return out;
  }
  // The player a story is about: its subject, else the winner, else the first player.
  function storyHero(art){
    const f=art.facts;
    if(f.subject&&f.subject.name)return f.subject;
    return f.winner==="b"?f.b:f.a;
  }
  function storyArt(art){
    const p=storyHero(art);
    return '<div class="st-pair">'+avBig(p.name,p.id,"st-av st-av-lg")+'</div>';
  }
  function storyChips(art,l){
    const f=art.facts,p=storyHero(art),bn=l==="bn",o=[];
    const k=art.kind;
    if(k==="thrashing"&&f.margin)o.push((bn?"ব্যবধান ":"Margin ")+numL(f.margin,l));
    else if(k==="thriller"&&f.total)o.push((bn?"মোট গোল ":"Goals ")+numL(f.total,l));
    else if((k==="streak_end"||k==="nemesis")&&f.n)o.push((bn?"ধারা ":"Streak ")+numL(f.n,l));
    else if(k==="upset"&&f.n)o.push((bn?"র‍্যাংকের ব্যবধান ":"Rank gap ")+numL(Math.abs((f.a.rank||0)-(f.b.rank||0)),l));
    if(p&&p.mp)o.push((bn?"ম্যাচ ":"MP ")+numL(p.mp,l));
    if(f.h2h&&f.h2h.played)o.push((bn?"মুখোমুখি ":"H2H ")+numL(f.h2h.played,l));
    return o.slice(0,3);
  }
  function storyHeadline(h,name){
    const e=esc(h);if(!name)return e;const n=esc(name);
    return e.split(n).join('<mark>'+n+'</mark>');
  }
  // Photo card: blurred picture behind, sharp portrait, headline over the image.
  function storyPhoto(art,t,hero){
    const p=storyHero(art),u=avUrl({id:p.id,name:p.name}),l=artLang;
    const rank=p.rank?'<span class="st-rank">'+(l==="bn"?"র‍্যাংক ":"Rank ")+numL(p.rank,l)+'</span>':"";
    return '<div class="st-ph-bg"'+(u?' style="background-image:url(\''+esc(u)+'\')"':'')+'></div><div class="st-ph-shade"></div>'+
      (u?'<img class="st-ph-pic" alt="" src="'+esc(u)+'">':'<span class="st-ph-ini">'+esc(initials(p.name))+'</span>')+
      '<span class="st-tag k-'+esc(art.kind)+'">'+esc(t.tag)+'</span>'+rank+
      '<div class="st-ph-cap"><h3>'+storyHeadline(t.headline,p.name)+'</h3></div>';
  }
  function storyLangBar(){return '<span class="st-lang" role="group" aria-label="Language"><button type="button" data-artlang="en" class="'+(artLang==="en"?"on":"")+'">EN</button><button type="button" data-artlang="bn" class="'+(artLang==="bn"?"on":"")+'">বাংলা</button></span>';}
  function storyDate(art){return new Date(art.match_date+"T12:00:00").toLocaleDateString(artLang==="bn"?"bn-BD":"en-GB",{day:"numeric",month:"short",year:"numeric"});}
  async function loadHomeStories(){
    const box=$("homeStories");if(!box||!client)return;
    try{
      const [r]=await Promise.all([client.rpc("get_articles",{p_week:null,p_limit:3}),ensureAvatars()]);
      storyHome=r.data||[];renderHomeStories();
    }catch(e){console.warn(e);}
  }
  function renderHomeStories(){
    const box=$("homeStories");if(!box)return;
    if(!storyHome.length){box.classList.add("hidden");return;}
    box.innerHTML='<div class="hl-head"><h2>'+(artLang==="bn"?"সাম্প্রতিক গল্প":"Latest stories")+'</h2>'+storyLangBar()+'</div><div class="st-row">'+storyHome.map(a=>{
      const t=articleText(a,artLang);
      return '<button type="button" class="st-ph st-card" data-story="'+esc(a.id)+'">'+storyPhoto(a,t)+'<small class="st-ph-date">'+esc(storyDate(a))+'</small></button>';
    }).join("")+'</div>';
    box.classList.remove("hidden");
  }
  // ================= Auction (Bid Cup) =================
  var auTab="auction",auTabPicked=false,bidC=null,bidV=0,bidView="fixtures",bidOpen=null,auLog=null,auId=null,auB=null,auOff=0,auPollT=null,auTickT=null,auSeq=null,auOv=null,auBusy=false,auAuto=true,auClosing=false,auNexting=false,auBodySig="",auStageSig="",auAt=0;
  function auBase(a,t){return t==="A"?a.base_a:t==="B"?a.base_b:a.base_c;}
  function auPrice(a,m){return m&&m.base_override!=null?m.base_override:auBase(a,m?m.tier:"C");}
  // team crest drawn in code: shield in the team colour with initials
  function auCrest(m,size){
    if(m&&m.team_logo){const s0=size||40;return '<img class="au-crest au-logo" src="'+esc(m.team_logo)+'" width="'+s0+'" height="'+s0+'" alt="" loading="lazy" decoding="async">';}
    const c=(m&&m.team_color)||"#1d4ed8",nm=(m&&(m.team_name||m.name))||"?",ini=nm.split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase(),s=size||40;
    return '<svg class="au-crest" width="'+s+'" height="'+s+'" viewBox="0 0 40 44" aria-hidden="true"><path d="M20 2 37 8v13c0 11-7.5 18-17 21C10.5 39 3 32 3 21V8z" fill="'+esc(c)+'" stroke="rgba(255,255,255,.85)" stroke-width="2"/><path d="M20 2 37 8v13c0 11-7.5 18-17 21z" fill="rgba(0,0,0,.18)"/><text x="20" y="27" text-anchor="middle" font-size="'+(ini.length>1?13:16)+'" font-weight="800" fill="#fff" font-family="system-ui,sans-serif">'+esc(ini)+'</text></svg>';
  }
  function auTeam(m){return m?(m.team_name||m.name):"";}
  function auNow(){return Date.now()+auOff;}
  function auRemain(a){if(a.lot_status==="paused")return a.paused_left||0;if(a.lot_status!=="open"||!a.cur_ends)return 0;return Math.max(0,(new Date(a.cur_ends).getTime()-auNow())/1000);}
  function auMem(id){return auB&&auB.members.find(m=>m.id===id);}
  function auSquad(id){return auB.picks.filter(k=>k.manager_id===id);}
  function auStop(){clearTimeout(auPollT);clearInterval(auTickT);auPollT=null;auTickT=null;}
  async function auCall(name,args,ok){
    if(auBusy)return false;auBusy=true;
    try{const {data,error}=await client.rpc(name,args);if(error){toast(error.message);return false;}if(ok)toast(ok);await auFetch(true);return data===undefined?true:(data===null?true:data);}
    finally{auBusy=false;}
  }
  async function loadAuctionPage(){
    auStop();
    if(!client)return;
    if(!auId){await renderAuctionIndex();return;}
    $("auctionPage").innerHTML=skel("cards");
    auB=null;auSeq=null;auOv=null;auBodySig="";auStageSig="";auTab="auction";auTabPicked=false;bidC=null;bidOpen=null;bidMatch=window.__bidMatchWant||null;window.__bidMatchWant=null;auLog=null;
    await ensureAvatars();
    await auFetch(true);
    auTickT=setInterval(auTick,250);
  }
  async function renderAuctionIndex(){
    const box=$("auctionPage"),adm=state.tnAdmin;
    const r=await client.rpc("get_auction_list");const list=r.data||[];
    box.innerHTML='<div class="section-head"><h2>Bid Cup</h2><p>Member auctions: managers bid for players with a limited purse.</p></div>'+
      (adm?'<form id="auCreate" class="panel au-create"><h3>New auction</h3><label>Name<input name="name" required maxlength="100" value="BPC Bid Cup"></label><label class="au-chk"><input type="checkbox" name="test" checked> Private test: only admins can see it. You add the members and can bid for any manager.</label><button class="primary" type="submit">Create</button></form>':'')+
      (list.length?'<div class="au-list">'+list.map(a=>'<button type="button" class="au-card" data-auction="'+esc(a.id)+'"><b>'+esc(a.name)+'</b>'+(a.is_test?'<span class="au-chip test">TEST · admins only</span>':'')+'<span class="au-chip '+a.status+'">'+({open:a.reg_open?"Sign-ups open":"Sign-ups closed",live:"Live now",finished:"Finished",archived:"Archived"})[a.status]+'</span><small>'+a.managers+' of '+a.manager_slots+' managers · '+a.players+' players'+(a.my_role?' · You: '+a.my_role+(a.my_status==="pending"?' (waiting)':''):'')+'</small></button>').join("")+'</div>':'<div class="panel soft"><p>No auctions yet.</p></div>');
    const f=$("auCreate");
    if(f)f.addEventListener("submit",async e=>{e.preventDefault();const fd=new FormData(f);const {data,error}=await client.rpc("auction_create",{p_name:fd.get("name"),p_test:fd.get("test")==="on"});if(error){toast(error.message);return;}auId=data;loadAuctionPage();});
  }
  async function auFetch(force){
    if(!auId||!client)return;
    clearTimeout(auPollT);
    try{
      const r=await client.rpc("get_auction_bundle",{p_id:auId});
      if(r.error||!r.data){auId=null;auStop();renderAuctionIndex();return;}
      auB=r.data;auOff=new Date(auB.now).getTime()-Date.now();
      if(auTab==="tour"&&bidC&&(Date.now()-(window.__bidAt||0))>20000){window.__bidAt=Date.now();bidLoad(true);}
      auPaint(force);
    }catch(e){console.warn(e);}
    if($("view-auction")&&!$("view-auction").classList.contains("hidden")){
      const live=auB&&auB.auction.status==="live";
      auPollT=setTimeout(auFetch,live?1500:6000);
    }
  }
  // tiers and base prices are for admins and approved managers only
  function auTierOK(){const B=auB;return !!(B&&(B.is_admin||(B.me&&B.me.role==="manager"&&B.me.status==="approved")));}
  function auChip(t){return t&&auTierOK()?'<i class="au-tier t'+t+'">'+t+'</i>':'';}
  function auRules(a){return '<div class="au-rules"><span>Purse <b>'+a.purse+'</b></span><span>Step <b>'+a.bid_step+'</b></span><span>Squad <b>'+a.min_squad+'–'+a.max_squad+'</b></span><span>Timer <b>'+a.timer_secs+'s</b></span>'+(auTierOK()?'<span>'+auChip("A")+'<b>'+a.base_a+'</b></span><span>'+auChip("B")+'<b>'+a.base_b+'</b></span><span>'+auChip("C")+'<b>'+a.base_c+'</b></span>':'')+''+(a.retentions?'<span>Retain <b>'+a.retentions+'</b></span>':'')+'</div>';}
  function auPaint(force){
    const B=auB,a=B.auction,box=$("auctionPage");
    if(auSeq!==null&&a.last_seq>auSeq&&a.last_member){
      const pm=auMem(a.last_member),lm=a.last_leader?auMem(a.last_leader):null;
      auOv={until:Date.now()+3000,html:'<div>'+(lm?auCrest(lm,64):'')+'<div class="st'+(lm?'':' un')+'">'+(lm?'SOLD':'UNSOLD')+'</div><p><b>'+esc(pm?pm.name:"Player")+'</b>'+(lm?' to '+esc(auTeam(lm))+' for <b>'+a.last_price+'</b>':'')+'</p></div>'};
      auAt=Date.now();
      if(lm&&B.me&&lm.id===B.me.member_id&&navigator.vibrate)try{navigator.vibrate([40,40,40]);}catch(e){}
    }
    auSeq=a.last_seq;
    if(!$("auHead"))box.innerHTML='<div id="auHead"></div><div id="auStage"></div><div id="auTabs"></div><div id="auBody"></div>';
    const hsig=JSON.stringify([bidV,B.picks.length,B.members.length,a.is_test,a.name,a.status,a.reg_open,a.starts_at,a.purse_guard,B.info_locked,a.info_window_until,a.purse,a.bid_step,a.min_squad,a.max_squad,a.timer_secs,a.base_a,a.base_b,a.base_c,a.retentions]);
    if($("auHead").dataset.sig!==hsig){$("auHead").dataset.sig=hsig;$("auHead").innerHTML=auHeadHtml();}
    auPaintStage();
    if(a.status==="finished"&&!bidC)bidLoad(true);
    const nAdm=(B.requests||[]).length+(B.leave_requests||[]).length+B.members.filter(m=>m.role==="manager"&&m.status==="pending").length;
    const tabs=[["home","Home"],["auction",a.status==="open"?"Sign-ups":"Auction"]].concat(a.status==="finished"?[["tour","Tournament"]]:[]).concat([["teams","Teams & Players"],["rules","Rules"]]).concat(B.is_admin?[["admin","Control room"+(nAdm?" ("+nAdm+")":"")]]:[]);
    if(!auTabPicked){auTab=a.status==="live"?"auction":bidMatch?"tour":"home";auTabPicked=true;}
    if(!tabs.some(t=>t[0]===auTab))auTab="home";
    const tsig=auTab+JSON.stringify(tabs);
    if($("auTabs").dataset.sig!==tsig){$("auTabs").dataset.sig=tsig;$("auTabs").innerHTML='<div class="au-tabs" role="tablist">'+tabs.map(t=>'<button type="button" role="tab" class="'+(t[0]===auTab?'on':'')+'" data-autab="'+t[0]+'">'+esc(t[1])+'</button>').join("")+'</div>';}
    const sig=JSON.stringify([auTab,auSub,auLang,auPf,a,B.members,B.picks,B.me,B.is_admin,B.my_info,B.requests,B.info_locked,auLog&&auLog.length,bidV,bidView,bidOpen,bidMatch,bidMatchTab]);
    const body=$("auBody");
    if((sig!==auBodySig||force)&&!(body.contains(document.activeElement)&&/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)&&!force)){auBodySig=sig;body.innerHTML=auBodyHtml();}
  }
  function auHeadHtml(){
    const B=auB,a=B.auction,chip=({open:a.reg_open?"Sign-ups open":"Sign-ups closed",live:"Live now",finished:"Finished",archived:"Archived"})[a.status];
    const until=a.status==="open"&&a.starts_at&&new Date(a.starts_at)>new Date()?'<div class="au-count" data-au-count="'+esc(a.starts_at)+'"></div>':'';
    const lock=B.info_locked?'<span class="au-lock on">🔒 Player info locked</span>':a.info_window_until&&new Date(a.info_window_until)>new Date()?'<span class="au-lock open">✏️ Info edit window open until '+esc(new Date(a.info_window_until).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}))+'</span>':'';
    return '<button type="button" class="ghost au-back" data-auction-list="1">All auctions</button>'
      +(a.is_test?'<div class="au-testbar"><b>Private test.</b> Only admins can see this auction and its tournament. Nothing here changes real players’ game info.<span><button type="button" class="secondary" data-atest="public">Make it public</button><button type="button" class="ghost" data-atest="delete">Delete test</button></span></div>':'')
      +'<header class="au-hero"><div class="au-hero-txt"><span class="au-chip '+a.status+'">'+chip+'</span><h2>'+esc(a.name)+'</h2>'
      +(a.starts_at?'<p class="au-when">Auction day: '+esc(new Date(a.starts_at).toLocaleString([], {weekday:"short",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}))+'</p>':'')+lock+'</div>'+until+'</header>'+auTrackHtml();
  }
  function auRules(a){return '<div class="au-rules"><span>Purse <b>'+a.purse+'</b></span><span>Bid step <b>'+a.bid_step+'</b></span><span>Squad <b>'+a.min_squad+'–'+a.max_squad+'</b></span><span>Timer <b>'+a.timer_secs+'s</b></span>'+(auTierOK()?'<span>'+auChip("A")+'<b>'+a.base_a+'</b></span><span>'+auChip("B")+'<b>'+a.base_b+'</b></span><span>'+auChip("C")+'<b>'+a.base_c+'</b></span>':'')+''+(a.retentions?'<span>Retain <b>'+a.retentions+'</b></span>':'')+'<span title="Managers must keep enough purse to fill their minimum squad">Purse guard <b>'+(a.purse_guard?'On':'Off')+'</b></span></div>';}
  function auSquadsHtml(){
    const B=auB,a=B.auction,mgrs=B.members.filter(m=>m.role==="manager"&&m.status==="approved");
    if(!mgrs.length)return '';
    return '<h3 class="au-sub">Teams</h3><div class="au-squads">'+mgrs.map(m=>{
      const sq=auSquad(m.id),pct=Math.min(100,Math.round(sq.length/Math.max(1,a.max_squad)*100)),you=B.me&&B.me.member_id===m.id,spent=sq.reduce((x,k)=>x+k.price,0);
      return '<div class="au-mgr'+(you?' you':'')+'" style="--tc:'+esc(m.team_color||"#1d4ed8")+'"><div class="au-mh">'+auCrest(m,42)+'<div class="au-mt"><b>'+esc(auTeam(m))+(you?' <em>You</em>':'')+'</b><small>Manager: '+esc(m.name)+'</small></div><span class="au-purse" title="Purse left">'+m.purse+'</span></div>'
        +'<div class="au-bar"><i style="width:'+pct+'%"></i></div><small>'+sq.length+' of '+a.max_squad+' players'+(sq.length<a.min_squad?' · needs '+(a.min_squad-sq.length)+' more':'')+' · spent '+spent+'</small>'
        +'<div class="au-pl">'+(sq.length?sq.slice().sort((x,y)=>((auMem(x.member_id)||{}).tier||"").localeCompare((auMem(y.member_id)||{}).tier||"")||y.price-x.price).map(k=>{const p=auMem(k.member_id);return p?'<span>'+auChip(p.tier)+esc(p.name)+' <em>'+k.price+(k.retained?' R':'')+'</em>'+(B.is_admin&&a.status==="open"&&k.retained?'<button type="button" class="au-x" data-unretain="'+esc(p.id)+'" aria-label="Remove retention">×</button>':'')+'</span>':'';}).join(""):'<small>No players yet.</small>')+'</div>'+(a.status!=="open"?'<div class="au-act"><button type="button" class="secondary" data-aucard="team" data-m="'+esc(m.id)+'">Team card</button></div>':'')+'</div>';
    }).join("")+'</div>';
  }
  function auInfoBits(m){
    if(!m.uid&&!m.device)return state.session?'<small class="au-noinfo">No game info yet</small>':'';
    return '<span class="au-info">'+(m.uid?'<button type="button" class="au-uid" data-copy="'+esc(m.uid)+'" title="Copy UID">'+esc(m.uid)+'</button>':'')+(m.device?'<span class="au-dev">'+esc(m.device)+'</span>':'')+(m.changes?'<span class="au-chg" title="Times this player changed UID or device">'+m.changes+' change'+(m.changes>1?'s':'')+'</span>':'')+'</span>';
  }
  function auPoolHtml(filter){
    const B=auB,a=B.auction,adm=B.is_admin,pl=B.members.filter(m=>m.role==="player"&&m.status==="approved");
    const mgrs=B.members.filter(m=>m.role==="manager"&&m.status==="approved");
    const pick={};B.picks.forEach(k=>pick[k.member_id]=k);
    const open=a.status==="open";
    const q=(filter||"").toLowerCase();
    const stOf=m=>pick[m.id]?"sold":m.lot_state==="unsold"?"unsold":"waiting";
    const list=pl.filter(m=>(!q||m.name.toLowerCase().includes(q)||(m.uid||"").toLowerCase().includes(q))&&(auPf.st==="all"||stOf(m)===auPf.st)&&(!auPf.tier||m.tier===auPf.tier)).sort((x,y)=>(x.tier||"").localeCompare(y.tier||"")||x.name.localeCompare(y.name));
    const cnt={waiting:0,sold:0,unsold:0};pl.forEach(m=>{if(pick[m.id])cnt.sold++;else if(m.lot_state==="unsold")cnt.unsold++;else cnt.waiting++;});
    return '<div class="au-poolhead"><h3 class="au-sub">Player pool <span class="au-n">'+pl.length+'</span></h3><span class="small">'+cnt.sold+' sold · '+cnt.waiting+' to come · '+cnt.unsold+' unsold</span><input type="search" id="auSearch" placeholder="Search name or UID" value="'+esc(filter||"")+'" aria-label="Search players"></div>'
      +'<div class="au-filt">'+[["all","All"],["waiting","Still to come"],["sold","Sold"],["unsold","Unsold"]].map(x=>'<button type="button" class="'+(auPf.st===x[0]?'on':'')+'" data-aupf="st" data-v="'+x[0]+'">'+x[1]+'</button>').join("")+(auTierOK()?'<span class="au-fsep"></span>'+["A","B","C"].map(t=>'<button type="button" class="'+(auPf.tier===t?'on':'')+'" data-aupf="tier" data-v="'+t+'">Tier '+t+'</button>').join(""):'')+'</div>'
      +(list.length?'<div class="au-pool">'+list.map(m=>{
      const k=pick[m.id],owner=k?auMem(k.manager_id):null;
      let right='';
      if(open&&adm){
        right='<button type="button" class="au-tierbtn" data-tier="'+esc(m.id)+'" data-cur="'+m.tier+'" title="Change tier">'+auChip(m.tier)+'</button>'+
          (k?'<small>Retained by '+esc(auTeam(owner))+'</small>':(a.retentions&&mgrs.length?'<select data-retain="'+esc(m.id)+'" aria-label="Retain for"><option value="">Retain for…</option>'+mgrs.map(x=>'<option value="'+esc(x.id)+'">'+esc(auTeam(x))+'</option>').join("")+'</select>':''))+
          '<button type="button" class="au-mini" data-mact="remove" data-m="'+esc(m.id)+'">Remove</button>';
      }else{
        right=auChip(m.tier)+'<small>'+(k?(k.retained?'Retained':'Sold')+' · '+esc(auTeam(owner))+' · '+k.price:m.lot_state==="current"?'On the block':m.lot_state==="unsold"?'Unsold':auTierOK()?'Base '+auPrice(a,m)+(m.base_override!=null?' (reduced)':''):'In the pool')+'</small>';
      }
      if(adm)right+='<button type="button" class="au-mini" data-ainfo="'+esc(m.player_id)+'" data-uid="'+esc(m.uid||"")+'" data-dev="'+esc(m.device||"")+'" data-nm="'+esc(m.name)+'">Edit info</button>';
      return '<div class="au-prow'+(k?' sold':'')+'">'+avBig(m.name,m.player_id,"au-av sm")+'<div class="au-pmain"><b>'+esc(m.name)+'</b>'+auInfoBits(m)+'</div><span class="au-pr">'+right+'</span>'+'</div>';
    }).join("")+'</div>':'<div class="panel soft"><p>'+(q?'No player matches that search.':'No players have joined yet.')+'</p></div>');
  }
  const AU_DEVICES=["iPhone 18 Pro Max","iPhone 17 Pro Max","iPhone 16 Pro Max","iPhone 15 Pro Max","iPhone 14 Pro Max","iPhone 13","iPad Pro","iPad Air","iPad","Samsung Galaxy S25 Ultra","Samsung Galaxy S24 Ultra","Android phone","Android tablet","PC","PlayStation 5","PlayStation 4"];
  function auDeviceList(){return '<datalist id="auDevices">'+AU_DEVICES.map(d=>'<option value="'+esc(d)+'">').join("")+'</datalist>';}
  function auJoinHtml(){
    const B=auB,a=B.auction,me=B.me,mi=B.my_info||{};
    const joined=me&&me.status!=="removed";
    if(joined){const tm=me.role==="manager"?auMem(me.member_id):null;
      return '<div class="panel au-join"><div class="au-joined">'+(tm?auCrest(tm,48):'')+'<p><b>You joined as '+(me.role==="manager"?'manager of '+esc(auTeam(tm)):'a player')+'.</b> '+(me.status==="pending"?'Waiting for admin approval.':me.role==="manager"?'You are an approved manager.':'You are in the player pool.')+'</p></div>'
        +(tm&&a.status==="open"?'<form class="au-teamform" data-teamform="'+esc(tm.id)+'"><label>Team name<input name="team" maxlength="30" value="'+esc(tm.team_name||"")+'" required></label><label>'+(tm.team_logo?'Change logo':'Team logo')+'<input name="logo" type="file" accept="image/png,image/jpeg,image/webp"></label><button class="secondary" type="submit">Save team</button></form>':'')
        +'<div class="au-act">'+(a.status==="open"?(me.leave_pending?'<span class="au-leavewait">Withdraw request sent. Waiting for an admin.</span><button type="button" class="secondary" data-aleavecancel="1">Cancel request</button>':'<button type="button" class="secondary" data-aleave="1">Request to withdraw</button>'):'')+'</div></div>';}
    if(!state.session)return '<div class="panel au-join"><p>Sign in with your BPC account to join.</p></div>';
    if(!a.reg_open)return '<div class="panel au-join"><p>Sign-ups are closed.</p></div>';
    return '<div class="au-joincards">'
      +'<form class="panel au-jcard" data-ajoinform="player"><h3>Join as a player</h3>'
      +'<label>Game UID<input name="uid" required maxlength="24" placeholder="ASAA740289234 or 740289234" value="'+esc(mi.uid||"")+'"'+(mi.locked?' readonly':'')+'></label>'
      +'<label>Device you play on<input name="device" required maxlength="60" list="auDevices" placeholder="e.g. iPhone 18 Pro Max" value="'+esc(mi.device||"")+'"'+(mi.locked?' readonly':'')+'></label>'
      +'<button class="primary" type="submit">Join as player</button></form>'
      +'<form class="panel au-jcard mgr" data-ajoinform="manager"><h3>Join as a manager</h3><p class="small">Build a team with a '+a.purse+' purse. You play for your team too. '+a.manager_slots+' slots, admin approves.</p>'
      +'<label>Team name<input name="team" required maxlength="30" placeholder="e.g. Titas Tigers"></label>'
      +'<label>Your game UID<input name="uid" required maxlength="24" placeholder="Managers play too" value="'+esc(mi.uid||"")+'"'+(mi.locked?' readonly':'')+'></label>'
      +'<label>Your device<input name="device" required maxlength="60" list="auDevices" value="'+esc(mi.device||"")+'"'+(mi.locked?' readonly':'')+'></label>'
      +'<label>Team logo<input name="logo" type="file" accept="image/png,image/jpeg,image/webp"><small class="au-hint2">Square image works best. Your team colour is taken from the logo.</small></label>'
      +'<button class="primary" type="submit">Apply as manager</button></form></div>'+auDeviceList();
  }
  let auAllPlayers=null;
  function auTestAddHtml(){
    if(!auAllPlayers){client.from("players").select("id,display_name,user_id").eq("active",true).not("user_id","is",null).order("display_name").then(r=>{auAllPlayers=r.data||[];auPaint(true);});return '<div class="panel soft"><p>Loading players…</p></div>';}
    const inA=new Set(auB.members.map(m=>m.player_id)),free=auAllPlayers.filter(p=>!inA.has(p.id));
    return '<form class="panel au-testadd" id="auTestAdd"><h3>Add test members</h3><p class="small">These players won’t see anything. Managers are approved straight away.</p>'
      +'<div class="au-grid"><label>Player<select name="pl" required><option value="">Choose</option>'+free.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+'</option>').join("")+'</select></label>'
      +'<label>Role<select name="role"><option value="player">Player</option><option value="manager">Manager</option></select></label><label>Team name (managers)<input name="team" maxlength="30" placeholder="e.g. Test Tigers"></label><label>Colour<input type="color" name="color" value="#d92d20"></label></div>'
      +'<div class="au-act"><button class="primary" type="submit">Add</button><button type="button" class="secondary" data-atest="fill">Quick fill: 4 managers + 12 players</button></div></form>';
  }
  function auMyInfoHtml(){
    const B=auB,mi=B.my_info;
    if(!state.session)return '<div class="panel soft"><p>Sign in to add your game UID and device.</p></div>';
    if(!mi)return '<div class="panel soft"><p>Your account is not linked to a player.</p></div>';
    let h='<div class="panel au-myinfo"><h3>My game info</h3>';
    if(!mi.locked){
      h+='<form id="auInfoForm"><label>Game UID<input name="uid" required maxlength="24" value="'+esc(mi.uid||"")+'" placeholder="ASAA740289234 or 740289234"></label><label>Device<input name="device" required maxlength="60" list="auDevices" value="'+esc(mi.device||"")+'" placeholder="e.g. iPhone 18 Pro Max"></label><button class="primary" type="submit">Save my info</button></form>';
    }else{
      h+='<div class="au-cur"><span>UID <b>'+esc(mi.uid||"—")+'</b></span><span>Device <b>'+esc(mi.device||"—")+'</b></span><span class="au-lock on">🔒 Locked</span></div>';
      if(mi.pending)h+='<p class="status">Your change request is waiting for an admin'+(mi.pending.new_uid?': UID → '+esc(mi.pending.new_uid):'')+(mi.pending.new_device?(mi.pending.new_uid?',':':')+' device → '+esc(mi.pending.new_device):'')+'.</p>';
      else h+='<form id="auReqForm"><p class="small">Info is locked while matches are on. Lost your account or changed device? Ask the admins.</p><label>New UID (leave empty to keep)<input name="uid" maxlength="24"></label><label>New device (leave empty to keep)<input name="device" maxlength="60" list="auDevices"></label><label>Reason<input name="reason" required maxlength="300" placeholder="e.g. lost my old account"></label><button class="primary" type="submit">Send change request</button></form>';
    }
    return h+'</div>'+auDeviceList();
  }
  function auChangesHtml(){
    if(!state.session)return '<div class="panel soft"><p>Sign in to see info changes.</p></div>';
    if(!auLog){auLoadLog();return '<div class="panel soft"><p>Loading changes…</p></div>';}
    const via={self:"Self",request:"Approved request",admin:"Admin"};
    return '<h3 class="au-sub">Info changes <span class="au-n">'+auLog.length+'</span></h3>'
      +(auLog.length?'<div class="table-wrap"><table class="au-log"><thead><tr><th>When</th><th>Player</th><th>What</th><th>Change</th><th>How</th></tr></thead><tbody>'+auLog.map(l=>'<tr><td>'+esc(new Date(l.created_at).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}))+'</td><td>'+esc(l.player_name)+'</td><td>'+(l.field==="uid"?"UID":"Device")+'</td><td>'+(l.old_value?'<s>'+esc(l.old_value)+'</s> → ':'<span class="small">set to </span>')+'<b>'+esc(l.new_value||"")+'</b></td><td>'+esc(via[l.via]||l.via)+'</td></tr>').join("")+'</tbody></table></div>':'<div class="panel soft"><p>No changes yet.</p></div>')
      +'<button type="button" class="ghost" data-aulog="1">Refresh</button>';
  }
  async function auLoadLog(){const {data}=await client.rpc("get_game_info_log",{p_auction:auId});auLog=data||[];auPaint(true);}
  function auAdminParts(){
    const B=auB,a=B.auction,open=a.status==="open",loc=v=>v?new Date(new Date(v).getTime()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,16):"";
    const P={reqs:"",live:"",dates:"",rules:"",start:"",archive:""};let h='';
    if(B.requests&&B.requests.length)h+='<div class="panel au-reqs"><h3>Info change requests</h3>'+B.requests.map(r=>'<div class="au-req"><b>'+esc(r.name)+'</b><span>'+(r.new_uid?'UID <s>'+esc(r.old_uid||"—")+'</s> → <b>'+esc(r.new_uid)+'</b> ':'')+(r.new_device?'Device <s>'+esc(r.old_device||"—")+'</s> → <b>'+esc(r.new_device)+'</b>':'')+'</span><small>“'+esc(r.reason||"")+'”</small><div><button type="button" class="primary" data-areq="'+esc(r.id)+'" data-ok="1">Approve</button><button type="button" class="secondary" data-areq="'+esc(r.id)+'" data-ok="0">Reject</button></div></div>').join("")+'</div>';
    if(B.leave_requests&&B.leave_requests.length)h+='<div class="panel au-reqs"><h3>Withdraw requests</h3>'+B.leave_requests.map(r=>'<div class="au-req"><div><b>'+esc(r.name)+'</b> <span class="small">'+(r.role==="manager"?'Manager'+(r.team?' · '+esc(r.team):''):'Player')+'</span>'+(r.reason?'<p class="small">“'+esc(r.reason)+'”</p>':'')+'</div><div class="au-act"><button type="button" class="primary" data-aleavedec="'+esc(r.member_id)+'" data-ok="1">Approve</button><button type="button" class="secondary" data-aleavedec="'+esc(r.member_id)+'" data-ok="0">Keep them in</button></div></div>').join("")+'</div>';
    P.reqs=h;h='';
    h+='<div class="panel au-form"><h3>Live controls</h3><div class="au-toggles">'
      +'<label class="au-switch"><input type="checkbox" data-aguard'+(a.purse_guard?' checked':'')+'><span class="sw"></span><span class="tx"><b>Purse guard '+(a.purse_guard?'on':'off')+'</b><small>When on, managers must keep enough purse to fill their minimum squad at base price. Switch it off if the managers agree.</small></span></label>'
      +'<div class="au-row"><b>Unsold round price cut</b><span class="au-inl"><input type="number" min="0" max="90" value="'+a.unsold_cut_pct+'" data-acut aria-label="Price cut percent"> % off the base price</span></div></div></div>';
    P.live=h;h='';
    h+='<form id="auDates" class="panel au-form"><h3>Dates and info lock</h3><div class="au-grid"><label>Auction day (countdown)<input type="datetime-local" name="starts_at" value="'+loc(a.starts_at)+'"></label><label>Bid matches start (info locks)<input type="datetime-local" name="info_lock_at" value="'+loc(a.info_lock_at)+'"></label><label>Season number (on cards)<input type="number" name="season" min="1" max="99" value="'+(a.season||"")+'"></label></div><div class="au-act"><button class="primary" type="submit">Save dates</button></div>'
      +''
      +'<div class="au-act au-win"><span class="au-inl">Open edit window for <input type="number" id="auWinH" min="1" max="336" value="24" aria-label="Hours"> hours</span><button type="button" class="secondary" data-awin="open">Open window now</button>'+(a.info_window_until&&new Date(a.info_window_until)>new Date()?'<button type="button" class="ghost" data-awin="close">Close window</button>':'')+'</div></form>';
    P.dates=h;h='';
    if(open){
      h+='<form id="auRules" class="panel au-form"><h3>Auction rules</h3><div class="au-grid">'+
        [["manager_slots","Manager slots"],["purse","Purse per manager"],["bid_step","Bid step"],["min_squad","Minimum squad"],["max_squad","Maximum squad"],["timer_secs","Bid timer (seconds)"],["retentions","Retentions per manager"],["base_a","Tier A base price"],["base_b","Tier B base price"],["base_c","Tier C base price"]].map(f=>'<label>'+f[1]+'<input name="'+f[0]+'" type="number" min="0" value="'+a[f[0]]+'"></label>').join("")+
        '</div><div class="au-act"><button class="primary" type="submit">Save rules</button><button type="button" class="secondary" data-areg="'+(a.reg_open?"close":"open")+'">'+(a.reg_open?"Close sign-ups":"Reopen sign-ups")+'</button></div></form>';
      P.rules=h;h='';
      h+='<div class="panel au-start"><h3>Start the auction</h3><p>Needs at least 2 approved managers and some players. Rules, tiers and retentions lock once it starts.</p><button type="button" class="primary" id="auStart" data-step="1">Start the auction</button></div>';
      P.start=h;h='';
    }
    if(a.status!=="archived")P.archive='<div class="au-foot"><button type="button" class="secondary" data-aarchive="1">Archive this auction</button></div>';
    return P;
  }
  function auBodyHtml(){
    const B=auB,a=B.auction,adm=B.is_admin,open=a.status==="open";
    if(auTab==="home")return auHomeHtml();
    if(auTab==="tour")return bidHtml();
    if(auTab==="teams")return auTeamsTabHtml();
    if(auTab==="rules")return auRulesTabHtml();
    if(auTab==="admin"&&adm)return auControlHtml();
    let h=auRules(a);
    if(open&&a.manual){h+='<div class="panel au-offline"><b>The auction is held offline this season.</b><p class="small">Managers bid outside the site. Admins add each sale here, so teams and prices show up as the auction goes.</p></div>';if(adm)h+=auManualHtml();}
    if(open){
      if(!B.me||B.me.status==="removed")h+='<div class="au-act"><button type="button" class="primary" data-autab="home">Join from the Home tab</button></div>';
      const mg=B.members.filter(m=>m.role==="manager");
      h+='<h3 class="au-sub">Managers <span class="au-n">'+mg.filter(m=>m.status==="approved").length+' / '+a.manager_slots+'</span></h3>'+(mg.length?'<div class="au-pool">'+mg.map(m=>'<div class="au-prow">'+auCrest(m,34)+'<div class="au-pmain"><b>'+esc(auTeam(m))+'</b><small>'+esc(m.name)+'</small></div><span class="au-pr">'+(m.status==="approved"?'<small class="ok">Approved</small>':'<small>Waiting</small>')+(adm?(m.status!=="approved"?'<button type="button" class="au-mini" data-mact="approve" data-m="'+esc(m.id)+'">Approve</button>':'')+'<button type="button" class="au-mini" data-mact="to_player" data-m="'+esc(m.id)+'">Make player</button><button type="button" class="au-mini" data-mact="remove" data-m="'+esc(m.id)+'">Remove</button>':'')+'</span></div>').join("")+'</div>':'<div class="panel soft"><p>No manager has applied yet.</p></div>');
    }
    h+=auSquadsHtml();
    if(!open)h+=auSummaryHtml();
    return h;
  }
  function auSummaryHtml(){
    const B=auB,a=B.auction;if(a.status!=="finished"||!B.picks.length)return '';
    const top=[...B.picks].filter(k=>!k.retained).sort((x,y)=>y.price-x.price)[0];
    const mgrs=B.members.filter(m=>m.role==="manager"&&m.status==="approved").map(m=>({m,v:auSquad(m.id).reduce((s,k)=>s+k.price,0)})).sort((x,y)=>y.v-x.v);
    const tp=top?auMem(top.member_id):null,tm=top?auMem(top.manager_id):null;
    return '<div class="panel au-summary"><h3>Auction summary</h3><div class="au-sumgrid">'+(tp?'<div><small>Most expensive buy</small><b>'+esc(tp.name)+'</b><span>'+top.price+' · '+esc(auTeam(tm))+'</span></div>':'')
      +'<div><small>Players sold</small><b>'+B.picks.length+'</b></div>'+(mgrs[0]?'<div><small>Biggest spender</small><b>'+esc(auTeam(mgrs[0].m))+'</b><span>'+mgrs[0].v+'</span></div>':'')+'</div><div class="au-act"><button type="button" class="primary" data-aucard="recap">Auction recap card</button></div></div>';
  }
  function wireAuBody(){/* delegated below */}
  function auStageHtml(){
    const B=auB,a=B.auction,adm=B.is_admin,me=B.me;
    if(a.status==="open")return '';
    const waiting=B.members.filter(m=>m.role==="player"&&m.lot_state==="waiting"&&m.status==="approved").length;
    const unsold=B.members.filter(m=>m.role==="player"&&m.lot_state==="unsold").length;
    let h='<div class="au-stage"><div class="au-lights"></div><div class="au-top"><span class="au-live">'+(a.status==="live"?'<i></i>LIVE AUCTION':'FINISHED')+'</span><span>'+waiting+' waiting · '+unsold+' unsold</span></div>';
    if(a.status==="live"&&a.lot_status!=="idle"&&a.cur_member){
      const p=auMem(a.cur_member),lead=a.cur_leader?auMem(a.cur_leader):null,isMgr=me&&me.role==="manager"&&me.status==="approved";
      const next=a.cur_leader?a.cur_bid+a.bid_step:a.cur_bid;
      let why='';
      if(isMgr){const sq=auSquad(me.member_id).length;
        if(a.lot_status==="paused")why="The auction is paused.";
        else if(a.cur_leader===me.member_id)why="You are the highest bidder.";
        else if(sq>=a.max_squad)why="Your squad is full.";
        else if(next>me.max_bid)why=a.purse_guard?"Over your max bid ("+me.max_bid+"). Keep purse for your minimum squad.":"Not enough purse.";}
      h+='<div class="au-onblock">'+avBig(p?p.name:"?",p?p.player_id:"","au-big")+'<div class="au-pn"><h3>'+esc(p?p.name:"")+'</h3><p>'+(p?auChip(p.tier):'')+' Base price '+(p?auPrice(a,p):'')+(p&&p.device?' · '+esc(p.device):'')+'</p></div></div>'+
        '<div class="au-bidrow"><div><small>Current bid</small><div class="au-amt" id="auAmt">'+a.cur_bid+'</div><div class="au-leader">'+(lead?(me&&lead.id===me.member_id?'You lead':auCrest(lead,22)+' '+esc(auTeam(lead))+' leads'):'No bids yet. Opening at '+a.cur_bid+'.')+'</div></div><div class="au-ring" id="auRing"><svg viewBox="0 0 78 78" aria-hidden="true"><circle class="bg" cx="39" cy="39" r="33"/><circle class="fg" id="auFg" cx="39" cy="39" r="33" stroke-dasharray="207" stroke-dashoffset="0"/></svg><b id="auTm">0</b></div></div>';
      if(isMgr){const jump=next+a.bid_step,canJ=!why&&jump<=me.max_bid;
        h+='<div class="au-bidbar"><div class="au-bidbtns"><button type="button" class="au-bidbtn" id="auBid"'+(why?' disabled':'')+'>Bid '+next+'</button>'+(canJ?'<button type="button" class="au-bid2" data-bidamt="'+jump+'">Jump to '+jump+'<small>+2 steps</small></button>':'')+'</div>'+(why?'<p class="au-why">'+esc(why)+'</p>':'')+
        '<div class="au-me"><span>Purse <b>'+(auMem(me.member_id)||{}).purse+'</b></span><span>Spots left <b>'+Math.max(0,a.max_squad-auSquad(me.member_id).length)+'</b></span><span>Max bid <b>'+me.max_bid+'</b></span></div></div>';}
      else if(!(adm&&a.is_test))h+='<p class="au-why">'+(state.session?'You are watching. Only approved managers can bid.':'Sign in to take part. You can watch live.')+'</p>';
      if(adm&&a.is_test&&a.lot_status==="open")h+='<div class="au-bidas"><small>Test: bid '+next+' as</small><div>'+B.members.filter(m=>m.role==="manager"&&m.status==="approved").map(m=>'<button type="button" class="au-bidas-b" style="--tc:'+esc(m.team_color||"#1d4ed8")+'" data-bidas="'+esc(m.id)+'"'+(a.cur_leader===m.id?' disabled':'')+'>'+auCrest(m,20)+esc(auTeam(m))+'</button>').join("")+'</div></div>';
      if(adm)h+='<div class="au-admin"><button type="button" class="secondary" data-aadm="'+(a.lot_status==="paused"?"resume":"pause")+'">'+(a.lot_status==="paused"?"Resume":"Pause")+'</button><button type="button" class="secondary" data-aadm="close">Close this player now</button></div>';
      h+='<div class="au-ticker">'+(B.bids.length?B.bids.map(b=>{const m=auMem(b.manager_id);return '<div>'+(m?auCrest(m,18):'')+'<b>'+esc(auTeam(m))+'</b> bid '+b.amount+'</div>';}).join(""):'<div>Waiting for the first bid.</div>')+'</div>';
    }else if(a.status==="live"){
      h+='<div class="au-idle"><h3>'+(waiting?'Next player coming up':unsold?'All players have been through':'The pool is empty')+'</h3>'+
        (adm?'<div class="au-admin">'+(waiting?'<button type="button" class="primary" data-aadm="next">Next player</button>':'')+(unsold?'<button type="button" class="secondary" data-aadm="requeue">Unsold round at '+(100-a.unsold_cut_pct)+'% price ('+unsold+')</button><button type="button" class="secondary" data-aadm="assign">Draft the rest (most purse picks first)</button>':'')+(B.picks.some(k=>!k.retained)?'<button type="button" class="ghost" data-aadm="undo">Undo last sale</button>':'')+(!waiting?'<button type="button" class="primary" data-aadm="finish">Finish the auction</button>':'')+'</div><label class="au-auto"><input type="checkbox" id="auAuto"'+(auAuto?' checked':'')+'> Start the next player automatically</label>':'<p>Waiting for the admin.</p>')+'</div>';
    }else{
      h+='<div class="au-idle"><h3>The auction is over</h3><p>Final squads are below.</p></div>';
    }
    if(auOv&&Date.now()<auOv.until)h+='<div class="au-sold on">'+auOv.html+'</div>';
    h+='</div>';
    if(a.status==="live")h+=auLiveExtras();
    return h;
  }
  function auPaintStage(){
    const B=auB,a=B.auction,sig=JSON.stringify([auTab,a.status,a.lot_status,a.cur_member,a.cur_bid,a.cur_leader,a.last_seq,B.me,B.bids.length,B.members.map(m=>m.lot_state+m.purse).join(),B.picks.length,auAuto,B.is_admin]);
    const el=$("auStage");
    if(sig!==auStageSig){auStageSig=sig;el.innerHTML=auTab==="auction"?auStageHtml():auMiniLive();const am=$("auAmt");if(am){am.classList.remove("bump");void am.offsetWidth;am.classList.add("bump");}}
    auTick();
  }
  function auTick(){
    if(!auB)return;
    const cd=document.querySelector("[data-au-count]");
    if(cd){const ms=new Date(cd.dataset.auCount).getTime()-auNow();if(ms<=0)cd.innerHTML='<b>Starting soon</b>';else{const d=Math.floor(ms/864e5),h=Math.floor(ms/36e5)%24,m=Math.floor(ms/6e4)%60,sec=Math.floor(ms/1e3)%60;
      cd.innerHTML=[[d,"days"],[h,"hrs"],[m,"min"],[sec,"sec"]].filter((x,i)=>i>0||x[0]>0).map(x=>'<span><b>'+String(x[0]).padStart(2,"0")+'</b><small>'+x[1]+'</small></span>').join("");}}
    const a=auB.auction;
    const tm=$("auTm");
    if(tm){const r=auRemain(a),t=Math.ceil(r);tm.textContent=t;const fg=$("auFg");if(fg)fg.style.strokeDashoffset=207*(1-Math.min(1,r/a.timer_secs));const rg=$("auRing");if(rg)rg.classList.toggle("low",r<=5&&a.lot_status==="open");}
    // hide overlay when done
    if(auOv&&Date.now()>=auOv.until){auOv=null;const o=document.querySelector(".au-sold");if(o)o.remove();}
    if(a.status!=="live")return;
    const me=auB.me,canAct=auB.is_admin||(me&&me.role==="manager"&&me.status==="approved");
    if(a.lot_status==="open"&&auRemain(a)<=0&&canAct&&!auClosing){
      auClosing=true;
      setTimeout(async()=>{try{await client.rpc("auction_close_lot",{p_id:auId,p_force:false});}catch(e){}await auFetch(true);auClosing=false;},150+Math.random()*900);
    }
    if(auB.is_admin&&auAuto&&a.lot_status==="idle"&&!auNexting&&(!auOv)&&Date.now()-auAt>1200&&auB.members.some(m=>m.role==="player"&&m.lot_state==="waiting"&&m.status==="approved")){
      auNexting=true;
      setTimeout(async()=>{try{await client.rpc("auction_next_lot",{p_id:auId});}catch(e){}await auFetch(true);auNexting=false;auAt=Date.now();},300);
    }
  }
  // ================= Bid Cup: friendly layout (tracker, next step, tabs, rules, control room, share cards) =================
  let auSub="teams",auPf={st:"all",tier:""},auLang=(()=>{try{return localStorage.getItem("bpc-au-lang")||"en";}catch(e){return "en";}})(),bidLoading=false;
  const auWhen=d=>d?new Date(d).toLocaleString([], {weekday:"short",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}):"";
  function auQueue(){return auB.members.filter(m=>m.role==="player"&&m.status==="approved"&&m.lot_state==="waiting").map((m,i)=>({m,i})).sort((x,y)=>(x.m.lot_order==null?1e9:x.m.lot_order)-(y.m.lot_order==null?1e9:y.m.lot_order)||x.i-y.i).map(x=>x.m);}
  function auComp(){return bidC&&!bidC.none?bidC.comp:null;}
  function auStageIdx(){
    const a=auB.auction,c=auComp();
    if(a.status==="open")return 0;if(a.status==="live")return 1;
    if(!c||c.status==="setup")return 2;
    if(c.status==="group"||c.status==="group_done")return 3;
    if(c.status==="ko")return bidC.ties.some(t=>t.label==="Final"&&bidC.fixtures.some(f=>f.tie_id===t.id))?5:4;
    return 6;
  }
  function auTrackHtml(){
    const a=auB.auction,c=auComp(),idx=auStageIdx();
    const first=st=>{const F=bidC&&!bidC.none?bidC.fixtures.filter(f=>f.stage===st&&f.deadline).sort((x,y)=>new Date(x.deadline)-new Date(y.deadline)):[];return F[0]?new Date(F[0].deadline).toLocaleDateString([], {day:"numeric",month:"short"}):"";};
    const fin=c&&c.status==="finished"?bidC.ties.find(t=>t.label==="Final"):null,champ=fin&&bidTeam(fin.winner);
    const mg=auB.members.filter(m=>m.role==="manager"&&m.status==="approved").length,pl=auB.members.filter(m=>m.role==="player"&&m.status==="approved").length;
    const S=[["Sign-ups",a.status==="open"?(a.reg_open?"Open":"Closed")+" · "+mg+" teams, "+pl+" players":mg+" teams"],
      ["Auction",a.manual&&a.status==="open"?"Offline"+(a.starts_at?" · "+new Date(a.starts_at).toLocaleDateString([], {day:"numeric",month:"short"}):""):a.starts_at?new Date(a.starts_at).toLocaleDateString([], {day:"numeric",month:"short"}):"Date TBA"],
      ["Squads ready",a.status==="finished"?auB.picks.length+" players sold":""],
      ["Group stage",first("group")],["Knockouts",first("ko")],["Final",champ?"🏆 "+champ.name:""]];
    return '<ol class="au-track" aria-label="Bid Cup stages">'+S.map((s,i)=>'<li class="'+(i<idx?'done':i===idx?'now':'')+'"'+(i===idx?' aria-current="step"':'')+'><i aria-hidden="true">'+(i<idx?'✓':i+1)+'</i><b>'+s[0]+'</b>'+(s[1]?'<small>'+esc(s[1])+'</small>':'')+'</li>').join("")+'</ol>';
  }
  function auNextSteps(){
    const B=auB,a=B.auction,me=B.me,mm=me?auMem(me.member_id):null,out=[],adm=B.is_admin,go=(lab,attr)=>({lab,attr});
    if(adm){
      const pm=B.members.filter(m=>m.role==="manager"&&m.status==="pending").length,rq=(B.requests||[]).length;
      if(pm)out.push({tone:"admin",t:pm+" manager request"+(pm>1?"s":"")+" waiting",b:"Approve them, or make them players.",btn:go("Review","data-autab=\"auction\"")});
      const lr=(B.leave_requests||[]).length;if(lr)out.push({tone:"admin",t:lr+" withdraw request"+(lr>1?"s":""),b:"Players or managers asked to leave the Bid Cup.",btn:go("Control room","data-autab=\"admin\"")});
      if(rq)out.push({tone:"admin",t:rq+" info change request"+(rq>1?"s":""),b:"Players asked to change their UID or device.",btn:go("Control room","data-autab=\"admin\"")});
      const c=auComp();if(c){const pend=bidC.fixtures.reduce((n,f)=>n+(f.games||[]).filter(g=>g.status==="submitted").length,0);if(pend)out.push({tone:"admin",t:pend+" score"+(pend>1?"s":"")+" to approve",b:"Open the fixture to approve or reject.",btn:go("Control room","data-autab=\"admin\"")});}
    }
    if(!state.session){out.push({tone:"info",t:a.status==="live"?"The auction is live":"Sign in to take part",b:a.status==="live"?"Anyone can watch. Sign in with your BPC account to join.":"Sign in with your BPC account to join as a player or manager. You can follow everything here without signing in.",btn:a.status==="live"?go("Watch live","data-autab=\"auction\""):go("Read the rules","data-autab=\"rules\"")});return out;}
    if(a.status==="open"){
      if(!me||me.status==="removed"){out.push(a.reg_open?{tone:"go",t:"Join the Bid Cup",b:"Pick player or manager below. Managers build a team with a "+a.purse+" purse and play too. Players get bought in the auction.",btn:go("Join now","data-aujump=\"auJoin\"")}:{tone:"info",t:"Sign-ups are closed",b:a.starts_at?"Auction day: "+auWhen(a.starts_at)+".":"The admins will post the auction day."});}
      else if(me.status==="pending")out.push({tone:"wait",t:"Waiting for approval",b:"An admin will check your manager request soon."});
      else if(mm&&mm.role==="player"&&B.picks.find(x=>x.member_id===mm.id)){const k=B.picks.find(x=>x.member_id===mm.id);out.push({tone:"good",t:"You were bought by "+auTeam(auMem(k.manager_id)),b:(k.retained?"Retained":"Price "+k.price)+". You play for them in the tournament."});}
      else{const mi=B.my_info||{};
        if(!mi.uid||!mi.device)out.push({tone:"warn",t:"Add your game UID and device",b:"They show on i-cards so opponents can find you.",btn:go("Add now","data-aujump=\"auProfile\"")});
        out.push({tone:"go",t:me.role==="manager"?"Your team "+auTeam(mm)+" is in":"You’re in the player pool",b:(me.role==="manager"?"Purse "+mm.purse+". ":"")+(a.starts_at?"Auction day: "+auWhen(a.starts_at)+".":"Auction day coming soon."),btn:go("Read the rules","data-autab=\"rules\"")});}
    }else if(a.status==="live"){
      const p=a.cur_member?auMem(a.cur_member):null;
      if(me&&me.role==="manager"&&me.status==="approved")out.push({tone:"go",t:"The auction is live. Go bid!",b:"Purse "+mm.purse+" · "+Math.max(0,a.max_squad-auSquad(mm.id).length)+" spots left · your max bid "+me.max_bid+".",btn:go("Open auction","data-autab=\"auction\"")});
      else if(mm&&mm.role==="player"){const k=B.picks.find(x=>x.member_id===mm.id);
        if(k)out.push({tone:"good",t:"You were sold to "+auTeam(auMem(k.manager_id)),b:"Price "+k.price+". You play for them in the tournament."});
        else if(a.cur_member===mm.id)out.push({tone:"go",t:"You’re on the block now!",b:"Managers are bidding for you right now.",btn:go("Watch","data-autab=\"auction\"")});
        else{const pos=auQueue().findIndex(x=>x.id===mm.id);out.push({tone:"wait",t:pos>=0?"You’re number "+(pos+1)+" in the queue":"Waiting to be called",b:"Watch live to see your turn.",btn:go("Watch live","data-autab=\"auction\"")});}
      }else out.push({tone:"info",t:"The auction is live",b:p?p.name+" is on the block now.":"The next player is coming up.",btn:go("Watch live","data-autab=\"auction\"")});
    }else{
      const c=auComp(),pid=(mm&&mm.player_id)||(bidC&&bidC.me);
      const myTeam=c?(bidC.teams.find(t=>t.is_mine)||bidC.teams.find(t=>(t.players||[]).some(p=>p.id===pid))):null;
      if(!c||c.status==="setup")out.push({tone:"info",t:"The auction is over",b:(myTeam?"You play for "+myTeam.name+". ":"")+"The admins are setting up the tournament.",btn:go("See the squads","data-autab=\"teams\"")});
      else if(c.status==="finished"){const fin=bidC.ties.find(t=>t.label==="Final"),w=fin&&bidTeam(fin.winner);out.push({tone:"good",t:w?w.name+" are the champions":"The Bid Cup is over",b:"See the bracket and every match card in Tournament.",btn:go("Open tournament","data-autab=\"tour\"")});}
      else if(myTeam){
        const mgr=myTeam.is_mine,F=bidC.fixtures.filter(f=>(f.home===myTeam.id||f.away===myTeam.id)&&f.status!=="done").sort((x,y)=>new Date(x.deadline||0)-new Date(y.deadline||0));
        F.slice(0,2).forEach(f=>{const opp=bidTeam(f.home===myTeam.id?f.away:f.home),mineIn=f.home===myTeam.id?f.home_in:f.away_in,btn=go("Open match","data-bidgo=\""+esc(f.id)+"\"");
          if(f.status==="lineups"){if(mgr&&!mineIn)out.push({tone:"warn",t:"Send your lineup v "+opp.name,b:bidWhen(f.deadline)+". Pick "+c.matches_per_fixture+" players in order.",btn});
            else out.push({tone:"wait",t:"Next: "+myTeam.name+" v "+opp.name,b:(mgr?"Your lineup is in. ":"")+"Lineups stay hidden until both are in. "+bidWhen(f.deadline)+".",btn});}
          else{const g=(f.games||[]).find(x=>x.status==="pending"&&(x.hp===pid||x.ap===pid)),lv=bidLive(f);
            if(g){const o=bidPl(g.hp===pid?g.ap:g.hp);out.push({tone:"warn",t:"Play Game "+g.slot+" v "+(o?o.name:"your opponent"),b:bidWhen(f.deadline)+". Send the score on the match page.",btn});}
            else out.push({tone:"info",t:myTeam.name+" v "+opp.name+" is live",b:lv.n+" of "+(f.games||[]).length+" results in · "+lv.h+"–"+lv.a+".",btn});}
        });
        if(!F.length)out.push({tone:"info",t:"No match for "+myTeam.name+" right now",b:"Check the tables and the bracket.",btn:go("Open tournament","data-autab=\"tour\"")});
      }else out.push({tone:"info",t:c.status==="ko"?"The knockouts are on":"The group stage is on",b:"Follow every fixture, table and the bracket.",btn:go("Open tournament","data-autab=\"tour\"")});
    }
    return out;
  }
  function auHomeHtml(){
    const B=auB,a=B.auction;
    let h='<section class="au-next"><h3 class="au-sub">Your next step</h3>'+auNextSteps().map(s=>'<div class="au-nx t-'+s.tone+'"><div><b>'+esc(s.t)+'</b><p>'+esc(s.b)+'</p></div>'+(s.btn?'<button type="button" class="primary" '+s.btn.attr+'>'+esc(s.btn.lab)+'</button>':'')+'</div>').join("")+'</section>';
    const joined=B.me&&B.me.status!=="removed";
    h+='<section id="auProfile" class="au-prof"><h3 class="au-sub">My profile</h3>';
    if(a.status==="open"||joined)h+='<div id="auJoin">'+auJoinHtml()+'</div>';
    h+=auMyInfoHtml()+'</section>';
    if(a.status==="finished")h+=auSummaryHtml();
    return h;
  }
  function auMiniLive(){
    const a=auB.auction;if(a.status!=="live")return '';
    const p=a.cur_member&&a.lot_status!=="idle"?auMem(a.cur_member):null,l=a.cur_leader?auMem(a.cur_leader):null;
    return '<button type="button" class="au-minilive" data-autab="auction"><span class="au-live"><i></i>LIVE</span><span>'+(p?'<b>'+esc(p.name)+'</b> · '+a.cur_bid+(l?' · '+esc(auTeam(l))+' leads':' · no bids yet'):'Next player coming up')+'</span><em>Open auction</em></button>';
  }
  function auLiveExtras(){
    const B=auB,a=B.auction,me=B.me,mg=B.members.filter(m=>m.role==="manager"&&m.status==="approved").sort((x,y)=>y.purse-x.purse);
    const q=auQueue().slice(0,3),sold=B.picks.filter(k=>!k.retained).slice(-6).reverse();
    let h='<div class="au-extra">';
    h+='<div class="au-purses" aria-label="Every team’s purse">'+mg.map(m=>{const sq=auSquad(m.id).length;return '<div class="au-ps'+(a.cur_leader===m.id?' lead':'')+(me&&me.member_id===m.id?' you':'')+'" style="--tc:'+esc(m.team_color||"#1d4ed8")+'">'+auCrest(m,26)+'<span><b>'+esc(auTeam(m))+'</b><small>'+m.purse+' left · '+Math.max(0,a.max_squad-sq)+' spots</small></span></div>';}).join("")+'</div>';
    h+='<div class="au-cols"><div class="au-col"><h4>Next up</h4>'+(q.length?q.map((m,i)=>'<div class="au-q"><span class="au-qn">'+(i+1)+'</span>'+avBig(m.name,m.player_id,"au-av sm")+'<b>'+esc(m.name)+'</b>'+auChip(m.tier)+'<small>'+auPrice(a,m)+'</small></div>').join(""):'<p class="small">No one left in the queue.</p>')+'</div>'
      +'<div class="au-col"><h4>Just sold</h4>'+(sold.length?sold.map(k=>{const p=auMem(k.member_id),t=auMem(k.manager_id);return '<div class="au-q">'+(t?auCrest(t,22):'')+'<b>'+esc(p?p.name:"")+'</b><small>to '+esc(auTeam(t))+'</small><em>'+k.price+'</em></div>';}).join(""):'<p class="small">Nobody sold yet.</p>')+'</div></div></div>';
    return h;
  }
  // ---- Teams & Players ----
  function auTeamsTabHtml(){
    const v=[["teams","Teams"],["players","Players"],["changes","Info changes"]];
    let h='<div class="bid-views">'+v.map(x=>'<button type="button" class="'+(auSub===x[0]?'on':'')+'" data-ausub="'+x[0]+'">'+x[1]+'</button>').join("")+'</div>';
    if(auSub==="players")h+='<div id="auPoolBox">'+auPoolHtml($("auSearch")?$("auSearch").value:"")+'</div>';
    else if(auSub==="changes")h+=auChangesHtml();
    else h+=auSquadsHtml()||'<div class="panel soft"><p>No teams yet. Managers appear here once approved.</p></div>';
    return h;
  }
  // ---- Rules (English / Bangla) ----
  function auRulesTabHtml(){
    const a=auB.auction,c=auComp()||{},L=auLang==="bn",n=v=>L?String(v).replace(/[0-9]/g,d=>"০১২৩৪৫৬৭৮৯"[d]):String(v);
    const M=c.matches_per_fixture||8,Q=c.qualify_per_group||2,S=c.sub_limit??6,W=c.swap_limit??6,E=c.emerg_limit??2,cut=100-(a.unsold_cut_pct||0);
    const R=[
      ["🔨",L?"নিলাম কীভাবে চলে":"How the auction works",L?["খেলোয়াড়রা পুলে যোগ দেয়, ম্যানেজাররা আবেদন করে দল বানায়।","নিলামের দিন একবারে একজন খেলোয়াড় ব্লকে ওঠে। প্রতিটি বিডে দাম বাড়ে "+n(a.bid_step)+" করে। এক ট্যাপে দুই ধাপও বাড়াতে পারেন।","টাইমার "+n(a.timer_secs)+" সেকেন্ড। নতুন বিড এলে অন্তত ৮ সেকেন্ড যোগ হয়। সময় শেষ হলে সর্বোচ্চ বিডার খেলোয়াড়কে কিনে নেয়।"]:["Players join the pool. Managers apply and build a team.","On auction day one player at a time goes on the block. Each bid adds "+a.bid_step+". You can also jump two steps with one tap.","The timer is "+a.timer_secs+" seconds and every new bid gives at least 8 more. When time runs out, the highest bidder buys the player."]],
      ["💰",L?"পার্স ও বেস প্রাইস":"Purse and base prices",L?["প্রত্যেক ম্যানেজার "+n(a.purse)+" পার্স নিয়ে শুরু করে।","বেস প্রাইস: টিয়ার A "+n(a.base_a)+", B "+n(a.base_b)+", C "+n(a.base_c)+"। স্কোয়াড "+n(a.min_squad)+"–"+n(a.max_squad)+" জন।","পার্স গার্ড "+(a.purse_guard?"চালু":"বন্ধ")+"। চালু থাকলে ন্যূনতম স্কোয়াড বেস প্রাইসে পূরণের টাকা রেখে দিতে হয়, তাই সর্বোচ্চ বিড পার্সের চেয়ে কম হতে পারে।"]:["Every manager starts with a purse of "+a.purse+".","Base prices: Tier A "+a.base_a+", B "+a.base_b+", C "+a.base_c+". Squads have "+a.min_squad+" to "+a.max_squad+" players.","Purse guard is "+(a.purse_guard?"on":"off")+". When on, you must keep enough to fill your minimum squad at base price, so your max bid can be lower than your purse."]],
      ["🔁",L?"আনসোল্ড ও ড্রাফট":"Unsold and draft",L?["কেউ বিড না করলে খেলোয়াড় আনসোল্ড।","সবাই একবার ব্লকে ওঠার পর অ্যাডমিন বেস প্রাইসের "+n(cut)+"% দামে আনসোল্ড রাউন্ড চালাতে পারেন।","তারপরও যারা বাকি থাকে তাদের ড্রাফট করা হয়: যে দলের পার্সে বেশি টাকা, সে আগে বাছাই করে। ভুল হলে অ্যাডমিন শেষ বিক্রি বাতিল করতে পারেন।"]:["If nobody bids, the player is unsold.","After everyone has been through, the admin can run an unsold round at "+cut+"% of the base price.","Anyone still left is drafted: the team with the most purse picks first. The admin can undo the last sale if something went wrong."]],
      ["⚔️",L?"ফিক্সচার কীভাবে জেতা যায়":"How a fixture is won",L?["প্রতিটি ফিক্সচার দল বনাম দল, "+n(M)+"টি ওয়ান-অন-ওয়ান ম্যাচে। ম্যানেজাররা ক্রম অনুযায়ী লাইনআপ দেয়; ১ নম্বর খেলে ১ নম্বরের সাথে।","দুই লাইনআপ জমা না হওয়া পর্যন্ত গোপন থাকে। যে দল বেশি ম্যাচ জেতে, ফিক্সচার তাদের। গোল গণনা হয় না, ড্র ম্যাচ কারো নয়। জয় ৩ পয়েন্ট, ড্র ১।","গ্রুপে হোম-অ্যাওয়ে খেলা হয়। প্রতি গ্রুপের সেরা "+n(Q)+" দল নকআউটে যায় (দুই লেগ, ফাইনাল এক লেগ)। সমান হলে ডিসাইডার: প্রত্যেক ম্যানেজার একজন খেলোয়াড় বাছাই করে; ড্র হলে আবার খেলা হয়।"]:["Every fixture is Team v Team over "+M+" one-on-one matches. Managers send a lineup in order: 1st plays 1st, and so on.","Lineups stay hidden until both are in. The team with more match wins takes the fixture. Goals don’t count and a drawn match counts for nobody. Win 3 points, draw 1.","Groups play home and away. The top "+Q+" in each group reach the knockouts (two legs, one-leg final). Level? A decider: each manager picks one player, and a drawn decider is replayed."]],
      ["🔄",L?"সাব ও সোয়াপ":"Subs and swaps",L?["ম্যাচ পেজ থেকে ম্যানেজাররা বেঞ্চের খেলোয়াড় সাব করতে বা নিজেদের দুই খেলোয়াড় সোয়াপ করতে পারে।","নরমাল: ডেডলাইনের ১০ মিনিট আগে (রেসপন্স টাইম) পর্যন্ত। ইমার্জেন্সি: শেষ ১০ মিনিটে।","প্রতি দলে "+n(S)+" সাব, "+n(W)+" সোয়াপ, এর মধ্যে "+n(E)+"টি ইমার্জেন্সি। নরমাল মুভ ৫ মিনিটের মধ্যে বাতিল করা যায়, ইমার্জেন্সি যায় না।"]:["On the match page, managers can sub in a bench player or swap two of their players.","Normal: until 10 minutes before the deadline (response time). Emergency: in the last 10 minutes.","Each team gets "+S+" subs and "+W+" swaps, up to "+E+" of them emergency. A normal move can be undone within 5 minutes; an emergency one can’t."]],
      ["⏰",L?"ডেডলাইন ও তথ্য":"Deadlines and your info",L?["প্রতিটি ফিক্সচারের ডেডলাইন ম্যাচ পেজে ও নোটিফিকেশন বেলে দেখা যায়। ম্যাচ পেজ থেকে স্কোর পাঠান; অ্যাডমিন অনুমোদন দেন।","ম্যাচ শুরু হলে গেম UID ও ডিভাইস লক হয়ে যায়। গ্রুপ পর্বের পর অল্প সময়ের জন্য খোলে।","লক থাকা অবস্থায় বদলাতে চাইলে Home ট্যাবের My profile থেকে অনুরোধ পাঠান।"]:["Every fixture has a deadline on its match page and in your bell. Send scores on the match page; the admins approve them.","Your game UID and device lock when matches start. They open again for a short window after the group stage.","Need a change while locked? Send a request from My profile on the Home tab."]]];
    if(!auTierOK())R[1][2]=R[1][2].map(x=>/Tier A|টিয়ার A/.test(x)?(L?"স্কোয়াড "+n(a.min_squad)+"–"+n(a.max_squad)+" জন।":"Squads have "+a.min_squad+" to "+a.max_squad+" players."):x);
    if(a.manual)R[0]=["🔨",L?"নিলাম (অফলাইন)":"The auction (offline)",L?["এই সিজনে নিলাম হবে অফলাইনে। ম্যানেজাররা সাইটের বাইরে বিড করবে।","প্রতিটি বিক্রি দামসহ অ্যাডমিন এখানে যোগ করবেন, তাই দল ও দাম এখানেই দেখা যাবে।","পার্স ও স্কোয়াড সীমা আগের মতোই।"]:["This season the auction is held offline. Managers bid outside the site.","Admins add every sale here with its price, so teams and prices show up on this page.","Purse and squad limits still apply."]];
    const FAQ=L?[["দুই দল সমান ম্যাচ জিতলে?","গ্রুপে ড্র, দুই দল ১ পয়েন্ট করে। নকআউটে দুই লেগ মিলিয়ে হিসাব; তারপরও সমান হলে ডিসাইডার।"],["আমি বিড করতে পারছি না কেন?","বিড বাটনের নিচে কারণ লেখা থাকে: স্কোয়াড পূর্ণ, পার্স গার্ড, আপনিই সর্বোচ্চ বিডার, অথবা নিলাম বিরতিতে।"],["ম্যানেজার কি খেলে?","হ্যাঁ। ম্যানেজার নিজের দলের হয়ে খেলে।"],["ডেডলাইন মিস করলে?","অ্যাডমিন ফলাফল ঠিক করেন। খেলতে না পারলে আগেই ম্যানেজারকে জানান, যাতে সময়মতো সাব করা যায়।"],["UID বদলানো যাবে?","ম্যাচ শুরুর আগে My profile থেকে যাবে। পরে শুধু এডিট উইন্ডোতে বা অনুরোধ পাঠিয়ে।"]]
      :[["What if both teams win the same number of matches?","In the groups it’s a draw, 1 point each. In the knockouts both legs are added up; still level means a decider."],["Why can’t I bid?","The reason shows under the bid button: squad full, purse guard, you’re already the highest bidder, or the auction is paused."],["Does the manager play?","Yes. Managers play for their own team."],["What if I miss my deadline?","The admins decide the result. If you can’t play, tell your manager early so they can sub you in time."],["Can I change my UID?","Yes, from My profile before matches start. After that only in the edit window or by sending a request."]];
    const G=L?[["পার্স","নিলামে খরচ করার মোট টাকা"],["বেস প্রাইস","একজন খেলোয়াড়ের শুরুর দাম"],["ব্লক","যে খেলোয়াড়ের জন্য এখন বিড চলছে"],["আনসোল্ড রাউন্ড","কম দামে না-বিক্রি খেলোয়াড়দের আবার তোলা"],["ড্রাফট","বাকি খেলোয়াড়দের দলে ভাগ করা"],["ফিক্সচার","দল বনাম দল, অনেকগুলো ম্যাচ নিয়ে"],["ম্যাচ","একজন বনাম একজন একটি খেলা"],["ডিসাইডার","সমতা ভাঙার একটি ম্যাচ"],["রেসপন্স টাইম","ডেডলাইনের আগের শেষ ১০ মিনিট"]]
      :[["Purse","Money you can spend in the auction"],["Base price","A player’s starting price"],["On the block","The player being bid for now"],["Unsold round","Unsold players go up again, cheaper"],["Draft","Sharing out the players left at the end"],["Fixture","Team v Team, made of several matches"],["Match","One player v one player"],["Decider","One extra match that breaks a tie"],["Response time","The last 10 minutes before a deadline"]];
    return '<div class="au-rules-tab"'+(L?' lang="bn"':'')+'><div class="au-rhead"><h3 class="au-sub">'+(L?"নিয়মকানুন":"How the Bid Cup works")+'</h3><div class="mv-type" role="group" aria-label="Language"><button type="button" class="'+(L?'':'on')+'" data-aulang="en">English</button><button type="button" class="'+(L?'on':'')+'" data-aulang="bn">বাংলা</button></div></div>'
      +auRules(a)
      +'<div class="au-rcards">'+R.map(r=>'<article class="au-rc"><span class="au-ri" aria-hidden="true">'+r[0]+'</span><h4>'+esc(r[1])+'</h4>'+r[2].map(p=>'<p>'+esc(p)+'</p>').join("")+'</article>').join("")+'</div>'
      +'<h3 class="au-sub">'+(L?"প্রশ্ন ও উত্তর":"Questions")+'</h3><div class="au-faq">'+FAQ.map(f=>'<details><summary>'+esc(f[0])+'</summary><p>'+esc(f[1])+'</p></details>').join("")+'</div>'
      +'<h3 class="au-sub">'+(L?"শব্দকোষ":"Words we use")+'</h3><dl class="au-gloss">'+G.map(g=>'<div><dt>'+esc(g[0])+'</dt><dd>'+esc(g[1])+'</dd></div>').join("")+'</dl>'+'</div>';
  }
  // ---- Control room ----
  function auControlHtml(){
    const B=auB,a=B.auction,c=auComp(),P=auAdminParts();
    if(a.status==="finished"&&!bidC)bidLoad();
    const mg=B.members.filter(m=>m.role==="manager"),pl=B.members.filter(m=>m.role==="player"&&m.status==="approved");
    const pend=c?bidC.fixtures.reduce((n,f)=>n+(f.games||[]).filter(g=>g.status==="submitted").length,0):0;
    const fin=c&&c.status==="finished"?bidC.ties.find(t=>t.label==="Final"):null,champ=fin&&bidTeam(fin.winner);
    const S=[
      {t:"Sign-ups",d:"Members join as players or managers. Approve managers, set tiers and retentions in the Players list.",done:a.status!=="open",cur:a.status==="open",
        b:'<p class="small">'+mg.filter(m=>m.status==="approved").length+' of '+a.manager_slots+' managers approved · '+mg.filter(m=>m.status==="pending").length+' waiting · '+pl.length+' players.</p><div class="au-act"><button type="button" class="secondary" data-autab="auction">Approve managers</button><button type="button" class="secondary" data-ausubgo="players">Players and tiers</button><button type="button" class="secondary" data-areg="'+(a.reg_open?"close":"open")+'">'+(a.reg_open?"Close sign-ups":"Reopen sign-ups")+'</button></div>'+(a.is_test&&a.status==="open"?auTestAddHtml():'')},
      (a.manual?{t:"Rules",d:"Purse, squad size and base prices. Live bidding on the site is off: the auction is held offline.",done:a.status!=="open",cur:a.status==="open",b:(a.status==="open"?P.rules+auModeHtml():'')}
        :{t:"Rules and start",d:"Set the purse, prices and timer, then go live. Rules lock once it starts.",done:a.status!=="open",cur:a.status==="open",b:(a.status==="open"?P.rules+auModeHtml()+P.start:'')}),
      a.manual?{t:"Record the offline auction",d:"Add each sale with its price as it happens. Finish when every team is done.",done:a.status==="finished",cur:a.status==="open",b:(a.status==="open"?auManualHtml():'')}:
      {t:"Run the auction",d:"Next player, pause, unsold round, draft, undo and finish are on the Auction screen.",done:a.status==="finished",cur:a.status==="live",b:P.live+(a.status==="live"?'<div class="au-act"><button type="button" class="primary" data-autab="auction">Open the auction screen</button></div>':'')},
      {t:"Create the tournament",d:"Each approved manager becomes a team with the players they bought.",done:!!c,cur:a.status==="finished"&&!c,b:(a.status==="finished"&&!c?'<div class="au-act"><button type="button" class="primary" data-bid="create">Create tournament</button></div>':'')},
      {t:"Format and groups",d:"Matches per fixture, groups, teams through. Draw the groups and start.",done:!!c&&c.status!=="setup",cur:!!c&&c.status==="setup",b:(c&&c.status==="setup"?bidSetupHtml():'')},
      {t:"Group stage",d:"Approve scores and move deadlines from each match page.",done:!!c&&["group_done","ko","finished"].includes(c.status),cur:!!c&&c.status==="group",b:(c&&c.status==="group"?bidSetupHtml()+'<div class="au-act"><button type="button" class="secondary" data-autab="tour">Open fixtures</button></div>':'')},
      {t:"Knockouts",d:"Start the bracket from the tables. Two legs, one-leg final, deciders when level.",done:!!c&&c.status==="finished",cur:!!c&&(c.status==="group_done"||c.status==="ko"),b:(c&&(c.status==="group_done"||c.status==="ko")?bidSetupHtml()+'<div class="au-act"><button type="button" class="secondary" data-autab="tour">Open bracket</button></div>':'')},
      {t:"Champion",d:"Share the champion card with the group.",done:!!champ,cur:false,b:(champ?'<p><b>'+esc(champ.name)+'</b> won the Bid Cup.</p><div class="au-act"><button type="button" class="primary" data-aucard="champ">Champion card</button></div>':'')}];
    const curI=S.findIndex(s=>s.cur);
    let h=(pend?'<div class="panel au-reqs"><h3>'+pend+' score'+(pend>1?'s':'')+' to approve</h3><p class="small">Open the fixture in Tournament to approve or reject.</p><div class="au-act"><button type="button" class="secondary" data-autab="tour">Open fixtures</button></div></div>':'')+P.reqs;
    h+='<ol class="cr-steps">'+S.map((s,i)=>'<li class="cr-step '+(s.done?'done':s.cur?'now':'')+'"><details'+(s.cur?' open':'')+'><summary><i aria-hidden="true">'+(s.done?'✓':i+1)+'</i><span><b>'+s.t+'</b><small>'+(s.done?'Done':s.cur?(i===curI?'Do this now':'Then this'):'Later')+'</small></span></summary><div class="cr-body"><p class="small">'+s.d+'</p>'+(s.b||'')+'</div></details></li>').join("")+'</ol>';
    h+='<h3 class="au-sub">Any time</h3>'+P.dates+P.archive;
    return h;
  }
  // ---- offline (manual) auction ----
  function auModeHtml(){
    const a=auB.auction;
    return '<div class="panel au-mode"><div><b>'+(a.manual?'Offline auction is on':'Live auction on the site')+'</b><p class="small">'+(a.manual?'Live bidding is turned off. You record each sale and its price here.':'Managers bid live on the site on auction day.')+'</p></div><button type="button" class="secondary" data-amtoggle="'+(a.manual?'0':'1')+'">'+(a.manual?'Switch to live bidding':'Hold the auction offline')+'</button></div>';
  }
  function auManualHtml(){
    const B=auB,a=B.auction,picked=new Set(B.picks.map(k=>k.member_id));
    const mg=B.members.filter(m=>m.role==="manager"&&m.status==="approved");
    const pool=B.members.filter(m=>m.role==="player"&&m.status==="approved"&&!picked.has(m.id)).sort((x,y)=>(x.tier||"").localeCompare(y.tier||"")||x.name.localeCompare(y.name));
    const sold=B.picks.filter(k=>!k.retained).slice().reverse();
    let h='<div class="panel au-form au-manual"><h3>Record a sale</h3>';
    if(!mg.length)h+='<p class="small">Approve at least one manager first.</p>';
    else if(!pool.length)h+='<p class="small">Every approved player has a team.</p>';
    else h+='<form id="auManual" class="au-mform"><label>Player<select name="player" required><option value="">Choose player</option>'+pool.map(m=>'<option value="'+esc(m.id)+'" data-base="'+auPrice(a,m)+'">'+esc(m.name)+' · Tier '+esc(m.tier||"")+' · base '+auPrice(a,m)+'</option>').join("")+'</select></label>'
      +'<label>Bought by<select name="manager" required><option value="">Choose team</option>'+mg.map(m=>{const sq=auSquad(m.id).length;return '<option value="'+esc(m.id)+'"'+(sq>=a.max_squad?' disabled':'')+'>'+esc(auTeam(m))+' · purse '+m.purse+' · '+Math.max(0,a.max_squad-sq)+' spots</option>';}).join("")+'</select></label>'
      +'<label>Price<input name="price" type="number" min="0" step="1" required inputmode="numeric"></label><button class="primary" type="submit">Record sale</button></form>';
    h+='<p class="small">'+B.picks.length+' players have teams · '+pool.length+' still to sell.</p>';
    if(sold.length)h+='<div class="au-msold">'+sold.map(k=>{const p=auMem(k.member_id),t=auMem(k.manager_id);return '<div class="au-q">'+(t?auCrest(t,22):'')+'<b>'+esc(p?p.name:"")+'</b><small>to '+esc(auTeam(t))+'</small><em>'+k.price+'</em><button type="button" class="au-rcbtn" data-amundo="'+esc(k.member_id)+'">Undo</button></div>';}).join("")+'</div>';
    h+='<div class="au-act"><button type="button" class="primary" data-amfinish="1">Finish the auction</button></div><p class="small">Players not sold become unsold. After that, create the tournament from the Control room.</p></div>';
    return h;
  }
  document.addEventListener("change",e=>{const t=e.target;if(t.name==="player"&&t.closest("#auManual")){const o=t.selectedOptions[0],pr=t.form.elements.price;if(o&&o.dataset.base&&pr)pr.value=o.dataset.base;}});
  document.addEventListener("submit",async e=>{const f=e.target;if(f.id!=="auManual")return;e.preventDefault();const fd=new FormData(f);
    await auCall("auction_manual_sale",{p_player:fd.get("player"),p_manager:fd.get("manager"),p_price:Number(fd.get("price"))},"Sale recorded.");});
  document.addEventListener("click",async e=>{const t=e.target;if(!t.closest)return;
    const u=t.closest("[data-amundo]");if(u){if(!confirm("Undo this sale? The price goes back to the team’s purse."))return;await auCall("auction_manual_unsell",{p_player:u.dataset.amundo},"Sale undone.");return;}
    const f=t.closest("[data-amfinish]");if(f){if(!confirm("Finish the auction? Players not sold become unsold and teams are locked."))return;await auCall("auction_manual_finish",{p_id:auId},"Auction finished.");return;}
    const m=t.closest("[data-amtoggle]");if(m){await auCall("auction_set_manual",{p_id:auId,p_manual:m.dataset.amtoggle==="1"},m.dataset.amtoggle==="1"?"The auction will be held offline.":"Live bidding is back on.");return;}
  });
  // ---- Share cards ----
  function auCardCanvas(W,H){const cv=document.createElement("canvas");cv.width=W;cv.height=H;return [cv,cv.getContext("2d")];}
  function drawTeamCard(m){
    const a=auB.auction,sq=auSquad(m.id).map(k=>({k,p:auMem(k.member_id)})).filter(x=>x.p).sort((x,y)=>(x.p.tier||"").localeCompare(y.p.tier||"")||y.k.price-x.k.price);
    const n=sq.length,two=n>8,rows=two?Math.ceil(n/2):n,rowH=74,top=560,W=1080,H=Math.max(1080,top+rows*rowH+190),[cv,c]=auCardCanvas(W,H),col=m.team_color||"#1d4ed8";
    bcBackdrop(c,W,H,col,null);bcHeader(c,W,bcCrestImg,a.name,"Team reveal","SQUAD");
    cvCrest(c,W/2,290,170,col,auTeam(m),m.team_logo);
    c.textAlign="center";c.fillStyle="#fff";bcFit(c,auTeam(m).toUpperCase(),W-160,66,"900");c.fillText(auTeam(m).toUpperCase(),W/2,432);
    c.fillStyle="#c9d4ec";c.font="600 24px "+BC_B;c.fillText("Manager: "+m.name,W/2,470);
    const spent=sq.reduce((s,x)=>s+x.k.price,0),st=[["PLAYERS",n],["SPENT",spent],["PURSE LEFT",m.purse]];
    st.forEach((x,i)=>{const cx=W/2+(i-1)*260;bcSpace(c,2);c.fillStyle="#8a9bc0";c.font="700 16px "+BC_D;c.fillText(x[0],cx,512);bcSpace(c,0);c.fillStyle="#f6b73c";c.font="800 30px "+BC_D;c.fillText(String(x[1]),cx,546);});
    const tc={A:"#f6b73c",B:"#60a5fa",C:"#94a3b8"};
    sq.forEach((x,i)=>{const colI=two?Math.floor(i/rows):0,ri=two?i%rows:i,bw=two?470:900,bx=two?(70+colI*(bw+0)+(colI?20:0)):90,y=top+20+ri*rowH;
      c.fillStyle="rgba(255,255,255,.06)";rrect(c,bx,y,bw,60,14);c.fill();
      if(x.p.tier&&auTierOK()){c.fillStyle=tc[x.p.tier]||"#94a3b8";rrect(c,bx+14,y+14,32,32,8);c.fill();c.fillStyle="#0b1224";c.font="800 18px "+BC_D;c.textAlign="center";c.fillText(x.p.tier,bx+30,y+37);}
      c.textAlign="left";c.fillStyle="#fff";bcFit(c,x.p.name,bw-170,26,"700",BC_B);c.fillText(x.p.name,bx+62,y+39);
      c.textAlign="right";c.fillStyle="#f6b73c";c.font="800 26px "+BC_D;c.fillText(String(x.k.price)+(x.k.retained?" R":""),bx+bw-18,y+40);});
    if(!n){c.textAlign="center";c.fillStyle="#8a9bc0";c.font="600 26px "+BC_B;c.fillText("No players yet",W/2,top+60);}
    bcFooter(c,W,H,new Date().toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}));
    return cv;
  }
  function drawRecapCard(){
    const B=auB,a=B.auction,sold=B.picks.filter(k=>!k.retained).map(k=>({k,p:auMem(k.member_id),t:auMem(k.manager_id)})).filter(x=>x.p&&x.t);
    const top=[...sold].sort((x,y)=>y.k.price-x.k.price).slice(0,5);
    const barg=!auTierOK()?null:[...sold].filter(x=>x.p.tier&&x.p.tier!=="C").sort((x,y)=>x.k.price/Math.max(1,auBase(a,x.p.tier))-y.k.price/Math.max(1,auBase(a,y.p.tier)))[0]||null;
    const mg=B.members.filter(m=>m.role==="manager"&&m.status==="approved").map(m=>({m,v:auSquad(m.id).reduce((s,k)=>s+k.price,0)})).sort((x,y)=>y.v-x.v);
    const W=1080,H=Math.max(1080,460+top.length*86+(barg?120:0)+70+mg.length*58+150),[cv,c]=auCardCanvas(W,H);
    bcBackdrop(c,W,H,"#f6b73c","#1d4ed8");bcHeader(c,W,bcCrestImg,a.name,"Auction recap",sold.length+" SOLD");
    c.textAlign="center";c.fillStyle="#fff";c.font="900 74px "+BC_D;c.fillText("AUCTION RECAP",W/2,262);
    bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText("TOP BUYS",W/2,336);bcSpace(c,0);
    let y=362;top.forEach((x,i)=>{c.fillStyle=i===0?"rgba(246,183,60,.18)":"rgba(255,255,255,.06)";rrect(c,90,y,900,70,16);c.fill();
      c.textAlign="left";c.fillStyle="#f6b73c";c.font="900 32px "+BC_D;c.fillText(String(i+1),118,y+46);
      cvCrest(c,190,y+35,44,x.t.team_color||"#1d4ed8",auTeam(x.t),x.t.team_logo);
      c.textAlign="left";c.fillStyle="#fff";bcFit(c,x.p.name,430,28,"700",BC_B);c.fillText(x.p.name,230,y+44);
      c.fillStyle="#8a9bc0";c.font="500 20px "+BC_B;c.textAlign="right";c.fillText(auTeam(x.t),860,y+44);
      c.fillStyle="#f6b73c";c.font="800 30px "+BC_D;c.fillText(String(x.k.price),968,y+46);y+=86;});
    if(barg){y+=10;c.fillStyle="rgba(34,197,94,.15)";rrect(c,90,y,900,84,16);c.fill();c.textAlign="left";bcSpace(c,2);c.fillStyle="#4ade80";c.font="800 18px "+BC_D;c.fillText("BEST BARGAIN",118,y+32);bcSpace(c,0);
      c.fillStyle="#fff";c.font="700 28px "+BC_B;c.fillText(barg.p.name+"  ·  "+auTeam(barg.t),118,y+66);c.textAlign="right";c.fillStyle="#4ade80";c.font="800 30px "+BC_D;c.fillText(barg.k.price+" (base "+auBase(a,barg.p.tier)+")",968,y+56);y+=110;}
    y+=20;c.textAlign="center";bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText("TEAM SPEND",W/2,y);bcSpace(c,0);y+=26;
    const mx=Math.max(1,...mg.map(x=>x.v));mg.forEach(x=>{const col=x.m.team_color||"#1d4ed8";cvCrest(c,112,y+22,38,col,auTeam(x.m),x.m.team_logo);c.textAlign="left";c.fillStyle="#fff";bcFit(c,auTeam(x.m),200,22,"700",BC_B);c.fillText(auTeam(x.m),140,y+30);
      c.fillStyle="rgba(255,255,255,.08)";rrect(c,360,y+10,520,24,12);c.fill();c.fillStyle=col;rrect(c,360,y+10,Math.max(24,520*x.v/mx),24,12);c.fill();c.textAlign="right";c.fillStyle="#f6b73c";c.font="800 24px "+BC_D;c.fillText(String(x.v),968,y+31);y+=58;});
    bcFooter(c,W,H,new Date().toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}));
    return cv;
  }
  function drawChampionCard(){
    const c0=auComp(),fin=bidC.ties.find(t=>t.label==="Final"),w=fin&&bidTeam(fin.winner);if(!w)return null;
    const ru=bidTeam(fin.winner===fin.a?fin.b:fin.a),ff=bidC.fixtures.find(f=>f.tie_id===fin.id&&f.status==="done");
    const W=1080,H=1350,[cv,c]=auCardCanvas(W,H),col=w.color||"#1d4ed8";
    bcBackdrop(c,W,H,col,"#f6b73c");bcHeader(c,W,bcCrestImg,c0.name,"Final","CHAMPIONS");
    // trophy
    const tx=W/2,ty=330;c.save();const g=c.createLinearGradient(tx-120,ty-140,tx+120,ty+140);g.addColorStop(0,"#fde68a");g.addColorStop(.5,"#f6b73c");g.addColorStop(1,"#b7791f");c.fillStyle=g;
    c.beginPath();c.moveTo(tx-110,ty-130);c.lineTo(tx+110,ty-130);c.bezierCurveTo(tx+110,ty+10,tx+40,ty+50,tx+18,ty+60);c.lineTo(tx+18,ty+110);c.lineTo(tx+70,ty+130);c.lineTo(tx+70,ty+150);c.lineTo(tx-70,ty+150);c.lineTo(tx-70,ty+130);c.lineTo(tx-18,ty+110);c.lineTo(tx-18,ty+60);c.bezierCurveTo(tx-40,ty+50,tx-110,ty+10,tx-110,ty-130);c.closePath();c.fill();
    c.lineWidth=16;c.strokeStyle=g;c.beginPath();c.arc(tx-120,ty-70,40,Math.PI*.5,Math.PI*1.5);c.stroke();c.beginPath();c.arc(tx+120,ty-70,40,-Math.PI*.5,Math.PI*.5);c.stroke();c.restore();
    cvCrest(c,tx,ty-40,90,col,w.name,w.logo);
    c.textAlign="center";bcSpace(c,8);c.fillStyle="#f6b73c";c.font="900 44px "+BC_D;c.fillText("CHAMPIONS",W/2,562);bcSpace(c,0);
    c.fillStyle="#fff";bcFit(c,w.name.toUpperCase(),W-140,96,"900");c.fillText(w.name.toUpperCase(),W/2,668);
    if(ff){const hs=ff.home===w.id?ff.hw:ff.aw,as=ff.home===w.id?ff.aw:ff.hw;c.fillStyle="#c9d4ec";c.font="600 30px "+BC_B;c.fillText("Final: "+w.name+" "+hs+"–"+as+" "+(ru?ru.name:"")+(fin.dsa!=null?" · decider "+fin.dsa+"–"+fin.dsb:""),W/2,724);}
    const ps=(w.players||[]);c.fillStyle="rgba(255,255,255,.12)";c.fillRect(140,770,W-280,2);
    bcSpace(c,3);c.fillStyle="#8a9bc0";c.font="700 18px "+BC_D;c.fillText("SQUAD",W/2,812);bcSpace(c,0);
    const cols=ps.length>8?2:1,rows=Math.ceil(ps.length/cols);ps.forEach((p,i)=>{const ci=Math.floor(i/rows),ri=i%rows,x=cols===2?(ci?W/2+200:W/2-200):W/2;c.fillStyle="#fff";c.font=(p.is_manager?"800 ":"600 ")+"28px "+BC_B;c.fillText(p.name+(p.is_manager?" (M)":""),x,860+ri*44);});
    bcFooter(c,W,H,new Date().toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}));
    return cv;
  }
  async function auCardMake(kind,id,btn){
    if(btn)btn.disabled=true;
    try{await mvFonts();await auLoadLogos(auB.members.map(x=>x.team_logo).concat(bidC&&bidC.teams?bidC.teams.map(t=>t.logo):[]));
      if(kind==="team"){const m=auMem(id);if(m)await presentCard(drawTeamCard(m),"bid-cup-"+auTeam(m).toLowerCase().replace(/[^a-z0-9]+/g,"-")+"-squad.png",auTeam(m)+" squad card");}
      else if(kind==="recap")await presentCard(drawRecapCard(),"bid-cup-auction-recap.png","Auction recap card");
      else if(kind==="champ"){const cv=drawChampionCard();if(cv)await presentCard(cv,"bid-cup-champions.png","Champion card");else toast("No champion yet.");}
    }finally{if(btn)btn.disabled=false;}
  }
  // ---- Tournament helpers ----
  function bidForm(teamId){
    return bidC.fixtures.filter(f=>f.stage==="group"&&f.status==="done"&&(f.home===teamId||f.away===teamId)).sort((x,y)=>x.round-y.round).slice(-5).map(f=>{const me=f.home===teamId?f.hw:f.aw,op=f.home===teamId?f.aw:f.hw;return me>op?"W":me<op?"L":"D";});
  }
  function bidStepsHtml(f){
    const lv=bidLive(f),i=f.status==="lineups"?0:f.status==="playing"?(lv.n?2:1):(f.motm?5:3);
    const S=[["Lineups",f.status==="lineups"?((f.home_in?1:0)+(f.away_in?1:0))+"/2 in":""],["Revealed",""],["Playing",f.status==="playing"?lv.n+"/"+(f.games||[]).length:""],["Result",f.status==="done"?f.hw+"–"+f.aw:""],["MOTM",f.motm?((bidPl(f.motm)||{}).name||""):""]];
    return '<ol class="au-track bm-steps">'+S.map((s,k)=>'<li class="'+(k<i?'done':k===i?'now':'')+'"><i aria-hidden="true">'+(k<i?'✓':k+1)+'</i><b>'+s[0]+'</b>'+(s[1]?'<small>'+esc(s[1])+'</small>':'')+'</li>').join("")+'</ol>';
  }
  document.addEventListener("click",async e=>{
    const t=e.target;if(!t.closest||!$("view-auction")||$("view-auction").classList.contains("hidden"))return;
    const sb=t.closest("[data-ausub]");if(sb){auSub=sb.dataset.ausub;if(auSub==="changes")auLog=null;auPaint(true);return;}
    const sg=t.closest("[data-ausubgo]");if(sg){auTab="teams";auSub=sg.dataset.ausubgo;auPaint(true);window.scrollTo({top:0,behavior:"smooth"});return;}
    const lg=t.closest("[data-aulang]");if(lg){auLang=lg.dataset.aulang;try{localStorage.setItem("bpc-au-lang",auLang);}catch(x){}auPaint(true);return;}
    const jp=t.closest("[data-aujump]");if(jp){const el=$(jp.dataset.aujump);if(el){el.scrollIntoView({behavior:"smooth",block:"start"});const i=el.querySelector("input,select");if(i)setTimeout(()=>i.focus({preventScroll:true}),400);}return;}
    const bg=t.closest("[data-bidgo]");if(bg){auTab="tour";bidOpenMatch(bg.dataset.bidgo);return;}
    const cd=t.closest("[data-aucard]");if(cd){auCardMake(cd.dataset.aucard,cd.dataset.m,cd);return;}
    const pf=t.closest("[data-aupf]");if(pf){const k=pf.dataset.aupf,v=pf.dataset.v;if(k==="st")auPf.st=v;else auPf.tier=auPf.tier===v?"":v;const box=$("auPoolBox");if(box)box.innerHTML=auPoolHtml($("auSearch")?$("auSearch").value:"");return;}
    const ja=t.closest("[data-bidamt]");if(ja){const ok=await auCall("auction_bid",{p_id:auId,p_amount:Number(ja.dataset.bidamt)});if(ok&&navigator.vibrate)try{navigator.vibrate(30);}catch(x){}return;}
  });
  // ---- team logos: shrink on the phone (256 px WebP), pick the team colour from it, upload to the team-logos bucket ----
  async function auPrepLogo(file){
    if(!/^image\//.test(file.type)){toast("Choose an image file for the logo.");return null;}
    if(file.size>8*1024*1024){toast("That image is too big. Pick one under 8 MB.");return null;}
    const url=URL.createObjectURL(file);
    try{
      const img=await new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=url;});
      const S=256,cv=document.createElement("canvas");cv.width=S;cv.height=S;const c=cv.getContext("2d");
      const k=Math.min(S/img.width,S/img.height),w=img.width*k,h=img.height*k;c.drawImage(img,(S-w)/2,(S-h)/2,w,h);
      const d=c.getImageData(0,0,S,S).data;let r=0,g=0,b=0,n=0;
      for(let i=0;i<d.length;i+=16){const R0=d[i],G0=d[i+1],B0=d[i+2],A0=d[i+3];if(A0<200)continue;const mx=Math.max(R0,G0,B0),mn=Math.min(R0,G0,B0);if(mx-mn<40||mx<50||mn>225)continue;r+=R0;g+=G0;b+=B0;n++;}
      const hex=v=>Math.round(v).toString(16).padStart(2,"0"),color=n?"#"+hex(r/n)+hex(g/n)+hex(b/n):"#1d4ed8";
      let blob=await new Promise(res=>cv.toBlob(res,"image/webp",.85));
      if(!blob||blob.type!=="image/webp")blob=await new Promise(res=>cv.toBlob(res,"image/png"));
      if(!blob){toast("Could not read that image.");return null;}
      return {blob,color,ext:blob.type==="image/webp"?"webp":"png"};
    }catch(e){toast("Could not read that image.");return null;}
    finally{URL.revokeObjectURL(url);}
  }
  async function auUploadLogo(logo){
    if(!state.session){toast("Sign in first.");return null;}
    const path=state.session.user.id+"/"+auId+"-"+Date.now()+"."+logo.ext;
    const {error}=await client.storage.from("team-logos").upload(path,logo.blob,{contentType:logo.blob.type,cacheControl:"31536000",upsert:false});
    if(error){toast(error.message);return null;}
    return client.storage.from("team-logos").getPublicUrl(path).data.publicUrl;
  }
  const auLogoImgs={};
  async function auLoadLogos(urls){await Promise.all([...new Set(urls.filter(Boolean))].filter(u=>!(u in auLogoImgs)).map(async u=>{auLogoImgs[u]=await loadImg(u);}));}
  // canvas crest: the uploaded logo if there is one, else the drawn shield
  function cvCrest(c,x,y,size,col,name,logo){
    const im=logo&&auLogoImgs[logo];
    if(im){c.save();c.shadowColor="rgba(0,0,0,.45)";c.shadowBlur=size*.12;const k=Math.min(size/im.width,size/im.height),w=im.width*k,h=im.height*k;c.drawImage(im,x-w/2,y-h/2,w,h);c.restore();return;}
    bcShield(c,x,y,size,col,name);
  }
  // ================= Bid Cup registration cards (manager = purple, player = blue) =================
  const RC_F="'Barlow Condensed', 'Bricolage Grotesque', sans-serif";
  async function rcFonts(){
    if(!document.getElementById("rcFontCss")){const l=document.createElement("link");l.id="rcFontCss";l.rel="stylesheet";l.href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@1,700;1,800;1,900&display=swap";document.head.appendChild(l);}
    try{await Promise.race([Promise.all(["italic 900 80px 'Barlow Condensed'","italic 800 40px 'Barlow Condensed'"].map(f=>document.fonts.load(f))),new Promise(r=>setTimeout(r,2500))]);}catch(e){}
    await mvFonts();
  }
  function rcFit(c,txt,maxW,size,weight,fam){let s=size;do{c.font=(weight||"italic 900")+" "+s+"px "+(fam||RC_F);s-=2;}while(c.measureText(txt).width>maxW&&s>14);return s+2;}
  function rcSlant(c,x,y,w,h,sk){c.beginPath();c.moveTo(x+sk,y);c.lineTo(x+w,y);c.lineTo(x+w-sk,y+h);c.lineTo(x,y+h);c.closePath();}
  function drawRegCard(m,img){
    const a=auB.auction,mgr=m.role==="manager",W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    const P=mgr?{hi:"#b45cff",mid:"#7a10e0",lo:"#2a0866",deep:"#14043a",band:"#7a10e0",line:"rgba(200,150,255,.55)"}:{hi:"#5aa2ff",mid:"#0a43f0",lo:"#06217a",deep:"#030f3d",band:"#0a3df0",line:"rgba(140,190,255,.55)"};
    const Y="#f5f500",INK="#030a2a",season=a.season;
    let s=31;const rnd=()=>{s=(s*9301+49297)%233280;return s/233280;};
    c.fillStyle=INK;c.fillRect(0,0,W,H);
    // ---- hero ----
    const HT=94,HB=860;
    c.save();c.beginPath();c.rect(0,HT,W,HB-HT);c.clip();
    let g=c.createRadialGradient(560,470,40,560,430,760);g.addColorStop(0,P.hi);g.addColorStop(.35,P.mid);g.addColorStop(.75,P.lo);g.addColorStop(1,P.deep);c.fillStyle=g;c.fillRect(0,HT,W,HB-HT);
    // diagonal light bands
    c.globalAlpha=.22;c.fillStyle="#ffffff";[[150,90],[300,40],[380,26]].forEach(([x,w])=>{c.beginPath();c.moveTo(x,HT);c.lineTo(x+w,HT);c.lineTo(x+w-520,HT+520);c.lineTo(x-520,HT+520);c.closePath();c.fill();});c.globalAlpha=1;
    // halftone dots
    const dots=(x0,y0,cols,rows,fade)=>{for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){const k=fade(i,j);if(k<=0)continue;c.fillStyle="rgba(255,255,255,"+(.5*k)+")";c.beginPath();c.arc(x0+i*14,y0+j*14,2.6*k+.4,0,7);c.fill();}};
    dots(6,HT+8,16,18,(i,j)=>1-(i+j)/24);dots(W-230,HB-140,17,10,(i,j)=>(i+j)/26);
    // season number outline
    if(season){c.save();c.font="italic 900 560px "+RC_F;c.textAlign="right";c.lineWidth=4;c.strokeStyle="rgba(255,255,255,.32)";c.strokeText(String(season),1010,600);c.restore();}
    // stadium: dark stands under a lit arc
    const arcY=x=>380+165*Math.sin(Math.PI*x/W);
    c.beginPath();c.moveTo(0,arcY(0));for(let x=0;x<=W;x+=20)c.lineTo(x,arcY(x));c.lineTo(W,HB);c.lineTo(0,HB);c.closePath();
    g=c.createLinearGradient(0,380,0,HB);g.addColorStop(0,P.lo);g.addColorStop(1,P.deep);c.fillStyle=g;c.fill();
    for(let i=0;i<2600;i++){const x=rnd()*W,y=arcY(x)+20+rnd()*(HB-arcY(x));c.fillStyle="rgba(255,255,255,"+(rnd()*.35)+")";c.fillRect(x,y,2,2);}
    c.strokeStyle=P.line;c.lineWidth=2;for(let k=1;k<=4;k++){c.beginPath();for(let x=0;x<=W;x+=20){const y=arcY(x)+60*k+k*k*6;x?c.lineTo(x,y):c.moveTo(x,y);}c.globalAlpha=.55-k*.1;c.stroke();}c.globalAlpha=1;
    c.save();c.shadowColor="#fff";c.shadowBlur=18;c.strokeStyle="rgba(255,255,255,.85)";c.lineWidth=5;c.beginPath();for(let x=0;x<=W;x+=10){const y=arcY(x);x?c.lineTo(x,y):c.moveTo(x,y);}c.stroke();c.restore();
    c.fillStyle="#fff";for(let x=8;x<W;x+=14){c.fillRect(x,arcY(x)+12,7,5);c.globalAlpha=.6;c.fillRect(x+3,arcY(x)+24,6,4);c.globalAlpha=1;}
    // yellow slashes
    c.fillStyle=Y;c.beginPath();c.moveTo(0,300);c.lineTo(84,214);c.lineTo(0,336);c.closePath();c.fill();c.beginPath();c.moveTo(W,640);c.lineTo(990,740);c.lineTo(W,676);c.closePath();c.fill();
    // ---- photo box ----
    const BW=410,BH=500,BX=(mgr?650:540)-BW/2,BY=140,br=26;
    c.save();c.shadowColor=P.hi;c.shadowBlur=50;c.fillStyle="#fff";rrect(c,BX-8,BY-8,BW+16,BH+16,br+6);c.fill();c.restore();
    c.save();rrect(c,BX,BY,BW,BH,br);c.clip();
    if(img){const k=Math.max(BW/img.width,BH/img.height),iw=img.width*k,ih=img.height*k;c.drawImage(img,BX+(BW-iw)/2,BY+Math.min(0,(BH-ih)*.3),iw,ih);}
    else{g=c.createLinearGradient(BX,BY,BX+BW,BY+BH);g.addColorStop(0,P.mid);g.addColorStop(1,P.deep);c.fillStyle=g;c.fillRect(BX,BY,BW,BH);c.fillStyle="rgba(255,255,255,.9)";c.textAlign="center";c.font="italic 900 190px "+RC_F;c.fillText(initials(m.name),BX+BW/2,BY+BH/2+66);}
    g=c.createLinearGradient(0,BY+BH-150,0,BY+BH);g.addColorStop(0,"rgba(3,10,42,0)");g.addColorStop(1,"rgba(3,10,42,.92)");c.fillStyle=g;c.fillRect(BX,BY+BH-150,BW,150);
    c.textAlign="center";bcSpace(c,4);c.fillStyle="#fff";c.font="700 26px "+BC_B;
    if(mgr)c.fillText("PURSE "+(m.purse!=null?m.purse:a.purse),BX+BW/2,BY+BH-30);bcSpace(c,0);
    c.restore();
    // manager logo + team name
    if(mgr){const col=m.team_color||"#1d4ed8",tn=auTeam(m).toUpperCase();
      cvCrest(c,184,262,210,col,auTeam(m),m.team_logo);
      c.fillStyle=INK;rcSlant(c,4,388,360,58,22);c.fill();c.fillStyle="#fff";c.textAlign="left";rcFit(c,tn,300,54);c.fillText(tn,46,436);}
    c.restore();
    // role tag
    c.fillStyle=Y;rcSlant(c,-30,774,416,86,34);c.fill();c.fillStyle="#050505";c.textAlign="left";rcFit(c,mgr?"MANAGER":"PLAYER",mgr?318:300,84);c.fillText(mgr?"MANAGER":"PLAYER",mgr?26:40,846);
    // ---- header ----
    c.fillStyle="#020826";c.fillRect(0,0,W,HT);
    c.fillStyle=Y;c.font="italic 900 64px "+RC_F;c.textAlign="left";c.fillText("///",34,72);
    c.fillStyle="#fff";c.font="italic 900 82px "+RC_F;c.fillText("BPC",128,76);const bw=c.measureText("BPC").width;
    c.strokeStyle="#b8c4ff";c.lineWidth=4;c.beginPath();c.moveTo(128+bw+50,20);c.lineTo(128+bw+34,74);c.stroke();
    const title=String(a.name||"Bid Cup").replace(/^\s*BPC\s*/i,"").replace(/\(.*?\)/g,"").trim().toUpperCase()||"BID CUP",tx=128+bw+66,tagW=season?286:0;
    c.fillStyle="#fff";rcFit(c,title,W-tx-tagW-40,70,"italic 800");c.fillText(title,tx,74);
    if(season){c.fillStyle=Y;rcSlant(c,W-tagW-20,15,tagW,62,30);c.fill();c.fillStyle="#050505";c.textAlign="center";rcFit(c,"SEASON "+season,tagW-70,54);c.fillText("SEASON "+season,W-20-tagW/2,66);}
    // ---- info ----
    c.textAlign="left";bcSpace(c,7);c.fillStyle=Y;c.font="700 34px "+BC_B;c.fillText(mgr?"MANAGER NAME":"PLAYER NAME",54,920);bcSpace(c,0);
    const nm=String(m.name||"").toUpperCase();c.fillStyle="#fff";rcFit(c,nm,960,132,"italic 900");c.fillText(nm,60,1046);
    c.fillStyle="rgba(200,210,255,.6)";c.fillRect(52,1082,976,2);c.fillRect(578,1106,2,138);
    bcSpace(c,7);c.fillStyle=Y;c.font="700 34px "+BC_B;c.fillText(mgr?"MANAGER UID":"PLAYER UID",54,1136);c.fillText("DEVICE",641,1136);bcSpace(c,0);
    const uid=m.uid||"",dev=m.device||"";c.fillStyle="#fff";
    if(uid){rcFit(c,uid,500,52,"italic 800");c.fillText(uid,54,1206);}else c.fillRect(54,1192,52,9);
    if(dev){rcFit(c,dev,390,52,"italic 800");c.fillText(dev,641,1206);}else c.fillRect(641,1190,55,5);
    // footer
    c.fillStyle=P.band;c.fillRect(0,1276,W,H-1276);
    c.fillStyle="#fff";c.font="italic 900 46px "+RC_F;c.textAlign="center";c.fillText("///",200,1330);c.fillText("///",876,1330);
    bcSpace(c,12);c.font="700 34px "+BC_B;c.fillText("REGISTRATION",W/2+6,1326);bcSpace(c,0);
    return cv;
  }
  async function auRegCard(memberId,btn){
    const m=auMem(memberId);if(!m)return;
    if(btn)btn.disabled=true;
    try{await rcFonts();try{await ensureAvatars();}catch(e){}await auLoadLogos([m.team_logo]);
      let mm=m;if(auB.me&&auB.me.member_id===m.id&&auB.my_info)mm=Object.assign({},m,{uid:m.uid||auB.my_info.uid,device:m.device||auB.my_info.device});
      const u=avUrl({id:m.player_id,name:m.name});let img=null;if(u)img=await loadImg(u+(u.includes("?")?"&":"?")+"cors=1");
      await presentCard(drawRegCard(mm,img),"bpc-"+(m.role==="manager"?"manager":"player")+"-card-"+String(m.name).toLowerCase().replace(/[^a-z0-9]+/g,"-")+".png",(m.role==="manager"?"Manager":"Player")+" registration card");
    }finally{if(btn)btn.disabled=false;}
  }
  document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-aregcard]");if(b)auRegCard(b.dataset.aregcard,b);});
  // ================= Messenger (COBEG-style) fixture text: copy out, paste results back =================
  const MT_BLOCKS=["Star","Midnight","Non-Star","Late Night"];
  function mtFmtDay(d){return d?new Date(d).toLocaleDateString([], {month:"short",day:"numeric"}):"";}
  function mtFmtTime(d){return d?new Date(d).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}).replace(/\s/g,"").toLowerCase():"";}
  function mtLine(hn,an,hostH,hostA,hs,as){return hn+(hostH?" 🔑":"")+(hs!=null?" "+hs:"")+" 🆚 "+(as!=null?as+" ":"")+an+(hostA?" 🔑":"");}
  // games: [{slot,hn,an,host:'h'|'a'|null,hs,as,approved,deadline}]
  function mtText(o){
    const L=[];L.push(o.title);L.push("");L.push(o.teamH.toUpperCase()+" ⚒️ "+o.teamA.toUpperCase());L.push("");
    let lastBlock=null;
    if(!o.blocks&&o.deadline){L.push("Deadline: "+mtFmtDay(o.deadline)+" "+mtFmtTime(o.deadline));L.push("");}
    o.games.forEach(g=>{
      if(o.blocks&&g.block!==lastBlock){L.push(g.block+": "+mtFmtDay(g.dayRef||g.deadline)+" | Deadline "+mtFmtTime(g.deadline));L.push("");lastBlock=g.block;}
      L.push(mtLine(g.hn,g.an,g.host==="h",g.host==="a",o.live&&g.approved?g.hs:null,o.live&&g.approved?g.as:null));L.push("");
    });
    if(o.changes&&o.changes.length){o.changes.forEach(x=>L.push(x));L.push("");}
    const done=o.games.filter(g=>g.approved),wh=done.filter(g=>g.hs>g.as).length,wa=done.filter(g=>g.as>g.hs).length;
    L.push("Match Remaining: "+String(o.games.length-done.length).padStart(2,"0"));
    L.push("WINS: "+o.shortH+" "+String(wh).padStart(2,"0")+" | "+o.shortA+" "+String(wa).padStart(2,"0"));
    if(o.leaders)L.push(o.leaders);
    L.push("📋 "+o.link);
    return L.join("\n");
  }
  function mtParse(text){
    const out=[];
    String(text||"").split(/\r?\n/).forEach(raw=>{
      const line=raw.normalize("NFKC").replace(/[\u200d\ufe0f]/g,"").trim();
      if(!/🆚|\svs\s/i.test(line))return;
      const p=line.split(/\s*(?:🆚|\bvs\b)\s*/i);if(p.length!==2)return;
      const clean=t=>t.replace(/🔑/g," ").replace(/\(@[^)]*\)?/g," ").replace(/[^\p{L}\p{N} .'_-]/gu," ").replace(/\s+/g," ").trim();
      const L=clean(p[0]),R=clean(p[1]),lm=L.match(/^(.*?)(?:\s+(\d{1,2}))?$/),rm=R.match(/^(?:(\d{1,2})\s+)?(.*)$/);
      if(!lm[1].trim()||!rm[2].trim())return;
      out.push({l:lm[1].trim(),r:rm[2].trim(),ls:lm[2]==null?null:+lm[2],rs:rm[1]==null?null:+rm[1],raw:line});
    });
    return out;
  }
  function mtKey(t){return String(t||"").normalize("NFKC").toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g,"");}
  // match parsed lines to games: by names first (either side order), then by position
  function mtMatch(lines,games){
    const used=new Set(),rows=[];
    lines.forEach((ln,i)=>{
      const kl=mtKey(ln.l),kr=mtKey(ln.r);let g=null,swap=false,how="name";
      g=games.find(x=>!used.has(x.id)&&mtKey(x.hn)===kl&&mtKey(x.an)===kr);
      if(!g){g=games.find(x=>!used.has(x.id)&&mtKey(x.hn)===kr&&mtKey(x.an)===kl);if(g)swap=true;}
      if(!g){g=games.find(x=>!used.has(x.id)&&(mtKey(x.hn)===kl||mtKey(x.an)===kr));if(g)how="one name";}
      if(!g&&games[i]&&!used.has(games[i].id)){g=games[i];how="order";}
      if(g)used.add(g.id);
      const hs=swap?ln.rs:ln.ls,as=swap?ln.ls:ln.rs;
      let st="nomatch";
      if(g){if(hs==null||as==null)st="noscore";else if(g.approved&&g.hs===hs&&g.as===as)st="same";else if(g.approved)st="diff";else st="new";}
      rows.push({ln,g,hs,as,how,st,apply:st==="new"});
    });
    return rows;
  }
  function mtPreviewHtml(rows,games,kind){
    const lab={new:"New score",same:"Same as saved",diff:"Different from saved",noscore:"No score (not played)",nomatch:"Couldn’t match"};
    const opt=r=>'<select data-mtpick aria-label="Which game"><option value="">Choose game</option>'+games.map(g=>'<option value="'+esc(g.id)+'"'+(r.g&&r.g.id===g.id?' selected':'')+'>'+g.slot+'. '+esc(g.hn)+' v '+esc(g.an)+'</option>').join("")+'</select>';
    const n=rows.filter(r=>r.apply).length;
    return '<div class="mt-prev" data-mtkind="'+kind+'"><div class="table-wrap"><table class="bid-tbl"><thead><tr><th>Text line</th><th>Game</th><th>Score</th><th>Status</th><th>Save?</th></tr></thead><tbody>'
      +rows.map((r,i)=>'<tr data-mtrow="'+i+'" class="mt-'+r.st+'"><td class="mt-raw">'+esc(r.ln.raw)+'</td><td>'+(r.st==="nomatch"||r.how!=="name"?opt(r)+(r.how!=="name"&&r.g?'<small class="muted">matched by '+r.how+'</small>':''):r.g.slot+'. '+esc(r.g.hn)+' v '+esc(r.g.an))+'</td><td><b>'+(r.hs!=null&&r.as!=null?r.hs+' – '+r.as:'–')+'</b>'+(r.st==="diff"?'<br><small class="muted">saved '+r.g.hs+' – '+r.g.as+'</small>':'')+'</td><td><span class="pill '+(r.st==="new"?'good':r.st==="diff"||r.st==="nomatch"?'bad':'')+'">'+lab[r.st]+'</span></td><td>'+(r.hs!=null&&r.as!=null&&r.g?'<input type="checkbox" data-mtapply'+(r.apply?' checked':'')+' aria-label="Save this score">':'')+'</td></tr>').join("")
      +'</tbody></table></div><div class="au-act"><button type="button" class="primary" data-mtsave>Save '+n+' score'+(n===1?'':'s')+'</button><span class="small">Saved scores are approved straight away.</span></div></div>';
  }
  let mtState=null;
  async function mtCopy(text){
    try{await navigator.clipboard.writeText(text);toast("Text copied. Paste it in the Messenger group.");}
    catch(e){const ov=document.createElement("div");ov.className="bid-icard-ov";ov.innerHTML='<div class="bid-icard-box"><textarea class="mt-ta" rows="16" readonly>'+esc(text)+'</textarea><div class="au-act"><button type="button" class="secondary" data-bidclose>Close</button></div></div>';document.body.appendChild(ov);ov.addEventListener("click",ev=>{if(ev.target===ov||ev.target.closest("[data-bidclose]"))ov.remove();});ov.querySelector("textarea").select();}
  }
  function mtSectionHtml(kind,canPaste,hasGames){
    if(!hasGames||!canPaste)return '';
    return '<section class="bm-sec mt-sec"><div class="bm-sec-h"><h4>Messenger text</h4><span class="au-act"><button type="button" class="secondary" data-mtcopy="'+kind+'" data-live="0">Copy fixture text</button><button type="button" class="secondary" data-mtcopy="'+kind+'" data-live="1">Copy live text</button></span></div>'
      +(canPaste?'<details class="mt-paste"'+(mtState&&mtState.kind===kind?' open':'')+'><summary>Paste the final group text to save results</summary><textarea class="mt-ta" rows="8" data-mtin placeholder="Paste the final text from the Messenger group here">'+esc(mtState&&mtState.kind===kind?mtState.text:"")+'</textarea><div class="au-act"><button type="button" class="primary" data-mtread="'+kind+'">Read results</button></div>'+(mtState&&mtState.kind===kind&&mtState.rows?mtPreviewHtml(mtState.rows,mtState.games,kind):'')+'</details>':'')+'</section>';
  }
  // data adapters
  function mtAcademyGames(w){
    const half=(w.size||(w.games||[]).length)/2;
    return (w.games||[]).slice().sort((a,b)=>a.slot-b.slot).map(g=>{const s=g.slot,b=s<=half?(s<=2?0:1):(s-half<=2?2:3);
      return {id:g.id,slot:s,hn:acName(g.mp),an:acName(g.ap),host:g.host==="main"?"h":"a",hs:g.ms,as:g.as,approved:g.status==="approved"&&!g.wo,deadline:g.deadline,dayRef:b<2?w.d1_early:w.d2_early,block:MT_BLOCKS[b]};});
  }
  function mtAcademyText(live){
    const w=acB.week,caps=t=>{const r=acB.roster.find(x=>x.team===t&&x.role==="captain");return r?r.name:"";};
    return mtText({title:"BPC MAIN v ACADEMY — "+String(w.title).replace(/^Main v Academy\s*·\s*/i,"")+" · "+w.size+"v"+w.size,teamH:"Main Team",teamA:"Academy",shortH:"MAIN",shortA:"ACADEMY",
      games:mtAcademyGames(w),changes:mvTextLines("academy"),blocks:true,live,leaders:(caps("main")||caps("academy"))?"Captain: "+[caps("main"),caps("academy")].filter(Boolean).join(" & "):"",link:location.origin+location.pathname+"#/academy/"+w.id});
  }
  function mtBidGames(f){return (f.games||[]).slice().sort((a,b)=>a.slot-b.slot).map(g=>({id:g.id,slot:g.slot,hn:(bidPl(g.hp)||{}).name||"",an:(bidPl(g.ap)||{}).name||"",host:null,hs:g.hs,as:g.as,approved:g.status==="approved",deadline:f.deadline}));}
  function mtBidText(f,live){
    const H=bidTeam(f.home),A=bidTeam(f.away),mg=t=>{const p=(t.players||[]).find(x=>x.is_manager);return p?p.name:"";};
    const short=t=>t.name.split(/\s+/).map(w=>w[0]).join("").toUpperCase().slice(0,4);
    return mtText({title:String(bidC.comp.name).toUpperCase()+" — "+(f.group?"Group "+f.group+" · ":"")+bidRoundName(f),teamH:H.name,teamA:A.name,shortH:short(H),shortA:short(A),
      games:mtBidGames(f),changes:mvTextLines("bid"),blocks:false,deadline:f.deadline,live,leaders:"Managers: "+[mg(H),mg(A)].filter(Boolean).join(" & "),link:bidMatchLink(f.id)});
  }
  document.addEventListener("click",async e=>{
    const t=e.target;
    const cp=t.closest("[data-mtcopy]");
    if(cp){const live=cp.dataset.live==="1";if(cp.dataset.mtcopy==="academy")mtCopy(mtAcademyText(live));else{const f=bidC.fixtures.find(x=>x.id===bidMatch);if(f)mtCopy(mtBidText(f,live));}return;}
    const rd=t.closest("[data-mtread]");
    if(rd){const kind=rd.dataset.mtread,txt=(rd.closest(".mt-paste").querySelector("[data-mtin]")||{}).value||"";
      const games=kind==="academy"?mtAcademyGames(acB.week):mtBidGames(bidC.fixtures.find(x=>x.id===bidMatch));
      const lines=mtParse(txt);if(!lines.length){toast("No game lines found. Paste the full text with the 🆚 lines.");return;}
      mtState={kind,text:txt,games,rows:mtMatch(lines,games)};if(kind==="academy")acPaint();else auPaint(true);return;}
    const sv=t.closest("[data-mtsave]");
    if(sv&&mtState){
      const box=sv.closest(".mt-prev");
      box.querySelectorAll("[data-mtrow]").forEach(tr=>{const r=mtState.rows[+tr.dataset.mtrow],cb=tr.querySelector("[data-mtapply]"),pk=tr.querySelector("[data-mtpick]");
        if(pk&&pk.value){r.g=mtState.games.find(g=>g.id===pk.value)||r.g;}r.apply=!!(cb&&cb.checked);});
      const todo=mtState.rows.filter(r=>r.apply&&r.g&&r.hs!=null&&r.as!=null);
      if(!todo.length){toast("Nothing ticked to save.");return;}
      if(new Set(todo.map(r=>r.g.id)).size!==todo.length){toast("Two lines point at the same game. Fix the Game column.");return;}
      if(!confirm("Save and approve "+todo.length+" score"+(todo.length>1?"s":"")+"?"))return;
      sv.disabled=true;let ok=0,bad=0;
      for(const r of todo){const {error}=mtState.kind==="academy"?await client.rpc("academy_submit_score",{p_game:r.g.id,p_main:r.hs,p_academy:r.as}):await client.rpc("bid_submit_game",{p_game:r.g.id,p_home:r.hs,p_away:r.as});if(error)bad++;else ok++;}
      const kind=mtState.kind;mtState=null;toast(ok+" score"+(ok===1?"":"s")+" saved"+(bad?", "+bad+" failed":"")+".");
      if(kind==="academy")await loadAcademy();else await bidLoad();return;}
  });
  // ================= Sub / Swap (COBEG rules) =================
  // Normal until response time (10 min before the deadline), emergency until the deadline.
  const MV_RESP=10*60000;
  let mvCache={key:null,data:null,at:0,loading:false},mvForm={key:null,team:null,type:"sub",a:"",b:"",pin:""};
  function mvGet(kind,parent,repaint){
    const k=kind+":"+parent;
    if(mvCache.key===k&&mvCache.data&&!mvCache.loading&&Date.now()-mvCache.at<60000)return mvCache.data;
    if(!(mvCache.loading&&mvCache.key===k)){
      const keep=mvCache.key===k?mvCache.data:null;mvCache={key:k,data:keep,at:0,loading:true};
      client.rpc("get_match_moves",{p_kind:kind,p_parent:parent}).then(({data})=>{
        if(mvCache.key!==k)return;mvCache={key:k,data:data||{moves:[],limits:{sub:6,swap:6,emerg:2},mine:[]},at:Date.now(),loading:false};
        const f=document.activeElement;if(f&&f.closest&&f.closest(".mv-sec")&&/INPUT|SELECT|TEXTAREA/.test(f.tagName))return;
        repaint();
      });
    }
    return mvCache.key===k?mvCache.data:null;
  }
  function mvBlockOf(slot,n){const half=n/2,s=slot;return MT_BLOCKS[s<=half?(s<=2?0:1):(s-half<=2?2:3)];}
  // adapter: one shape for Main v Academy and Bid Cup
  function mvAd(kind){
    if(kind==="academy"){
      const w=acB&&acB.week;if(!w)return null;const n=(w.games||[]).length;
      return {kind,parent:w.id,live:w.status==="playing",admin:!!acB.is_admin,
        comp:"Main v Academy",fixture:String(w.title).replace(/^Main v Academy\s*·\s*/i,""),fixLabel:"FIXTURE",
        teams:[{key:"main",name:"Main Team",color:AC_COL.main},{key:"academy",name:"Academy",color:AC_COL.academy}],
        games:(w.games||[]).slice().sort((a,b)=>a.slot-b.slot).map(g=>({id:g.id,slot:g.slot,status:g.status,deadline:null,p:{main:g.mp,academy:g.ap},cat:mvBlockOf(g.slot,n)})),
        pool:t=>acB.roster.filter(r=>r.team===t).map(r=>({id:r.player_id,name:r.name})),
        name:id=>acName(id),repaint:()=>acPaint(),reload:()=>loadAcademy(),slug:"main-v-academy"};
    }
    const f=bidC&&bidC.fixtures&&bidC.fixtures.find(x=>x.id===bidMatch);if(!f)return null;
    const H=bidTeam(f.home),A=bidTeam(f.away);
    return {kind:"bid",parent:f.id,live:f.status==="playing",admin:!!bidC.is_admin,
      comp:bidC.comp.name,fixture:(f.group?"Group "+f.group+" · ":"")+bidRoundName(f),fixLabel:"MATCHDAY",
      teams:[{key:H.id,name:H.name,color:H.color},{key:A.id,name:A.name,color:A.color}],
      games:(f.games||[]).slice().sort((a,b)=>a.slot-b.slot).map(g=>({id:g.id,slot:g.slot,status:g.status,deadline:f.deadline,p:{[H.id]:g.hp,[A.id]:g.ap},cat:"Game "+g.slot})),
      pool:t=>((bidTeam(t)||{}).players||[]).map(p=>({id:p.id,name:p.name})),
      name:id=>(bidPl(id)||{}).name||"Player",repaint:()=>auPaint(true),reload:()=>bidLoad(),slug:"bid-cup"};
  }
  function mvWindow(deadline,now){
    if(!deadline)return {t:"normal",lab:"Normal"};
    const d=new Date(deadline).getTime();now=now||Date.now();
    if(now<d-MV_RESP)return {t:"normal",lab:"Normal",until:d-MV_RESP};
    if(now<d)return {t:"emergency",lab:"Emergency",until:d};
    return {t:"closed",lab:"Closed"};
  }
  const mvHM=ms=>new Date(ms).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
  function mvUsed(D,team){const a=(D.moves||[]).filter(m=>m.team===team&&!m.undone);return {sub:a.filter(m=>m.move==="sub").length,swap:a.filter(m=>m.move==="swap").length,emerg:a.filter(m=>m.emergency).length};}
  function mvSectionHtml(kind){
    const ad=mvAd(kind);if(!ad)return '';
    const D=mvGet(kind,ad.parent,ad.repaint);
    if(!D)return '<section class="bm-sec mv-sec"><div class="bm-sec-h"><h4>Subs &amp; swaps</h4></div><p class="small">Loading…</p></section>';
    const L=D.limits||{sub:6,swap:6,emerg:2},mine=(D.mine||[]),acts=ad.admin?ad.teams.map(t=>t.key):mine,tName=k=>(ad.teams.find(t=>t.key===k)||{}).name||"";
    const canAct=ad.live&&acts.length>0,canCard=ad.admin||mine.length>0;
    let h='<section class="bm-sec mv-sec" data-mvkind="'+kind+'"><div class="bm-sec-h"><h4>Subs &amp; swaps</h4>'+(canCard?'<span class="au-act"><button type="button" class="secondary" data-mvblank="sub">Blank sub card</button><button type="button" class="secondary" data-mvblank="swap">Blank swap card</button></span>':'')+'</div>';
    h+='<div class="mv-use">'+ad.teams.map(t=>{const u=mvUsed(D,t.key);return '<div style="--tc:'+esc(t.color)+'"><b>'+esc(t.name)+'</b><span>Subs <i>'+u.sub+'/'+L.sub+'</i></span><span>Swaps <i>'+u.swap+'/'+L.swap+'</i></span><span>Emergency <i>'+u.emerg+'/'+L.emerg+'</i></span></div>';}).join("")+'</div>';
    if(canAct){
      if(mvForm.key!==ad.parent||!acts.includes(mvForm.team))mvForm={key:ad.parent,team:acts[0],type:"sub",a:"",b:"",pin:""};
      const team=mvForm.team,open=ad.games.filter(g=>g.status==="pending"&&(ad.admin||mvWindow(g.deadline).t!=="closed"));
      const gOpt=(sel,skip)=>'<option value="">Choose game</option>'+open.filter(g=>g.id!==skip).map(g=>{const w=mvWindow(g.deadline);return '<option value="'+esc(g.id)+'"'+(sel===g.id?' selected':'')+'>'+(kind==="academy"?g.slot+'. '+g.cat:'Game '+g.slot)+' · '+esc(ad.name(g.p[team]))+(w.t==="emergency"?' (emergency)':w.t==="closed"?' (closed)':'')+'</option>';}).join("");
      const playing=new Set(ad.games.map(g=>g.p[team])),bench=ad.pool(team).filter(p=>!playing.has(p.id));
      let st='';const ga=ad.games.find(g=>g.id===mvForm.a),gb=ad.games.find(g=>g.id===mvForm.b);
      if(ga&&(mvForm.type==="sub"||gb)){const dl=mvForm.type==="swap"?[ga.deadline,gb.deadline].filter(Boolean).sort()[0]:ga.deadline,w=mvWindow(dl);
        st=w.t==="normal"?'<span class="pill good">Normal</span>'+(w.until?' until '+mvHM(w.until):'')+'. Can be undone within 5 minutes.':w.t==="emergency"?'<span class="pill bad">Emergency</span> until '+mvHM(w.until)+'. Can’t be undone.':'<span class="pill">Closed</span> '+(ad.admin?'Admin override: counts as emergency.':'The deadline has passed.');
        if(mvForm.type==="swap")st+='<br><b>'+esc(ad.name(ga.p[team]))+'</b> moves to '+esc(gb.cat)+', <b>'+esc(ad.name(gb.p[team]))+'</b> moves to '+esc(ga.cat)+'.';
        else if(mvForm.pin)st+='<br><b>'+esc(ad.name(mvForm.pin))+'</b> replaces <b>'+esc(ad.name(ga.p[team]))+'</b> in '+esc(ga.cat)+'.';}
      h+='<form class="mv-form" data-mvform="'+kind+'">'
        +(acts.length>1?'<div class="bid-views">'+acts.map(k=>'<button type="button" class="'+(k===team?'on':'')+'" data-mvteam="'+esc(k)+'">'+esc(tName(k))+'</button>').join("")+'</div>':'')
        +'<div class="mv-type" role="radiogroup" aria-label="Move type"><button type="button" class="'+(mvForm.type==="sub"?'on':'')+'" data-mvtype="sub">Sub</button><button type="button" class="'+(mvForm.type==="swap"?'on':'')+'" data-mvtype="swap">Swap</button></div>'
        +(mvForm.type==="sub"
          ?'<div class="mv-fields"><label>Player out<select data-mvf="a">'+gOpt(mvForm.a)+'</select></label><label>Player in (bench)<select data-mvf="pin"><option value="">Choose player</option>'+bench.map(p=>'<option value="'+esc(p.id)+'"'+(mvForm.pin===p.id?' selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select></label></div>'+(bench.length?'':'<p class="small">Everyone in '+esc(tName(team))+' is already playing. Use a swap.</p>')
          :'<div class="mv-fields"><label>Player 1<select data-mvf="a">'+gOpt(mvForm.a,mvForm.b)+'</select></label><label>Player 2<select data-mvf="b">'+gOpt(mvForm.b,mvForm.a)+'</select></label></div>')
        +(st?'<p class="mv-st">'+st+'</p>':'')
        +'<button class="primary" type="submit">'+(mvForm.type==="sub"?'Make sub':'Make swap')+'</button></form>';
    }else if(ad.live)h+='<p class="small">Only the captains'+(kind==="bid"?' and managers':'')+' can make subs and swaps.</p>';
    const ms=(D.moves||[]).slice().reverse();
    if(ms.length){
      const lastActive={};(D.moves||[]).forEach(m=>{if(!m.undone)lastActive[m.team]=m.id;});
      h+='<ul class="mv-list">'+ms.map(m=>{
        const ga=ad.games.find(g=>g.id===m.game_a),gb=ad.games.find(g=>g.id===m.game_b);
        const age=Date.now()-new Date(m.at).getTime(),dl=[ga&&ga.deadline,gb&&gb.deadline].filter(Boolean).sort()[0];
        const capUndo=mine.includes(m.team)&&!m.emergency&&age<5*60000&&(!dl||Date.now()<new Date(dl).getTime()-MV_RESP);
        const undo=!m.undone&&lastActive[m.team]===m.id&&(ad.admin||capUndo);
        const what=m.move==="swap"?esc(ad.name(m.out))+' <span class="mv-ic">⇄</span> '+esc(ad.name(m.in)):'<span class="mv-in">IN</span> '+esc(ad.name(m.in))+' <span class="mv-out">OUT</span> '+esc(ad.name(m.out));
        const where=m.move==="swap"?(ga?ga.cat:'')+' ⇄ '+(gb?gb.cat:''):(ga?ga.cat:'');
        return '<li class="'+(m.undone?'undone':'')+'"><div class="mv-l1"><span class="mv-kind '+m.move+'">'+(m.move==="swap"?'Swap':'Sub')+'</span>'+(m.emergency?'<span class="pill bad">Emergency</span>':'')+'<span class="mv-team">'+esc(tName(m.team))+'</span>'+(m.undone?'<span class="pill">Undone</span>':'')+'</div>'
          +'<div class="mv-l2">'+what+'</div><div class="mv-l3">'+esc(where)+' · '+esc(new Date(m.at).toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit"}))+(m.by_admin?' · by admin':'')+'</div>'
          +(m.undone?'':'<div class="au-act"><button type="button" class="secondary" data-mvcard="'+esc(m.id)+'">Card</button>'+(undo?'<button type="button" class="secondary mv-undo" data-mvundo="'+esc(m.id)+'">Undo'+(!ad.admin&&capUndo?' ('+Math.max(1,Math.ceil((5*60000-age)/60000))+' min left)':'')+'</button>':'')+'</div>')+'</li>';}).join("")+'</ul>';
    }else h+='<p class="small">No subs or swaps yet.</p>';
    if(kind==="academy")h+=infoTip('<p>Subs and swaps can be made any time until a game’s score is submitted.</p><p>Limits per team: '+L.sub+' subs and '+L.swap+' swaps.</p><p>A move can be undone within 5 minutes.</p>','Sub and swap rules');
    else h+=infoTip('<p>Normal sub/swap until response time starts (10 min before the deadline), emergency until the deadline.</p><p>Limits per team: '+L.sub+' subs, '+L.swap+' swaps, '+L.emerg+' emergency.</p><p>A normal move can be undone within 5 minutes and before response time; an emergency move can’t.</p>','Sub and swap rules');
    if(ad.admin)h+='<details class="mv-lim"><summary>Admin: limits'+(kind==="bid"?' (whole Bid Cup)':' (this fixture)')+'</summary><form data-mvlim="'+kind+'"><label>Subs<input name="sub" type="number" min="0" max="30" value="'+L.sub+'"></label><label>Swaps<input name="swap" type="number" min="0" max="30" value="'+L.swap+'"></label><label>Emergency<input name="emerg" type="number" min="0" max="30" value="'+L.emerg+'"></label><button class="secondary" type="submit">Save limits</button></form></details>';
    return h+'</section>';
  }
  function mvTextLines(kind){
    const ad=mvAd(kind);if(!ad||!mvCache.data||mvCache.key!==kind+":"+ad.parent)return [];
    const tn=k=>(ad.teams.find(t=>t.key===k)||{}).name||"";
    return (mvCache.data.moves||[]).filter(m=>!m.undone).map(m=>(m.move==="swap"?"🔁 SWAP":"🔄 SUB")+(m.emergency?" (EMERGENCY)":"")+" · "+tn(m.team)+": "+(m.move==="swap"?ad.name(m.out)+" ⇄ "+ad.name(m.in):ad.name(m.in)+" IN, "+ad.name(m.out)+" OUT"));
  }
  // ---- cards ----
  function mvBg(c,W,H){
    c.fillStyle="#eef1f5";c.fillRect(0,0,W,H);
    let s=7;const r=()=>{s=(s*9301+49297)%233280;return s/233280;};
    for(let i=0;i<22;i++){const x=r()*W,y=r()*H,d=180+r()*320;c.fillStyle=i%3?"rgba(255,255,255,.75)":"rgba(203,213,225,.38)";c.beginPath();c.moveTo(x,y);c.lineTo(x+d*(r()-.2),y+d*(r()-.5));c.lineTo(x+d*(r()-.6),y+d*r());c.closePath();c.fill();}
    c.fillStyle="#0f172a";c.beginPath();c.moveTo(0,H);c.lineTo(0,H-70);c.lineTo(110,H);c.fill();c.beginPath();c.moveTo(W,H);c.lineTo(W,H-70);c.lineTo(W-110,H);c.fill();
  }
  function mvPoly(c,p){c.beginPath();c.moveTo(p[0][0],p[0][1]);for(let i=1;i<p.length;i++)c.lineTo(p[i][0],p[i][1]);c.closePath();}
  function mvPanel(c,p,box,img,name,col,label,labCol,edgeX){
    c.save();mvPoly(c,p);c.clip();
    if(img){const s=Math.max(box.w/img.width,box.h/img.height),iw=img.width*s,ih=img.height*s;c.drawImage(img,box.x+(box.w-iw)/2,box.y+Math.max(box.h-ih,Math.min(0,box.h*.35-ih*.35)),iw,ih);}
    else{const g=c.createLinearGradient(box.x,box.y,box.x+box.w,box.y+box.h);g.addColorStop(0,bcShade(col,1.15));g.addColorStop(1,"#0b1224");c.fillStyle=g;c.fillRect(box.x,box.y,box.w,box.h);c.fillStyle="rgba(255,255,255,.12)";c.font="800 230px "+BC_D;c.textAlign="center";c.fillText(initials(name),box.x+box.w/2,box.y+box.h*.52);}
    const g=c.createLinearGradient(0,box.y+box.h*.5,0,box.y+box.h);g.addColorStop(0,"rgba(5,8,18,0)");g.addColorStop(.6,"rgba(5,8,18,.78)");g.addColorStop(1,"rgba(5,8,18,.95)");c.fillStyle=g;c.fillRect(box.x,box.y+box.h*.5,box.w,box.h*.5);
    c.restore();
    c.strokeStyle="#22c55e";c.lineWidth=9;c.beginPath();const e=p.filter(q=>q[0]===edgeX);c.moveTo(e[0][0],e[0][1]);c.lineTo(e[1][0],e[1][1]);c.stroke();
    const lx=box.x+40,ly=box.y+box.h-138;
    bcSpace(c,2);c.font="800 22px "+BC_D;c.fillStyle=labCol;c.textAlign="left";c.fillText(label.toUpperCase(),lx,ly);const lw=c.measureText(label.toUpperCase()).width;bcSpace(c,0);
    c.strokeStyle=labCol;c.lineWidth=3;c.beginPath();c.moveTo(lx+lw+18,ly-8);c.lineTo(box.x+box.w-40,ly-8);c.stroke();
    c.fillStyle="#fff";const nm=String(name).toUpperCase();let fs=54;do{c.font="300 "+fs+"px "+BC_B;fs-=2;}while(c.measureText(nm).width>box.w-80&&fs>26);c.fillText(nm,lx,ly+68);
  }
  function mvArrows(c,x,y,swap){
    c.save();c.fillStyle="#fff";c.shadowColor="rgba(15,23,42,.25)";c.shadowBlur=18;mvPoly(c,[[x-34,y-70],[x+34,y-70],[x+46,y],[x+34,y+70],[x-34,y+70],[x-46,y]]);c.fill();c.restore();
    c.strokeStyle="#16a34a";c.fillStyle="#16a34a";c.lineWidth=9;c.lineCap="round";
    const arr=(y0,dir)=>{c.beginPath();c.moveTo(x-24*dir,y0);c.lineTo(x+20*dir,y0);c.stroke();c.beginPath();c.moveTo(x+30*dir,y0);c.lineTo(x+12*dir,y0-14);c.lineTo(x+12*dir,y0+14);c.closePath();c.fill();};
    if(swap){arr(y-16,1);arr(y+16,-1);}else arr(y,-1);
  }
  function drawMoveCard(ad,m,imgs){
    const W=1080,H=1080,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    const team=ad.teams.find(t=>t.key===m.team)||ad.teams[0],ga=ad.games.find(g=>g.id===m.game_a),gb=ad.games.find(g=>g.id===m.game_b),swap=m.move==="swap";
    mvBg(c,W,H);
    // header
    c.textAlign="left";c.fillStyle="#0f172a";c.font="900 66px "+BC_D;c.fillText("BPC",60,112);const bw=c.measureText("BPC").width;
    bcSpace(c,2);c.font="700 13px "+BC_D;c.fillStyle="#334155";c.fillText("BRAHMANBARIA PES CLUB",62,138);bcSpace(c,0);
    c.fillStyle="#0f172a";c.fillRect(Math.max(60+bw,250)+26,62,3,70);
    if(bcCrestImg){c.save();c.beginPath();c.arc(W-104,100,50,0,7);c.clip();c.drawImage(bcCrestImg,W-154,50,100,100);c.restore();}
    else bcShield(c,W-104,100,90,team.color,team.name);
    c.textAlign="center";c.fillStyle="#111827";const T=swap?"SWAP":"SUBSTITUTION";let fs=104;do{c.font="300 "+fs+"px "+BC_B;fs-=4;}while(c.measureText(T).width>600);c.fillText(T,W/2,222);
    c.fillStyle="#16a34a";c.fillRect(W/2-150,244,180,9);c.fillStyle="#cbd5e1";c.fillRect(W/2+30,244,120,9);
    if(m.emergency){c.fillStyle="#dc2626";rrect(c,W/2-84,264,168,34,17);c.fill();bcSpace(c,2);c.fillStyle="#fff";c.font="800 16px "+BC_D;c.fillText("EMERGENCY",W/2,287);bcSpace(c,0);}
    c.textAlign="left";bcSpace(c,1);c.fillStyle="#64748b";c.font="500 17px "+BC_B;c.fillText(String(ad.comp).toUpperCase(),60,290);bcSpace(c,0);
    c.fillStyle="#0f172a";bcFit(c,team.name.toUpperCase(),330,26,"800");c.fillText(team.name.toUpperCase(),60,322);
    c.textAlign="right";bcSpace(c,1);c.fillStyle="#64748b";c.font="500 17px "+BC_B;c.fillText(ad.fixLabel,W-60,290);bcSpace(c,0);
    c.fillStyle="#0f172a";c.font="500 28px "+BC_B;const fx=String(ad.fixture).toUpperCase();bcFit(c,fx,330,28,"500");c.fillText(fx,W-60,324);
    // panels
    const L=[[34,388],[500,338],[492,1008],[34,1028]],R=[[580,368],[1046,398],[1046,1028],[588,1008]];
    const lp=swap?m.out:m.in,rp=swap?m.in:m.out;
    const ll=swap?(ga?ga.cat:""):"In"+(ga?" · "+ga.cat:""),rl=swap?(gb?gb.cat:""):"Out";
    mvPanel(c,L,{x:34,y:338,w:466,h:690},imgs[lp],ad.name(lp),team.color,ll,"#22c55e",34);
    mvPanel(c,R,{x:580,y:368,w:466,h:660},imgs[rp],ad.name(rp),team.color,rl,swap?"#22c55e":"#f87171",1046);
    mvArrows(c,540,690,swap);
    // footer
    const ft=location.host+"  |  "+new Date(m.at).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"2-digit"});
    c.textAlign="center";c.fillStyle="#334155";c.font="500 21px "+BC_B;c.fillText(ft,W/2,1062);const fw=c.measureText(ft).width;
    c.strokeStyle="#94a3b8";c.lineWidth=2;c.beginPath();c.moveTo(W/2-fw/2-150,1055);c.lineTo(W/2-fw/2-24,1055);c.moveTo(W/2+fw/2+24,1055);c.lineTo(W/2+fw/2+150,1055);c.stroke();
    return cv;
  }
  function drawBlankMoveCard(ad,team,type){
    const sub=type!=="swap",W=1080,H=1080,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    // sub = navy board, swap = green card on a light marble base
    let g;
    if(sub){g=c.createLinearGradient(0,0,W,H);g.addColorStop(0,"#0b2a6b");g.addColorStop(.55,"#0a1d4a");g.addColorStop(1,"#050d24");c.fillStyle=g;c.fillRect(0,0,W,H);}
    else{c.fillStyle="#ece8df";c.fillRect(0,0,W,H);}
    let s=sub?11:23;const r=()=>{s=(s*9301+49297)%233280;return s/233280;};
    for(let i=0;i<18;i++){const x=r()*W,y=r()*H,d=200+r()*360;c.fillStyle=sub?"rgba(96,165,250,"+(.03+r()*.06)+")":"rgba(255,255,255,"+(.35+r()*.4)+")";c.beginPath();c.moveTo(x,y);c.lineTo(x+d*(r()-.3),y+d*(r()-.5));c.lineTo(x+d*(r()-.7),y+d*r());c.closePath();c.fill();}
    if(!sub){c.strokeStyle="rgba(16,185,129,.55)";c.lineWidth=3;c.beginPath();c.moveTo(0,300);c.quadraticCurveTo(540,170,W,330);c.stroke();}
    // header band
    if(sub){c.fillStyle="rgba(5,13,36,.55)";c.fillRect(0,0,W,190);c.fillStyle="#3b82f6";c.fillRect(0,190,W,5);}
    else{g=c.createLinearGradient(0,0,W,0);g.addColorStop(0,"#0b4d36");g.addColorStop(1,"#0f6b4a");c.fillStyle=g;c.fillRect(0,0,W,190);c.fillStyle="#c9a54a";c.fillRect(0,190,W,5);}
    c.textAlign="left";c.fillStyle="#fff";c.font="900 78px "+BC_D;c.fillText("BPC",60,112);
    c.fillStyle="#cbd5e1";c.font="600 18px "+BC_B;c.fillText("Brahmanbaria Pes Club",64,146);
    c.textAlign="right";c.fillStyle="#fff";c.font="900 54px "+BC_D;
    if(sub){c.fillText("SUBSTITUTION",W-60,98);c.fillText("BOARD",W-60,154);}else{c.fillText("SWAP CARD",W-60,124);}
    const ink=sub?"#fff":"#0b3d2c",soft=sub?"#bfdbfe":"#335c4b";
    const box=(x,y,w,h,fill,stroke,rad)=>{c.fillStyle=fill;rrect(c,x,y,w,h,rad||10);c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=2;c.stroke();}};
    const chk=(x,y,lab,col)=>{c.strokeStyle=col;c.lineWidth=3;c.strokeRect(x,y-22,26,26);c.fillStyle=col;c.textAlign="left";c.font="700 24px "+BC_B;c.fillText(lab,x+38,y);};
    c.textAlign="center";bcSpace(c,2);c.fillStyle=ink;c.font="800 22px "+BC_D;c.fillText(sub?"SUB TYPE":"SWAP TYPE",W/2,262);bcSpace(c,0);
    chk(300,310,sub?"NORMAL SUB":"NORMAL SWAP",ink);chk(590,310,sub?"EMERGENCY SUB":"EMERGENCY SWAP","#dc2626");
    const head=sub?"#132f6e":"#0f5a3f",edge=sub?"#3b82f6":"#c9a54a",well=sub?"rgba(2,8,26,.55)":"rgba(11,61,44,.12)",val=sub?"rgba(255,255,255,.6)":"rgba(11,61,44,.6)";
    const field=(y,w,lab,v)=>{const x=(W-w)/2;box(x,y,w,50,head,edge);c.textAlign="center";bcSpace(c,2);c.fillStyle="#fff";c.font="800 22px "+BC_D;c.fillText(lab,W/2,y+34);bcSpace(c,0);box(x,y+54,w,62,well,edge);if(v){c.fillStyle=val;c.font="600 26px "+BC_B;c.fillText(v,W/2,y+95);}};
    field(370,440,"MATCHDAY CODE",String(ad.fixture));
    field(520,760,"CLUB NAME",team?team.name:"");
    if(!sub){c.textAlign="center";bcSpace(c,2);c.fillStyle=ink;c.font="800 22px "+BC_D;c.fillText("SWAP BETWEEN",W/2,690);bcSpace(c,0);}
    const pbox=(x,lab,col)=>{box(x,712,400,58,col,null);c.textAlign="center";bcSpace(c,1);c.fillStyle="#fff";c.font="800 26px "+BC_D;c.fillText(lab,x+200,751);bcSpace(c,0);box(x,774,400,92,well,col);c.fillStyle=val;c.font="600 22px "+BC_B;c.fillText("PLAYER NAME",x+200,828);
      box(x+90,884,220,46,well,sub?"rgba(255,255,255,.25)":"rgba(11,61,44,.3)");c.fillStyle=val;c.font="600 18px "+BC_B;c.fillText(ad.kind==="academy"?"GAME / CATEGORY":"GAME NO.",x+200,913);};
    if(sub){pbox(80,"PLAYER IN","#16a34a");pbox(600,"PLAYER OUT","#dc2626");
      c.strokeStyle="#fff";c.fillStyle="#fff";c.lineWidth=7;c.lineCap="round";c.beginPath();c.moveTo(512,820);c.lineTo(560,820);c.stroke();c.beginPath();c.moveTo(574,820);c.lineTo(554,806);c.lineTo(554,834);c.closePath();c.fill();}
    else{pbox(80,"PLAYER 1","#0f5a3f");pbox(600,"PLAYER 2","#0f5a3f");
      c.fillStyle="#0f5a3f";c.beginPath();c.arc(540,820,42,0,7);c.fill();c.strokeStyle="#fff";c.lineWidth=6;c.lineCap="round";
      c.beginPath();c.arc(540,820,20,Math.PI*1.05,Math.PI*1.9);c.stroke();c.beginPath();c.arc(540,820,20,Math.PI*.05,Math.PI*.9);c.stroke();
      c.fillStyle="#fff";[[1.9,1],[.9,-1]].forEach(([a,d])=>{const x=540+20*Math.cos(Math.PI*a),y=820+20*Math.sin(Math.PI*a);c.beginPath();c.moveTo(x+8*d,y-2*d);c.lineTo(x-6*d,y-9*d);c.lineTo(x-4*d,y+9*d);c.closePath();c.fill();});}
    c.textAlign="center";bcSpace(c,2);c.fillStyle=ink;c.font="800 22px "+BC_D;c.fillText("BPC  ·  BRAHMANBARIA PES CLUB",W/2,1004);bcSpace(c,0);
    c.fillStyle=soft;c.font="500 19px "+BC_B;c.fillText(location.host,W/2,1036);
    return cv;
  }
  async function mvFonts(){try{if(document.fonts&&document.fonts.load){await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("300 40px Inter");await document.fonts.load("600 20px Inter");}}catch(e){}if(!bcCrestImg)bcCrestImg=await loadImg("icons/icon-192.png");}
  async function mvCardFor(kind,id,btn){
    const ad=mvAd(kind),m=ad&&mvCache.data&&(mvCache.data.moves||[]).find(x=>x.id===id);if(!m)return;
    if(btn)btn.disabled=true;
    try{await mvFonts();try{await ensureAvatars();}catch(e){}
      const imgs={};await Promise.all([m.in,m.out].map(async pid=>{const u=avUrl({id:pid,name:ad.name(pid)});if(u){const im=await loadImg(u+(u.includes("?")?"&":"?")+"cors=1");if(im)imgs[pid]=im;}}));
      await presentCard(drawMoveCard(ad,m,imgs),ad.slug+"-"+m.move+"-"+String(ad.name(m.in)).toLowerCase().replace(/[^a-z0-9]+/g,"-")+".png",(m.move==="swap"?"Swap":"Sub")+" card",Object.keys(imgs).length?()=>drawMoveCard(ad,m,{}):null);
    }finally{if(btn)btn.disabled=false;}
  }
  document.addEventListener("click",async e=>{
    const t=e.target;if(!t.closest)return;const sec=t.closest(".mv-sec");if(!sec)return;
    const kind=sec.dataset.mvkind,ad=kind&&mvAd(kind);if(!ad)return;
    const tm=t.closest("[data-mvteam]");if(tm){mvForm={key:ad.parent,team:tm.dataset.mvteam,type:mvForm.type,a:"",b:"",pin:""};ad.repaint();return;}
    const ty=t.closest("[data-mvtype]");if(ty){mvForm.type=ty.dataset.mvtype;mvForm.a="";mvForm.b="";mvForm.pin="";ad.repaint();return;}
    const cd=t.closest("[data-mvcard]");if(cd){mvCardFor(kind,cd.dataset.mvcard,cd);return;}
    const bl=t.closest("[data-mvblank]");if(bl){bl.disabled=true;try{await mvFonts();const D=mvCache.data||{},my=(D.mine||[])[0]||mvForm.team,team=ad.teams.find(x=>x.key===my)||null;const ty=bl.dataset.mvblank;await presentCard(drawBlankMoveCard(ad,team,ty),ad.slug+(ty==="swap"?"-swap-card.png":"-sub-board.png"),ty==="swap"?"Blank swap card":"Blank substitution board");}finally{bl.disabled=false;}return;}
    const un=t.closest("[data-mvundo]");if(un){if(!confirm("Undo this move? The players go back to their games."))return;un.disabled=true;
      const {error}=await client.rpc("match_move_undo",{p_id:un.dataset.mvundo});if(error){toast(error.message);un.disabled=false;return;}
      toast("Move undone.");mvCache.at=0;await ad.reload();return;}
  });
  document.addEventListener("change",e=>{
    const t=e.target;if(!t.matches||!t.matches("[data-mvf]"))return;const sec=t.closest(".mv-sec"),ad=sec&&mvAd(sec.dataset.mvkind);if(!ad)return;
    mvForm[t.dataset.mvf]=t.value;t.blur();ad.repaint();
  });
  document.addEventListener("submit",async e=>{
    const f=e.target;
    if(f.matches("[data-mvform]")){e.preventDefault();const kind=f.dataset.mvform,ad=mvAd(kind);if(!ad)return;
      const F=mvForm;if(!F.a||(F.type==="sub"?!F.pin:!F.b)){toast(F.type==="sub"?"Pick the player out and the player in.":"Pick both players to swap.");return;}
      const ga=ad.games.find(g=>g.id===F.a),gb=ad.games.find(g=>g.id===F.b);
      const dl=F.type==="swap"?[ga.deadline,gb&&gb.deadline].filter(Boolean).sort()[0]:ga.deadline,w=mvWindow(dl);
      const msg=F.type==="sub"?"Sub "+ad.name(F.pin)+" IN for "+ad.name(ga.p[F.team])+" ("+ga.cat+")?":"Swap "+ad.name(ga.p[F.team])+" ("+ga.cat+") with "+ad.name(gb.p[F.team])+" ("+gb.cat+")?";
      if(!confirm(msg+(w.t!=="normal"?"\n\nThis is an EMERGENCY move and can’t be undone.":"")))return;
      const btn=f.querySelector("button[type=submit]");btn.disabled=true;
      const {data,error}=await client.rpc("match_move",{p_kind:kind,p_parent:ad.parent,p_team:F.team,p_move:F.type,p_game_a:F.a,p_game_b:F.type==="swap"?F.b:null,p_player_in:F.type==="sub"?F.pin:null});
      if(error){toast(error.message);btn.disabled=false;return;}
      toast((F.type==="sub"?"Sub":"Swap")+" done"+(data&&data.emergency?" (emergency)":"")+". Opening its card…");
      mvForm={key:ad.parent,team:F.team,type:F.type,a:"",b:"",pin:""};mvCache.at=0;await ad.reload();
      // wait for the moves to refresh, then open the card
      for(let i=0;i<20&&!(mvCache.data&&(mvCache.data.moves||[]).some(m=>m.id===(data&&data.id)));i++){await new Promise(r=>setTimeout(r,250));if(!mvCache.loading&&mvCache.at===0)mvGet(kind,ad.parent,ad.repaint);}
      if(data&&data.id)mvCardFor(kind,data.id);
      return;}
    if(f.matches("[data-mvlim]")){e.preventDefault();const ad=mvAd(f.dataset.mvlim);if(!ad)return;const v=n=>Number(f.elements[n].value);
      const {error}=await client.rpc("match_move_limits",{p_kind:ad.kind,p_parent:ad.parent,p_sub:v("sub"),p_swap:v("swap"),p_emerg:v("emerg")});
      if(error){toast(error.message);return;}toast("Limits saved.");mvCache.at=0;ad.repaint();return;}
  });
  // ================= Main v Academy (weekly COBEG-style fixture) =================
  const AC_COL={main:"#1d4ed8",academy:"#13a46b"},AC_NAME={main:"Main Team",academy:"Academy"};
  let acB=null,acWeek=null,acTab="week",acSquadTeam=null,acAllPlayers=null;
  async function loadAcademy(){
    const box=$("academyPage");if(!box||!client)return;
    if(!acB)box.innerHTML='<div class="panel soft"><p>Loading…</p></div>';
    const {data,error}=await client.rpc("get_academy",{p_week:acWeek});
    if(error){box.innerHTML='<div class="panel soft"><p>'+esc(error.message)+'</p></div>';return;}
    acB=data;acPaint();
  }
  async function acCall(fn,args,ok){
    const {data,error}=await client.rpc(fn,args);
    if(error){toast(error.message);return null;}
    if(ok)toast(typeof ok==="function"?ok(data):ok);
    await loadAcademy();return data===null?true:data;
  }
  const acName=id=>{const r=acB&&acB.roster.find(x=>x.player_id===id);return r?r.name:(acB&&acB._names&&acB._names[id])||"Player";};
  function acCrest(team,s){return auCrest({team_name:team==="main"?"Main Team":"Academy",team_color:AC_COL[team]},s);}
  function acTime(d){return d?new Date(d).toLocaleString([], {weekday:"short",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}):"–";}
  function acPaint(){
    const B=acB,box=$("academyPage"),w=B.week,s=B.series||{};
    const tabs=[["week","This week"],["teams","Teams"],["records","Records"]].concat(B.is_admin?[["admin","Admin"]]:[]);
    const focus=box.contains(document.activeElement)&&/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if(focus&&acTab==="week"&&w&&w.status==="squads")return;
    box.innerHTML='<header class="cl-series"><small>Series</small><span class="cl-ser-t">'+acCrest("main",26)+'<b>Main</b></span><b class="cl-ser-sc cl-num">'+(s.main||0)+'<i>–</i>'+(s.academy||0)+'</b><span class="cl-ser-t r"><b>Academy</b>'+acCrest("academy",26)+'</span><span class="cl-ser-sub cl-num">'+(s.fixtures||0)+' fixture'+(s.fixtures===1?'':'s')+(s.drawn?' · '+s.drawn+' drawn':'')+' · games '+(s.main_games||0)+'–'+(s.academy_games||0)+'</span>'
      +infoTip('<p>Every Friday and Saturday. Games count in Head to Head and all-time records, never the monthly leaderboard.</p><p>More game wins takes the fixture. Walkovers count 3–0 but don’t go into Head to Head or the records.</p>','How it works')+'</header>'
      +'<div class="au-tabs">'+tabs.map(t=>'<button type="button" class="'+(t[0]===acTab?'on':'')+'" data-actab="'+t[0]+'">'+t[1]+'</button>').join("")+'</div>'
      +'<div id="acBody">'+(acTab==="teams"?acTeamsHtml():acTab==="records"?acRecordsHtml():acTab==="admin"&&B.is_admin?acAdminHtml():acWeekHtml())+'</div>';
  }
  function acWeekHtml(){
    const B=acB,w=B.week;
    if(!w)return '<div class="panel soft"><p>No fixture yet. '+(B.is_admin?'Create one in Admin.':'The admins post the next Friday fixture here.')+'</p></div>';
    const pick=B.weeks.length>1?'<label class="ac-pick">Fixture <select data-acweek>'+B.weeks.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===w.id?' selected':'')+'>'+esc(x.title)+(x.status==="done"?' · '+x.mw+'–'+x.aw:x.status==="cancelled"?' · cancelled':'')+'</option>').join("")+'</select></label>':'';
    let h=pick+acHeadHtml(w);
    if(acMatchTab==="series")return h+acSeriesHtml();
    h+=acGroupHtml(w);
    h+='<div class="ac-week">'+(w.status==="squads"?'<div class="ac-times"><span>Squads by <b>'+esc(acTime(w.squad_deadline))+'</b></span></div>':'');
    if(w.status==="squads"){
      h+='<div class="ac-in"><span class="'+(w.main_in?'ok':'')+'">'+acCrest("main",22)+' Main squad '+(w.main_in?'in ✓':'waiting')+'</span><span class="'+(w.academy_in?'ok':'')+'">'+acCrest("academy",22)+' Academy squad '+(w.academy_in?'in ✓':'waiting')+'</span></div>';
      const me=B.me||{},myTeams=B.is_admin?["main","academy"]:(me.team&&["captain","vice"].includes(me.role)?[me.team]:[]);
      if(myTeams.length){if(!acSquadTeam||!myTeams.includes(acSquadTeam))acSquadTeam=myTeams[0];h+=acSquadForm(w,acSquadTeam,myTeams);}
      else h+='<p class="small">The captains are picking their squads. Pairings appear once both are in.</p>';
      if(B.is_admin&&w.size)h+=acHostEditor(w);
    }else if(w.status!=="cancelled")h+=acGamesHtml(w);
    h+='</div>';
    if(w.status==="done")h+=acCardsHtml(w);
    else if(w.status==="playing")h+='<div class="au-act"><button type="button" class="secondary" data-accard="fixture">Fixture card</button></div>';
    if(w.status==="playing"||w.status==="done")h+=mvSectionHtml("academy");
    if(w.status==="playing"||w.status==="done")h+=mtSectionHtml("academy",B.is_admin,(w.games||[]).length>0);
    if(w.status!=="squads")h+=acIcardHtml(w);
    if(w.status==="playing"||w.status==="done")h+=acMomentumSvg(w);
    return h;
  }
  function acSquadForm(w,team,myTeams){
    const B=acB,roster=B.roster.filter(r=>r.team===team),cur=(w.squads||[]).filter(s=>s.team===team).sort((a,b)=>a.slot-b.slot).map(s=>s.player);
    const size=w.size||Number(acB._size)||12,hosts=w.hosts||null;
    const sizeSel='<label>Size<select data-acsize'+(w.size?' disabled':'')+'>'+[10,12,14].map(n=>'<option value="'+n+'"'+(n===size?' selected':'')+'>'+n+'v'+n+'</option>').join("")+'</select></label>';
    const defHosts=n=>Array.from({length:n},(_,i)=>{const s=i+1,half=n/2;return s<=half?(s%2?'main':'academy'):((s-half)%2?'academy':'main');});
    const H=hosts||defHosts(size),half=size/2;
    let rows='';
    for(let i=0;i<size;i++){
      if(i===0)rows+='<li class="ac-day">Day 1</li>';
      if(i===half)rows+='<li class="ac-day">Day 2</li>';
      const host=H[i]===team;
      rows+='<li class="ac-slot"><span class="ac-n">'+(i+1)+'</span>'+(host?'<span class="ac-host">🔑 Host</span>':'<span class="ac-away">Away</span>')+'<select name="p'+i+'" required><option value="">Choose player</option>'+roster.map(r=>'<option value="'+esc(r.player_id)+'"'+(cur[i]===r.player_id?' selected':'')+'>'+esc(r.name)+(r.role!=="player"?' ('+(r.role==="captain"?"C":"VC")+')':'')+'</option>').join("")+'</select></li>';
    }
    const hc=H.filter(x=>x===team).length;
    return '<form class="ac-squad" data-acsquad="'+team+'">'+(myTeams.length>1?'<div class="bid-views">'+myTeams.map(t=>'<button type="button" class="'+(t===team?'on':'')+'" data-acsqteam="'+t+'">'+AC_NAME[t]+'</button>').join("")+'</div>':'')
      +'<h4>'+acCrest(team,26)+' '+AC_NAME[team]+' squad'+(cur.length?' <span class="pill good">Sent</span>':'')+'</h4>'
      +'<div class="ac-sqtop">'+sizeSel+'<span class="small">'+hc+' host 🔑 · '+(size-hc)+' away</span></div>'
      +(roster.length<size?'<p class="status error">Only '+roster.length+' players in '+AC_NAME[team]+'. Ask an admin to add more.</p>':'')
      +'<ol class="ac-slots">'+rows+'</ol><button class="primary" type="submit">'+(cur.length?'Update squad':'Send squad')+'</button></form>';
  }
  function acHostEditor(w){
    return '<details class="ac-hosted"><summary>Admin: host 🔑 pattern</summary><p class="small">Tap a game to swap which team hosts it. Locked once both squads are in.</p><div class="ac-hostgrid">'+w.hosts.map((x,i)=>'<button type="button" data-acswap="'+(i+1)+'" style="--tc:'+AC_COL[x]+'">'+(i+1)+' · '+(x==="main"?"Main":"Academy")+'</button>').join("")+'</div></details>';
  }
  function acGamesHtml(w){
    const B=acB,me=(B.me||{}).player_id,adm=B.is_admin,cap=B.me&&["captain","vice"].includes(B.me.role),games=w.games||[],half=(w.size||games.length)/2;
    const hm=d=>d?new Date(d).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):"";
    const dd=d=>d?new Date(d).toLocaleDateString([], {weekday:"short",day:"numeric",month:"short"}):"";
    const dayHead=n=>{const e=n===1?w.d1_early:w.d2_early,l=n===1?w.d1_late:w.d2_late;return '<div class="ac-day"><b>Day '+n+'</b>'+(e?'<span>'+esc(dd(e))+' · first 2 by '+esc(hm(e))+', rest by '+esc(hm(l))+'</span>':'')+'</div>';};
    const dot=g=>g.status==="approved"?["done","Played"]:g.status==="submitted"?["wait","Waiting for approval"]:g.status==="void"?["off","Void"]:(g.deadline&&!timeLeft(g.deadline))?["late","Past deadline"]:["open","To play"];
    const rowOf=(g,pinned)=>{
      const can=adm||me===g.mp||me===g.ap||cap;
      const res=g.status==="approved"?'<span class="ac-res"><b class="bid-gs">'+g.ms+'–'+g.as+'</b>'+(g.wo?'<small class="ac-wo">W.O.</small>':'')+'</span>':g.status==="submitted"?'<span class="bid-gs pend">'+g.ms+'–'+g.as+'</span>':g.status==="void"?'<span class="bid-gs none">Void</span>':'<span class="bid-gs none">v</span>';
      const left=g.deadline?timeLeft(g.deadline):null;
      let extra='';
      if(can&&(g.status==="pending"||(g.status==="submitted"&&adm)||(adm&&g.status==="approved")))extra+=(g.status==="approved"?'<details class="bid-ed"><summary>Correct score</summary>':'')+'<form class="bid-gform" data-acgame="'+esc(g.id)+'"><input inputmode="numeric" maxlength="2" name="m" aria-label="'+esc(acName(g.mp))+' goals" value="'+(g.ms!=null?g.ms:"")+'"><span>–</span><input inputmode="numeric" maxlength="2" name="a" aria-label="'+esc(acName(g.ap))+' goals" value="'+(g.as!=null?g.as:"")+'"><button class="secondary" type="submit">'+(adm?'Save':'Send')+'</button></form>'+(g.status==="approved"?'</details>':'');
      if(adm&&g.status==="submitted")extra+='<span class="bid-rev"><button type="button" class="primary" data-acrev="'+esc(g.id)+'" data-ok="1">Approve</button><button type="button" class="ghost" data-acrev="'+esc(g.id)+'" data-ok="0">Reject</button></span>';
      if(adm&&g.status!=="approved")extra+='<span class="bid-rev ac-settle"><button type="button" class="ghost" data-acset="'+esc(g.id)+'" data-r="main">W.O. Main</button><button type="button" class="ghost" data-acset="'+esc(g.id)+'" data-r="academy">W.O. Academy</button>'+(g.status==="void"?'<button type="button" class="ghost" data-acset="'+esc(g.id)+'" data-r="reopen">Reopen</button>':'<button type="button" class="ghost" data-acset="'+esc(g.id)+'" data-r="void">Void</button>')+'</span>';
      else if(adm&&g.wo)extra+='<span class="bid-rev ac-settle"><button type="button" class="ghost" data-acset="'+esc(g.id)+'" data-r="reopen">Undo walkover</button></span>';
      const key=t=>g.host===t?'<span class="ac-key" title="Host">🔑</span>':'';
      const d=dot(g),mine=me===g.mp||me===g.ap;
      const line='<span class="bid-n">'+g.slot+'</span><i class="fx-dot '+d[0]+'" title="'+esc(d[1])+'"></i><span class="sr-only">'+esc(d[1])+': </span><span class="bid-p">'+esc(acName(g.mp))+key("main")+'</span>'+res+'<span class="bid-p r">'+key("academy")+esc(acName(g.ap))+'</span>'
        +(extra&&!pinned?'<span class="fx-act">'+(g.status==="submitted"&&adm?'Review':g.status==="approved"?'Edit':'Score')+'</span>':'');
      const due=pinned&&g.status==="pending"?'<small class="ac-dl">'+(left?'Due in '+esc(left):'Past deadline')+' · '+esc(acTime(g.deadline))+'</small>':'';
      const cls='bid-game ac-game cl-xrow'+(mine?' mine':'');
      return extra?'<details class="'+cls+'"'+(pinned?' open':'')+'><summary class="ac-row">'+line+'</summary><div class="cl-xbody">'+due+extra+'</div></details>'
        :'<div class="'+cls+'"><div class="ac-row">'+line+'</div>'+due+'</div>';
    };
    const myOpen=games.filter(g=>(me===g.mp||me===g.ap)&&g.status!=="approved"&&g.status!=="void");
    let h=myOpen.length?'<div class="cl-pin"><div class="cl-pin-h">Your game</div>'+myOpen.map(g=>rowOf(g,true)).join("")+'</div>':'';
    h+='<div class="cl-legend" aria-hidden="true"><span><i class="fx-dot done"></i>Played</span><span><i class="fx-dot wait"></i>Waiting for approval</span><span><i class="fx-dot open"></i>To play</span><span><i class="fx-dot late"></i>Past deadline</span></div>';
    h+='<div class="ac-games">';
    games.forEach((g,i)=>{
      if(i===0||i===half)h+=dayHead(i===0?1:2);
      h+=rowOf(g,false);
    });
    return h+'</div>';
  }

  function acCardsHtml(w){
    const B=acB,win=w.main_wins>w.academy_wins?"main":w.academy_wins>w.main_wins?"academy":null,me=B.me||{};
    const capOk=["captain","vice"].includes(me.role)&&(win?me.team===win:true);
    let h='<section class="bid-cards"><h4>Match cards</h4>';
    if(w.motm_player)h+='<div class="bid-motm-set"><span aria-hidden="true">★</span><div><small>Man of the Match</small><b>'+esc(acName(w.motm_player))+'</b></div></div>';
    if(B.is_admin||(capOk&&!w.motm_player)){
      const ids=[];(w.games||[]).forEach(g=>{if(g.status!=="approved"||g.wo)return;if(!win||win==="main")ids.push(g.mp);if(!win||win==="academy")ids.push(g.ap);});
      h+='<form class="bid-motm-form" data-acmotm><label>'+(w.motm_player?'Change the Man of the Match':win?AC_NAME[win]+' won. Pick the Man of the Match':'It finished level. Either captain can pick')+'<select name="p" required><option value="">Choose player</option>'+ids.map(id=>'<option value="'+esc(id)+'"'+(w.motm_player===id?' selected':'')+'>'+esc(acName(id))+'</option>').join("")+'</select></label><button class="primary" type="submit">Save</button></form>';
    }else if(!w.motm_player)h+='<p class="small">'+(win?'The '+AC_NAME[win]+' captain picks the Man of the Match.':'Either captain can pick the Man of the Match.')+'</p>';
    h+='<div class="au-act"><button type="button" class="primary" data-accard="result">Scorecard</button><button type="button" class="secondary" data-accard="fixture">Fixture card</button>'+(w.motm_player?'<button type="button" class="secondary" data-accard="motm">Man of the Match card</button>':'')+'</div></section>';
    return h;
  }
  function acTeamsHtml(){
    const B=acB,adm=B.is_admin;
    let h='<div class="ac-teams">'+["main","academy"].map(t=>{const R=B.roster.filter(r=>r.team===t);
      return '<div class="au-mgr" style="--tc:'+AC_COL[t]+'"><div class="au-mh">'+acCrest(t,40)+'<div class="au-mt"><b>'+AC_NAME[t]+'</b><small>'+R.length+' players</small></div></div><div class="ac-roster">'
        +(R.length?R.map(r=>'<div><b>'+esc(r.name)+'</b>'+(r.role!=="player"?' <em class="bid-mgr">'+(r.role==="captain"?"Captain":"Vice-captain")+'</em>':'')
          +(adm?'<span class="ac-radm"><select data-acrole="'+esc(r.player_id)+'" data-team="'+t+'" aria-label="Role"><option value="player"'+(r.role==="player"?' selected':'')+'>Player</option><option value="captain"'+(r.role==="captain"?' selected':'')+'>Captain</option><option value="vice"'+(r.role==="vice"?' selected':'')+'>Vice-captain</option></select><button type="button" class="au-mini" data-acmove="'+esc(r.player_id)+'" data-to="'+(t==="main"?"academy":"main")+'">'+(t==="main"?"Move to Academy":"Promote to Main")+'</button><button type="button" class="au-mini" data-acmove="'+esc(r.player_id)+'" data-to="">Remove</button></span>':'')+'</div>').join(""):'<small>No players yet.</small>')+'</div></div>';}).join("")+'</div>';
    if(adm){
      if(!acAllPlayers){client.from("players").select("id,display_name").eq("active",true).order("display_name").then(r=>{acAllPlayers=r.data||[];if(acTab==="teams")acPaint();});}
      const inR=new Set(B.roster.map(r=>r.player_id)),free=(acAllPlayers||[]).filter(p=>!inR.has(p.id));
      h+='<form class="panel au-form" id="acAdd"><h3>Add a player</h3><div class="au-grid"><label>Player<select name="pl" required><option value="">Choose</option>'+free.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+'</option>').join("")+'</select></label><label>Team<select name="team"><option value="main">Main Team</option><option value="academy">Academy</option></select></label><label>Role<select name="role"><option value="player">Player</option><option value="captain">Captain</option><option value="vice">Vice-captain</option></select></label></div><div class="au-act"><button class="primary" type="submit">Add</button></div></form>';
    }
    return h;
  }
  function acRecordsHtml(){
    const R=acB.records||[];
    if(!R.length)return '<div class="panel soft"><p>Records appear once games are approved.</p></div>';
    return '<h3 class="au-sub">Player records in Main v Academy</h3><div class="table-wrap"><table class="bid-tbl"><thead><tr><th>Player</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Win %</th></tr></thead><tbody>'
      +R.map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+(r.team?acCrest(r.team,20)+' '+AC_NAME[r.team]:'–')+'</td><td>'+r.p+'</td><td>'+r.w+'</td><td>'+r.d+'</td><td>'+r.l+'</td><td>'+Math.round(r.w/Math.max(1,r.p)*100)+'%</td></tr>').join("")+'</tbody></table></div>';
  }
  function acNextFriday(){const d=new Date();const add=(5-d.getDay()+7)%7||7;d.setDate(d.getDate()+(d.getDay()===5?0:add));d.setHours(0,0,0,0);return d;}
  function acLocal(d){return new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,16);}
  function acAdminHtml(){
    const B=acB,w=B.week,fri=acNextFriday(),at=(days,h,m)=>{const x=new Date(fri);x.setDate(x.getDate()+days);x.setHours(h,m,0,0);return acLocal(x);};
    const title="Main v Academy · "+fri.toLocaleDateString([], {day:"numeric",month:"short"});
    let h='<form class="panel au-form" id="acCreate"><h3>New Friday fixture</h3><div class="au-grid"><label>Title<input name="title" value="'+esc(title)+'" maxlength="60"></label><label>Size (optional, captains can choose)<select name="size"><option value="">Captain chooses</option><option>10</option><option>12</option><option>14</option></select></label>'
      +'<label>Squads due<input type="datetime-local" name="sq" value="'+at(-1,23,59)+'" required></label>'
      +'<label>Day 1: first 2 games by<input type="datetime-local" name="d1e" value="'+at(0,23,30)+'" required></label><label>Day 1: other games by<input type="datetime-local" name="d1l" value="'+at(1,1,0)+'" required></label>'
      +'<label>Day 2: first 2 games by<input type="datetime-local" name="d2e" value="'+at(1,23,30)+'" required></label><label>Day 2: other games by<input type="datetime-local" name="d2l" value="'+at(2,1,0)+'" required></label></div><div class="au-act"><button class="primary" type="submit">Create fixture</button></div></form>';
    if(w&&w.status!=="done"&&w.status!=="cancelled"){
      const v=d=>d?acLocal(new Date(d)):"";
      h+='<form class="panel au-form" id="acEdit"><h3>Edit '+esc(w.title)+'</h3><div class="au-grid"><label>Squads due<input type="datetime-local" name="squad_deadline" value="'+v(w.squad_deadline)+'"></label><label>Day 1 first 2<input type="datetime-local" name="d1_early" value="'+v(w.d1_early)+'"></label><label>Day 1 others<input type="datetime-local" name="d1_late" value="'+v(w.d1_late)+'"></label><label>Day 2 first 2<input type="datetime-local" name="d2_early" value="'+v(w.d2_early)+'"></label><label>Day 2 others<input type="datetime-local" name="d2_late" value="'+v(w.d2_late)+'"></label></div><p class="small">Unfinished games move to the new deadlines.</p><div class="au-act"><button class="primary" type="submit">Save</button><button type="button" class="ghost" data-accancel>Cancel this fixture</button></div></form>';
    }
    const pend=(w&&w.games||[]).filter(g=>g.status==="submitted").length;
    if(pend)h+='<div class="panel au-reqs"><h3>'+pend+' score'+(pend>1?'s':'')+' to approve</h3><p class="small">Approve them in This week.</p></div>';
    return h;
  }
  // ---- Main v Academy match page pieces ----
  let acMatchTab="details";
  const acPl=id=>acB.roster.find(r=>r.player_id===id)||{player_id:id,name:acName(id)};
  function acIcardHtml(w){
    const sq=t=>(w.squads||[]).filter(s=>s.team===t).sort((a,b)=>a.slot-b.slot).map(s=>acPl(s.player));
    const M=sq("main"),A=sq("academy");if(!M.length&&!A.length)return "";
    const col=(t,list)=>'<div class="bm-ic-col" style="--tc:'+AC_COL[t]+'"><div class="bm-ic-h">'+acCrest(t,28)+'<b>'+AC_NAME[t]+'</b></div>'+(list.length?list.map((p,i)=>'<div class="bm-ic-p"><span class="ac-n">'+(i+1)+'</span>'+avBig(p.name,p.player_id,"au-av sm")+'<div><b>'+esc(p.name)+(p.role&&p.role!=="player"?' <em class="bid-mgr">'+(p.role==="captain"?"C":"VC")+'</em>':'')+(w.hosts&&w.hosts[i]===t?' <span class="ac-key">🔑</span>':'')+'</b>'+auInfoBits({uid:p.uid,device:p.device})+'</div></div>').join(""):'<small class="muted">Squad hidden until both are in.</small>')+'</div>';
    return '<details class="bm-sec cl-fold"><summary class="bm-sec-h"><h4>i-cards</h4><span class="small">UIDs and devices</span></summary><div class="bm-ic">'+col("main",M)+col("academy",A)+'</div></details>';
  }
  function acMomentumSvg(w){
    const g=(w.games||[]).filter(x=>x.status==="approved").sort((a,b)=>a.slot-b.slot);if(!g.length)return "";
    const W=640,Hh=150,mid=75,step=W/g.length;let up="",dn="";
    g.forEach((x,i)=>{const d=x.ms-x.as,amp=Math.min(60,18+Math.abs(d)*12),x0=i*step,xm=x0+step/2,x1=x0+step;
      if(d>0)up+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid-amp*2)+' '+x1+' '+mid+' Z"/>';else if(d<0)dn+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid+amp*2)+' '+x1+' '+mid+' Z"/>';else up+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid-14)+' '+x1+' '+mid+' Z" opacity=".35"/>';});
    return '<section class="bm-sec"><div class="bm-sec-h"><h4>Match momentum</h4><span class="bm-leg"><i style="background:'+AC_COL.main+'"></i>Main<i style="background:'+AC_COL.academy+'"></i>Academy</span></div><svg viewBox="0 0 '+W+' '+Hh+'" class="bm-mom" preserveAspectRatio="none" role="img" aria-label="Who won each game, in order"><line x1="0" y1="'+mid+'" x2="'+W+'" y2="'+mid+'" stroke="#d6dcea"/><g fill="'+AC_COL.main+'" fill-opacity=".85">'+up+'</g><g fill="'+AC_COL.academy+'" fill-opacity=".85">'+dn+'</g></svg><div class="bm-mom-x">'+g.map(x=>'<span>'+x.slot+'</span>').join("")+'</div></section>';
  }
  function acHeadHtml(w){
    const games=w.games||[],ap=games.filter(g=>g.status==="approved"),mw=ap.filter(g=>g.ms>g.as).length,aw=ap.filter(g=>g.as>g.ms).length;
    const day=w.d1_early?new Date(new Date(w.d1_early).getTime()-6*36e5):null;
    const centre=w.status==="done"?'<div class="bm-score">'+(w.main_wins||0)+'<i>–</i>'+(w.academy_wins||0)+'</div><small>FULL TIME</small>'
      :w.status==="playing"?'<div class="bm-score">'+mw+'<i>–</i>'+aw+'</div><small>LIVE · '+ap.length+'/'+games.length+' IN</small>'
      :w.status==="cancelled"?'<div class="bm-count">Cancelled</div>'
      :'<div class="bm-count">'+esc(bidWhen(w.squad_deadline).replace("Due in","Squads in"))+'</div><small>'+(w.squad_deadline?esc(new Date(w.squad_deadline).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"})).toUpperCase():"")+'</small>';
    return '<header class="bm-head" style="--ha:'+AC_COL.main+';--hb:'+AC_COL.academy+'"><div class="bm-top"><span>'+(day?esc(day.toLocaleDateString([], {weekday:"short",day:"numeric",month:"short",year:"numeric"})):"")+'</span><button type="button" class="bm-share" data-acshare aria-label="Copy fixture link">Share</button></div>'
      +'<div class="bm-teams"><div class="bm-t">'+acCrest("main",72)+'<b>Main Team</b></div><div class="bm-mid">'+centre+'</div><div class="bm-t">'+acCrest("academy",72)+'<b>Academy</b></div></div>'
      +'<div class="bm-sub"><span>'+esc(w.title)+'</span><span>'+(w.size?w.size+'v'+w.size+' · ':'')+'2 days</span></div>'
      +'<div class="bm-tabs">'+[["details","Details"],["series","Series"]].map(t=>'<button type="button" class="'+(acMatchTab===t[0]?'on':'')+'" data-acmtab="'+t[0]+'">'+t[1]+'</button>').join("")+'</div></header>';
  }
  function acSeriesHtml(){
    const B=acB,s=B.series||{},W=(B.weeks||[]).filter(x=>x.status==="done");
    return '<div class="bm-h2h"><div>'+acCrest("main",36)+'<b>'+(s.main||0)+'</b><small>Main wins</small></div><div><b>'+(s.drawn||0)+'</b><small>Draws</small></div><div>'+acCrest("academy",36)+'<b>'+(s.academy||0)+'</b><small>Academy wins</small></div></div>'
      +'<p class="small">Games won overall: Main '+(s.main_games||0)+' – '+(s.academy_games||0)+' Academy.</p>'
      +(W.length?'<div class="ac-hist">'+W.map(x=>'<button type="button" class="ac-hrow" data-acgo="'+esc(x.id)+'"><span>'+esc(x.title)+'</span><b>'+x.mw+'–'+x.aw+'</b><em class="'+(x.mw>x.aw?'m':x.aw>x.mw?'a':'d')+'">'+(x.mw>x.aw?'Main':x.aw>x.mw?'Academy':'Draw')+'</em></button>').join("")+'</div>':'<div class="panel soft"><p>No finished fixtures yet.</p></div>');
  }
  function acGroupHtml(w){
    const B=acB;let h='';
    if(w.group_link)h+='<a class="bm-join" href="'+esc(w.group_link)+'" target="_blank" rel="noopener"><span>💬</span><span><b>Join matchday group</b><small>Messenger group for this fixture</small></span><span class="bm-join-go">Join</span></a>';
    else if(w.has_group&&!state.session)h+='<p class="small bm-nogroup">Sign in to join the matchday group.</p>';
    else if(state.session&&!w.group_link&&w.status!=="done"&&w.status!=="cancelled")h+='<p class="small bm-nogroup">The matchday group link isn’t up yet. An admin will add it here.</p>';
    if(B.is_admin)h+='<details class="cl-admin-mini"><summary>Admin: matchday group link</summary><form class="bm-linkform" data-aclink><label>Matchday group link (Messenger invite)<input name="link" type="url" placeholder="https://m.me/j/…" value="'+esc(w.group_link||"")+'"></label><button class="secondary" type="submit">Save link</button></form></details>';
    return h;
  }
  // COBEG-style scorecard and photo MOTM for Main v Academy
  function drawAcScorecard(w,crest,av){
    const games=(w.games||[]).slice().sort((a,b)=>a.slot-b.slot),n=games.length,W=1080,rowH=n>12?74:84,gap=n>12?10:12,top=300,H=top+n*(rowH+gap)+150;
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    c.fillStyle="#0a0e1c";c.fillRect(0,0,W,H);
    let g=c.createRadialGradient(0,0,10,0,0,620);g.addColorStop(0,bcAlpha(AC_COL.main,.35));g.addColorStop(1,bcAlpha(AC_COL.main,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    g=c.createRadialGradient(W,0,10,W,0,620);g.addColorStop(0,bcAlpha(AC_COL.academy,.35));g.addColorStop(1,bcAlpha(AC_COL.academy,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    c.textAlign="center";bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText(("Main v Academy  ·  "+w.title.replace(/^Main v Academy\s*·\s*/i,"")+"  ·  "+w.size+"v"+w.size).toUpperCase(),W/2,62);bcSpace(c,0);
    c.fillStyle="#8a9bc0";c.font="500 20px "+BC_B;c.fillText(w.done_at?new Date(w.done_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"",W/2,94);
    const mw=w.main_wins||0,aw=w.academy_wins||0,box=(x,v,colr)=>{c.fillStyle=colr;rrect(c,x,140,104,104,18);c.fill();c.fillStyle="#fff";c.font="800 64px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(String(v),x+52,194);c.textBaseline="alphabetic";};
    box(430,mw,mw>aw?"#16a34a":mw<aw?"#dc2626":"#64748b");box(546,aw,aw>mw?"#16a34a":aw<mw?"#dc2626":"#64748b");
    bcShield(c,360,192,92,AC_COL.main,"Main Team");bcShield(c,720,192,92,AC_COL.academy,"Academy");
    c.fillStyle="#fff";c.textAlign="right";c.font="800 34px "+BC_D;c.fillText("Main Team",300,204);c.textAlign="left";c.fillText("Academy",780,204);
    games.forEach((x,i)=>{
      const y=top+i*(rowH+gap),cy=y+rowH/2,mp=acPl(x.mp),ap=acPl(x.ap),ok=x.status==="approved",mW=ok&&x.ms>x.as,aW=ok&&x.as>x.ms,dr=ok&&x.ms===x.as;
      const hm=w.motm_player===x.mp,ha=w.motm_player===x.ap;
      c.fillStyle=hm?"#f5c518":"#161c33";rrect(c,48,y,412,rowH,16);c.fill();c.fillStyle=ha?"#f5c518":"#161c33";rrect(c,620,y,412,rowH,16);c.fill();
      bcAvatar(c,94,cy,rowH*.35,av[x.mp],mp.name,AC_COL.main);bcAvatar(c,986,cy,rowH*.35,av[x.ap],ap.name,AC_COL.academy);
      c.textBaseline="middle";c.textAlign="left";c.fillStyle=hm?"#1a1200":"#fff";bcFit(c,mp.name+(x.host==="main"?"  🔑":""),310,27,"700");c.fillText(mp.name+(x.host==="main"?"  🔑":""),138,cy+1);
      c.textAlign="right";c.fillStyle=ha?"#1a1200":"#fff";bcFit(c,(x.host==="academy"?"🔑  ":"")+ap.name,310,27,"700");c.fillText((x.host==="academy"?"🔑  ":"")+ap.name,942,cy+1);
      const sb=(bx,v,colr)=>{c.fillStyle=colr;rrect(c,bx,cy-28,60,56,12);c.fill();c.fillStyle="#fff";c.font="800 30px "+BC_D;c.textAlign="center";c.fillText(v,bx+30,cy+2);};
      if(x.status==="void"){c.fillStyle="#334155";rrect(c,474,cy-28,132,56,12);c.fill();c.fillStyle="#fff";c.font="800 22px "+BC_D;c.textAlign="center";c.fillText("VOID",540,cy+2);}
      else if(x.wo){const mwo=x.wo==="main";c.fillStyle=mwo?"#16a34a":"#dc2626";rrect(c,474,cy-28,60,56,12);c.fill();c.fillStyle=mwo?"#dc2626":"#16a34a";rrect(c,546,cy-28,60,56,12);c.fill();
        c.fillStyle="#fff";c.textAlign="center";c.font="800 17px "+BC_D;c.fillText(mwo?"W.O.":"–",504,cy+2);c.fillText(mwo?"–":"W.O.",576,cy+2);}
      else{sb(474,ok?String(x.ms):"–",!ok?"#334155":dr?"#64748b":mW?"#16a34a":"#dc2626");sb(546,ok?String(x.as):"–",!ok?"#334155":dr?"#64748b":aW?"#16a34a":"#dc2626");}
      c.textBaseline="alphabetic";
    });
    const fy=H-70;
    if(crest){c.save();c.beginPath();c.arc(82,fy,26,0,7);c.clip();c.drawImage(crest,56,fy-26,52,52);c.restore();}
    c.textAlign="left";bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 20px "+BC_D;c.fillText("BRAHMANBARIA PES CLUB",122,fy+7);bcSpace(c,0);
    c.textAlign="right";c.fillStyle="#8a9bc0";c.font="500 19px "+BC_B;c.fillText((w.motm_player?"★ Man of the Match: "+acName(w.motm_player)+"  ·  ":"")+location.host,W-56,fy+7);
    return cv;
  }
  function drawAcMotmPhoto(w,crest,img){
    const pid=w.motm_player,g0=(w.games||[]).find(x=>x.mp===pid||x.ap===pid),team=g0&&g0.ap===pid?"academy":"main",col=AC_COL[team],nm=acName(pid);
    const mine=g0?(team==="main"?g0.ms:g0.as):null,theirs=g0?(team==="main"?g0.as:g0.ms):null,vs=g0?acName(team==="main"?g0.ap:g0.mp):"";
    const W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    if(img){const s=Math.max(W/img.width,H/img.height),iw=img.width*s,ih=img.height*s;c.drawImage(img,(W-iw)/2,Math.max(H-ih,Math.min(0,H*.42-ih/2)),iw,ih);}
    else{let g=c.createLinearGradient(0,0,W,H);g.addColorStop(0,bcShade(col,1.1));g.addColorStop(1,"#070b18");c.fillStyle=g;c.fillRect(0,0,W,H);c.fillStyle="rgba(255,255,255,.10)";c.font="800 520px "+BC_D;c.textAlign="center";c.fillText(initials(nm),W/2,700);}
    let g=c.createLinearGradient(0,H*.42,0,H);g.addColorStop(0,"rgba(5,8,20,0)");g.addColorStop(.45,"rgba(5,8,20,.82)");g.addColorStop(1,"rgba(5,8,20,.98)");c.fillStyle=g;c.fillRect(0,H*.42,W,H*.58);
    g=c.createLinearGradient(0,0,0,220);g.addColorStop(0,"rgba(5,8,20,.65)");g.addColorStop(1,"rgba(5,8,20,0)");c.fillStyle=g;c.fillRect(0,0,W,220);
    if(crest){c.save();c.beginPath();c.arc(96,92,40,0,7);c.clip();c.drawImage(crest,56,52,80,80);c.restore();}
    c.textAlign="left";bcSpace(c,3);c.fillStyle="#fff";c.font="800 26px "+BC_D;c.fillText("MAIN v ACADEMY",152,88);bcSpace(c,1);c.fillStyle="#cbd5e1";c.font="600 19px "+BC_B;c.fillText("Brahmanbaria Pes Club",152,116);bcSpace(c,0);
    bcShield(c,900,88,58,AC_COL.main,"Main Team");bcShield(c,976,88,58,AC_COL.academy,"Academy");
    c.textAlign="center";c.fillStyle="#e2e8f0";c.font="600 18px "+BC_B;c.fillText(w.done_at?new Date(w.done_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"",938,150);
    const ry=880;let big=104,small=40,wMan,wOf,wMatch;
    for(;;){c.font="italic 900 "+big+"px "+BC_D;wMan=c.measureText("MAN").width;wMatch=c.measureText("MATCH").width;c.font="italic 900 "+small+"px "+BC_D;wOf=c.measureText("THE").width;if(wMan+wOf+wMatch+24<=W-260||big<=60)break;big-=4;small=Math.round(big*.38);}
    const tot=wMan+wOf+wMatch+24,rw=tot+90;
    c.save();c.translate(W/2,ry);c.transform(1,0,-.18,1,0,0);c.fillStyle="#f6b73c";c.fillRect(-rw/2,-big*.72,rw,big*1.2);c.restore();
    c.fillStyle="#0b1530";c.textAlign="left";let x0=W/2-tot/2;
    c.font="italic 900 "+big+"px "+BC_D;c.fillText("MAN",x0,ry+big*.33);
    c.font="italic 900 "+small+"px "+BC_D;c.fillText("OF",x0+wMan+12+(wOf-c.measureText("OF").width)/2,ry-big*.08);c.fillText("THE",x0+wMan+12,ry+big*.31);
    c.font="italic 900 "+big+"px "+BC_D;c.fillText("MATCH",x0+wMan+wOf+24,ry+big*.33);
    const tx=W/2+rw/2-150;c.save();c.translate(tx,ry+big*.48+22);c.transform(1,0,-.18,1,0,0);c.fillStyle=col;c.fillRect(-130,-20,260,40);c.restore();
    bcSpace(c,2);c.fillStyle="#fff";c.font="800 20px "+BC_D;c.textAlign="center";c.fillText(team==="main"?"MAIN TEAM MOTM":"ACADEMY MOTM",tx,ry+big*.48+29);bcSpace(c,0);
    c.fillStyle="#fff";c.textAlign="center";bcFit(c,nm.toUpperCase(),W-120,82,"900");c.fillText(nm.toUpperCase(),W/2,1050);
    const res=mine==null?"":mine>theirs?"WON ":mine<theirs?"LOST ":"DREW ",t1=res+(mine!=null?mine+"-"+theirs:"")+"  VS  ",t2=vs.toUpperCase();
    c.font="600 30px "+BC_B;const w1=c.measureText(t1).width;c.font="800 30px "+BC_B;const w2=c.measureText(t2).width;let lx=W/2-(w1+w2)/2;
    c.textAlign="left";c.fillStyle="#cbd5e1";c.font="600 30px "+BC_B;c.fillText(t1,lx,1100);c.fillStyle="#fff";c.font="800 30px "+BC_B;c.fillText(t2,lx+w1,1100);
    c.textAlign="center";c.fillStyle="#cbd5e1";c.font="600 24px "+BC_B;c.fillText(AC_NAME[team]+"  ·  Main Team "+(w.main_wins||0)+"–"+(w.academy_wins||0)+" Academy",W/2,1152);
    bcSpace(c,3);c.fillStyle="#94a3b8";c.font="700 17px "+BC_D;c.fillText(String(w.title).toUpperCase(),W/2,H-54);bcSpace(c,0);
    return cv;
  }
  // ---- cards ----
  function drawAcFixture(w,crest){
    const games=w.games||[],n=games.length,half=n/2,W=1080,rowH=n>12?54:62,top=330,H=Math.max(1350,top+n*rowH+2*90+200);
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    bcBackdrop(c,W,H,AC_COL.main,AC_COL.academy);
    bcHeader(c,W,crest,"Main v Academy",w.title,w.size+"v"+w.size);
    bcShield(c,150,230,90,AC_COL.main,"Main Team");bcShield(c,930,230,90,AC_COL.academy,"Academy");
    c.textAlign="center";c.fillStyle="#fff";c.font="800 54px "+BC_D;c.fillText("FIXTURES",540,248);
    bcSpace(c,3);c.font="700 18px "+BC_D;c.fillStyle="#c9d4ec";c.fillText("MAIN TEAM",300,300);c.fillText("ACADEMY",780,300);bcSpace(c,0);
    let y=top;
    games.forEach((g,i)=>{
      if(i===0||i===half){
        const d1=i===0;y+=(i===0?0:20);
        c.fillStyle="rgba(246,183,60,.14)";rrect(c,56,y,W-112,58,16);c.fill();
        c.textAlign="left";bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 20px "+BC_D;c.fillText("DAY "+(d1?1:2),80,y+37);bcSpace(c,0);
        c.textAlign="right";c.fillStyle="#e6ecfa";c.font="600 20px "+BC_B;
        const e=d1?w.d1_early:w.d2_early,l=d1?w.d1_late:w.d2_late,ft=d=>d?new Date(d).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}):"–";
        c.fillText("Games "+(d1?"1–2":(half+1)+"–"+(half+2))+" by "+ft(e)+"  ·  rest by "+ft(l),W-80,y+37);
        y+=72;
      }
      const cy=y+rowH/2;
      if(i%2===0){c.fillStyle="rgba(255,255,255,.035)";rrect(c,56,y,W-112,rowH-6,12);c.fill();}
      c.fillStyle="#8a9bc0";c.font="800 20px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(String(g.slot),96,cy-3);
      const hostPill=(x)=>{c.fillStyle="#f6b73c";rrect(c,x-30,cy-16,60,26,13);c.fill();c.fillStyle="#1a1200";c.font="800 13px "+BC_D;bcSpace(c,1);c.fillText("HOST",x,cy-3);bcSpace(c,0);};
      c.textAlign="right";c.fillStyle="#fff";bcFit(c,acName(g.mp),262,28,"700");c.fillText(acName(g.mp),470,cy-3);
      c.textAlign="left";c.fillStyle="#fff";bcFit(c,acName(g.ap),262,28,"700");c.fillText(acName(g.ap),610,cy-3);
      c.textAlign="center";c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText("vs",540,cy-3);
      c.textAlign="center";if(g.host==="main")hostPill(150);else hostPill(930);
      c.textBaseline="alphabetic";y+=rowH;
    });
    bcFooter(c,W,H,"");
    return cv;
  }
  function drawAcResult(w,crest){
    const games=w.games||[],n=games.length,W=1080,rowH=n>12?52:60,listTop=600,H=Math.max(1350,listTop+80+n*rowH+(w.motm_player?140:30)+110);
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    bcBackdrop(c,W,H,AC_COL.main,AC_COL.academy);
    bcHeader(c,W,crest,"Main v Academy",w.title+"  ·  "+w.size+"v"+w.size,"FULL TIME");
    const mw=w.main_wins||0,aw=w.academy_wins||0,mWin=mw>aw,aWin=aw>mw;
    bcShield(c,230,300,170,AC_COL.main,"Main Team");bcShield(c,850,300,170,AC_COL.academy,"Academy");
    [["Main Team",230,mWin||(!mWin&&!aWin)],["Academy",850,aWin||(!mWin&&!aWin)]].forEach(([t,x,br])=>{c.textAlign="center";c.fillStyle=br?"#fff":"#9fb0d4";c.font="800 42px "+BC_D;c.fillText(t,x,455);});
    c.textAlign="right";c.fillStyle=mWin||(!mWin&&!aWin)?"#fff":"#c3cde4";c.font="800 160px "+BC_D;c.fillText(String(mw),505,360);
    c.textAlign="left";c.fillStyle=aWin||(!mWin&&!aWin)?"#fff":"#c3cde4";c.fillText(String(aw),575,360);
    c.fillStyle="#f6b73c";rrect(c,522,292,36,10,5);c.fill();
    c.textAlign="center";bcSpace(c,5);c.fillStyle="#c9d4ec";c.font="700 18px "+BC_D;c.fillText("GAME WINS",540,405);bcSpace(c,0);
    const banner=mWin?"MAIN TEAM WIN THE WEEK":aWin?"ACADEMY WIN THE WEEK":"HONOURS EVEN";
    const s=acB.series||{};const ser="SERIES  MAIN "+(s.main||0)+" – "+(s.academy||0)+" ACADEMY";
    bcSpace(c,2);c.font="800 20px "+BC_D;const txt=banner+"  ·  "+ser,tw=Math.min(W-140,c.measureText(txt).width+60);c.fillStyle="rgba(246,183,60,.14)";rrect(c,(W-tw)/2,500,tw,52,26);c.fill();c.strokeStyle="rgba(246,183,60,.6)";c.lineWidth=2;c.stroke();c.fillStyle="#f6b73c";bcFit(c,txt,tw-40,20,"800");c.fillText(txt,W/2,534);bcSpace(c,0);
    c.fillStyle="rgba(255,255,255,.045)";rrect(c,56,listTop-20,W-112,n*rowH+60,28);c.fill();c.strokeStyle="rgba(255,255,255,.08)";c.lineWidth=2;c.stroke();
    games.forEach((g,i)=>{
      const y=listTop+10+i*rowH,cy=y+rowH/2,mw2=g.status==="approved"&&g.ms>g.as,aw2=g.status==="approved"&&g.as>g.ms;
      if(i){c.fillStyle="rgba(255,255,255,.06)";c.fillRect(90,y,W-180,1);}
      c.fillStyle="rgba(255,255,255,.08)";c.beginPath();c.arc(104,cy,18,0,7);c.fill();c.fillStyle="#c9d4ec";c.font="800 17px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(String(g.slot),104,cy+1);
      c.textAlign="right";c.fillStyle=mw2?"#fff":"#93a3c4";bcFit(c,acName(g.mp),300,27,mw2?"800":"600");c.fillText(acName(g.mp),455,cy+1);
      c.textAlign="left";c.fillStyle=aw2?"#fff":"#93a3c4";bcFit(c,acName(g.ap),300,27,aw2?"800":"600");c.fillText(acName(g.ap),625,cy+1);
      c.fillStyle=mw2?AC_COL.main:aw2?AC_COL.academy:"rgba(255,255,255,.14)";rrect(c,478,cy-21,124,42,12);c.fill();
      c.fillStyle="#fff";c.textAlign="center";c.font="800 24px "+BC_D;c.fillText(g.status==="void"?"VOID":g.status==="approved"?(g.wo?"W.O.":g.ms+" – "+g.as):"–",540,cy+1);c.textBaseline="alphabetic";
    });
    if(w.motm_player){
      const y=listTop+n*rowH+90;
      c.fillStyle="#f6b73c";c.beginPath();c.arc(96,y+26,26,0,7);c.fill();c.fillStyle="#1a1200";c.font="800 30px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText("★",96,y+28);c.textBaseline="alphabetic";
      c.textAlign="left";bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 17px "+BC_D;c.fillText("MAN OF THE MATCH",138,y+14);bcSpace(c,0);
      c.fillStyle="#fff";bcFit(c,acName(w.motm_player),W-260,32,"800");c.fillText(acName(w.motm_player),138,y+50);
    }
    bcFooter(c,W,H,w.done_at?new Date(w.done_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"");
    return cv;
  }
  function drawAcMotm(w,crest,img){
    const pid=w.motm_player,g0=(w.games||[]).find(g=>g.mp===pid||g.ap===pid),team=g0&&g0.ap===pid?"academy":"main",col=AC_COL[team];
    const mine=g0?(team==="main"?g0.ms:g0.as):null,theirs=g0?(team==="main"?g0.as:g0.ms):null,vs=g0?acName(team==="main"?g0.ap:g0.mp):"";
    const W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    c.fillStyle="#050b1a";c.fillRect(0,0,W,H);
    let g=c.createRadialGradient(W*.78,330,30,W*.78,330,760);g.addColorStop(0,bcAlpha(col,.75));g.addColorStop(1,bcAlpha(col,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    c.save();c.globalAlpha=.07;bcShield(c,860,1000,640,col,"",true);c.restore();
    c.strokeStyle="rgba(255,255,255,.035)";c.lineWidth=2;for(let x=-H;x<W;x+=34){c.beginPath();c.moveTo(x,0);c.lineTo(x+H*.6,H);c.stroke();}
    bcHeader(c,W,crest,"Main v Academy",w.title,"AWARD");
    c.textAlign="left";c.fillStyle="#fff";c.font="800 92px "+BC_D;c.fillText("MAN OF",56,290);c.fillStyle="#f6b73c";c.fillText("THE MATCH",56,384);
    c.fillStyle="rgba(255,255,255,.8)";c.font="500 26px "+BC_B;c.fillText("Main Team  "+(w.main_wins||0)+"–"+(w.academy_wins||0)+"  Academy",58,436);
    const ps=430,px=W-56-ps,py=470,nm=acName(pid);
    c.save();c.shadowColor=bcAlpha(col,.8);c.shadowBlur=80;rrect(c,px,py,ps,ps,56);c.fillStyle=bcShade(col,.5);c.fill();c.restore();
    c.save();rrect(c,px,py,ps,ps,56);c.clip();
    if(img){const r=Math.max(ps/img.width,ps/img.height),iw=img.width*r,ih=img.height*r;c.drawImage(img,px+(ps-iw)/2,py+(ps-ih)/2,iw,ih);}
    else{const gg=c.createLinearGradient(px,py,px+ps,py+ps);gg.addColorStop(0,bcShade(col,1.15));gg.addColorStop(1,bcShade(col,.45));c.fillStyle=gg;c.fillRect(px,py,ps,ps);c.fillStyle="#fff";c.font="800 170px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(initials(nm),px+ps/2,py+ps/2+8);c.textBaseline="alphabetic";}
    c.restore();c.lineWidth=8;c.strokeStyle="#f6b73c";rrect(c,px,py,ps,ps,56);c.stroke();
    c.fillStyle="#f6b73c";c.beginPath();c.arc(px+ps-34,py+34,46,0,7);c.fill();c.fillStyle="#1a1200";c.font="800 50px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText("★",px+ps-34,py+38);c.textBaseline="alphabetic";
    c.textAlign="left";const parts=nm.split(/\s+/);let l1=nm,l2="";if(parts.length>1){const mid=Math.ceil(parts.length/2);l1=parts.slice(0,mid).join(" ");l2=parts.slice(mid).join(" ");}
    const ny=l2?640:690;c.fillStyle="#fff";bcFit(c,l1,px-90,80,"800");c.fillText(l1,56,ny);if(l2){bcFit(c,l2,px-90,80,"800");c.fillText(l2,56,ny+84);}
    const ty=(l2?ny+84:ny)+76;bcShield(c,84,ty-12,50,col,AC_NAME[team]);c.textAlign="left";c.fillStyle="#e6ecfa";c.font="700 32px "+BC_D;c.fillText(AC_NAME[team],124,ty);c.fillStyle="#f6b73c";c.fillRect(56,ty+34,120,6);
    const sy=960;c.fillStyle="rgba(255,255,255,.06)";rrect(c,56,sy,474,250,28);c.fill();rrect(c,550,sy,474,250,28);c.fill();
    bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 17px "+BC_D;c.textAlign="left";c.fillText(g0?"GAME "+g0.slot:"HIS GAME",86,sy+48);c.fillText("THE WEEK",580,sy+48);bcSpace(c,0);
    c.fillStyle="#fff";c.font="800 96px "+BC_D;c.fillText(mine!=null?mine+"–"+theirs:"–",84,sy+158);c.fillStyle="#c9d4ec";bcFit(c,vs?"vs "+vs:"",400,26,"600",BC_B);c.fillText(vs?"vs "+vs:"",86,sy+206);
    c.fillStyle="#fff";c.font="800 96px "+BC_D;c.fillText((w.main_wins||0)+"–"+(w.academy_wins||0),578,sy+158);c.fillStyle="#c9d4ec";c.font="600 26px "+BC_B;c.fillText("Main Team v Academy",580,sy+206);
    bcFooter(c,W,H,w.done_at?new Date(w.done_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"");
    return cv;
  }
  async function acCard(kind,btn){
    const w=acB&&acB.week;if(!w)return;if(btn)btn.disabled=true;
    try{
      try{if(document.fonts&&document.fonts.load){await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("600 20px Inter");}}catch(e){}
      if(!bcCrestImg)bcCrestImg=await loadImg("icons/icon-192.png");
      const slug=String(w.title).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
      if(kind==="fixture")await presentCard(drawAcFixture(w,bcCrestImg),"main-v-academy-"+slug+"-fixtures.png","Fixture card: "+w.title);
      else if(kind==="result"){await ensureAvatars();const av={};await Promise.all((w.games||[]).flatMap(g=>[g.mp,g.ap]).map(async id=>{const u=avUrl({id,name:acName(id)});if(u){const im=await loadImg(u+(u.includes("?")?"&":"?")+"cors=1");if(im)av[id]=im;}}));
        await presentCard(drawAcScorecard(w,bcCrestImg,av),"main-v-academy-"+slug+"-scorecard.png","Scorecard: "+w.title,()=>drawAcScorecard(w,bcCrestImg,{}));}
      else{await ensureAvatars();const u=avUrl({id:w.motm_player,name:acName(w.motm_player)});const img=u?await loadImg(u+(u.includes("?")?"&":"?")+"cors=1"):null;
        await presentCard(drawAcMotmPhoto(w,bcCrestImg,img),"main-v-academy-motm-"+slug+".png","Man of the Match card",img?()=>drawAcMotmPhoto(w,bcCrestImg,null):null,ph=>drawAcMotmPhoto(w,bcCrestImg,ph));}
    }finally{if(btn)btn.disabled=false;}
  }
  // ---- events ----
  document.addEventListener("click",e=>{const o=e.target.closest&&e.target.closest("[data-academy-open]");if(o){acWeek=null;showView("academy");}
    const g=e.target.closest&&e.target.closest("[data-view-go]");if(g&&g.closest("#view-academy"))showView(g.dataset.viewGo);});
  document.addEventListener("click",async e=>{
    if(!$("view-academy")||$("view-academy").classList.contains("hidden"))return;
    const t=e.target;
    const tb=t.closest("[data-actab]");if(tb){acTab=tb.dataset.actab;acPaint();return;}
    const mt=t.closest("[data-acmtab]");if(mt){acMatchTab=mt.dataset.acmtab;acPaint();return;}
    const go=t.closest("[data-acgo]");if(go){acWeek=go.dataset.acgo;acMatchTab="details";try{history.pushState(null,"","#/academy/"+acWeek);}catch(e){}await loadAcademy();window.scrollTo({top:0,behavior:"smooth"});return;}
    if(t.closest("[data-acshare]")){const u=location.origin+location.pathname+"#/academy/"+acB.week.id;try{if(navigator.share)await navigator.share({url:u,title:acB.week.title});else{await navigator.clipboard.writeText(u);toast("Fixture link copied.");}}catch(err){try{await navigator.clipboard.writeText(u);toast("Fixture link copied.");}catch(e2){toast(u);}}return;}
    const st=t.closest("[data-acsqteam]");if(st){acSquadTeam=st.dataset.acsqteam;acPaint();return;}
    const cd=t.closest("[data-accard]");if(cd){acCard(cd.dataset.accard,cd);return;}
    const rv=t.closest("[data-acrev]");if(rv){await acCall("academy_review",{p_game:rv.dataset.acrev,p_ok:rv.dataset.ok==="1"},rv.dataset.ok==="1"?"Score approved.":"Score rejected.");return;}
    const se=t.closest("[data-acset]");if(se){const r=se.dataset.r,lab={main:"walkover to Main",academy:"walkover to Academy",void:"void this game",reopen:"reopen this game"}[r];if(!confirm("Confirm: "+lab+"?"))return;await acCall("academy_settle",{p_game:se.dataset.acset,p_result:r},"Done.");return;}
    const sw=t.closest("[data-acswap]");if(sw){await acCall("academy_swap_host",{p_week:acB.week.id,p_slot:Number(sw.dataset.acswap)});return;}
    const mv=t.closest("[data-acmove]");if(mv){if(!mv.dataset.to&&!confirm("Remove this player from the teams?"))return;await acCall("academy_set_member",{p_player:mv.dataset.acmove,p_team:mv.dataset.to||null,p_role:"player"},mv.dataset.to?"Moved.":"Removed.");return;}
    if(t.closest("[data-accancel]")){if(!confirm("Cancel this fixture?"))return;await acCall("academy_week_update",{p_week:acB.week.id,p:{status:"cancelled"}},"Fixture cancelled.");acWeek=null;return;}
    if(t.closest("[data-academy-open]")){acWeek=null;showView("academy");return;}
  });
  document.addEventListener("change",async e=>{
    if(!$("view-academy")||$("view-academy").classList.contains("hidden"))return;
    const t=e.target;
    if(t.matches("[data-acweek]")){mtState=null;acWeek=t.value;acMatchTab="details";try{history.pushState(null,"","#/academy/"+acWeek);}catch(e){}await loadAcademy();return;}
    if(t.matches("[data-acsize]")){acB._size=t.value;const sel=[...document.querySelectorAll(".ac-squad select[name^=p]")].map(s=>s.value);document.activeElement.blur();acPaint();return;}
    if(t.matches("[data-acrole]")){await acCall("academy_set_member",{p_player:t.dataset.acrole,p_team:t.dataset.team,p_role:t.value},"Role saved.");return;}
  });
  document.addEventListener("submit",async e=>{
    const f=e.target;if(!f.closest||!f.closest("#view-academy"))return;
    e.preventDefault();
    if(f.dataset.acsquad){const ids=[...f.querySelectorAll("select[name^=p]")].map(s=>s.value);if(ids.some(x=>!x)){toast("Pick a player for every game.");return;}if(new Set(ids).size!==ids.length){toast("Each player can only play once.");return;}
      const size=acB.week.size||Number((f.querySelector("[data-acsize]")||{}).value)||ids.length;
      await acCall("academy_submit_squad",{p_week:acB.week.id,p_team:f.dataset.acsquad,p_size:size,p_players:ids},r=>r==="playing"?"Both squads are in. Fixtures are set!":"Squad sent. Waiting for the other captain.");return;}
    if(f.dataset.acgame){const m=f.elements.m.value.trim(),a=f.elements.a.value.trim();if(!/^\d{1,2}$/.test(m)||!/^\d{1,2}$/.test(a)){toast("Enter both scores.");return;}
      await acCall("academy_submit_score",{p_game:f.dataset.acgame,p_main:Number(m),p_academy:Number(a)},r=>r==="approved"?"Score saved.":"Score sent for approval.");return;}
    if(f.dataset.aclink!==undefined){await acCall("academy_set_group_link",{p_week:acB.week.id,p_link:f.elements.link.value},"Group link saved.");return;}
    if(f.dataset.acmotm!==undefined){const v=f.elements.p.value;if(!v){toast("Choose a player.");return;}await acCall("academy_set_motm",{p_week:acB.week.id,p_player:v},"Man of the Match saved.");return;}
    if(f.id==="acAdd"){const fd=new FormData(f);if(!fd.get("pl")){toast("Choose a player.");return;}await acCall("academy_set_member",{p_player:fd.get("pl"),p_team:fd.get("team"),p_role:fd.get("role")},"Player added.");return;}
    if(f.id==="acCreate"){const fd=new FormData(f),iso=k=>new Date(fd.get(k)).toISOString();
      const r=await acCall("academy_week_create",{p_title:fd.get("title"),p_squad_deadline:iso("sq"),p_d1_early:iso("d1e"),p_d1_late:iso("d1l"),p_d2_early:iso("d2e"),p_d2_late:iso("d2l"),p_size:fd.get("size")?Number(fd.get("size")):null},"Fixture created. Captains can send squads now.");
      if(r){acWeek=null;acTab="week";await loadAcademy();}return;}
    if(f.id==="acEdit"){const fd=new FormData(f),p={};fd.forEach((v,k)=>{p[k]=v?new Date(v).toISOString():"";});await acCall("academy_week_update",{p_week:acB.week.id,p},"Saved.");return;}
  });
  // ================= Bid Cup tournament (teams, fixtures, lineups, knockouts, i-cards) =================
  async function bidLoad(quiet){
    if(!auId||(bidLoading&&quiet))return;bidLoading=true;
    let data,error;try{({data,error}=await client.rpc("get_bid_comp",{p_auction:auId}));}finally{bidLoading=false;}
    if(error){toast(error.message);return;}
    const nv=data||{none:true};if(quiet&&JSON.stringify(nv)===JSON.stringify(bidC))return;bidC=nv;bidV++;auPaint(!quiet);
  }
  async function bidCall(fn,args,ok){
    const {data,error}=await client.rpc(fn,args);
    if(error){toast(error.message);return null;}
    if(ok)toast(typeof ok==="function"?ok(data):ok);
    await bidLoad();return data===null?true:data;
  }
  const bidTeam=id=>bidC&&bidC.teams.find(t=>t.id===id);
  const bidPl=id=>{if(!bidC)return null;for(const t of bidC.teams){const p=(t.players||[]).find(x=>x.id===id);if(p)return Object.assign({team:t},p);}return null;};
  const bidCrest=(t,s)=>auCrest(t?{team_name:t.name,team_color:t.color,team_logo:t.logo}:null,s);
  function bidWhen(d){if(!d)return "No deadline";const ms=new Date(d)-new Date();if(ms<0)return "Deadline passed";const h=Math.floor(ms/36e5);return h>=48?"Due in "+Math.floor(h/24)+" days":h>=1?"Due in "+h+"h":"Due in "+Math.max(1,Math.floor(ms/6e4))+" min";}
  function bidLive(f){const g=f.games||[];let h=0,a=0,d=0,n=0;g.forEach(x=>{if(x.status!=="approved")return;n++;if(x.hs>x.as)h++;else if(x.as>x.hs)a++;else d++;});return {h,a,d,n};}
  function bidRoundName(f){
    if(f.stage==="group")return "Matchday "+f.round;
    const t=bidC.ties.find(x=>x.id===f.tie_id);return (t?t.label:"Knockout")+(t&&t.legs>1?" · Leg "+f.leg:"");
  }
  function bidHtml(){
    if(!bidC){bidLoad();return '<div class="panel soft"><p>Loading the tournament…</p></div>';}
    if(bidMatch&&!bidC.none)return bidMatchHtml();
    const B=auB,adm=B.is_admin;
    if(bidC.none)return adm?'<div class="panel bid-create"><h3>Turn this auction into a tournament</h3><p>Each approved manager becomes a team. The manager plays too, with the players they bought as the squad.</p><button type="button" class="primary" data-bid="create">Create tournament</button></div>':'<div class="panel soft"><p>The tournament hasn’t been set up yet.</p></div>';
    const c=bidC.comp;
    const st={setup:"Setting up",group:"Group stage",group_done:"Group stage finished",ko:"Knockouts",finished:"Finished"}[c.status];
    let champ='';
    if(c.status==="finished"){const fin=bidC.ties.filter(t=>t.label==="Final")[0];const w=fin&&bidTeam(fin.winner);if(w)champ='<div class="bid-champ">'+bidCrest(w,64)+'<div><small>Champions</small><b>'+esc(w.name)+'</b></div><button type="button" class="primary" data-aucard="champ">Champion card</button></div>';}
    const views=[["fixtures","Matchdays"],["tables","Tables"],["ko","Bracket"],["teams","Teams"]];
    let h='<div class="bid-top"><span class="au-chip '+(c.status==="finished"?"finished":"live")+'">'+st+'</span>'+infoTip(c.matches_per_fixture+' matches per fixture. Groups play each other twice, knockouts over two legs, one-leg final. The team with more match wins takes the fixture; goals don’t count and drawn matches count for neither side.','Format')+'</div>'+champ
      +'<div class="bid-views">'+views.map(v=>'<button type="button" class="'+(bidView===v[0]?"on":"")+'" data-bidview="'+v[0]+'">'+v[1]+'</button>').join("")+'</div>';
    if(bidView==="tables")h+=bidTablesHtml();
    else if(bidView==="ko")h+=bidKoHtml();
    else if(bidView==="teams")h+=bidTeamsHtml();
    else h+=bidFixturesHtml();
    return h;
  }
  function bidFixturesHtml(){
    const F=bidC.fixtures;if(!F.length)return '<div class="panel soft"><p>No fixtures yet. '+(bidC.is_admin?'Set up the groups in the Admin view.':'They appear once the admins start the group stage.')+'</p></div>';
    const mineIds=bidC.teams.filter(t=>t.is_mine||(t.players||[]).some(p=>p.id===bidC.me)).map(t=>t.id);
    const blocks={};F.forEach(f=>{const k=f.stage+":"+f.round+":"+f.leg;(blocks[k]=blocks[k]||[]).push(f);});
    const B=Object.values(blocks),curI=Math.max(0,B.findIndex(l=>l.some(f=>f.status!=="done")));
    const mine=F.filter(f=>f.status!=="done"&&(mineIds.includes(f.home)||mineIds.includes(f.away))).sort((x,y)=>new Date(x.deadline||0)-new Date(y.deadline||0)).slice(0,2);
    let h=mine.length?'<section class="bid-mine"><h3 class="au-sub">Your next fixtures</h3><div class="bid-fx">'+mine.map(f=>bidFixtureCard(f,mineIds)).join("")+'</div></section>':'';
    h+=B.map((list,i)=>{const n={l:0,p:0,d:0};list.forEach(f=>{n[f.status==="lineups"?"l":f.status==="playing"?"p":"d"]++;});
      const dl=list.map(f=>f.deadline).filter(Boolean).sort()[0];
      return '<details class="bid-round"'+(i===curI||B.length===1?' open':'')+'><summary><b>'+esc(bidRoundName(list[0]))+'</b><span class="bid-rchips">'+(n.l?'<span class="pill">'+n.l+' lineups open</span>':'')+(n.p?'<span class="pill bad">'+n.p+' live</span>':'')+(n.d?'<span class="pill good">'+n.d+' done</span>':'')+(dl&&n.d<list.length?'<span class="small">'+esc(bidWhen(dl))+'</span>':'')+'</span></summary><div class="bid-fx">'+list.map(f=>bidFixtureCard(f,mineIds)).join("")+'</div></details>';}).join("");
    return h;
  }
  function bidFixtureCard(f,mineIds){
    const H=bidTeam(f.home),A=bidTeam(f.away),lv=bidLive(f),open=bidOpen===f.id;
    const mine=mineIds.includes(f.home)||mineIds.includes(f.away);
    const score=f.status==="lineups"?'<span class="bid-vs">vs</span>':'<span class="bid-sc">'+(f.status==="done"?f.hw:lv.h)+'<i>–</i>'+(f.status==="done"?f.aw:lv.a)+'</span>';
    const badge=f.status==="done"?'<span class="pill good">Full time</span>':f.status==="playing"?'<span class="pill">Playing · '+lv.n+'/'+(f.games||[]).length+' in</span>':'<span class="pill">Lineups '+((f.home_in?1:0)+(f.away_in?1:0))+'/2</span>';
    return '<div class="bid-card'+(mine?' mine':'')+(open?' open':'')+'"><button type="button" class="bid-row" data-bidfx="'+esc(f.id)+'" aria-expanded="'+open+'">'
      +'<span class="bid-t">'+bidCrest(H,30)+'<b>'+esc(H?H.name:"")+'</b></span>'+score+'<span class="bid-t r"><b>'+esc(A?A.name:"")+'</b>'+bidCrest(A,30)+'</span></button>'
      +'<div class="bid-meta">'+(f.group?'<span>Group '+esc(f.group)+'</span>':'')+badge+(f.status!=="done"?'<span>'+esc(bidWhen(f.deadline))+'</span>':'')+(lv.d&&f.status!=="lineups"?'<span>'+(f.status==="done"?f.dr:lv.d)+' drawn</span>':'')+(f.motm?'<span class="bid-star">★ '+esc((bidPl(f.motm)||{}).name||"")+'</span>':'')+'</div>'
      +'</div>';
  }
  function bidLineupForm(f,team){
    const n=bidC.comp.matches_per_fixture,sq=team.players||[],cur=(f.lineups||[]).filter(l=>l.team===team.id).sort((x,y)=>x.slot-y.slot).map(l=>l.player);
    return '<form class="bid-lineup" data-bidlineup="'+esc(f.id)+'" data-team="'+esc(team.id)+'"><h4>'+esc(team.name)+' lineup'+(cur.length?' <span class="pill good">Sent</span>':'')+'</h4><p class="small">Pick '+n+' players in order. Hidden from the other manager until both are in.</p><ol>'
      +Array.from({length:n},(_,i)=>'<li><select name="p'+i+'" required><option value="">Choose player</option>'+sq.map(p=>'<option value="'+esc(p.id)+'"'+(cur[i]===p.id?' selected':'')+'>'+esc(p.name)+(p.is_manager?' (manager)':'')+'</option>').join("")+'</select></li>').join("")
      +'</ol><button class="primary" type="submit">'+(cur.length?'Update lineup':'Send lineup')+'</button></form>';
  }
  function bidDetailHtml(f){
    const adm=bidC.is_admin,H=bidTeam(f.home),A=bidTeam(f.away),me=bidC.me;
    let h='<div class="bid-detail">';
    h+='<div class="bid-acts"><button type="button" class="secondary" data-bidicard="'+esc(f.id)+'">i-card</button>'+(adm&&f.status!=="done"?'<label class="au-inl">Deadline <input type="datetime-local" data-biddl="'+esc(f.id)+'" value="'+(f.deadline?new Date(new Date(f.deadline).getTime()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,16):'')+'"></label>':'')+'</div>';
    if(f.status==="lineups"){
      [H,A].forEach(t=>{if(t&&(t.is_mine||adm))h+=bidLineupForm(f,t);});
      if(!(H&&(H.is_mine||adm))&&!(A&&(A.is_mine||adm)))h+='<p class="small">Waiting for both managers to send their lineups. '+(f.home_in?esc(H.name)+' is in. ':'')+(f.away_in?esc(A.name)+' is in.':'')+'</p>';
    }else{
      h+='<div class="bid-games">'+(f.games||[]).map(g=>{
        const hp=bidPl(g.hp),ap=bidPl(g.ap),can=adm||me===g.hp||me===g.ap||(H&&H.is_mine)||(A&&A.is_mine);
        const res=g.status==="approved"?'<b class="bid-gs">'+g.hs+' – '+g.as+'</b>':g.status==="submitted"?'<span class="bid-gs pend">'+g.hs+' – '+g.as+' <small>waiting for approval</small></span>':'<span class="bid-gs none">–</span>';
        const fm=(can&&(g.status!=="approved"||adm))?'<form class="bid-gform" data-bidgame="'+esc(g.id)+'"><input inputmode="numeric" maxlength="2" name="h" aria-label="'+esc(hp?hp.name:"")+' goals" value="'+(g.hs!=null?g.hs:"")+'"><span>–</span><input inputmode="numeric" maxlength="2" name="a" aria-label="'+esc(ap?ap.name:"")+' goals" value="'+(g.as!=null?g.as:"")+'"><button class="secondary" type="submit">'+(adm?'Save':'Send')+'</button></form>':'';
        const form=fm&&g.status==="approved"?'<details class="bid-ed"><summary>Correct score</summary>'+fm+'</details>':fm;
        const rev=adm&&g.status==="submitted"?'<span class="bid-rev"><button type="button" class="primary" data-bidrev="'+esc(g.id)+'" data-ok="1">Approve</button><button type="button" class="ghost" data-bidrev="'+esc(g.id)+'" data-ok="0">Reject</button></span>':'';
        return '<div class="bid-game"><span class="bid-n">'+g.slot+'</span><span class="bid-p">'+esc(hp?hp.name:"?")+'</span>'+res+'<span class="bid-p r">'+esc(ap?ap.name:"?")+'</span>'+form+rev+'</div>';
      }).join("")+'</div>';
      if(f.status==="done")h+=bidCardsHtml(f);
    }
    return h+'</div>';
  }
  function bidCardsHtml(f){
    const adm=bidC.is_admin,H=bidTeam(f.home),A=bidTeam(f.away),win=f.hw>f.aw?H:f.aw>f.hw?A:null;
    let h='<section class="bid-cards"><h4>Match cards</h4>';
    if(f.motm){const p=bidPl(f.motm);h+='<div class="bid-motm-set"><span aria-hidden="true">★</span><div><small>Man of the Match</small><b>'+esc(p?p.name:"")+'</b><em>'+esc(p?p.team.name:"")+'</em></div></div>';}
    const can=adm||(!f.motm&&(win?win.is_mine:(H.is_mine||A.is_mine)));
    if(can){
      const games=f.games||[],ids=[];games.forEach(g=>{if(!win||win.id===f.home)ids.push(g.hp);if(!win||win.id===f.away)ids.push(g.ap);});
      h+='<form class="bid-motm-form" data-bidmotm="'+esc(f.id)+'"><label>'+(f.motm?'Change the Man of the Match':(win?esc(win.name)+' won. Pick your Man of the Match':'It finished level. Either manager can pick from both teams'))+'<select name="p" required><option value="">Choose player</option>'+ids.map(id=>{const p=bidPl(id);return '<option value="'+esc(id)+'"'+(f.motm===id?' selected':'')+'>'+esc(p?p.name+" ("+p.team.name+")":"")+'</option>';}).join("")+'</select></label><button class="primary" type="submit">Save</button></form>';
    }else if(!f.motm)h+='<p class="small">'+(win?esc(win.name)+'’s manager picks the Man of the Match.':'Either manager can pick the Man of the Match.')+'</p>';
    h+='<div class="au-act"><button type="button" class="primary" data-bidcard="result" data-f="'+esc(f.id)+'">Scorecard</button>'+(f.motm?'<button type="button" class="secondary" data-bidcard="motm" data-f="'+esc(f.id)+'">Man of the Match card</button>':'')+'</div></section>';
    return h;
  }
  function bidTablesHtml(){
    const S=bidC.standings,q=bidC.comp.qualify_per_group;if(!S.length)return '<div class="panel soft"><p>Tables appear once teams are in groups.</p></div>';
    const groups=[...new Set(S.map(r=>r.group_label))];
    return groups.map(g=>'<h3 class="au-sub">Group '+esc(g)+'</h3><div class="table-wrap"><table class="bid-tbl"><thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th title="Match wins for and against">Matches</th><th title="Win 3, draw 1. Ties: match-wins difference, then head-to-head, then match wins.">Pts ⓘ</th><th>Form</th></tr></thead><tbody>'
      +S.filter(r=>r.group_label===g).map(r=>{const t=bidTeam(r.team_id);return '<tr class="'+(r.pos<=q?'bid-q':'')+'"><td>'+r.pos+'</td><td class="bid-tn">'+bidCrest(t,24)+esc(r.team_name)+'</td><td>'+r.played+'</td><td>'+r.won+'</td><td>'+r.drawn+'</td><td>'+r.lost+'</td><td>'+r.mw+'–'+r.ml+'</td><td><b>'+r.pts+'</b></td><td><span class="bid-form">'+bidForm(r.team_id).map(x=>'<i class="f'+x+'">'+x+'</i>').join("")+'</span></td></tr>';}).join("")+'</tbody></table></div>').join("")
      +'<p class="small"><span class="bid-qkey"></span> Top '+q+' in each group reach the knockouts.</p>'+infoTip('Fixture win 3 points, draw 1. Ties: match-wins difference, then head-to-head, then match wins.','Tiebreaks');
  }
  function bidKoHtml(){
    const T=bidC.ties;if(!T.length)return '<div class="panel soft"><p>The knockout bracket appears when the group stage ends'+(bidC.is_admin?' and you press Start knockouts in Admin':'')+'.</p></div>';
    const rounds=[...new Set(T.map(t=>t.round))];
    const fin=T.find(t=>t.label==="Final"),w=fin&&fin.winner?bidTeam(fin.winner):null;
    return '<div class="bid-bracket">'+rounds.map(r=>{const list=T.filter(t=>t.round===r);return '<div class="bid-col"><h4>'+esc(list[0].label)+'</h4><div class="bid-col-in">'+list.map(t=>{const legs=bidC.fixtures.filter(f=>f.tie_id===t.id).sort((x,y)=>x.leg-y.leg),open=legs.find(f=>f.status!=="done")||legs[legs.length-1];return '<div class="bid-tiewrap">'+bidTieHtml(t)+(open?'<button type="button" class="bid-tiego" data-bidgo="'+esc(open.id)+'">Open match</button>':'')+'</div>';}).join("")+'</div></div>';}).join("")
      +(fin?'<div class="bid-col bid-champcol"><h4>Champion</h4><div class="bid-col-in"><div class="bid-tie bid-trophy">'+(w?bidCrest(w,48)+'<b>'+esc(w.name)+'</b><span>🏆</span>':'<span class="small">To be decided</span>')+'</div></div></div>':'')+'</div>';
  }
  function bidTieHtml(t){
    const A=bidTeam(t.a),B2=bidTeam(t.b),adm=bidC.is_admin;
    const legs=bidC.fixtures.filter(f=>f.tie_id===t.id).sort((x,y)=>x.leg-y.leg);
    const legTxt=legs.map(f=>{const lv=f.status==="done"?{h:f.hw,a:f.aw}:bidLive(f);const ah=f.home===t.a;return f.status==="lineups"?'–':(ah?lv.h:lv.a)+'–'+(ah?lv.a:lv.h);}).join(" · ");
    const row=(tm,w)=>'<div class="bid-tie-t'+(t.winner===tm.id?' win':t.winner?' out':'')+'">'+bidCrest(tm,24)+'<b>'+esc(tm.name)+'</b><span>'+(w!=null?w:'')+'</span></div>';
    let h='<div class="bid-tie">'+row(A,t.aw)+row(B2,t.bw)+(legs.length?'<small>'+(t.legs>1?'Legs: '+esc(legTxt):'One leg')+'</small>':'');
    if(!t.winner&&t.aw!=null&&t.aw===t.bw){
      h+='<div class="bid-dec"><b>Level. Decider match</b>';
      [[A,"dec_a","dec_a_in"],[B2,"dec_b","dec_b_in"]].forEach(([tm,k,kin])=>{
        const pick=t[k]?bidPl(t[k]):null;
        if(tm.is_mine||adm)h+='<label>'+esc(tm.name)+' player<select data-biddec="'+esc(t.id)+'" data-team="'+esc(tm.id)+'"><option value="">Choose</option>'+(tm.players||[]).map(p=>'<option value="'+esc(p.id)+'"'+(t[k]===p.id?' selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select></label>';
        else h+='<span>'+esc(tm.name)+': '+(t[kin]?(pick?esc(pick.name):'picked'):'not picked yet')+'</span>';
      });
      if(adm&&t.dec_a_in&&t.dec_b_in)h+='<form class="bid-gform" data-biddecscore="'+esc(t.id)+'"><input inputmode="numeric" maxlength="2" name="a" aria-label="'+esc(A.name)+' goals"><span>–</span><input inputmode="numeric" maxlength="2" name="b" aria-label="'+esc(B2.name)+' goals"><button class="primary" type="submit">Save decider</button></form><small>A drawn decider is replayed.</small>';
      h+='</div>';
    }
    if(t.dsa!=null)h+='<small>Decider '+t.dsa+'–'+t.dsb+'</small>';
    return h+'</div>';
  }
  function bidTeamsHtml(){
    return '<div class="au-squads">'+bidC.teams.map(t=>'<div class="au-mgr" style="--tc:'+esc(t.color)+'"><div class="au-mh">'+bidCrest(t,40)+'<div class="au-mt"><b>'+esc(t.name)+'</b><small>'+(t.group?'Group '+esc(t.group)+' · ':'')+(t.players||[]).length+' players</small></div></div><div class="bid-sq">'
      +(t.players||[]).map(p=>'<div><b>'+esc(p.name)+(p.is_manager?' <em class="bid-mgr">Manager</em>':'')+'</b>'+auInfoBits(p)+'</div>').join("")+'</div></div>').join("")+'</div>';
  }
  function bidSetupHtml(){
    const c=bidC.comp,setup=c.status==="setup";
    let h='';
    if(setup){
      h+='<form id="bidSettings" class="panel au-form"><h3>Format</h3><div class="au-grid">'
        +[["matches_per_fixture","Matches per fixture"],["groups_count","Number of groups"],["qualify_per_group","Teams through per group"],["days_per_round","Days per matchday / leg"],["window_hours","Info edit window after groups (hours)"]].map(x=>'<label>'+x[1]+'<input type="number" min="1" name="'+x[0]+'" value="'+c[x[0]]+'"></label>').join("")
        +'</div><p class="small">Teams through in total must be 2, 4, 8 or 16 for the bracket.</p><div class="au-act"><button class="primary" type="submit">Save format</button></div></form>';
      h+='<div class="panel au-form"><h3>Groups</h3><div class="au-act"><button type="button" class="secondary" data-bid="draw">Draw groups at random</button></div><div class="bid-groups">'
        +bidC.teams.map(t=>'<label class="bid-gsel">'+bidCrest(t,24)+esc(t.name)+'<select data-bidgroup="'+esc(t.id)+'"><option value="">–</option>'+Array.from({length:c.groups_count},(_,i)=>String.fromCharCode(65+i)).map(g=>'<option'+(t.group===g?' selected':'')+'>'+g+'</option>').join("")+'</select></label>').join("")+'</div></div>';
      h+='<form id="bidStart" class="panel au-form"><h3>Start the group stage</h3><label>Matchday 1 deadline<input type="datetime-local" name="dl" required></label><p class="small">Each group plays home and away. Later matchdays are spaced '+c.days_per_round+' days apart. Player info locks when you start.</p><div class="au-act"><button class="primary" type="submit">Create fixtures and start</button></div></form>';
    }else{
      h+='<form id="bidSettings" class="panel au-form"><h3>Timing</h3><div class="au-grid">'+[["days_per_round","Days per matchday / leg"],["window_hours","Info edit window after groups (hours)"]].map(x=>'<label>'+x[1]+'<input type="number" min="1" name="'+x[0]+'" value="'+c[x[0]]+'"></label>').join("")+'</div><div class="au-act"><button class="primary" type="submit">Save</button></div></form>';
    }
    if(c.status==="group_done")h+='<div class="panel au-form"><h3>Group stage finished</h3><p>The info edit window opened automatically for '+c.window_hours+' hours. Start the knockouts when you’re ready. The bracket is seeded from the tables.</p><div class="au-act"><button type="button" class="primary" data-bid="ko">Start knockouts</button></div></div>';
    const pend=bidC.fixtures.reduce((n,f)=>n+(f.games||[]).filter(g=>g.status==="submitted").length,0);
    if(pend)h+='<div class="panel au-reqs"><h3>'+pend+' match score'+(pend>1?'s':'')+' to approve</h3><p class="small">Open the fixture to approve or reject.</p></div>';
    return h;
  }
  // ---- Bid Cup official cards: result + Man of the Match (drawn in the browser) ----
  const BC_D="'Bricolage Grotesque',Inter,system-ui,sans-serif",BC_B="Inter,system-ui,sans-serif";
  function bcShade(hex,k){const n=parseInt(String(hex||"#1d4ed8").slice(1),16);let r=n>>16,g=(n>>8)&255,b=n&255;r=Math.round(r*k);g=Math.round(g*k);b=Math.round(b*k);return "rgb("+Math.min(255,r)+","+Math.min(255,g)+","+Math.min(255,b)+")";}
  function bcAlpha(hex,a){const n=parseInt(String(hex||"#1d4ed8").slice(1),16);return "rgba("+(n>>16)+","+((n>>8)&255)+","+(n&255)+","+a+")";}
  function bcSpace(c,px){try{c.letterSpacing=px+"px";}catch(e){}}
  function bcShield(c,cx,cy,s,col,name,noText){
    const w=s,h=s*1.12,x=cx-w/2,y=cy-h/2;
    const path=()=>{c.beginPath();c.moveTo(cx,y);c.lineTo(x+w,y+h*.14);c.lineTo(x+w,y+h*.5);c.bezierCurveTo(x+w,y+h*.8,cx+w*.22,y+h*.95,cx,y+h);c.bezierCurveTo(cx-w*.22,y+h*.95,x,y+h*.8,x,y+h*.5);c.lineTo(x,y+h*.14);c.closePath();};
    c.save();c.shadowColor="rgba(0,0,0,.55)";c.shadowBlur=s*.25;c.shadowOffsetY=s*.08;path();const g=c.createLinearGradient(x,y,x+w,y+h);g.addColorStop(0,bcShade(col,1.25));g.addColorStop(1,bcShade(col,.62));c.fillStyle=g;c.fill();c.restore();
    c.save();path();c.clip();c.fillStyle="rgba(255,255,255,.14)";c.beginPath();c.moveTo(cx,y);c.lineTo(x+w,y+h*.14);c.lineTo(x+w,y+h);c.lineTo(cx,y+h);c.closePath();c.fill();c.restore();
    path();c.lineWidth=Math.max(3,s*.035);c.strokeStyle="rgba(255,255,255,.92)";c.stroke();
    if(!noText){c.fillStyle="#fff";c.textAlign="center";c.textBaseline="middle";c.font="800 "+Math.round(s*(initials(name).length>1?.32:.4))+"px "+BC_D;bcSpace(c,0);c.fillText(initials(name),cx,cy+s*.04);c.textBaseline="alphabetic";}
  }
  function bcFit(c,txt,max,size,weight,fam){let fs=size;c.font=weight+" "+fs+"px "+(fam||BC_D);while(c.measureText(txt).width>max&&fs>16){fs-=2;c.font=weight+" "+fs+"px "+(fam||BC_D);}return fs;}
  function bcHeader(c,W,crest,comp,round,tag){
    c.fillStyle="#f6b73c";c.fillRect(0,0,W,10);
    if(crest){c.save();c.beginPath();c.arc(96,92,40,0,7);c.clip();c.drawImage(crest,56,52,80,80);c.restore();c.lineWidth=3;c.strokeStyle="rgba(246,183,60,.9)";c.beginPath();c.arc(96,92,41,0,7);c.stroke();}
    c.textAlign="left";bcSpace(c,4);c.fillStyle="#f6b73c";bcFit(c,comp.toUpperCase(),620,26,"800");c.fillText(comp.toUpperCase(),156,84);
    bcSpace(c,1);c.fillStyle="#e6ecfa";c.font="600 24px "+BC_B;c.fillText(round,156,120);
    if(tag){bcSpace(c,3);c.font="800 20px "+BC_D;const tw=c.measureText(tag).width+44;c.strokeStyle="rgba(255,255,255,.55)";c.lineWidth=2;rrect(c,W-60-tw,66,tw,48,24);c.stroke();c.fillStyle="#fff";c.textAlign="center";c.fillText(tag,W-60-tw/2,97);}
    bcSpace(c,0);c.fillStyle="rgba(255,255,255,.12)";c.fillRect(56,150,W-112,2);
  }
  function bcFooter(c,W,H,when){
    c.fillStyle="rgba(255,255,255,.12)";c.fillRect(56,H-96,W-112,2);
    c.textAlign="left";bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText("BRAHMANBARIA PES CLUB",56,H-50);
    bcSpace(c,0);c.textAlign="right";c.fillStyle="#8a9bc0";c.font="500 21px "+BC_B;c.fillText((when?when+"  ·  ":"")+location.host,W-56,H-50);
  }
  function bcBackdrop(c,W,H,ca,cb){
    c.fillStyle="#050b1a";c.fillRect(0,0,W,H);
    let g=c.createLinearGradient(0,0,W*.55,0);g.addColorStop(0,bcAlpha(ca,.55));g.addColorStop(1,bcAlpha(ca,0));c.fillStyle=g;c.beginPath();c.moveTo(0,0);c.lineTo(W*.6,0);c.lineTo(W*.42,H);c.lineTo(0,H);c.closePath();c.fill();
    if(cb){g=c.createLinearGradient(W,0,W*.45,0);g.addColorStop(0,bcAlpha(cb,.55));g.addColorStop(1,bcAlpha(cb,0));c.fillStyle=g;c.beginPath();c.moveTo(W*.6,0);c.lineTo(W,0);c.lineTo(W,H);c.lineTo(W*.42,H);c.closePath();c.fill();}
    g=c.createRadialGradient(W/2,260,20,W/2,260,560);g.addColorStop(0,"rgba(255,255,255,.10)");g.addColorStop(1,"rgba(255,255,255,0)");c.fillStyle=g;c.fillRect(0,0,W,H);
    c.strokeStyle="rgba(255,255,255,.035)";c.lineWidth=2;for(let x=-H;x<W;x+=34){c.beginPath();c.moveTo(x,0);c.lineTo(x+H*.6,H);c.stroke();}
    g=c.createLinearGradient(0,H*.38,0,H);g.addColorStop(0,"rgba(5,11,26,0)");g.addColorStop(.35,"rgba(5,11,26,.86)");g.addColorStop(1,"rgba(5,11,26,.97)");c.fillStyle=g;c.fillRect(0,H*.38,W,H*.62);
  }
  function bidCardData(f){
    const H=bidTeam(f.home),A=bidTeam(f.away),t=f.tie_id?bidC.ties.find(x=>x.id===f.tie_id):null;
    const when=f.done_at?new Date(f.done_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"";
    let agg=null;
    if(t&&(t.legs===1||f.leg===2)){
      const legs=bidC.fixtures.filter(x=>x.tie_id===t.id&&x.status==="done");
      const sa=legs.reduce((s,x)=>s+(x.home===t.a?x.hw:x.aw),0),sb=legs.reduce((s,x)=>s+(x.home===t.b?x.hw:x.aw),0);
      const w=t.winner?bidTeam(t.winner):null,ta=bidTeam(t.a),tb=bidTeam(t.b);
      if(t.legs===1)agg=w?(t.label==="Final"?w.name.toUpperCase()+" ARE CHAMPIONS":w.name.toUpperCase()+" GO THROUGH")+(t.dsa!=null?"  ·  DECIDER "+t.dsa+"–"+t.dsb:""):sa===sb?"LEVEL  ·  DECIDER TO COME":null;
      else agg="AGGREGATE  "+ta.name+" "+sa+"–"+sb+" "+tb.name+(w?"  ·  "+w.name.toUpperCase()+" THROUGH":sa===sb?"  ·  DECIDER TO COME":"")+(t.dsa!=null?"  ·  DECIDER "+t.dsa+"–"+t.dsb:"");
    }else if(t&&t.legs===2&&f.leg===1)agg="FIRST LEG  ·  SECOND LEG TO COME";
    return {H,A,t,when,agg,round:(bidC.comp.name+"").trim(),label:(f.group?"Group "+f.group+"  ·  ":"")+bidRoundName(f)};
  }
  function drawBidResult(f,crest){
    const D=bidCardData(f),games=f.games||[],n=games.length,W=1080,rowH=n>8?62:72,listTop=650,H=Math.max(1350,listTop+80+n*rowH+(f.motm?150:40)+110);
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    bcBackdrop(c,W,H,D.H.color,D.A.color);
    bcHeader(c,W,crest,D.round,D.label,"FULL TIME");
    const hw=f.hw,aw=f.aw,hWin=hw>aw,aWin=aw>hw;
    bcShield(c,230,310,180,D.H.color,D.H.name);bcShield(c,850,310,180,D.A.color,D.A.name);
    [[D.H,230,hWin||(!hWin&&!aWin),"HOME"],[D.A,850,aWin||(!hWin&&!aWin),"AWAY"]].forEach(([t,x,bright,lab])=>{
      c.textAlign="center";c.fillStyle=bright?"#fff":"#9fb0d4";bcFit(c,t.name,360,42,"800");c.fillText(t.name,x,470);
      bcSpace(c,4);c.fillStyle="#8a9bc0";c.font="700 18px "+BC_D;c.fillText(lab,x,506);bcSpace(c,0);
    });
    c.textAlign="right";c.fillStyle=hWin||(!hWin&&!aWin)?"#fff":"#c3cde4";c.font="800 168px "+BC_D;c.fillText(String(hw),505,372);
    c.textAlign="left";c.fillStyle=aWin||(!hWin&&!aWin)?"#fff":"#c3cde4";c.fillText(String(aw),575,372);
    c.fillStyle="#f6b73c";rrect(c,522,300,36,10,5);c.fill();
    c.textAlign="center";bcSpace(c,5);c.fillStyle="#c9d4ec";c.font="700 18px "+BC_D;c.fillText("MATCH WINS",540,420);bcSpace(c,0);
    if(f.dr){c.fillStyle="#8a9bc0";c.font="500 20px "+BC_B;c.fillText(f.dr+" drawn",540,452);}
    if(D.agg){bcSpace(c,2);c.font="800 20px "+BC_D;const tw=Math.min(W-140,c.measureText(D.agg).width+60);c.fillStyle="rgba(246,183,60,.14)";rrect(c,(W-tw)/2,548,tw,52,26);c.fill();c.strokeStyle="rgba(246,183,60,.6)";c.lineWidth=2;c.stroke();c.fillStyle="#f6b73c";bcFit(c,D.agg,tw-40,20,"800");c.fillText(D.agg,W/2,582);bcSpace(c,0);}
    // the matches
    c.fillStyle="rgba(255,255,255,.045)";rrect(c,56,listTop-20,W-112,n*rowH+80,28);c.fill();c.strokeStyle="rgba(255,255,255,.08)";c.lineWidth=2;c.stroke();
    bcSpace(c,3);c.font="700 16px "+BC_D;c.fillStyle="#8a9bc0";c.textAlign="right";c.fillText(D.H.name.toUpperCase().slice(0,26),455,listTop+18);c.textAlign="left";c.fillText(D.A.name.toUpperCase().slice(0,26),625,listTop+18);bcSpace(c,0);
    games.forEach((g,i)=>{
      const y=listTop+40+i*rowH,cy=y+rowH/2,hp=bidPl(g.hp),ap=bidPl(g.ap),hw2=g.hs>g.as,aw2=g.as>g.hs;
      if(i){c.fillStyle="rgba(255,255,255,.06)";c.fillRect(90,y,W-180,1);}
      c.fillStyle="rgba(255,255,255,.08)";c.beginPath();c.arc(104,cy,19,0,7);c.fill();c.fillStyle="#c9d4ec";c.font="800 18px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(String(g.slot),104,cy+1);
      c.textAlign="right";c.fillStyle=hw2?"#fff":"#93a3c4";bcFit(c,hp?hp.name:"",300,28,hw2?"800":"600");c.fillText(hp?hp.name:"",455,cy+1);
      c.textAlign="left";c.fillStyle=aw2?"#fff":"#93a3c4";bcFit(c,ap?ap.name:"",300,28,aw2?"800":"600");c.fillText(ap?ap.name:"",625,cy+1);
      c.fillStyle=hw2?D.H.color:aw2?D.A.color:"rgba(255,255,255,.14)";rrect(c,478,cy-22,124,44,12);c.fill();
      c.fillStyle="#fff";c.textAlign="center";c.font="800 26px "+BC_D;c.fillText(g.hs+" – "+g.as,540,cy+1);c.textBaseline="alphabetic";
    });
    if(f.motm){
      const p=bidPl(f.motm),y=listTop+n*rowH+110;
      c.fillStyle="#f6b73c";c.beginPath();c.arc(96,y+26,26,0,7);c.fill();c.fillStyle="#1a1200";c.font="800 30px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText("★",96,y+28);c.textBaseline="alphabetic";
      c.textAlign="left";bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 17px "+BC_D;c.fillText("MAN OF THE MATCH",138,y+14);bcSpace(c,0);
      c.fillStyle="#fff";bcFit(c,(p?p.name:"")+(p?"  ·  "+p.team.name:""),W-260,32,"800");c.fillText((p?p.name:"")+(p?"  ·  "+p.team.name:""),138,y+50);
    }
    bcFooter(c,W,H,D.when);
    return cv;
  }
  function drawBidMotm(f,crest,img){
    const D=bidCardData(f),p=bidPl(f.motm),team=p?p.team:D.H,opp=team.id===D.H.id?D.A:D.H,W=1080,H=1350;
    const g0=(f.games||[]).find(g=>g.hp===f.motm||g.ap===f.motm),mine=g0?(g0.hp===f.motm?g0.hs:g0.as):null,theirs=g0?(g0.hp===f.motm?g0.as:g0.hs):null,vs=g0?bidPl(g0.hp===f.motm?g0.ap:g0.hp):null;
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    c.fillStyle="#050b1a";c.fillRect(0,0,W,H);
    let g=c.createRadialGradient(W*.78,330,30,W*.78,330,760);g.addColorStop(0,bcAlpha(team.color,.75));g.addColorStop(1,bcAlpha(team.color,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    c.save();c.globalAlpha=.07;bcShield(c,860,1000,640,team.color,team.name,true);c.restore();
    c.strokeStyle="rgba(255,255,255,.035)";c.lineWidth=2;for(let x=-H;x<W;x+=34){c.beginPath();c.moveTo(x,0);c.lineTo(x+H*.6,H);c.stroke();}
    bcHeader(c,W,crest,D.round,D.label,"AWARD");
    // title
    c.textAlign="left";c.fillStyle="#fff";c.font="800 92px "+BC_D;c.fillText("MAN OF",56,290);c.fillStyle="#f6b73c";c.fillText("THE MATCH",56,384);
    c.fillStyle="rgba(255,255,255,.8)";c.font="500 26px "+BC_B;c.fillText(D.H.name+"  "+f.hw+"–"+f.aw+"  "+D.A.name,58,436);
    // portrait
    const ps=430,px=W-56-ps,py=470;
    c.save();c.shadowColor=bcAlpha(team.color,.8);c.shadowBlur=80;rrect(c,px,py,ps,ps,56);c.fillStyle=bcShade(team.color,.5);c.fill();c.restore();
    c.save();rrect(c,px,py,ps,ps,56);c.clip();
    if(img){const r=Math.max(ps/img.width,ps/img.height),w=img.width*r,h=img.height*r;c.drawImage(img,px+(ps-w)/2,py+(ps-h)/2,w,h);}
    else{const gg=c.createLinearGradient(px,py,px+ps,py+ps);gg.addColorStop(0,bcShade(team.color,1.15));gg.addColorStop(1,bcShade(team.color,.45));c.fillStyle=gg;c.fillRect(px,py,ps,ps);c.fillStyle="#fff";c.font="800 170px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(initials(p?p.name:"?"),px+ps/2,py+ps/2+8);c.textBaseline="alphabetic";}
    const sh=c.createLinearGradient(0,py+ps*.6,0,py+ps);sh.addColorStop(0,"rgba(0,0,0,0)");sh.addColorStop(1,"rgba(0,0,0,.45)");c.fillStyle=sh;c.fillRect(px,py,ps,ps);
    c.restore();
    c.lineWidth=8;c.strokeStyle="#f6b73c";rrect(c,px,py,ps,ps,56);c.stroke();
    c.fillStyle="#f6b73c";c.beginPath();c.arc(px+ps-34,py+34,46,0,7);c.fill();c.fillStyle="#1a1200";c.font="800 50px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText("★",px+ps-34,py+38);c.textBaseline="alphabetic";
    // name + team (left column next to portrait)
    c.textAlign="left";
    const nm=p?p.name:"",parts=nm.split(/\s+/);let l1=nm,l2="";
    if(parts.length>1){const mid=Math.ceil(parts.length/2);l1=parts.slice(0,mid).join(" ");l2=parts.slice(mid).join(" ");}
    const ny=l2?640:690;
    c.fillStyle="#fff";bcFit(c,l1,px-90,80,"800");c.fillText(l1,56,ny);
    if(l2){bcFit(c,l2,px-90,80,"800");c.fillText(l2,56,ny+84);}
    const ty=(l2?ny+84:ny)+76;
    bcShield(c,84,ty-12,50,team.color,team.name);
    c.textAlign="left";c.fillStyle="#e6ecfa";bcFit(c,team.name,px-170,32,"700");c.fillText(team.name,124,ty);
    c.fillStyle="#f6b73c";c.fillRect(56,ty+34,120,6);
    // stat panels
    const sy=960;
    c.fillStyle="rgba(255,255,255,.06)";rrect(c,56,sy,474,250,28);c.fill();rrect(c,550,sy,474,250,28);c.fill();
    c.strokeStyle="rgba(255,255,255,.1)";c.lineWidth=2;rrect(c,56,sy,474,250,28);c.stroke();rrect(c,550,sy,474,250,28);c.stroke();
    bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 17px "+BC_D;c.textAlign="left";c.fillText(g0?"MATCH "+g0.slot:"HIS MATCH",86,sy+48);c.fillText("FIXTURE",580,sy+48);bcSpace(c,0);
    c.fillStyle="#fff";c.font="800 96px "+BC_D;c.fillText(mine!=null?mine+"–"+theirs:"–",84,sy+158);
    c.fillStyle="#c9d4ec";bcFit(c,vs?"vs "+vs.name:"",400,26,"600",BC_B);c.fillText(vs?"vs "+vs.name:"",86,sy+206);
    c.fillStyle="#fff";c.font="800 96px "+BC_D;c.fillText(f.hw+"–"+f.aw,578,sy+158);
    c.fillStyle="#c9d4ec";const fx=D.H.name+" v "+D.A.name;bcFit(c,fx,410,26,"600",BC_B);c.fillText(fx,580,sy+206);
    bcFooter(c,W,H,D.when);
    return cv;
  }
  let bcCrestImg=null;
  async function bidCard(kind,fid,btn){
    const f=bidC&&bidC.fixtures.find(x=>x.id===fid);if(!f||f.status!=="done")return;
    if(btn)btn.disabled=true;
    try{
      try{if(document.fonts&&document.fonts.load){await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("600 20px Inter");await document.fonts.load("500 20px Inter");}}catch(e){}
      if(!bcCrestImg)bcCrestImg=await loadImg("icons/icon-192.png");
      const H=bidTeam(f.home),A=bidTeam(f.away),slug=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
      if(kind==="result"){const ids=[];(f.games||[]).forEach(g=>{ids.push(g.hp,g.ap);});const av=await bidAvatars(ids);
        await presentCard(drawBidScorecard(f,bcCrestImg,av),"bid-"+slug(H.name)+"-v-"+slug(A.name)+"-scorecard.png","Scorecard: "+H.name+" v "+A.name,()=>drawBidScorecard(f,bcCrestImg,{}));}
      else{
        if(!f.motm)return;const p=bidPl(f.motm);
        await ensureAvatars();
        const u=avUrl({id:f.motm,name:p?p.name:""});
        const img=u?await loadImg(u+(u.includes("?")?"&":"?")+"cors=1"):null;
        await presentCard(drawBidMotmPhoto(f,bcCrestImg,img),"bid-motm-"+slug(p?p.name:"player")+".png","Man of the Match card: "+(p?p.name:""),img?()=>drawBidMotmPhoto(f,bcCrestImg,null):null,ph=>drawBidMotmPhoto(f,bcCrestImg,ph));
      }
    }finally{if(btn)btn.disabled=false;}
  }
  // ---- Bid Cup: one page per fixture (header, i-cards, matchday group, standings, H2H, momentum) ----
  let bidMatch=null,bidMatchTab="details";
  function bidMatchLink(fid){return location.origin+location.pathname+"#/bid/"+auId+"/"+fid;}
  function bidOpenMatch(fid){mtState=null;bidMatch=fid;bidMatchTab="details";try{history.pushState(null,"","#/bid/"+auId+"/"+fid);}catch(e){}auPaint(true);window.scrollTo({top:0,behavior:"smooth"});}
  function bidCloseMatch(){bidMatch=null;try{history.pushState(null,"","#/auction");}catch(e){}auPaint(true);}
  function bidMomentumSvg(f){
    const g=(f.games||[]).filter(x=>x.status==="approved").sort((a,b)=>a.slot-b.slot);if(!g.length)return "";
    const H=bidTeam(f.home),A=bidTeam(f.away),W=640,Hh=150,mid=75,step=W/g.length;
    let up="",dn="";
    g.forEach((x,i)=>{const d=x.hs-x.as,amp=Math.min(60,18+Math.abs(d)*12),x0=i*step,xm=x0+step/2,x1=x0+step;
      if(d>0)up+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid-amp*2)+' '+x1+' '+mid+' Z"/>';
      else if(d<0)dn+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid+amp*2)+' '+x1+' '+mid+' Z"/>';
      else up+='<path d="M'+x0+' '+mid+' Q'+xm+' '+(mid-14)+' '+x1+' '+mid+' Z" opacity=".35"/>';});
    return '<section class="bm-sec"><div class="bm-sec-h"><h4>Match momentum</h4><span class="bm-leg"><i style="background:'+esc(H.color)+'"></i>'+esc(H.name)+'<i style="background:'+esc(A.color)+'"></i>'+esc(A.name)+'</span></div>'
      +'<svg viewBox="0 0 '+W+' '+Hh+'" class="bm-mom" preserveAspectRatio="none" role="img" aria-label="Who won each game, in order"><line x1="0" y1="'+mid+'" x2="'+W+'" y2="'+mid+'" stroke="#d6dcea"/><g fill="'+esc(H.color)+'" fill-opacity=".85">'+up+'</g><g fill="'+esc(A.color)+'" fill-opacity=".85">'+dn+'</g></svg>'
      +'<div class="bm-mom-x">'+g.map(x=>'<span>'+x.slot+'</span>').join("")+'</div></section>';
  }
  function bidIcardHtml(f){
    const H=bidTeam(f.home),A=bidTeam(f.away);
    const order=t=>{const lu=(f.lineups||[]).filter(l=>l.team===t.id).sort((x,y)=>x.slot-y.slot).map(l=>l.player),ps=t.players||[];return lu.length?lu.map(id=>ps.find(p=>p.id===id)).filter(Boolean):ps;};
    const col=(t,list)=>'<div class="bm-ic-col" style="--tc:'+esc(t.color)+'"><div class="bm-ic-h">'+bidCrest(t,28)+'<b>'+esc(t.name)+'</b></div>'+list.map((p,i)=>'<div class="bm-ic-p">'+avBig(p.name,p.id,"au-av sm")+'<div><b>'+esc(p.name)+(p.is_manager?' <em class="bid-mgr">M</em>':'')+'</b>'+auInfoBits(p)+'</div></div>').join("")+'</div>';
    return '<section class="bm-sec"><div class="bm-sec-h"><h4>i-cards</h4><button type="button" class="secondary" data-bidicard="'+esc(f.id)+'">Download i-card</button></div><div class="bm-ic">'+col(H,order(H))+col(A,order(A))+'</div></section>';
  }
  function bidMatchHtml(){
    const f=bidC.fixtures.find(x=>x.id===bidMatch);if(!f){bidMatch=null;return bidHtml();}
    const H=bidTeam(f.home),A=bidTeam(f.away),adm=bidC.is_admin,lv=bidLive(f),done=f.status==="done";
    const when=done&&f.done_at?new Date(f.done_at):f.deadline?new Date(f.deadline):null;
    const centre=done?'<div class="bm-score">'+f.hw+'<i>–</i>'+f.aw+'</div><small>FULL TIME</small>'
      :f.status==="playing"?'<div class="bm-score">'+lv.h+'<i>–</i>'+lv.a+'</div><small>LIVE · '+lv.n+'/'+(f.games||[]).length+' IN</small>'
      :'<div class="bm-count" data-bm-count="'+esc(f.deadline||"")+'">'+esc(bidWhen(f.deadline))+'</div><small>'+(f.deadline?esc(new Date(f.deadline).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"})).toUpperCase():"")+'</small>';
    let h='<button type="button" class="ghost au-back" data-bidback>All fixtures</button>'
      +'<header class="bm-head" style="--ha:'+esc(H.color)+';--hb:'+esc(A.color)+'"><div class="bm-top"><span>'+(when?esc(when.toLocaleDateString([], {weekday:"short",day:"numeric",month:"short",year:"numeric"})):"")+'</span><button type="button" class="bm-share" data-bidshare="'+esc(f.id)+'" aria-label="Copy match link">Share</button></div>'
      +'<div class="bm-teams"><div class="bm-t">'+bidCrest(H,72)+'<b>'+esc(H.name)+'</b></div><div class="bm-mid">'+centre+'</div><div class="bm-t">'+bidCrest(A,72)+'<b>'+esc(A.name)+'</b></div></div>'
      +'<div class="bm-sub"><span>'+esc(bidC.comp.name)+'</span><span>'+esc((f.group?"Group "+f.group+" · ":"")+bidRoundName(f))+'</span></div>'
      +'<div class="bm-tabs">'+[["details","Details"],["standings","Standings"],["h2h","H2H"]].map(t=>'<button type="button" class="'+(bidMatchTab===t[0]?'on':'')+'" data-bmtab="'+t[0]+'">'+t[1]+'</button>').join("")+'</div></header>'+bidStepsHtml(f);
    if(bidMatchTab==="standings"){
      if(f.stage==="group"){const q=bidC.comp.qualify_per_group,S=bidC.standings.filter(r=>r.group_label===f.group);
        h+='<div class="table-wrap"><table class="bid-tbl"><thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Matches</th><th>Pts</th></tr></thead><tbody>'+S.map(r=>{const t=bidTeam(r.team_id);return '<tr class="'+(r.pos<=q?'bid-q':'')+([f.home,f.away].includes(r.team_id)?' bm-hl':'')+'"><td>'+r.pos+'</td><td class="bid-tn">'+bidCrest(t,22)+esc(r.team_name)+'</td><td>'+r.played+'</td><td>'+r.won+'</td><td>'+r.drawn+'</td><td>'+r.lost+'</td><td>'+r.mw+'–'+r.ml+'</td><td><b>'+r.pts+'</b></td></tr>';}).join("")+'</tbody></table></div>';}
      else{const t=bidC.ties.find(x=>x.id===f.tie_id);h+=t?'<div class="bid-bracket"><div class="bid-col"><h4>'+esc(t.label)+'</h4>'+bidTieHtml(t)+'</div></div>':'';}
      return h;
    }
    if(bidMatchTab==="h2h"){
      const prev=bidC.fixtures.filter(x=>x.id!==f.id&&x.status==="done"&&((x.home===f.home&&x.away===f.away)||(x.home===f.away&&x.away===f.home)));
      let wH=0,wA=0,d=0;prev.forEach(x=>{const hw=x.home===f.home?x.hw:x.aw,aw=x.home===f.home?x.aw:x.hw;if(hw>aw)wH++;else if(aw>hw)wA++;else d++;});
      h+='<div class="bm-h2h"><div>'+bidCrest(H,36)+'<b>'+wH+'</b><small>'+esc(H.name)+' wins</small></div><div><b>'+d+'</b><small>Draws</small></div><div>'+bidCrest(A,36)+'<b>'+wA+'</b><small>'+esc(A.name)+' wins</small></div></div>';
      h+=prev.length?'<div class="bid-fx">'+prev.map(x=>bidFixtureCard(x,[])).join("")+'</div>':'<div class="panel soft"><p>First meeting between these teams in this Bid Cup.</p></div>';
      return h;
    }
    // details
    const mgr=H.is_mine||A.is_mine;
    if(f.group_link&&(mgr||adm))h+='<a class="bm-join" href="'+esc(f.group_link)+'" target="_blank" rel="noopener"><span>💬</span><span><b>Join matchday group</b><small>Messenger group for this fixture · only the two managers see this</small></span><span class="bm-join-go">Join</span></a>';
    else if(mgr&&!f.group_link)h+='<p class="small bm-nogroup">The matchday group link isn’t up yet. An admin will add it here.</p>';
    if(adm)h+='<form class="bm-linkform" data-bidlink="'+esc(f.id)+'"><label>Matchday group link (Messenger invite)<input name="link" type="url" placeholder="https://m.me/j/…" value="'+esc(f.group_link||"")+'"></label><label class="au-chk"><input type="checkbox" name="round"> Use for every fixture in this round</label><button class="secondary" type="submit">Save link</button></form>';
    h+=bidDetailHtml(f).replace('<button type="button" class="secondary" data-bidicard="'+esc(f.id)+'">i-card</button>','');
    if(done||f.status==="playing")h+=mvSectionHtml("bid");
    if(done||f.status==="playing")h+=mtSectionHtml("bid",adm,(f.games||[]).length>0);
    h+=bidIcardHtml(f);
    if(done||f.status==="playing")h+=bidMomentumSvg(f);
    return h;
  }
  // ---- COBEG-style Bid Cup cards: scorecard + photo MOTM ----
  async function bidAvatars(ids){
    try{await ensureAvatars();}catch(e){}
    const out={};await Promise.all(ids.map(async id=>{const p=bidPl(id),u=avUrl({id,name:p?p.name:""});if(u){const im=await loadImg(u+(u.includes("?")?"&":"?")+"cors=1");if(im)out[id]=im;}}));return out;
  }
  function bcAvatar(c,x,y,r,img,name,col){
    c.save();c.beginPath();c.arc(x,y,r,0,7);c.clip();
    if(img){const s=Math.max(2*r/img.width,2*r/img.height);c.drawImage(img,x-img.width*s/2,y-img.height*s/2,img.width*s,img.height*s);}
    else{c.fillStyle=bcShade(col||"#334155",.9);c.fillRect(x-r,y-r,2*r,2*r);c.fillStyle="#fff";c.font="800 "+Math.round(r*.8)+"px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(initials(name),x,y+2);c.textBaseline="alphabetic";}
    c.restore();c.lineWidth=3;c.strokeStyle="rgba(255,255,255,.18)";c.beginPath();c.arc(x,y,r,0,7);c.stroke();
  }
  function drawBidScorecard(f,crest,av){
    const D=bidCardData(f),games=(f.games||[]).slice().sort((a,b)=>a.slot-b.slot),n=games.length,W=1080,rowH=88,gap=12,top=300,H=top+n*(rowH+gap)+150;
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    c.fillStyle="#0a0e1c";c.fillRect(0,0,W,H);
    let g=c.createRadialGradient(0,0,10,0,0,620);g.addColorStop(0,bcAlpha(D.H.color,.35));g.addColorStop(1,bcAlpha(D.H.color,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    g=c.createRadialGradient(W,0,10,W,0,620);g.addColorStop(0,bcAlpha(D.A.color,.35));g.addColorStop(1,bcAlpha(D.A.color,0));c.fillStyle=g;c.fillRect(0,0,W,H);
    // top line
    c.textAlign="center";bcSpace(c,4);c.fillStyle="#f6b73c";c.font="800 22px "+BC_D;c.fillText((D.round+"  ·  "+D.label).toUpperCase(),W/2,62);bcSpace(c,0);
    c.fillStyle="#8a9bc0";c.font="500 20px "+BC_B;c.fillText(D.when||"",W/2,94);
    // header: name crest [score][score] crest name
    const hw=f.hw,aw=f.aw,box=(x,v,colr)=>{c.fillStyle=colr;rrect(c,x,140,104,104,18);c.fill();c.fillStyle="#fff";c.font="800 64px "+BC_D;c.textAlign="center";c.textBaseline="middle";c.fillText(String(v),x+52,194);c.textBaseline="alphabetic";};
    const cw=hw>aw?"#16a34a":hw<aw?"#dc2626":"#64748b",ca=aw>hw?"#16a34a":aw<hw?"#dc2626":"#64748b";
    box(430,hw,cw);box(546,aw,ca);
    bcShield(c,360,192,92,D.H.color,D.H.name);bcShield(c,720,192,92,D.A.color,D.A.name);
    c.fillStyle="#fff";c.textAlign="right";bcFit(c,D.H.name,250,34,"800");c.fillText(D.H.name,300,204);
    c.textAlign="left";bcFit(c,D.A.name,250,34,"800");c.fillText(D.A.name,780,204);
    // rows
    games.forEach((x,i)=>{
      const y=top+i*(rowH+gap),cy=y+rowH/2,hp=bidPl(x.hp),ap=bidPl(x.ap),hW=x.hs>x.as,aW=x.as>x.hs,dr=x.hs===x.as;
      const mh=f.motm&&f.motm===x.hp,ma=f.motm&&f.motm===x.ap;
      c.fillStyle=mh?"#f5c518":"#161c33";rrect(c,48,y,412,rowH,16);c.fill();
      c.fillStyle=ma?"#f5c518":"#161c33";rrect(c,620,y,412,rowH,16);c.fill();
      bcAvatar(c,94,cy,30,av[x.hp],hp?hp.name:"",D.H.color);bcAvatar(c,986,cy,30,av[x.ap],ap?ap.name:"",D.A.color);
      c.textAlign="left";c.fillStyle=mh?"#1a1200":"#fff";bcFit(c,hp?hp.name:"",320,28,"700");c.textBaseline="middle";c.fillText(hp?hp.name:"",138,cy+1);
      c.textAlign="right";c.fillStyle=ma?"#1a1200":"#fff";bcFit(c,ap?ap.name:"",320,28,"700");c.fillText(ap?ap.name:"",942,cy+1);
      const sb=(bx,v,colr)=>{c.fillStyle=colr;rrect(c,bx,cy-30,60,60,12);c.fill();c.fillStyle="#fff";c.font="800 32px "+BC_D;c.textAlign="center";c.fillText(v==null?"–":String(v),bx+30,cy+2);};
      sb(474,x.hs,dr?"#64748b":hW?"#16a34a":"#dc2626");sb(546,x.as,dr?"#64748b":aW?"#16a34a":"#dc2626");
      c.textBaseline="alphabetic";
    });
    // footer
    const fy=H-70;
    if(crest){c.save();c.beginPath();c.arc(82,fy,26,0,7);c.clip();c.drawImage(crest,56,fy-26,52,52);c.restore();}
    c.textAlign="left";bcSpace(c,3);c.fillStyle="#f6b73c";c.font="800 20px "+BC_D;c.fillText("BRAHMANBARIA PES CLUB",122,fy+7);bcSpace(c,0);
    c.textAlign="right";c.fillStyle="#8a9bc0";c.font="500 19px "+BC_B;c.fillText((f.motm?"★ Man of the Match: "+((bidPl(f.motm)||{}).name||"")+"  ·  ":"")+location.host,W-56,fy+7);
    return cv;
  }
  function drawBidMotmPhoto(f,crest,img){
    const D=bidCardData(f),p=bidPl(f.motm),team=p?p.team:D.H,W=1080,H=1350;
    const g0=(f.games||[]).find(x=>x.hp===f.motm||x.ap===f.motm),mine=g0?(g0.hp===f.motm?g0.hs:g0.as):null,theirs=g0?(g0.hp===f.motm?g0.as:g0.hs):null,vs=g0?bidPl(g0.hp===f.motm?g0.ap:g0.hp):null;
    const cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    if(img){const s=Math.max(W/img.width,H/img.height),iw=img.width*s,ih=img.height*s;c.drawImage(img,(W-iw)/2,Math.max(H-ih,Math.min(0,H*.42-ih/2)),iw,ih);}
    else{let g=c.createLinearGradient(0,0,W,H);g.addColorStop(0,bcShade(team.color,1.1));g.addColorStop(1,"#070b18");c.fillStyle=g;c.fillRect(0,0,W,H);
      c.fillStyle="rgba(255,255,255,.10)";c.font="800 520px "+BC_D;c.textAlign="center";c.fillText(initials(p?p.name:"?"),W/2,700);}
    // darkening for text
    let g=c.createLinearGradient(0,H*.42,0,H);g.addColorStop(0,"rgba(5,8,20,0)");g.addColorStop(.45,"rgba(5,8,20,.82)");g.addColorStop(1,"rgba(5,8,20,.98)");c.fillStyle=g;c.fillRect(0,H*.42,W,H*.58);
    g=c.createLinearGradient(0,0,0,220);g.addColorStop(0,"rgba(5,8,20,.65)");g.addColorStop(1,"rgba(5,8,20,0)");c.fillStyle=g;c.fillRect(0,0,W,220);
    // top-left club, top-right fixture crests + date
    if(crest){c.save();c.beginPath();c.arc(96,92,40,0,7);c.clip();c.drawImage(crest,56,52,80,80);c.restore();}
    c.textAlign="left";bcSpace(c,3);c.fillStyle="#fff";c.font="800 26px "+BC_D;c.fillText("BPC BID CUP",152,88);bcSpace(c,1);c.fillStyle="#cbd5e1";c.font="600 19px "+BC_B;c.fillText("Brahmanbaria Pes Club",152,116);bcSpace(c,0);
    bcShield(c,900,88,58,D.H.color,D.H.name);bcShield(c,976,88,58,D.A.color,D.A.name);
    c.textAlign="center";c.fillStyle="#e2e8f0";c.font="600 18px "+BC_B;c.fillText(D.when||"",938,150);
    // ribbon (sized to the words)
    const ry=880;let big=104,small=40,wMan,wOf,wMatch;
    for(;;){c.font="italic 900 "+big+"px "+BC_D;wMan=c.measureText("MAN").width;wMatch=c.measureText("MATCH").width;c.font="italic 900 "+small+"px "+BC_D;wOf=c.measureText("THE").width;if(wMan+wOf+wMatch+24<=W-260||big<=60)break;big-=4;small=Math.round(big*.38);}
    const tot=wMan+wOf+wMatch+24,rw=tot+90;
    c.save();c.translate(W/2,ry);c.transform(1,0,-.18,1,0,0);c.fillStyle="#f6b73c";c.fillRect(-rw/2,-big*.72,rw,big*1.2);c.restore();
    c.fillStyle="#0b1530";c.textAlign="left";c.textBaseline="alphabetic";
    let x0=W/2-tot/2;
    c.font="italic 900 "+big+"px "+BC_D;c.fillText("MAN",x0,ry+big*.33);
    c.font="italic 900 "+small+"px "+BC_D;c.fillText("OF",x0+wMan+12+(wOf-c.measureText("OF").width)/2,ry-big*.08);c.fillText("THE",x0+wMan+12,ry+big*.31);
    c.font="italic 900 "+big+"px "+BC_D;c.fillText("MATCH",x0+wMan+wOf+24,ry+big*.33);
    const tx=W/2+rw/2-150;
    c.save();c.translate(tx,ry+big*.48+22);c.transform(1,0,-.18,1,0,0);c.fillStyle=team.color;c.fillRect(-130,-20,260,40);c.restore();
    bcSpace(c,2);c.fillStyle="#fff";c.font="800 20px "+BC_D;c.textAlign="center";c.fillText("BID CUP MOTM",tx,ry+big*.48+29);bcSpace(c,0);
    // name + line
    c.fillStyle="#fff";c.textAlign="center";bcFit(c,(p?p.name:"").toUpperCase(),W-120,82,"900");c.fillText((p?p.name:"").toUpperCase(),W/2,1050);
    const res=mine==null?"":mine>theirs?"WON ":mine<theirs?"LOST ":"DREW ";
    const t1=res+(mine!=null?mine+"-"+theirs:"")+"  VS  ",t2=vs?vs.name.toUpperCase():"";
    c.font="600 30px "+BC_B;const w1=c.measureText(t1).width;c.font="800 30px "+BC_B;const w2=c.measureText(t2).width;
    let lx=W/2-(w1+w2)/2;c.textAlign="left";c.fillStyle="#cbd5e1";c.font="600 30px "+BC_B;c.fillText(t1,lx,1100);c.fillStyle="#fff";c.font="800 30px "+BC_B;c.fillText(t2,lx+w1,1100);
    c.textAlign="center";c.fillStyle="#cbd5e1";c.font="600 24px "+BC_B;c.fillText(team.name+"  ·  "+D.H.name+" "+f.hw+"–"+f.aw+" "+D.A.name,W/2,1152);
    bcSpace(c,3);c.fillStyle="#94a3b8";c.font="700 17px "+BC_D;c.fillText((D.round+"  ·  "+D.label).toUpperCase(),W/2,H-54);bcSpace(c,0);
    return cv;
  }
  // i-card: both squads with UID and device, downloadable
  function bidIcard(fid){
    const f=bidC.fixtures.find(x=>x.id===fid);if(!f)return;
    const H=bidTeam(f.home),A=bidTeam(f.away);
    const order=t=>{const lu=(f.lineups||[]).filter(l=>l.team===t.id).sort((x,y)=>x.slot-y.slot).map(l=>l.player);const ps=t.players||[];return lu.length?lu.map(id=>ps.find(p=>p.id===id)).filter(Boolean).concat(ps.filter(p=>!lu.includes(p.id)).map(p=>Object.assign({bench:true},p))):ps;};
    const hp=order(H),ap=order(A),rows=Math.max(hp.length,ap.length);
    const W=1080,Hh=330+rows*96+120,cv=document.createElement("canvas");cv.width=W;cv.height=Hh;const x=cv.getContext("2d"),F="'Bricolage Grotesque',system-ui,sans-serif";
    const g=x.createLinearGradient(0,0,W,Hh);g.addColorStop(0,"#0c1a38");g.addColorStop(1,"#050b18");x.fillStyle=g;x.fillRect(0,0,W,Hh);
    x.fillStyle=H.color;x.fillRect(0,0,W/2,12);x.fillStyle=A.color;x.fillRect(W/2,0,W/2,12);
    x.fillStyle="#9fb0d4";x.font="700 28px "+F;x.textAlign="center";x.fillText((bidC.comp.name+" · "+bidRoundName(f)).toUpperCase().slice(0,60),W/2,70);
    const shield=(cx,cy,col,nm)=>{x.save();x.translate(cx-40,cy-44);x.beginPath();x.moveTo(40,0);x.lineTo(80,14);x.lineTo(80,44);x.bezierCurveTo(80,70,60,84,40,90);x.bezierCurveTo(20,84,0,70,0,44);x.lineTo(0,14);x.closePath();x.fillStyle=col;x.fill();x.lineWidth=4;x.strokeStyle="rgba(255,255,255,.85)";x.stroke();x.fillStyle="#fff";x.font="800 30px "+F;x.textAlign="center";x.fillText(nm.split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase(),40,56);x.restore();};
    shield(270,170,H.color,H.name);shield(810,170,A.color,A.name);
    x.fillStyle="#fff";x.font="800 40px "+F;x.textAlign="center";x.fillText(H.name.slice(0,22),270,265);x.fillText(A.name.slice(0,22),810,265);
    x.fillStyle="#f6b73c";x.font="800 46px "+F;x.fillText("VS",540,180);
    const fit=(t,max,size,w)=>{let s=size;x.font=w+" "+s+"px "+F;while(x.measureText(t).width>max&&s>16){s-=2;x.font=w+" "+s+"px "+F;}};
    const col=(list,x0)=>list.forEach((p,i)=>{const y=310+i*96;x.fillStyle=p.bench?"rgba(255,255,255,.03)":"rgba(255,255,255,.07)";x.beginPath();x.roundRect(x0,y,480,84,16);x.fill();
      x.textAlign="left";x.fillStyle=p.bench?"#7f8fb2":"#f6b73c";x.font="800 26px "+F;x.fillText(p.bench?"–":String(i+1),x0+20,y+52);
      x.fillStyle=p.bench?"#9aa6c2":"#fff";fit(p.name+(p.is_manager?" (M)":""),390,30,"800");x.fillText(p.name+(p.is_manager?" (M)":""),x0+62,y+38);
      x.fillStyle="#9fb0d4";x.font="600 22px "+F;x.fillText((p.uid||"No UID")+"  ·  "+(p.device||"No device"),x0+62,y+70);});
    col(hp,40);col(ap,560);
    x.textAlign="center";x.fillStyle="#7f8fb2";x.font="600 22px "+F;x.fillText((auB.info_locked?"Player info locked":"Player info open")+" · Deadline "+(f.deadline?new Date(f.deadline).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}):"–")+" · Brahmanbaria Pes Club",540,Hh-50);
    const url=cv.toDataURL("image/png"),name=(H.name+"-vs-"+A.name+"-icard.png").replace(/[^a-z0-9.-]+/gi,"-");
    const ov=document.createElement("div");ov.className="bid-icard-ov";ov.innerHTML='<div class="bid-icard-box"><img src="'+url+'" alt="i-card: '+esc(H.name)+' vs '+esc(A.name)+'"><div class="au-act"><a class="primary btn-like" href="'+url+'" download="'+esc(name)+'">Download i-card</a><button type="button" class="secondary" data-bidclose>Close</button></div></div>';
    document.body.appendChild(ov);ov.addEventListener("click",e=>{if(e.target===ov||e.target.closest("[data-bidclose]"))ov.remove();});
  }
  document.addEventListener("click",async e=>{
    if(!$("view-auction")||$("view-auction").classList.contains("hidden"))return;
    const t=e.target;
    const v=t.closest("[data-bidview]");if(v){bidView=v.dataset.bidview;bidOpen=null;auPaint(true);return;}
    const fx=t.closest("[data-bidfx]");if(fx){bidOpenMatch(fx.dataset.bidfx);return;}
    if(t.closest("[data-bidback]")){bidCloseMatch();return;}
    const bmt=t.closest("[data-bmtab]");if(bmt){bidMatchTab=bmt.dataset.bmtab;auPaint(true);return;}
    const shr=t.closest("[data-bidshare]");if(shr){const u=bidMatchLink(shr.dataset.bidshare);try{if(navigator.share){await navigator.share({url:u,title:document.title});}else{await navigator.clipboard.writeText(u);toast("Match link copied.");}}catch(err){try{await navigator.clipboard.writeText(u);toast("Match link copied.");}catch(e2){toast(u);}}return;}
    const bc=t.closest("[data-bidcard]");if(bc){bidCard(bc.dataset.bidcard,bc.dataset.f,bc);return;}
    const ic=t.closest("[data-bidicard]");if(ic){bidIcard(ic.dataset.bidicard);return;}
    const rv=t.closest("[data-bidrev]");if(rv){await bidCall("bid_review_game",{p_game:rv.dataset.bidrev,p_ok:rv.dataset.ok==="1"},rv.dataset.ok==="1"?"Score approved.":"Score rejected.");return;}
    const b=t.closest("[data-bid]");if(b){
      const k=b.dataset.bid;
      if(k==="create"){if(!confirm("Create the tournament from this auction? Each manager becomes a team with their squad."))return;await bidCall("bid_comp_create",{p_auction:auId},"Tournament created.");bidView="setup";}
      else if(k==="draw"){await bidCall("bid_draw_groups",{p_comp:bidC.comp.id},"Groups drawn.");}
      else if(k==="ko"){if(!confirm("Start the knockouts? The bracket is seeded from the group tables."))return;await bidCall("bid_start_ko",{p_comp:bidC.comp.id},n=>n+" teams in the knockouts.");bidView="ko";}
      return;
    }
  });
  document.addEventListener("change",async e=>{
    if(!$("view-auction")||$("view-auction").classList.contains("hidden"))return;
    const t=e.target;
    if(t.dataset&&t.dataset.bidgroup!==undefined){await bidCall("bid_set_group",{p_team:t.dataset.bidgroup,p_group:t.value||null});return;}
    if(t.dataset&&t.dataset.biddec){if(!t.value)return;await bidCall("bid_decider_pick",{p_tie:t.dataset.biddec,p_team:t.dataset.team,p_player:t.value},"Decider player picked.");return;}
    if(t.dataset&&t.dataset.biddl){if(!t.value)return;await bidCall("bid_set_deadline",{p_fixture:t.dataset.biddl,p_deadline:new Date(t.value).toISOString()},"Deadline updated.");return;}
  });
  document.addEventListener("submit",async e=>{
    const f=e.target;if(!f.closest||!f.closest("#view-auction"))return;
    if(f.dataset.bidlineup){e.preventDefault();const ids=[...f.querySelectorAll("select")].map(s=>s.value);if(ids.some(x=>!x)){toast("Pick a player for every match.");return;}if(new Set(ids).size!==ids.length){toast("Each player can only play once.");return;}
      await bidCall("bid_submit_lineup",{p_fixture:f.dataset.bidlineup,p_team:f.dataset.team,p_players:ids},r=>r==="playing"?"Both lineups are in. Matches are set.":"Lineup sent. Waiting for the other manager.");return;}
    if(f.dataset.bidlink){e.preventDefault();await bidCall("bid_set_group_link",{p_fixture:f.dataset.bidlink,p_link:f.elements.link.value,p_whole_round:f.elements.round.checked},n=>n>1?"Group link saved for "+n+" fixtures.":"Group link saved.");return;}
    if(f.dataset.bidmotm){e.preventDefault();const v=f.elements.p.value;if(!v){toast("Choose a player.");return;}await bidCall("bid_set_motm",{p_fixture:f.dataset.bidmotm,p_player:v},"Man of the Match saved.");return;}
    if(f.dataset.bidgame){e.preventDefault();const h=f.elements.h.value.trim(),a=f.elements.a.value.trim();if(!/^\d{1,2}$/.test(h)||!/^\d{1,2}$/.test(a)){toast("Enter both scores.");return;}
      await bidCall("bid_submit_game",{p_game:f.dataset.bidgame,p_home:Number(h),p_away:Number(a)},r=>r==="approved"?"Score saved.":"Score sent for approval.");return;}
    if(f.dataset.biddecscore){e.preventDefault();const a=f.elements.a.value.trim(),b=f.elements.b.value.trim();if(!/^\d{1,2}$/.test(a)||!/^\d{1,2}$/.test(b)){toast("Enter both scores.");return;}
      await bidCall("bid_decider_score",{p_tie:f.dataset.biddecscore,p_a:Number(a),p_b:Number(b)},r=>r==="replay"?"Drawn. The decider must be replayed.":"Decider saved.");return;}
    if(f.id==="bidSettings"){e.preventDefault();const p={};new FormData(f).forEach((v,k)=>p[k]=Number(v));await bidCall("bid_comp_settings",{p_comp:bidC.comp.id,p},"Saved.");return;}
    if(f.id==="bidStart"){e.preventDefault();const dl=new FormData(f).get("dl");if(!confirm("Create all group fixtures and start? Player info will lock."))return;await bidCall("bid_start_groups",{p_comp:bidC.comp.id,p_first_deadline:new Date(dl).toISOString()},n=>n+" fixtures created. Good luck!");bidView="fixtures";return;}
  });
  // ---- delegated clicks ----
  document.addEventListener("click",async e=>{
    const t=e.target;
    const op=t.closest("[data-auction]");if(op){auId=op.dataset.auction;showView("auction");return;}
    if(t.closest("[data-auction-list]")){auId=null;showView("auction");return;}
    if(!$("view-auction")||$("view-auction").classList.contains("hidden"))return;
    if(t.closest("#auBid")){
      const a=auB.auction,next=a.cur_leader?a.cur_bid+a.bid_step:a.cur_bid;
      const ok=await auCall("auction_bid",{p_id:auId,p_amount:next});
      if(ok&&navigator.vibrate)try{navigator.vibrate(30);}catch(e){}
      return;
    }
    const ba=t.closest("[data-bidas]");if(ba){const a=auB.auction,next=a.cur_leader?a.cur_bid+a.bid_step:a.cur_bid;await auCall("auction_test_bid",{p_id:auId,p_member:ba.dataset.bidas,p_amount:next});return;}
    const ts=t.closest("[data-atest]");if(ts){const k=ts.dataset.atest;
      if(k==="delete"){if(!confirm("Delete this test auction and its tournament for good?"))return;const {error}=await client.rpc("auction_test_delete",{p_id:auId});if(error){toast(error.message);return;}toast("Test auction deleted.");auId=null;loadAuctionPage();return;}
      if(k==="public"){if(!confirm("Make this auction visible to everyone? Do this only for a real auction."))return;await auCall("auction_set_test",{p_id:auId,p_test:false},"The auction is now public.");return;}
      if(k==="fill"){const inA=new Set(auB.members.map(m=>m.player_id)),pool=(auAllPlayers||[]).filter(p=>!inA.has(p.id)).sort(()=>Math.random()-.5);
        const cols=["#d92d20","#1d4ed8","#0f766e","#7c3aed"],names=["Test Tigers","Test Sharks","Test Ghosts","Test Kings"];
        ts.disabled=true;let n=0;
        for(let i=0;i<16&&i<pool.length;i++){const mgr=i<4;const {error}=await client.rpc("auction_test_add",{p_id:auId,p_player:pool[i].id,p_role:mgr?"manager":"player",p_team:mgr?names[i]:null,p_color:mgr?cols[i]:null});if(!error)n++;}
        toast(n+" test members added.");await auFetch(true);return;}
      return;}
    const tb2=t.closest("[data-autab]");if(tb2){auTab=tb2.dataset.autab;if(auTab!=="tour"&&bidMatch){bidMatch=null;try{history.replaceState(null,"","#/auction");}catch(x){}}if(!tb2.closest("#auTabs"))window.scrollTo({top:0,behavior:"smooth"});auPaint(true);return;}
    const cp=t.closest("[data-copy]");if(cp){try{await navigator.clipboard.writeText(cp.dataset.copy);toast("UID copied.");}catch(err){toast(cp.dataset.copy);}return;}
    if(t.closest("[data-aulog]")){auLog=null;auPaint(true);return;}
    const rq=t.closest("[data-areq]");if(rq){await auCall("game_info_decide",{p_request:rq.dataset.areq,p_approve:rq.dataset.ok==="1",p_note:null},rq.dataset.ok==="1"?"Change approved.":"Request rejected.");auLog=null;return;}
    const wn=t.closest("[data-awin]");if(wn){const hrs=wn.dataset.awin==="open"?Number(($("auWinH")||{}).value||24):0;if(wn.dataset.awin==="open"&&!confirm("Open the info edit window for "+hrs+" hours? Players can change UID and device until it ends."))return;await auCall("auction_info_window",{p_id:auId,p_hours:hrs},hrs?"Edit window open for "+hrs+" hours.":"Edit window closed.");return;}
    const ei=t.closest("[data-ainfo]");if(ei){const u=prompt("Game UID for "+ei.dataset.nm,ei.dataset.uid||"");if(u===null)return;const d=prompt("Device for "+ei.dataset.nm,ei.dataset.dev||"");if(d===null)return;await auCall("game_info_admin_set",{p_player:ei.dataset.ainfo,p_uid:u,p_device:d},"Info updated.");auLog=null;return;}
    if(t.closest("[data-aleave]")){const r=prompt("Why do you want to withdraw? An admin has to approve it.","");if(r===null)return;await auCall("auction_leave_request",{p_id:auId,p_reason:r},"Withdraw request sent to the admins.");return;}
    if(t.closest("[data-aleavecancel]")){await auCall("auction_leave_cancel",{p_id:auId},"Withdraw request cancelled.");return;}
    const ld=t.closest("[data-aleavedec]");if(ld){const ok=ld.dataset.ok==="1";if(ok&&!confirm("Approve this withdrawal? They are removed from the Bid Cup."))return;await auCall("auction_leave_decide",{p_member:ld.dataset.aleavedec,p_ok:ok},ok?"Withdrawal approved.":"Withdrawal declined. They stay in.");return;}
    const m=t.closest("[data-mact]");if(m){await auCall("auction_member_action",{p_member:m.dataset.m,p_action:m.dataset.mact,p_tier:null});return;}
    const tb=t.closest("[data-tier]");if(tb){const n=({A:"B",B:"C",C:"A"})[tb.dataset.cur];await auCall("auction_member_action",{p_member:tb.dataset.tier,p_action:"tier",p_tier:n});return;}
    const ur=t.closest("[data-unretain]");if(ur){await auCall("auction_unretain",{p_player:ur.dataset.unretain},"Retention removed.");return;}
    const rg=t.closest("[data-areg]");if(rg){await auCall("auction_set",{p_id:auId,p_patch:{reg_open:rg.dataset.areg==="open"}},rg.dataset.areg==="open"?"Sign-ups reopened.":"Sign-ups closed.");return;}
    const ar=t.closest("[data-aarchive]");if(ar){if(ar.dataset.sure!=="1"){ar.dataset.sure="1";ar.textContent="Tap again to archive";return;}await auCall("auction_set",{p_id:auId,p_patch:{status:"archived"}},"Archived.");auId=null;loadAuctionPage();return;}
    const st=t.closest("#auStart");if(st){if(st.dataset.step==="1"){st.dataset.step="2";st.textContent="Tap again to go live";return;}await auCall("auction_start",{p_id:auId},"The auction is live.");return;}
    const ad=t.closest("[data-aadm]");if(ad){
      const k=ad.dataset.aadm;
      if(k==="next")await auCall("auction_next_lot",{p_id:auId});
      else if(k==="pause")await auCall("auction_pause",{p_id:auId,p_pause:true});
      else if(k==="resume")await auCall("auction_pause",{p_id:auId,p_pause:false});
      else if(k==="close")await auCall("auction_close_lot",{p_id:auId,p_force:true});
      else if(k==="requeue")await auCall("auction_requeue_unsold",{p_id:auId},"Unsold players are back in the queue.");
      else if(k==="assign")await auCall("auction_assign_auto",{p_id:auId},"Unsold players assigned.");
      else if(k==="undo"){if(!confirm("Undo the last sale? The player goes back to the front of the queue and the purse is refunded."))return;const r=await auCall("auction_undo_last",{p_id:auId});if(r&&typeof r==="string")toast(r+" is back in the queue.");}
      else if(k==="finish")await auCall("auction_set",{p_id:auId,p_patch:{status:"finished"}},"Auction finished.");
      return;
    }
  });
  document.addEventListener("change",async e=>{
    const t=e.target;
    if(t.id==="auAuto"){auAuto=t.checked;return;}
    if(t.matches&&t.matches("[data-aguard]")){await auCall("auction_set",{p_id:auId,p_patch:{purse_guard:t.checked}},"Purse guard "+(t.checked?"on.":"off."));return;}
    if(t.matches&&t.matches("[data-acut]")){const v=Math.max(0,Math.min(90,Number(t.value)||0));await auCall("auction_set",{p_id:auId,p_patch:{unsold_cut_pct:v}},"Unsold round price set to "+(100-v)+"%.");return;}
    const r=t.closest&&t.closest("[data-retain]");if(r&&r.value){const mgr=r.value;await auCall("auction_retain",{p_manager:mgr,p_player:r.dataset.retain},"Player retained.");}
  });
  document.addEventListener("input",e=>{
    if(e.target.id!=="auSearch")return;
    const v=e.target.value,pos=e.target.selectionStart;($("auPoolBox")||$("auBody")).innerHTML=auPoolHtml(v);const n=$("auSearch");if(n){n.focus();try{n.setSelectionRange(pos,pos);}catch(x){}}
  });
  document.addEventListener("submit",async e=>{
    const f=e.target;
    if(f.dataset&&f.dataset.ajoinform){e.preventDefault();const fd=new FormData(f);
      const role=f.dataset.ajoinform;
      let logo=null;const lf=fd.get("logo");
      if(role==="manager"&&lf&&lf.size){logo=await auPrepLogo(lf);if(!logo)return;}
      const ok=await auCall("auction_register",{p_id:auId,p_role:role,p_uid:fd.get("uid"),p_device:fd.get("device"),p_team:role==="manager"?fd.get("team"):null,p_color:role==="manager"?(logo?logo.color:"#1d4ed8"):null},role==="manager"?"Applied as manager. Waiting for approval.":"You joined the player pool.");
      if(ok&&logo&&auB.me){const up=await auUploadLogo(logo);if(up){await client.rpc("auction_set_logo",{p_member:auB.me.member_id,p_url:up,p_color:logo.color});await auFetch(true);}}
      if(ok)auLog=null;return;}
    if(f.dataset&&f.dataset.teamform){e.preventDefault();const fd=new FormData(f),mid=f.dataset.teamform,cur=auMem(mid)||{};const lf=fd.get("logo");
      let col=cur.team_color||"#1d4ed8";
      if(lf&&lf.size){const logo=await auPrepLogo(lf);if(!logo)return;const up=await auUploadLogo(logo);if(!up)return;const {error}=await client.rpc("auction_set_logo",{p_member:mid,p_url:up,p_color:logo.color});if(error){toast(error.message);return;}col=logo.color;}
      await auCall("auction_set_team",{p_member:mid,p_team:fd.get("team"),p_color:col},"Team saved.");return;}
    if(f.id==="auTestAdd"){e.preventDefault();const fd=new FormData(f);if(!fd.get("pl")){toast("Choose a player.");return;}await auCall("auction_test_add",{p_id:auId,p_player:fd.get("pl"),p_role:fd.get("role"),p_team:fd.get("team")||null,p_color:fd.get("color")},"Added.");return;}
    if(f.id==="auInfoForm"){e.preventDefault();const fd=new FormData(f);const ok=await auCall("game_info_save",{p_uid:fd.get("uid"),p_device:fd.get("device")},"Your game info is saved.");if(ok)auLog=null;return;}
    if(f.id==="auReqForm"){e.preventDefault();const fd=new FormData(f);if(!fd.get("uid")&&!fd.get("device")){toast("Enter a new UID or device.");return;}await auCall("game_info_request",{p_auction:auId,p_uid:fd.get("uid")||null,p_device:fd.get("device")||null,p_reason:fd.get("reason")},"Request sent to the admins.");return;}
    if(f.id==="auDates"){e.preventDefault();const fd=new FormData(f),iso=v=>v?new Date(v).toISOString():"";await auCall("auction_set",{p_id:auId,p_patch:{starts_at:iso(fd.get("starts_at")),info_lock_at:iso(fd.get("info_lock_at")),season:fd.get("season")||""}},"Saved.");return;}
    if(e.target.id!=="auRules")return;
    e.preventDefault();
    const fd=new FormData(e.target),p={};fd.forEach((v,k)=>{p[k]=Number(v);});
    await auCall("auction_set",{p_id:auId,p_patch:p},"Rules saved.");
  });
  async function loadAuctionStrip(){
    const el=$("auctionStrip");if(!el||!client)return;
    let list=[];try{const r=await client.rpc("get_auction_list");list=(r.data||[]).filter(a=>a.status!=="archived");}catch(e){}
    const adm=state.tnAdmin;
    if(!list.length&&!adm){el.classList.add("hidden");return;}
    el.innerHTML='<div><b>Bid Cup auctions</b><span class="small">'+(list.length?'Managers bid for players with a limited purse.':'No auction yet.')+'</span></div><div class="sr-strip-links">'+list.slice(0,3).map(s=>'<button type="button" class="ghost" data-auction="'+esc(s.id)+'">'+esc(s.name)+'</button>').join("")+'<button type="button" class="primary" data-auction-list="1" data-go="1">'+(adm?'Manage auctions':'All auctions')+'</button></div>';
    el.classList.remove("hidden");
  }
  async function loadHomeAuction(){
    const box=$("homeAuction");if(!box||!client)return;
    let list=[];try{const r=await client.rpc("get_auction_list");list=(r.data||[]).filter(a=>a.status==="open"||a.status==="live");}catch(e){return;}
    if(!list.length){box.classList.add("hidden");return;}
    const a=list[0];
    box.innerHTML='<button type="button" class="au-banner" data-auction="'+esc(a.id)+'"><span class="au-bn-tag'+(a.status==="live"?' live':'')+'">'+(a.is_test?'TEST · ':'')+(a.status==="live"?'LIVE NOW':a.reg_open?'SIGN-UPS OPEN':'COMING UP')+'</span><b>'+esc(a.name)+'</b><small>'+a.managers+' of '+a.manager_slots+' managers · '+a.players+' players'+(a.status==="live"?' · Join the bidding':a.reg_open?' · Join as manager or player':'')+'</small></button>';
    box.classList.remove("hidden");
  }

  // ================= Weekly roundup (admin) =================
  var ruLang="en";
  async function buildRoundup(){
    if(!client)return;
    const end=$("ruEnd").value||bdToday(),start=ymd(addDays(new Date(end+"T12:00:00"),-6)),l=ruLang,bn=l==="bn",n=x=>numL(x,l);
    status("ruStatus","Writing…");
    const [mres,lb,ar]=await Promise.all([
      client.rpc("get_week_matches",{p_start:start,p_end:end}),
      client.rpc("get_leaderboard",{p_month:monthDate(end.slice(0,7))}),
      client.rpc("get_articles",{p_week:null,p_limit:30})]);
    if(mres.error){status("ruStatus",mres.error.message,"error");return;}
    const ms=(mres.data||[]).filter(m=>m.a_name&&m.b_name).sort((a,b)=>a.match_date<b.match_date?-1:a.match_date>b.match_date?1:0);
    const D=d=>new Date(d+"T12:00:00").toLocaleDateString(bn?"bn-BD":"en-GB",{day:"numeric",month:"short"});
    const site=location.origin+location.pathname;
    const L=[];
    L.push("🏆 "+(bn?"BPC সাপ্তাহিক রাউন্ডআপ":"BPC Weekly Roundup")+" · "+D(start)+" – "+D(end));
    if(!ms.length){L.push("",bn?"এই সপ্তাহে কোনো গণনাযোগ্য ম্যাচ হয়নি।":"No counted matches this week.");}
    else{
      L.push("","⚽ "+(bn?"ফলাফল":"Results")+" ("+n(ms.length)+(bn?" ম্যাচ)":" matches)"));
      ms.slice(0,12).forEach(m=>L.push("• "+m.a_name+" "+n(m.a_goals)+"–"+n(m.b_goals)+" "+m.b_name));
      if(ms.length>12)L.push("• +"+n(ms.length-12)+(bn?" আরও":" more"));
      const g={};
      ms.forEach(m=>{[[m.a_id,m.a_name,m.a_goals],[m.b_id,m.b_name,m.b_goals]].forEach(p=>{if(!p[0])return;const o=g[p[0]]=g[p[0]]||{name:p[1],goals:0,mp:0};o.goals+=Number(p[2]);o.mp++;});});
      const top=Object.values(g).sort((a,b)=>b.goals-a.goals||a.mp-b.mp||a.name.localeCompare(b.name))[0];
      if(top&&top.goals>0)L.push("","⭐ "+(bn?"সপ্তাহের সেরা স্কোরার":"Top scorer")+": "+top.name+" — "+n(top.goals)+(bn?" গোল (":" goal"+(top.goals===1?"":"s")+" in ")+n(top.mp)+(bn?" ম্যাচ)":" match"+(top.mp===1?"":"es")));
      const big=[...ms].sort((a,b)=>Math.abs(b.a_goals-b.b_goals)-Math.abs(a.a_goals-a.b_goals))[0];
      if(big&&big.a_goals!==big.b_goals)L.push("💥 "+(bn?"সবচেয়ে বড় জয়":"Biggest win")+": "+big.a_name+" "+n(big.a_goals)+"–"+n(big.b_goals)+" "+big.b_name+" ("+D(big.match_date)+")");
      const hi=[...ms].sort((a,b)=>(b.a_goals+b.b_goals)-(a.a_goals+a.b_goals))[0];
      if(hi&&hi.a_goals+hi.b_goals>=7&&hi!==big)L.push("🔥 "+(bn?"সবচেয়ে গোলের ম্যাচ":"Goal fest")+": "+hi.a_name+" "+n(hi.a_goals)+"–"+n(hi.b_goals)+" "+hi.b_name);
    }
    const rows=(lb.data||[]).filter(r=>Number(r.matches_played)>0).sort((a,b)=>a.rank-b.rank).slice(0,3);
    if(rows.length){
      const mo=new Date(end.slice(0,7)+"-01T12:00:00").toLocaleDateString(bn?"bn-BD":"en-GB",{month:"long",year:"numeric"});
      L.push("","📊 "+(bn?"টেবিল":"Table")+" · "+mo);
      rows.forEach((r,i)=>L.push(n(i+1)+". "+r.player_name+" — "+n(r.points)+(bn?" পয়েন্ট":" pts")));
    }
    const sts=(ar.data||[]).filter(a=>a.match_date>=start&&a.match_date<=end).slice(0,4);
    if(sts.length){L.push("","📰 "+(bn?"গল্প":"Stories"));sts.forEach(a=>L.push("• "+articleText(a,l).headline));}
    L.push("",(bn?"খেলুন, ফলাফল জমা দিন, টেবিলে উঠুন: ":"Play, submit your result and climb the table: ")+site);
    $("ruText").value=L.join("\n");
    status("ruStatus","Draft ready. Edit it, then copy.","ok");
  }
  $("ruEnd").value=bdToday();
  $("ruBuild").addEventListener("click",buildRoundup);
  document.querySelectorAll("[data-rulang]").forEach(b=>b.addEventListener("click",()=>{
    ruLang=b.dataset.rulang;document.querySelectorAll("[data-rulang]").forEach(x=>x.classList.toggle("on",x===b));
    if($("ruText").value)buildRoundup();
  }));
  $("ruCopy").addEventListener("click",async()=>{
    const t=$("ruText").value;if(!t){status("ruStatus","Write the roundup first.","error");return;}
    try{await navigator.clipboard.writeText(t);}catch(e){$("ruText").select();document.execCommand("copy");}
    status("ruStatus","Copied. Paste it into the club group.","ok");toast("Roundup copied.");
  });

  function sideName(s,side){return side==="a"?s.team_a:s.team_b;}
  var REACT=[["fire","🔥","Fire"],["clap","👏","Great"],["laugh","😂","Funny"],["wow","😮","Wow"]];
  function reactRow(id){
    const m=(state.reacts||{})[id]||{};
    return '<div class="st-react" data-art="'+esc(id)+'" role="group" aria-label="Reactions">'+REACT.map(r=>{const x=m[r[0]]||{n:0,mine:false};return '<button type="button" class="rx'+(x.mine?' on':'')+'" data-react="'+r[0]+'" data-art="'+esc(id)+'" aria-pressed="'+(x.mine?"true":"false")+'" title="'+r[2]+'"><span>'+r[1]+'</span><b>'+(x.n||"")+'</b></button>';}).join("")+'</div>';
  }
  document.addEventListener("click",async e=>{
    const b=e.target.closest("[data-react]");if(!b)return;
    if(!state.session){toast("Sign in to react.");return;}
    const id=b.dataset.art,k=b.dataset.react;
    const {data,error}=await client.rpc("toggle_article_reaction",{p_article:id,p_kind:k});
    if(error){toast(error.message);return;}
    state.reacts=state.reacts||{};
    const m=(state.reacts[id]=state.reacts[id]||{}),x=(m[k]=m[k]||{n:0,mine:false});
    x.mine=!!data;x.n=Math.max(0,x.n+(data?1:-1));
    const row=document.querySelector('.st-react[data-art="'+id+'"]');if(row)row.outerHTML=reactRow(id);
  });
  var storiesLimit=10;
  async function loadStories(){
    const box=$("storiesPage");if(!client||!box)return;
    if(state.scrollArticle)storiesLimit=50;
    box.innerHTML=skel("cards");
    const [r]=await Promise.all([client.rpc("get_articles",{p_week:null,p_limit:storiesLimit}),ensureAvatars()]);
    state.storyList=r.data||[];
    state.reacts={};
    try{
      const ids=state.storyList.map(a=>a.id);
      if(ids.length){const rr=await client.rpc("get_article_reactions",{p_ids:ids});(rr.data||[]).forEach(x=>{(state.reacts[x.article_id]=state.reacts[x.article_id]||{})[x.kind]={n:Number(x.n),mine:!!x.mine};});}
    }catch(e){console.warn(e);}
    renderStoriesPage();
    if(state.scrollArticle){const el=$("art-"+state.scrollArticle);state.scrollArticle=null;if(el)setTimeout(()=>el.scrollIntoView({behavior:"smooth",block:"start"}),60);}
  }
  function renderStoriesPage(){
    const box=$("storiesPage");if(!box)return;
    const list=state.storyList||[],bn=artLang==="bn";
    const feed=list.length?list.map(a=>{
      const t=articleText(a,artLang);
      return '<article class="st-full" id="art-'+esc(a.id)+'"><div class="st-ph st-ph-hero">'+storyPhoto(a,t)+'</div><div class="st-text">'+(t.standfirst?'<p class="st-stand">'+esc(t.standfirst)+'</p>':'')+t.paras.map(p=>'<p>'+esc(p)+'</p>').join("")+reactRow(a.id)+'<footer>'+(bn?"ম্যাচের তথ্য থেকে স্বয়ংক্রিয়ভাবে লেখা":"Auto-written from match data")+' · '+esc(storyDate(a))+'</footer></div></article>';
    }).join(""):'<div class="h2h-empty"><b>'+(bn?"এখনও কোনো গল্প নেই।":"No stories yet.")+'</b><span>'+(bn?"বড় ফলাফলের গল্প এখানে প্রকাশিত হবে।":"Big results get written up here.")+'</span></div>';
    const more=list.length>=storiesLimit&&storiesLimit<50?'<div class="st-more"><button type="button" class="secondary" id="storiesMore">'+(bn?"পুরোনো গল্প দেখুন":"Load older stories")+'</button></div>':'';
    box.innerHTML='<div class="wk-mast"><div><h2>'+(bn?"গল্প":"Stories")+'</h2><p>'+(bn?"ক্লাবের সেরা মুহূর্তগুলোর ম্যাচ রিপোর্ট।":"Match reports from the club's biggest moments.")+'</p></div>'+storyLangBar()+'</div><div class="wk-stories st-feed">'+feed+'</div>'+more;
    const mb=$("storiesMore");if(mb)mb.addEventListener("click",()=>{storiesLimit=Math.min(50,storiesLimit+10);loadStories();});
  }
  function openArticle(id){state.scrollArticle=id;showView("stories");}
  document.addEventListener("click",e=>{
    const c=e.target.closest("[data-story]");
    if(c){const a=storyHome.find(x=>x.id===c.dataset.story);if(a)openArticle(a.id);return;}
    const lb=e.target.closest("[data-artlang]");
    if(lb){artLang=lb.dataset.artlang;try{localStorage.setItem("bpc_lang",artLang);}catch(x){}
      renderHomeStories();if(!$("view-stories").classList.contains("hidden")&&state.storyList)renderStoriesPage();
      if(!$("view-admin").classList.contains("hidden"))renderArticleAdmin();}
  });

  // ---- admin review ----
  async function loadArticleAdmin(){
    if(!state.isAdmin)return;
    const r=await client.rpc("admin_list_articles",{p_status:null});
    if(r.error){status("articleAdminStatus",r.error.message,"error");return;}
    adminArticles=r.data||[];renderArticleAdmin();
  }
  function renderArticleAdmin(){
    const box=$("articleAdminList");if(!box)return;
    const labels={draft:"Drafts",published:"Published",hidden:"Hidden",rejected:"Rejected"};
    const counts={};adminArticles.forEach(a=>counts[a.status]=(counts[a.status]||0)+1);
    $("articleTabs").innerHTML=Object.keys(labels).map(k=>'<button type="button" class="'+(adminArtTab===k?"on":"")+'" data-arttab="'+k+'">'+labels[k]+' <span>'+(counts[k]||0)+'</span></button>').join("")+storyLangBar();
    const list=adminArticles.filter(a=>a.status===adminArtTab);
    const btns=a=>({draft:[["published","Publish","primary"],["edit","Edit","secondary"],["rejected","Reject","secondary"]],
      published:[["hidden","Hide","secondary"],["edit","Edit","secondary"]],
      hidden:[["published","Publish","primary"],["edit","Edit","secondary"]],
      rejected:[["draft","Move to drafts","secondary"]]}[a.status]||[]);
    box.innerHTML=list.length?list.map(a=>{
      const t=articleText(a,artLang);
      return '<article class="st-admin"><div class="st-admin-art">'+storyArt(a)+'</div><div class="st-admin-body"><small>'+esc(t.tag)+' · '+esc(storyDate(a))+(a.edited?' · edited':'')+'</small><h4>'+esc(t.headline)+'</h4><p>'+esc(t.standfirst)+'</p><details><summary>Read full article</summary>'+t.paras.map(p=>'<p>'+esc(p)+'</p>').join("")+'</details><div class="st-admin-btns">'+btns(a).map(b=>'<button type="button" class="'+b[2]+'" data-artact="'+b[0]+'" data-artid="'+esc(a.id)+'">'+b[1]+'</button>').join("")+'</div></div></article>';
    }).join(""):'<div class="panel soft">Nothing here. Drafts appear automatically after newsworthy matches, or press "Generate now".</div>';
    $("articleTabs").querySelectorAll("[data-arttab]").forEach(b=>b.onclick=()=>{adminArtTab=b.dataset.arttab;renderArticleAdmin();});
    box.querySelectorAll("[data-artact]").forEach(b=>b.onclick=()=>articleAction(b.dataset.artid,b.dataset.artact));
  }
  async function articleAction(id,act){
    const a=adminArticles.find(x=>x.id===id);if(!a)return;
    if(act==="edit")return editArticle(a);
    if(act==="rejected"&&!confirm("Reject this draft? It stays in the Rejected tab and will not be regenerated."))return;
    const r=await client.rpc("admin_set_article_status",{p_id:id,p_status:act});
    if(r.error){status("articleAdminStatus",r.error.message,"error");return;}
    toast(act==="published"?"Published.":act==="hidden"?"Hidden.":act==="rejected"?"Rejected.":"Moved to drafts.");
    await loadArticleAdmin();loadHomeStories();
  }
  function editArticle(a){
    const ov=document.createElement("div");ov.className="modal-overlay";
    const fields=l=>{const t=articleText({...a,edited:null},l),e=(a.edited&&a.edited[l])||{};
      return '<fieldset class="st-edit"><legend>'+(l==="en"?"English":"বাংলা")+'</legend><label>Headline<input data-l="'+l+'" data-f="headline" maxlength="200" value="'+esc(e.headline||t.headline)+'"></label><label>Standfirst<input data-l="'+l+'" data-f="standfirst" maxlength="300" value="'+esc(e.standfirst!=null?e.standfirst:t.standfirst)+'"></label><label>Article (blank line between paragraphs)<textarea data-l="'+l+'" data-f="body" rows="7">'+esc((e.body&&e.body.length?e.body:t.paras).join("\n\n"))+'</textarea></label></fieldset>';};
    ov.innerHTML='<div class="modal-box st-edit-box" role="dialog" aria-modal="true"><h3>Edit article</h3>'+fields("en")+fields("bn")+'<div class="modal-actions"><button type="button" class="secondary" id="stReset">Reset to auto-written</button><span style="flex:1"></span><button type="button" class="secondary" id="stCancel">Cancel</button><button type="button" class="primary" id="stSave">Save</button></div><div id="stErr" class="status"></div></div>';
    document.body.appendChild(ov);
    const close=()=>ov.remove();
    ov.querySelector("#stCancel").onclick=close;
    ov.addEventListener("click",e=>{if(e.target===ov)close();});
    const save=async(edited)=>{
      const r=await client.rpc("admin_edit_article",{p_id:a.id,p_edited:edited});
      if(r.error){ov.querySelector("#stErr").textContent=r.error.message;return;}
      close();toast("Saved.");await loadArticleAdmin();loadHomeStories();
    };
    ov.querySelector("#stReset").onclick=()=>save(null);
    ov.querySelector("#stSave").onclick=()=>{
      const ed={};
      ["en","bn"].forEach(l=>{
        const g=f=>ov.querySelector('[data-l="'+l+'"][data-f="'+f+'"]').value.trim();
        ed[l]={headline:g("headline"),standfirst:g("standfirst"),body:g("body").split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean)};
      });
      if(!ed.en.headline||!ed.bn.headline){ov.querySelector("#stErr").textContent="Both headlines are required.";return;}
      save(ed);
    };
  }
  $("generateArticles").addEventListener("click",async()=>{
    const b=$("generateArticles");b.disabled=true;
    const r=await client.rpc("generate_articles",{p_days:14});
    b.disabled=false;
    if(r.error){status("articleAdminStatus",r.error.message,"error");return;}
    status("articleAdminStatus",r.data?r.data+" new draft"+(r.data===1?"":"s")+" created.":"No new newsworthy matches found.","success");
    loadArticleAdmin();
  });

  // ================= Public player profile =================
  var pfScope={mode:"all",month:monthNow},pfCache={};
  function openPlayer(id){if(!id)return;state.viewPlayerId=id;pfScope={mode:"all",month:monthNow};showView("player");}
  document.addEventListener("click",e=>{
    const t=e.target.closest("[data-player]");
    if(t&&t.dataset.player){e.preventDefault();vtPhoto=t.querySelector("[data-av],.avatar,.av,.tm2-av,.tm2-mini,.pod-av,.lb-av")||null;openPlayer(t.dataset.player);}
  });
  // start fetching a profile as soon as a finger touches (or a mouse hovers) a player name
  const warmFrom=e=>{const t=e.target.closest&&e.target.closest("[data-player]");if(t&&t.dataset.player)warmProfile(t.dataset.player);};
  document.addEventListener("pointerdown",warmFrom,{passive:true});
  document.addEventListener("mouseover",warmFrom,{passive:true});
  $("pfBack").addEventListener("click",()=>showView(state.pfFrom||"leaderboard"));
  $("dbPublicProfile").addEventListener("click",()=>{if(state.player)openPlayer(state.player.id);});
  function pfStats(rows){
    const o={n:rows.length,w:0,d:0,l:0,gf:0,ga:0,cs:0};
    rows.forEach(r=>{o.gf+=r.gf;o.ga+=r.ga;if(r.ga===0)o.cs++;if(r.gf>r.ga)o.w++;else if(r.gf<r.ga)o.l++;else o.d++;});
    o.pts=o.w*3+o.d;o.rate=o.n?Math.round(o.w/o.n*100):0;return o;
  }
  const pfRes=r=>r.gf>r.ga?"w":r.gf<r.ga?"l":"d";
  function pfBadges(all){
    const asc=[...all].reverse();
    let bestW=0,bestU=0,w=0,u=0;
    asc.forEach(r=>{const x=pfRes(r);w=x==="w"?w+1:0;u=x!=="l"?u+1:0;bestW=Math.max(bestW,w);bestU=Math.max(bestU,u);});
    const byMonth={};all.forEach(r=>{const k=r.match_date.slice(0,7);byMonth[k]=(byMonth[k]||0)+1;});
    const maxMonth=Math.max(0,...Object.values(byMonth));
    const opps=new Set(all.map(r=>(r.opponent_id||r.opponent_name))).size;
    const st=pfStats(all);
    const defs=[
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-ball\x22/></svg>","Hat-trick hero","Score 3+ goals in a match",Math.max(0,...all.map(r=>r.gf)),3],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-boot\x22/></svg>","Goal machine","Score 5+ goals in a match",Math.max(0,...all.map(r=>r.gf)),5],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-glove\x22/></svg>","Brick wall","Keep 5 clean sheets",st.cs,5],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-flame\x22/></svg>","On fire","Win 5 matches in a row",bestW,5],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-shield\x22/></svg>","Unbeaten","Go 8 matches without a loss",bestU,8],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-people\x22/></svg>","Social player","Play 10 different opponents",opps,10],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-calendar\x22/></svg>","Busy month","Play 40 matches in a month",maxMonth,40],
      ["<svg class=\x22ic\x22 viewBox=\x220 0 24 24\x22 aria-hidden=\x22true\x22><use href=\x22#i-hundred\x22/></svg>","Century club","Play 100 matches",st.n,100]
    ];
    return {defs,bestW,bestU};
  }
  // ---- Share card (profile) ----
  function rrect(c,x,y,w,h,r){c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();}
  function loadImg(u){return new Promise(res=>{const i=new Image();i.crossOrigin="anonymous";i.onload=()=>res(i);i.onerror=()=>res(null);setTimeout(()=>res(null),6000);i.src=u;});}
  function drawShareCard(P,img){
    const W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    const disp="'Bricolage Grotesque',Inter,system-ui,sans-serif",body="Inter,system-ui,sans-serif";
    c.fillStyle="#060d1d";c.fillRect(0,0,W,H);
    let g=c.createLinearGradient(0,0,W*.6,H*.5);g.addColorStop(0,"#4a82ff");g.addColorStop(.55,"#1636a6");g.addColorStop(1,"#0a1c63");
    c.fillStyle=g;c.beginPath();c.moveTo(0,0);c.lineTo(W*.62,0);c.lineTo(W*.36,H*.62);c.lineTo(0,H*.62);c.closePath();c.fill();
    g=c.createLinearGradient(W,0,W*.5,H*.6);g.addColorStop(0,"#ffd983");g.addColorStop(.55,"#e29a14");g.addColorStop(1,"#7d5206");
    c.globalAlpha=.9;c.fillStyle=g;c.beginPath();c.moveTo(W*.68,0);c.lineTo(W,0);c.lineTo(W,H*.62);c.lineTo(W*.42,H*.62);c.closePath();c.fill();c.globalAlpha=1;
    c.save();c.shadowColor="#ffd27a";c.shadowBlur=30;c.fillStyle="#fff";c.beginPath();c.moveTo(W*.645,0);c.lineTo(W*.67,0);c.lineTo(W*.405,H*.62);c.lineTo(W*.38,H*.62);c.closePath();c.fill();c.restore();
    g=c.createLinearGradient(0,H*.5,0,H);g.addColorStop(0,"rgba(6,13,29,0)");g.addColorStop(.35,"#060d1d");c.fillStyle=g;c.fillRect(0,H*.4,W,H*.6);
    const sur=String(P.name).split(/\s+/).slice(-1)[0].toUpperCase();
    c.font="800 300px "+disp;c.textAlign="center";c.lineWidth=3;c.strokeStyle="rgba(255,255,255,.14)";c.strokeText(sur,W/2,520);
    // portrait
    const ax=W/2-190,ay=150,as=380;
    c.save();c.shadowColor="rgba(0,0,0,.6)";c.shadowBlur=50;c.shadowOffsetY=20;rrect(c,ax,ay,as,as,90);c.fillStyle="#10244a";c.fill();c.restore();
    c.save();rrect(c,ax,ay,as,as,90);c.clip();
    if(img){const r=Math.max(as/img.width,as/img.height),w=img.width*r,h=img.height*r;c.drawImage(img,ax+(as-w)/2,ay+(as-h)/2,w,h);}
    else{c.fillStyle="#1d3a78";c.fillRect(ax,ay,as,as);c.fillStyle="#fff";c.font="800 170px "+disp;c.textBaseline="middle";c.fillText(initials(P.name),W/2,ay+as/2+8);c.textBaseline="alphabetic";}
    c.restore();
    c.lineWidth=8;c.strokeStyle="rgba(255,255,255,.85)";rrect(c,ax,ay,as,as,90);c.stroke();
    if(P.rank){const tx=ax+as-30,ty=ay+as-10;c.fillStyle="#f6b73c";rrect(c,tx-70,ty-34,150,68,34);c.fill();c.lineWidth=7;c.strokeStyle="#060d1d";c.stroke();c.fillStyle="#091226";c.font="800 38px "+disp;c.textBaseline="middle";c.fillText("#"+P.rank,tx+5,ty+3);c.textBaseline="alphabetic";}
    // name
    let fs=96;c.font="800 "+fs+"px "+disp;while(c.measureText(P.name).width>W-120&&fs>46){fs-=4;c.font="800 "+fs+"px "+disp;}
    c.fillStyle="#fff";c.shadowColor="rgba(0,0,0,.6)";c.shadowBlur=24;c.fillText(P.name,W/2,640);c.shadowBlur=0;
    c.fillStyle="#c4cfe6";c.font="600 34px "+body;c.fillText(P.line,W/2,694);
    // form
    const fm=P.form.slice(0,6),fx=W/2-(fm.length*62)/2+31;
    fm.forEach((r,i)=>{c.fillStyle=r==="w"?"#13a46b":r==="l"?"#d6475a":"#b7861b";rrect(c,fx+i*62-26,730,52,52,14);c.fill();c.fillStyle="#fff";c.font="800 26px "+disp;c.textBaseline="middle";c.fillText(r.toUpperCase(),fx+i*62,757);c.textBaseline="alphabetic";});
    // ring
    const cx=W/2,cy=1000,R=130,lw=34;
    const arc=(a,b,col)=>{c.beginPath();c.arc(cx,cy,R,-Math.PI/2+a*2*Math.PI,-Math.PI/2+b*2*Math.PI);c.strokeStyle=col;c.lineWidth=lw;c.lineCap="butt";c.stroke();};
    const tot=P.n||1,w=P.w/tot,d=(P.w+P.d)/tot;
    c.beginPath();c.arc(cx,cy,R,0,7);c.strokeStyle="rgba(255,255,255,.12)";c.lineWidth=lw;c.stroke();
    if(P.n){arc(0,w,"#13a46b");arc(w,d,"#9aa6bb");arc(d,1,"#d6475a");}
    c.fillStyle="#fff";c.font="800 84px "+disp;c.textBaseline="middle";c.fillText(P.rate+"%",cx,cy-6);c.font="600 26px "+body;c.fillStyle="#9fb0d4";c.fillText("win rate",cx,cy+58);c.textBaseline="alphabetic";
    const stat=(x,y,val,lab)=>{c.fillStyle="#fff";c.font="800 62px "+disp;c.fillText(val,x,y);c.fillStyle="#9fb0d4";c.font="600 26px "+body;c.fillText(lab,x,y+38);};
    stat(190,970,String(P.n),"Matches");stat(190,1100,P.w+" · "+P.d+" · "+P.l,"W · D · L");
    stat(890,970,P.gf+" – "+P.ga,"Goals");stat(890,1100,String(P.cs),"Clean sheets");
    // footer
    c.fillStyle="#f6b73c";c.font="800 34px "+disp;c.fillText("Brahmanbaria Pes Club",W/2,1250);
    c.fillStyle="#7f90b4";c.font="500 24px "+body;c.fillText(location.host+location.pathname.replace(/index\.html$/,""),W/2,1290);
    return cv;
  }
  async function shareProfileCard(P){
    try{if(document.fonts&&document.fonts.load){await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("600 20px Inter");}}catch(e){}
    let img=null;
    if(P.avatar)img=await loadImg(P.avatar+(P.avatar.includes("?")?"&":"?")+"cors=1");
    let cv=drawShareCard(P,img),blob=await new Promise(r=>{try{cv.toBlob(r,"image/png");}catch(e){r(null);}});
    if(!blob&&img){cv=drawShareCard(P,null);blob=await new Promise(r=>cv.toBlob(r,"image/png"));}
    if(!blob){toast("Could not make the card.");return;}
    const file=new File([blob],"bpc-"+String(P.name).toLowerCase().replace(/[^a-z0-9]+/g,"-")+".png",{type:"image/png"});
    const url=URL.createObjectURL(blob),can=!!(navigator.canShare&&navigator.canShare({files:[file]}));
    const old=document.getElementById("shareModal");if(old)old.remove();
    const m=document.createElement("div");m.id="shareModal";m.className="sh-modal";m.setAttribute("role","dialog");m.setAttribute("aria-label","Share card");
    m.innerHTML='<div class="sh-box"><img src="'+url+'" alt="Share card for '+esc(P.name)+'"><div class="sh-act"><a class="primary" href="'+url+'" download="'+esc(file.name)+'" id="shDl">Download image</a>'+(can?'<button type="button" class="secondary" id="shShare">Share</button>':'')+'<button type="button" class="ghost" id="shClose">Close</button></div></div>';
    document.body.appendChild(m);
    const close=()=>{m.remove();URL.revokeObjectURL(url);document.removeEventListener("keydown",esc_);};
    const esc_=e=>{if(e.key==="Escape")close();};
    document.addEventListener("keydown",esc_);
    m.addEventListener("click",e=>{if(e.target===m)close();});
    m.querySelector("#shClose").addEventListener("click",close);
    m.querySelector("#shDl").addEventListener("click",()=>toast("Card saved."));
    const sb=m.querySelector("#shShare");if(sb)sb.addEventListener("click",async()=>{try{await navigator.share({files:[file],title:P.name+" · BPC"});}catch(e){}});
    m.querySelector("#shDl").focus();
  }
  // short-lived cache so opening (or re-opening) a profile doesn't refetch everything
  const rpcCache=new Map();
  function cached(key,ttl,fn){const hit=rpcCache.get(key);if(hit&&Date.now()-hit.at<ttl)return hit.p;const p=Promise.resolve().then(fn).then(r=>{if(r&&r.error)rpcCache.delete(key);return r;},e=>{rpcCache.delete(key);throw e;});rpcCache.set(key,{at:Date.now(),p});return p;}
  function warmProfile(id){if(!client||!id)return;cached("pm:"+id,60000,()=>client.rpc("get_player_matches",{p_player:id}));cached("pd:"+id,300000,()=>client.from("active_player_directory").select("id,display_name").eq("id",id).maybeSingle());}
  async function renderPlayerPage(){
    const box=$("playerPage"),id=state.viewPlayerId;
    if(!client||!id){box.innerHTML="";return;}
    box.innerHTML=skel("profile");
    const lbMonth=monthDate(pfScope.mode==="month"?pfScope.month:monthNow);
    warmProfile(id);
    const [mres,dir,lb,,hmap]=await Promise.all([cached("pm:"+id,60000,()=>client.rpc("get_player_matches",{p_player:id})),cached("pd:"+id,300000,()=>client.from("active_player_directory").select("id,display_name").eq("id",id).maybeSingle()),cached("lb:"+monthNow,60000,()=>client.rpc("get_leaderboard",{p_month:monthDate(monthNow)})),ensureAvatars(),houseMap().catch(()=>null)]);
    if(state.viewPlayerId!==id)return; // visitor already moved on to another profile
    const me=dir.data;
    if(!me||mres.error){box.innerHTML='<div class="h2h-empty"><b>Player not found.</b><span>This profile is not available.</span></div>';document.title="Player not found · "+SITE_TITLE;return;}
    document.title=me.display_name+" · "+SITE_TITLE;
    const all=(mres.data||[]).map(r=>({...r,gf:Number(r.gf),ga:Number(r.ga)}));
    const rows=pfScope.mode==="month"?all.filter(r=>r.match_date.slice(0,7)===pfScope.month):all;
    const st=pfStats(rows);
    const lbRow=(lb.data||[]).find(r=>r.player_id===id);
    const monthLabel=d=>new Date(d+"-01T12:00:00").toLocaleDateString(undefined,{month:"short",year:"numeric"});
    // form + streak (always all-time)
    const form=all.slice(0,10),f0=form.map(pfRes);
    let streak=0,kind=f0[0];for(const x of f0){if(x===kind)streak++;else break;}
    let unb=0;for(const x of f0){if(x!=="l")unb++;else break;}
    const streakTxt=!all.length?"":kind==="w"&&streak>=2?"On a "+streak+"-match winning run":unb>=3?"Unbeaten in "+unb+" matches":kind==="l"&&streak>=2?"Lost the last "+streak:"";
    // rivalries within scope
    const opp={};
    rows.forEach(r=>{const k=r.opponent_id||("n:"+r.opponent_name);(opp[k]=opp[k]||{id:r.opponent_id,name:r.opponent_name,rows:[]}).rows.push(r);});
    const oppList=Object.values(opp).map(o=>({...o,s:pfStats(o.rows)}));
    const most=[...oppList].sort((a,b)=>b.s.n-a.s.n||a.name.localeCompare(b.name))[0];
    const eligible=oppList.filter(o=>o.s.n>=3);
    const nemesis=[...eligible].filter(o=>o.s.rate<50).sort((a,b)=>a.s.rate-b.s.rate||b.s.n-a.s.n)[0];
    const victim=[...eligible].filter(o=>o.s.rate>50).sort((a,b)=>b.s.rate-a.s.rate||b.s.n-a.s.n)[0];
    const rivalCard=(label,o,note)=>o?'<div class="pf-riv'+(o.id?' link-player':'')+'"'+(o.id?' data-player="'+esc(o.id)+'"':'')+'>'+avBig(o.name,o.id,"pf-mini")+'<div><small>'+label+'</small><b>'+esc(o.name)+'</b><span>'+o.s.w+'W '+o.s.d+'D '+o.s.l+'L · '+o.s.n+' played</span></div></div>':'<div class="pf-riv is-empty"><div><small>'+label+'</small><span>'+note+'</span></div></div>';
    // highlights
    const bigWin=[...rows].filter(r=>r.gf>r.ga).sort((a,b)=>(b.gf-b.ga)-(a.gf-a.ga)||b.gf-a.gf)[0];
    const topScore=[...rows].sort((a,b)=>(b.gf+b.ga)-(a.gf+a.ga))[0];
    const hl=(label,r,txt)=>r?'<div class="pf-hl"><small>'+label+'</small><b>'+txt+'</b><span>vs '+esc(r.opponent_name)+' · '+prettyDate(r.match_date)+'</span></div>':'<div class="pf-hl"><small>'+label+'</small><span>Nothing yet</span></div>';
    // monthly points (last 12 months, all-time data)
    const months=[];const base=new Date();base.setDate(1);
    for(let i=11;i>=0;i--){const d=new Date(base.getFullYear(),base.getMonth()-i,1);months.push(d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"));}
    const pts=months.map(k=>{const s=pfStats(all.filter(r=>r.match_date.slice(0,7)===k));return {k,p:s.pts,n:s.n};});
    const maxP=Math.max(1,...pts.map(x=>x.p));
    const bestM=[...pts].sort((a,b)=>b.p-a.p)[0];
    const chart='<div class="pf-bars" role="img" aria-label="Points per month">'+pts.map(x=>'<div class="pf-bar'+(x.k===(bestM&&bestM.p?bestM.k:"")?' is-best':'')+'" title="'+monthLabel(x.k)+': '+x.p+' pts"><i style="height:'+Math.max(x.p?6:2,Math.round(x.p/maxP*100))+'%"></i><span>'+monthLabel(x.k).slice(0,3)+'</span></div>').join("")+'</div>';
    const bd=pfBadges(all);
    if(state.player&&id===state.player.id)setTimeout(()=>badgeCelebrate(all),700);
    const badges=bd.defs.map(d=>{const ok=d[3]>=d[4];return '<div class="pf-badge'+(ok?' is-on':'')+'" title="'+esc(d[2])+'"><span class="g">'+d[0]+'</span><b>'+d[1]+'</b><small>'+(ok?"Earned":Math.min(d[3],d[4])+" / "+d[4])+'</small>'+(ok?'':'<span class="pf-bp"><i style="width:'+Math.round(Math.min(d[3],d[4])/d[4]*100)+'%"></i></span>')+'</div>';}).join("");
    const earned=bd.defs.filter(d=>d[3]>=d[4]).length;
    const recent=all.slice(0,8).map(r=>'<div class="pf-m r-'+pfRes(r)+'"><span class="d">'+prettyDate(r.match_date)+'</span><span class="o'+(r.opponent_id?' link-player':'')+'"'+(r.opponent_id?' data-player="'+esc(r.opponent_id)+'"':'')+'>'+esc(r.opponent_name)+'</span><span class="s">'+r.gf+' – '+r.ga+'</span></div>').join("")||'<div class="pf-none">No counted matches yet.</div>';
    const signed=!!state.session&&state.player&&state.player.id!==id;
    const storyBits=[];
    if(lbRow)storyBits.push("Ranked #"+lbRow.rank+" this month with "+lbRow.points+" points");
    if(streakTxt)storyBits.push(streakTxt);
    if(most&&most.s.n>1)storyBits.push("Plays "+most.name+" most");
    const storyLine=storyBits.length?storyBits.join(". ")+".":(all.length?"Not ranked this month.":"No counted matches yet.");
    const ringW=st.n?Math.round(st.w/st.n*100):0,ringD=st.n?Math.round((st.w+st.d)/st.n*100):0;
    box.innerHTML=
      '<div class="pf-head pf-hero2"><div class="pf-fx" aria-hidden="true"><i class="a"></i><i class="b"></i><span class="pf-ghost">'+esc(String(me.display_name).split(/\s+/).slice(-1)[0])+'</span></div>'+
        '<div class="pf-portrait">'+avBig(me.display_name,me.id,"pf-av")+(lbRow?'<span class="pf-rankchip">#'+lbRow.rank+'</span>':'')+'</div>'+
        '<div class="pf-id"><h2>'+esc(me.display_name)+'</h2>'+hsChip(hmap,id)+'<p class="pf-story">'+esc(storyLine)+'</p>'+
        '<div class="pf-formrow">'+(form.slice(0,6).map(r=>'<i class="fm '+pfRes(r)+'">'+pfRes(r).toUpperCase()+'</i>').join("")||'<em>No matches yet</em>')+'</div>'+
        '<div class="pf-actions"><button type="button" class="pf-btn" id="pfCompare">Compare'+(signed?' with me':'')+'</button><button type="button" class="pf-btn" id="pfShare">Share card</button></div></div>'+
        '<div class="pf-ring" style="--w:'+ringW+';--d:'+ringD+'" role="img" aria-label="Win rate '+st.rate+' percent"><b>'+st.rate+'<small>%</small></b><span>win rate</span></div></div>'+
      '<div class="pf-scope"><button type="button" class="'+(pfScope.mode==="all"?'on':'')+'" data-pfs="all">All time</button><button type="button" class="'+(pfScope.mode==="month"?'on':'')+'" data-pfs="month">Month</button>'+(pfScope.mode==="month"?'<input type="month" id="pfMonth" value="'+esc(pfScope.month)+'">':'')+'</div>'+
      '<div class="pf-tiles">'+
        [["Matches",st.n],["Win rate",st.rate+"%"],["W · D · L",st.w+" · "+st.d+" · "+st.l],["Goals",st.gf+" – "+st.ga],["Clean sheets",st.cs],["Points",st.pts]].map(t=>'<div class="pf-tile"><b>'+t[1]+'</b><span>'+t[0]+'</span></div>').join("")+'</div>'+
      '<div class="pf-alltime" id="pfAllTime" hidden></div>'+
      '<div class="pf-grid">'+
        '<section class="pf-card"><h3>Recent form</h3><div class="pf-form">'+(form.map(r=>'<i class="fm '+pfRes(r)+'">'+pfRes(r).toUpperCase()+'</i>').join("")||'<em>No matches yet</em>')+'</div>'+
          '<h3>Points by month</h3>'+chart+(bestM&&bestM.p?'<p class="pf-note">Best month: '+monthLabel(bestM.k)+' with '+bestM.p+' points.</p>':'')+'</section>'+
        '<section class="pf-card"><h3>Rivalries</h3><div class="pf-rivs">'+rivalCard("Most played",most,"No matches yet")+rivalCard("Nemesis",nemesis,"Needs 3+ meetings")+rivalCard("Favourite opponent",victim,"Needs 3+ meetings")+'</div>'+
          '<h3>Highlights</h3><div class="pf-hls">'+hl("Biggest win",bigWin,bigWin?bigWin.gf+" – "+bigWin.ga:"")+hl("Highest scoring",topScore,topScore?topScore.gf+" – "+topScore.ga:"")+'</div></section>'+
      '</div>'+
      (all.length>1?'<section class="pf-card pf-wide"><h3>Goals timeline <small>last '+Math.min(all.length,16)+' matches, oldest to newest</small></h3><div class="pf-tl">'+[...all.slice(0,16)].reverse().map(r=>'<div class="pf-tlc" title="'+esc(prettyDate(r.match_date))+' vs '+esc(r.opponent_name)+': '+r.gf+'–'+r.ga+'"><i class="up" style="height:'+Math.min(r.gf,10)*8+'px"></i><i class="dn" style="height:'+Math.min(r.ga,10)*8+'px"></i></div>').join("")+'</div><p class="pf-note">Green above the line is goals scored, red below is goals conceded.</p></section>':'')+
      playerCardHtml(me,lbRow,all,hmap,id)+
      '<section class="pf-card pf-wide"><h3>Badges <small>'+earned+' of '+bd.defs.length+' earned</small></h3><div class="pf-badges">'+badges+'</div></section>'+
      '<section class="pf-card pf-wide"><h3>Latest matches</h3><div class="pf-ms">'+recent+'</div></section>'+
      '';
    bindPlayerCard(box);
    // all-time record across everything: league, extra friendlies and tournament games
    cached("at:"+id,60000,()=>client.rpc("get_player_alltime",{p_player:id})).then(r=>{
      const x=r&&r.data&&r.data[0],el=$("pfAllTime");if(!x||!el||state.viewPlayerId!==id||!x.played)return;
      const extra=[x.extra?x.extra+" extra friendl"+(x.extra===1?"y":"ies"):"",x.tournament?x.tournament+" tournament game"+(x.tournament===1?"":"s"):"",x.academy?x.academy+" Main v Academy game"+(x.academy===1?"":"s"):""].filter(Boolean).join(", ").replace(/, ([^,]*)$/," and $1");
      el.innerHTML='<b>All-time v everyone</b><span>'+x.played+' played · '+x.wins+'W '+x.draws+'D '+x.losses+'L · goals '+x.goals_for+'–'+x.goals_against+'</span>'+(extra?'<small>Includes '+extra+' that don’t count for the leaderboard.</small>':'');
      el.hidden=false;
    }).catch(()=>{});
    box.querySelectorAll("[data-pfs]").forEach(b=>b.addEventListener("click",()=>{pfScope.mode=b.dataset.pfs;renderPlayerPage();}));
    const pm=$("pfMonth");if(pm)pm.addEventListener("change",()=>{pfScope.month=pm.value||monthNow;renderPlayerPage();});
    $("pfShare").addEventListener("click",async e=>{
      const b=e.currentTarget;b.disabled=true;const t=b.textContent;b.textContent="Making card…";
      try{await shareProfileCard({name:me.display_name,rank:lbRow?lbRow.rank:null,line:storyLine.split(". ")[0].replace(/\.$/,""),form:form.slice(0,6).map(pfRes),n:st.n,w:st.w,d:st.d,l:st.l,gf:st.gf,ga:st.ga,cs:st.cs,rate:st.rate,avatar:avUrl({id:id,name:me.display_name})});}
      finally{b.disabled=false;b.textContent=t;}
    });
    $("pfCompare").addEventListener("click",async()=>{
      showView("h2h");await loadH2hPage();
      const mine=state.player&&state.player.active?state.player.id:"";
      if(mine&&mine!==id){$("h2hA").value=mine;$("h2hB").value=id;}else{$("h2hA").value=id;$("h2hB").value="";}
      renderH2h();
    });
  }
  setTimeout(loadHomeStories,0);
  setTimeout(loadHomeAuction,0);
  setTimeout(loadHomeTicker,0);
  setTimeout(loadHomeHouses,0);
  setTimeout(loadHomeTeam,0);
  function legendCard(kind,scope,rows,monthLabel){
    const isG=kind==="goals";
    const key=isG?"goals_for":"clean_sheets";
    const list=[...(rows||[])].filter(r=>Number(r[key])>0).sort((x,y)=>Number(y[key])-Number(x[key])||Number(x.matches_played)-Number(y.matches_played)||String(x.player_name).localeCompare(y.player_name));
    const title=(isG?"Top scorer":"Top clean sheets")+' · '+(scope==="all"?"All time":monthLabel);
    if(!list.length)return '<article class="lg-card"><p class="lg-title">'+esc(title)+'</p><div class="lg-empty">No counted matches yet.</div></article>';
    const w=list[0];
    const sub=isG?(Number(w.matches_played)?(Number(w.goals_for)/Number(w.matches_played)).toFixed(2):"0.00")+' goals per match · '+w.matches_played+' matches'
                 :'in '+w.matches_played+' matches · '+Math.round(Number(w.clean_sheets)/Math.max(1,Number(w.matches_played))*100)+'% kept clean';
    const rest=list.slice(1,5).map((r,i)=>'<li class="link-player" data-player="'+esc(r.player_id)+'">'+avBig(r.player_name,r.player_id,"lg-mini")+'<span class="lg-rn">'+esc(r.player_name)+'</span><b>'+r[key]+'</b><em>'+(i+2)+'</em></li>').join("");
    return '<article class="lg-card"><p class="lg-title">'+esc(title)+'</p>'+
      '<div class="lg-top link-player" data-player="'+esc(w.player_id)+'"><div class="lg-crown">'+avBig(w.player_name,w.player_id,"lg-av")+'<span class="lg-badge">'+(isG?'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-ball"/></svg>':'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-glove"/></svg>')+'</span></div>'+
      '<div class="lg-who"><b class="lg-name">'+esc(w.player_name)+'</b><span class="lg-num">'+w[key]+'<small>'+(isG?" goals":" clean sheets")+'</small></span><span class="lg-sub">'+esc(sub)+'</span></div></div>'+
      (rest?'<ol class="lg-rest">'+rest+'</ol>':'')+'</article>';
  }
  async function loadLegends(){
    const grid=$("legendsGrid");if(!grid||!client)return;
    const mv=$("legendsMonth").value||monthNow;
    const label=new Date(mv+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
    grid.innerHTML='<div class="lg-empty">Loading…</div>';
    const [all,mon]=await Promise.all([client.rpc("get_top_performers",{p_month:null}),client.rpc("get_top_performers",{p_month:monthDate(mv)}),ensureAvatars()]);
    if(all.error||mon.error){grid.innerHTML='<div class="lg-empty">Could not load the stats.</div>';return;}
    const any=d=>(d||[]).some(r=>Number(r.goals_for)>0||Number(r.clean_sheets)>0);
    if(!any(all.data)&&!any(mon.data)){grid.innerHTML='<div class="tn-empty lg-none"><b>No stars yet.</b><br>Top scorers and clean-sheet leaders appear here once matches are approved.</div>';return;}
    grid.innerHTML=legendCard("goals","all",all.data,label)+legendCard("goals","month",mon.data,label)+legendCard("cs","all",all.data,label)+legendCard("cs","month",mon.data,label);
  }
  // ---- Home: scoreboard ticker + table podium ----


  // ---- Home hero scoreboard ----
  const hb={parts:{},i:0,timer:null};
  function heroBoardRender(){
    const main=$("hbMain");if(!main)return;
    const all=[].concat(hb.parts.you||[],hb.parts.week||[]);
    if(!all.length)return;
    hb.i=hb.i%all.length;const sl=all[hb.i];
    $("hbLabel").textContent=sl.label;
    main.innerHTML=sl.score!=null?'<span class="hb-n">'+esc(sl.a)+'</span><b class="hb-s">'+esc(sl.score)+'</b><span class="hb-n r">'+esc(sl.b)+'</span>':'<b class="hb-s wide">'+esc(sl.big())+'</b>';
    $("hbFoot").textContent=sl.foot||"";
    $("hbDots").innerHTML=all.length>1?all.map((_,k)=>'<i class="'+(k===hb.i?'on':'')+'"></i>').join(""):"";
    main.classList.remove("flip");void main.offsetWidth;main.classList.add("flip");
  }
  function heroBoard(key,slides){
    hb.parts[key]=slides;hb.i=0;heroBoardRender();
    clearInterval(hb.timer);
    const still=window.matchMedia&&window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    if(!still)hb.timer=setInterval(()=>{const hv=$("view-home");if(!hv||hv.classList.contains("hidden")||document.hidden)return;hb.i++;heroBoardRender();},4500);
  }
  // ---- Home: Matchday board ----
  async function loadHomeMatchday(){
    const box=$("homeMatchday");if(!box||!client)return;
    const signed=!!state.session;
    box.classList.remove("hidden");
    const who=signed?(((state.player&&state.player.display_name)||(state.profile&&state.profile.display_name)||"")+"").split(/\s+/)[0]:"";
    box.innerHTML='<div class="md-in"><div class="md-col md-you"><h2>'+(signed?'Your matchday':'Join the club')+'</h2><div id="mdYou" class="md-body"><span class="md-dim">Loading…</span></div></div>'
      +'<div class="md-col"><h2>Live tournaments</h2><div id="mdLive" class="md-body"><span class="md-dim">Loading…</span></div></div>'
      +'<div class="md-col"><h2>This week</h2><div id="mdWeek" class="md-body"><span class="md-dim">Loading…</span></div></div></div>';
    const you=$("mdYou"),live=$("mdLive"),week=$("mdWeek");
    // you
    (async()=>{
      try{
        if(!signed){heroBoard("you",[]);you.innerHTML='<p>Sign in to see your fixtures, deadlines and what needs your score.</p><div class="md-act"><button type="button" class="primary" data-md-go="account">Sign in</button><button type="button" class="ghost" data-md-go="leaderboard">See the table</button></div>';return;}
        const {data}=await client.rpc("tournament_my_matches");
        const todo=(data||[]).filter(r=>!["approved","completed","bye"].includes(r.status)&&["scheduled","rejected"].includes(r.status)).sort((a,b)=>(a.deadline_at?new Date(a.deadline_at):Infinity)-(b.deadline_at?new Date(b.deadline_at):Infinity)).slice(0,6);
        heroBoard("you",todo.filter(r=>r.deadline_at).slice(0,1).map(r=>({label:"Your next deadline",big:()=>timeLeft(r.deadline_at)||"Past deadline",foot:r.my_name+" v "+(r.opponent_name||"TBD")+" · "+r.tournament_name})));
        // which side of each fixture I'm on, so the score is saved the right way round
        const side={};
        if(todo.length){const q=await client.from("tournament_matches").select("id,participant_a_id").in("id",todo.map(r=>r.match_id));(q.data||[]).forEach(m=>{const r=todo.find(x=>x.match_id===m.id);if(r)side[m.id]=m.participant_a_id===r.my_participant_id;});}
        const rows=todo.map(r=>{
          const left=r.deadline_at?timeLeft(r.deadline_at):null;const when=!r.deadline_at?"No deadline":left?"Due in "+left:"Past deadline";
          const where=esc(r.tournament_name)+(r.group_name?' · Group '+esc(r.group_name):'')+(r.stage_type==="group"?' · Matchday '+r.round_number:'')+' · '+esc(when);
          const rej=r.status==="rejected"?'<small class="md-rej">Score rejected, send it again</small>':'';
          if(!r.can_submit||!(r.match_id in side))return '<button type="button" class="md-fix'+(r.deadline_at&&!left?' late':'')+'" data-md-tour="'+esc(r.tournament_id)+'"><span><b>'+esc(r.my_name)+'</b> v <b>'+esc(r.opponent_name||"TBD")+'</b></span><small>'+where+'</small>'+rej+'</button>';
          return '<form class="md-fix md-sub'+(r.deadline_at&&!left?' late':'')+'" data-md-score="'+esc(r.match_id)+'" data-mine-a="'+(side[r.match_id]?1:0)+'" data-me="'+esc(r.my_name)+'" data-opp="'+esc(r.opponent_name||"Opponent")+'" novalidate>'
            +'<div class="md-sub-row"><b class="md-me">'+esc(r.my_name)+'</b><input inputmode="numeric" pattern="[0-9]*" maxlength="2" aria-label="Your goals" class="md-in-s"><span class="md-dash">–</span><input inputmode="numeric" pattern="[0-9]*" maxlength="2" aria-label="'+esc(r.opponent_name||"Opponent")+' goals" class="md-in-s"><b class="md-opp">'+esc(r.opponent_name||"TBD")+'</b></div>'
            +'<div class="md-sub-foot"><small><a href="#" data-md-open="'+esc(r.tournament_id)+'">'+where+'</a></small><button type="submit" class="primary md-send">Submit</button></div>'+rej+'</form>';
        }).join("");
        let acRows="";
        try{const ar=await client.rpc("academy_my_games");(ar.data||[]).forEach(g=>{const left=g.deadline?timeLeft(g.deadline):null;
          acRows+='<form class="md-fix md-sub" data-md-ac="'+esc(g.id)+'" data-side="'+g.side+'" data-me="'+esc(g.me)+'" data-opp="'+esc(g.opp)+'" novalidate><div class="md-sub-row"><b class="md-me">'+esc(g.me)+(g.host===g.side?' 🔑':'')+'</b><input inputmode="numeric" maxlength="2" aria-label="Your goals" class="md-in-s"><span class="md-dash">–</span><input inputmode="numeric" maxlength="2" aria-label="'+esc(g.opp)+' goals" class="md-in-s"><b class="md-opp">'+esc(g.opp)+(g.host!==g.side?' 🔑':'')+'</b></div><div class="md-sub-foot"><small><a href="#" data-academy-open>Main v Academy · Game '+g.slot+' · '+(left?'Due in '+esc(left):'Past deadline')+'</a></small><button type="submit" class="primary md-send">Submit</button></div></form>';});}catch(e){}
        you.innerHTML='<p class="md-hi">Hi'+(who?' '+esc(who):'')+'.</p>'+((rows+acRows)||'<p>No tournament fixtures waiting on you.</p>')+'<div class="md-act"><button type="button" class="ghost" data-md-go="profile">My profile</button></div>';
        you.querySelectorAll("[data-md-open]").forEach(a=>a.addEventListener("click",ev=>{ev.preventDefault();ev.stopPropagation();showView("tournaments");setTimeout(()=>openTournament(a.dataset.mdOpen),80);}));
        you.querySelectorAll("form[data-md-ac]").forEach(f=>f.addEventListener("submit",async ev=>{
          ev.preventDefault();const ins=f.querySelectorAll(".md-in-s"),mine=ins[0].value.trim(),theirs=ins[1].value.trim();
          if(!/^\d{1,2}$/.test(mine)||!/^\d{1,2}$/.test(theirs)){toast("Enter a whole-number score in both boxes.");return;}
          if(!confirm("Submit "+f.dataset.me+" "+mine+" – "+theirs+" "+f.dataset.opp+"?"))return;
          const btn=f.querySelector(".md-send");btn.disabled=true;
          const m=f.dataset.side==="main";const {error}=await client.rpc("academy_submit_score",{p_game:f.dataset.mdAc,p_main:Number(m?mine:theirs),p_academy:Number(m?theirs:mine)});
          if(error){btn.disabled=false;toast(error.message);return;}
          toast("Score sent. It's waiting for admin approval.");f.classList.add("md-gone");setTimeout(()=>f.remove(),350);
        }));
        you.querySelectorAll("form[data-md-score]").forEach(f=>f.addEventListener("submit",async ev=>{
          ev.preventDefault();
          const ins=f.querySelectorAll(".md-in-s"),mine=ins[0].value.trim(),theirs=ins[1].value.trim();
          if(!/^\d{1,2}$/.test(mine)||!/^\d{1,2}$/.test(theirs)){toast("Enter a whole-number score in both boxes.");return;}
          if(!confirm("Submit "+f.dataset.me+" "+mine+" – "+theirs+" "+f.dataset.opp+"?"))return;
          const btn=f.querySelector(".md-send");btn.disabled=true;btn.textContent="Sending…";
          const aIsMe=f.dataset.mineA==="1";
          const {error}=await client.rpc("tournament_submit_result",{p_match_id:f.dataset.mdScore,p_score_a:Number(aIsMe?mine:theirs),p_score_b:Number(aIsMe?theirs:mine),p_note:null});
          if(error){btn.disabled=false;btn.textContent="Submit";toast(error.message);loadHomeMatchday();return;}
          toast("Score sent. It's waiting for admin approval.");
          f.classList.add("md-gone");setTimeout(()=>{f.remove();if(!you.querySelector(".md-fix"))you.querySelector(".md-hi").insertAdjacentHTML("afterend",'<p>No tournament fixtures waiting on you.</p>');},350);
        }));
      }catch(e){you.innerHTML='<p class="md-dim">Fixtures are unavailable right now.</p>';}
    })();
    // live tournaments
    (async()=>{
      try{
        const {data,error}=await client.from("tournament_tournaments").select("id,name,status,format,competition_type,rules_json,hidden_at").in("status",["in_progress","registration_open"]).order("created_at",{ascending:false}).limit(4);
        if(error)throw error;
        const rows=(data||[]).filter(t=>!t.hidden_at);
        live.innerHTML=rows.length?rows.map(t=>{const trio=t.rules_json&&Number(t.rules_json.team_size)>1;return '<button type="button" class="md-t" data-md-tour="'+esc(t.id)+'"><span class="md-chip '+(t.status==="in_progress"?'on':'')+'">'+(t.status==="in_progress"?'Live':'Sign-ups open')+'</span><b>'+esc(t.name)+'</b><small>'+(trio?'3v3 teams · ':'')+esc(TN_FORMAT[t.format]||t.format)+'</small></button>';}).join(""):'<p class="md-dim">No tournament is running right now.</p>';
      }catch(e){live.innerHTML='<p class="md-dim">Tournaments are unavailable right now.</p>';}
    })();
    // week
    (async()=>{
      try{
        const {data}=await client.rpc("get_week_matches",{p_start:ymd(addDays(new Date(bdToday()+"T12:00:00"),-6)),p_end:bdToday()});
        const rows=(data||[]).filter(m=>m.a_name&&m.b_name);
        const today=rows.filter(m=>String(m.match_date||"").slice(0,10)===bdToday()).length;
        heroBoard("week",rows.slice(0,4).map(m=>({label:"Latest result",a:m.a_name,b:m.b_name,score:m.a_goals+"–"+m.b_goals,foot:m.match_date?new Date(String(m.match_date).slice(0,10)+"T12:00:00").toLocaleDateString([], {weekday:"short",day:"numeric",month:"short"}):""})));
        week.innerHTML='<div class="md-num"><b>'+rows.length+'</b><span>results in 7 days'+(today?' · '+today+' today':'')+'</span></div>'+rows.slice(0,3).map(m=>'<div class="md-res"><span>'+esc(m.a_name)+'</span><b>'+m.a_goals+' – '+m.b_goals+'</b><span>'+esc(m.b_name)+'</span></div>').join("")+(rows.length?'':'<p class="md-dim">No results yet this week.</p>');
      }catch(e){week.innerHTML='<p class="md-dim">Results are unavailable right now.</p>';}
    })();
    box.onclick=e=>{
      const g=e.target.closest("[data-md-go]"),t=e.target.closest("[data-md-tour]");
      if(g){showView(g.dataset.mdGo);return;}
      if(t){showView("tournaments");setTimeout(()=>openTournament(t.dataset.mdTour),80);}
    };
  }
  setTimeout(loadHomeMatchday,0);
  let tkTimer=null,tkSeen=null;
  async function loadHomeTicker(){
    const box=$("homeTicker");if(!box||!client)return;
    if(!tkTimer)tkTimer=setInterval(()=>{if(document.body.dataset.view==="home"&&!document.hidden)loadHomeTicker();},120e3);
    try{
      const {data}=await client.rpc("get_week_matches",{p_start:ymd(addDays(new Date(bdToday()+"T12:00:00"),-14)),p_end:bdToday()});
      const all=(data||[]).filter(m=>m.a_name&&m.b_name).sort((x,y)=>String(y.match_date).localeCompare(String(x.match_date)));
      if(!all.length){box.classList.add("hidden");return;}
      const rows=all.slice(0,14),first=n=>String(n).trim().split(/\s+/)[0];
      // facts: current win streaks, biggest win, most goals
      const res={},goals={};
      all.slice().reverse().forEach(m=>{
        [[m.a_id,m.a_name,m.a_goals,m.b_goals],[m.b_id,m.b_name,m.b_goals,m.a_goals]].forEach(([id,nm,f,a])=>{
          if(!id)return;const r=res[id]||(res[id]={nm,streak:0});r.streak=f>a?r.streak+1:0;goals[id]=(goals[id]||{nm,g:0});goals[id].g+=Number(f)||0;});
      });
      const facts=[];
      Object.values(res).filter(r=>r.streak>=3).sort((a,b)=>b.streak-a.streak).slice(0,3).forEach(r=>facts.push('<b class="w">'+esc(first(r.nm))+'</b> wins '+r.streak+' in a row'));
      const big=all.slice().sort((x,y)=>Math.abs(y.a_goals-y.b_goals)-Math.abs(x.a_goals-x.b_goals))[0];
      if(big&&Math.abs(big.a_goals-big.b_goals)>=4){const aw=big.a_goals>big.b_goals;facts.push('Biggest win: <b class="w">'+esc(first(aw?big.a_name:big.b_name))+'</b> '+Math.max(big.a_goals,big.b_goals)+'–'+Math.min(big.a_goals,big.b_goals)+' vs '+esc(first(aw?big.b_name:big.a_name)));}
      const tg=Object.values(goals).sort((a,b)=>b.g-a.g)[0];if(tg&&tg.g>=10)facts.push('Top scorer, last 2 weeks: <b class="w">'+esc(first(tg.nm))+'</b> '+tg.g+' goals');
      const fresh=tkSeen?new Set(rows.map(m=>m.match_id).filter(id=>!tkSeen.has(id))):new Set();
      tkSeen=new Set(rows.map(m=>m.match_id));
      const item=m=>{const aw=m.a_goals>m.b_goals,bw=m.b_goals>m.a_goals;return '<span class="tk-i'+(fresh.has(m.match_id)?' new':'')+'"><i class="tk-ft">'+(fresh.has(m.match_id)?'NEW':'FT')+'</i><b class="'+(aw?'w':'')+'">'+esc(m.a_name)+'</b><em>'+m.a_goals+' – '+m.b_goals+'</em><b class="'+(bw?'w':'')+'">'+esc(m.b_name)+'</b></span>';};
      const mix=[];rows.forEach((m,k)=>{mix.push(item(m));if(k%3===2&&facts.length)mix.push('<span class="tk-i tk-fact"><i class="tk-ft fact">STAT</i>'+facts[(k/3|0)%facts.length]+'</span>');});
      const html=mix.join('<span class="tk-sep" aria-hidden="true"></span>');
      const clock=new Date().toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit",timeZone:"Asia/Dhaka"});
      box.innerHTML='<span class="tk-tag"><i class="tk-live" aria-hidden="true"></i>Latest<small>'+clock+'</small></span><div class="tk-track"><div class="tk-move" style="--dur:'+Math.max(40,mix.length*6)+'s">'+html+'<span class="tk-sep" aria-hidden="true"></span>'+html+'</div></div>';
      box.classList.remove("hidden");
    }catch(e){console.warn(e);}
  }
  // ---- Collectible tiers, Team of the month pitch, match broadcast graphic ----
  function tierOf(rank,elig){
    const r=Number(rank)||0;
    const t=!r?{k:"none",n:"Unranked"}:r<=3?{k:"gold",n:"Gold"}:r<=10?{k:"silver",n:"Silver"}:{k:"bronze",n:"Bronze"};
    return Object.assign({foil:!!elig},t);
  }
  // ---- Home: Team of the Month (broadcast team sheet, 4-3-3) ----
  // Flat pitch coords (0..100) with attack at the top; projected into a perspective pitch.
  const TM_SLOTS=[[50,14],[20,20],[80,20],[28,43],[50,47],[72,43],[14,68],[37,72],[63,72],[86,68],[50,90]];
  const TM_POS=["FW","FW","FW","MF","MF","MF","DF","DF","DF","DF","GK"];
  function tmProj(x,y){const t=y/100,hw=318+182*t;return [500+(x-50)/50*hw,34+632*t,0.74+0.26*t];}
  function tmPitchSvg(){
    const P=(x,y)=>{const p=tmProj(x,y);return p[0].toFixed(1)+","+p[1].toFixed(1);};
    const poly=pts=>pts.map(q=>P(q[0],q[1])).join(" ");
    let st="";for(let k=0;k<10;k++){if(k%2)continue;st+='<polygon points="'+poly([[0,k*10],[100,k*10],[100,k*10+10],[0,k*10+10]])+'" fill="#ffffff" fill-opacity=".045"/>';}
    const line=pts=>'<polyline points="'+poly(pts)+'"/>';
    const circ=(cx,cy,r,a0,a1)=>{const pts=[];for(let a=a0;a<=a1;a+=6){const rad=a*Math.PI/180;pts.push([cx+r*Math.cos(rad)*0.78,cy+r*Math.sin(rad)]);}return '<polyline points="'+poly(pts)+'"/>';};
    return '<svg class="tm2-svg" viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true">'
      +'<defs><linearGradient id="tmG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0c5a3c"/><stop offset="1" stop-color="#14935f"/></linearGradient>'
      +'<radialGradient id="tmL" cx="50%" cy="0%" r="75%"><stop offset="0" stop-color="#fff6d8" stop-opacity=".35"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></radialGradient></defs>'
      +'<polygon points="'+poly([[-4,-3],[104,-3],[104,103],[-4,103]])+'" fill="url(#tmG)"/>'+st
      +'<polygon points="'+poly([[-4,-3],[104,-3],[104,103],[-4,103]])+'" fill="url(#tmL)"/>'
      +'<g fill="none" stroke="#fff" stroke-opacity=".62" stroke-width="2.4" stroke-linejoin="round">'
      +line([[0,0],[100,0],[100,100],[0,100],[0,0]])+line([[0,50],[100,50]])
      +line([[22,0],[22,17],[78,17],[78,0]])+line([[37,0],[37,6],[63,6],[63,0]])
      +line([[22,100],[22,83],[78,83],[78,100]])+line([[37,100],[37,94],[63,94],[63,100]])
      +circ(50,50,13,0,360)+circ(50,17,8,35,145)+circ(50,83,8,215,325)+'</g>'
      +'<circle cx="'+tmProj(50,50)[0]+'" cy="'+tmProj(50,50)[1]+'" r="5" fill="#fff" fill-opacity=".7"/></svg>';
  }
  async function loadHomeTeam(){
    const box=$("homeTeam");if(!box||!client)return;
    try{
      const [r]=await Promise.all([client.rpc("get_leaderboard",{p_month:monthDate(monthNow)}),ensureAvatars()]);
      const top=(r.data||[]).filter(x=>Number(x.matches_played)>0).sort((a,b)=>Number(a.rank)-Number(b.rank)).slice(0,11);
      if(top.length<4){box.classList.add("hidden");return;}
      const monthLabel=new Date(monthNow+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
      const first=n=>String(n).trim().split(/\s+/)[0];
      const maxPts=Math.max(1,...top.map(p=>Number(p.points)||0));
      const tokens=top.map((p,i)=>{
        const t=tierOf(p.rank,p.award_eligible),[x,y,sc]=tmProj(TM_SLOTS[i][0],TM_SLOTS[i][1]);
        return '<button type="button" class="tm2-p tier-'+t.k+(i===0?' cap':'')+'" data-player="'+esc(p.player_id)+'" style="left:'+(x/10).toFixed(2)+'%;top:'+(y/7).toFixed(2)+'%;--s:'+sc.toFixed(3)+';--k:'+i+'" aria-label="'+esc(p.player_name)+', rank '+p.rank+', '+p.points+' points">'
          +'<span class="tm2-ring">'+avBig(p.player_name,p.player_id,"tm2-av")+(i===0?'<em class="tm2-arm" aria-hidden="true">C</em>':'')+'<span class="tm2-rk">'+p.rank+'</span></span>'
          +'<span class="tm2-tag"><b>'+esc(first(p.player_name))+'</b><i>'+p.points+'<small> pts</small></i></span></button>';
      }).join("");
      const sheet=top.map((p,i)=>{const t=tierOf(p.rank,p.award_eligible);
        return '<li class="tm2-row tier-'+t.k+' link-player" data-player="'+esc(p.player_id)+'"><span class="tm2-pos">'+TM_POS[i]+'</span>'+avBig(p.player_name,p.player_id,"tm2-mini")
          +'<span class="tm2-nm"><b>'+esc(p.player_name)+(i===0?' <em class="tm2-c">Captain</em>':'')+'</b><small>'+p.matches_played+' played · '+p.wins+'W '+p.draws+'D '+p.losses+'L · GD '+(Number(p.goal_difference)>0?'+':'')+p.goal_difference+'</small><span class="tm2-bar"><i style="width:'+Math.round((Number(p.points)||0)/maxPts*100)+'%"></i></span></span>'
          +'<b class="tm2-pts">'+p.points+'</b></li>';}).join("");
      const sum=k=>top.reduce((t,p)=>t+(Number(p[k])||0),0);
      const best=top.slice().sort((a,b)=>Number(b.goals_for)-Number(a.goals_for))[0];
      box.innerHTML='<div class="tm2">'
        +'<header class="tm2-head"><div><h2>Team of the Month</h2><p>'+esc(monthLabel)+' · the top '+top.length+' by points</p></div><div class="tm2-meta"><span class="tm2-form">4-3-3</span><button type="button" class="tm2-link" data-view="leaderboard">Full table</button></div></header>'
        +'<div class="tm2-body"><div class="tm2-stage"><div class="tm2-pitch">'+tmPitchSvg()+tokens+'</div></div>'
        +'<div class="tm2-side"><ol class="tm2-sheet">'+sheet+'</ol>'
        +'<dl class="tm2-stats"><div><dt>XI points</dt><dd>'+sum("points")+'</dd></div><div><dt>Matches</dt><dd>'+sum("matches_played")+'</dd></div><div><dt>Goals</dt><dd>'+sum("goals_for")+'</dd></div><div><dt>Most goals</dt><dd>'+esc(first(best.player_name))+' <small>'+best.goals_for+'</small></dd></div></dl></div></div>'
        +'<p class="tm2-note">Ranked by points this month. Gold ring: top 3. Silver: 4 to 10. Bronze: 11. The captain is the month’s leader.</p></div>';
      box.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
      box.querySelectorAll(".tm2-p[data-player]").forEach(b=>b.addEventListener("click",()=>openPlayer(b.dataset.player)));
      box.classList.remove("hidden");
      const st=box.querySelector(".tm2");
      if("IntersectionObserver" in window){const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){st.classList.add("in");io.disconnect();}},{threshold:.25});io.observe(st);}else st.classList.add("in");
    }catch(e){console.warn(e);}
  }

  // ---- Collectible player card ----
  function pcRating(all){
    const n=all.length,S=pfStats(all);
    const cl=(v,a,b)=>Math.max(a,Math.min(b,Math.round(v)));
    if(!n)return {n:0,S,ovr:0,tier:{k:"rookie",n:"Rookie"},a:[["ATT",0],["DEF",0],["WIN",0],["FRM",0],["EXP",0],["CLT",0]]};
    const last=all.slice(0,10),fp=last.reduce((t,r)=>t+(pfRes(r)==="w"?3:pfRes(r)==="d"?1:0),0)/(last.length*3);
    const one=all.filter(r=>Math.abs(r.gf-r.ga)===1),oneP=one.length>=3?one.reduce((t,r)=>t+(r.gf>r.ga?1:0),0)/one.length:0.5;
    const ATT=cl(35+S.gf/n*22,30,99),DEF=cl(95-S.ga/n*22,30,99),WIN=cl(30+S.rate*0.69,30,99),FRM=cl(40+fp*59,30,99),EXP=cl(30+69*(1-Math.exp(-n/60)),30,99),CLT=cl(35+oneP*64,30,99);
    const ovr=cl(ATT*.22+DEF*.18+WIN*.25+FRM*.15+EXP*.1+CLT*.1,1,99);
    const tier=n<5?{k:"rookie",n:"Rookie"}:ovr>=80?{k:"icon",n:"Icon"}:ovr>=68?{k:"gold",n:"Gold"}:ovr>=55?{k:"silver",n:"Silver"}:{k:"bronze",n:"Bronze"};
    return {n,S,ovr,tier,a:[["ATT",ATT],["DEF",DEF],["WIN",WIN],["FRM",FRM],["EXP",EXP],["CLT",CLT]]};
  }
  function playerCardHtml(me,lbRow,all,hmap,id){
    const R=pcRating(all),S=R.S,h=hmap&&hmap[id];
    const first=String(me.display_name).trim().split(/\s+/);
    const foil=!!(lbRow&&lbRow.award_eligible);
    const front='<div class="pc-face pc-front"><div class="pc-top"><div class="pc-ovr"><b>'+(R.n?R.ovr:"–")+'</b><span>OVR</span></div><div class="pc-tier"><em>'+R.tier.n+'</em><small>'+(lbRow?'Table #'+lbRow.rank:'BPC')+'</small></div></div>'
      +avBig(me.display_name,me.id,"pc-av")
      +'<h4 class="pc-title">'+esc(first.slice(0,2).join(" "))+'</h4>'
      +'<ul class="pc-attrs">'+R.a.map(x=>'<li><b>'+(R.n?x[1]:"–")+'</b><span>'+x[0]+'</span></li>').join("")+'</ul>'
      +'<div class="pc-foot">'+(h?'<i style="background:'+esc(h.color)+'"></i>'+esc(h.name):'Brahmanbaria Pes Club')+(foil?'<em>Award eligible</em>':'')+'</div></div>';
    const back='<div class="pc-face pc-back"><h4 class="pc-title">'+esc(me.display_name)+'</h4><dl class="pc-rec">'
      +[["Matches",S.n],["Won",S.w],["Drawn",S.d],["Lost",S.l],["Goals for",S.gf],["Goals against",S.ga],["Clean sheets",S.cs],["Points",S.pts]].map(x=>'<div><dt>'+x[0]+'</dt><dd>'+x[1]+'</dd></div>').join("")+'</dl><small>'+(R.n<5?'Rated after 5 matches.':'Rated on all counted matches.')+'</small></div>';
    return '<section class="pf-card pf-wide"><h3>Player card <small>rated from counted matches</small></h3><div class="pc-wrap"><div class="pc tier-'+R.tier.k+(foil?' foil':'')+'" data-pc><div class="pc-flipper" aria-live="polite">'+front+back+'</div>'
      +'<button type="button" class="pc-flip" data-pc-flip aria-pressed="false">Flip card</button></div>'
      +'<div class="pc-how"><h4>How the card is rated</h4><ul><li><b>ATT</b> goals scored per match</li><li><b>DEF</b> goals conceded per match, fewer is better</li><li><b>WIN</b> win rate</li><li><b>FRM</b> points from the last 10 matches</li><li><b>EXP</b> matches played</li><li><b>CLT</b> results in one-goal matches</li></ul>'
      +'<p>Bronze below 55, silver from 55, gold from 68, icon from 80. Rookies get a tier after 5 matches. Ratings move as matches are played.</p></div></div></section>'+hexHtml(R,me.display_name);
  }
  function bindPlayerCard(root){
    bindHex(root);root.querySelectorAll("[data-pc]").forEach(tiltify);
    bindPlayerCardFlip(root);
  }
  function bindPlayerCardFlip(root){
    root.querySelectorAll("[data-pc]").forEach(c=>{
      const btn=c.querySelector("[data-pc-flip]");
      btn.addEventListener("click",()=>{const on=c.classList.toggle("flipped");btn.setAttribute("aria-pressed",on?"true":"false");btn.textContent=on?"Flip back":"Flip card";});

    });
  }
  function tierCardHtml(me,lbRow,st){
    const t=tierOf(lbRow&&lbRow.rank,lbRow&&lbRow.award_eligible);
    return '<section class="pf-card pf-wide"><h3>Player card <small>frame follows this month\'s table</small></h3><div class="tc-wrap"><div class="tc tier-'+t.k+(t.foil?' foil':'')+'"><span class="tc-top"><b>'+(lbRow?'#'+lbRow.rank:'—')+'</b><em>'+t.n+'</em></span>'+avBig(me.display_name,me.id,"tc-av")+'<h4>'+esc(me.display_name)+'</h4><div class="tc-st"><span><b>'+st.n+'</b>P</span><span><b>'+st.w+'</b>W</span><span><b>'+st.gf+'</b>GF</span><span><b>'+st.pts+'</b>Pts</span></div>'+(t.foil?'<span class="tc-foil">Award eligible</span>':'')+'</div><p class="tc-leg">Gold is the top 3, silver is rank 4 to 10, bronze is 11 and below. A shimmering foil means the player is eligible for this month\'s award. The card changes as the table changes.</p></div></section>';
  }


  // ================= Temporary site themes =================
  const BD_OFF=6*3600e3;
  const bdNow=()=>new Date(Date.now()+BD_OFF); // read with getUTC* = Dhaka wall clock
  // Sunrise/sunset style prayer times for Dhaka (approximate, Fajr 18 deg).
  function dhakaTimes(){
    const lat=23.8103*Math.PI/180,lng=90.4125,d=bdNow(),y=d.getUTCFullYear(),start=Date.UTC(y,0,0),doy=Math.floor((Date.UTC(y,d.getUTCMonth(),d.getUTCDate())-start)/864e5);
    const g=2*Math.PI/365*(doy-1),eq=229.18*(0.000075+0.001868*Math.cos(g)-0.032077*Math.sin(g)-0.014615*Math.cos(2*g)-0.040849*Math.sin(2*g));
    const dec=0.006918-0.399912*Math.cos(g)+0.070257*Math.sin(g)-0.006758*Math.cos(2*g)+0.000907*Math.sin(2*g)-0.002697*Math.cos(3*g)+0.00148*Math.sin(3*g);
    const noon=720-4*lng-eq+360; // minutes, local UTC+6
    const ha=z=>Math.acos((Math.cos(z*Math.PI/180)-Math.sin(lat)*Math.sin(dec))/(Math.cos(lat)*Math.cos(dec)))*180/Math.PI*4;
    const fmt=m=>{m=Math.round(m);let H=Math.floor(m/60),M=m%60;const ap=H>=12?"PM":"AM";H=H%12||12;return H+":"+String(M).padStart(2,"0")+" "+ap;};
    return {sehri:fmt(noon-ha(108)),iftar:fmt(noon+ha(90.833)+1)};
  }
  function themeLeft(ms){const m=Math.max(0,Math.round(ms/60000)),d=Math.floor(m/1440),hh=Math.floor(m%1440/60),mm=m%60;return d?d+"d "+hh+"h":hh?hh+"h "+mm+"m":mm+"m";}
  const THEMES={
    neon:{label:"Neon Nights",desc:"80s sunset, GTA style",font:"Kanit:ital,wght@1,700;1,800&family=Mr+Dafoe",
      sub:{win:["MISSION PASSED","Respect +"],draw:["SURVIVED"],loss:["WASTED"]},
      strip:c=>({t:"BPC Neon Nights",s:c.end?"Theme ends in "+themeLeft(Date.parse(c.end)-Date.now()):"Live now"})},
    victory:{label:"Victory Day",desc:"Green and red, 16 December",font:"Hind+Siliguri:wght@600;700",
      strip:()=>{const d=bdNow(),y=d.getUTCFullYear(),m=d.getUTCMonth(),day=d.getUTCDate();
        if(m===11&&day===16)return {t:"বিজয় দিবস",s:"Joy Bangla! Happy Victory Day from BPC"};
        const tgt=Date.UTC(y,11,16)-BD_OFF;
        return Date.now()<tgt?{t:"বিজয় দিবস",s:"Victory Day in "+themeLeft(tgt-Date.now())}:{t:"বিজয় দিবস",s:"Victory Day · Joy Bangla"};},
      bg:()=>'<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="tvSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#00221b"/><stop offset=".6" stop-color="#004d3a"/><stop offset="1" stop-color="#006a4e"/></linearGradient><radialGradient id="tvSun"><stop offset="0" stop-color="#ff4b5c"/><stop offset=".7" stop-color="#f42a41"/><stop offset="1" stop-color="#c8102e"/></radialGradient><radialGradient id="tvGlow"><stop offset="0" stop-color="#f42a41" stop-opacity=".45"/><stop offset="1" stop-color="#f42a41" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="1000" fill="url(#tvSky)"/><circle cx="720" cy="560" r="420" fill="url(#tvGlow)"/><g class="tv-rays" stroke="#ff6b78" stroke-opacity=".18" stroke-width="18">'+Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;return '<line x1="'+(720+Math.cos(a)*250)+'" y1="'+(560+Math.sin(a)*250)+'" x2="'+(720+Math.cos(a)*520)+'" y2="'+(560+Math.sin(a)*520)+'"/>';}).join("")+'</g><circle class="tv-sun" cx="720" cy="560" r="200" fill="url(#tvSun)"/><path d="M0 800 C 200 760 400 790 600 770 C 820 748 1000 790 1200 772 C 1380 756 1500 776 1600 770 V1000 H0Z" fill="#004d3a"/><path d="M0 860 C 260 830 520 870 800 846 C 1080 822 1340 862 1600 840 V1000 H0Z" fill="#00382b"/><g stroke="#2a8a5f" stroke-width="3" stroke-linecap="round" opacity=".7">'+Array.from({length:40},(_,i)=>{const x=20+i*40,hgt=18+(i*37%22);return '<line class="tv-rice" style="--i:'+(i%7)+'" x1="'+x+'" y1="900" x2="'+(x+6)+'" y2="'+(900-hgt)+'"/>';}).join("")+'</g></svg>'},
    ramadan:{label:"Ramadan & Eid",desc:"Lanterns, crescent, Sehri/Iftar times",font:"El+Messiri:wght@600;700",
      strip:()=>{const t=dhakaTimes();return {t:"Ramadan Kareem",s:"Dhaka today: Sehri ends "+t.sehri+" · Iftar "+t.iftar+" (approx.)"};},
      bg:()=>{let st="";for(let i=0;i<40;i++)st+='<circle class="tr-star" style="--i:'+(i%9)+'" cx="'+((i*389)%1600)+'" cy="'+((i*211)%520)+'" r="'+(1+(i%3)*.6)+'"/>';
        const lan=(x,len,k)=>'<g class="tr-lan" style="--k:'+k+'" transform="translate('+x+' 0)"><line x1="0" y1="0" x2="0" y2="'+len+'" stroke="#e9c46a" stroke-opacity=".6" stroke-width="2"/><g transform="translate(0 '+len+')"><path d="M-12 0 H12 L18 14 L14 46 H-14 L-18 14 Z" fill="#e9c46a"/><path d="M-9 16 H9 L11 42 H-11 Z" fill="#fff3c4" class="tr-light"/><path d="M-6 46 H6 L0 58Z" fill="#e9c46a"/></g></g>';
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="trSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#031820"/><stop offset=".7" stop-color="#0b3a46"/><stop offset="1" stop-color="#0e4f5c"/></linearGradient><mask id="trMoon"><circle cx="1240" cy="200" r="90" fill="#fff"/><circle cx="1280" cy="175" r="80" fill="#000"/></mask></defs><rect width="1600" height="1000" fill="url(#trSky)"/><g fill="#fff">'+st+'</g><circle cx="1240" cy="200" r="90" fill="#f6e3a1" mask="url(#trMoon)"/><circle cx="1240" cy="200" r="130" fill="#f6e3a1" opacity=".06"/>'
          +lan(160,180,0)+lan(300,110,1)+lan(440,230,2)+lan(1440,150,3)
          +'<g fill="#021015"><rect x="0" y="830" width="1600" height="170"/><path d="M520 830 V700 a80 80 0 0 1 160 0 V830Z"/><path d="M600 610 l0 -40" stroke="#021015" stroke-width="5"/><rect x="470" y="600" width="24" height="230"/><path d="M470 600 l12 -50 l12 50Z"/><rect x="706" y="600" width="24" height="230"/><path d="M706 600 l12 -50 l12 50Z"/><path d="M820 830 V760 a50 50 0 0 1 100 0 V830Z"/><path d="M300 830 V780 a40 40 0 0 1 80 0 V830Z"/><path d="M1000 830 V740 a70 70 0 0 1 140 0 V830Z"/><rect x="1160" y="640" width="20" height="190"/><path d="M1160 640 l10 -42 l10 42Z"/></g></svg>';}},
    boishakh:{label:"Pohela Boishakh",desc:"Red and white, alpona",font:"Hind+Siliguri:wght@600;700",light:true,
      strip:()=>({t:"শুভ নববর্ষ",s:"Shubho Noboborsho from BPC"}),
      bg:()=>{const ring=(cx,cy,r,n,cls)=>{let p='<g class="'+cls+'" transform="translate('+cx+' '+cy+')" fill="none" stroke="#c8102e" stroke-width="3">';p+='<circle r="'+(r*.28)+'"/><circle r="'+(r*.12)+'" fill="#c8102e"/>';
          for(let i=0;i<n;i++){const a=i*360/n;p+='<path transform="rotate('+a+')" d="M0 '+(-r*.32)+' C '+(r*.16)+' '+(-r*.55)+' '+(r*.1)+' '+(-r*.8)+' 0 '+(-r*.95)+' C '+(-r*.1)+' '+(-r*.8)+' '+(-r*.16)+' '+(-r*.55)+' 0 '+(-r*.32)+'Z"/><circle transform="rotate('+(a+180/n)+')" cy="'+(-r*.7)+'" r="'+(r*.04)+'" fill="#c8102e"/>';}
          return p+'<circle r="'+r+'" stroke-dasharray="2 10" stroke-linecap="round"/></g>';};
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><rect width="1600" height="1000" fill="#fffaf3"/>'+ring(0,0,360,16,"tb-r1")+ring(1600,1000,420,20,"tb-r2")+ring(1500,80,170,12,"tb-r3")+ring(110,930,150,10,"tb-r3")+'</svg>';}},
    winter:{label:"Winter Cup & New Year",desc:"Snow, frosted glass, fireworks on 1 January",font:"Baloo+2:wght@700;800",
      strip:()=>{const d=bdNow();return d.getUTCMonth()===0&&d.getUTCDate()===1?{t:"Happy New Year from BPC",s:"A fresh season starts now"}:{t:"Winter Cup",s:"Stay warm, keep scoring"};},
      bg:()=>{let fl="";for(let i=0;i<46;i++)fl+='<i style="left:'+((i*37)%100)+'%;--s:'+(4+(i%4)*2)+'px;--d:'+(9+(i*7)%10)+'s;--w:'+(-(i*1.3)%12)+'s;--x:'+((i%5)*12-24)+'px"></i>';
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="twSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#06162e"/><stop offset=".7" stop-color="#14396b"/><stop offset="1" stop-color="#2a5d9a"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#twSky)"/><path d="M0 760 C 240 690 480 720 760 740 C 1040 760 1300 690 1600 720 V1000 H0Z" fill="#dfeefa"/><path d="M0 850 C 300 800 620 860 900 830 C 1200 800 1420 850 1600 830 V1000 H0Z" fill="#f4f9fe"/><g fill="#0d2a4f">'+[120,220,1320,1430,1510].map((x,k)=>{const s=k%2?1:1.35;return '<path transform="translate('+x+' '+(760-20*k%40)+') scale('+s+')" d="M0 -150 L44 -60 H24 L60 10 H34 L70 80 H-70 L-34 10 H-60 L-24 -60 H-44Z M-8 80 H8 V110 H-8Z"/>';}).join("")+'</g></svg><div class="tw-snow">'+fl+'</div>';}},
    final:{label:"Final Night",desc:"Black and silver, countdown, champion screen",font:"Oswald:wght@500;700",
      sub:{win:["VICTORY"]},
      strip:c=>{if(c.champion)return {t:"Champions",s:esc(c.champion),big:true};
        const vs=c.team_a&&c.team_b?esc(c.team_a)+' <i>vs</i> '+esc(c.team_b):"The Final";
        const at=c.final_at?Date.parse(c.final_at):0;
        return {t:"Final Night",s:vs+(at?(Date.now()<at?' · kicks off in '+themeLeft(at-Date.now()):' · Live now'):''),html:true};},
      bg:()=>{let st="";for(let i=0;i<26;i++){const x=(i*271)%1600,y=(i*157)%600,r=6+(i%3)*4;st+='<path class="tf-st" style="--i:'+(i%6)+'" transform="translate('+x+' '+y+')" d="M0 '+(-r)+' L'+(r*.25)+' '+(-r*.25)+' L'+r+' 0 L'+(r*.25)+' '+(r*.25)+' L0 '+r+' L'+(-r*.25)+' '+(r*.25)+' L'+(-r)+' 0 L'+(-r*.25)+' '+(-r*.25)+'Z"/>';}
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="tfSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#030305"/><stop offset="1" stop-color="#14161c"/></linearGradient><linearGradient id="tfBeam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="tfCup" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7d8594"/><stop offset=".45" stop-color="#f4f6fa"/><stop offset="1" stop-color="#8a92a1"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#tfSky)"/><g fill="#cfd5df" opacity=".5">'+st+'</g><polygon class="tf-beam tf-b1" points="300,0 360,0 900,1000 500,1000" fill="url(#tfBeam)"/><polygon class="tf-beam tf-b2" points="1240,0 1300,0 1100,1000 700,1000" fill="url(#tfBeam)"/><ellipse cx="800" cy="930" rx="420" ry="40" fill="#ffffff10"/><g transform="translate(800 640)" fill="url(#tfCup)" class="tf-cup"><path d="M-110 -170 H110 C 110 -60 60 0 0 10 C -60 0 -110 -60 -110 -170Z"/><path d="M-110 -150 C -190 -150 -190 -50 -90 -40" fill="none" stroke="url(#tfCup)" stroke-width="16"/><path d="M110 -150 C 190 -150 190 -50 90 -40" fill="none" stroke="url(#tfCup)" stroke-width="16"/><rect x="-18" y="8" width="36" height="110"/><path d="M-90 118 H90 L110 200 H-110Z"/></g></svg>';}},
    retro:{label:"Retro PES",desc:"Early-2000s game menus, pixels, scanlines",font:"Press+Start+2P",
      sub:{win:["MATCH SAVED"],draw:["MATCH SAVED"],loss:["MATCH SAVED"]},
      strip:()=>({t:"PRESS START",s:"BPC Retro Mode · Player 1 ready"}),
      bg:()=>'<div class="tp-grid"></div><div class="tp-pitch"></div>'},
    cyber:{label:"Cyberpunk",desc:"Neon rain city, glitch, street cred",font:"Rajdhani:wght@600;700",dark:true,
      sub:{win:["SYSTEM BREACHED","+CRED"],draw:["SIGNAL STABLE"],loss:["CONNECTION LOST"]},
      strip:()=>({t:"BPC//NET",s:"Uplink stable"+(memberCount()?" · "+memberCount()+" runners online":"")}),
      bg:()=>{let b="",w="";const xs=[0,90,150,260,330,450,540,640,760,850,960,1060,1180,1260,1380,1470,1540];
        xs.forEach((x,i)=>{const hgt=260+((i*97)%380),wd=70+((i*31)%50);b+='<rect x="'+x+'" y="'+(1000-hgt)+'" width="'+wd+'" height="'+hgt+'"/>';
          for(let r=0;r<6;r++){const y=1000-hgt+30+r*38;if(y>960)break;w+='<rect class="tc-w" style="--i:'+((i+r)%7)+'" x="'+(x+10+(r*17)%(wd-24))+'" y="'+y+'" width="12" height="5" fill="'+((i+r)%3?'#ff2bd6':'#2de2e6')+'"/>';}});
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="tcSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05000f"/><stop offset=".7" stop-color="#1a0033"/><stop offset="1" stop-color="#3b0059"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#tcSky)"/><g fill="#0a0018">'+b+'</g><g>'+w+'</g><g class="tc-holo"><rect x="1000" y="380" width="260" height="120" fill="#2de2e6" fill-opacity=".12" stroke="#2de2e6" stroke-width="3"/><text x="1130" y="452" text-anchor="middle" font-size="46" font-weight="700" fill="#2de2e6" font-family="Rajdhani,sans-serif">BPC//NET</text></g><g class="tc-holo tc-h2"><rect x="260" y="300" width="200" height="90" fill="#ff2bd6" fill-opacity=".12" stroke="#ff2bd6" stroke-width="3"/><text x="360" y="358" text-anchor="middle" font-size="34" font-weight="700" fill="#ff2bd6" font-family="Rajdhani,sans-serif">PLAY 24/7</text></g></svg><div class="tc-rain"></div>';}},
    royale:{label:"Battle Royale",desc:"Island map, closing storm circle",font:"Bebas+Neue",dark:true,
      sub:{win:["#1 CHAMPION"],draw:["TOP 2"],loss:["ELIMINATED","Placed #2"]},
      strip:()=>({t:"Players remaining"+(memberCount()?": "+memberCount():""),s:"The circle is closing"}),
      bg:()=>'<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><mask id="trzHole"><rect width="1600" height="1000" fill="#fff"/><circle class="trz-c" cx="820" cy="520" r="300" fill="#000"/></mask><pattern id="trzG" width="80" height="80" patternUnits="userSpaceOnUse"><path d="M80 0H0V80" fill="none" stroke="#ffffff22" stroke-width="2"/></pattern></defs><rect width="1600" height="1000" fill="#0e5a8a"/><path d="M380 300 C 520 140 900 120 1120 220 C 1330 320 1360 560 1220 760 C 1080 940 700 960 520 830 C 330 700 250 450 380 300Z" fill="#3f8f4a"/><path d="M500 360 C 600 260 820 250 960 330 C 1100 410 1120 560 1020 680 C 900 800 680 800 580 700 C 470 590 430 450 500 360Z" fill="#5aa65a"/><g fill="#2f6f39"><circle cx="640" cy="420" r="26"/><circle cx="700" cy="460" r="20"/><circle cx="960" cy="600" r="30"/><circle cx="880" cy="380" r="18"/><circle cx="560" cy="640" r="24"/></g><g fill="#c9a36b"><rect x="760" y="500" width="40" height="30"/><rect x="820" y="520" width="30" height="40"/><rect x="900" y="470" width="36" height="26"/></g><rect width="1600" height="1000" fill="url(#trzG)"/><rect width="1600" height="1000" fill="#7a2bd9" fill-opacity=".45" mask="url(#trzHole)"/><circle class="trz-c" cx="820" cy="520" r="300" fill="none" stroke="#fff" stroke-width="5" stroke-dasharray="18 12"/><g transform="translate(820 520)"><path d="M0 -26 L10 0 L0 -6 L-10 0Z" fill="#ffde00"/></g></svg>'},
    fantasy:{label:"Dark Fantasy RPG",desc:"Stone, embers, castle, knight ranks",font:"Cinzel:wght@600;700",dark:true,
      sub:{win:["ENEMY FELLED"],draw:["STALEMATE"],loss:["YOU FELL"]},
      strip:()=>({t:"The Realm of BPC",s:"Rise, champion. Glory awaits."}),
      bg:()=>{let em="";for(let i=0;i<34;i++)em+='<i style="left:'+((i*29)%100)+'%;--d:'+(6+(i*7)%8)+'s;--w:'+(-(i*.9)%8)+'s;--x:'+((i%5)*14-28)+'px"></i>';
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="tfaSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d0b10"/><stop offset=".6" stop-color="#2a1f2b"/><stop offset="1" stop-color="#5a3420"/></linearGradient><radialGradient id="tfaMoon"><stop offset="0" stop-color="#f3e6c4" stop-opacity=".9"/><stop offset="1" stop-color="#f3e6c4" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="1000" fill="url(#tfaSky)"/><circle cx="1180" cy="230" r="160" fill="url(#tfaMoon)"/><circle cx="1180" cy="230" r="60" fill="#efe1bd"/><path d="M0 720 L220 520 L380 640 L560 430 L760 650 L900 560 L1100 700 L1300 520 L1600 740 V1000 H0Z" fill="#1a141c"/><g fill="#0b080d"><rect x="640" y="560" width="320" height="240"/><rect x="600" y="470" width="60" height="330"/><rect x="940" y="470" width="60" height="330"/><rect x="760" y="420" width="80" height="140"/><path d="M590 470 L630 400 L670 470Z M930 470 L970 400 L1010 470Z M750 420 L800 330 L850 420Z"/><g fill="#ff9a3d" class="tfa-win"><rect x="620" y="540" width="14" height="22"/><rect x="960" y="540" width="14" height="22"/><rect x="792" y="470" width="16" height="26"/></g></g><path d="M0 860 C 300 820 600 880 900 850 C 1200 820 1400 860 1600 840 V1000 H0Z" fill="#0b080d"/><rect class="tfa-mist" y="760" width="1600" height="240" fill="#bba4c2" fill-opacity=".08"/></svg><div class="tfa-emb">'+em+'</div>';}},
    fighting:{label:"Fighting Game",desc:"VS splash, lightning, K.O. screens",font:"Bangers",dark:true,
      sub:{pre:"ROUND 1 · FIGHT!",win:["K.O.!","YOU WIN"],draw:["DOUBLE K.O."],loss:["K.O.","YOU LOSE"]},
      strip:()=>({t:"ROUND 1 · FIGHT!",s:"Choose your opponent"}),
      bg:()=>'<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><rect width="1600" height="1000" fill="#10061c"/><polygon points="0,0 900,0 700,1000 0,1000" fill="#b3122e"/><polygon points="900,0 1600,0 1600,1000 700,1000" fill="#1c3fb8"/><g fill="#000" fill-opacity=".18">'+Array.from({length:14},(_,i)=>'<polygon points="'+(i*130-200)+',0 '+(i*130-140)+',0 '+(i*130-400)+',1000 '+(i*130-460)+',1000"/>').join("")+'</g><polyline class="tfg-bolt" points="820,0 760,300 840,320 740,640 820,660 720,1000" fill="none" stroke="#fff6a8" stroke-width="10" stroke-linejoin="round"/><text x="800" y="580" text-anchor="middle" font-family="Bangers,Impact,sans-serif" font-size="320" fill="#ffde00" fill-opacity=".14" transform="rotate(-8 800 500)">VS</text></svg>'},
    racing:{label:"Street Racing",desc:"Night highway, speed lines, race grid",font:"Russo+One",dark:true,
      sub:{win:["FIRST PLACE","+REP"],draw:["PHOTO FINISH"],loss:["SECOND PLACE"]},
      strip:()=>({t:"BPC Night Race",s:"Start your engines"}),
      bg:()=>'<div class="trc-sky"></div><div class="trc-road"><i></i></div><div class="trc-lines"></div>'},
    space:{label:"Space Sci-fi",desc:"Starfield, planet, HUD panels",font:"Orbitron:wght@600;800",dark:true,
      sub:{win:["MISSION COMPLETE"],draw:["MISSION COMPLETE"],loss:["MISSION FAILED"]},
      strip:c=>{const dd=c.start?Math.max(1,Math.ceil((Date.now()-Date.parse(c.start))/864e5)):1;return {t:"Mission log · Day "+dd,s:"All systems nominal"};},
      bg:()=>{let st="";for(let i=0;i<90;i++)st+='<circle class="tsp-s" style="--i:'+(i%8)+'" cx="'+((i*523)%1600)+'" cy="'+((i*337)%1000)+'" r="'+(.6+(i%4)*.5)+'"/>';
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><radialGradient id="tspP" cx="35%" cy="35%"><stop offset="0" stop-color="#7fd4ff"/><stop offset=".6" stop-color="#2a5bd7"/><stop offset="1" stop-color="#0b1a4a"/></radialGradient><radialGradient id="tspN" cx="70%" cy="30%" r="60%"><stop offset="0" stop-color="#5b2bd9" stop-opacity=".35"/><stop offset="1" stop-color="#5b2bd9" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="1000" fill="#02030a"/><rect width="1600" height="1000" fill="url(#tspN)"/><g fill="#fff">'+st+'</g><g class="tsp-planet"><circle cx="1220" cy="700" r="230" fill="url(#tspP)"/><ellipse class="tsp-ring" cx="1220" cy="700" rx="380" ry="70" fill="none" stroke="#9fd8ff" stroke-opacity=".5" stroke-width="10" transform="rotate(-14 1220 700)"/></g><g stroke="#2de2e6" stroke-opacity=".18" fill="none"><circle cx="420" cy="380" r="180"/><circle cx="420" cy="380" r="120"/><line x1="220" y1="380" x2="620" y2="380"/><line x1="420" y1="180" x2="420" y2="580"/><line class="tsp-scan" x1="420" y1="380" x2="600" y2="380" stroke-opacity=".6" stroke-width="3"/></g></svg>';}},
    block:{label:"Block Builder",desc:"Blocky hills, pixel clouds, day/night",font:"Silkscreen:wght@400;700",
      sub:{win:["ACHIEVEMENT GET!","Won a match"]},
      strip:()=>({t:"BPC Craft",s:"Build. Play. Win."}),
      bg:()=>{let blocks="";const hs=[5,6,6,7,8,8,7,6,5,5,6,7,7,6,5,4,4,5,6,6];hs.forEach((n,i)=>{for(let r=0;r<n;r++){const y=1000-(r+1)*80;blocks+='<rect x="'+(i*80)+'" y="'+y+'" width="80" height="80" fill="'+(r===n-1?'#5bb33c':r>n-3?'#8b5a2b':'#7a7a7a')+'"/>';if(r===n-1)blocks+='<rect x="'+(i*80)+'" y="'+(y+60)+'" width="80" height="20" fill="#8b5a2b"/>';}});
        return '<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges"><rect class="tbk-sky" width="1600" height="1000" fill="#7ec0ff"/><rect class="tbk-sun" x="1200" y="120" width="90" height="90" fill="#ffe14d"/><g class="tbk-cl" fill="#fff"><rect x="100" y="140" width="200" height="40"/><rect x="140" y="110" width="100" height="40"/><rect x="700" y="200" width="240" height="40"/><rect x="760" y="170" width="120" height="40"/></g><g stroke="#00000022" stroke-width="2">'+blocks+'</g></svg>';}},
    zombie:{label:"Zombie Survival",desc:"Foggy ruined city, for Halloween",font:"Special+Elite&family=Creepster",dark:true,
      sub:{win:["YOU SURVIVED"],draw:["STILL STANDING"],loss:["INFECTED"]},
      strip:()=>({t:"Survivors"+(memberCount()?": "+memberCount():""),s:"Stay together. Stay alive."}),
      bg:()=>'<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="tzSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0f0c"/><stop offset=".7" stop-color="#1d2a22"/><stop offset="1" stop-color="#34463a"/></linearGradient><radialGradient id="tzLamp"><stop offset="0" stop-color="#e8f5a8" stop-opacity=".55"/><stop offset="1" stop-color="#e8f5a8" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="1000" fill="url(#tzSky)"/><circle cx="1300" cy="180" r="70" fill="#c9d6a3" fill-opacity=".5"/><g fill="#0a0d0b"><path d="M60 1000 V560 h140 v-40 l30 -20 v60 h60 V1000Z"/><path d="M340 1000 V620 h70 l20 -40 l40 70 h60 V1000Z"/><rect x="560" y="500" width="150" height="500"/><path d="M760 1000 V600 l60 -30 l90 50 V1000Z"/><rect x="1000" y="540" width="120" height="460"/><path d="M1160 1000 V640 h80 l30 -60 l30 40 h90 V1000Z"/><rect x="1430" y="590" width="140" height="410"/></g><g class="tz-lamp"><circle cx="900" cy="700" r="160" fill="url(#tzLamp)"/><rect x="896" y="690" width="8" height="310" fill="#050605"/><rect x="884" y="680" width="34" height="14" fill="#e8f5a8"/></g><rect class="tz-fog tz-f1" x="-400" y="720" width="2400" height="300" fill="#c9d6c4" fill-opacity=".10"/><rect class="tz-fog tz-f2" x="-400" y="820" width="2400" height="200" fill="#c9d6c4" fill-opacity=".12"/></svg>'}
  };
  function memberCount(){return (state.members||[]).length||"";}
  let themeCfg=null;
  try{themeCfg=JSON.parse(localStorage.getItem("bpc_theme")||"null");}catch(e){}
  function themePreview(){try{const v=localStorage.getItem("bpc_theme_preview")||"";return THEMES[v]?v:"";}catch(e){return "";}}
  function themeLive(){const t=themeCfg,n=Date.now();return !!(t&&t.name&&THEMES[t.name]&&n>=Date.parse(t.start)&&(!t.end||n<Date.parse(t.end)));}
  function curTheme(){return themePreview()||(themeLive()?themeCfg.name:"");}
  function themeOn(){return curTheme()==="neon";}
  let themeBgFor="";
  function applyTheme(){
    const k=curTheme(),root=document.documentElement;
    [...root.classList].filter(c=>c.indexOf("theme-")===0).forEach(c=>{if(c!=="theme-"+k)root.classList.remove(c);});
    root.classList.toggle("th-on",!!k);if(k)root.classList.add("theme-"+k);
    const T=THEMES[k];
    if(T&&T.font&&!document.getElementById("thFont-"+k)){const l=document.createElement("link");l.id="thFont-"+k;l.rel="stylesheet";l.href="https://fonts.googleapis.com/css2?family="+T.font+"&display=swap";document.head.appendChild(l);}
    const bg=$("thBg");if(bg&&themeBgFor!==k){bg.innerHTML=T&&T.bg?T.bg():"";themeBgFor=k;}
    const st=$("nnStrip");if(!st)return;
    if(!T){st.classList.add("hidden");return;}
    const c=(themeLive()&&themeCfg.name===k)?themeCfg:{name:k},x=T.strip(c);
    const title=c.text?esc(c.text):x.html||x.big?x.t:esc(x.t);
    if(c.count_at&&k!=="final"){const at=Date.parse(c.count_at);x.s=(x.html||x.big?x.s:esc(x.s))+' · '+esc(c.count_label||"Starts")+(Date.now()<at?' in '+themeLeft(at-Date.now()):' now');x.html=true;}
    st.className="nn-strip th-strip"+(x.big?" big":"");
    st.innerHTML='<b>'+(k==="neon"&&!c.text?"BPC Neon Nights":title)+'</b><span>'+(themeLive()&&themeCfg.name===k?(x.html||x.big?x.s:esc(x.s)):'Preview on this device only')+'</span>';
    if(k==="winter")maybeFireworks();
    if(k==="final"&&c.champion)maybeChampion(c.champion);
  }
  function maybeFireworks(){
    const d=bdNow();if(!(d.getUTCMonth()===0&&d.getUTCDate()===1)&&!(d.getUTCMonth()===11&&d.getUTCDate()===31&&d.getUTCHours()===23&&d.getUTCMinutes()>=55))return;
    if(maybeFireworks.done||fxRMq())return;maybeFireworks.done=true;
    const cv=document.createElement("canvas");cv.className="tw-fw";cv.setAttribute("aria-hidden","true");document.body.appendChild(cv);
    const ctx=cv.getContext("2d"),dpr=Math.min(2,window.devicePixelRatio||1);let W,H,parts=[],t0=performance.now();
    const size=()=>{W=cv.width=innerWidth*dpr;H=cv.height=innerHeight*dpr;};size();
    const cols=["#9fe7ff","#ffffff","#ffd166","#ff7ab3","#7fb2ff"];
    function burst(){const x=W*(.15+Math.random()*.7),y=H*(.12+Math.random()*.35),c=cols[Math.floor(Math.random()*cols.length)];for(let i=0;i<70;i++){const a=Math.random()*Math.PI*2,v=(1.5+Math.random()*3.5)*dpr;parts.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,l:1,c});}}
    let last=0;
    (function frame(t){ctx.globalCompositeOperation="destination-out";ctx.fillStyle="rgba(0,0,0,.18)";ctx.fillRect(0,0,W,H);ctx.globalCompositeOperation="lighter";
      if(t-t0<11000&&t-last>520){burst();last=t;}
      parts.forEach(p=>{p.x+=p.vx;p.y+=p.vy;p.vy+=.04*dpr;p.vx*=.985;p.l-=.012;ctx.globalAlpha=Math.max(0,p.l);ctx.fillStyle=p.c;ctx.fillRect(p.x,p.y,2.4*dpr,2.4*dpr);});
      parts=parts.filter(p=>p.l>0);ctx.globalAlpha=1;
      if(t-t0<13500)requestAnimationFrame(frame);else cv.remove();})(t0);
  }
  function fxRMq(){return !!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);}
  function maybeChampion(name){
    let seen="";try{seen=localStorage.getItem("bpc_champ_seen")||"";}catch(e){}
    if(seen===name)return;
    setTimeout(()=>{
      if(document.querySelector(".fx")||$("view-home").classList.contains("hidden"))return;
      try{localStorage.setItem("bpc_champ_seen",name);}catch(e){}
      fxOpen("fx-champ",'<div class="fx-ch"><svg class="fx-ch-cup" viewBox="-200 -200 400 420" aria-hidden="true"><defs><linearGradient id="chCup" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8a92a1"/><stop offset=".45" stop-color="#ffffff"/><stop offset="1" stop-color="#8a92a1"/></linearGradient></defs><g fill="url(#chCup)"><path d="M-110 -170 H110 C 110 -60 60 0 0 10 C -60 0 -110 -60 -110 -170Z"/><path d="M-110 -150 C -190 -150 -190 -50 -90 -40" fill="none" stroke="url(#chCup)" stroke-width="16"/><path d="M110 -150 C 190 -150 190 -50 90 -40" fill="none" stroke="url(#chCup)" stroke-width="16"/><rect x="-18" y="8" width="36" height="110"/><path d="M-90 118 H90 L110 200 H-110Z"/></g></svg>'
        +fxConfetti(50,["#ffffff","#cfd5df","#ffd166","#9aa3b2"])+'<small>Champions</small><h2>'+esc(name)+'</h2><p>Final Night winners. Congratulations from BPC.</p><button type="button" class="fx-btn" data-fx-close data-fx-focus>Celebrate</button></div>',{label:"Champions: "+name});
    },1600);
  }
  async function loadTheme(){
    if(!client)return;
    try{
      const {data}=await client.from("site_content").select("value").eq("key","theme").maybeSingle();
      themeCfg=(data&&data.value&&data.value.name)?data.value:null;
      try{if(themeCfg)localStorage.setItem("bpc_theme",JSON.stringify(themeCfg));else localStorage.removeItem("bpc_theme");}catch(e){}
    }catch(e){console.warn(e);}
    applyTheme();
  }
  setTimeout(()=>{applyTheme();loadTheme();},0);
  setInterval(applyTheme,60000);
  // ---- admin ----
  function dtLocal(iso){if(!iso)return "";const d=new Date(iso);const p=n=>String(n).padStart(2,"0");return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+"T"+p(d.getHours())+":"+p(d.getMinutes());}
  let themeSel="neon";
  let themeHidden=[],themeShowRemoved=false;
  async function loadThemeHidden(){
    try{const {data}=await client.from("site_content").select("value").eq("key","theme_hidden").maybeSingle();themeHidden=(data&&data.value&&Array.isArray(data.value.list))?data.value.list:[];}catch(e){}
  }
  async function saveThemeHidden(list,msg){
    const {error}=await client.from("site_content").upsert({key:"theme_hidden",value:{list},updated_at:new Date().toISOString(),updated_by:state.session.user.id});
    if(error){status("themeStatus",error.message,"error");return;}
    themeHidden=list;if(themeHidden.includes(themeSel))themeSel=Object.keys(THEMES).find(k=>!themeHidden.includes(k))||"neon";
    themePickRender();status("themeStatus",msg,"success");
  }
  function themePickRender(){
    const box=$("themePick");if(!box)return;
    const live=themeLive()?themeCfg.name:"";
    const keys=Object.keys(THEMES).filter(k=>!themeHidden.includes(k));
    box.innerHTML=keys.map(k=>'<div class="th-card th-sw-'+k+(k===themeSel?' on':'')+'"><label><input type="radio" name="themePickR" value="'+k+'"'+(k===themeSel?' checked':'')+'><span class="th-sw" aria-hidden="true"></span><b>'+THEMES[k].label+(k===live?' <em class="th-live">On now</em>':'')+'</b><small>'+THEMES[k].desc+'</small></label>'+(k===live?'':'<button type="button" class="th-del" data-del="'+k+'" aria-label="Remove '+THEMES[k].label+'">Remove</button>')+'</div>').join("")
      +(themeHidden.length?'<div class="th-removed"><button type="button" class="text-button" id="themeRemovedToggle">'+(themeShowRemoved?'Hide removed themes':'Removed themes ('+themeHidden.length+')')+'</button>'+(themeShowRemoved?'<ul>'+themeHidden.filter(k=>THEMES[k]).map(k=>'<li>'+THEMES[k].label+' <button type="button" class="secondary" data-restore="'+k+'">Restore</button></li>').join("")+'</ul>':'')+'</div>':'');
    box.querySelectorAll("input").forEach(r=>r.addEventListener("change",()=>{themeSel=r.value;themePickRender();}));
    box.querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",()=>{
      const k=b.dataset.del;
      if(!confirm("Remove the "+THEMES[k].label+" theme from this list? You can restore it later from Removed themes."))return;
      saveThemeHidden(themeHidden.concat(k),THEMES[k].label+" removed.");
    }));
    box.querySelectorAll("[data-restore]").forEach(b=>b.addEventListener("click",()=>saveThemeHidden(themeHidden.filter(x=>x!==b.dataset.restore),THEMES[b.dataset.restore].label+" restored.")));
    const tg=$("themeRemovedToggle");if(tg)tg.addEventListener("click",()=>{themeShowRemoved=!themeShowRemoved;themePickRender();});
    $("themeFinal").classList.toggle("hidden",themeSel!=="final");
    $("themeCount").classList.toggle("hidden",themeSel==="final");
  }
  function themeAdminRender(){
    const f=$("themeForm");if(!f)return;
    const c=themeCfg;
    if(c){themeSel=c.name;$("themeStart").value=dtLocal(c.start);$("themeEnd").value=c.end?dtLocal(c.end):"";$("themeText").value=c.text||"";
      $("themeTeamA").value=c.team_a||"";$("themeTeamB").value=c.team_b||"";$("themeFinalAt").value=c.final_at?dtLocal(c.final_at):"";$("themeChampion").value=c.champion||"";$("themeCountAt").value=c.count_at?dtLocal(c.count_at):"";$("themeCountLabel").value=c.count_label||"";}
    themePickRender();
    const fmt=iso=>new Date(iso).toLocaleString(undefined,{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
    const L=c&&THEMES[c.name]?THEMES[c.name].label:"";
    $("themeNow").textContent=!c?"No theme scheduled. The site uses its normal design.":themeLive()?L+" is on now. "+(c.end?"It ends "+fmt(c.end)+".":"It stays on until you press End now."):Date.now()<Date.parse(c.start)?L+" starts "+fmt(c.start)+(c.end?" and ends "+fmt(c.end)+".":" and stays on until you press End now."):"The last theme ended "+fmt(c.end)+". The site uses its normal design.";
    $("themePreview").textContent=themePreview()?"Stop preview":"Preview on this device";
  }
  async function saveTheme(value,msg){
    const {error}=await client.from("site_content").upsert({key:"theme",value,updated_at:new Date().toISOString(),updated_by:state.session.user.id});
    if(error){status("themeStatus",error.message,"error");return;}
    themeCfg=value&&value.name?value:null;
    try{if(themeCfg)localStorage.setItem("bpc_theme",JSON.stringify(themeCfg));else localStorage.removeItem("bpc_theme");}catch(e){}
    applyTheme();themeAdminRender();status("themeStatus",msg,"success");
  }
  if($("themeForm")){
    themePickRender();
    $("themeForm").addEventListener("submit",async e=>{
      e.preventDefault();
      const s0=new Date($("themeStart").value),e0=new Date($("themeEnd").value),noEnd=!$("themeEnd").value;
      if(isNaN(s0)){status("themeStatus","Choose a start date.","error");return;}
      if(!noEnd&&(isNaN(e0)||e0<=s0)){status("themeStatus","The end must be after the start.","error");return;}
      const v={name:themeSel,start:s0.toISOString(),end:noEnd?null:e0.toISOString()};
      const tx=$("themeText").value.trim();if(tx)v.text=tx;
      if(themeSel!=="final"){const ca=$("themeCountAt").value,cl=$("themeCountLabel").value.trim();if(ca&&!isNaN(new Date(ca))){v.count_at=new Date(ca).toISOString();if(cl)v.count_label=cl;}}
      if(themeSel==="final"){const a=$("themeTeamA").value.trim(),b=$("themeTeamB").value.trim(),fa=$("themeFinalAt").value,ch=$("themeChampion").value.trim();
        if(a)v.team_a=a;if(b)v.team_b=b;if(fa&&!isNaN(new Date(fa)))v.final_at=new Date(fa).toISOString();if(ch)v.champion=ch;}
      await saveTheme(v,THEMES[themeSel].label+(noEnd?" saved. It stays on until you press End now.":" saved. Everyone sees it between these dates."));
    });
    $("themeEndNow").addEventListener("click",async()=>{
      if(!themeCfg){status("themeStatus","No theme is scheduled.","error");return;}
      await saveTheme({},"Theme ended. The normal design is back for everyone.");
    });
    $("themePreview").addEventListener("click",()=>{
      try{if(themePreview())localStorage.removeItem("bpc_theme_preview");else localStorage.setItem("bpc_theme_preview",themeSel);}catch(e){}
      applyTheme();themeAdminRender();
      status("themeStatus",themePreview()?"Previewing "+THEMES[themePreview()].label+" on this device only.":"Preview off.","success");
    });
  }

  // ================= Live Dhaka sky on the Home stadium =================
  function dhakaSun(){
    const lat=23.8103*Math.PI/180,lng=90.4125,d=new Date(Date.now()+6*3600e3),y=d.getUTCFullYear(),doy=Math.floor((Date.UTC(y,d.getUTCMonth(),d.getUTCDate())-Date.UTC(y,0,0))/864e5);
    const g=2*Math.PI/365*(doy-1),eq=229.18*(0.000075+0.001868*Math.cos(g)-0.032077*Math.sin(g)-0.014615*Math.cos(2*g)-0.040849*Math.sin(2*g));
    const dec=0.006918-0.399912*Math.cos(g)+0.070257*Math.sin(g)-0.006758*Math.cos(2*g)+0.000907*Math.sin(2*g)-0.002697*Math.cos(3*g)+0.00148*Math.sin(3*g);
    const noon=720-4*lng-eq+360,ha=Math.acos((Math.cos(90.833*Math.PI/180)-Math.sin(lat)*Math.sin(dec))/(Math.cos(lat)*Math.cos(dec)))*180/Math.PI*4;
    return {rise:noon-ha,set:noon+ha,now:d.getUTCHours()*60+d.getUTCMinutes()+d.getUTCSeconds()/60};
  }
  function skyPhase(){
    const {rise,set,now}=dhakaSun();
    const p=now<rise-50||now>set+60?"night":now<rise+40?"dawn":now<set-70?"day":now<set-8?"golden":"dusk";
    return {p,rise,set,now};
  }
  function applySky(){
    const hero=document.querySelector(".home-hero.sdm-hero");if(!hero)return;
    const q=window.__SKY||skyPhase(),art=hero.querySelector(".sdm-art");
    ["night","dawn","day","golden","dusk"].forEach(k=>hero.classList.toggle("sky-"+k,q.p===k));
    hero.dataset.sky=q.p;
    if(!art)return;
    let orb=art.querySelector(".sdm-orb");
    const stars=art.querySelector('g[opacity=".55"]');if(stars)stars.classList.add("sdm-stars");
    if(!orb){art.insertAdjacentHTML("afterbegin",'<defs><radialGradient id="skySunG"><stop offset="0" stop-color="#fff7d6"/><stop offset=".45" stop-color="#ffd36b"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient><radialGradient id="skyMoonG"><stop offset="0" stop-color="#f4f7ff"/><stop offset=".55" stop-color="#dfe6f7"/><stop offset="1" stop-color="#dfe6f7" stop-opacity="0"/></radialGradient></defs><g class="sdm-orb"><circle class="orb-glow" r="70"/><circle class="orb-core" r="24"/></g>');orb=art.querySelector(".sdm-orb");}
    // sun travels rise->set, moon set->rise; arc across the sky
    const night=q.now<q.rise||q.now>q.set;
    let t;if(!night)t=(q.now-q.rise)/(q.set-q.rise);else{const len=1440-(q.set-q.rise);t=((q.now-q.set+1440)%1440)/len;}
    const x=1150-t*1100,y=150-Math.sin(Math.PI*t)*130;
    orb.setAttribute("transform","translate("+x.toFixed(1)+" "+y.toFixed(1)+")");
    orb.classList.toggle("moon",night);
  }
  setInterval(applySky,5*60e3);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)applySky();});

  // ================= Parallax depth on Home =================
  let pxRaf=0;
  function parallax(){
    pxRaf=0;
    const on=document.body.dataset.view==="home"&&!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);
    document.documentElement.style.setProperty("--sy",on?Math.min(1600,window.scrollY).toFixed(0):"0");
  }
  window.addEventListener("scroll",()=>{if(!pxRaf)pxRaf=requestAnimationFrame(parallax);},{passive:true});

  // ================= 3D foil tilt (mouse, touch drag and phone motion) =================
  const tiltCards=new Set();let tiltMotion=false;
  function tiltSet(el,x,y){ // x,y in -0.5..0.5
    el.style.setProperty("--rx",(-y*14).toFixed(2)+"deg");el.style.setProperty("--ry",(x*18).toFixed(2)+"deg");
    el.style.setProperty("--mx",(50+x*90).toFixed(1)+"%");el.style.setProperty("--my",(50+y*90).toFixed(1)+"%");
    el.style.setProperty("--hl",Math.min(1,Math.hypot(x,y)*2.2).toFixed(2));
  }
  function tiltify(el){
    if(!el||el.dataset.tilt)return;el.dataset.tilt="1";el.classList.add("holo");
    if(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    tiltCards.add(el);
    el.addEventListener("pointermove",e=>{if(e.pointerType==="touch"&&tiltMotion)return;const r=el.getBoundingClientRect();tiltSet(el,(e.clientX-r.left)/r.width-.5,(e.clientY-r.top)/r.height-.5);});
    el.addEventListener("pointerleave",()=>tiltSet(el,0,0));
    el.addEventListener("pointerup",e=>{if(e.pointerType==="touch")setTimeout(()=>{if(!tiltMotion)tiltSet(el,0,0);},600);});
    startTiltMotion(false);
  }
  function onOrient(e){
    if(e.beta==null)return;tiltMotion=true;
    const x=Math.max(-.5,Math.min(.5,(e.gamma||0)/40)),y=Math.max(-.5,Math.min(.5,((e.beta||0)-45)/40));
    tiltCards.forEach(el=>{if(!el.isConnected){tiltCards.delete(el);return;}tiltSet(el,x,y);});
  }
  function startTiltMotion(fromTap){
    if(startTiltMotion.on||!("DeviceOrientationEvent" in window))return;
    const D=window.DeviceOrientationEvent;
    if(typeof D.requestPermission==="function"){ // iPhone: needs a tap
      if(!fromTap)return;
      D.requestPermission().then(r=>{if(r==="granted"){startTiltMotion.on=true;window.addEventListener("deviceorientation",onOrient);}}).catch(()=>{});
      return;
    }
    startTiltMotion.on=true;window.addEventListener("deviceorientation",onOrient);
  }
  document.addEventListener("click",e=>{if(e.target.closest(".holo"))startTiltMotion(true);});

  // ================= Stat hexagon (FIFA style radar) =================
  function hexHtml(R,name){
    const cx=150,cy=150,rad=104,ang=i=>(-90+i*60)*Math.PI/180,pt=(i,f)=>[cx+Math.cos(ang(i))*rad*f,cy+Math.sin(ang(i))*rad*f];
    const ring=f=>R.a.map((_,i)=>pt(i,f).map(v=>v.toFixed(1)).join(",")).join(" ");
    const vals=R.a.map(x=>R.n?Math.max(.08,(x[1]-20)/79):0);
    const poly=vals.map((f,i)=>pt(i,f).map(v=>v.toFixed(1)).join(",")).join(" ");
    const NAMES={ATT:"Attack",DEF:"Defence",WIN:"Win rate",FRM:"Form",EXP:"Experience",CLT:"Clutch"};
    const labels=R.a.map((x,i)=>{const p=pt(i,1.24);return '<g class="hx-l" style="--i:'+i+'"><text x="'+p[0].toFixed(1)+'" y="'+(p[1]-4).toFixed(1)+'" text-anchor="middle" class="hx-k">'+x[0]+'</text><text x="'+p[0].toFixed(1)+'" y="'+(p[1]+13).toFixed(1)+'" text-anchor="middle" class="hx-v">'+(R.n?x[1]:"–")+'</text></g>';}).join("");
    return '<section class="pf-card pf-hex tier-'+R.tier.k+'"><h3>Attribute hexagon <small>'+(R.n?'overall '+R.ovr:'rated after 5 matches')+'</small></h3>'
      +'<div class="hx-wrap"><svg class="hx" viewBox="-20 -10 340 330" role="img" aria-label="'+esc(name)+' attributes: '+R.a.map(x=>NAMES[x[0]]+' '+(R.n?x[1]:'unrated')).join(", ")+'">'
      +'<g class="hx-grid">'+[1,.75,.5,.25].map(f=>'<polygon points="'+ring(f)+'"/>').join("")+R.a.map((_,i)=>{const p=pt(i,1);return '<line x1="'+cx+'" y1="'+cy+'" x2="'+p[0].toFixed(1)+'" y2="'+p[1].toFixed(1)+'"/>';}).join("")+'</g>'
      +'<polygon class="hx-shape" points="'+poly+'"/>'+vals.map((f,i)=>{const p=pt(i,f);return '<circle class="hx-dot" style="--i:'+i+'" cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="4.5"/>';}).join("")
      +labels+'</svg>'
      +'<ul class="hx-list">'+R.a.map(x=>'<li><span>'+NAMES[x[0]]+'</span><b>'+(R.n?x[1]:"–")+'</b><i style="--v:'+(R.n?x[1]:0)+'"></i></li>').join("")+'</ul></div></section>';
  }
  function bindHex(root){
    const h=root.querySelector(".pf-hex");if(!h)return;
    if(!("IntersectionObserver" in window)){h.classList.add("in");return;}
    const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){h.classList.add("in");io.disconnect();}},{threshold:.3});io.observe(h);
  }

  // ================= Moments: Player of the Month reveal, submit celebration, badge unlocks =================
  const fxRM=()=>!!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);
  function fxOpen(cls,html,opt){
    opt=opt||{};
    const el=document.createElement("div");el.className="fx "+cls;el.setAttribute("role","dialog");el.setAttribute("aria-modal","true");
    if(opt.label)el.setAttribute("aria-label",opt.label);
    el.innerHTML=html;document.body.appendChild(el);
    const back=document.activeElement;let timer=null;
    const key=e=>{if(e.key==="Escape")close();};
    function close(){
      if(!el.isConnected||el.classList.contains("out"))return;
      if(timer)clearTimeout(timer);document.removeEventListener("keydown",key);
      el.classList.add("out");
      setTimeout(()=>{el.remove();if(back&&back.focus&&document.contains(back))back.focus();if(opt.onClose)opt.onClose();},fxRM()?0:240);
    }
    document.addEventListener("keydown",key);
    el.addEventListener("click",e=>{if(e.target===el||e.target.closest("[data-fx-close]"))close();});
    requestAnimationFrame(()=>requestAnimationFrame(()=>el.classList.add("in")));
    if(opt.autoMs)timer=setTimeout(close,opt.autoMs);
    const f=el.querySelector("[data-fx-focus]");if(f)setTimeout(()=>f.focus({preventScroll:true}),60);
    return {el,close};
  }
  function fxConfetti(n,colors){
    if(fxRM())return "";
    let h='<div class="fx-conf" aria-hidden="true">';
    for(let i=0;i<n;i++){const a=Math.random()*Math.PI*2,d=120+Math.random()*190;
      h+='<i style="--x:'+Math.round(Math.cos(a)*d)+'px;--y:'+Math.round(Math.sin(a)*d-60)+'px;--r:'+Math.round(Math.random()*720-360)+'deg;--d:'+Math.round(Math.random()*160)+'ms;background:'+colors[i%colors.length]+'"></i>';}
    return h+'</div>';
  }

  // ---- 1. Submit celebration ----
  function celebrateSubmit(pg,og){
    const win=pg>og,draw=pg===og,rm=fxRM();
    const thK=curTheme(),thS=thK&&THEMES[thK].sub,thSub=thS?(win?thS.win:draw?thS.draw:thS.loss)||null:null,thDark=!!(thSub&&!win&&!draw&&(thK==="neon"||THEMES[thK].dark));
    const net='<g class="fx-net" stroke="#ffffff" stroke-opacity=".38" stroke-width="1.2">'
      +Array.from({length:13},(_,i)=>'<line x1="'+(40+i*18.3)+'" y1="34" x2="'+(52+i*16.5)+'" y2="128"/>').join("")
      +Array.from({length:6},(_,i)=>'<line x1="'+(40+i*2)+'" y1="'+(34+i*18.8)+'" x2="'+(260-i*2)+'" y2="'+(34+i*18.8)+'"/>').join("")+'</g>';
    const ball='<g class="fx-ball"><circle r="11" fill="#fff"/><g transform="translate(-11 -11) scale(.9167)" color="#0a1530"><svg width="24" height="24" viewBox="0 0 24 24"><use href="#i-ball"/></svg></g>'
      +(rm?'':'<animateMotion dur="0.9s" begin="0.15s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".25 .6 .3 1" path="M30 168 Q 60 40 168 96"/><animateTransform attributeName="transform" type="rotate" additive="sum" from="0" to="540" dur="0.9s" begin="0.15s" fill="freeze"/>')+'</g>';
    const goal='<svg class="fx-goal-svg" viewBox="0 0 300 180" aria-hidden="true">'
      +'<ellipse cx="150" cy="150" rx="150" ry="18" fill="#13a46b" fill-opacity=".25"/>'+net
      +'<path d="M40 130 V30 H260 V130" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
      +(rm?'<g transform="translate(168 96)">'+ball+'</g>':ball)+'</svg>';
    const tick='<svg class="fx-tick" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="42" fill="none" stroke="#ffffff22" stroke-width="6"/><circle class="fx-tick-c" cx="48" cy="48" r="42" fill="none" stroke="#f6b73c" stroke-width="6" stroke-linecap="round" pathLength="100"/><path class="fx-tick-p" d="M30 50 L43 62 L67 36" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" pathLength="100"/></svg>';
    const html='<div class="fx-sub-box'+(win?' win':'')+'">'
      +(win?goal+fxConfetti(26,["#f6b73c","#ffffff","#13a46b","#7fb2ff"]):thDark?'':tick)
      +(thS&&thS.pre&&!fxRM()?'<div class="th-pre" aria-hidden="true">'+thS.pre+'</div>':'')
      +(thSub?'<h2 class="nn-mission th-mission'+(thDark?' wasted':'')+'">'+thSub[0]+'</h2>'+(thSub[1]?'<em class="nn-respect">'+thSub[1]+'</em>':''):'<h2>'+(win?'GOAL!':'Result sent')+'</h2>')
      +'<p><b>'+pg+' – '+og+'</b> '+(win?'win':draw?'draw':'result')+' submitted. It counts once an admin approves it.</p>'
      +'<button type="button" class="fx-btn" data-fx-close data-fx-focus>Done</button></div>';
    fxOpen("fx-sub"+(thDark?" nn-wasted":"")+(thK?" fxt-"+thK:""),html,{autoMs:win?4200:2600,label:win?"Goal! Result submitted":"Result submitted"});
  }

  // ---- 2. Player of the Month pack reveal ----
  const FX_TIER={icon:["#b993ff","#f6b73c"],gold:["#f6b73c","#ffe48f"],silver:["#c9d3e6","#ffffff"],bronze:["#e0a370","#ffd7b3"],rookie:["#7fb2ff","#d6e6ff"]};
  function prevMonthOf(m){const d=new Date(m+"-01T12:00:00");d.setMonth(d.getMonth()-1);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");}
  const potmCache={};
  async function potmData(month){
    if(potmCache[month])return potmCache[month];
    const [lb,cb]=await Promise.all([client.rpc("get_leaderboard",{p_month:monthDate(month)}),client.rpc("get_cobeg_match_totals",{p_month:monthDate(month)}),ensureAvatars()]);
    const rows=(lb.data||[]).filter(r=>Number(r.matches_played)>0).sort((a,b)=>Number(a.rank)-Number(b.rank));
    if(!rows.length)return null;
    const tot={};(cb.data||[]).forEach(r=>{tot[r.player_id]=Number(r.total_mp_vs_cobeg_xi)||0;});
    const elig=rows.find(r=>r.award_eligible&&(tot[r.player_id]||0)>=awRules(month).cobeg);
    const p=elig||rows[0];
    const m=await client.rpc("get_player_matches",{p_player:p.player_id});
    const all=(m.data||[]).map(r=>({...r,gf:Number(r.gf),ga:Number(r.ga)}));
    return potmCache[month]={p,R:pcRating(all),award:!!elig,month};
  }
  async function showPotm(month){
    if(!client)return;
    let d=null;try{d=await potmData(month);}catch(e){console.warn(e);}
    if(!d){toast("No Player of the Month for that month yet.");return;}
    const {p,R}=d,col=FX_TIER[R.tier.k]||FX_TIER.gold,rm=fxRM();
    const label=new Date(month+"-01T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
    const title=d.award?"Player of the Month":"Top of the table";
    const crest=($("siteLogo")&&$("siteLogo").src)||"icons/icon-192.png";
    const front='<div class="fx-face fx-front"><div class="fx-c-top"><div class="fx-ovr"><b data-ovr="'+(R.n?R.ovr:0)+'">'+(rm&&R.n?R.ovr:R.n?0:"–")+'</b><span>OVR</span></div><div class="fx-c-tier"><em>'+esc(R.tier.n)+'</em><small>#'+p.rank+' in the table</small></div></div>'
      +avBig(p.player_name,p.player_id,"fx-av")+'<h3 class="fx-name">'+esc(p.player_name)+'</h3>'
      +'<ul class="fx-attrs">'+R.a.map((x,i)=>'<li style="--i:'+i+'"><b>'+(R.n?x[1]:"–")+'</b><span>'+x[0]+'</span></li>').join("")+'</ul>'
      +'<dl class="fx-month"><div><dt>Points</dt><dd>'+p.points+'</dd></div><div><dt>Record</dt><dd>'+p.wins+'-'+p.draws+'-'+p.losses+'</dd></div><div><dt>Goals</dt><dd>'+p.goals_for+'</dd></div></dl></div>';
    const backFace='<div class="fx-face fx-back"><img src="'+esc(crest)+'" alt=""><b>'+title+'</b><small>'+esc(label)+'</small></div>';
    const html='<div class="fx-pk" style="--c1:'+col[0]+';--c2:'+col[1]+'">'
      +'<div class="fx-rays" aria-hidden="true"></div><div class="fx-flash" aria-hidden="true"></div>'
      +'<p class="fx-pk-head">'+title+'<span>'+esc(label)+'</span></p>'
      +'<button type="button" class="fx-card" data-fx-open aria-label="Open the card"><span class="fx-inner">'+backFace+front+'</span></button>'
      +'<p class="fx-hint">Tap the card to open</p>'
      +'<div class="fx-acts"><button type="button" class="fx-btn" data-fx-profile>View profile</button><button type="button" class="fx-btn ghost" data-fx-close>Close</button></div>'
      +'<div class="fx-conf-slot"></div></div>';
    const fx=fxOpen("fx-potm",html,{label:title+", "+label});
    const el=fx.el,stage=el.querySelector(".fx-pk"),card=el.querySelector("[data-fx-open]");
    let opened=false,auto=null;
    const open=()=>{
      if(opened)return;opened=true;if(auto)clearTimeout(auto);
      card.setAttribute("aria-label",p.player_name+", overall "+(R.n?R.ovr:"unrated")+", "+R.tier.n);
      if(rm){stage.classList.add("s3","done");tiltify(card);return;}
      stage.classList.add("s2");
      setTimeout(()=>{stage.classList.add("s3");el.querySelector(".fx-conf-slot").innerHTML=fxConfetti(40,[col[0],col[1],"#ffffff","#f6b73c"]);
        const b=el.querySelector("[data-ovr]"),to=Number(b.dataset.ovr)||0,t0=performance.now();
        if(to){const step=t=>{const k=Math.min(1,(t-t0)/900);b.textContent=Math.round(to*(1-Math.pow(1-k,3)));if(k<1)requestAnimationFrame(step);};requestAnimationFrame(step);}
      },rm?0:900);
      setTimeout(()=>{stage.classList.add("done");tiltify(card);const v=el.querySelector("[data-fx-profile]");if(v)v.focus({preventScroll:true});},1900);
    };
    card.addEventListener("click",open);
    card.focus({preventScroll:true});
    auto=setTimeout(open,rm?0:2200);
    el.querySelector("[data-fx-profile]").addEventListener("click",()=>{fx.close();openPlayer(p.player_id);});
  }
  function maybeAutoPotm(){
    if(!client)return;
    const day=Number(bdToday().slice(8,10)),pm=prevMonthOf(monthNow);
    if(day>7)return;
    let seen="";try{seen=localStorage.getItem("bpc_potm_seen")||"";}catch(e){}
    if(seen===pm)return;
    setTimeout(async()=>{
      if($("view-home").classList.contains("hidden")||document.querySelector(".fx"))return;
      try{const d=await potmData(pm);if(!d)return;}catch(e){return;}
      if($("view-home").classList.contains("hidden")||document.querySelector(".fx"))return;
      try{localStorage.setItem("bpc_potm_seen",pm);}catch(e){}
      showPotm(pm);
    },1400);
  }
  function setupPotmButton(){
    const b=$("potmReplay");if(!b)return;
    const pm=prevMonthOf(monthNow);
    b.querySelector("span").textContent=new Date(pm+"-01T12:00:00").toLocaleDateString(undefined,{month:"long"})+" Player of the Month";
    b.addEventListener("click",()=>showPotm(pm));
  }
  setupPotmButton();

  // ---- 3. Badge unlocks ----
  let badgeQueue=[],badgeShowing=false,badgeBusy=false;
  function badgeCelebrate(all){
    if(!state.player)return;
    const on=pfBadges(all).defs.filter(d=>d[3]>=d[4]);
    const key="bpc_badges_"+state.player.id;let prev=null;
    try{prev=JSON.parse(localStorage.getItem(key)||"null");}catch(e){}
    try{localStorage.setItem(key,JSON.stringify(on.map(d=>d[1])));}catch(e){}
    if(!Array.isArray(prev))return; // first visit on this device: remember quietly
    on.filter(d=>!prev.includes(d[1])).forEach(d=>{if(!badgeQueue.some(q=>q[1]===d[1]))badgeQueue.push(d);});
    nextBadge();
  }
  function nextBadge(){
    if(badgeShowing||!badgeQueue.length||document.querySelector(".fx"))return;
    const d=badgeQueue.shift();badgeShowing=true;
    const left=badgeQueue.length;
    fxOpen("fx-badge",'<div class="fx-bdg"><div class="fx-medal"><span class="fx-shine" aria-hidden="true"></span>'+d[0]+'</div>'+fxConfetti(18,["#f6b73c","#ffe48f","#ffffff"])
      +'<small>Badge unlocked</small><h2>'+esc(d[1])+'</h2><p>'+esc(d[2])+'</p><button type="button" class="fx-btn" data-fx-close data-fx-focus>'+(left?'Next badge':'Nice')+'</button></div>',
      {label:"Badge unlocked: "+d[1],onClose:()=>{badgeShowing=false;setTimeout(nextBadge,250);}});
  }
  async function checkMyBadges(){
    if(!client||!state.player||badgeBusy)return;badgeBusy=true;
    try{const r=await client.rpc("get_player_matches",{p_player:state.player.id});if(!r.error)badgeCelebrate((r.data||[]).map(x=>({...x,gf:Number(x.gf),ga:Number(x.ga)})));}
    catch(e){console.warn(e);}finally{badgeBusy=false;}
  }

  // ---- BPC Houses ----
  let hsCache=null;
  const HS_SETS={
    "Brahmanbaria pride":[["Titas Titans","#2459e8","Rule the river"],["Ashuganj Thunder","#f6b73c","Power every match"],["Kasba Kings","#d33b45","Bow to the crown"],["Akhaura Warriors","#13a46b","Never back down"]],
    "Game feel":[["Blaze","#e8791f","Burn bright"],["Storm","#3b6fe0","Strike fast"],["Phantom","#8a4fff","Unseen, unbeaten"],["Titan","#13a46b","Built different"]],
    "Bengal feel":[["Royal Tigers","#e8791f","Fear the stripes"],["Padma Panthers","#364152","Silent and deadly"],["Meghna Hawks","#2459e8","Eyes on the prize"],["Jamuna Lions","#f6b73c","Pride of the club"]]
  };
  const HS_COLORS=["#2459e8","#f6b73c","#d33b45","#13a46b","#8a4fff","#e8791f"];
  async function houseData(month,force){
    const key=month||"";
    if(!force&&hsCache&&hsCache.key===key&&Date.now()-hsCache.at<45000)return hsCache.data;
    const {data,error}=await client.rpc("get_house_bundle",{p_month:month?month+"-01":null});
    if(error)throw error;
    hsCache={key,at:Date.now(),data};return data;
  }
  async function houseMap(){
    if(!client)return null;
    const d=await houseData("");
    if(!d||!d.enabled)return null;
    const m={};(d.houses||[]).forEach(hh=>(hh.roster||[]).forEach(p=>{m[p.player_id]={id:hh.id,name:hh.name,color:hh.color};}));
    return m;
  }
  const hsDot=(m,id)=>m&&m[id]?'<i class="hs-dot" style="--hc:'+esc(m[id].color)+'" title="'+esc(m[id].name)+'"></i>':'';
  const hsChip=(m,id)=>m&&m[id]?'<button type="button" class="hs-chip" data-house-open style="--hc:'+esc(m[id].color)+'"><i></i>'+esc(m[id].name)+'</button>':'';
  function hsCard(x,i,max,leader){
    return '<article class="hs-card'+(leader?' lead':'')+'" style="--hc:'+esc(x.color)+'"><span class="hs-pos">'+(i+1)+'</span><div class="hs-top"><b>'+esc(x.name)+'</b>'+(leader?'<em>Leading</em>':'')+'</div>'+(x.motto?'<small>'+esc(x.motto)+'</small>':'')+'<div class="hs-pts"><strong>'+x.points+'</strong><span>pts</span></div><div class="hs-bar"><i style="width:'+(max?Math.round(x.points/max*100):0)+'%"></i></div><div class="hs-meta"><span>'+x.members+' players</span><span>'+x.avg+' per player</span><span>'+x.months_won+' month'+(x.months_won===1?'':'s')+' won</span></div></article>';
  }
  async function loadHomeHouses(){
    const box=$("homeHouses");if(!box||!client)return;
    try{
      let d=await houseData("");
      if(!d||!d.enabled||!d.houses||d.houses.length<2){box.classList.add("hidden");return;}
      if(d.unassigned>0){const r=await client.rpc("house_sync");if(!r.error&&r.data>0)d=await houseData("",true);}
      const hs=d.houses,max=Math.max(1,...hs.map(x=>x.points));
      const tied=hs.length>1&&hs[0].points===hs[1].points;
      const label=new Date(d.month+"T12:00:00").toLocaleDateString(undefined,{month:"long",year:"numeric"});
      box.innerHTML='<div class="hl-head"><h2>BPC House Cup</h2><span class="hl-links"><button type="button" class="hl-link" data-house-open>House page</button></span></div><p class="hs-sub">'+esc(label)+' · house points are the combined points of each house\'s players.</p><div class="hs-grid">'+hs.map((x,i)=>hsCard(x,i,max,i===0&&x.points>0&&!tied)).join("")+'</div>';
      box.classList.remove("hidden");
    }catch(e){console.warn(e);box.classList.add("hidden");}
  }
  async function loadHousesPage(){
    const box=$("housesPage");if(!box||!client)return;
    const month=(box.dataset.month)||monthNow;
    box.innerHTML=skel("cards");
    try{
      await ensureAvatars();
      const d=await houseData(month,true);
      if(!d||!d.enabled||!d.houses||!d.houses.length){box.innerHTML='<div class="h2h-empty"><b>No House Cup yet.</b><span>The houses have not been set up. Check back soon.</span></div>';return;}
      const hs=d.houses,max=Math.max(1,...hs.map(x=>x.points));
      const tied=hs.length>1&&hs[0].points===hs[1].points;
      const myId=state.player&&state.player.id;
      const roster=x=>'<div class="hs-roster">'+(x.roster.length?x.roster.map((p,j)=>'<button type="button" class="hs-pl'+(myId&&p.player_id===myId?' me':'')+'" data-player="'+esc(p.player_id)+'">'+avBig(p.name,p.player_id,"hs-av")+'<span class="hs-nm">'+esc(p.name)+(j===0&&p.points>0?' <em>Top</em>':'')+'</span><span class="hs-pp">'+p.points+'<small> pts · '+p.matches+' P</small></span></button>').join(""):'<p class="small">No players yet.</p>')+'</div>';
      const derby=d.derby||[];
      box.innerHTML='<div class="section-head"><p class="eyebrow">HOUSE CUP</p><h2>BPC Houses</h2><p>Each house\'s points are the combined counted points of its players this month. '+(d.best_n>0?"Only each house's best "+d.best_n+" players count. ":"")+'Matches still count for the individual leaderboard exactly as before.</p></div>'+
        '<div class="hs-bar-row"><label class="small">Month<input type="month" id="hsMonth" value="'+esc(month)+'" max="'+esc(monthNow)+'"></label></div>'+
        '<div class="hs-grid hs-grid-page">'+hs.map((x,i)=>hsCard(x,i,max,i===0&&x.points>0&&!tied)).join("")+'</div>'+
        '<div class="hs-houses">'+hs.map(x=>'<section class="pf-card hs-hcard" style="--hc:'+esc(x.color)+'"><h3><i class="hs-dot" style="--hc:'+esc(x.color)+'"></i>'+esc(x.name)+' <small>'+x.members+' players</small></h3>'+roster(x)+'</section>').join("")+'</div>'+
        '<section class="pf-card pf-wide"><h3>House v house <small>matches between players of different houses, each game counted once</small></h3>'+(derby.length?'<div class="hs-derby">'+derby.map(y=>'<div class="hs-dv"><span class="a" style="--hc:'+esc(y.a.color)+'">'+esc(y.a.name)+'</span><b>'+y.a_wins+' – '+y.draws+' – '+y.b_wins+'</b><span class="b" style="--hc:'+esc(y.b.color)+'">'+esc(y.b.name)+'</span><small>'+y.played+' played · goals '+y.a_goals+'–'+y.b_goals+'</small></div>').join("")+'</div>':'<p class="pf-none">No matches between different houses this month yet.</p>')+'</section>'+
        infoTip('Months won counts the completed months since the cup started where one house finished clear on top.','How months are won');
      $("hsMonth").addEventListener("change",e=>{box.dataset.month=e.target.value||monthNow;loadHousesPage();});
    }catch(e){console.warn(e);box.innerHTML='<div class="h2h-empty"><b>Could not load the houses.</b><span>Please try again.</span></div>';}
  }
  document.addEventListener("click",e=>{
    if(e.target.closest("[data-house-open]")){e.preventDefault();$("housesPage").dataset.month="";showView("houses");}
  });
  // admin
  async function loadHousesAdmin(){
    const box=$("housesAdmin");if(!box||!client||!state.isAdmin)return;
    box.innerHTML=skel("cards");
    let d;try{d=await houseData("",true);}catch(e){box.innerHTML='<p class="small">Could not load houses: '+esc(e.message||e)+'</p>';return;}
    const hs=(d&&d.houses)||[];
    const row=(x,i)=>'<div class="hsa-row" data-id="'+esc(x?x.id:"")+'"><input type="color" class="hsa-c" value="'+esc(x?x.color:HS_COLORS[i%6])+'" aria-label="House colour"><input class="hsa-n" maxlength="24" placeholder="House name" value="'+esc(x?x.name:"")+'" aria-label="House name"><input class="hsa-m" maxlength="60" placeholder="Motto (optional)" value="'+esc(x?x.motto:"")+'" aria-label="Motto"><button type="button" class="reject-btn hsa-del">Delete</button></div>';
    const all=[];hs.forEach(x=>(x.roster||[]).forEach(p=>all.push({p,h:x.id})));all.sort((a,b)=>a.p.name.localeCompare(b.p.name));
    box.innerHTML='<div class="hsa-set"><label class="hsa-tog"><input type="checkbox" id="hsaOn"'+(d.enabled?' checked':'')+'> House Cup is on (visible to everyone)</label><label class="small">Count each house\'s best players<input type="number" id="hsaBest" min="0" max="30" value="'+(d.best_n||0)+'"><em>0 = every player counts</em></label><label class="small">Cup starts from<input type="month" id="hsaStart" value="'+esc((d.started_month||monthNow+"-01").slice(0,7))+'"></label><button type="button" class="secondary" id="hsaSaveSet">Save settings</button></div>'+
      '<h3 class="hsa-h">Houses</h3><div class="hsa-sets"><span class="small">Name ideas:</span>'+Object.keys(HS_SETS).map(k=>'<button type="button" class="hs-set" data-set="'+esc(k)+'">'+esc(k)+'</button>').join("")+'</div><div id="hsaRows">'+hs.map((x,i)=>row(x,i)).join("")+'</div><div class="hsa-act"><button type="button" class="secondary" id="hsaAdd">+ Add house</button><button type="button" class="primary" id="hsaSaveAll">Save houses</button></div>'+
      '<h3 class="hsa-h">Players</h3><p class="small">'+(d.drawn_at?'Last draw: '+esc(new Date(d.drawn_at).toLocaleString())+'. ':'No draw yet. ')+'The balanced draw ranks players by last month\'s points and deals them to the houses in a snake order. It replaces the current teams.</p><div class="hsa-act"><button type="button" class="primary" id="hsaDraw">Run balanced draw</button><button type="button" class="secondary" id="hsaSync">Add new players ('+(d.unassigned||0)+' waiting)</button></div><div id="hsaStatus" class="status"></div>'+
      (all.length?'<details class="hsa-mv"><summary>Move a player ('+all.length+')</summary><div class="hsa-mvlist">'+all.map(({p,h:hid})=>'<label><span>'+esc(p.name)+'</span><select data-mv="'+esc(p.player_id)+'">'+hs.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===hid?' selected':'')+'>'+esc(x.name)+'</option>').join("")+'<option value="">No house</option></select></label>').join("")+'</div></details>':'');
    const rows=$("hsaRows"),say=(m,t)=>status("hsaStatus",m,t||"");
    const refresh=async()=>{await loadHousesAdmin();loadHomeHouses();};
    box.querySelectorAll(".hsa-del").forEach(b=>b.addEventListener("click",()=>hsDel(b)));
    function hsDel(b){const r=b.closest(".hsa-row"),id=r.dataset.id;if(!id){r.remove();return;}
      if(!confirm("Delete this house? Its players become unassigned."))return;
      client.rpc("house_admin_delete",{p_id:id}).then(x=>{if(x.error)say(x.error.message,"error");else refresh();});}
    $("hsaAdd").addEventListener("click",()=>{const n=rows.querySelectorAll(".hsa-row").length;if(n>=6){say("You can have at most 6 houses.","error");return;}rows.insertAdjacentHTML("beforeend",row(null,n));rows.lastElementChild.querySelector(".hsa-del").addEventListener("click",e=>hsDel(e.currentTarget));});
    box.querySelectorAll("[data-set]").forEach(b=>b.addEventListener("click",()=>{
      const s=HS_SETS[b.dataset.set];
      while(rows.querySelectorAll(".hsa-row").length<s.length&&rows.querySelectorAll(".hsa-row").length<6)$("hsaAdd").click();
      rows.querySelectorAll(".hsa-row").forEach((r,i)=>{if(s[i]){r.querySelector(".hsa-n").value=s[i][0];r.querySelector(".hsa-c").value=s[i][1];r.querySelector(".hsa-m").value=s[i][2];}});
      say("Names filled in. Press Save houses to keep them. You can edit any of them first.");
    }));
    $("hsaSaveAll").addEventListener("click",async()=>{
      const rs=[...rows.querySelectorAll(".hsa-row")];if(!rs.length){say("Add at least one house.","error");return;}
      $("hsaSaveAll").disabled=true;
      for(const r of rs){
        const {error}=await client.rpc("house_admin_save",{p_id:r.dataset.id||null,p_name:r.querySelector(".hsa-n").value,p_color:r.querySelector(".hsa-c").value,p_motto:r.querySelector(".hsa-m").value});
        if(error){say(error.message,"error");$("hsaSaveAll").disabled=false;return;}
      }
      toast("Houses saved.");refresh();
    });
    $("hsaSaveSet").addEventListener("click",async()=>{
      const {error}=await client.rpc("house_admin_settings",{p_enabled:$("hsaOn").checked,p_best_n:Number($("hsaBest").value)||0,p_started_month:($("hsaStart").value||monthNow)+"-01"});
      if(error){say(error.message,"error");return;}toast("Settings saved.");refresh();
    });
    $("hsaSync").addEventListener("click",async()=>{
      const {data,error}=await client.rpc("house_sync");
      if(error){say(error.message,"error");return;}
      say(data>0?data+" new player(s) added to the smallest houses.":"Nobody is waiting. (The House Cup must be on, with 2 or more houses.)","success");if(data>0)refresh();
    });
    $("hsaDraw").addEventListener("click",async()=>{
      if(!confirm("Run the draw? This replaces every player's current house."))return;
      $("hsaDraw").disabled=true;
      const {data,error}=await client.rpc("house_admin_draw");$("hsaDraw").disabled=false;
      if(error){say(error.message,"error");return;}
      hsReveal(data||[],hs,refresh);
    });
    box.querySelectorAll("[data-mv]").forEach(s=>s.addEventListener("change",async()=>{
      const {error}=await client.rpc("house_admin_move",{p_player:s.dataset.mv,p_house:s.value||null});
      if(error){say(error.message,"error");return;}toast("Player moved.");hsCache=null;loadHomeHouses();
    }));
  }
  function hsReveal(list,hs,done){
    const reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const colors={};hs.forEach(x=>colors[x.id]=x.color);
    const ov=document.createElement("div");ov.className="hs-reveal";ov.setAttribute("role","dialog");ov.setAttribute("aria-label","House draw");
    ov.innerHTML='<div class="hs-rv-in"><h2>The draw</h2><p class="hs-rv-now" id="hsRvNow" aria-live="polite">Drawing…</p><div class="hs-rv-cols">'+hs.map(x=>'<div class="hs-rv-col" style="--hc:'+esc(x.color)+'"><b>'+esc(x.name)+'</b><div data-col="'+esc(x.id)+'"></div></div>').join("")+'</div><div class="hs-rv-act"><button type="button" class="secondary" id="hsRvSkip">Skip</button><button type="button" class="primary" id="hsRvClose" disabled>Done</button></div></div>';
    document.body.appendChild(ov);
    let i=0,t=null;
    const put=p=>{const col=ov.querySelector('[data-col="'+p.house_id+'"]');if(col)col.insertAdjacentHTML("beforeend",'<span class="hs-rv-chip">'+esc(p.name)+'</span>');$("hsRvNow").textContent="#"+p.pick+" "+p.name+" joins "+p.house_name;};
    const fin=()=>{clearInterval(t);while(i<list.length)put(list[i++]);$("hsRvNow").textContent="Draw complete: "+list.length+" players placed.";$("hsRvClose").disabled=false;$("hsRvSkip").disabled=true;};
    if(reduce||!list.length)fin();else t=setInterval(()=>{if(i>=list.length){fin();return;}put(list[i++]);},380);
    $("hsRvSkip").addEventListener("click",fin);
    $("hsRvClose").addEventListener("click",()=>{ov.remove();done();});
  }
  // ---- Loading skeletons and installable app ----
  function skel(kind){
    const bar=(w,h)=>'<i class="sk" style="width:'+w+'%;height:'+h+'px"></i>';
    if(kind==="profile")return '<div class="sk-wrap" aria-busy="true" role="status"><span class="sr-only">Loading</span><div class="sk-hero"><i class="sk sk-circle"></i><div>'+bar(48,26)+bar(70,14)+bar(40,14)+'</div></div><div class="sk-tiles">'+'<i class="sk sk-tile"></i>'.repeat(6)+'</div><i class="sk sk-card"></i></div>';
    if(kind==="cards")return '<div class="sk-wrap" aria-busy="true" role="status"><span class="sr-only">Loading</span>'+'<i class="sk sk-card"></i>'.repeat(3)+'</div>';
    if(kind==="rows")return Array.from({length:8},(_,i)=>'<tr class="sk-tr" aria-hidden="true"><td colspan="13"><i class="sk" style="width:'+(96-i*3)+'%;height:18px"></i></td></tr>').join("");
    return '<div class="sk-wrap" aria-busy="true" role="status"><span class="sr-only">Loading</span>'+bar(40,22)+bar(100,64)+bar(100,64)+'</div>';
  }
  let installEv=null;
  const standalone=()=>window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
  window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEv=e;const b=$("installBtn");if(b&&!standalone())b.classList.remove("hidden");});
  window.addEventListener("appinstalled",()=>{installEv=null;const b=$("installBtn");if(b)b.classList.add("hidden");});
  (function(){
    const b=$("installBtn");if(!b)return;
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)&&!window.MSStream;
    if(ios&&!standalone())b.classList.remove("hidden");
    b.addEventListener("click",async()=>{
      if(installEv){installEv.prompt();try{await installEv.userChoice;}catch(e){}installEv=null;b.classList.add("hidden");return;}
      toast("On iPhone: tap the Share button, then Add to Home Screen.");
    });
  })();
  if("serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"))window.addEventListener("load",()=>{
    const hadController=!!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js").then(reg=>{
      setInterval(()=>reg.update().catch(()=>{}),30*60*1000);
      document.addEventListener("visibilitychange",()=>{if(!document.hidden)reg.update().catch(()=>{});});
    }).catch(()=>{});
    navigator.serviceWorker.addEventListener("controllerchange",()=>{if(hadController)showUpdateBar();});
  });
  function showUpdateBar(){
    if(document.getElementById("updBar"))return;
    const b=document.createElement("div");b.id="updBar";b.className="upd-bar";b.setAttribute("role","status");
    b.innerHTML='<span><b>A new version of the site is ready.</b> Refresh to get the latest.</span><button type="button" class="upd-go">Refresh</button><button type="button" class="upd-x" aria-label="Dismiss">&times;</button>';
    document.body.appendChild(b);
    b.querySelector(".upd-go").addEventListener("click",()=>location.reload());
    b.querySelector(".upd-x").addEventListener("click",()=>b.remove());
  }
  function initials(n){return String(n||"?").trim().split(/\s+/).slice(0,2).map(w=>w[0]||"").join("").toUpperCase()||"?";}
  function tnGlyph(format){
    const g={
      knockout:'<path d="M3 5h5v4H3zM3 15h5v4H3zM8 7h3v10H8M11 12h4M15 9h6v6h-6z"/>',
      round_robin:'<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16M6.3 6.3l11.4 11.4M17.7 6.3L6.3 17.7"/>',
      group_knockout:'<rect x="3" y="4" width="7" height="7" rx="1"/><rect x="3" y="13" width="7" height="7" rx="1"/><path d="M10 7.5h4v9h-4M14 12h3"/><rect x="17" y="9" width="4" height="6" rx="1"/>',
      swiss:'<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="18" r="2.2"/><path d="M8.2 6h7.6M6 8.2v7.6M18 8.2v7.6M8.2 18h7.6M8 8l8 8"/>'
    }[format]||'<circle cx="12" cy="12" r="8"/>';
    return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+g+'</svg>';
  }
  function timeLeft(iso){
    const ms=new Date(iso)-new Date();if(!(ms>0))return null;
    const m=Math.floor(ms/60000),d=Math.floor(m/1440),h=Math.floor((m%1440)/60);
    return d>0?d+"d "+h+"h":h>0?h+"h "+(m%60)+"m":(m%60)+"m";
  }
  function dueChip(iso,showNone){
    if(!iso)return showNone?'<span class="tn-due none">No deadline set</span>':'';
    const left=timeLeft(iso);
    return left?'<span class="tn-due" title="'+esc(fmtDeadline(iso))+'">Due in '+left+'</span>':'<span class="tn-due late">Deadline passed</span>';
  }
  // One fixture drawn as a scoreboard. In entry mode a score box sits beside each name.
  // o: {id,left:{name,you,score},right:{...},mode:"view"|"player"|"admin",done,mine,head,foot}
  function boardSide(sd,side,mode,done,res){
    const box=mode==="view"?(done?'<span class="tn-box tn-box-final">'+esc(sd.score)+'</span>':'')
      :'<input class="tn-box tn-box-in" type="number" inputmode="numeric" min="0" max="99" step="1" placeholder="0" data-side="'+side+'" aria-label="Score for '+esc(sd.name)+'" required>';
    return '<div class="tn-side tn-'+side+(sd.you?' is-you':'')+(res==="win"?' is-win':res==="lose"?' is-lose':'')+'"><span class="tn-av" aria-hidden="true"'+av(sd.name)+'>'+esc(initials(sd.name))+'</span><span class="tn-name">'+esc(sd.name)+(sd.you?'<em class="tn-you">You</em>':'')+'</span>'+box+'</div>';
  }
  function renderBoard(o){
    const lw=o.done&&o.left.score>o.right.score,rw=o.done&&o.right.score>o.left.score,entry=o.mode!=="view";
    const board='<div class="tn-board">'+boardSide(o.left,"a",o.mode,o.done,lw?"win":rw?"lose":"")+'<span class="tn-mid">'+(o.done?"–":"vs")+'</span>'+boardSide(o.right,"b",o.mode,o.done,rw?"win":lw?"lose":"")+'</div>';
    const foot='<div class="tn-foot">'+(o.foot||"")+(entry?'<button type="submit" class="primary">'+(o.mode==="admin"?"Save result":"Submit score")+'</button>':'')+'</div>';
    const cls='tn-match'+(o.mine?' mine':'')+(entry?' entry':'');
    return entry?'<form class="'+cls+'" data-score-form="'+esc(o.id)+'" data-kind="'+o.mode+'" data-name-a="'+esc(o.left.name)+'" data-name-b="'+esc(o.right.name)+'" novalidate>'+(o.head||"")+board+foot+'</form>'
      :'<article class="'+cls+'">'+(o.head||"")+board+foot+'</article>';
  }
  function bindScoreForms(root,done,fail){
    root.querySelectorAll("form[data-score-form]").forEach(f=>f.addEventListener("submit",async ev=>{
      ev.preventDefault();
      const ins=f.querySelectorAll(".tn-box-in"),a=ins[0].value.trim(),z=ins[1].value.trim();
      if(!/^\d{1,2}$/.test(a)||!/^\d{1,2}$/.test(z)){fail("Enter a whole-number score (0 to 99) in both boxes.");return;}
      const kind=f.dataset.kind;
      if(!confirm((kind==="admin"?"Save and approve ":"Submit ")+f.dataset.nameA+" "+a+" – "+z+" "+f.dataset.nameB+"?"))return;
      const btn=f.querySelector("button[type=submit]");btn.disabled=true;
      const args={p_match_id:f.dataset.scoreForm,p_score_a:Number(a),p_score_b:Number(z)};
      const {error}=kind==="admin"?await client.rpc("tournament_admin_enter_result",{...args,p_reason:"Admin-entered score"}):await client.rpc("tournament_submit_result",{...args,p_note:null});
      if(error){btn.disabled=false;fail(error.message);return;}
      done(kind);
    }));
  }
  
  // ---- Trio / multi-game team fixtures ----------------------------------------------
  const TN_BOARD_ST={scheduled:"Not played",awaiting_opponent:"Waiting for opponent",pending:"Waiting for admin",approved:"Final",disputed:"Under review"};
  const tcol=n=>{let h=0;for(const c of String(n||"?"))h=(h*31+c.charCodeAt(0))%360;return "hsl("+h+" 58% 40%)";};
  const mono=(n,big)=>'<span class="tx-mono'+(big?' big':'')+'" style="--c:'+tcol(n)+'" aria-hidden="true">'+esc(initials(n))+'</span>';
  function trioNeedsMe(f){return f.admin?f.boards.some(b=>["pending","disputed"].includes(b.status)||(b.reports||[]).length):f.boards.some(b=>b.can_submit||b.can_confirm);}
  function trioState(m,f,o){const sm=f.summary;return o.done?"Full time":sm.approved?"In play":f.boards.length?"Ready to play":"Waiting for squads";}
  const PICK=["1st pick","2nd pick","3rd pick","4th pick","5th pick"];
  const homeTag='<em class="tx-home" title="Home team">Home</em>';
  function trioBar(f,games){return '<span class="tx-bar" aria-hidden="true">'+Array.from({length:games},(_,i)=>{const bd=f.boards[i];let c="";if(bd){if(bd.status==="approved")c=bd.score_a>bd.score_b?"a":bd.score_b>bd.score_a?"b":"d";else if(["awaiting_opponent","pending","disputed"].includes(bd.status))c="live";}return '<i class="'+c+'"></i>';}).join("")+'</span>';}
  function trioRow(m,f,o){
    const sm=f.summary,shown=o.done?[m.score_a,m.score_b]:sm.approved?[sm.a_games,sm.b_games]:null;
    const need=trioNeedsMe(f)&&!o.ended;
    return '<div class="tx-fix'+(o.mineA||o.mineB?' mine':'')+(o.done?' done':'')+'"><button type="button" class="tx-row" data-centre-open="'+esc(m.id)+'" aria-label="Open match centre: '+esc(o.a)+' versus '+esc(o.b)+'">'
      +'<span class="tx-side a'+(o.done&&m.score_a>m.score_b?' win':'')+'">'+mono(o.a)+'<b>'+esc(o.a)+'</b>'+homeTag+'</span>'
      +'<span class="tx-mid">'+(shown?'<b class="tx-sc">'+shown[0]+'<em>–</em>'+shown[1]+'</b>':'<b class="tx-sc dim">v</b>')+trioBar(f,f.games)+'<small>'+esc(trioState(m,f,o))+'</small></span>'
      +'<span class="tx-side b'+(o.done&&m.score_b>m.score_a?' win':'')+'"><b>'+esc(o.b)+'</b>'+mono(o.b)+'</span>'
      +(need?'<span class="tx-need">Your move</span>':'')+'</button><div class="tx-meta">'+(o.foot||"")+'</div></div>';
  }
  function trioCentre(m,f,o){
    const games=f.games,sm=f.summary,open=!o.ended&&["scheduled","rejected"].includes(m.status);
    const tied=f.admin&&!o.ended&&sm.approved===games&&sm.a_games===sm.b_games&&sm.a_goals===sm.b_goals;
    const shown=o.done?[m.score_a,m.score_b]:sm.approved?[sm.a_games,sm.b_games]:null;
    const sumLine=sm.approved?'Games '+sm.a_games+'–'+sm.b_games+' · goals '+sm.a_goals+'–'+sm.b_goals:'No games played yet';
    const head='<div class="tx-ch-head"><div class="tx-ch-team">'+mono(o.a,true)+'<b>'+esc(o.a)+'</b>'+homeTag+(o.mineA?'<em class="tn-you">Your team</em>':'')+'</div><div class="tx-ch-score"><b>'+(shown?shown[0]+'<em>–</em>'+shown[1]:'<span>v</span>')+'</b><small>'+esc(trioState(m,f,o))+'</small></div><div class="tx-ch-team">'+mono(o.b,true)+'<b>'+esc(o.b)+'</b>'+(o.mineB?'<em class="tn-you">Your team</em>':'')+'</div></div>'
      +'<p class="tx-ch-sub">'+esc(tnRoundNames[m.id]||("Round "+m.round_number))+' · Match '+m.match_number+' · '+esc(sumLine)+'</p><div class="tx-meta c">'+(o.foot||"")+'</div>';
    const when=d=>new Date(d).toLocaleString([], {day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
    // home swap
    let swap='';
    if(f.boards.length){
      const msg=f.swap?'<b>Home swap used</b><small>'+esc(o.a)+' switched their 1st and 2nd pick'+(f.swap.by_admin?' (recorded by an admin)':'')+' on '+esc(when(f.swap.at))+'. This is final.</small>'
        :f.can_swap?'<b>Home swap available</b><small>'+esc(o.a)+' may switch their 1st and 2nd pick once, before the deadline and before boards 1 or 2 are played. The 3rd pick stays. '+esc(o.b)+' cannot counter-swap.</small>'
        :'<b>Home swap not used</b><small>'+(open?'Only the '+esc(o.a)+' captain can swap, before the deadline and before boards 1 or 2 are played.':'The original lineup was played.')+'</small>';
      swap='<div class="tx-swap'+(f.swap?' used':'')+'">'+msg+(f.can_swap?'<button type="button" class="'+(f.a.is_captain?'primary':'secondary')+'" data-trio-hswap="'+esc(m.id)+'">'+(f.a.is_captain?'Swap 1st and 2nd pick':'Record home swap')+'</button>':'')+'</div>';
    }
    const scoreForm=(b,kind)=>'<form class="tn-gform" data-trio-score="'+esc(b.id)+'" data-kind="'+kind+'" data-na="'+esc(b.a.name)+'" data-nb="'+esc(b.b.name)+'"><input type="number" inputmode="numeric" min="0" max="99" required placeholder="0" aria-label="'+esc(b.a.name)+' goals" value="'+(kind==="admin"&&b.score_a!=null&&!b.wo_side?b.score_a:'')+'"><span>–</span><input type="number" inputmode="numeric" min="0" max="99" required placeholder="0" aria-label="'+esc(b.b.name)+' goals" value="'+(kind==="admin"&&b.score_b!=null&&!b.wo_side?b.score_b:'')+'"><button type="submit" class="'+(kind==="admin"?'secondary':'primary')+'">'+(kind==="admin"?'Save as admin':'Submit')+'</button></form>';
    const sideName=x=>x==="a"?o.a:o.b;
    const boards=f.boards.map(b=>{
      const has=b.score_a!=null;let act='';
      const reps=b.reports||[];
      if(reps.length)act+='<ul class="tx-wo-reps">'+reps.map(r=>'<li><span><b>'+esc(sideName(r.side))+'</b> reported '+esc(r.side==="a"?b.a.name:b.b.name)+' unavailable'+(r.reason?': '+esc(r.reason):'')+'.</span>'+(f.admin&&!o.ended?'<span class="tn-actions"><button type="button" class="primary" data-trio-wo-ok="'+esc(r.id)+'">Confirm walkover</button><button type="button" class="secondary" data-trio-wo-no="'+esc(r.id)+'">Reject</button></span>':'<span class="tn-chip warn">Waiting for admin</span>')+'</li>').join("")+'</ul>';
      if(b.can_submit)act+=scoreForm(b,"player");
      if(b.can_confirm)act+='<div class="tn-actions"><button type="button" class="primary" data-trio-confirm="'+esc(b.id)+'" data-v="1">Confirm score</button><button type="button" class="secondary" data-trio-confirm="'+esc(b.id)+'" data-v="0">Dispute</button></div>';
      if(b.can_report)act+='<button type="button" class="tx-linkbtn" data-trio-report="'+esc(b.id)+'" data-who="'+esc(f.my_side==="a"?b.a.name:b.b.name)+'">Report '+esc(f.my_side==="a"?b.a.name:b.b.name)+' unavailable</button>';
      if(f.admin&&!o.ended&&["pending","disputed","awaiting_opponent"].includes(b.status))act+='<div class="tn-actions"><button type="button" class="primary" data-trio-review="'+esc(b.id)+'" data-d="approve">Approve</button><button type="button" class="secondary" data-trio-review="'+esc(b.id)+'" data-d="reject">Reject</button></div>';
      if(f.admin&&!o.ended&&!b.can_submit)act+=scoreForm(b,"admin");
      if(f.admin&&!o.ended)act+='<div class="tx-wo-admin"><label>Walkover<select data-trio-wo-side="'+esc(b.id)+'"><option value="">Choose…</option><option value="a">'+esc(b.a.name)+' unavailable</option><option value="b">'+esc(b.b.name)+' unavailable</option><option value="both">Both unavailable</option>'+(b.wo_side?'<option value="clear">Clear walkover</option>':'')+'</select></label></div>';
      const win=b.status==="approved"?(b.score_a>b.score_b?"a":b.score_b>b.score_a?"b":"d"):"";
      const stTxt=b.wo_side==="both"?"Double walkover":b.wo_side?"Walkover to "+(b.wo_side==="a"?o.b:o.a):(TN_BOARD_ST[b.status]||b.status);
      return '<li class="tx-bd st-'+esc(b.status)+' w-'+win+(b.wo_side?' wo':'')+'"><span class="tx-bd-no">Board '+b.board_no+'</span><div class="tx-bd-row"><span class="tx-bd-p">'+esc(b.a.name)+'</span><b class="tx-bd-s">'+(has?b.score_a+'<em>–</em>'+b.score_b:'v')+'</b><span class="tx-bd-p r">'+esc(b.b.name)+'</span></div><span class="tx-bd-st">'+esc(stTxt)+'</span>'+act+'</li>';
    }).join("");
    const admin=f.admin&&!o.ended&&tied?'<div class="tn-actions"><span class="small">Level on games and goals. Pick the winner:</span><button type="button" class="secondary" data-trio-decide="'+esc(m.id)+'" data-w="'+esc(f.a.participant_id)+'">'+esc(o.a)+'</button><button type="button" class="secondary" data-trio-decide="'+esc(m.id)+'" data-w="'+esc(f.b.participant_id)+'">'+esc(o.b)+'</button></div>':'';
    const decidedNote=f.decided&&o.done?'<p class="small">Winner chosen by an admin after a level result.</p>':'';
    const none=f.boards.length?'':'<div class="tn-empty">Boards appear once both teams have a full squad.</div>';
    let cards='';
    if(f.final){
      const ws=f.winner_side,dr=!ws,wname=ws==="a"?o.a:ws==="b"?o.b:"";
      const line=(b,sd)=>'Board '+b.board_no+': '+(sd==="a"?b.score_a+'–'+b.score_b:b.score_b+'–'+b.score_a)+' v '+(sd==="a"?b.b.name:b.a.name);
      const elig=[];f.boards.filter(b=>b.status==="approved"&&!b.wo_side).forEach(b=>{(dr?["a","b"]:[ws]).forEach(sd=>{if(b[sd]&&b[sd].id)elig.push({id:b[sd].id,name:b[sd].name,line:(dr?(sd==="a"?o.a:o.b)+' · ':'')+line(b,sd)});});});
      const moTeam=f.motm?(f.motm.side==="a"?o.a:f.motm.side==="b"?o.b:wname):wname;
      const until=f.motm_deadline?when(f.motm_deadline):'';
      let mo;
      if(f.motm)mo='<div class="tx-motm-set"><span class="tx-motm-star" aria-hidden="true">&#9733;</span><div><small>Man of the Match</small><b>'+esc(f.motm.name)+'</b><small>'+esc(moTeam)+(f.motm.by_admin?' · chosen by an admin':' · chosen by the captain')+'</small></div></div>';
      else if(!elig.length)mo='<p class="small">No MOTM for this fixture: no '+(dr?'':esc(wname)+' ')+'player played a board.</p>';
      else mo='<p class="small">'+(f.can_pick_motm&&!f.admin?(dr?'It finished level. Either captain can choose the Man of the Match from both teams before '+esc(until)+'. The first choice is final.':'You won. Choose your Man of the Match from your players before '+esc(until)+'. The choice is final.'):f.can_pick_motm?'Admins can choose or change the MOTM at any time.':(dr?'It finished level. Waiting for either captain to choose the MOTM':'Waiting for the '+esc(wname)+' captain to choose the MOTM')+(until?' (until '+esc(until)+', then an admin chooses)':'')+'.')+'</p>';
      if(f.can_pick_motm&&elig.length)mo+='<div class="tx-motm-pick" data-motm-form="'+esc(m.id)+'">'+elig.map((x,i)=>'<label class="tx-motm-opt"><input type="radio" name="motm-'+esc(m.id)+'" value="'+esc(x.id)+'"'+(f.motm&&f.motm.member_id===x.id?' checked':'')+'><span><b>'+esc(x.name)+'</b><small>'+esc(x.line)+'</small></span></label>').join("")+'<button type="button" class="primary" data-motm-go="'+esc(m.id)+'">'+(f.motm?'Change MOTM':'Confirm MOTM')+'</button></div>';
      cards='<section class="tx-cards"><h4>Match cards</h4>'+mo+'<div class="tn-actions"><button type="button" class="secondary" data-card-result="'+esc(m.id)+'">Result card</button>'+(f.motm?'<button type="button" class="secondary" data-card-motm="'+esc(m.id)+'">MOTM card</button>':'')+'</div></section>';
    }
    return '<div class="tx-centre" data-centre="'+esc(m.id)+'" hidden>'+head+swap+none+(boards?'<ol class="tx-bds">'+boards+'</ol>':'')+decidedNote+cards+admin+'</div>';
  }


  // ---- Trio match cards (result + MOTM), drawn in the browser ----
  function cardFit(c,txt,max,size,weight,fam){let fs=size;c.font=weight+" "+fs+"px "+fam;while(c.measureText(txt).width>max&&fs>22){fs-=2;c.font=weight+" "+fs+"px "+fam;}return fs;}
  function cardBase(c,W,H){
    c.fillStyle="#071026";c.fillRect(0,0,W,H);
    let g=c.createRadialGradient(W*.5,-120,40,W*.5,-120,900);g.addColorStop(0,"rgba(246,183,60,.45)");g.addColorStop(1,"rgba(246,183,60,0)");c.fillStyle=g;c.fillRect(0,0,W,H);
    g=c.createLinearGradient(0,H*.55,0,H);g.addColorStop(0,"rgba(36,89,232,0)");g.addColorStop(1,"rgba(36,89,232,.28)");c.fillStyle=g;c.fillRect(0,H*.5,W,H*.5);
    c.strokeStyle="rgba(255,255,255,.06)";c.lineWidth=2;for(let x=-H;x<W;x+=46){c.beginPath();c.moveTo(x,0);c.lineTo(x+H,H);c.stroke();}
    c.fillStyle="#f6b73c";c.fillRect(0,0,W,12);
  }
  function cardFooter(c,W,H,when){
    const disp="'Bricolage Grotesque',Inter,system-ui,sans-serif",body="Inter,system-ui,sans-serif";
    c.textAlign="center";c.fillStyle="#f6b73c";c.font="800 34px "+disp;c.fillText("Brahmanbaria Pes Club",W/2,H-86);
    c.fillStyle="#8a9bc0";c.font="500 24px "+body;c.fillText((when?when+"  ·  ":"")+location.host+location.pathname.replace(/index\.html$/,""),W/2,H-46);
  }
  function cardMono(c,x,y,r,name){
    c.save();c.shadowColor="rgba(0,0,0,.5)";c.shadowBlur=30;c.shadowOffsetY=12;c.beginPath();c.arc(x,y,r,0,7);c.fillStyle=tcol(name);c.fill();c.restore();
    c.lineWidth=6;c.strokeStyle="rgba(255,255,255,.85)";c.beginPath();c.arc(x,y,r,0,7);c.stroke();
    c.fillStyle="#fff";c.font="800 "+Math.round(r*.78)+"px 'Bricolage Grotesque',Inter,sans-serif";c.textAlign="center";c.textBaseline="middle";c.fillText(initials(name),x,y+4);c.textBaseline="alphabetic";
  }
  function drawTrioResult(D){
    const W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    const disp="'Bricolage Grotesque',Inter,system-ui,sans-serif",body="Inter,system-ui,sans-serif";
    cardBase(c,W,H);
    c.textAlign="center";c.fillStyle="#f6b73c";c.font="800 38px "+disp;c.fillText(D.title,W/2,92);
    c.fillStyle="#c9d4ec";c.font="600 28px "+body;c.fillText((D.roundName||("Round "+D.round))+"  ·  Full time",W/2,136);
    // teams
    const tx=[230,850];
    [[D.a,true,D.aw],[D.b,false,D.bw]].forEach(([nm,home,won],i)=>{
      cardMono(c,tx[i],300,108,nm);
      c.fillStyle=(won||(!D.aw&&!D.bw))?"#fff":"#c3cde4";cardFit(c,nm,380,46,"800",disp);c.textAlign="center";c.fillText(nm,tx[i],470);
      if(home){c.fillStyle="#f6b73c";rrect(c,tx[i]-56,492,112,40,20);c.fill();c.fillStyle="#1a1200";c.font="800 22px "+disp;c.textBaseline="middle";c.fillText("HOME",tx[i],513);c.textBaseline="alphabetic";}
    });
    c.fillStyle="#fff";c.font="800 170px "+disp;c.textAlign="center";c.fillText(D.ga+"–"+D.gb,W/2,360);
    c.fillStyle="#9fb0d4";c.font="600 26px "+body;c.fillText(!D.aw&&!D.bw?"games  ·  draw":"games",W/2,402);
    // boards
    const top=600,rowH=150;
    c.fillStyle="rgba(255,255,255,.06)";rrect(c,60,top-30,W-120,rowH*D.boards.length+60,34);c.fill();
    D.boards.forEach((b,i)=>{
      const y=top+i*rowH+rowH/2;
      if(i)c.fillStyle="rgba(255,255,255,.1)",c.fillRect(110,top+i*rowH,W-220,2);
      c.fillStyle="#f6b73c";c.font="800 24px "+disp;c.textAlign="left";c.fillText("BOARD "+b.no,100,y-42);
      const aw=b.sa>b.sb,bw=b.sb>b.sa;
      c.textAlign="right";c.fillStyle=aw?"#fff":"#aebbd8";cardFit(c,b.an,330,40,aw?"800":"600",disp);c.fillText(b.an,430,y+14);
      c.textAlign="left";c.fillStyle=bw?"#fff":"#aebbd8";cardFit(c,b.bn,330,40,bw?"800":"600",disp);c.fillText(b.bn,650,y+14);
      c.fillStyle=b.wo?"#5b2330":"#0f1f45";rrect(c,456,y-40,168,80,18);c.fill();
      c.textAlign="center";c.textBaseline="middle";c.fillStyle="#fff";
      if(b.wo){c.font="800 34px "+disp;c.fillText(b.wo==="both"?"W.O.":(b.sa+"–"+b.sb),W/2,y-4);c.font="700 18px "+body;c.fillStyle="#ffb3b3";c.fillText("WALKOVER",W/2,y+28);}
      else{c.font="800 50px "+disp;c.fillText(b.sa+"–"+b.sb,W/2,y+2);}
      c.textBaseline="alphabetic";
    });
    if(D.swap){c.textAlign="center";c.fillStyle="#c9d4ec";c.font="600 26px "+body;c.fillText(D.a+" used the home swap (1st ⇄ 2nd pick)",W/2,top+rowH*D.boards.length+76);}
    if(D.motm){c.textAlign="center";c.fillStyle="#f6b73c";c.font="800 30px "+disp;c.fillText("★ Man of the Match: "+D.motm,W/2,H-170);}
    cardFooter(c,W,H,D.when);
    return cv;
  }
  function drawTrioMotm(D,img){
    const W=1080,H=1350,cv=document.createElement("canvas");cv.width=W;cv.height=H;const c=cv.getContext("2d");
    const disp="'Bricolage Grotesque',Inter,system-ui,sans-serif",body="Inter,system-ui,sans-serif";
    cardBase(c,W,H);
    c.textAlign="center";c.fillStyle="#f6b73c";c.font="800 38px "+disp;c.fillText(D.title+"  ·  Round "+D.round,W/2,92);
    c.fillStyle="#fff";c.font="800 92px "+disp;c.fillText("Man of the Match",W/2,206);
    // portrait
    const as=440,ax=W/2-as/2,ay=270;
    c.save();c.shadowColor="rgba(246,183,60,.55)";c.shadowBlur=70;rrect(c,ax,ay,as,as,110);c.fillStyle="#10244a";c.fill();c.restore();
    c.save();rrect(c,ax,ay,as,as,110);c.clip();
    if(img){const r=Math.max(as/img.width,as/img.height),w=img.width*r,h=img.height*r;c.drawImage(img,ax+(as-w)/2,ay+(as-h)/2,w,h);}
    else{const g=c.createLinearGradient(ax,ay,ax+as,ay+as);g.addColorStop(0,"#2a4fb8");g.addColorStop(1,"#0b1d5c");c.fillStyle=g;c.fillRect(ax,ay,as,as);c.fillStyle="#fff";c.font="800 190px "+disp;c.textBaseline="middle";c.fillText(initials(D.name),W/2,ay+as/2+10);c.textBaseline="alphabetic";}
    c.restore();
    c.lineWidth=10;c.strokeStyle="#f6b73c";rrect(c,ax,ay,as,as,110);c.stroke();
    c.fillStyle="#f6b73c";c.beginPath();c.arc(ax+as-20,ay+30,52,0,7);c.fill();c.fillStyle="#1a1200";c.font="800 56px "+disp;c.textBaseline="middle";c.fillText("★",ax+as-20,ay+34);c.textBaseline="alphabetic";
    c.fillStyle="#fff";cardFit(c,D.name,W-140,90,"800",disp);c.fillText(D.name,W/2,840);
    c.fillStyle="#c9d4ec";c.font="600 34px "+body;c.fillText(D.team,W/2,892);
    c.fillStyle="rgba(255,255,255,.07)";rrect(c,110,940,W-220,200,30);c.fill();
    c.fillStyle="#f6b73c";c.font="800 24px "+disp;c.fillText("BOARD "+D.board,W/2,990);
    c.fillStyle="#fff";cardFit(c,D.line,W-280,52,"800",disp);c.fillText(D.line,W/2,1054);
    c.fillStyle="#9fb0d4";cardFit(c,D.fixture,W-280,28,"600",body);c.fillText(D.fixture,W/2,1104);
    cardFooter(c,W,H,D.when);
    return cv;
  }
  async function presentCard(cv,fname,alt,retry,photoFn){
    const toBlobSafe=cv2=>new Promise(r=>{let done=false;const fin=b=>{if(!done){done=true;r(b);}};try{cv2.toBlob(fin,"image/png");}catch(e){fin(null);return;}
      setTimeout(()=>{if(done)return;try{const d=cv2.toDataURL("image/png"),bin=atob(d.split(",")[1]),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);fin(new Blob([u],{type:"image/png"}));}catch(e){fin(null);}},1500);});
    let blob=await toBlobSafe(cv);
    if(!blob&&retry){cv=retry();blob=await toBlobSafe(cv);}
    if(!blob){toast("Could not make the card.");return;}
    const file=new File([blob],fname,{type:"image/png"});
    const url=URL.createObjectURL(blob),can=!!(navigator.canShare&&navigator.canShare({files:[file]}));
    const old=document.getElementById("shareModal");if(old)old.remove();
    const m=document.createElement("div");m.id="shareModal";m.className="sh-modal";m.setAttribute("role","dialog");m.setAttribute("aria-label",alt);
    m.innerHTML='<div class="sh-box"><img src="'+url+'" alt="'+esc(alt)+'"><div class="sh-act"><a class="primary" href="'+url+'" download="'+esc(fname)+'" id="shDl">Download image</a>'+(photoFn?'<label class="secondary sh-photo">Photo<input type="file" accept="image/*" id="shPhoto" hidden></label>':'')+(can?'<button type="button" class="secondary" id="shShare">Share</button>':'')+'<button type="button" class="ghost" id="shClose">Close</button></div></div>';
    document.body.appendChild(m);
    const close=()=>{m.remove();URL.revokeObjectURL(url);document.removeEventListener("keydown",k);};
    const k=e=>{if(e.key==="Escape")close();};
    document.addEventListener("keydown",k);
    m.addEventListener("click",e=>{if(e.target===m)close();});
    m.querySelector("#shClose").addEventListener("click",close);
    m.querySelector("#shDl").addEventListener("click",()=>toast("Card saved."));
    let curFile=file;
    const sb=m.querySelector("#shShare");if(sb)sb.addEventListener("click",async()=>{try{await navigator.share({files:[curFile],title:alt});}catch(e){}});
    const pi=m.querySelector("#shPhoto");if(pi)pi.addEventListener("change",async()=>{const fl=pi.files&&pi.files[0];if(!fl)return;
      const im=await new Promise(r=>{const i=new Image();i.onload=()=>r(i);i.onerror=()=>r(null);i.src=URL.createObjectURL(fl);});if(!im){toast("Could not read that photo.");return;}
      const b2=await toBlobSafe(photoFn(im));if(!b2){toast("Could not make the card.");return;}
      const u2=URL.createObjectURL(b2);m.querySelector("img").src=u2;m.querySelector("#shDl").href=u2;curFile=new File([b2],fname,{type:"image/png"});toast("Photo added. This photo stays on your phone and is not uploaded.");});
    m.querySelector("#shDl").focus();
  }
  async function trioCard(kind,mid,btn){
    const ctx=tnCardCtx;if(!ctx)return;
    const m=ctx.matches.find(x=>x.id===mid),f=ctx.fx[mid];if(!m||!f||!f.final)return;
    if(btn)btn.disabled=true;
    try{
      try{if(document.fonts&&document.fonts.load){await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("600 20px Inter");}}catch(e){}
      const a=ctx.nameOf(m.participant_a_id),b=ctx.nameOf(m.participant_b_id);
      const whenTxt=f.approved_at?new Date(f.approved_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"}):"";
      const slug=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
      if(kind==="result"){
        const D={title:ctx.t.name,round:m.round_number,roundName:tnRoundNames[m.id],a,b,ga:m.score_a??f.summary.a_games,gb:m.score_b??f.summary.b_games,aw:f.winner_side==="a",bw:f.winner_side==="b",swap:!!f.swap,motm:f.motm?f.motm.name:null,when:whenTxt,
          boards:f.boards.map(x=>({no:x.board_no,an:x.a.name,bn:x.b.name,sa:x.score_a,sb:x.score_b,wo:x.wo_side}))};
        await presentCard(drawTrioResult(D),"bpc-trio-r"+m.round_number+"-"+slug(a)+"-v-"+slug(b)+".png","Result card: "+a+" v "+b);
      }else{
        if(!f.motm)return;
        const ws=f.motm.side||f.winner_side,bd=f.boards.find(x=>x[ws]&&x[ws].id===f.motm.member_id);
        const opp=bd?(ws==="a"?bd.b.name:bd.a.name):"",my=bd?(ws==="a"?bd.score_a:bd.score_b):"",th=bd?(ws==="a"?bd.score_b:bd.score_a):"";
        const D={title:ctx.t.name,round:m.round_number,name:f.motm.name,team:ws==="a"?a:b,board:bd?bd.board_no:"",line:bd?my+"–"+th+" v "+opp:"",fixture:a+" "+m.score_a+"–"+m.score_b+" "+b,when:whenTxt};
        await ensureAvatars();
        const u=f.motm.user_id?avUrl({uid:f.motm.user_id}):avUrl({name:f.motm.name});
        const img=u?await loadImg(u+(u.includes("?")?"&":"?")+"cors=1"):null;
        await presentCard(drawTrioMotm(D,img),"bpc-trio-motm-r"+m.round_number+"-"+slug(f.motm.name)+".png","MOTM card: "+f.motm.name,img?()=>drawTrioMotm(D,null):null);
      }
    }finally{if(btn)btn.disabled=false;}
  }
  let tnTab=null,tnRoundSel=null,tnSheet=null,tnCardCtx=null;
  function trioPage(c){
    const {t,id,matches,stages,fx,nameOf,myPartIds,ended,rosters,tGames,isTrio,facts,regBtn,adminBar,banner,checklist,queue,confirmHtml,peopleHtml,participants,state:st,dueCh,openStage}=c;
    const sz=Number(t.rules_json?.team_size)||tGames;
    const live=matches.filter(m=>m.participant_b_id);
    tnCardCtx={t,fx,nameOf,matches:live};
    const cardOpts=m=>{const done=["approved","completed"].includes(m.status),open=["scheduled","rejected"].includes(m.status);
      const foot='<span class="tn-meta">Match '+m.match_number+'</span>'+(open&&ended?'<span class="tn-due none">Not played</span>':open?dueCh(m.deadline_at,false):'')+(m.status==="rejected"?'<span class="tn-due late">Last score rejected</span>':'')+(TN_MATCH[m.status]?'<span class="tn-due none">'+esc(TN_MATCH[m.status])+'</span>':'');
      return {a:nameOf(m.participant_a_id),b:nameOf(m.participant_b_id),done,foot,mineA:myPartIds.has(m.participant_a_id),mineB:myPartIds.has(m.participant_b_id),ended};};
    // Rounds are kept apart per stage, so knockout rounds don't merge into league round 1,
    // and knockout rounds are named by size (Quarter Final, Semi Final, Final).
    const stInfo={};(stages||[]).forEach(sg=>stInfo[sg.id]=sg);
    const rk=m=>(Number(stInfo[m.stage_id]?.sequence_number)||1)*1000+m.round_number;
    const koName=n=>n===1?"Final":n===2?"Semi Final":n===4?"Quarter Final":n===8?"Round of 16":n===16?"Round of 32":null;
    const rName={};
    [...new Set(matches.map(rk))].forEach(k=>{const ms=matches.filter(m=>rk(m)===k),sg=stInfo[ms[0].stage_id];
      rName[k]=sg&&sg.stage_type==="knockout"?(koName(ms.length)||(sg.name+" round "+ms[0].round_number)):"Round "+ms[0].round_number;});
    tnRoundNames={};matches.forEach(m=>{tnRoundNames[m.id]=rName[rk(m)];});
    const rounds=[...new Set(live.map(rk))].sort((a,b)=>a-b);
    // the next knockout round, shown as a bracket slot until an admin generates it
    let nextKo=null;
    const koStage=(stages||[]).filter(sg=>sg.stage_type==="knockout").sort((a,b)=>b.sequence_number-a.sequence_number)[0];
    if(koStage){const km=matches.filter(m=>m.stage_id===koStage.id);if(km.length){const lr=Math.max(...km.map(m=>m.round_number)),lm=km.filter(m=>m.round_number===lr).sort((a,b)=>a.match_number-b.match_number);
      if(lm.length>1){const k=rk({stage_id:koStage.id,round_number:lr+1});const nm=koName(lm.length/2)||"Next round";rName[k]=nm;rounds.push(k);
        const prevName=rName[rk(lm[0])];const slots=[];for(let i=0;i<lm.length;i+=2)slots.push([lm[i],lm[i+1]]);
        const who=m=>{if(!m)return"TBD";if(m.winner_participant_id)return nameOf(m.winner_participant_id);return"Winner of "+prevName+" "+m.match_number;};
        nextKo={k,html:slots.map(([x,y])=>'<div class="tx-ko-slot"><span>'+esc(who(x))+'</span><b>v</b><span>'+esc(who(y))+'</span></div>').join("")+'<p class="tn-meta">Fixtures appear here once '+(lm.length===2?'both semi-finals are':'every '+esc(prevName).toLowerCase()+' is')+' decided and an admin generates the '+esc(nm).toLowerCase()+'.</p>'};}}}
    const firstOpen=rounds.find(r=>live.some(m=>rk(m)===r&&["scheduled","rejected"].includes(m.status)));
    const selRound=rounds.includes(tnRoundSel)?tnRoundSel:(firstOpen??rounds[rounds.length-1]);
    // featured ticket
    const open=live.filter(m=>["scheduled","rejected"].includes(m.status)&&fx[m.id]).sort((a,b)=>rk(a)-rk(b)||a.match_number-b.match_number);
    const myOpen=open.find(m=>myPartIds.has(m.participant_a_id)||myPartIds.has(m.participant_b_id));
    const lastDone=[...live].filter(m=>["approved","completed"].includes(m.status)&&fx[m.id]).sort((a,b)=>rk(b)-rk(a)||b.match_number-a.match_number)[0];
    const fm=myOpen||open[0]||lastDone;
    let ticket="";
    if(fm){const o=cardOpts(fm),f=fx[fm.id];const lbl=myOpen?"Your next match":open[0]?"Next match":"Latest result";
      const sm=f.summary,shown=o.done?[fm.score_a,fm.score_b]:sm.approved?[sm.a_games,sm.b_games]:null;
      ticket='<article class="tx-ticket"><div class="tx-tk-main"><span class="tx-tk-lbl">'+lbl+'</span><div class="tx-tk-teams"><div>'+mono(o.a,true)+'<b>'+esc(o.a)+'</b></div><span class="tx-tk-v">'+(shown?shown[0]+'–'+shown[1]:'v')+'</span><div>'+mono(o.b,true)+'<b>'+esc(o.b)+'</b></div></div><div class="tx-meta">'+'<span class="tn-meta">'+esc(rName[rk(fm)])+'</span>'+o.foot+'</div></div><div class="tx-tk-stub"><small>'+esc(trioState(fm,f,o))+'</small><button type="button" class="primary" data-centre-open="'+esc(fm.id)+'">'+(trioNeedsMe(f)&&!ended?'Your move':'Match centre')+'</button></div></article>';}
    // rounds
    const strip=rounds.length>1?'<div class="tx-rounds" role="tablist" aria-label="Rounds">'+rounds.map(r=>'<button type="button" role="tab" class="'+(r===selRound?'on':'')+'" data-tx-round="'+r+'">'+esc(rName[r])+'</button>').join("")+'</div>':'';
    const roundSecs=rounds.map(r=>{
      if(nextKo&&r===nextKo.k)return '<section class="tx-round" data-round="'+r+'"'+(r===selRound?'':' hidden')+'><div class="tx-round-head"><h3>'+esc(rName[r])+'</h3></div>'+nextKo.html+'</section>';
      const rm=live.filter(m=>rk(m)===r).sort((a,b)=>a.match_number-b.match_number);
      const dl=rm.map(m=>m.deadline_at).find(Boolean),roundOpen=rm.some(m=>["scheduled","rejected"].includes(m.status));
      return '<section class="tx-round" data-round="'+r+'"'+(r===selRound?'':' hidden')+'><div class="tx-round-head"><h3>'+esc(rName[r])+'</h3>'+(roundOpen&&!ended?dueCh(dl,true):'')+(st.tnAdmin&&roundOpen&&!ended?'<button type="button" class="secondary" data-set-deadline="'+esc(rm[0].stage_id)+'" data-round="'+rm[0].round_number+'">'+(dl?'Change deadline':'Set deadline')+'</button>':'')+'</div>'
        +rm.map(m=>fx[m.id]?trioRow(m,fx[m.id],cardOpts(m)):'').join("")+'</section>';
    }).join("");
    const byes=matches.filter(m=>!m.participant_b_id).map(m=>'<div class="tn-bye"><span><b>'+esc(nameOf(m.participant_a_id))+'</b> advances with a bye</span></div>').join("");
    const centres=live.map(m=>fx[m.id]?trioCentre(m,fx[m.id],cardOpts(m)):'').join("");
    const emptyMatches='<div class="tn-empty">'+(matches.length?'Fixtures are loading.':'Fixtures have not been made yet.'+'')+'</div>';
    const matchesPanel='<div class="tx-split"><div class="tx-main">'+confirmHtml+ticket+strip+(roundSecs||emptyMatches)+byes+'</div><aside class="tx-rail"><h3>League table</h3><div id="trioRail" class="tx-compact"></div><div id="trioRailMvp"></div></aside></div>';
    const stageAdmin=st.tnAdmin&&!ended?stages.map(s=>'<div class="tx-stage"><div><b>'+esc(s.name)+'</b><small>'+esc(s.stage_type.replaceAll("_"," "))+', '+esc(s.status)+'</small></div><div class="tn-actions"><button type="button" class="primary" data-generate-stage="'+esc(s.id)+'">Generate next round</button></div></div>').join(""):"";
    const manage=st.tnAdmin?'<div class="tx-manage">'+checklist+adminBar+(stageAdmin?'<h3>Fixtures</h3>'+stageAdmin:'')+queue+'</div>':"";
    const info='<div class="tx-info"><ol class="tx-how"><li><b>Lineup</b><span>Each team has an original lineup: 1st, 2nd and 3rd pick. Board 1 is 1st pick v 1st pick, and so on.</span></li><li><b>Home swap</b><span>Each fixture has a home team. Only the home captain may switch their 1st and 2nd pick, once, before the deadline and before boards 1 or 2 are played. The 3rd pick stays, and there is no counter-swap.</span></li><li><b>Play</b><span>'+tGames+' separate 1v1 games, one per board. The team with more games takes 3 points, a draw is 1 point.</span></li><li><b>Walkover</b><span>If a player cannot play a round, their captain reports it and an admin confirms. That board goes 3–0 to the opponent. If both are missing, neither side gets the board.</span></li><li><b>Replacement</b><span>A player who leaves the tournament is replaced by the Management Committee in the same slot, before the round starts. Each team can make up to 2 replacements.</span></li></ol><ul class="tx-facts">'+facts.map(f=>'<li><span>'+esc(f[0])+'</span><b>'+esc(f[1])+'</b></li>').join("")+'<li><span>Squad size</span><b>'+sz+' players</b></li></ul>'+(t.description?'<p class="tx-desc">'+esc(t.description)+'</p>':'')+peopleHtml+'</div>';
    const hasMatches=matches.length>0;
    const tabs=[["matches","Matches",hasMatches?live.length:null],["table","Table",null],["teams","Teams",rosters.length],["players","Players",null],["info","Info",null]].concat(st.tnAdmin?[["manage","Manage",null]]:[]);
    const cur=tabs.some(x=>x[0]===tnTab)?tnTab:(hasMatches?"matches":"teams");
    const panels={matches:matchesPanel,table:'<div class="tx-hrow"><h3 class="tx-h">League table</h3>'+infoTip('3 points for a win, 1 for a draw. Level on points: games difference, then goals.','Tiebreaks')+'</div><div id="trioLadder"><div class="tn-empty">Loading…</div></div>',teams:c.rosterHtml,players:'<h3 class="tx-h">Top performers</h3><div id="trioPerf"><div class="tn-empty">Loading…</div></div>',info,manage};
    return '<header class="tx-head" id="tnHero"><button type="button" class="tn-back" id="tnBack"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>All tournaments</button>'
      +'<div class="tx-title"><h2>'+esc(t.name)+'</h2><div class="tx-sub">'+tnStateHtml(t.status)+'<span>'+sz+'v'+sz+' team league</span><span>'+tGames+' games per fixture</span></div></div></header>'
      +banner+'<div class="tx-reg">'+regBtn+'</div>'
      +'<nav class="tx-tabs" role="tablist" aria-label="Tournament sections">'+tabs.map(x=>'<button type="button" role="tab" data-tx-tab="'+x[0]+'" class="'+(x[0]===cur?'on':'')+'">'+x[1]+(x[2]!=null?'<i>'+x[2]+'</i>':'')+'</button>').join("")+'</nav>'
      +tabs.map(x=>'<section class="tx-pane" data-tx-pane="'+x[0]+'"'+(x[0]===cur?'':' hidden')+'>'+panels[x[0]]+'</section>').join("")
      +'<div class="tx-sheet" id="txSheet" aria-hidden="true"><div class="tx-scrim" data-sheet-close></div><div class="tx-sheet-panel" role="dialog" aria-modal="true" aria-label="Match centre"><button type="button" class="tx-close" data-sheet-close aria-label="Close match centre">&times;</button><div class="tx-sheet-body">'+centres+'</div></div></div>';
  }
  function bindTrioPage(detail){
    const sheet=detail.querySelector("#txSheet");
    const closeSheet=()=>{tnSheet=null;sheet.classList.remove("open");sheet.setAttribute("aria-hidden","true");document.body.classList.remove("tx-lock");};
    const openSheet=mid=>{const c=detail.querySelector('.tx-centre[data-centre="'+mid+'"]');if(!c)return;sheet.querySelectorAll(".tx-centre").forEach(x=>x.hidden=x!==c);tnSheet=mid;sheet.classList.add("open");sheet.setAttribute("aria-hidden","false");document.body.classList.add("tx-lock");sheet.querySelector(".tx-sheet-panel").scrollTop=0;};
    detail.querySelectorAll("[data-centre-open]").forEach(b=>b.addEventListener("click",()=>openSheet(b.dataset.centreOpen)));
    detail.querySelectorAll("[data-sheet-close]").forEach(b=>b.addEventListener("click",closeSheet));
    if(!detail._txEsc){detail._txEsc=true;document.addEventListener("keydown",e=>{if(e.key==="Escape"){const sh=document.querySelector("#txSheet.open");if(sh){tnSheet=null;sh.classList.remove("open");document.body.classList.remove("tx-lock");}}});}
    detail.querySelectorAll("[data-tx-tab]").forEach(b=>b.addEventListener("click",()=>{tnTab=b.dataset.txTab;detail.querySelectorAll("[data-tx-tab]").forEach(x=>x.classList.toggle("on",x===b));detail.querySelectorAll("[data-tx-pane]").forEach(x=>x.hidden=x.dataset.txPane!==tnTab);const nav=detail.querySelector(".tx-tabs");if(nav&&nav.getBoundingClientRect().top<0)window.scrollTo({top:window.scrollY+nav.getBoundingClientRect().top-8});}));
    detail.querySelectorAll("[data-tx-round]").forEach(b=>b.addEventListener("click",()=>{tnRoundSel=Number(b.dataset.txRound);detail.querySelectorAll("[data-tx-round]").forEach(x=>x.classList.toggle("on",x===b));detail.querySelectorAll(".tx-round").forEach(x=>x.hidden=Number(x.dataset.round)!==tnRoundSel);}));
    if(tnSheet)openSheet(tnSheet);
  }
  function rosterSection(rosters,t,ended){
    const sz=Number(t.rules_json?.team_size)||0;
    const canAdd=state.tnAdmin&&!ended;
    const anyFx=rosters.some(r=>(r.home_games||0)+(r.away_games||0)>0);
    const cards=rosters.map(r=>{
      const n=r.members.length,full=sz&&n>=sz,bad=sz&&n!==sz;
      const list=Array.from({length:Math.max(sz,n)},(_,i)=>{const mb=r.members[i];
        const mv=r.can_order&&n>1?'<span class="tn-ord"><button type="button" data-ros-up="'+esc(r.team_id)+'" data-i="'+i+'" aria-label="Move '+esc(mb?mb.name:'')+' up"'+(i===0?' disabled':'')+'>&#9650;</button><button type="button" data-ros-up="'+esc(r.team_id)+'" data-i="'+(i+1)+'" aria-label="Move '+esc(mb?mb.name:'')+' down"'+(i>=n-1?' disabled':'')+'>&#9660;</button></span>':'';
        return mb?'<li><span class="tn-jer">'+(i+1)+'</span><span class="tn-ros-n">'+esc(mb.name)+(mb.captain?' <em class="tn-you">Captain</em>':'')+'<small>'+(PICK[i]||'')+'</small></span>'+mv
            +(r.can_replace?'<button type="button" class="tn-repl" data-ros-repl="'+esc(mb.id)+'" data-team="'+esc(r.team_id)+'" data-name="'+esc(mb.name)+'" data-cap="'+(mb.captain?1:0)+'">Replace</button>':'')
            +(r.can_manage&&!mb.captain?'<button type="button" class="tn-x" data-roster-remove="'+esc(mb.id)+'" aria-label="Remove '+esc(mb.name)+'">&times;</button>':'')+'</li>'
          :'<li class="open"><span class="tn-jer">'+(i+1)+'</span><span class="tn-ros-n">Open slot<small>'+(PICK[i]||'')+'</small></span></li>';}).join("");
      const add=r.can_manage&&!full?'<div class="tn-ros-add"><select data-ros-pick="'+esc(r.team_id)+'"><option value="">Add a registered player</option></select><input type="text" maxlength="60" placeholder="or type a name" data-ros-name="'+esc(r.team_id)+'"><button type="button" class="secondary" data-roster-add="'+esc(r.team_id)+'">Add</button></div>':'';
      const repl=r.can_replace?'<div class="tn-ros-add tn-repl-form" data-repl-form="'+esc(r.team_id)+'" hidden><b data-repl-title></b><select data-repl-pick><option value="">Choose a registered player</option></select><input type="text" maxlength="60" placeholder="or type a name" data-repl-name><input type="text" maxlength="120" placeholder="Reason (optional)" data-repl-why><button type="button" class="primary" data-repl-go>Replace player</button><button type="button" class="secondary" data-repl-cancel>Cancel</button></div>':'';
      const chips=(sz?'<span class="tn-chip'+(bad?' warn':'')+'">'+n+' of '+sz+' players</span>':'')+(r.status!=="confirmed"?'<span class="tn-chip">'+esc(r.status)+'</span>':'')
        +(anyFx?'<span class="tn-chip">'+(r.home_games||0)+' home · '+(r.away_games||0)+' away</span>':'')+(r.replacements?'<span class="tn-chip warn">'+r.replacements+' of 2 replacements used</span>':'');
      return '<article class="tn-ros'+(bad&&!ended?' short':'')+'"><div class="tn-ros-head"><b>'+esc(r.team_name)+'</b>'+chips+'</div><ul>'+list+'</ul>'+add+repl+'</article>';
    }).join("");
    const create=canAdd&&!anyFx?'<div class="tn-ros-create"><b>Add a team</b><input type="text" id="rosNewName" maxlength="100" placeholder="Team name"><select id="rosNewCaptain"><option value="">Choose the captain</option></select><button type="button" class="secondary" id="rosCreate">Create team</button></div>':'';
    const note=sz?infoTip('Each team needs exactly '+sz+' players. The order is the original lineup: 1st, 2nd and 3rd pick. '+(anyFx?'Only the Management Committee can change it or replace a player (up to 2 per team).':'This is the final lineup for every round. Only the Management Committee can change it.'),'Lineup rules'):'';
    return '<section class="tn-section"><div class="tn-section-head"><h3>Teams</h3><span class="tn-count">'+rosters.length+'</span></div>'+note+(cards?'<div class="tn-ros-grid">'+cards+'</div>':'<div class="tn-empty">No teams yet.</div>')+create+'</section>';
  }
  async function bindRosters(detail,id,rosters,t){
    const fail0=m=>{status("tournamentStatus",m,"error");toast(m);};
    detail.querySelectorAll("[data-ros-up]").forEach(b=>b.addEventListener("click",async()=>{
      const r=rosters.find(x=>x.team_id===b.dataset.rosUp),i=Number(b.dataset.i);if(!r||i<1||i>=r.members.length)return;
      const ids=r.members.map(x=>x.id);[ids[i-1],ids[i]]=[ids[i],ids[i-1]];
      b.disabled=true;
      const {error}=await client.rpc("tournament_trio_set_order",{p_team_id:r.team_id,p_members:ids});
      if(error){b.disabled=false;fail0(error.message);return;}
      toast("Lineup order saved.");openTournament(id,{keep:true});
    }));
    const needPicker=rosters.some(r=>r.can_manage||r.can_replace)||!!detail.querySelector("#rosNewCaptain");
    if(!needPicker)return;
    const q=await client.from("players").select("user_id,display_name,active").not("user_id","is",null).eq("active",true).order("display_name");
    const used=new Set(rosters.flatMap(r=>r.members.map(x=>x.user_id).filter(Boolean)));
    const opts=(q.data||[]).filter(p=>!used.has(p.user_id)).map(p=>'<option value="'+esc(p.user_id)+'">'+esc(p.display_name||"Player")+'</option>').join("");
    detail.querySelectorAll("[data-ros-pick],[data-repl-pick]").forEach(sel=>sel.insertAdjacentHTML("beforeend",opts));
    detail.querySelectorAll("[data-ros-repl]").forEach(b=>b.addEventListener("click",()=>{
      const form=detail.querySelector('[data-repl-form="'+b.dataset.team+'"]');if(!form)return;
      form.hidden=false;form.dataset.member=b.dataset.rosRepl;form.dataset.cap=b.dataset.cap;
      form.querySelector("[data-repl-title]").textContent="Replace "+b.dataset.name+(b.dataset.cap==="1"?" (captain: choose a registered player)":"");
      form.querySelector("[data-repl-pick]").focus();
    }));
    detail.querySelectorAll("[data-repl-cancel]").forEach(b=>b.addEventListener("click",()=>{b.closest("[data-repl-form]").hidden=true;}));
    detail.querySelectorAll("[data-repl-go]").forEach(b=>b.addEventListener("click",async()=>{
      const form=b.closest("[data-repl-form]"),u=form.querySelector("[data-repl-pick]").value,nm=form.querySelector("[data-repl-name]").value.trim();
      if(!u&&!nm){fail("Choose a registered player or type a name.");return;}
      if(u&&nm){fail("Use either the list or a typed name, not both.");return;}
      if(!confirm("Replace this player? The new player takes the same slot in every fixture not yet played. This uses one of the team's 2 replacements."))return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_trio_replace_player",{p_member_id:form.dataset.member,p_user_id:u||null,p_name:u?null:nm,p_reason:form.querySelector("[data-repl-why]").value.trim()||null});
      if(error){b.disabled=false;fail(error.message);return;}
      toast("Player replaced.");openTournament(id,{keep:true});
    }));
    detail.querySelector("#rosNewCaptain")?.insertAdjacentHTML("beforeend",opts);
    const fail=m=>{status("tournamentStatus",m,"error");toast(m);};
    detail.querySelectorAll("[data-roster-add]").forEach(b=>b.addEventListener("click",async()=>{
      const tid=b.dataset.rosterAdd,uidv=detail.querySelector('[data-ros-pick="'+tid+'"]').value,nm=detail.querySelector('[data-ros-name="'+tid+'"]').value.trim();
      if(!uidv&&!nm){fail("Choose a registered player or type a name.");return;}
      if(uidv&&nm){fail("Use either the list or a typed name, not both.");return;}
      b.disabled=true;
      const {error}=await client.rpc("tournament_team_add_member",{p_team_id:tid,p_user_id:uidv||null,p_cobeg_member_id:null,p_external_name:uidv?null:nm});
      if(error){b.disabled=false;fail(error.message);return;}
      toast("Player added.");openTournament(id,{keep:true});
    }));
    detail.querySelectorAll("[data-roster-remove]").forEach(b=>b.addEventListener("click",async()=>{
      if(!confirm("Remove this player from the team?"))return;
      const {error}=await client.rpc("tournament_team_remove_member",{p_member_id:b.dataset.rosterRemove});
      if(error){fail(error.message);return;}
      toast("Player removed.");openTournament(id,{keep:true});
    }));
    detail.querySelector("#rosCreate")?.addEventListener("click",async()=>{
      const nm=detail.querySelector("#rosNewName").value.trim(),cap=detail.querySelector("#rosNewCaptain").value;
      if(nm.length<2||!cap){fail("Enter a team name and choose a captain.");return;}
      const {error}=await client.rpc("tournament_admin_create_team",{p_tournament_id:id,p_team_name:nm,p_captain_user_id:cap});
      if(error){fail(error.message);return;}
      toast("Team created.");openTournament(id,{keep:true});
    });
  }
  async function loadTrioPerf(id){
    const box=$("trioPerf");if(!box)return;
    const {data,error}=await client.rpc("tournament_trio_top_performers",{p_tournament_id:id});
    if(error){box.innerHTML='<div class="tn-empty">Could not load top performers.</div>';return;}
    if(!(data||[]).length){box.innerHTML='<div class="tn-empty">Appears once the first game is approved.</div>';return;}
    const top=data[0],maxG=Math.max(...data.map(x=>Number(x.goals_for)),1);
    const mvp='<div class="tn-mvp"><span class="tn-mvp-tag">&#9733; Top performer</span><span class="tn-av big" aria-hidden="true"'+av(top.player_name)+'>'+esc(initials(top.player_name))+'</span><div><b>'+esc(top.player_name)+'</b><small>'+esc(top.team_name)+'</small></div><dl><div><dt>Won</dt><dd>'+top.wins+'</dd></div><div><dt>Played</dt><dd>'+top.played+'</dd></div><div><dt>Goals</dt><dd>'+top.goals_for+'</dd></div></dl></div>';
    const rm=$("trioRailMvp");if(rm)rm.innerHTML='<h3>Top performer</h3>'+mvp;
    box.innerHTML=mvp+'<ol class="tn-perf">'+data.map((x,i)=>'<li><span class="rk">'+(i+1)+'</span><div class="nm"><b>'+esc(x.player_name)+'</b><small>'+esc(x.team_name)+' &middot; '+x.wins+'W '+x.draws+'D '+x.losses+'L</small><span class="bar"><i style="width:'+Math.round(Number(x.goals_for)/maxG*100)+'%"></i></span></div><span class="g">'+x.goals_for+'<small>goals</small></span></li>').join("")+'</ol>';
  }
  async function loadTrioLadder(stages,matches,myPartIds){
    const box=$("trioLadder");if(!box)return;
    const parts=[];
    for(const sg of stages.filter(x=>matches.some(m=>m.stage_id===x.id))){
      const {data,error}=await client.rpc("tournament_standings_for_stage",{p_stage_id:sg.id});
      if(error){box.innerHTML='<div class="tn-empty">Could not load the table.</div>';return;}
      const form=pid=>matches.filter(m=>m.stage_id===sg.id&&m.status==="approved"&&(m.participant_a_id===pid||m.participant_b_id===pid)).sort((a,b)=>a.round_number-b.round_number||a.match_number-b.match_number).slice(-5)
        .map(m=>m.winner_participant_id===pid?"w":m.winner_participant_id?"l":"d");
      parts.push((stages.length>1?'<h4 class="tn-lad-stage">'+esc(sg.name)+'</h4>':'')+'<div class="tn-ladder"><div class="tn-lad-row head"><span>#</span><span>Team</span><span>P</span><span>W-D-L</span><span>GD</span><span>Pts</span></div>'
        +(data||[]).map((x,i)=>'<div class="tn-lad-row r'+(i+1)+(myPartIds.has(x.participant_id)?' mine':'')+'"><span class="rk">'+(i+1)+'</span><span class="tm"><b>'+esc(x.entrant_name)+'</b><span class="tn-form">'+form(x.participant_id).map(c=>'<i class="'+c+'">'+c.toUpperCase()+'</i>').join("")+'</span></span><span>'+x.played+'</span><span>'+x.wins+'-'+x.draws+'-'+x.losses+'</span><span>'+(x.score_difference>0?'+':'')+x.score_difference+'</span><span class="pts">'+x.points+'</span></div>').join("")+'</div>');
    }
    const lh=parts.join("")||'<div class="tn-empty">The table appears once fixtures exist.</div>';
    box.innerHTML=lh;const rail=$("trioRail");if(rail)rail.innerHTML=lh;
  }
  function bindTrio(detail,id){
    const fail=m=>{status("tournamentStatus",m,"error");toast(m);};
    const again=msg=>{if(msg)toast(msg);openTournament(id,{keep:true});};
    detail.querySelectorAll("[data-trio-hswap]").forEach(b=>b.addEventListener("click",async()=>{
      if(!confirm("Switch your 1st and 2nd pick for this fixture? The 3rd pick stays. This is your one swap and it is final."))return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_trio_home_swap",{p_match_id:b.dataset.trioHswap});
      if(error){b.disabled=false;fail(error.message);return;}
      tnSheet=b.dataset.trioHswap;again("Swap made.");
    }));
    detail.querySelectorAll("[data-trio-report]").forEach(b=>b.addEventListener("click",async()=>{
      const why=prompt("Report "+b.dataset.who+" as unavailable for this round? If an admin confirms, this board goes 3–0 to the opponent.\n\nReason (optional):","");
      if(why===null)return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_trio_report_unavailable",{p_board_id:b.dataset.trioReport,p_reason:why.trim()||null});
      if(error){b.disabled=false;fail(error.message);return;}
      tnSheet=b.closest("[data-centre]")?.dataset.centre||tnSheet;again("Reported. An admin will confirm the walkover.");
    }));
    const woDecide=async(b,ok)=>{
      if(!confirm(ok?"Confirm the walkover? The board goes 3–0 to the opponent.":"Reject this report?"))return;
      const {error}=await client.rpc("tournament_trio_decide_unavailable",{p_report_id:ok?b.dataset.trioWoOk:b.dataset.trioWoNo,p_approve:ok});
      if(error){fail(error.message);return;}
      tnSheet=b.closest("[data-centre]")?.dataset.centre||tnSheet;again(ok?"Walkover confirmed.":"Report rejected.");
    };
    detail.querySelectorAll("[data-trio-wo-ok]").forEach(b=>b.addEventListener("click",()=>woDecide(b,true)));
    detail.querySelectorAll("[data-trio-wo-no]").forEach(b=>b.addEventListener("click",()=>woDecide(b,false)));
    detail.querySelectorAll("[data-trio-wo-side]").forEach(sel=>sel.addEventListener("change",async()=>{
      const v=sel.value;if(!v)return;
      const txt={a:"Give this board 3–0 to the away side?",b:"Give this board 3–0 to the home side?",both:"Record a double walkover (0–0, neither side gets the board)?",clear:"Clear the walkover and reopen this board?"}[v];
      if(!confirm(txt)){sel.value="";return;}
      const {error}=await client.rpc("tournament_trio_admin_walkover",{p_board_id:sel.dataset.trioWoSide,p_side:v,p_reason:null});
      if(error){sel.value="";fail(error.message);return;}
      tnSheet=sel.closest("[data-centre]")?.dataset.centre||tnSheet;again(v==="clear"?"Walkover cleared.":"Walkover saved.");
    }));
    detail.querySelectorAll("form[data-trio-score]").forEach(f=>f.addEventListener("submit",async ev=>{
      ev.preventDefault();
      const ins=f.querySelectorAll("input"),a=ins[0].value.trim(),z=ins[1].value.trim();
      if(!/^\d{1,2}$/.test(a)||!/^\d{1,2}$/.test(z)){fail("Enter a whole-number score (0 to 99) in both boxes.");return;}
      const admin=f.dataset.kind==="admin";
      if(!confirm((admin?"Save and approve ":"Submit ")+f.dataset.na+" "+a+" – "+z+" "+f.dataset.nb+"?"))return;
      const b=f.querySelector("button");b.disabled=true;
      const args={p_board_id:f.dataset.trioScore,p_score_a:Number(a),p_score_b:Number(z)};
      const {error}=admin?await client.rpc("tournament_trio_admin_set_game",{...args,p_reason:"Admin-entered score"}):await client.rpc("tournament_trio_submit_game",args);
      if(error){b.disabled=false;fail(error.message);return;}
      again(admin?"Game saved and approved.":"Score submitted.");
    }));
    detail.querySelectorAll("[data-trio-confirm]").forEach(b=>b.addEventListener("click",async()=>{
      const ok=b.dataset.v==="1";
      const {error}=await client.rpc("tournament_trio_confirm_game",{p_board_id:b.dataset.trioConfirm,p_confirm:ok,p_reason:ok?null:"Disputed by opponent"});
      if(error){fail(error.message);return;}
      again(ok?"Score confirmed.":"Score disputed. An admin will review it.");
    }));
    detail.querySelectorAll("[data-trio-review]").forEach(b=>b.addEventListener("click",async()=>{
      const {error}=await client.rpc("tournament_trio_review_game",{p_board_id:b.dataset.trioReview,p_decision:b.dataset.d,p_reason:null});
      if(error){fail(error.message);return;}
      again(b.dataset.d==="approve"?"Game approved.":"Score rejected. Players can submit again.");
    }));
    detail.querySelectorAll("[data-motm-go]").forEach(b=>b.addEventListener("click",async()=>{
      const mid=b.dataset.motmGo,pick=detail.querySelector('input[name="motm-'+mid+'"]:checked');
      if(!pick){fail("Choose a player first.");return;}
      const nm=pick.closest("label").querySelector("b").textContent;
      if(!confirm("Make "+nm+" the Man of the Match?"+(b.textContent.startsWith("Change")?"":" This is final.")))return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_trio_set_motm",{p_match_id:mid,p_member_id:pick.value});
      if(error){b.disabled=false;fail(error.message);return;}
      tnSheet=mid;again("MOTM saved.");
    }));
    detail.querySelectorAll("[data-card-result]").forEach(b=>b.addEventListener("click",()=>trioCard("result",b.dataset.cardResult,b)));
    detail.querySelectorAll("[data-card-motm]").forEach(b=>b.addEventListener("click",()=>trioCard("motm",b.dataset.cardMotm,b)));
    detail.querySelectorAll("[data-trio-decide]").forEach(b=>b.addEventListener("click",async()=>{
      if(!confirm("Give this fixture to "+b.textContent+"?"))return;
      const {error}=await client.rpc("tournament_trio_admin_decide",{p_match_id:b.dataset.trioDecide,p_winner:b.dataset.w,p_reason:"Level on games and goals"});
      if(error){fail(error.message);return;}
      again("Winner saved.");
    }));
  }
  
  /* ================= World Cup 48 format: the draw and group tables ================= */
  let wcPoll=null;
  async function wcDraw(id,t,stages,matches,nameOf,ended){
    const body=$("wcDrawBody");if(!body)return;
    clearInterval(wcPoll);
    const gs=stages.find(s=>s.stage_type==="group");
    const [eq,gq]=await Promise.all([
      client.from("tournament_draw_entries").select("participant_id,pot,rating,games,rank_no,group_id,draw_order,drawn_at").eq("tournament_id",id).order("rank_no"),
      gs?client.from("tournament_groups").select("id,name,sequence_number").eq("stage_id",gs.id).order("sequence_number"):Promise.resolve({data:[]})
    ]);
    const E=eq.data||[],G=gq.data||[];
    if(!E.length){body.innerHTML='<div class="tn-empty">The pots have not been set yet.</div>';return;}
    const drawn=E.filter(e=>e.drawn_at).sort((a,b)=>a.draw_order-b.draw_order),started=drawn.length>0,complete=drawn.length===E.length;
    const last=drawn[drawn.length-1],gName=gid=>(G.find(g=>g.id===gid)||{}).name||"?";
    const admin=state.tnAdmin&&!ended;
    const potCount=[1,2,3,4].map(p=>E.filter(e=>e.pot===p).length);
    const curPot=complete?null:Math.min(...E.filter(e=>!e.drawn_at).map(e=>e.pot));
    const head=complete?'<div class="wc-status done"><b>Draw complete.</b> '+(matches.some(m=>m.stage_id===(gs&&gs.id))?'Matchday 1 fixtures are below.':'')+'</div>'
      :started?'<div class="wc-status live"><span class="wc-dot"></span><b>Draw in progress</b> · '+drawn.length+' of '+E.length+' drawn · Pot '+curPot+'</div>'
      :'<div class="wc-status"><b>The draw hasn’t started.</b> '+(admin?'Check the pots, move anyone who is in the wrong pot, then start the draw.':'Groups appear here live when the admins start the draw.')+'</div>';
    const latest=last&&!complete?'<div class="wc-latest" key="'+esc(last.participant_id)+'"><span>Pot '+last.pot+'</span><b>'+esc(nameOf(last.participant_id))+'</b><em>Group '+esc(gName(last.group_id))+'</em></div>':'';
    const groups='<div class="wc-groups">'+G.map(g=>{
      const inG=E.filter(e=>e.group_id===g.id&&e.drawn_at).sort((a,b)=>a.pot-b.pot);
      return '<div class="wc-group'+(last&&last.group_id===g.id&&!complete?' hot':'')+'"><h5>Group '+esc(g.name)+'</h5><ol>'+[1,2,3,4].map(p=>{const x=inG.find(e=>e.pot===p);
        return '<li class="'+(x?'in':'')+(last&&x&&x.participant_id===last.participant_id&&!complete?' new':'')+'"><i>'+p+'</i>'+(x?esc(nameOf(x.participant_id)):'<span>Pot '+p+'</span>')+'</li>';}).join("")+'</ol></div>';
    }).join("")+'</div>';
    const pots=complete?'':'<div class="wc-pots">'+[1,2,3,4].filter(p=>!started||E.some(e=>e.pot===p&&!e.drawn_at)).map(p=>'<div class="wc-pot'+(p===curPot&&started?' cur':'')+'"><h5>Pot '+p+' <small>'+potCount[p-1]+'/12</small></h5><ul>'+E.filter(e=>e.pot===p).map(e=>
      '<li class="'+(e.drawn_at?'gone':'')+'"><span>'+esc(nameOf(e.participant_id))+'</span>'+(admin&&!started?'<select data-wc-pot="'+esc(e.participant_id)+'" aria-label="Pot for '+esc(nameOf(e.participant_id))+'">'+[1,2,3,4].map(n=>'<option value="'+n+'"'+(n===e.pot?' selected':'')+'>Pot '+n+'</option>').join("")+'</select>':'')+'<small title="Rating · games played">'+Number(e.rating).toFixed(2)+' · '+e.games+'g</small></li>').join("")+'</ul></div>').join("")+'</div>';
    const potsOk=potCount.every(n=>n===12);
    const ctrls=admin&&!complete?'<div class="wc-ctrls">'
      +(!started&&!potsOk?'<p class="small wc-warn">Each pot needs exactly 12 players before the draw (now '+potCount.join(" / ")+').</p>':'')
      +'<button type="button" class="primary" data-wc-draw="next"'+(!started&&!potsOk?' disabled':'')+'>'+(started?'Draw next':'Start the draw')+'</button>'
      +'<button type="button" class="secondary" data-wc-draw="pot"'+(!started&&!potsOk?' disabled':'')+'>Draw the rest of Pot '+(curPot||1)+'</button>'
      +'<button type="button" class="secondary" data-wc-draw="all"'+(!started&&!potsOk?' disabled':'')+'>Draw everything</button>'
      +(!started?'<button type="button" class="secondary" data-wc-recalc>Recalculate pots</button>':'')
      +'<p class="small">BPC Trio teammates are never drawn into the same group. When the last player is drawn, Matchday 1 is published with a 2-day deadline.</p></div>':'';
    const help='';
    body.innerHTML=head+latest+ctrls+(started?groups+pots:pots+help+groups);
    body.querySelectorAll("[data-wc-pot]").forEach(sel=>sel.addEventListener("change",async()=>{
      const {error}=await client.rpc("tournament_wc_set_pot",{p_tid:id,p_participant:sel.dataset.wcPot,p_pot:Number(sel.value)});
      if(error){toast(error.message);}
      wcDraw(id,t,stages,matches,nameOf,ended);
    }));
    body.querySelector("[data-wc-recalc]")?.addEventListener("click",async()=>{
      if(!confirm("Recalculate every player's rating and pot? Manual pot changes will be lost."))return;
      const {error}=await client.rpc("tournament_wc_recompute_pots",{p_tid:id});if(error)toast(error.message);
      wcDraw(id,t,stages,matches,nameOf,ended);
    });
    body.querySelectorAll("[data-wc-draw]").forEach(b=>b.addEventListener("click",async()=>{
      const mode=b.dataset.wcDraw;
      if(mode==="all"&&!confirm("Draw every remaining player now?"))return;
      if(!started&&!confirm("Start the draw? Pots are locked once the first player is drawn."))return;
      body.querySelectorAll("[data-wc-draw]").forEach(x=>x.disabled=true);
      const {data,error}=await client.rpc("tournament_wc_draw",{p_tid:id,p_mode:mode});
      if(error){toast(error.message);status("tournamentStatus",error.message,"error");}
      if(data&&data.relaxed)toast("Heads up: some BPC Trio teammates had to share a group in this pot.");
      if(data&&data.remaining===0){toast("Draw complete. Matchday 1 is live.");await openTournament(id,{keep:true});return;}
      wcDraw(id,t,stages,matches,nameOf,ended);
    }));
    // live updates for everyone watching while the draw is running
    if(started&&!complete){
      wcPoll=setInterval(async()=>{
        if(!document.body.contains(body)||document.hidden){if(!document.body.contains(body))clearInterval(wcPoll);return;}
        const {data}=await client.from("tournament_draw_entries").select("draw_order").eq("tournament_id",id).not("drawn_at","is",null).order("draw_order",{ascending:false}).limit(1);
        const n=data&&data[0]?data[0].draw_order:0;
        if(n!==(last?last.draw_order:0)){clearInterval(wcPoll);if(n===E.length)openTournament(id,{keep:true});else wcDraw(id,t,stages,matches,nameOf,ended);}
      },4000);
    }
  }

  /* ---- Downloadable table cards (drawn in code, 1080x1350) ---- */
  let wcCrest=null;
  function wcLoadCrest(){if(wcCrest)return wcCrest;wcCrest=new Promise(res=>{const im=new Image();im.onload=()=>res(im);im.onerror=()=>res(null);im.src="icons/icon-512.png";});return wcCrest;}
  function wcFit(ctx,text,max,size,weight){let s=size;ctx.font=weight+" "+s+"px 'Bricolage Grotesque',system-ui,sans-serif";while(ctx.measureText(text).width>max&&s>18){s-=2;ctx.font=weight+" "+s+"px 'Bricolage Grotesque',system-ui,sans-serif";}return s;}
  function wcRR(ctx,x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();}
  function wcBase(ctx,crest,tour,title,sub){
    const W=1080,H=1350,F="'Bricolage Grotesque',system-ui,sans-serif";
    const g=ctx.createLinearGradient(0,0,W,H);g.addColorStop(0,"#0c1a38");g.addColorStop(1,"#050b18");ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    // faint pitch lines
    ctx.strokeStyle="rgba(255,255,255,.045)";ctx.lineWidth=4;ctx.beginPath();ctx.arc(W/2,H+40,330,Math.PI,2*Math.PI);ctx.stroke();ctx.strokeRect(-10,H-120,W+20,200);
    for(let x=0;x<W;x+=120){ctx.fillStyle=x/120%2?"rgba(255,255,255,.012)":"rgba(0,0,0,0)";ctx.fillRect(x,0,120,H);}
    ctx.fillStyle="#f6b73c";ctx.fillRect(0,0,W,12);
    if(crest){ctx.save();ctx.beginPath();ctx.arc(126,126,62,0,Math.PI*2);ctx.clip();ctx.drawImage(crest,64,64,124,124);ctx.restore();ctx.strokeStyle="rgba(246,183,60,.7)";ctx.lineWidth=4;ctx.beginPath();ctx.arc(126,126,63,0,Math.PI*2);ctx.stroke();}
    ctx.fillStyle="#9fb0d4";ctx.font="700 30px "+F;ctx.textBaseline="alphabetic";ctx.fillText(tour.toUpperCase().slice(0,40),crest?214:64,108);
    ctx.fillStyle="#fff";wcFit(ctx,title,W-(crest?214:64)-64,96,"800");ctx.fillText(title,crest?214:64,192);
    if(sub){ctx.fillStyle="#f6b73c";ctx.font="700 28px "+F;ctx.fillText(sub,64,262);}
    const now=new Date();ctx.fillStyle="#7f8fb2";ctx.font="600 24px "+F;
    ctx.fillText("Updated "+now.toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"})+", "+now.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}),64,H-56);
    ctx.textAlign="right";ctx.fillText("Brahmanbaria Pes Club",W-64,H-56);ctx.textAlign="left";
    return F;
  }
  function wcGroupCard(ctx,crest,tour,g,list){
    const W=1080,F=wcBase(ctx,crest,tour,"Group "+g,"Group table · "+list.reduce((a,r)=>a+r.played,0)/2+" of 6 matches played");
    const cols=[["P",560],["W",630],["D",695],["L",760],["GD",850],["PTS",975]];
    ctx.fillStyle="#7f8fb2";ctx.font="700 26px "+F;ctx.textAlign="center";cols.forEach(([t,x])=>ctx.fillText(t,x,340));ctx.textAlign="left";ctx.fillText("PLAYER",150,340);
    list.forEach((r,i)=>{
      const y=370+i*190,h=168,top2=r.pos<=2,third=r.pos===3;
      ctx.fillStyle=top2?"rgba(19,164,107,.20)":third?"rgba(70,120,255,.16)":"rgba(255,255,255,.05)";wcRR(ctx,48,y,W-96,h,26);ctx.fill();
      ctx.fillStyle=top2?"#13a46b":third?"#5b8cff":"#3a4766";wcRR(ctx,48,y,14,h,7);ctx.fill();
      ctx.fillStyle=top2?"#3ee39a":third?"#8fb0ff":"#9fb0d4";ctx.font="800 58px "+F;ctx.textAlign="center";ctx.fillText(String(r.pos),110,y+h/2+20);
      ctx.textAlign="left";ctx.fillStyle="#fff";wcFit(ctx,r.entrant_name,370,44,"800");ctx.fillText(r.entrant_name,150,y+h/2+4);
      ctx.font="600 24px "+F;ctx.fillStyle=top2?"#7fe9b8":third?"#a9c0ff":"#7f8fb2";
      ctx.fillText(top2?"Round of 32 spot":third?"Best-third race · #"+r.third_rank+" of 12":"",150,y+h/2+44);
      ctx.textAlign="center";
      [[r.played,560],[r.wins,630],[r.draws,695],[r.losses,760]].forEach(([v,x])=>{ctx.fillStyle="#c9d4ec";ctx.font="700 40px "+F;ctx.fillText(String(v),x,y+h/2+14);});
      ctx.fillStyle="#c9d4ec";ctx.fillText((r.gd>0?"+":"")+r.gd,850,y+h/2+14);
      ctx.fillStyle="#f6b73c";wcRR(ctx,915,y+h/2-48,120,96,20);ctx.fill();ctx.fillStyle="#1a1200";ctx.font="800 56px "+F;ctx.fillText(String(r.points),975,y+h/2+20);
      ctx.textAlign="left";
    });
    ctx.fillStyle="#9fb0d4";ctx.font="600 25px "+F;
    ctx.fillText("Top 2 and the 8 best third-placed players reach the Round of 32.",64,1150);
    ctx.fillText("Level on points: head-to-head, then goal difference, then goals scored.",64,1190);
  }
  function wcThirdCard(ctx,crest,tour,list){
    const W=1080,F=wcBase(ctx,crest,tour,"Best third-placed","All 12 groups · top 8 reach the Round of 32");
    const cols=[["GRP",600],["P",690],["GD",790],["GF",880],["PTS",985]];
    ctx.fillStyle="#7f8fb2";ctx.font="700 24px "+F;ctx.textAlign="center";cols.forEach(([t,x])=>ctx.fillText(t,x,330));ctx.textAlign="left";ctx.fillText("PLAYER",150,330);
    list.forEach((r,i)=>{
      const y=350+i*66+(i>=8?22:0),h=58,ok=r.third_rank<=8;
      ctx.fillStyle=ok?"rgba(70,120,255,.17)":"rgba(255,255,255,.04)";wcRR(ctx,48,y,W-96,h,16);ctx.fill();
      ctx.textAlign="center";ctx.fillStyle=ok?"#8fb0ff":"#6c7a9a";ctx.font="800 32px "+F;ctx.fillText(String(r.third_rank),104,y+41);
      ctx.textAlign="left";ctx.fillStyle=ok?"#fff":"#9aa6c2";wcFit(ctx,r.entrant_name,420,32,"700");ctx.fillText(r.entrant_name,150,y+40);
      ctx.textAlign="center";ctx.font="700 30px "+F;
      ctx.fillStyle=ok?"#c9d4ec":"#7f8aa4";
      ctx.fillText(r.group_name,600,y+40);ctx.fillText(String(r.played),690,y+40);ctx.fillText((r.gd>0?"+":"")+r.gd,790,y+40);ctx.fillText(String(r.gf),880,y+40);
      ctx.fillStyle=ok?"#f6b73c":"#8c7a52";ctx.font="800 34px "+F;ctx.fillText(String(r.points),985,y+41);ctx.textAlign="left";
      if(i===7){ctx.strokeStyle="#f6b73c";ctx.lineWidth=3;ctx.setLineDash([14,10]);ctx.beginPath();ctx.moveTo(48,y+h+20);ctx.lineTo(W-48,y+h+20);ctx.stroke();ctx.setLineDash([]);
        ctx.fillStyle="#0a1530";ctx.fillRect(W/2-150,y+h+6,300,28);ctx.fillStyle="#f6b73c";ctx.font="700 22px "+F;ctx.textAlign="center";ctx.fillText("Top 8 go through",W/2,y+h+28);ctx.textAlign="left";}
    });
    ctx.fillStyle="#9fb0d4";ctx.font="600 25px "+F;ctx.fillText("Ranked by points, then goal difference, then goals scored.",64,1230);
  }

  function wcAllCard(ctx,crest,tour,rows,W,H){
    const F="'Bricolage Grotesque',system-ui,sans-serif";
    const g=ctx.createLinearGradient(0,0,W,H);g.addColorStop(0,"#0c1a38");g.addColorStop(1,"#050b18");ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    ctx.fillStyle="#f6b73c";ctx.fillRect(0,0,W,14);
    if(crest){ctx.save();ctx.beginPath();ctx.arc(130,128,66,0,Math.PI*2);ctx.clip();ctx.drawImage(crest,64,62,132,132);ctx.restore();ctx.strokeStyle="rgba(246,183,60,.7)";ctx.lineWidth=4;ctx.beginPath();ctx.arc(130,128,67,0,Math.PI*2);ctx.stroke();}
    ctx.fillStyle="#9fb0d4";ctx.font="700 32px "+F;ctx.fillText(tour.toUpperCase().slice(0,40),224,106);
    ctx.fillStyle="#fff";ctx.font="800 92px "+F;ctx.fillText("Group stage tables",224,192);
    const played=rows.reduce((a,r)=>a+r.played,0)/2;
    ctx.fillStyle="#f6b73c";ctx.font="700 30px "+F;ctx.fillText(played+" of 72 matches played · top 2 and 8 best third-placed go through",64,262);
    const groups=[...new Set(rows.map(r=>r.group_name))];
    const cols=3,pad=48,gap=30,cw=(W-pad*2-gap*(cols-1))/cols,ch=430,top=310;
    groups.forEach((gn,i)=>{
      const x=pad+(i%cols)*(cw+gap),y=top+Math.floor(i/cols)*(ch+gap);
      ctx.fillStyle="rgba(255,255,255,.05)";wcRR(ctx,x,y,cw,ch,26);ctx.fill();
      ctx.fillStyle="#f6b73c";wcRR(ctx,x+20,y+20,170,52,26);ctx.fill();
      ctx.fillStyle="#1a1200";ctx.font="800 32px "+F;ctx.textAlign="center";ctx.fillText("Group "+gn,x+105,y+57);
      ctx.fillStyle="#7f8fb2";ctx.font="700 22px "+F;[["P",cw-210],["GD",cw-130],["PTS",cw-50]].forEach(([t,dx])=>ctx.fillText(t,x+dx,y+56));
      ctx.textAlign="left";
      rows.filter(r=>r.group_name===gn).sort((a,b)=>a.pos-b.pos).forEach((r,k)=>{
        const ry=y+92+k*82,top2=r.pos<=2,third=r.pos===3&&r.qualified;
        ctx.fillStyle=top2?"rgba(19,164,107,.22)":third?"rgba(70,120,255,.18)":"rgba(255,255,255,.03)";wcRR(ctx,x+14,ry,cw-28,70,16);ctx.fill();
        ctx.fillStyle=top2?"#3ee39a":third?"#8fb0ff":"#7f8fb2";ctx.font="800 32px "+F;ctx.textAlign="center";ctx.fillText(String(r.pos),x+48,ry+47);
        ctx.textAlign="left";ctx.fillStyle="#fff";wcFit(ctx,r.entrant_name,cw-330,30,"700");ctx.fillText(r.entrant_name,x+80,ry+46);
        ctx.textAlign="center";ctx.fillStyle="#c9d4ec";ctx.font="700 30px "+F;ctx.fillText(String(r.played),x+cw-210,ry+46);ctx.fillText((r.gd>0?"+":"")+r.gd,x+cw-130,ry+46);
        ctx.fillStyle="#f6b73c";ctx.font="800 34px "+F;ctx.fillText(String(r.points),x+cw-50,ry+47);ctx.textAlign="left";
      });
    });
    const fy=H-60;ctx.font="600 26px "+F;
    ctx.fillStyle="rgba(19,164,107,.6)";wcRR(ctx,64,fy-24,28,28,6);ctx.fill();ctx.fillStyle="#9fb0d4";ctx.fillText("Through",104,fy);
    ctx.fillStyle="rgba(70,120,255,.6)";wcRR(ctx,230,fy-24,28,28,6);ctx.fill();ctx.fillStyle="#9fb0d4";ctx.fillText("Best-third spot (for now)",270,fy);
    const now=new Date();ctx.fillStyle="#7f8fb2";ctx.textAlign="right";ctx.fillText("Updated "+now.toLocaleDateString([], {day:"numeric",month:"short"})+", "+now.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})+" · Brahmanbaria Pes Club",W-64,fy);ctx.textAlign="left";
  }
  async function wcMakeCards(rows,box,tour,btn){
    if(!box)return;btn.disabled=true;btn.textContent="Drawing cards…";
    try{await document.fonts.load("800 40px 'Bricolage Grotesque'");await document.fonts.load("700 40px 'Bricolage Grotesque'");}catch(e){}
    const crest=await wcLoadCrest();
    const groups=[...new Set(rows.map(r=>r.group_name))];
    const slug=tour.replace(/[^a-z0-9]+/gi,"-").replace(/^-|-$/g,"").toLowerCase()||"tournament";
    const cards=[];
    const draw=(fn,name,w,h,label)=>{const c=document.createElement("canvas");c.width=w||1080;c.height=h||1350;fn(c.getContext("2d"));cards.push({name,canvas:c,label});};
    draw(ctx=>wcAllCard(ctx,crest,tour,rows,2160,2300),slug+"-all-groups.png",2160,2300,"All 12 groups");
    groups.forEach(g=>draw(ctx=>wcGroupCard(ctx,crest,tour,g,rows.filter(r=>r.group_name===g).sort((a,b)=>a.pos-b.pos)),slug+"-group-"+g.toLowerCase()+".png"));
    draw(ctx=>wcThirdCard(ctx,crest,tour,rows.filter(r=>r.pos===3).sort((a,b)=>a.third_rank-b.third_rank)),slug+"-best-thirds.png");
    const blobs=await Promise.all(cards.map(c=>new Promise(r=>c.canvas.toBlob(b=>r(b),"image/png"))));
    const urls=blobs.map(b=>URL.createObjectURL(b));
    const files=blobs.map((b,i)=>new File([b],cards[i].name,{type:"image/png"}));
    const canShareAll=navigator.canShare&&navigator.canShare({files});
    box.hidden=false;
    box.innerHTML='<div class="wc-cards-top"><b>'+cards.length+' cards ready</b><button type="button" class="primary" data-wc-all>'+(canShareAll?'Share / save all':'Download all')+'</button></div><div class="wc-cards-grid">'
      +cards.map((c,i)=>'<a class="wc-card" href="'+urls[i]+'" download="'+esc(c.name)+'"><img src="'+urls[i]+'" alt="'+esc(c.name)+'" loading="lazy"><span>'+esc(c.label||(i<=groups.length?'Group '+groups[i-1]:'Best thirds'))+' · Download</span></a>').join("")+'</div>';
    box.querySelector("[data-wc-all]").addEventListener("click",async()=>{
      if(canShareAll){try{await navigator.share({files,title:tour+" tables"});return;}catch(e){if(e&&e.name==="AbortError")return;}}
      for(let i=0;i<cards.length;i++){const a=document.createElement("a");a.href=urls[i];a.download=cards[i].name;document.body.appendChild(a);a.click();a.remove();await new Promise(r=>setTimeout(r,350));}
    });
    btn.disabled=false;btn.textContent="Redraw cards";
    box.scrollIntoView({behavior:"smooth",block:"start"});
  }
  async function wcTables(stageId,target,nameOf,tourName){
    if(!target)return;
    const {data,error}=await client.rpc("tournament_wc_group_table",{p_stage_id:stageId});
    if(error){target.innerHTML='<div class="tn-empty">'+esc(error.message)+'</div>';return;}
    const rows=data||[];if(!rows.length){target.innerHTML='';return;}
    const groups=[...new Set(rows.map(r=>r.group_name))];
    const cls=r=>r.pos<=2?'wc-q':r.pos===3&&r.qualified?'wc-q3':'';
    const tbl=list=>'<div class="table-wrap"><table class="wc-table"><thead><tr><th>#</th><th>Player</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead><tbody>'+list.map(r=>'<tr class="'+cls(r)+'"><td>'+r.pos+'</td><td>'+esc(r.entrant_name)+'</td><td>'+r.played+'</td><td>'+r.wins+'</td><td>'+r.draws+'</td><td>'+r.losses+'</td><td>'+(r.gd>0?'+':'')+r.gd+'</td><td><b>'+r.points+'</b></td></tr>').join("")+'</tbody></table></div>';
    const thirds=rows.filter(r=>r.pos===3).sort((a,b)=>a.third_rank-b.third_rank);
    target.innerHTML='<div class="tn-gstand">'+groups.map(g=>'<div><div class="tn-group-tag"><span>Group '+esc(g)+'</span></div>'+tbl(rows.filter(r=>r.group_name===g))+'</div>').join("")+'</div>'
      +'<div class="wc-thirds"><h5>Best third-placed players</h5><div class="table-wrap"><table class="wc-table"><thead><tr><th>#</th><th>Player</th><th>Group</th><th>Pts</th><th>GD</th><th>GF</th></tr></thead><tbody>'
      +thirds.map(r=>'<tr class="'+(r.third_rank<=8?'wc-q3':'wc-out')+(r.third_rank===8?' wc-cut':'')+'"><td>'+r.third_rank+'</td><td>'+esc(r.entrant_name)+'</td><td>'+esc(r.group_name)+'</td><td><b>'+r.points+'</b></td><td>'+(r.gd>0?'+':'')+r.gd+'</td><td>'+r.gf+'</td></tr>').join("")+'</tbody></table></div></div>'
      +'<div class="wc-cards-bar"><button type="button" class="secondary" data-wc-cards>Make table cards (all groups, each group, best thirds)</button></div><div class="wc-cards" hidden></div>'
      +'<p class="small wc-key"><span class="k q"></span>Top 2: through · <span class="k q3"></span>Best 8 third-placed: through. Level on points: head-to-head result first, then goal difference, then goals scored.</p>';
      const tName=tourName||"Tournament";
    target.querySelector("[data-wc-cards]")?.addEventListener("click",ev=>wcMakeCards(rows,target.querySelector(".wc-cards"),tName.trim(),ev.currentTarget));
  }
  async function openTournament(id,opts){
    const keepY=window.scrollY;
    const {data:t,error}=await client.from("tournament_tournaments").select("*").eq("id",id).maybeSingle();
    if(error||!t){status("tournamentStatus",error?.message||"Tournament unavailable.","error");return;}
    const [pr,mr,sr,rr]=await Promise.all([
      client.from("tournament_participants").select("id,entrant_type,user_id,cobeg_member_id,external_name,status,seed,registered_at").eq("tournament_id",id).order("registered_at"),
      client.from("tournament_matches").select("id,stage_id,group_id,round_number,match_number,participant_a_id,participant_b_id,score_a,score_b,status,scheduled_at,deadline_at,winner_participant_id").eq("tournament_id",id).order("round_number").order("match_number"),
      client.from("tournament_stages").select("id,name,stage_type,sequence_number,status,settings_json").eq("tournament_id",id).order("sequence_number"),
      client.from("tournament_result_submissions").select("id,match_id,score_a,score_b,status,note,created_at,submitted_by").in("match_id", (await client.from("tournament_matches").select("id").eq("tournament_id",id)).data?.map(m=>m.id)||[]).in("status",["pending","disputed","awaiting_opponent"]).order("created_at")
    ]);
    if(pr.error||mr.error||sr.error||rr.error){status("tournamentStatus",pr.error?.message||mr.error?.message||sr.error?.message||rr.error?.message||"Could not load tournament details.","error");return;}
    const participants=pr.data||[],matches=mr.data||[],stages=sr.data||[],pendingSubmissions=rr.data||[];
    // Group stage layout: group names, and which group each entrant sits in.
    const groupStageIds=stages.filter(s=>s.stage_type==="group").map(s=>s.id);
    const groupList=[],groupOf={};
    if(groupStageIds.length){
      const [gq,eq]=await Promise.all([
        client.from("tournament_groups").select("id,stage_id,name,sequence_number").in("stage_id",groupStageIds).order("sequence_number"),
        client.from("tournament_stage_entries").select("stage_id,participant_id,group_id,entry_status").in("stage_id",groupStageIds)
      ]);
      (gq.data||[]).forEach(g=>groupList.push(g));
      (eq.data||[]).filter(e=>e.group_id&&["active","qualified"].includes(e.entry_status)).forEach(e=>{const g=groupList.find(x=>x.id===e.group_id);if(g)groupOf[e.participant_id]=g.name;});
    }
    const mine=participants.find(p=>p.user_id===state.session?.user?.id&&!["withdrawn","rejected"].includes(p.status));
    const visibleParticipants=state.tnAdmin?participants:participants.filter(p=>p.status==="confirmed");
    const canRegister=!!state.session&&t.status==="registration_open"&&["self","both"].includes(t.registration_mode)&&!mine&&(!t.registration_deadline||new Date(t.registration_deadline)>new Date())&&(!t.participant_limit||participants.filter(p=>["pending","confirmed","waitlisted"].includes(p.status)).length<t.participant_limit);
    const entrantNames={};
    const accountIds=participants.map(p=>p.user_id).filter(Boolean);
    const memberIds=participants.map(p=>p.cobeg_member_id).filter(Boolean);
    const participantIds=participants.map(p=>p.id);
    // names for everyone (members can't read other accounts directly); club player name first
    {const q=await client.rpc("tournament_entrant_names",{p_tournament_id:id});
     if(!q.error&&q.data)q.data.forEach(x=>{entrantNames[x.participant_id]=x.name;if(x.user_id)entrantNames[x.user_id]=x.name;});
     else if(accountIds.length){const q2=await client.from("profiles").select("id,display_name").in("id",accountIds);(q2.data||[]).forEach(x=>entrantNames[x.id]=x.display_name);}}
    if(memberIds.length){const q=await client.from("cobeg_members").select("id,name").in("id",memberIds);(q.data||[]).forEach(x=>entrantNames[x.id]=x.name);}
    if(participantIds.length){const q=await client.from("tournament_teams").select("participant_id,team_name").in("participant_id",participantIds);(q.data||[]).forEach(x=>entrantNames[x.participant_id]=x.team_name);}
    const tGames=Number(t.rules_json?.games_per_fixture)||1,isTrio=t.competition_type==="team"&&tGames>1;
    let rosters=[];
    if(t.competition_type==="team"){const rq=await client.rpc("tournament_rosters",{p_tournament_id:id});rosters=rq.data||[];rosters.forEach(r=>{entrantNames[r.participant_id]=r.team_name;});}
    const fx={};
    if(isTrio){
      // one request for every fixture (was one request per fixture)
      if(!(trioFx&&trioFx.id===id&&Date.now()-trioFx.at<45000)){const q=await client.rpc("tournament_trio_fixtures",{p_tournament_id:id});trioFx=q.error?null:{id,at:Date.now(),data:q.data||{}};}
      const all=trioFx?trioFx.data:{};matches.forEach(m=>{const f=all[m.id];if(f&&f.trio)fx[m.id]=f;});
    }
    const entrantLabel=p=>p.external_name||entrantNames[p.id]||entrantNames[p.user_id]||entrantNames[p.cobeg_member_id]||"Registered entrant";
    const uid=state.session?.user?.id,ended=TN_ENDED.includes(t.status);
    const myRes=state.session?await client.rpc("tournament_my_matches"):{data:[]};
    const myRows=(myRes.data||[]).filter(x=>x.tournament_id===id);
    const myMatchIds=new Set(myRows.map(x=>x.match_id));
    const myCanSubmit=new Set(myRows.filter(x=>x.can_submit).map(x=>x.match_id));
    const myPartIds=new Set([...participants.filter(p=>p.user_id===uid).map(p=>p.id),...myRows.map(x=>x.my_participant_id)]);
    const nameOf=pid=>{const p=participants.find(x=>x.id===pid);return p?entrantLabel(p):"TBD";};
    const isWC=!!(t.rules_json&&t.rules_json.wc48);
    // Round names: Matchday n (World Cup groups), Round of 32/16, Quarter Final, Semi Final, Final, 3rd place match
    const roundLabel=rm=>{
      const sg=stages.find(x=>x.id===rm[0].stage_id),rn=rm[0].round_number;
      if(sg&&sg.stage_type==="knockout"){
        if(sg.settings_json&&sg.settings_json.third_place)return "3rd place match";
        const n=rm.length;return n===1?"Final":n===2?"Semi Final":n===4?"Quarter Final":n===8?"Round of 16":n===16?"Round of 32":"Round "+rn;
      }
      return (sg&&sg.stage_type==="group"&&isWC?"Matchday ":"Round ")+rn;
    };
    // a level knockout game: show who went through, or let an admin record the penalty winner
    const koTie=(m,a,b)=>{
      const sg=stages.find(x=>x.id===m.stage_id);
      if(!sg||sg.stage_type!=="knockout"||!["approved","completed"].includes(m.status)||m.score_a==null||m.score_a!==m.score_b)return "";
      if(m.winner_participant_id)return '<span class="tn-due none">'+esc(nameOf(m.winner_participant_id))+' won on penalties</span>';
      if(state.tnAdmin&&!ended)return '<span class="tn-ko-pick">Level: who won on penalties? <button type="button" class="secondary" data-ko-win="'+esc(m.id)+'" data-ko-pid="'+esc(m.participant_a_id)+'">'+esc(a)+'</button><button type="button" class="secondary" data-ko-win="'+esc(m.id)+'" data-ko-pid="'+esc(m.participant_b_id)+'">'+esc(b)+'</button></span>';
      return '<span class="tn-due late">Penalty winner to be confirmed</span>';
    };
    // Clean layout: each fixture is one compact row (name, score, name, status dot); details open on tap.
    const fxDot=m=>{const done=["approved","completed"].includes(m.status),open=["scheduled","rejected"].includes(m.status);
      if(done)return ["done","Played"];if(m.status==="rejected")return ["late","Score rejected"];if(open&&ended)return ["off","Not played"];
      if(open)return m.deadline_at&&new Date(m.deadline_at)<=new Date()?["late","Deadline passed"]:["open","To play"];return ["wait",TN_MATCH[m.status]||"Waiting"];};
    const fxRow=(o,m)=>{
      const lw=o.done&&o.left.score>o.right.score,rw=o.done&&o.right.score>o.left.score,d=fxDot(m);
      const nm=(sd,side,w,l)=>'<span class="fx-n fx-'+side+(w?' win':l?' lose':'')+(sd.you?' fx-you':'')+'">'+esc(sd.name)+'</span>';
      return '<details class="fx-row'+(o.mine?' mine':'')+(o.done?' done':'')+'"><summary class="fx-sum"><i class="fx-dot '+d[0]+'" title="'+esc(d[1])+'"></i><span class="sr-only">'+esc(d[1])+': </span>'
        +nm(o.left,"a",lw,rw)+'<b class="fx-sc">'+(o.done?esc(o.left.score)+'<em>–</em>'+esc(o.right.score):'<span>v</span>')+'</b>'+nm(o.right,"b",rw,lw)
        +(o.mode!=="view"?'<span class="fx-act">'+(o.mode==="admin"?"Enter":"Submit")+'</span>':'')+'</summary>'
        +'<div class="fx-more">'+(o.mode==="view"?'<div class="tn-foot">'+o.foot+'</div>':renderBoard(o))+'</div></details>';
    };
    const mkCard=(m,pinned)=>{
      const a=nameOf(m.participant_a_id);
      if(!m.participant_b_id)return '<div class="tn-bye"><span><b>'+esc(a)+'</b> advances with a bye</span></div>';
      const b=nameOf(m.participant_b_id),done=["approved","completed"].includes(m.status),open=["scheduled","rejected"].includes(m.status);
      let mode="view";
      // Admins and tournament managers can enter the score of any unsubmitted match, deadline passed or not.
      // In their own match, while they can still submit as a player, they get the normal player form.
      if(!ended&&state.tnAdmin&&open&&(t.score_workflow==="admin_entered"||!myCanSubmit.has(m.id)))mode="admin";
      else if(myCanSubmit.has(m.id))mode="player";
      const foot='<span class="tn-meta">Match '+m.match_number+'</span>'
        +(open&&ended?'<span class="tn-due none">Not played</span>':open?dueChip(m.deadline_at,false):'')
        +(m.status==="rejected"?'<span class="tn-due late">Last score rejected</span>':'')
        +(mode==="admin"&&t.score_workflow!=="admin_entered"?'<span class="tn-due none">Admin entry</span>':'')
        +(TN_MATCH[m.status]?'<span class="tn-due none">'+esc(TN_MATCH[m.status])+'</span>':'')
        +koTie(m,a,b);
      const mineA=myPartIds.has(m.participant_a_id),mineB=myPartIds.has(m.participant_b_id);
      const o={id:m.id,mode,done,foot,mine:mineA||mineB,left:{name:a,you:mineA,score:m.score_a},right:{name:b,you:mineB,score:m.score_b}};
      return pinned?renderBoard(o):fxRow(o,m);
    };
    const renderFixtures=list=>{
      const rounds=[...new Set(list.map(m=>m.round_number))].sort((a,b)=>a-b);
      return rounds.map(rn=>{
        const rm=list.filter(m=>m.round_number===rn).sort((a,b)=>a.match_number-b.match_number);
        const dl=rm.map(m=>m.deadline_at).find(Boolean);
        const roundOpen=rm.some(m=>["scheduled","rejected"].includes(m.status));
        const head='<div class="tn-round"><b>'+esc(roundLabel(rm))+'</b>'+(roundOpen&&!ended?dueChip(dl,true):'')+(state.tnAdmin&&roundOpen&&!ended?'<button type="button" class="secondary" data-set-deadline="'+esc(rm[0].stage_id)+'" data-round="'+rn+'">'+(dl?'Change deadline':'Set deadline')+'</button>':'')+'</div>';
        const gids=[...new Set(rm.map(m=>m.group_id).filter(Boolean))];
        if(gids.length){
          const ordered=groupList.filter(g=>gids.includes(g.id));
          return head+ordered.map(g=>'<div class="tn-group-tag"><span>Group '+esc(g.name)+'</span></div><div class="tn-matches">'+rm.filter(m=>m.group_id===g.id).map(m=>mkCard(m)).join("")+'</div>').join("");
        }
        return head+'<div class="tn-matches">'+rm.map(m=>mkCard(m)).join("")+'</div>';
      }).join("");
    };
    const matchOf=mid=>matches.find(m=>m.id===mid);
    const queueBoard=x=>{const m=matchOf(x.match_id);if(!m)return'';return renderBoard({id:x.id,mode:"view",done:true,left:{name:nameOf(m.participant_a_id),score:x.score_a},right:{name:nameOf(m.participant_b_id),score:x.score_b},foot:'<span class="tn-meta">Round '+m.round_number+', match '+m.match_number+'</span><span class="tn-due none">'+esc(x.status.replaceAll("_"," "))+'</span>'+(x.note?'<span class="tn-meta">'+esc(x.note)+'</span>':'')});};
    const confirmedCount=participants.filter(p=>p.status==="confirmed").length;
    const nextDue=matches.filter(m=>["scheduled","rejected"].includes(m.status)&&m.deadline_at&&new Date(m.deadline_at)>new Date()).map(m=>m.deadline_at).sort()[0];
    const facts=[["Players",confirmedCount+(t.participant_limit?" of "+t.participant_limit:"")],["Format",TN_FORMAT[t.format]||t.format],["Scoring",TN_FLOW[t.score_workflow]||t.score_workflow]];
    if(nextDue&&!ended)facts.push(["Next score deadline",fmtDeadline(nextDue)]);
    else if(t.status==="registration_open"&&t.registration_deadline)facts.push(["Registration closes",tournamentDate(t.registration_deadline)]);
    const spotsLeft=t.participant_limit?Math.max(0,t.participant_limit-participants.filter(p=>["pending","confirmed","waitlisted"].includes(p.status)).length):null;
    const deadlinePassed=!!t.registration_deadline&&new Date(t.registration_deadline)<=new Date();
    const rc=(tone,title,text,extra)=>'<div class="tn-regcard '+tone+'"><div><b>'+title+'</b>'+(text?'<span>'+text+'</span>':'')+'</div>'+(extra||"")+'</div>';
    let regBtn="";
    if(!ended){
      if(mine){
        const M={confirmed:["ok","You are in",""],pending:["wait","Waiting for approval","An admin will confirm your sign-up."],waitlisted:["wait","You are on the waitlist","You move up if a place opens."]}[mine.status]||["wait","Registered","Status: "+mine.status];
        regBtn=rc(M[0],M[1],M[2]);
      }else if(canRegister){
        const bits=[];if(t.registration_requires_approval)bits.push("An admin approves each sign-up.");if(spotsLeft!==null)bits.push(spotsLeft+" place"+(spotsLeft===1?"":"s")+" left.");if(t.registration_deadline)bits.push("Closes "+tournamentDate(t.registration_deadline)+".");
        regBtn=rc("open",t.competition_type==="team"?"Register your team":"Join this tournament",bits.join(" "),'<button type="button" class="primary" id="tournamentSelfRegister">'+(t.competition_type==="team"?"Register a team":"Join tournament")+'</button>');
      }else if(t.status==="registration_open"){
        if(!state.session)regBtn=rc("open","Sign in to join","Sign-ups are open for members.",'<button type="button" class="primary" id="tnSignInBtn">Sign in</button>');
        else if(!["self","both"].includes(t.registration_mode))regBtn=rc("wait","Players are added by the admins","");
        else if(deadlinePassed)regBtn=rc("wait","Sign-ups have closed","");
        else if(spotsLeft===0)regBtn=rc("wait","This tournament is full","");
      }else if(t.status==="registration_closed")regBtn=rc("wait","Sign-ups are closed","");
      else if(t.status==="draft")regBtn=rc("wait","Not open yet","");
    }
    const mineLine="";
    let adminBar="";
    if(state.tnAdmin){
      const setup=ended?'':'<button type="button" class="secondary" id="tournamentAddEntrant">Add entrant</button><button type="button" class="secondary" id="tournamentAddStage">Create stage</button><button type="button" class="secondary" id="tournamentSetupStages">Set up default stages</button>';
      const life=t.status==="draft"?'':t.status==="archived"?'<button type="button" class="secondary" id="tnRestore">Restore tournament</button>'+(t.hidden_at?'<button type="button" class="secondary" id="tnUnhide">Unhide</button>':'<button type="button" class="secondary" id="tnHide">Hide from list</button>'):ended?'<button type="button" class="secondary danger" id="tnArchive">Archive</button>':'<button type="button" class="secondary danger" id="tnEnd">End tournament</button><button type="button" class="secondary danger" id="tnArchive">Archive</button>';
      const wcSetup=!ended&&t.competition_type==="individual"&&t.format==="group_knockout"&&!stages.length?'<button type="button" class="primary" id="tnWcSetup">Set up World Cup format (48)</button>':'';
      const reg=t.status==="registration_open"?'<button type="button" class="secondary" id="tnRegClose">Close sign-ups</button>':t.status==="registration_closed"?'<button type="button" class="secondary" id="tnRegOpen">Reopen sign-ups</button>':'';
      adminBar='<div class="tn-admin-bar" data-tn-actions>'+wcSetup+reg+setup+life+'</div>';
    }
    const liveM=matches.filter(m=>m.participant_b_id&&!["bye","cancelled"].includes(m.status)),playedN=liveM.filter(m=>["approved","completed"].includes(m.status)).length;
    const stSorted=[...stages].sort((x,y)=>(y.sequence_number||0)-(x.sequence_number||0)),curStage=stSorted.find(x=>x.status==="active")||stSorted[0];
    const slim=[];
    if(curStage)slim.push(esc(curStage.name));
    const dueLeft=nextDue&&!ended?timeLeft(nextDue):null;
    if(dueLeft)slim.push('<span class="cl-due" title="'+esc(fmtDeadline(nextDue))+'">Due in '+esc(dueLeft)+'</span>');
    else if(!ended&&t.status==="registration_open"&&t.registration_deadline)slim.push("Sign-ups close "+esc(tournamentDate(t.registration_deadline)));
    if(liveM.length)slim.push('<span class="cl-num">'+playedN+' of '+liveM.length+'</span> played');
    else slim.push('<span class="cl-num">'+confirmedCount+(t.participant_limit?' of '+t.participant_limit:'')+'</span> players');
    const aboutTip=infoTip((t.description?'<p>'+esc(t.description)+'</p>':'')+'<ul class="cl-facts">'+facts.map(f=>'<li><span>'+esc(f[0])+'</span><b>'+esc(f[1])+'</b></li>').join("")+'<li><span>Type</span><b>'+(t.competition_type==="team"?"Team":"Individual")+'</b></li></ul>','About');
    const hero='<header class="tn-hero cl-slim" id="tnHero"><div class="tn-hero-top"><button type="button" class="tn-back" id="tnBack"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>All tournaments</button>'+tnStateHtml(t.status)+'</div><h2>'+esc(t.name)+'</h2><div class="cl-meta">'+slim.join('<i aria-hidden="true">·</i>')+aboutTip+'</div>'+regBtn+'</header>';
      +'<div class="tn-chips"><span class="tn-chip">'+esc(TN_FORMAT[t.format]||t.format)+'</span><span class="tn-chip">'+(t.competition_type==="team"?"Team":"Individual")+'</span></div><ul class="tn-facts">'+facts.map(f=>'<li><span>'+esc(f[0])+'</span><b>'+esc(f[1])+'</b></li>').join("")+'</ul>'+(isTrio?'<ol class="tn-how"><li><b>Lock</b><span>Captains pick who plays each board</span></li><li><b>Play</b><span>'+tGames+' separate 1v1 games</span></li><li><b>Win</b><span>More games takes the 3 points</span></li></ol>':'')+regBtn+mineLine+adminBar+'</header>';
    const banner=ended?'<div class="tn-banner"><span><b>'+(t.status==="archived"?"This tournament is archived.":t.status==="cancelled"?"This tournament was cancelled.":"This tournament has ended.")+'</b></span></div>':'';
    let checklist="";
    if(state.tnAdmin&&!ended){
      const pendingReg=participants.filter(p=>p.status==="pending").length,hasStages=stages.length>0,hasFixtures=matches.length>0;
      const steps=[
        {done:true,title:"Tournament created",hint:"Format and rules are saved."},
        {done:t.status!=="draft",title:"Open sign-ups",hint:t.status==="draft"?"Players cannot see or join it as a member until you open it.":"Open.",act:t.status==="draft"?["Open sign-ups","open"]:null},
        {done:confirmedCount>=2,title:"Confirm at least two players",hint:confirmedCount+" confirmed"+(pendingReg?", "+pendingReg+" waiting for your approval (see Participants below)":"")+".",act:["Add a player","entrant"]},
        {done:hasFixtures,title:hasStages?"Generate round 1":"Set up stages",hint:hasStages?"Pairs the confirmed players and can set a score deadline.":"Creates the groups or rounds for this format.",act:hasStages?["Generate round 1","generate"]:["Set up stages","stages"]},
        {done:matches.some(m=>["approved","completed"].includes(m.status)),title:"Review and approve scores",hint:pendingSubmissions.length?pendingSubmissions.length+" waiting for review below.":"Submitted scores appear in the review queue.",act:null}
      ];
      const cur=steps.findIndex(x=>!x.done);
      checklist='<section class="tn-check" aria-label="Setup checklist"><div class="tn-check-head"><h3>'+(cur<0?"Everything is set up":"Next steps")+'</h3><span class="small">'+steps.filter(x=>x.done).length+' of '+steps.length+' done</span></div><ol>'+steps.map((x,i)=>'<li class="'+(x.done?'done':i===cur?'now':'')+'"><span class="tn-check-dot">'+(x.done?'&#10003;':i+1)+'</span><div><b>'+esc(x.title)+'</b><small>'+esc(x.hint)+'</small></div>'+(i===cur&&x.act?'<button type="button" class="'+(i===cur?'primary':'secondary')+'" data-cl="'+x.act[1]+'">'+esc(x.act[0])+'</button>':'')+'</li>').join("")+'</ol></section>';
    }
    const queue=state.tnAdmin?'<section class="tn-section"><div class="tn-section-head"><h3>Results waiting for review</h3>'+(pendingSubmissions.length?'<span class="tn-count">'+pendingSubmissions.length+'</span>':'')+'</div>'+(pendingSubmissions.length?pendingSubmissions.map(x=>'<div class="tn-review">'+queueBoard(x)+'<div class="tn-actions"><button type="button" class="primary" data-review-result="'+esc(x.id)+'" data-review-decision="approve">Approve</button><button type="button" class="secondary" data-review-result="'+esc(x.id)+'" data-review-decision="reject">Reject</button><button type="button" class="secondary" data-review-result="'+esc(x.id)+'" data-review-decision="dispute">Dispute</button></div></div>').join(""):'<div class="tn-empty">Nothing waiting.</div>')+'</section>':'';
    const confirmList=!state.tnAdmin&&t.score_workflow==="participant_opponent_admin"?pendingSubmissions.filter(x=>x.status==="awaiting_opponent"&&x.submitted_by!==uid&&matches.some(m=>m.id===x.match_id&&(myPartIds.has(m.participant_a_id)||myPartIds.has(m.participant_b_id)))):[];
    const confirmHtml=confirmList.length?'<section class="tn-section"><div class="tn-section-head"><h3>Confirm your opponent’s score</h3></div>'+confirmList.map(x=>'<div class="tn-review">'+queueBoard(x)+'<div class="tn-actions"><button type="button" class="primary" data-confirm-result="'+esc(x.id)+'" data-confirm-value="true">Confirm score</button><button type="button" class="secondary" data-confirm-result="'+esc(x.id)+'" data-confirm-value="false">Dispute score</button></div></div>').join("")+'</section>':'';
    const semisDone=sm=>{const rs=[...new Set(sm.map(m=>m.round_number))].filter(r=>sm.filter(m=>m.round_number===r).length===2);if(!rs.length)return false;const r=Math.max(...rs);return sm.filter(m=>m.round_number===r).every(m=>["approved","completed"].includes(m.status)&&m.winner_participant_id);};
    const wcStageActions=s=>{
      const sm=matches.filter(m=>m.stage_id===s.id),third=!!(s.settings_json&&s.settings_json.third_place);
      if(s.stage_type==="group"){
        const rounds=new Set(sm.map(m=>m.round_number)).size;
        return sm.length&&rounds<3?'<button type="button" class="primary" data-generate-stage="'+esc(s.id)+'">Publish Matchday '+(rounds+1)+'</button>':'';
      }
      if(third)return '';
      if(!sm.length){const gm=matches.filter(m=>m.stage_id===s.settings_json?.source_stage_id||stages.some(x=>x.id===m.stage_id&&x.stage_type==="group"));
        return gm.length>=72&&gm.every(m=>["approved","completed"].includes(m.status))?'<button type="button" class="primary" data-wc-advance="'+esc(id)+'">Start the Round of 32</button>':'';}
      const lastRound=Math.max(...sm.map(m=>m.round_number)),lastN=sm.filter(m=>m.round_number===lastRound).length;
      const thirdExists=stages.some(x=>x.settings_json&&x.settings_json.third_place);
      return (lastN>1?'<button type="button" class="primary" data-generate-stage="'+esc(s.id)+'">Publish the '+esc(lastN===2?"Final":lastN===4?"Semi Finals":lastN===8?"Quarter Finals":"Round of 16")+'</button>':'')
        +(!thirdExists&&semisDone(sm)?'<button type="button" class="secondary" data-wc-third="'+esc(id)+'">Create 3rd place match</button>':'');
    };
    const ssGet=k=>{try{return sessionStorage.getItem(k);}catch(e){return null;}};
    const drawFolded=isWC&&matches.length>0;
    const drawHtml=!isWC?'':drawFolded?'<details class="tn-section tn-stage-fold tn-draw-fold" id="wcDraw" data-stage-fold="draw-'+esc(id)+'"'+(ssGet("bpc-stage-open-draw-"+id)==="1"?' open':'')+'><summary class="tn-stage-sum"><div><h4>The draw</h4></div><span class="tn-fold-ico" aria-hidden="true"></span></summary><div id="wcDrawBody"><div class="tn-empty">Loading the draw…</div></div></details>'
      :'<section class="tn-section" id="wcDraw"><div class="tn-section-head"><h3>The draw</h3>'+infoTip('12 groups of 4, one player from each pot. Top 2 and the 8 best third-placed players reach the Round of 32.','Format')+'</div><div id="wcDrawBody"><div class="tn-empty">Loading the draw…</div></div></section>';
    // Knockout bracket: round 1 in match order, each later match fed by matches 2k-1 and 2k of the round before.
    const bracketHtml=(s,sm)=>{
      if(s.stage_type!=="knockout"||(s.settings_json&&s.settings_json.third_place))return "";
      const r1=sm.filter(m=>m.round_number===1).sort((a,b)=>a.match_number-b.match_number);
      const N=r1.length;if(N<2||(N&(N-1))!==0)return "";
      const colName=n=>n===16?"Round of 32":n===8?"Round of 16":n===4?"Quarter-finals":n===2?"Semi-finals":n===1?"Final":"Round of "+(n*2);
      const short=n=>n===16?"R32":n===8?"R16":n===4?"QF":n===2?"SF":"Final";
      const winOf=m=>m&&["approved","completed","bye"].includes(m.status)?m.winner_participant_id:null;
      const cols=[];let prev=null;
      for(let k=1,n=N;n>=1;k++,n/=2){
        const rm=sm.filter(m=>m.round_number===k).sort((a,b)=>a.match_number-b.match_number);
        const slots=[];
        for(let j=1;j<=n;j++){
          const m=rm.find(x=>x.match_number===j)||null;
          let a,b;
          if(m){a={pid:m.participant_a_id};b={pid:m.participant_b_id};}
          else if(prev){const pa=prev[2*j-2],pb=prev[2*j-1];
            a=winOf(pa.m)?{pid:winOf(pa.m)}:{ph:"Winner "+short(n*2)+" "+(2*j-1)};
            b=winOf(pb.m)?{pid:winOf(pb.m)}:{ph:"Winner "+short(n*2)+" "+(2*j)};}
          else{a={ph:"TBD"};b={ph:"TBD"};}
          slots.push({m,a,b,j});
        }
        cols.push({n,slots});prev=slots;
      }
      const row=(side,m,sc)=>{
        if(!side.pid)return '<div class="br-row ph"><span>'+esc(side.ph||"TBD")+'</span><b></b></div>';
        const w=winOf(m),won=!!w&&w===side.pid,lost=!!w&&w!==side.pid,you=myPartIds.has(side.pid);
        const pens=won&&m&&m.score_a!=null&&m.score_a===m.score_b?' <i>pens</i>':'';
        return '<div class="br-row'+(won?' win':'')+(lost?' out':'')+(you?' you':'')+'"><span>'+esc(nameOf(side.pid))+pens+'</span><b>'+(sc==null||!m||!["approved","completed"].includes(m.status)?'':esc(sc))+'</b></div>';
      };
      const tie=(x,label)=>{
        const m=x.m,mine=(x.a.pid&&myPartIds.has(x.a.pid))||(x.b.pid&&myPartIds.has(x.b.pid));
        const live=m&&["scheduled","rejected","pending_result","pending_confirmation","disputed"].includes(m.status);
        return '<div class="br-tie'+(mine?' mine':'')+(live?' live':'')+'"><small>'+esc(label)+'</small>'+row(x.a,m,m&&m.score_a)+row(x.b,m,m&&m.score_b)+'</div>';
      };
      const fin=cols[cols.length-1].slots[0],champ=winOf(fin.m);
      return '<div class="br-wrap" aria-label="Knockout bracket"><div class="br">'+cols.map(c=>'<div class="br-col"><h5>'+esc(colName(c.n))+'</h5><div class="br-ties">'+c.slots.map(x=>tie(x,c.n===1?"Final":short(c.n)+" "+x.j)).join("")+'</div></div>').join("")
        +'<div class="br-col br-champ"><h5>Champion</h5><div class="br-ties"><div class="br-cup'+(champ?' won':'')+'"><span aria-hidden="true">&#127942;</span><b>'+esc(champ?nameOf(champ):"To be decided")+'</b></div></div></div></div></div>';
    };
    // Each stage opens and closes; newest stage on top. Open by default: the newest stage and any active one.
    // A stage the viewer opened or closed keeps that state while they stay on the site.
    const stageKey=sid=>"bpc-stage-open-"+sid;
    const newestSeq=stages.length?Math.max(...stages.map(x=>x.sequence_number||0)):0;
    const stageOpen=s=>{const v=ssGet(stageKey(s.id));if(v!==null)return v==="1";return (s.sequence_number||0)===newestSeq||s.status==="active";};
    const stageHtml=s=>{
      const sm=matches.filter(m=>m.stage_id===s.id);
      const played=sm.filter(m=>["approved","completed"].includes(m.status)).length,tot=sm.filter(m=>m.participant_b_id&&!["bye","cancelled"].includes(m.status)).length;
      const meta=sm.length?played+" of "+tot+" played":"No fixtures yet";
      const actions=(state.tnAdmin&&!ended?(isWC?wcStageActions(s):(s.stage_type==="group"&&!sm.length?'<button type="button" class="secondary" data-redraw-groups="'+esc(s.id)+'">Redraw groups</button>':'')+'<button type="button" class="primary" data-generate-stage="'+esc(s.id)+'">Generate next round</button>'+(t.format==="group_knockout"&&s.stage_type==="group"?'<button type="button" class="secondary" data-advance-groups="'+esc(id)+'">Advance group qualifiers</button>':'')):'')
        +'<button type="button" class="secondary" data-stage-standings="'+esc(s.id)+'">Standings</button>';
      const brk=bracketHtml(s,sm),fxl=renderFixtures(sm);
      const body=brk+(brk&&fxl?'<details class="cl-fold cl-allres"><summary class="cl-fold-sum"><h3>All results</h3></summary>'+fxl+'</details>':(fxl||'<div class="tn-empty">No fixtures yet.</div>'));
      return '<details class="tn-stage tn-stage-fold" data-stage-fold="'+esc(s.id)+'"'+(stageOpen(s)?' open':'')+'><summary class="tn-stage-sum"><div><h4>'+esc(s.name)+'</h4><span class="small cl-num">'+esc(meta)+'</span></div><span class="tn-fold-ico" aria-hidden="true"></span></summary><div class="tn-stage-head"><div class="tn-stage-actions">'+actions+'</div></div><div id="standings-'+esc(s.id)+'"></div>'+body+'</details>';
    };
    const fixturesHtml='<section class="tn-section"><div class="tn-section-head"><h3>Fixtures</h3></div>'+(stages.length?[...stages].sort((x,y)=>(y.sequence_number||0)-(x.sequence_number||0)).map(stageHtml).join(""):'<div class="tn-empty">No fixtures yet.</div>')+'</section>';
    const peopleHtml='<section class="tn-section"><div class="tn-section-head"><h3>Participants</h3><span class="tn-count">'+visibleParticipants.length+'</span></div>'+(visibleParticipants.length?'<div class="tn-people">'+visibleParticipants.map(p=>{
      const nm=entrantLabel(p);
      const pill=p.status==="confirmed"?'<span class="pill good">confirmed</span>':p.status==="pending"?'<span class="pill pending">pending</span>':'<span class="pill">'+esc(p.status)+'</span>';
      const act=state.tnAdmin&&!ended?'<div class="tn-person-act">'+(p.status==="pending"?'<button type="button" class="approve-btn" data-participant-approve="'+esc(p.id)+'">Approve</button>':'')+(["pending","confirmed","waitlisted"].includes(p.status)?'<button type="button" class="reject-btn" data-participant-remove="'+esc(p.id)+'">Remove</button>':'')+'</div>':'';
      return '<div class="tn-person'+(p.status==="withdrawn"?' is-out':'')+'"><span class="tn-av" aria-hidden="true"'+av(nm,{uid:p.user_id})+'>'+esc(initials(nm))+'</span><div class="tn-person-main"><b>'+esc(nm)+(p.user_id===uid?'<em class="tn-you">You</em>':'')+'</b>'+(p.seed?'<span class="small">Seed '+esc(p.seed)+'</span>':'')+'</div>'+(groupOf[p.id]?'<span class="tn-gchip">Group '+esc(groupOf[p.id])+'</span>':'')+pill+act+'</div>';
    }).join("")+'</div>':'<div class="tn-empty">No participants yet.</div>')+'</section>';
    tnOpen=id;
    if(!(opts&&opts.keep)&&!(opts&&opts.fromRoute))setRoute("tournaments/"+id);
    document.title=t.name+" · "+SITE_TITLE;
    const detail=$("tournamentDetail");
    const rosterHtml=t.competition_type==="team"?rosterSection(rosters,t,ended):"";
    const perfHtml=isTrio?'<section class="tn-section tn-arena-sec"><div class="tn-section-head"><h3>Top performers</h3></div><div id="trioPerf"><div class="tn-empty">Loading…</div></div></section>':"";
    const ladderHtml=isTrio&&matches.length?'<section class="tn-section tn-arena-sec"><div class="tn-section-head"><h3>League table</h3><span class="small">3 for a win, 1 for a draw. Level on points: games difference, then goals.</span></div><div id="trioLadder"><div class="tn-empty">Loading…</div></div></section>':"";
    const early=!matches.length;
    if(isTrio){
      detail.innerHTML=trioPage({t,id,matches,stages,fx,nameOf,myPartIds,ended,rosters,rosterHtml,tGames,isTrio,facts,regBtn,adminBar,banner,checklist,queue,confirmHtml,peopleHtml,participants,state,dueCh:dueChip});
      bindTrioPage(detail);loadTrioPerf(id);if(matches.length)loadTrioLadder(stages,matches,myPartIds);
    }else{
      const myOpenM=ended?[]:matches.filter(m=>m.participant_b_id&&(myPartIds.has(m.participant_a_id)||myPartIds.has(m.participant_b_id))&&!["approved","completed","cancelled","bye"].includes(m.status)).sort((x,y)=>x.round_number-y.round_number||x.match_number-y.match_number);
      const pinnedHtml=myOpenM.length?'<section class="tn-section cl-pin"><div class="tn-section-head"><h3>Your match</h3></div>'+myOpenM.slice(0,2).map(m=>mkCard(m,true)).join("")+'</section>':'';
      const setupOpen=!isWC&&checklist&&!checklist.includes("Everything is set up");
      const adminBox=state.tnAdmin?'<details class="cl-admin"'+(pendingSubmissions.length||setupOpen?' open':'')+'><summary>Admin tools'+(pendingSubmissions.length?'<span class="tn-count">'+pendingSubmissions.length+' to review</span>':'')+'</summary><div class="cl-admin-body">'+adminBar+(isWC?"":checklist)+queue+'</div></details>':'';
      const peopleFold=state.tnAdmin&&participants.some(p=>p.status==="pending")?peopleHtml:'<details class="tn-section cl-fold"><summary class="cl-fold-sum"><h3>Participants</h3><span class="tn-count">'+visibleParticipants.length+'</span></summary>'+peopleHtml.replace(/^<section class="tn-section"><div class="tn-section-head">[\s\S]*?<\/div>/,'').replace(/<\/section>$/,'')+'</details>';
      detail.innerHTML=hero+banner+adminBox+confirmHtml+pinnedHtml+(early?rosterHtml:"")+ladderHtml+(drawFolded?"":drawHtml)+fixturesHtml+(drawFolded?drawHtml:"")+(early?"":rosterHtml)+perfHtml+peopleFold;
    }
    if(isWC)wcDraw(id,t,stages,matches,nameOf,ended);
    bindRosters(detail,id,rosters,t);
    bindTrio(detail,id);
    applyTnVisibility();
    $("tournamentSetupStages")?.addEventListener("click",async()=>{
      let groups=4,random=false;
      if(t.format==="group_knockout"){
        const ans=await askGroups(confirmedCount);
        if(!ans)return;groups=ans.groups;random=ans.random;
      }
      const {data,error}=await client.rpc("tournament_admin_setup_stages",{p_tournament_id:id,p_group_count:groups});
      if(error){status("tournamentStatus",error.message,"error");return;}
      if(random&&data?.group_stage_id){
        const sh=await client.rpc("tournament_admin_shuffle_groups",{p_stage_id:data.group_stage_id});
        if(sh.error){status("tournamentStatus",sh.error.message,"error");}
      }
      await openTournament(id);toast("Default stages created.");
    });
    $("tournamentAddEntrant")?.addEventListener("click",()=>tournamentShowAddEntrant(id));
    $("tnWcSetup")?.addEventListener("click",async()=>{
      if(!confirm("Set up the World Cup format? 12 groups of 4 (A–L), pots from player ratings, then a Round of 32. It needs exactly 48 confirmed players."))return;
      const {error}=await client.rpc("tournament_wc_setup",{p_tid:id});
      if(error){status("tournamentStatus",error.message,"error");toast(error.message);return;}
      toast("World Cup format ready. Check the pots, then start the draw.");await openTournament(id);
    });
    detail.querySelectorAll("[data-wc-advance]").forEach(b=>b.addEventListener("click",async()=>{
      if(!confirm("Close the group stage and create the Round of 32? Top 2 in each group and the 8 best third-placed players go through. Deadline: 2 days."))return;
      b.disabled=true;const {data,error}=await client.rpc("tournament_wc_advance",{p_tid:id});
      if(error){b.disabled=false;status("tournamentStatus",error.message,"error");toast(error.message);return;}
      toast("Round of 32 created."+(data&&data.same_group_pairs?" Note: "+data.same_group_pairs+" pair(s) are from the same group.":""));await openTournament(id);
    }));
    detail.querySelectorAll("[data-wc-third]").forEach(b=>b.addEventListener("click",async()=>{
      b.disabled=true;const {error}=await client.rpc("tournament_wc_third_place",{p_tid:id});
      if(error){b.disabled=false;status("tournamentStatus",error.message,"error");toast(error.message);return;}
      toast("3rd place match created.");await openTournament(id);
    }));
    detail.querySelectorAll("[data-ko-win]").forEach(b=>b.addEventListener("click",async()=>{
      const who=b.textContent;if(!confirm(who+" won on penalties?"))return;
      const {error}=await client.rpc("tournament_admin_set_ko_winner",{p_match_id:b.dataset.koWin,p_winner:b.dataset.koPid,p_note:"Won on penalties"});
      if(error){status("tournamentStatus",error.message,"error");toast(error.message);return;}
      toast(who+" goes through.");await openTournament(id,{keep:true});
    }));
    detail.querySelectorAll("[data-stage-fold]").forEach(d=>d.addEventListener("toggle",()=>{try{sessionStorage.setItem(stageKey(d.dataset.stageFold),d.open?"1":"0");}catch(e){}}));
    $("tnSignInBtn")?.addEventListener("click",()=>showView("account"));
    detail.querySelectorAll("[data-cl]").forEach(b=>b.addEventListener("click",async()=>{
      const k=b.dataset.cl;
      if(k==="open"){await publishTournament(id);await openTournament(id);}
      else if(k==="entrant")tournamentShowAddEntrant(id);
      else if(k==="stages")$("tournamentSetupStages")?.click();
      else if(k==="generate")detail.querySelector("[data-generate-stage]")?.click();
    }));
    document.querySelectorAll("[data-participant-approve]").forEach(b=>b.addEventListener("click",async()=>{
      if(!state.tnAdmin)return;
      const p=participants.find(x=>x.id===b.dataset.participantApprove);if(!p)return;
      if(!confirm("Approve "+entrantLabel(p)+"? They will become a confirmed participant."))return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_admin_review_registration",{p_participant_id:p.id,p_decision:"confirmed",p_reason:null});
      if(error){b.disabled=false;status("tournamentStatus",error.message,"error");return;}
      await openTournament(id);toast("Registration approved.");
    }));
    document.querySelectorAll("[data-participant-remove]").forEach(b=>b.addEventListener("click",async()=>{
      if(!state.tnAdmin)return;
      const p=participants.find(x=>x.id===b.dataset.participantRemove);if(!p)return;
      if(!confirm("Remove "+entrantLabel(p)+" from this tournament? Their record is kept for audit and history."))return;
      const reason=prompt("Reason for removal (optional):");if(reason===null)return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_admin_remove_participant",{p_participant_id:p.id,p_reason:reason.trim()||null});
      if(error){b.disabled=false;status("tournamentStatus",error.message,"error");return;}
      await openTournament(id);await loadTournaments();toast("Participant removed. Record kept for history.");
    }));
    document.querySelectorAll("[data-confirm-result]").forEach(b=>b.addEventListener("click",async()=>{
      const reason=b.dataset.confirmValue==="false"?(prompt("Reason for disputing this score (optional):")||null):null;
      const {error}=await client.rpc("tournament_confirm_result",{p_submission_id:b.dataset.confirmResult,p_confirm:b.dataset.confirmValue==="true",p_reason:reason});
      if(error){status("tournamentStatus",error.message,"error");return;}await openTournament(id);toast(b.dataset.confirmValue==="true"?"Score confirmed; awaiting admin approval.":"Score disputed; an admin will review it.");
    }));
    document.querySelectorAll("[data-review-result]").forEach(b=>b.addEventListener("click",async()=>{
      const reason=prompt("Review reason (optional):")||null;
      const {error}=await client.rpc("tournament_review_result",{p_submission_id:b.dataset.reviewResult,p_decision:b.dataset.reviewDecision,p_reason:reason});
      if(error){status("tournamentStatus",error.message,"error");return;}await openTournament(id);toast("Result review saved.");
    }));
    $("tournamentAddStage")?.addEventListener("click",async()=>{
      const name=prompt("Stage name (e.g. Group Stage or Final Bracket):");if(!name||!name.trim())return;
      const kind=prompt("Stage type: round_robin, knockout, group, swiss",t.format==="knockout"?"knockout":t.format==="swiss"?"swiss":"round_robin");
      if(!["round_robin","knockout","group","swiss"].includes((kind||"").trim())){status("tournamentStatus","Invalid stage type.","error");return;}
      const sequence=stages.reduce((n,x)=>Math.max(n,x.sequence_number),0)+1;
      const {error}=await client.rpc("tournament_admin_create_stage",{p_tournament_id:id,p_name:name.trim(),p_stage_type:kind.trim(),p_sequence:sequence});
      if(error){status("tournamentStatus",error.message,"error");return;}await openTournament(id);toast("Stage created.");
    });
    document.querySelectorAll("[data-advance-groups]").forEach(b=>b.addEventListener("click",async()=>{
      const answer=prompt("How many qualifiers per group?","2");if(answer===null)return;
      const count=Number(answer);if(!Number.isInteger(count)||count<1||count>8){status("tournamentStatus","Qualifiers per group must be 1–8.","error");return;}
      if(!confirm("Advance the top "+count+" entrant(s) from each group? Group results must be complete, and this cannot be repeated."))return;
      const {data,error}=await client.rpc("tournament_admin_advance_group_qualifiers",{p_tournament_id:b.dataset.advanceGroups,p_qualifiers_per_group:count});
      if(error){status("tournamentStatus",error.message,"error");return;}
      await openTournament(id);toast("Advanced "+data+" group qualifier(s) to the knockout stage.");
    }));
    document.querySelectorAll("[data-generate-stage]").forEach(b=>b.addEventListener("click",async()=>{
      const stageId=b.dataset.generateStage;const prior=matches.filter(m=>m.stage_id===stageId);const round=Math.max(0,...prior.map(m=>m.round_number))+1;
      const deadline=await askDeadline({title:"Publish round "+round,text:"This creates real fixtures from the currently confirmed participants. Set the date players must submit their scores by.",allowNone:true,confirmText:"Publish round"});
      if(deadline===null)return;
      b.disabled=true;
      const {error}=await client.rpc("tournament_admin_generate_round",{p_stage_id:stageId,p_round:round,p_publish:true,p_reason:null,p_deadline:deadline||null});
      if(error){b.disabled=false;status("tournamentStatus",error.message,"error");return;}await openTournament(id);toast("Round published.");
    }));
    document.querySelectorAll("[data-set-deadline]").forEach(b=>b.addEventListener("click",async()=>{
      if(!state.tnAdmin)return;
      const stageId=b.dataset.setDeadline,round=Number(b.dataset.round);
      const current=matches.find(m=>m.stage_id===stageId&&m.round_number===round&&m.deadline_at)?.deadline_at;
      const deadline=await askDeadline({title:"Round "+round+" deadline",text:"Applies to every match in this round that is still waiting for a score.",allowNone:true,defaultValue:current&&new Date(current)>new Date()?toLocalInput(new Date(current)):undefined});
      if(deadline===null)return;
      const {error}=await client.rpc("tournament_admin_set_round_deadline",{p_stage_id:stageId,p_round:round,p_deadline:deadline||null});
      if(error){status("tournamentStatus",error.message,"error");return;}await openTournament(id);toast(deadline?"Deadline saved.":"Deadline removed.");
    }));
    bindScoreForms(detail,kind=>{openTournament(id);toast(kind==="admin"?"Result saved and approved.":t.score_workflow==="participant_opponent_admin"?"Score submitted. Your opponent needs to confirm it.":"Score submitted. An admin will review it.");},msg=>{status("tournamentStatus",msg,"error");toast(msg);});
    $("tnBack")?.addEventListener("click",()=>{tnOpen=null;setRoute("tournaments");document.title="Tournaments · "+SITE_TITLE;applyTnVisibility();loadTournaments();window.scrollTo({top:0,behavior:"smooth"});});
    $("tnEnd")?.addEventListener("click",()=>tnLifecycle(t,"completed"));
    const tnReg=async open=>{
      if(!confirm(open?"Reopen sign-ups for “"+t.name+"”? Members can register again.":"Close sign-ups for “"+t.name+"”? Nobody new can register. Already registered players stay in, and fixtures work as normal. You can reopen it any time."))return;
      const {error}=await client.rpc("tournament_admin_set_registration",{p_tournament_id:t.id,p_open:open});
      if(error){status("tournamentStatus",error.message,"error");toast(error.message);return;}
      toast(open?"Sign-ups reopened.":"Sign-ups closed.");await loadTournaments();openTournament(t.id);
    };
    $("tnRegClose")?.addEventListener("click",()=>tnReg(false));
    $("tnRegOpen")?.addEventListener("click",()=>tnReg(true));
    $("tnArchive")?.addEventListener("click",()=>tnLifecycle(t,"archived"));
    $("tnRestore")?.addEventListener("click",()=>tnLifecycle(t,"completed"));
    $("tnHide")?.addEventListener("click",()=>tnHide(t,true));
    $("tnUnhide")?.addEventListener("click",()=>tnHide(t,false));
    detail.querySelectorAll("[data-redraw-groups]").forEach(b=>b.addEventListener("click",async()=>{
      if(!state.tnAdmin)return;
      if(!confirm("Draw the groups again at random? Players will be shuffled between groups. This is only possible before fixtures exist."))return;
      const {error}=await client.rpc("tournament_admin_shuffle_groups",{p_stage_id:b.dataset.redrawGroups});
      if(error){status("tournamentStatus",error.message,"error");return;}
      toast("Groups redrawn.");await openTournament(id);
    }));
    document.querySelectorAll("[data-stage-standings]").forEach(b=>b.addEventListener("click",async()=>{
      const stageId=b.dataset.stageStandings;
      const stgW=stages.find(x=>x.id===stageId);
      if(isWC&&stgW&&stgW.stage_type==="group"){wcTables(stageId,$("standings-"+stageId),nameOf,t.name);return;}const {data,error}=await client.rpc("tournament_standings_for_stage",{p_stage_id:stageId});
      if(error){status("tournamentStatus",error.message,"error");return;}
      const target=$("standings-"+stageId);
      const stg=stages.find(x=>x.id===stageId);
      const row=(x,i,q)=>'<tr'+(q&&i<q?' class="tn-q"':'')+'><td>'+esc(x.entrant_name)+'</td><td>'+x.played+'</td><td>'+x.wins+'</td><td>'+x.draws+'</td><td>'+x.losses+'</td><td>'+x.score_difference+'</td><td>'+x.points+'</td></tr>';
      const tbl=(rows,q)=>'<div class="table-wrap"><table><thead><tr><th>Entrant</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Diff</th><th>Pts</th></tr></thead><tbody>'+rows.map((x,i)=>row(x,i,q)).join("")+'</tbody></table></div>';
      if(stg?.stage_type==="group"&&groupList.length){
        const rows=data||[],qn=t.format==="group_knockout"?2:0;
        const byGroup=groupList.filter(g=>g.stage_id===stageId).map(g=>({g,rows:rows.filter(x=>groupOf[x.participant_id]===g.name)}));
        target.innerHTML='<div class="tn-gstand">'+byGroup.map(x=>'<div><div class="tn-group-tag"><span>Group '+esc(x.g.name)+'</span></div>'+tbl(x.rows,qn)+'</div>').join("")+'</div>'+(qn?'<p class="small">The top '+qn+' in each group go through to the knockout stage.</p>':'');
      }else target.innerHTML=tbl(data||[],0);
    }));
    stages.filter(x=>x.stage_type==="group"&&matches.some(m=>m.stage_id===x.id)).forEach(x=>detail.querySelector('[data-stage-standings="'+x.id+'"]')?.click());
    $("tournamentSelfRegister")?.addEventListener("click",async()=>{
      if(!state.session||!["self","both"].includes(t.registration_mode))return;
      let error;
      if(t.competition_type==="team"){
        const teamName=await askText({title:"Name your team",text:"This is the name shown on fixtures and standings.",label:"Team name",placeholder:"e.g. Brahmanbaria Blasters",confirmText:"Register team",validate:v=>v.length>=2&&v.length<=100?"":"Team names need 2 to 100 characters."});if(!teamName)return;
        const result=await client.rpc("tournament_register_team",{p_tournament_id:id,p_team_name:teamName.trim()});error=result.error;
      }else{
        const result=await client.rpc("tournament_register_individual",{p_tournament_id:id});error=result.error;
      }
      if(error){status("tournamentStatus",error.message,"error");return;}
      const joined=await client.from("tournament_participants").select("status").eq("tournament_id",id).eq("user_id",myUid()).not("status","in","(withdrawn,rejected)").maybeSingle();
      toast(joined.data?.status==="confirmed"?"You are in. Good luck!":joined.data?.status==="waitlisted"?"The tournament is full, so you are on the waitlist.":"Sign-up sent. An admin will confirm it.");await openTournament(id);await loadTournaments();
    });
    if(opts&&opts.keep)window.scrollTo({top:keepY});else window.scrollTo({top:0,behavior:"smooth"});
  }
  async function tournamentShowAddEntrant(tournamentId){
    if(!state.tnAdmin)return;
    const detail=$("tournamentDetail");
    let panel=$("tournamentAddEntrantPanel");
    if(panel){panel.remove();return;}
    panel=document.createElement("div");panel.id="tournamentAddEntrantPanel";panel.className="panel";
    panel.innerHTML='<h3>Add registered entrant</h3><p class="small">Choose a registered website account or COBEG XI member.</p><label for="tournamentEntrantSelect">Registered member</label><select id="tournamentEntrantSelect"><option value="">Loading members…</option></select><div class="toolbar"><button type="button" class="primary" id="tournamentConfirmAddEntrant">Add selected member</button><button type="button" class="secondary" id="tournamentCancelAddEntrant">Cancel</button></div><p id="tournamentAddEntrantStatus" class="small"></p>';
    const anchor=$("tournamentAddEntrant");
    anchor?.closest(".tn-hero")?.insertAdjacentElement("afterend",panel);
    const [playersResult,membersResult]=await Promise.all([
      client.from("players").select("user_id,display_name,active").not("user_id","is",null).eq("active",true).order("display_name"),
      client.from("cobeg_members").select("id,name,active").eq("active",true).order("name")
    ]);
    const select=$("tournamentEntrantSelect");
    if(!select)return;
    if(playersResult.error||membersResult.error){select.innerHTML='<option value="">Could not load registered members</option>';status("tournamentAddEntrantStatus",playersResult.error?.message||membersResult.error?.message||"Could not load members.","error");return;}
    const options=[
      ...(playersResult.data||[]).map(p=>({value:"user:"+p.user_id,label:(p.display_name||"Registered account")+" · Website account",user_id:p.user_id})),
      ...(membersResult.data||[]).map(m=>({value:"member:"+m.id,label:m.name+" · COBEG XI member",cobeg_member_id:m.id}))
    ];
    const seen=new Set();
    select.innerHTML='<option value="">Choose a registered member</option>'+options.filter(o=>{if(seen.has(o.value))return false;seen.add(o.value);return true;}).map(o=>'<option value="'+esc(o.value)+'">'+esc(o.label)+'</option>').join("");
    if(!options.length)select.innerHTML='<option value="">No active registered members found</option>';
    $("tournamentCancelAddEntrant")?.addEventListener("click",()=>panel.remove());
    $("tournamentConfirmAddEntrant")?.addEventListener("click",async()=>{
      const chosen=options.find(o=>o.value===select.value);
      if(!chosen){status("tournamentAddEntrantStatus","Please select a member.","error");return;}
      const {error}=await client.rpc("tournament_admin_add_entrant",{
        p_tournament_id:tournamentId,p_entrant_type:"individual",
        p_display_name:(chosen.user_id||chosen.cobeg_member_id)?null:chosen.label.split(" · ")[0],
        p_user_id:chosen.user_id||null,p_cobeg_member_id:chosen.cobeg_member_id||null,p_seed:null
      });
      if(error){status("tournamentAddEntrantStatus",error.message,"error");return;}
      toast("Registered member added to tournament.");await openTournament(tournamentId);
    });
  }

  async function refreshFundsAccess(){
    state.canAccessFunds=!!state.isAdmin;
    if(client&&state.session&&!state.isAdmin){
      const {data,error}=await client.from("bpc_funds_access").select("user_id").eq("user_id",myUid()).maybeSingle();
      state.canAccessFunds=!error&&!!data;
    }
    const nav=$("fundsNav");if(nav)nav.classList.toggle("hidden",!state.canAccessFunds);
    const current=$("view-funds");
    if(current&&!current.classList.contains("hidden")&&!state.canAccessFunds)showView("home");
  }
  async function loadFundsAccessAdmin(){
    if(!state.isAdmin||!client)return;
    status("fundsAccessStatus","Loading authorized accounts…");
    const [accountsResult,accessResult]=await Promise.all([
      client.from("players").select("user_id,display_name").not("user_id","is",null).order("display_name"),
      client.from("bpc_funds_access").select("user_id,granted_at").order("granted_at",{ascending:true})
    ]);
    if(accountsResult.error||accessResult.error){status("fundsAccessStatus",accountsResult.error?.message||accessResult.error?.message||"Could not load access list.","error");return;}
    const accounts=accountsResult.data||[], access=accessResult.data||[], names={};
    accounts.forEach(a=>{names[a.user_id]=a.display_name||"Registered account";});
    $("fundsAccessAccount").innerHTML='<option value="">Choose registered account</option>'+accounts.filter(a=>!access.some(x=>x.user_id===a.user_id)).map(a=>'<option value="'+esc(a.user_id)+'">'+esc(a.display_name||"Registered account")+'</option>').join("");
    $("fundsAccessList").innerHTML=access.length?access.map(a=>'<div class="member-chip">'+esc(names[a.user_id]||a.user_id)+' <button type="button" class="reject-btn" data-revoke-funds="'+esc(a.user_id)+'">Remove access</button></div>').join(""):'<p class="small">No additional accounts have been granted access yet. Administrators always have access.</p>';
    status("fundsAccessStatus",access.length+" account(s) granted access.");
    document.querySelectorAll("[data-revoke-funds]").forEach(btn=>btn.onclick=async()=>{
      if(!state.isAdmin)return;
      const userId=btn.dataset.revokeFunds;
      if(!confirm("Remove BPC Funds access for "+(names[userId]||"this account")+"?"))return;
      const {error}=await client.from("bpc_funds_access").delete().eq("user_id",userId);
      if(error){status("fundsAccessStatus",error.message,"error");return;}
      await loadFundsAccessAdmin();toast("BPC Funds access removed.");
    });
  }
  $("fundsAccessForm").addEventListener("submit",async ev=>{
    ev.preventDefault();
    if(!state.isAdmin||!state.session){status("fundsAccessStatus","Only administrators can grant access.","error");return;}
    const user_id=$("fundsAccessAccount").value;
    if(!user_id){status("fundsAccessStatus","Choose an account first.","error");return;}
    const {error}=await client.from("bpc_funds_access").upsert({user_id,granted_by:state.session.user.id},{onConflict:"user_id"});
    if(error){status("fundsAccessStatus",error.message,"error");return;}
    await loadFundsAccessAdmin();toast("BPC Funds access granted.");
  });
  const fundMoney=value=>"৳"+Number(value||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  async function loadFundsPage(){
    if(!client||!state.session||!state.canAccessFunds){$("fundsDenied").classList.remove("hidden");$("fundsContent").classList.add("hidden");return;}
    $("fundsDenied").classList.add("hidden");$("fundsContent").classList.remove("hidden");
    $("fundDate").value=$("fundDate").value||bdToday();
    if($("fundExpenseDate"))$("fundExpenseDate").value=$("fundExpenseDate").value||bdToday();
    if($("fundExpenseForm"))$("fundExpenseForm").classList.toggle("hidden",!state.isAdmin);
    status("fundsStatus","Loading fund records…");
    const [donationsResult,expensesResult]=await Promise.all([
      client.from("bpc_fund_donations").select("id,donor_name,amount,donation_date,note,created_by,created_at").order("donation_date",{ascending:false}).order("created_at",{ascending:false}),
      client.from("bpc_fund_expenses").select("id,description,amount,expense_date,note,created_by,created_at").order("expense_date",{ascending:false}).order("created_at",{ascending:false})
    ]);
    if(donationsResult.error||expensesResult.error){
      const err=donationsResult.error||expensesResult.error;
      status("fundsStatus",err.message,"error");
      $("fundsHistoryBody").innerHTML='<tr><td colspan="5" class="empty">Could not load fund records. Run the BPC fund-expenses SQL migration.</td></tr>';
      if($("fundExpensesBody"))$("fundExpensesBody").innerHTML='<tr><td colspan="5" class="empty">Could not load expense history.</td></tr>';
      return;
    }
    const donations=donationsResult.data||[], expenses=expensesResult.data||[];
    const totalDonations=donations.reduce((sum,x)=>sum+Number(x.amount||0),0);
    const totalExpenses=expenses.reduce((sum,x)=>sum+Number(x.amount||0),0);
    $("fundTotalDonations").textContent=fundMoney(totalDonations);
    $("fundTotalExpenses").textContent=fundMoney(totalExpenses);
    $("fundCurrentBalance").textContent=fundMoney(totalDonations-totalExpenses);
    const ids=[...new Set([...donations,...expenses].map(x=>x.created_by))], names={};
    if(ids.length){const {data:profiles}=await client.from("profiles").select("id,display_name").in("id",ids);(profiles||[]).forEach(p=>names[p.id]=p.display_name||"Member");}
    $("fundsHistoryBody").innerHTML=donations.length?donations.map(d=>'<tr><td>'+prettyDate(d.donation_date)+'</td><td>'+esc(d.donor_name)+'</td><td>'+fundMoney(d.amount)+'</td><td>'+esc(d.note||"—")+'</td><td>'+esc(names[d.created_by]||"Member")+'</td></tr>').join(""):'<tr><td colspan="5" class="empty">No donations have been recorded yet.</td></tr>';
    if($("fundExpensesBody"))$("fundExpensesBody").innerHTML=expenses.length?expenses.map(d=>'<tr><td>'+prettyDate(d.expense_date)+'</td><td>'+esc(d.description)+'</td><td>'+fundMoney(d.amount)+'</td><td>'+esc(d.note||"—")+'</td><td>'+esc(names[d.created_by]||"Member")+'</td></tr>').join(""):'<tr><td colspan="5" class="empty">No expenses have been recorded yet.</td></tr>';
    status("fundsStatus",donations.length+" donation record(s) · "+expenses.length+" expense record(s).");
  }
  $("fundDonationForm").addEventListener("submit",async ev=>{
    ev.preventDefault();
    if(!state.session||!state.isAdmin){status("fundFormStatus","Only administrators can record donations.","error");return;}
    const donor_name=$("fundDonorName").value.trim(),amount=Number($("fundAmount").value),donation_date=$("fundDate").value,note=$("fundNote").value.trim();
    if(!donor_name||!Number.isFinite(amount)||amount<=0||!donation_date){status("fundFormStatus","Enter a donor, valid positive amount, and date.","error");return;}
    const btn=ev.submitter;if(btn)btn.disabled=true;
    const {error}=await client.from("bpc_fund_donations").insert({donor_name,amount,donation_date,note:note||null,created_by:state.session.user.id});
    if(error)status("fundFormStatus",error.message,"error");
    else{$("fundDonationForm").reset();$("fundDate").value=bdToday();status("fundFormStatus","Donation saved.");await loadFundsPage();}
    if(btn)btn.disabled=false;
  });
  $("fundExpenseForm").addEventListener("submit",async ev=>{
    ev.preventDefault();
    if(!state.session||!state.isAdmin){status("fundExpenseStatus","Only administrators can record fund expenses.","error");return;}
    const description=$("fundExpenseDescription").value.trim(),amount=Number($("fundExpenseAmount").value),expense_date=$("fundExpenseDate").value,note=$("fundExpenseNote").value.trim();
    if(!description||!Number.isFinite(amount)||amount<=0||!expense_date){status("fundExpenseStatus","Enter a description, valid positive amount, and date.","error");return;}
    const btn=ev.submitter;if(btn)btn.disabled=true;
    const {error}=await client.from("bpc_fund_expenses").insert({description,amount,expense_date,note:note||null,created_by:state.session.user.id});
    if(error)status("fundExpenseStatus",error.message,"error");
    else{$("fundExpenseForm").reset();$("fundExpenseDate").value=bdToday();status("fundExpenseStatus","Expense saved.");await loadFundsPage();}
    if(btn)btn.disabled=false;
  });
  $("refreshFunds").addEventListener("click",loadFundsPage);

  $("officialEditorAssignForm").addEventListener("submit",async ev=>{
    ev.preventDefault();if(!state.isAdmin){status("officialEditorStatus","Only a full website admin can assign the page editor.","error");return;}
    const user_id=$("officialEditorAccount").value;if(!user_id){status("officialEditorStatus","Choose a registered account first.","error");return;}
    const {error}=await client.from("official_matches_editors").upsert({user_id,assigned_by:state.session.user.id},{onConflict:"user_id"});
    if(error){status("officialEditorStatus",error.message,"error");return;}toast("Official Matches editor assigned.");await loadOfficialPage();
  });

  async function boot(){
    if(!client){setAuthUI();return;}
    client.auth.onAuthStateChange(async(event,session)=>{
      state.session=session;
      if(event==="PASSWORD_RECOVERY"){
        state.recoveryMode=true;
        setAuthUI();
        showView("account");
        return;
      }
      if(session){try{await loadIdentity();}catch(e){console.error(e);}}
      else{state.profile=null;state.player=null;state.isAdmin=false;state.tnAdmin=false;state.isTnManager=false;state.canAccessFunds=false;}
      await refreshFundsAccess();
      setAuthUI();
    });
    const urlParams=new URLSearchParams(location.search);
    const hashParams=new URLSearchParams(location.hash.startsWith("#")?location.hash.slice(1):location.hash);
    const code=urlParams.get("code");
    const recoveryHash=hashParams.get("type")==="recovery" || urlParams.get("type")==="recovery" || !!code;
    if(code){
      const {data:codeData,error:codeError}=await client.auth.exchangeCodeForSession(code);
      if(codeError)console.error("Could not exchange recovery link code:",codeError.message);
      else if(codeData?.session)state.session=codeData.session;
    }
    const {data:sessionData,error:sessionError}=await client.auth.getSession();
    state.session=state.session||sessionData?.session||null;
    const accessToken=hashParams.get("access_token");
    const refreshToken=hashParams.get("refresh_token");
    if(recoveryHash && !state.session && accessToken && refreshToken){
      const {data:recoverySession,error:recoveryError}=await client.auth.setSession({
        access_token:accessToken,
        refresh_token:refreshToken
      });
      if(!recoveryError && recoverySession?.session)state.session=recoverySession.session;
      else console.error("Could not establish recovery session:",recoveryError?.message||sessionError?.message);
    }
    if(recoveryHash && state.session){
      state.recoveryMode=true;
      setAuthUI();
      showView("account");
    }else{
      if(state.session)await loadIdentity();
      await refreshFundsAccess();
      setAuthUI();
      if(recoveryHash && !state.session){
        status("authMessage","This recovery link could not establish a valid session. Request a fresh password reset email and open the newest link in the same browser.","error");
        showView("account");
      }
    }
    if(!state.recoveryMode&&!(recoveryHash&&!state.session))routeFromHash();
    await loadMembers();loadSpot();await loadPublicPoster();await loadHomeClips();
  }
  boot();
})();
