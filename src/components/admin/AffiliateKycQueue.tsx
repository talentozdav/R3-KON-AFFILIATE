import React,{useEffect,useMemo,useState} from 'react';
import {api} from '../../lib/api';
import {Search,RefreshCw,ShieldCheck,Clock3,CheckCircle2,AlertCircle,FileText,Eye,Send,ChevronDown} from 'lucide-react';

type Filter='all'|'not_requested'|'under_review'|'action_required'|'approved'|'rejected';
const statusLabel=(s:string)=>({not_started:'Not started',under_review:'Under review',submitted:'Submitted',action_required:'Action required',approved:'Verified',rejected:'Rejected'} as Record<string,string>)[s]||s.replace('_',' ');
const statusClass=(s:string)=>s==='approved'?'bg-emerald-50 text-emerald-800 border-emerald-200':s==='under_review'||s==='submitted'?'bg-blue-50 text-blue-800 border-blue-200':s==='action_required'?'bg-amber-50 text-amber-800 border-amber-200':s==='rejected'?'bg-red-50 text-red-800 border-red-200':'bg-stone-100 text-stone-700 border-stone-200';

export const AffiliateKycQueue:React.FC=()=>{
 const [rows,setRows]=useState<any[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [messages,setMessages]=useState<Record<string,string>>({});
 const [openingDoc,setOpeningDoc]=useState<string|null>(null);
 const [query,setQuery]=useState('');
 const [filter,setFilter]=useState<Filter>('all');
 const [expanded,setExpanded]=useState<string|null>(null);
 const refresh=async()=>{setLoading(true);try{const r=await api.getAdminAffiliateKyc();setRows(r.submissions||[]);setError('');}catch(e:any){setError(e.message||'Unable to load affiliate KYC.');}finally{setLoading(false);}};
 useEffect(()=>{refresh();},[]);
 const visible=useMemo(()=>rows.filter(row=>{
  const matches=filter==='all'||(filter==='not_requested'&&!row.kycInvitationSentAt&&row.verificationStatus==='not_started')||row.verificationStatus===filter;
  const q=query.trim().toLowerCase();
  return matches&&(!q||[row.referenceNumber,row.applicationId,row.fullName,row.email,row.country].some(v=>String(v||'').toLowerCase().includes(q)));
 }),[rows,filter,query]);
 const counts={all:rows.length,not_requested:rows.filter(r=>!r.kycInvitationSentAt&&r.verificationStatus==='not_started').length,under_review:rows.filter(r=>['under_review','submitted'].includes(r.verificationStatus)).length,action_required:rows.filter(r=>r.verificationStatus==='action_required').length,approved:rows.filter(r=>r.verificationStatus==='approved').length,rejected:rows.filter(r=>r.verificationStatus==='rejected').length};
 const request=async(row:any)=>{setBusy(row.applicationId);setError('');setNotice('');try{await api.requestAdminAffiliateKyc(row.applicationId);setNotice('KYC invitation sent to '+row.email+'.');await refresh();}catch(e:any){setError(e.message||'KYC request failed.');}finally{setBusy(null);}};
 const openDocument=async(id:string)=>{setOpeningDoc(id);setError('');try{const r=await api.getAdminAffiliateKycDocumentSignedUrl(id);window.open(r.signedUrl,'_blank','noopener,noreferrer');}catch(e:any){setError(e.message||'Unable to open document.');}finally{setOpeningDoc(null);}};
 const decide=async(row:any,decision:'approve'|'reject'|'request_info')=>{setBusy(row.id);setError('');setNotice('');try{await api.decideAdminAffiliateKyc(row.id,{decision,applicantMessage:messages[row.id]||'',internalNotes:''});setNotice('Compliance decision saved.');await refresh();}catch(e:any){setError(e.message||'Decision failed.');}finally{setBusy(null);}};
 const filters:Filter[]=['all','not_requested','under_review','action_required','approved','rejected'];
 return <section className="mt-10 space-y-5 border-t border-[#E2DDD3] pt-8">
  <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
   <div><div className="inline-flex items-center gap-2 text-[#A78321] text-[10px] uppercase tracking-[.2em] font-semibold"><ShieldCheck className="w-4 h-4"/> Partnership compliance</div><h3 className="font-serif text-2xl sm:text-3xl text-[#0A192F] mt-1">Affiliate KYC workspace</h3><p className="text-sm text-stone-500 mt-1 max-w-2xl">Review approved partner applications, request identity checks and manage submitted verification dossiers.</p></div>
   <button onClick={refresh} disabled={loading} className="inline-flex items-center justify-center gap-2 border border-[#D8D1C4] bg-white px-4 py-2.5 text-xs uppercase tracking-wider hover:border-[#A78321] disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${loading?'animate-spin':''}`}/> Refresh</button>
  </div>
  {error&&<div role="alert" className="p-3 bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>}{notice&&<div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">{notice}</div>}
  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
   {filters.map(key=><button key={key} onClick={()=>setFilter(key)} className={`text-left border p-3 sm:p-4 transition-colors ${filter===key?'bg-[#0A192F] text-white border-[#0A192F]':'bg-white border-[#E2DDD3] hover:border-[#A78321] text-[#0A192F]'}`}><span className={`block text-[10px] uppercase tracking-wider ${filter===key?'text-stone-300':'text-stone-500'}`}>{key==='all'?'All partners':key==='not_requested'?'Awaiting request':key==='under_review'?'In review':key.replace('_',' ')}</span><strong className="font-mono text-2xl block mt-1">{counts[key]}</strong></button>)}
  </div>
  <div className="relative"><Search className="absolute left-3 top-3.5 w-4 h-4 text-stone-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search partner name, email, reference or country…" className="w-full border border-[#E2DDD3] bg-white pl-10 pr-4 py-3 text-sm outline-none focus:border-[#A78321]"/></div>
  {loading?<div className="p-12 text-center bg-white border border-[#E2DDD3] text-sm text-stone-500">Loading affiliate compliance records…</div>:visible.length===0?<div className="p-12 text-center bg-white border border-[#E2DDD3]"><ShieldCheck className="w-8 h-8 mx-auto text-stone-300 mb-2"/><p className="font-medium text-[#0A192F]">No matching affiliate records</p><p className="text-xs text-stone-500 mt-1">Try another status filter or search term.</p></div>:
   <div className="space-y-3">{visible.map(row=><article key={row.id} className="bg-white border border-[#E2DDD3] shadow-sm">
    <div className="p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center gap-4">
     <div className="flex-1 min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[10px] text-stone-500">{row.referenceNumber||row.applicationId}</span><span className={`px-2 py-1 border text-[10px] uppercase tracking-wider ${statusClass(row.verificationStatus)}`}>{statusLabel(row.verificationStatus)}</span>{row.kycInvitationSentAt?<span className="text-[10px] text-blue-700 inline-flex items-center gap-1"><Send className="w-3 h-3"/> Request sent</span>:<span className="text-[10px] text-stone-500 inline-flex items-center gap-1"><Clock3 className="w-3 h-3"/> Awaiting request</span>}</div><h4 className="text-lg font-medium text-[#0A192F] mt-2">{row.fullName||'Affiliate applicant'}</h4><div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-500 mt-1"><span>{row.email}</span><span>{row.country||'Country not provided'}</span></div></div>
     <div className="flex flex-wrap items-center gap-2">
      {row.documents?.length>0&&<span className="text-xs text-stone-500 inline-flex items-center gap-1"><FileText className="w-3.5 h-3.5"/>{row.documents.length} document(s)</span>}
      {!row.kycInvitationSentAt&&row.verificationStatus==='not_started'&&<button disabled={!!busy} onClick={()=>request(row)} className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#D4AF37] text-[#0A192F] text-xs font-semibold hover:bg-[#c5a02f] disabled:opacity-50"><Send className="w-3.5 h-3.5"/>{busy===row.applicationId?'Sending…':'Request KYC'}</button>}
      <button onClick={()=>setExpanded(expanded===row.id?null:row.id)} className="inline-flex items-center gap-2 border border-[#D8D1C4] px-3 py-2.5 text-xs hover:border-[#A78321]"><Eye className="w-3.5 h-3.5"/>{expanded===row.id?'Hide details':'Review details'}<ChevronDown className={`w-3 h-3 transition-transform ${expanded===row.id?'rotate-180':''}`}/></button>
     </div>
    </div>
    {expanded===row.id&&<div className="border-t border-stone-100 bg-[#FCFBF8] p-4 sm:p-5 space-y-4">
     <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs"><div className="bg-white border p-3"><span className="text-stone-500 block mb-1">Application reference</span><strong>{row.referenceNumber||row.applicationId}</strong></div><div className="bg-white border p-3"><span className="text-stone-500 block mb-1">KYC invitation</span><strong>{row.kycInvitationSentAt?'Sent':'Not yet sent'}</strong></div><div className="bg-white border p-3"><span className="text-stone-500 block mb-1">Documents received</span><strong>{row.documents?.length||0}</strong></div></div>
     {row.documents?.length>0&&<div><h5 className="text-[10px] uppercase tracking-wider text-stone-500 mb-2">Private identity documents</h5><div className="flex flex-wrap gap-2">{row.documents.map((doc:any)=><button key={doc.id} onClick={()=>openDocument(doc.id)} disabled={openingDoc===doc.id} className="inline-flex items-center gap-2 border bg-white px-3 py-2 text-xs hover:border-[#A78321] disabled:opacity-50"><FileText className="w-3.5 h-3.5"/>{openingDoc===doc.id?'Opening…':doc.document_type+': '+doc.original_filename}<Eye className="w-3 h-3"/></button>)}</div></div>}
     {['under_review','submitted'].includes(row.verificationStatus)&&<div className="space-y-3"><label className="block text-xs font-medium text-[#0A192F]">Message to affiliate <span className="text-stone-400 font-normal">(required for request information or rejection)</span><textarea value={messages[row.id]||''} onChange={e=>setMessages(p=>({...p,[row.id]:e.target.value}))} placeholder="Explain what is missing or why the submission cannot be accepted…" rows={3} className="mt-1 w-full border border-[#D8D1C4] bg-white p-3 text-sm outline-none focus:border-[#A78321]"/></label><div className="flex flex-wrap gap-2"><button disabled={!!busy} onClick={()=>decide(row,'approve')} className="px-4 py-2 bg-emerald-700 text-white text-xs disabled:opacity-50"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1"/>Approve verification</button><button disabled={!!busy||!(messages[row.id]||'').trim()} onClick={()=>decide(row,'request_info')} className="px-4 py-2 bg-amber-600 text-white text-xs disabled:opacity-50">Request more information</button><button disabled={!!busy||!(messages[row.id]||'').trim()} onClick={()=>decide(row,'reject')} className="px-4 py-2 bg-red-700 text-white text-xs disabled:opacity-50">Reject</button></div></div>}
     {row.verificationStatus==='approved'&&<p className="text-sm text-emerald-800 flex items-center gap-2"><CheckCircle2 className="w-4 h-4"/>This affiliate identity verification is approved.</p>}
     {row.verificationStatus==='action_required'&&<p className="text-sm text-amber-800 flex items-center gap-2"><AlertCircle className="w-4 h-4"/>Awaiting updated information from the affiliate.</p>}
     {row.verificationStatus==='rejected'&&<p className="text-sm text-red-800">This KYC submission has been rejected.</p>}
    </div>}
   </article>)}</div>}
 </section>;
};
