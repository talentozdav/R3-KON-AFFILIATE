import React,{useEffect,useState} from 'react';
import {api} from '../../lib/api';

export const AffiliateKycSection:React.FC=()=>{
 const [state,setState]=useState<any>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [legalFullName,setLegalFullName]=useState('');
 const [dateOfBirth,setDateOfBirth]=useState('');
 const [country,setCountry]=useState('');
 const [addressLine1,setAddressLine1]=useState('');
 const [city,setCity]=useState('');
 const [stateProvince,setStateProvince]=useState('');
 const [postalCode,setPostalCode]=useState('');
 const [governmentIdType,setGovernmentIdType]=useState('passport');
 const [governmentIdLast4,setGovernmentIdLast4]=useState('');
 const [consentAccepted,setConsentAccepted]=useState(false);
 const [files,setFiles]=useState<{type:string;file:File}[]>([]);
 const refresh=async()=>{setLoading(true);setError('');try{const s=await api.getAffiliateKycStatus();setState(s);const v=s.verification||{};setLegalFullName(v.fullName||'');setCountry(v.country||'');setDateOfBirth(v.dateOfBirth||'');setAddressLine1(v.addressLine1||'');setCity(v.city||'');setStateProvince(v.stateProvince||'');setPostalCode(v.postalCode||'');}catch(e:any){setError(e.message||'Unable to load KYC status.');}finally{setLoading(false);}};
 useEffect(()=>{refresh();},[]);
 const toDataUrl=(file:File)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('Could not read file.'));reader.readAsDataURL(file);});
 const submit=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError('');setMessage('');try{
   for(const item of files){await api.uploadAffiliateKycDocument({documentType:item.type,filename:item.file.name,mimeType:item.file.type,contentBase64:await toDataUrl(item.file)});}
   const result=await api.submitAffiliateKyc({legalFullName,country,dateOfBirth,addressLine1,city,stateProvince,postalCode,governmentIdType,governmentIdLast4,consentAccepted});
   setMessage('Your affiliate identity verification has been submitted to R3 Compliance.');setFiles([]);await refresh();
  }catch(e:any){setError(e.message||'Unable to submit KYC.');}finally{setBusy(false);}};
 if(loading)return <div className="p-6 text-xs text-stone-500">Loading affiliate KYC status…</div>;
 if(error&&!state)return <div className="p-5 border border-red-200 bg-red-50 text-sm text-red-800">{error}</div>;
 const v=state?.verification||{};
 return <div className="space-y-5">
  <div className="bg-white border border-[#E2DDD3] p-5">
   <div className="flex items-center justify-between gap-3"><div><div className="text-[10px] uppercase tracking-widest text-[#D4AF37] font-semibold">Partnership compliance</div><h3 className="font-serif text-xl text-[#0A192F]">Affiliate Identity Verification</h3><p className="text-xs text-stone-500 mt-1">Application {state?.application?.referenceNumber||'—'}</p></div><span className="px-2 py-1 border text-[10px] uppercase font-mono">{String(v.verificationStatus||'not_started').replace('_',' ')}</span></div>
   {!v.kycInvitationSentAt?<p className="mt-5 p-4 bg-stone-50 border text-sm text-stone-700">Your partnership application has been approved. Identity verification will become available when R3 Compliance sends your KYC request.</p>:
    ['under_review','submitted','approved','rejected'].includes(v.verificationStatus)?<div className="mt-5 p-4 bg-stone-50 border text-sm text-stone-700">Your verification is currently <strong>{v.verificationStatus.replace('_',' ')}</strong>. {v.actionRequiredMessage||v.rejectionReason||'You will be notified if further information is required.'}</div>:
    <form onSubmit={submit} className="mt-5 space-y-4">
     {error&&<p className="p-3 bg-red-50 border border-red-200 text-xs text-red-800">{error}</p>}{message&&<p className="p-3 bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{message}</p>}
     <div className="grid sm:grid-cols-2 gap-3">
      <label className="text-xs">Legal full name<input required value={legalFullName} onChange={e=>setLegalFullName(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">Date of birth<input required type="date" value={dateOfBirth} onChange={e=>setDateOfBirth(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">Country<input required value={country} onChange={e=>setCountry(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">Government ID type<select value={governmentIdType} onChange={e=>setGovernmentIdType(e.target.value)} className="mt-1 w-full border p-2"><option value="passport">Passport</option><option value="national_id">National ID</option><option value="drivers_license">Driver’s licence</option></select></label>
      <label className="text-xs">Last four ID digits<input required maxLength={4} inputMode="numeric" value={governmentIdLast4} onChange={e=>setGovernmentIdLast4(e.target.value.replace(/\D/g,'').slice(0,4))} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">Street address<input required value={addressLine1} onChange={e=>setAddressLine1(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">City<input required value={city} onChange={e=>setCity(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">State / Province<input value={stateProvince} onChange={e=>setStateProvince(e.target.value)} className="mt-1 w-full border p-2"/></label>
      <label className="text-xs">Postal code<input value={postalCode} onChange={e=>setPostalCode(e.target.value)} className="mt-1 w-full border p-2"/></label>
     </div>
     <div className="grid sm:grid-cols-2 gap-3">
      <label className="text-xs">Government ID document<input required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>{const f=e.target.files?.[0];if(f)setFiles(prev=>[...prev.filter(x=>x.type!=='passport'),{type:governmentIdType==='drivers_license'?'drivers_license':governmentIdType==='national_id'?'national_id':'passport',file:f}]);}} className="block mt-1 w-full text-xs"/></label>
      <label className="text-xs">Proof of address (optional)<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>{const f=e.target.files?.[0];if(f)setFiles(prev=>[...prev.filter(x=>x.type!=='proof_of_address'),{type:'proof_of_address',file:f}]);}} className="block mt-1 w-full text-xs"/></label>
     </div>
     <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={consentAccepted} onChange={e=>setConsentAccepted(e.target.checked)} required className="mt-0.5"/> I consent to R3 Contingencies collecting and securely reviewing these identity details and documents for partnership compliance verification.</label>
     <button disabled={busy||!consentAccepted||files.length===0} className="px-5 py-3 bg-[#0A192F] text-white text-xs uppercase tracking-wider disabled:opacity-50">{busy?'Submitting…':'Submit Identity Verification'}</button>
    </form>}
   <button onClick={refresh} className="mt-4 text-xs underline text-stone-600">Refresh KYC status</button>
  </div>
 </div>;
};
