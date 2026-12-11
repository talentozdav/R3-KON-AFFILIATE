import React,{useEffect,useState} from 'react';
import {api} from '../../lib/api';

export const AffiliateKycQueue:React.FC=()=>{
 const [rows,setRows]=useState<any[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [messages,setMessages]=useState<Record<string,string>>({});
 const refresh=async()=>{setLoading(true);try{const r=await api.getAdminAffiliateKyc();setRows(r.submissions||[]);setError('');}catch(e:any){setError(e.message||'Unable to load affiliate KYC.');}finally{setLoading(false);}};
 useEffect(()=>{refresh();},[]);
 const request=async(row:any)=>{setBusy(row.applicationId);setError('');try{await api.requestAdminAffiliateKyc(row.applicationId);await refresh();}catch(e:any){setError(e.message||'KYC request failed.');}finally{setBusy(null);}};
 const decide=async(row:any,decision:'approve'|'reject'|'request_info')=>{setBusy(row.id);setError('');try{await api.decideAdminAffiliateKyc(row.id,{decision,applicantMessage:messages[row.id]||'',internalNotes:''});await refresh();}catch(e:any){setError(e.message||'Decision failed.');}finally{setBusy(null);}};
 return <section className="mt-8 space-y-4">
  <div><div className="text-[10px] uppercase tracking-widest text-[#D4AF37] font-semibold">Affiliate partnership compliance</div><h3 className="font-serif text-2xl text-[#0A192F]">Affiliate Identity Verification Queue</h3><p className="text-xs text-stone-500">Approved affiliate applications are backfilled automatically. KYC requests are sent only when Compliance selects Request KYC.</p></div>
  {error&&<p className="p-3 bg-red-50 border border-red-200 text-xs text-red-800">{error}</p>}
  <div className="bg-white border border-[#E2DDD3] overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-stone-50 uppercase text-[10px]"><tr><th className="p-3">Application</th><th className="p-3">Affiliate</th><th className="p-3">Country</th><th className="p-3">KYC status</th><th className="p-3">Compliance action</th></tr></thead><tbody className="divide-y">{loading?<tr><td colSpan={5} className="p-6 text-center">Loading…</td></tr>:rows.length===0?<tr><td colSpan={5} className="p-6 text-center text-stone-500">No approved affiliate applications found.</td></tr>:rows.map(row=><tr key={row.id}><td className="p-3 font-mono">{row.referenceNumber||row.applicationId}</td><td className="p-3"><strong>{row.fullName}</strong><div className="text-stone-500">{row.email}</div></td><td className="p-3">{row.country}</td><td className="p-3 uppercase font-mono">{row.verificationStatus?.replace('_',' ')}<div className="text-stone-500">{row.kycInvitationSentAt?'Request sent':'Not requested'}</div></td><td className="p-3 space-y-2">{!row.kycInvitationSentAt&&row.verificationStatus==='not_started'?<button disabled={busy===row.applicationId} onClick={()=>request(row)} className="px-3 py-2 bg-[#D4AF37] text-[#0A192F] disabled:opacity-50">{busy===row.applicationId?'Sending…':'Request KYC'}</button>:['under_review','submitted'].includes(row.verificationStatus)?<div className="space-y-2"><textarea value={messages[row.id]||''} onChange={e=>setMessages(p=>({...p,[row.id]:e.target.value}))} placeholder="Required applicant message for rejection or more information" className="w-full border p-2"/><div className="flex flex-wrap gap-2"><button disabled={!!busy} onClick={()=>decide(row,'approve')} className="px-2 py-1 bg-emerald-700 text-white">Approve</button><button disabled={!!busy} onClick={()=>decide(row,'request_info')} className="px-2 py-1 bg-amber-600 text-white">Request info</button><button disabled={!!busy} onClick={()=>decide(row,'reject')} className="px-2 py-1 bg-red-700 text-white">Reject</button></div></div>:<span className="text-stone-500">—</span>}</td></tr>)}</tbody></table></div>
  <button onClick={refresh} className="text-xs underline">Refresh affiliate KYC queue</button>
 </section>;
};
