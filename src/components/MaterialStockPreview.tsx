import React,{useEffect,useMemo,useState} from 'react';
import { materialStockApi, materialApiConfigured, type Device } from '../services/materialStockApi';
import { materialAuth,materialLogin,materialSessionMatches } from '../services/materialStockAuth';
import { reportHtml, reportMailto, reportFitsEmail, reportText, type ReportCount } from '../services/materialStockReporting';

type Material={id:string;description:string;size:string;unit:string;minimum:number;createdAt:string};
type Row={materialId:string;quantity:number;previous:number|null};
type Revision={by:string;at:string;materialId:string;before:number;after:number;reason:string};
type Count={id:string;month:string;createdAt:string;submittedAt:string;submittedBy:string;rows:Row[];revisions:Revision[]};
type Store={materials:Material[];counts:Count[]};
const KEY='tsj_material_preview_local_only_v1';
const empty:Store={materials:[],counts:[]};
const draftKey=(month:string)=>KEY+'_draft_'+month;
const readDraft=(month:string):Record<string,string>=>{
  try{
    const value=JSON.parse(localStorage.getItem(draftKey(month))||'{}');
    if(!value||typeof value!=='object'||Array.isArray(value))return {};
    return Object.fromEntries(Object.entries(value).filter(([k,v])=>
      typeof k==='string'&&typeof v==='string'&&v.length<40)) as Record<string,string>;
  }catch{return {};}
};
const read=():Store=>{
  try{
    const data=JSON.parse(localStorage.getItem(KEY)||'null');
    if(!data||!Array.isArray(data.materials)||!Array.isArray(data.counts))return empty;
    return data;
  }catch{return empty;}
};
const monthNow=()=>new Date().toISOString().slice(0,7);
const digits=(n:number)=>Number.isFinite(n)?String(n):'';
const id=()=>globalThis.crypto?.randomUUID?.()||String(Date.now())+Math.random().toString(36).slice(2);
const fmt=(date:string)=>new Date(date).toLocaleString('en-ZA',{dateStyle:'medium',timeStyle:'short'});
const cell='bg-[#0b0c0e] border border-white/15 text-white rounded-xl px-3 py-2 outline-none focus:border-cyan-500';
const btn='rounded-xl px-4 py-2.5 font-bold text-xs uppercase tracking-wide disabled:opacity-30 transition-colors';
const validQty=(str:string)=>str.trim()!==''&&Number.isFinite(Number(str))&&Number(str)>=0&&Math.round(Number(str)*2)===Number(str)*2;
const previewHost=()=>typeof window!=='undefined'&&(['localhost','127.0.0.1'].includes(location.hostname)||location.hostname.includes('deploy-preview-')||location.hostname.includes('branch-'));
export function MaterialStockPreview({user,permissions,device}:{user:{name?:string;email?:string;role?:string};permissions:{canAdd:boolean;canCount:boolean;canCorrect:boolean;canPrint:boolean;canEmail:boolean};device:Device}){
  const remote=materialApiConfigured();
  const [store,setStore]=useState<Store>(()=>remote?empty:read());
  const [busy,setBusy]=useState(false);
  const [secureReady,setSecureReady]=useState(()=>!remote||materialSessionMatches(user.email));
  const [secureEmail,setSecureEmail]=useState(user.email||'');
  const [securePassword,setSecurePassword]=useState('');
  const [authError,setAuthError]=useState('');
  const [authBusy,setAuthBusy]=useState(false);
  // On shared TimberSmith tablets, leaving Materials disconnects the privileged
  // Firebase session while preserving the existing default Hub login.
  useEffect(()=>{
    if(!remote)return;
    return ()=>{void materialAuth.signOut().catch(()=>{});};
  },[remote]);
  useEffect(()=>{
    if(!remote)return;
    const match=materialSessionMatches(user.email);
    if(!match){setSecureReady(false);setStore(empty);}
    return materialAuth.onAuthStateChanged(()=>{
      const verified=materialSessionMatches(user.email);
      setSecureReady(verified);
      if(!verified)setStore(empty);
    });
  },[remote,user.email]);
  const connectSecure=async()=>{
    setAuthError('');setAuthBusy(true);
    try{
      if(secureEmail.trim().toLowerCase()!==String(user.email||'').trim().toLowerCase())
        throw Error('The verified Materials email must match your logged-in TimberSmith account.');
      await materialLogin(secureEmail,securePassword);
      if(!materialSessionMatches(user.email))throw Error('Account identity does not match the current TimberSmith user.');
      setSecurePassword('');setSecureReady(true);
    }catch(err){setAuthError(String((err as Error).message||err));}
    finally{setAuthBusy(false);}
  };
  useEffect(()=>{
    if(!remote||!secureReady||!materialSessionMatches(user.email))return;
    let live=true;
    setBusy(true);
    materialStockApi.read(device).then(result=>{
      if(!live)return;
      setStore({
        materials:result.materials,
        counts:result.counts.map(c=>({
          id:c.id,month:c.month,createdAt:c.submittedAt,submittedAt:c.submittedAt,
          submittedBy:c.submittedBy,
          rows:c.rows,revisions:c.revisions.map(r=>({
            by:r.editedBy,at:r.editedAt,materialId:r.materialId,
            before:r.oldQuantity,after:r.newQuantity,reason:r.reason
          }))
        }))
      });
    }).catch(e=>{if(live)setMessage('Secure stock backend unavailable: '+String(e.message||e));})
      .finally(()=>{if(live)setBusy(false);});
    return ()=>{live=false;};
  },[remote,device,secureReady,user.email]);
  const [month,setMonth]=useState(monthNow());
  const [description,setDescription]=useState('');
  const [size,setSize]=useState('');
  const [unit,setUnit]=useState('boards');
  const [minimum,setMinimum]=useState('0');
  const [draft,setDraft]=useState<Record<string,string>>(()=>remote?{}:readDraft(monthNow()));
  useEffect(()=>{
    // Unsumbitted demo values survive navigating to another module or refreshing.
    // Never write private drafts into a production Firestore collection.
    if(!remote){
      try{localStorage.setItem(draftKey(month),JSON.stringify(draft));}catch{}
    }
  },[draft,month,remote]);
  const [confirm,setConfirm]=useState(false);
  const [history,setHistory]=useState(false);
  const [viewReportId,setViewReportId]=useState<string|null>(null);
  const [editing,setEditing]=useState<{countId:string;materialId:string;value:string;reason:string}|null>(null);
  const [message,setMessage]=useState('');
  const [invalidIds,setInvalidIds]=useState<string[]>([]);
  const [attemptedSubmit,setAttemptedSubmit]=useState(false);
  const [showSubmitHelp,setShowSubmitHelp]=useState(false);
  // Preview UI checks are not server-side authorization. Historical correction
  // additionally requires an authorized admin/super user; the live backend must
  // independently verify the same identity and functional permission.
  const isAdmin=/^(super\s*admin|super\s*user|administrator|admin)$/i.test(String(user.role||'').trim()) && permissions.canCorrect;
  const current=store.counts.find(c=>c.month===month);
  const ordered=[...store.counts].sort((a,b)=>b.month.localeCompare(a.month));
  const prior=ordered.find(c=>c.month<month);
  const latest=(c:Count|undefined,materialId:string)=>{
    const row=c?.rows.find(r=>r.materialId===materialId);
    if(!row)return null;
    return [...c!.revisions].filter(r=>r.materialId===materialId)
      .reduce((n,r)=>r.after,row.quantity);
  };
  const values=useMemo(()=>store.materials.map(m=>({
    ...m,previous:latest(prior,m.id),current:current?latest(current,m.id):null
  })),[store,prior,current]);
  const summary=useMemo(()=>{
    const rows=values.filter(v=>v.current!==null||(!current&&validQty(draft[v.id]??'')));
    const counted=rows.reduce((sum,v)=>sum+(current?Number(v.current??0):Number(draft[v.id])),0);
    const low=rows.filter(v=>(current?Number(v.current??0):Number(draft[v.id]))<=v.minimum).length;
    const decreased=rows.filter(v=>v.previous!==null&&
      (current?Number(v.current??0):Number(draft[v.id]))<v.previous!).length;
    const increased=rows.filter(v=>v.previous!==null&&
      (current?Number(v.current??0):Number(draft[v.id]))>v.previous!).length;
    return {items:rows.length,units:counted,low,decreased,increased};
  },[values,draft,current]);
  const save=(s:Store)=>{setStore(s);if(!remote)localStorage.setItem(KEY,JSON.stringify(s));};
  const add=async()=>{
    if(!permissions.canAdd){setMessage('You are not authorized to add materials.');return;}
    const d=description.trim(),sz=size.trim();
    if(!d||!sz){setMessage('Description and size are required.');return;}
    if(store.materials.some(m=>m.description.toLowerCase()===d.toLowerCase()&&m.size.toLowerCase()===sz.toLowerCase())){
      setMessage('This material and size already exist.');return;
    }
    const min=Number(minimum);
    if(!Number.isFinite(min)||min<0){setMessage('Invalid minimum stock.');return;}
    if(remote){
      setBusy(true);
      try{
        const result=await materialStockApi.add({description:d,size:sz,unit,minimum:min},device);
        save({...store,materials:[...store.materials,result.material]});
      }catch(e){setMessage('Could not save material: '+String((e as Error).message));setBusy(false);return;}
      setBusy(false);
    }else{
      save({...store,materials:[...store.materials,{id:id(),description:d,size:sz,unit,minimum:min,createdAt:new Date().toISOString()}]});
    }
    setDescription('');setSize('');setMinimum('0');setMessage('Material added to preview catalogue.');
  };
  const prepare=()=>{
    setAttemptedSubmit(true);
    setShowSubmitHelp(true);
    if(busy){setMessage('The stock screen is still busy. Try again.');return;}
    if(!permissions.canCount){setMessage('You are not authorized to submit stock counts.');return;}
    if(current){setMessage('This month has already been submitted and is locked. Open Previous Records to see it.');return;}
    if(!store.materials.length){setMessage('Add at least one material before submitting.');return;}
    const missing=store.materials.filter(m=>!validQty(draft[m.id]??''));
    setInvalidIds(missing.map(m=>m.id));
    if(missing.length){
      setMessage(`${missing.length} material ${missing.length===1?'quantity needs':'quantities need'} attention. Enter a QTY for every material before submitting. 0 is allowed; halves such as 0.5 are allowed.`);
      requestAnimationFrame(()=>{
        const first=document.getElementById('material-qty-'+missing[0].id) as HTMLInputElement|null;
        first?.scrollIntoView({behavior:'smooth',block:'center'});
        first?.focus({preventScroll:true});
      });
      return;
    }
    setMessage('');
    setShowSubmitHelp(false);
    setConfirm(true);
  };
  const submit=async()=>{
    if(!permissions.canCount){setConfirm(false);setMessage('You are not authorized to submit stock counts.');return;}
    if(current)return;
    const at=new Date().toISOString();
    const rows=store.materials.map(m=>({materialId:m.id,quantity:Number(draft[m.id]),previous:latest(prior,m.id)}));
    if(remote){
      setBusy(true);
      try{
        const result=await materialStockApi.submit(month,rows.map(({materialId,quantity})=>({materialId,quantity})),device);
        const c=result.count;
        save({...store,counts:[...store.counts,{
          id:c.id,month:c.month,createdAt:c.submittedAt,submittedAt:c.submittedAt,
          submittedBy:c.submittedBy,rows:c.rows,revisions:[]
        }]});
        setMessage('Count submitted and locked on server. Email: '+result.emailStatus+' (not sent until delivery is confirmed).');
      }catch(e){setMessage('Submission failed; no local count was locked: '+String((e as Error).message));setBusy(false);setConfirm(false);return;}
      setBusy(false);
    }else{
      save({...store,counts:[...store.counts,{id:id(),month,createdAt:at,submittedAt:at,submittedBy:user.name||user.email||'Preview user',rows,revisions:[]}]});
    }
    setConfirm(false);
    setDraft({});
    if(!remote){
      try{localStorage.removeItem(draftKey(month));}catch{}
      setMessage('PREVIEW ONLY: count locked in this browser. No email was sent. Secure server and email integration required.');
    }
  };
  const revise=async()=>{
    if(!isAdmin||!editing)return;
    const target=store.counts.find(c=>c.id===editing.countId);
    const before=latest(target,editing.materialId);
    if(before===null||!validQty(editing.value)||editing.reason.trim().length<5)return;
    const revision:Revision={by:user.name||user.email||'Administrator',at:new Date().toISOString(),materialId:editing.materialId,before,after:Number(editing.value),reason:editing.reason.trim()};
    if(remote){
      setBusy(true);
      try{
        const result=await materialStockApi.correct(target!.month,editing.materialId,Number(editing.value),editing.reason,device);
        const c=result.count;
        save({...store,counts:store.counts.map(x=>x.id===editing.countId?{
          ...x,revisions:c.revisions.map(r=>({
            by:r.editedBy,at:r.editedAt,materialId:r.materialId,before:r.oldQuantity,
            after:r.newQuantity,reason:r.reason
          }))
        }:x)});
      }catch(e){setMessage('Correction rejected: '+String((e as Error).message));setBusy(false);return;}
      setBusy(false);
    }else{
      save({...store,counts:store.counts.map(c=>c.id===editing.countId?{...c,revisions:[...c.revisions,revision]}:c)});
    }
    setEditing(null);
    setMessage(remote?'Authorized correction saved with actor and audit history on the backend.':'PREVIEW ONLY: authorized correction recorded in this browser with audit history.');
  };
  const reportFor=(count:Count):ReportCount=>({
    month:count.month,submittedBy:count.submittedBy,submittedAt:count.submittedAt,
    rows:count.rows,revisions:count.revisions.map(r=>({
      materialId:r.materialId,after:r.after,by:r.by,at:r.at,before:r.before,reason:r.reason
    }))
  });
  const downloadReport=(count:Count)=>{
    const blob=new Blob([reportText(reportFor(count),store.materials)],{type:'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download='TimberSmith-Material-Stock-'+count.month+'.txt';
    document.body.appendChild(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const printReport=(count:Count)=>{
    if(!permissions.canPrint){setMessage('Printing is not permitted for this user.');return;}
    // Open synchronously to avoid popup blocking. HTML is escaped by reporting helper.
    const popup=window.open('','_blank','width=900,height=750');
    if(!popup){setMessage('Allow popups for this Preview to open the printable report.');return;}
    popup.document.open();
    popup.document.write(reportHtml(reportFor(count),store.materials));
    popup.document.close();
    popup.focus();
    // Let Chrome/Edge lay out the A4 table before displaying the print dialog.
    popup.requestAnimationFrame(()=>popup.requestAnimationFrame(()=>popup.print()));
  };
  const emailReport=async(count:Count)=>{
    if(!permissions.canEmail){setMessage('Email reporting is not permitted for this user.');return;}
    if(remote){
      setBusy(true);
      try{
        const outcome=await materialStockApi.email(count.month,device);
        setMessage('Email successfully accepted by Gmail for '+outcome.recipient+' at '+fmt(outcome.deliveredAt)+'.');
      }catch(e){
        setMessage('Email was NOT confirmed as sent: '+String((e as Error).message)+
          '. Do not retry blindly; check the delivery receipt with an administrator.');
      }finally{setBusy(false);}
      return;
    }
    const report=reportFor(count);
    if(!reportFitsEmail(report,store.materials)){
      downloadReport(count);
      setMessage('The report is too long for an email body. A TXT report has downloaded. Attach it manually to the email draft opened now. No email has been sent.');
    }else{
      setMessage('An email draft addressed to Frans has been opened. Check it and press Send in your email app. No email has been sent automatically.');
    }
    window.location.href=reportMailto(report,store.materials);
  };
  const selectedReport=store.counts.find(c=>c.id===viewReportId);
  if(!previewHost()&&!remote)return <p className="p-8 text-red-300">Material Stock is unavailable until the secured backend is configured.</p>;
  if(remote&&(!secureReady||!materialSessionMatches(user.email)))return <section className="mx-auto max-w-xl rounded-3xl border border-cyan-500/30 bg-[#16191c] text-white p-6 space-y-4">
    <h1 className="text-2xl font-black uppercase">Connect Secure Material Stock</h1>
    <p className="text-gray-400 text-sm">Use your individually verified Firebase Materials login. This does not change your existing TimberSmith login or Clocking session. Your account must be approved by the administrator.</p>
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();void connectSecure();}}>
      <label className="block text-sm">Email
        <input className={cell+' w-full mt-1'} type="email" autoComplete="username" value={secureEmail}
          onChange={e=>setSecureEmail(e.target.value)}/></label>
      <label className="block text-sm">Password
        <input className={cell+' w-full mt-1'} type="password" autoComplete="current-password" value={securePassword}
          onChange={e=>setSecurePassword(e.target.value)}/></label>
      {authError&&<p role="alert" className="text-red-300 text-sm">{authError}</p>}
      <button type="submit" disabled={authBusy} className={btn+' bg-cyan-600'}>
        {authBusy?'Verifying...':'Connect Materials'}</button>
    </form>
    <p className="text-amber-300 text-xs">No automatic registration or access grants are performed here.</p>
  </section>;
  return <div className="max-w-6xl mx-auto font-sans text-white space-y-5 pb-16">
    <header className="bg-[#16191c] border border-cyan-500/20 rounded-3xl p-5 sm:p-7">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div><p className="text-cyan-400 font-black tracking-[.2em] uppercase text-xs">TimberSmith Joinery · {remote?'Secure Stock':'Preview only'}</p>
          <h1 className="text-3xl font-black italic uppercase">Material Stock</h1>
          <p className="text-gray-400 text-sm mt-1">Description and size on the left. Counted quantity on the right.</p></div>
        <div className="flex flex-wrap gap-2">
          {remote&&<button type="button" className={btn+' bg-red-800/60'}
            onClick={()=>{void materialAuth.signOut();setSecureReady(false);setMessage('Secure Materials session disconnected.');}}>
            Disconnect Materials
          </button>}
          <button className={btn+' bg-white/10'} onClick={()=>setHistory(x=>!x)}>{history?'Current Stock':'Previous Records'}</button>
          <label className="text-xs flex items-center gap-2">Month <input type="month" className={cell} value={month} onChange={e=>{setMonth(e.target.value);setDraft(remote?{}:readDraft(e.target.value));setMessage('');setInvalidIds([]);setAttemptedSubmit(false);setShowSubmitHelp(false);}}/></label>
        </div>
      </div>
      <p className="mt-4 text-xs rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
        {remote?'SECURE BACKEND MODE — Only verified Firebase identities and explicit permissions may submit. Email Frans is a separate, authenticated action and is sent only when the mail service is enabled.':'ISOLATED UI DEMO — Stored only in this browser. Nothing is sent to Firestore, Frans or production. Email Frans opens a draft; the user must press Send in their email app.'}
      </p>
    </header>
    {message&&<div role="status" className="rounded-xl bg-cyan-950/50 border border-cyan-600/40 p-3 text-sm">{message}</div>}
    {!history&&<>
      <section className="bg-[#15171a] border border-white/10 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div><h2 className="font-black uppercase text-lg">Current Material List</h2>
            <p className="text-xs text-gray-400">{current?'Submitted and locked '+fmt(current.submittedAt):'New count · previous quantities are read-only'}</p></div>
          <span className="text-xs text-cyan-300">{values.length} items</span>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_70px_100px] gap-2 text-[11px] uppercase text-gray-400 font-black border-b border-white/10 pb-2"><span>Description / Size</span><span className="text-center">Previous</span><span className="text-right">New QTY</span></div>
        {values.map(m=><div className="grid grid-cols-[minmax(0,1fr)_70px_100px] items-center gap-2 py-3 border-b border-white/5" key={m.id}>
          <div className="min-w-0"><p className="text-sm font-semibold break-words">{m.description}</p><p className="text-xs text-gray-400">{m.size} · {m.unit}</p></div>
          <span className="text-center text-gray-400 text-sm">{m.previous??'—'}</span>
          {current||!permissions.canCount?<span className="text-right font-black text-cyan-300 text-lg">{m.current===null?'—':digits(m.current)}</span>:
            <input id={'material-qty-'+m.id} aria-label={'New quantity for '+m.description+' '+m.size}
              aria-invalid={attemptedSubmit&&!validQty(draft[m.id]??'')}
              inputMode="decimal" type="number" min="0" step="0.5" placeholder="QTY"
              value={draft[m.id]??''} onChange={e=>{
                const value=e.target.value;
                setDraft(x=>({...x,[m.id]:value}));
                setInvalidIds(ids=>ids.filter(itemId=>itemId!==m.id));
                setShowSubmitHelp(false);
              }}
              className={cell+' w-full text-right font-bold '+(invalidIds.includes(m.id)?'border-red-500 ring-2 ring-red-500/30':'')}/>}
        </div>)}
        {!values.length&&<p className="text-center py-10 text-gray-400">The list is empty. Frans can add the first materials below.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-5">
          {[
            ['Items counted',summary.items],
            ['At / below minimum',summary.low],
            ['Less than previous',summary.decreased],
            ['More than previous',summary.increased]
          ].map(([label,value])=><div key={label} className="rounded-xl bg-black/30 border border-white/10 p-3">
            <p className="text-[10px] uppercase text-gray-400 font-bold">{label}</p>
            <p className="text-xl font-black text-cyan-300">{value}</p>
          </div>)}
        </div>
        <p className="mt-2 text-[11px] text-gray-400">Differences from previous stock takes do not prove purchases or usage. Those require separate movement records.</p>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-5">
          <p className="text-xs text-gray-400">{current?'Locked. Only an authorized admin may amend a historical count.':'Submitted counts cannot be edited by stock counters.'}</p>
          {!current&&permissions.canCount&&<button type="button" onClick={prepare} disabled={busy||!values.length} className={btn+' bg-cyan-600 hover:bg-cyan-500'}>Final Stock Count & Submit</button>}
          {current&&<div className="flex flex-wrap gap-2">
            <button type="button" className={btn+' bg-white/10'} onClick={()=>setViewReportId(current.id)}>View Report</button>
            {permissions.canPrint&&<button type="button" className={btn+' bg-cyan-700'} onClick={()=>printReport(current)}>Print Report</button>}
            {permissions.canEmail&&<button type="button" className={btn+' bg-emerald-700'} onClick={()=>{void emailReport(current);}}>Email Frans</button>}
          </div>}
        </div>
        {!current&&permissions.canCount&&(
          <div className={'mt-3 rounded-xl border p-3 text-sm '+(showSubmitHelp?'border-amber-500 bg-amber-500/10 text-amber-100':'border-white/10 text-gray-400')} role={showSubmitHelp?'alert':undefined}>
            {showSubmitHelp ? message : `${values.filter(m=>validQty(draft[m.id]??'')).length} of ${values.length} quantities entered. Every material needs a QTY (including 0) before submitting.`}
          </div>
        )}
      </section>
      {permissions.canAdd&&<section className="bg-[#15171a] border border-white/10 rounded-2xl p-4 sm:p-6">
        <h2 className="font-black uppercase mb-1">+ Add Material</h2>
        <p className="text-xs text-gray-400 mb-4">Start with a blank list. Frans sets up items; future new material can be added without changing old counts.</p>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input aria-label="Wood description" placeholder="Description" value={description} onChange={e=>setDescription(e.target.value)} className={cell}/>
          <input aria-label="Dimensions or size" placeholder="Dimensions / thickness (mm)" value={size} onChange={e=>setSize(e.target.value)} className={cell}/>
          <select aria-label="Unit" className={cell} value={unit} onChange={e=>setUnit(e.target.value)}><option>boards</option><option>pieces</option><option>lengths</option><option>sheets</option></select>
          <button disabled={busy} onClick={add} className={btn+' bg-emerald-700 hover:bg-emerald-600'}>+ Add</button>
        </div>
      </section>}
    </>}
    {history&&<section className="bg-[#15171a] border border-white/10 rounded-2xl p-4 sm:p-6 space-y-4">
      <h2 className="font-black uppercase text-lg">Previous Stock Counts</h2>
      <p className="text-xs text-gray-400">Open a submitted report to view or print it. {remote?'Email Frans uses the separate backend delivery action.':'In Preview, Email Frans only opens an email draft; you must press Send.'}</p>
      {!ordered.length&&<p className="text-gray-400 text-sm">No previous submitted counts yet.</p>}
      {ordered.map(c=><article key={c.id} className="rounded-2xl border border-white/10 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="font-black text-cyan-300">{c.month} · LOCKED</p>
          <p className="text-xs text-gray-400">Submitted by {c.submittedBy} · {fmt(c.submittedAt)}</p></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn+' bg-white/10'} onClick={()=>setViewReportId(c.id)}>View</button>
            {permissions.canPrint&&<button type="button" className={btn+' bg-cyan-700'} onClick={()=>printReport(c)}>Print</button>}
            {permissions.canEmail&&<button type="button" className={btn+' bg-emerald-700'} onClick={()=>{void emailReport(c);}}>Email Frans</button>}
          </div>
        </div>
        {c.rows.map(row=>{const m=store.materials.find(x=>x.id===row.materialId);const quantity=latest(c,row.materialId);return <div key={row.materialId} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 py-3 text-sm">
          <span>{m?.description||'Unknown'} <span className="text-gray-400">{m?.size}</span></span>
          <div className="flex gap-3 items-center"><span className="text-gray-400">Previous: {row.previous??'—'}</span><strong>QTY {quantity}</strong>
          {isAdmin&&<button className={btn+' bg-amber-700/60'} onClick={()=>setEditing({countId:c.id,materialId:row.materialId,value:digits(quantity??0),reason:''})}>Correct</button>}</div>
        </div>})}
        {c.revisions.map((r,i)=><p key={i} className="text-xs text-amber-300 py-1">Edited by: {r.by} · {fmt(r.at)} · {r.before} → {r.after} · {r.reason}</p>)}
      </article>)}
    </section>}
    {selectedReport&&<div role="dialog" aria-modal="true" aria-label="Material stock report"
      className="fixed inset-0 z-[500] bg-black/85 flex items-center justify-center p-4">
      <div className="bg-[#191b1f] border border-cyan-500/30 rounded-3xl p-5 max-w-3xl w-full max-h-[88vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div><h3 className="text-xl font-black uppercase">Material stock report · {selectedReport.month}</h3>
            <p className="text-gray-400 text-xs">Submitted by {selectedReport.submittedBy} · {fmt(selectedReport.submittedAt)}</p>
          </div>
          <button type="button" className={btn+' bg-white/10'} onClick={()=>setViewReportId(null)}>Close</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead><tr className="border-b border-white/20 text-gray-400">
              <th className="py-2">Material / Dimensions</th><th>Unit</th><th>Previous</th><th>New QTY</th></tr></thead>
            <tbody>{selectedReport.rows.map(row=>{
              const item=store.materials.find(m=>m.id===row.materialId);
              const value=latest(selectedReport,row.materialId);
              return <tr className="border-b border-white/10" key={row.materialId}>
                <td className="py-2">{item?.description||'Unknown'} · {item?.size||'—'}</td>
                <td>{item?.unit||'—'}</td><td>{row.previous??'—'}</td><td className="font-bold">{value??'—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {selectedReport.revisions.map((r,i)=><p key={i} className="text-xs text-amber-300">
          Edited by: {r.by} · {fmt(r.at)} · {r.before} → {r.after} · {r.reason}
        </p>)}
        <p className="text-xs text-gray-400">Comparisons do not establish purchases or usage.</p>
        <div className="flex flex-wrap gap-2 justify-end">
          {permissions.canPrint&&<button type="button" className={btn+' bg-cyan-700'} onClick={()=>printReport(selectedReport)}>Print</button>}
          {permissions.canEmail&&<button type="button" className={btn+' bg-emerald-700'} onClick={()=>{void emailReport(selectedReport);}}>Email Frans</button>}
        </div>
        {permissions.canEmail&&<p className="text-xs text-amber-200">{remote?'Email sends through the verified backend only when enabled.':'Email opens a draft in your email app. It does not send automatically.'}</p>}
      </div>
    </div>}
    {confirm&&<div role="dialog" aria-modal="true" aria-label="Confirm stock count" className="fixed inset-0 z-[500] bg-black/85 flex items-center justify-center p-4">
      <div className="bg-[#191b1f] border border-cyan-500/30 rounded-3xl p-6 max-w-md w-full space-y-4">
        <h3 className="text-xl font-black">Are you sure you want to submit?</h3>
        <p className="text-amber-300 text-sm">If you submit, you will not be able to change the values later. Only administrators and super users may correct a past stock count, with a full audit trail.</p>
        <p className="text-xs text-gray-400">Preview only. Automatic email to Frans is not connected yet.</p>
        <div className="flex justify-end gap-3"><button className={btn+' bg-white/10'} onClick={()=>setConfirm(false)}>No</button>
          <button type="button" disabled={busy} className={btn+' bg-cyan-600'} onClick={submit}>Yes</button></div>
      </div>
    </div>}
    {editing&&<div role="dialog" aria-modal="true" aria-label="Correction" className="fixed inset-0 z-[500] bg-black/85 flex items-center justify-center p-4">
      <div className="bg-[#191b1f] border border-amber-500/30 rounded-3xl p-6 max-w-md w-full space-y-3">
        <h3 className="text-lg font-black">Administrator correction</h3>
        <p className="text-xs text-amber-200">A correction never erases the original value.</p>
        <input type="number" min="0" step="0.5" className={cell+' w-full'} value={editing.value} onChange={e=>setEditing(x=>x&&({...x,value:e.target.value}))}/>
        <textarea placeholder="Reason (required, at least 5 characters)" className={cell+' w-full'} value={editing.reason} onChange={e=>setEditing(x=>x&&({...x,reason:e.target.value}))}/>
        <div className="flex gap-3 justify-end"><button className={btn+' bg-white/10'} onClick={()=>setEditing(null)}>Cancel</button>
          <button disabled={busy} className={btn+' bg-amber-600'} onClick={revise}>Record correction</button></div>
      </div>
    </div>}
  </div>;
}
